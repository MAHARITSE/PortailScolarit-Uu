import { ChangeEvent, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import {
  commitExcelImport,
  downloadExcelTemplate,
  EXCEL_IMPORT_FIELDS,
  ExcelHeaderInspection,
  ExcelImportDefaults,
  ExcelRowStatus,
  formatDateFR,
  formatMatchReasonLabel,
  getWorkbookSheetNames,
  inspectExcelHeaders,
  ParsedExcelRow,
  parseExcelWorkbook,
  previewExcelReferentialsToCreate,
} from '../services/database';
import { ImportDuplicateMode, ScolariteDatabase } from '../types/scolarite';
import { LoadingWaitModal, nextAnimationFrame } from './LoadingWaitModal';

interface ImportationViewProps {
  db: ScolariteDatabase;
  /** Année universitaire de travail (une seule à la fois) */
  anneeActive: string;
  onUpdateDb: (nextDb: ScolariteDatabase, toastMessage?: string) => void;
}

function formatRowObservation(r: ParsedExcelRow): string {
  if (r.error) return r.error;
  const autoNote =
    r.autoFilledFields && r.autoFilledFields.length > 0
      ? `Auto-créé si vide : ${r.autoFilledFields.join(', ')}`
      : null;
  if (r.warning) {
    return autoNote ? `${r.warning} · ${autoNote}` : r.warning;
  }
  const reasonLabel = r.matchReason
    ? formatMatchReasonLabel(r.matchReason)
    : null;
  const years = r.existingAnnees ?? [];
  const yearsSpan =
    years.length === 0
      ? ''
      : years.length <= 2
        ? `${years.length} an(s) : ${years.join(', ')}`
        : `${years.length} ans : ${years[0]} → ${years[years.length - 1]}`;

  if (r.status === 'duplicate_inscription') {
    const via = reasonLabel ? ` (${reasonLabel})` : '';
    return `Doublon détecté · déjà inscrit en ${r.annee}${via}`;
  }
  if (r.status === 'double_filiere') {
    const fiche = r.matchedEtudiantId ? `Fiche #${r.matchedEtudiantId}` : 'même fichier';
    const base = `Double filière · ${fiche}${reasonLabel ? ` (${reasonLabel})` : ''}`;
    return autoNote ? `${base} · ${autoNote}` : base;
  }
  if (r.status === 'reinscription') {
    const fiche = r.matchedEtudiantId
      ? `Fiche #${r.matchedEtudiantId}`
      : 'Rattaché (multi-années dans ce fichier)';
    const parts = [fiche, reasonLabel, yearsSpan, autoNote].filter(Boolean);
    return parts.join(' · ');
  }
  return autoNote ? `Prêt · ${autoNote}` : 'Prêt (nouveau dossier)';
}

export function ImportationView({
  db,
  anneeActive,
  onUpdateDb,
}: ImportationViewProps) {
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [rows, setRows] = useState<ParsedExcelRow[]>([]);
  const [headerInspection, setHeaderInspection] =
    useState<ExcelHeaderInspection | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ExcelRowStatus>(
    'ALL'
  );
  const [duplicateMode, setDuplicateMode] = useState<ImportDuplicateMode>(
    'skip_existing_inscription'
  );
  const [importDefaults, setImportDefaults] = useState<ExcelImportDefaults>({
    autoCreateEmptyReferentials: true,
    autoCreateEmptyParcours: false,
    includePhotos: true,
    faculte: '',
    domaine: '',
    mention: '',
    parcours: '',
    niveau: '',
    annee: anneeActive || '',
  });
  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [pendingExcelImport, setPendingExcelImport] = useState<{
    fileName: string;
    buffer: ArrayBuffer;
    sheets: string[];
    firstSheet: string;
    inspection: ExcelHeaderInspection;
  } | null>(null);

  // Recalcule l'aperçu si l'utilisateur ajuste les valeurs par défaut (si vide)
  useEffect(() => {
    if (!fileBuffer || !selectedSheet) return;
    setRows(parseExcelWorkbook(fileBuffer, selectedSheet, db, importDefaults));
  }, [fileBuffer, selectedSheet, db, importDefaults]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadingMessage(`Chargement de "${file.name}" en cours...`);
    try {
      await nextAnimationFrame();
      const buffer = await file.arrayBuffer();
      await nextAnimationFrame();
      const sheets = getWorkbookSheetNames(buffer);
      const firstSheet = sheets[0] ?? '';
      const inspection = inspectExcelHeaders(buffer, firstSheet);
      setPendingExcelImport({
        fileName: file.name,
        buffer,
        sheets,
        firstSheet,
        inspection,
      });
    } finally {
      setLoadingMessage(null);
      e.target.value = '';
    }
  };

  const confirmExcelImportWithPhotos = async (includePhotos: boolean) => {
    if (!pendingExcelImport) return;
    const pending = pendingExcelImport;
    setPendingExcelImport(null);
    setLoadingMessage(`Analyse de "${pending.fileName}" en cours...`);
    try {
      await nextAnimationFrame();
      const nextDefaults: ExcelImportDefaults = {
        ...importDefaults,
        includePhotos,
      };
      const parsed = parseExcelWorkbook(
        pending.buffer,
        pending.firstSheet,
        db,
        nextDefaults
      );
      setImportDefaults(nextDefaults);
      setFileBuffer(pending.buffer);
      setFileName(pending.fileName);
      setSheetNames(pending.sheets);
      setSelectedSheet(pending.firstSheet);
      setHeaderInspection(pending.inspection);
      setRows(parsed);
      setStatusFilter('ALL');
    } finally {
      setLoadingMessage(null);
    }
  };

  const handleSheetChange = async (sheet: string) => {
    setSelectedSheet(sheet);
    if (!fileBuffer) return;
    setLoadingMessage(`Analyse de la feuille "${sheet}" en cours...`);
    try {
      await nextAnimationFrame();
      setHeaderInspection(inspectExcelHeaders(fileBuffer, sheet));
      setRows(parseExcelWorkbook(fileBuffer, sheet, db, importDefaults));
      setStatusFilter('ALL');
    } finally {
      setLoadingMessage(null);
    }
  };

  const summary = useMemo(() => {
    let newCount = 0;
    let reinscCount = 0;
    let doubleFiliereCount = 0;
    let dupCount = 0;
    let errCount = 0;
    for (const r of rows) {
      if (r.status === 'new') newCount++;
      else if (r.status === 'reinscription') reinscCount++;
      else if (r.status === 'double_filiere') doubleFiliereCount++;
      else if (r.status === 'duplicate_inscription') dupCount++;
      else errCount++;
    }
    return {
      newCount,
      reinscCount,
      doubleFiliereCount,
      dupCount,
      errCount,
      total: rows.length,
    };
  }, [rows]);

  const displayedRows = useMemo(() => {
    if (statusFilter === 'ALL') return rows;
    return rows.filter((r) => r.status === statusFilter);
  }, [rows, statusFilter]);

  const actionableCount = useMemo(() => {
    if (duplicateMode === 'skip_existing_inscription') {
      return summary.newCount + summary.reinscCount + summary.doubleFiliereCount;
    }
    return (
      summary.newCount +
      summary.reinscCount +
      summary.doubleFiliereCount +
      summary.dupCount
    );
  }, [duplicateMode, summary]);

  const handleCommit = async () => {
    if (!actionableCount) return;
    setLoadingMessage(
      `Importation de ${actionableCount.toLocaleString('fr-FR')} ligne(s) dans la base...`
    );
    try {
      await nextAnimationFrame();
      const result = commitExcelImport(db, rows, duplicateMode);
      onUpdateDb(result.nextDb);
      setRows([]);
      setHeaderInspection(null);
      setFileBuffer(null);
      setSheetNames([]);
      setFileName('');
    } finally {
      setLoadingMessage(null);
    }
  };

  const detectedFieldSet = useMemo(
    () => new Set(headerInspection?.detectedFields ?? []),
    [headerInspection]
  );

  const detectedCount = useMemo(
    () =>
      EXCEL_IMPORT_FIELDS.filter((f) => detectedFieldSet.has(f.key)).length,
    [detectedFieldSet]
  );

  const referentialsPreview = useMemo(
    () => previewExcelReferentialsToCreate(db, rows),
    [db, rows]
  );

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0">
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-6 space-y-4 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-blue-50 text-blue-700 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 font-display">
                Importation Excel
              </h2>
              <p className="text-xs text-slate-500">
                Support multi-feuilles, détection automatique des colonnes (y compris les photos intégrées dans la colonne Photo) et cohérence multi-années (5–10 ans) anti-doublons
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={downloadExcelTemplate}
            className="w-full sm:w-auto justify-center px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <Download className="w-4 h-4 shrink-0" />
            Télécharger le modèle Excel ({EXCEL_IMPORT_FIELDS.length} colonnes)
          </button>
        </div>

        <div className="flex items-start gap-2 px-3 sm:px-3.5 py-2.5 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="min-w-0 break-words">
            Année de travail en cours :{' '}
            <strong className="font-mono tabular-nums">{anneeActive || '—'}</strong>.
            Les inscriptions importées conservent l&apos;année indiquée dans la
            colonne <span className="font-mono">Année Universitaire</span> ;
            utilisez le sélecteur d&apos;année de l&apos;en-tête pour consulter
            une autre année.
          </p>
        </div>

        {/* Upload Zone */}
        <label className="block border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-lg p-5 sm:p-8 text-center cursor-pointer transition-colors bg-slate-50/50">
          <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-700 break-words">
            {fileName
              ? `Fichier chargé : ${fileName}`
              : 'Cliquez pour sélectionner un fichier Excel (.xlsx ou .xls)'}
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1.5 max-w-4xl mx-auto leading-relaxed">
            Colonnes reconnues ({EXCEL_IMPORT_FIELDS.length}) :{' '}
            {EXCEL_IMPORT_FIELDS.map((f) => f.label).join(', ')}.
          </p>
          <input
            type="file"
            accept=".xlsx,.xls"
            onChange={handleFileChange}
            className="hidden"
          />
        </label>

        {/* Detected Columns Summary */}
        {headerInspection && rows.length > 0 && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">
                Colonnes détectées dans la feuille ({detectedCount} /{' '}
                {EXCEL_IMPORT_FIELDS.length})
              </span>
              {headerInspection.unrecognizedHeaders.length > 0 && (
                <span className="text-[11px] text-amber-700">
                  Colonnes ignorées :{' '}
                  {headerInspection.unrecognizedHeaders.join(', ')}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {EXCEL_IMPORT_FIELDS.map((field) => {
                const found = detectedFieldSet.has(field.key);
                return (
                  <span
                    key={field.key}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                      found
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : field.required
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : 'bg-white text-slate-400 border-slate-200'
                    }`}
                  >
                    {found && <Check className="w-3 h-3 shrink-0" />}
                    {field.label}
                    {field.required && !found && ' *'}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Import Options when file loaded */}
        {rows.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs">
            {sheetNames.length > 1 && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Feuille Excel à analyser ({sheetNames.length} détectées)
                </label>
                <select
                  value={selectedSheet}
                  onChange={(e) => handleSheetChange(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                >
                  {sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Stratégie face aux doublons détectés
              </label>
              <select
                value={duplicateMode}
                onChange={(e) =>
                  setDuplicateMode(e.target.value as ImportDuplicateMode)
                }
                className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="skip_existing_inscription">
                  Rattacher les étudiants multi-années &amp; ignorer les doublons exacts (recommandé)
                </option>
                <option value="update_student">
                  Rattacher les étudiants multi-années &amp; mettre à jour l&apos;inscription identique
                </option>
                <option value="create_new">
                  Tout créer comme nouvelles fiches (homonymes avérés uniquement)
                </option>
              </select>
            </div>
          </div>
        )}

        {/* Création automatique des référentiels (base vide ou cellules vides dans Excel) */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-slate-800">
                Création automatique des facultés, filières (mentions) &amp; parcours
              </p>
              <p className="text-[11px] text-slate-500">
                Les facultés, domaines, filières/mentions, niveaux, parcours et années absents de la base sont toujours créés automatiquement. Vous pouvez aussi activer le remplissage automatique lorsqu&apos;une colonne est vide dans Excel.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={Boolean(importDefaults.autoCreateEmptyReferentials)}
                onChange={(e) =>
                  setImportDefaults((prev) => ({
                    ...prev,
                    autoCreateEmptyReferentials: e.target.checked,
                  }))
                }
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Créer automatiquement Faculté / Domaine / Filière / Niveau / Année si vide dans le fichier
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={Boolean(importDefaults.autoCreateEmptyParcours)}
                onChange={(e) =>
                  setImportDefaults((prev) => ({
                    ...prev,
                    autoCreateEmptyParcours: e.target.checked,
                  }))
                }
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Créer aussi un parcours par défaut si la cellule Parcours est vide
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Faculté par défaut (si vide)
              </label>
              <input
                type="text"
                value={importDefaults.faculte ?? ''}
                onChange={(e) =>
                  setImportDefaults((prev) => ({
                    ...prev,
                    faculte: e.target.value,
                  }))
                }
                placeholder="ex. DEGS (ou « Faculté à définir »)"
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Domaine par défaut (si vide)
              </label>
              <input
                type="text"
                value={importDefaults.domaine ?? ''}
                onChange={(e) =>
                  setImportDefaults((prev) => ({
                    ...prev,
                    domaine: e.target.value,
                  }))
                }
                placeholder="Auto : « Domaine <Faculté> »"
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Filière / Mention par défaut (si vide)
              </label>
              <input
                type="text"
                value={importDefaults.mention ?? ''}
                onChange={(e) =>
                  setImportDefaults((prev) => ({
                    ...prev,
                    mention: e.target.value,
                  }))
                }
                placeholder="ex. Gestion (ou « Filière à définir »)"
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Parcours par défaut (si vide)
              </label>
              <input
                type="text"
                value={importDefaults.parcours ?? ''}
                onChange={(e) =>
                  setImportDefaults((prev) => ({
                    ...prev,
                    parcours: e.target.value,
                  }))
                }
                placeholder="Optionnel (ex. Tronc commun)"
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Niveau par défaut (si vide)
              </label>
              <input
                type="text"
                value={importDefaults.niveau ?? ''}
                onChange={(e) =>
                  setImportDefaults((prev) => ({
                    ...prev,
                    niveau: e.target.value,
                  }))
                }
                placeholder="ex. L1 (ou « Niveau à définir »)"
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Année universitaire par défaut (si vide)
              </label>
              <input
                type="text"
                value={importDefaults.annee ?? ''}
                onChange={(e) =>
                  setImportDefaults((prev) => ({
                    ...prev,
                    annee: e.target.value,
                  }))
                }
                placeholder={anneeActive || 'ex. 2025-2026'}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-mono"
              />
            </div>
          </div>
        </div>

        {/* Aperçu des nouveaux référentiels qui seront créés automatiquement */}
        {rows.length > 0 && referentialsPreview.totalNew > 0 && (
          <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-lg text-xs text-emerald-950 space-y-1.5">
            <p className="font-semibold text-emerald-900 inline-flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 shrink-0" />
              {referentialsPreview.totalNew} référentiel(s) seront créés
              automatiquement lors de l&apos;importation :
            </p>
            <div className="flex flex-wrap gap-2 text-[11px]">
              {referentialsPreview.facultes.length > 0 && (
                <span className="px-2 py-0.5 rounded bg-white border border-emerald-200">
                  <strong>Facultés ({referentialsPreview.facultes.length}) :</strong>{' '}
                  {referentialsPreview.facultes.slice(0, 4).join(', ')}
                  {referentialsPreview.facultes.length > 4 ? '…' : ''}
                </span>
              )}
              {referentialsPreview.domaines.length > 0 && (
                <span className="px-2 py-0.5 rounded bg-white border border-emerald-200">
                  <strong>Domaines ({referentialsPreview.domaines.length}) :</strong>{' '}
                  {referentialsPreview.domaines.slice(0, 4).join(', ')}
                  {referentialsPreview.domaines.length > 4 ? '…' : ''}
                </span>
              )}
              {referentialsPreview.mentions.length > 0 && (
                <span className="px-2 py-0.5 rounded bg-white border border-emerald-200">
                  <strong>Filières / Mentions ({referentialsPreview.mentions.length}) :</strong>{' '}
                  {referentialsPreview.mentions.slice(0, 4).join(', ')}
                  {referentialsPreview.mentions.length > 4 ? '…' : ''}
                </span>
              )}
              {referentialsPreview.parcours.length > 0 && (
                <span className="px-2 py-0.5 rounded bg-white border border-emerald-200">
                  <strong>Parcours ({referentialsPreview.parcours.length}) :</strong>{' '}
                  {referentialsPreview.parcours.slice(0, 4).join(', ')}
                  {referentialsPreview.parcours.length > 4 ? '…' : ''}
                </span>
              )}
              {referentialsPreview.niveaux.length > 0 && (
                <span className="px-2 py-0.5 rounded bg-white border border-emerald-200">
                  <strong>Niveaux ({referentialsPreview.niveaux.length}) :</strong>{' '}
                  {referentialsPreview.niveaux.slice(0, 4).join(', ')}
                  {referentialsPreview.niveaux.length > 4 ? '…' : ''}
                </span>
              )}
              {referentialsPreview.annees.length > 0 && (
                <span className="px-2 py-0.5 rounded bg-white border border-emerald-200">
                  <strong>Années ({referentialsPreview.annees.length}) :</strong>{' '}
                  {referentialsPreview.annees.slice(0, 4).join(', ')}
                  {referentialsPreview.annees.length > 4 ? '…' : ''}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Résumé automatique de cohérence multi-années & doublons */}
        {rows.length > 0 &&
          (summary.reinscCount > 0 ||
            summary.dupCount > 0 ||
            summary.doubleFiliereCount > 0) && (
            <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-lg text-xs text-blue-950 space-y-1">
              <p className="font-semibold text-blue-900">
                Détection automatique multi-années active (parcours 5 à 10 ans)
              </p>
              <p className="text-blue-900/90 leading-relaxed">
                {summary.reinscCount > 0 && (
                  <>
                    <strong>{summary.reinscCount}</strong> étudiant(s) déjà
                    présent(s) sur des années antérieures (réinscriptions) seront
                    rattachés automatiquement à leur fiche unique sans créer de
                    doublon (et leurs champs manquants comme le CIN ou le
                    téléphone seront complétés).{' '}
                  </>
                )}
                {summary.doubleFiliereCount > 0 && (
                  <>
                    <strong>{summary.doubleFiliereCount}</strong> double(s)
                    filière(s) seront associées à la fiche existante.{' '}
                  </>
                )}
                {summary.dupCount > 0 && (
                  <>
                    <strong>{summary.dupCount}</strong> doublon(s) exact(s)
                    (même étudiant, même année et même filière) ont été détectés
                    {duplicateMode === 'skip_existing_inscription'
                      ? ' et seront ignorés automatiquement.'
                      : duplicateMode === 'update_student'
                        ? ' et seront mis à jour sans doublon.'
                        : '.'}
                  </>
                )}
              </p>
            </div>
          )}
      </div>

      {/* Preview Table */}
      {rows.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            {/* Status Filter Tabs */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(
                [
                  ['ALL', `Toutes (${summary.total})`, 'bg-slate-900 text-white'],
                  [
                    'new',
                    `Nouveaux (${summary.newCount})`,
                    'bg-emerald-600 text-white',
                  ],
                  [
                    'reinscription',
                    `Réinscriptions (${summary.reinscCount})`,
                    'bg-blue-600 text-white',
                  ],
                  [
                    'double_filiere',
                    `Double filière (${summary.doubleFiliereCount})`,
                    'bg-indigo-600 text-white',
                  ],
                  [
                    'duplicate_inscription',
                    `Même filière (${summary.dupCount})`,
                    'bg-amber-600 text-white',
                  ],
                  [
                    'error',
                    `Erreurs (${summary.errCount})`,
                    'bg-red-600 text-white',
                  ],
                ] as const
              ).map(([key, label, activeCls]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-3 py-1.5 rounded-md font-medium border ${
                    statusFilter === key
                      ? `${activeCls} border-transparent`
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={actionableCount === 0}
              onClick={handleCommit}
              className="w-full sm:w-auto justify-center px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-40"
            >
              Importer {actionableCount} ligne(s)
            </button>
          </div>

          {/* Mobile Card Preview (< md) */}
          <div className="md:hidden divide-y divide-slate-200 max-h-[540px] overflow-y-auto">
            {displayedRows.slice(0, 250).map((r) => (
              <div key={r.rowIndex} className="p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-slate-400">
                    Ligne #{r.rowIndex}
                  </span>
                  {r.status === 'new' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium text-[11px]">
                      <CheckCircle2 className="w-3 h-3" /> Nouveau
                    </span>
                  )}
                  {r.status === 'reinscription' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-medium text-[11px]">
                      <RefreshCw className="w-3 h-3" /> Réinscription
                    </span>
                  )}
                  {r.status === 'double_filiere' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-medium text-[11px]">
                      <Layers className="w-3 h-3" /> Double filière
                    </span>
                  )}
                  {r.status === 'duplicate_inscription' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-medium text-[11px]">
                      <AlertTriangle className="w-3 h-3" /> Même filière
                    </span>
                  )}
                  {r.status === 'error' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 text-red-700 font-medium text-[11px]">
                      <AlertCircle className="w-3 h-3" /> Erreur
                    </span>
                  )}
                </div>

                <div className="flex items-start gap-2.5">
                  {r.photo && (
                    <img
                      src={r.photo}
                      alt={`Photo ${r.nom}`}
                      className="w-9 h-12 rounded object-cover object-top border border-slate-200 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 break-words">
                      {r.nom} {r.prenom}{' '}
                      <span className="font-mono font-normal text-slate-500">
                        ({r.sexe})
                      </span>
                    </p>
                    {(r.dateNaissance || r.lieuNaissance) && (
                      <p className="text-[11px] text-slate-500">
                        Né(e) {r.dateNaissance ? formatDateFR(r.dateNaissance) : '—'}
                        {r.lieuNaissance ? ` à ${r.lieuNaissance}` : ''}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-700">
                  <span>Réf : {r.reference || '—'}</span>
                  <span>Adm : {r.numInscription || '—'}</span>
                  {r.numInscriptionPedagogique && (
                    <span className="text-blue-700">
                      Péd : {r.numInscriptionPedagogique}
                    </span>
                  )}
                </div>

                <div className="text-[11px] text-slate-700 bg-slate-50 rounded p-2 space-y-0.5">
                  <p className="font-medium text-slate-900">
                    {r.niveau} ({r.grade}) · {r.mention}{' '}
                    <span className="font-mono text-blue-700">· {r.annee}</span>
                  </p>
                  <p className="text-slate-500 break-words">
                    {r.faculte} · {r.domaine}
                    {r.parcours ? ` · ${r.parcours}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                  {r.numeroCin && (
                    <span className="font-mono">CIN {r.numeroCin}</span>
                  )}
                  {r.telephone && (
                    <span className="font-mono">{r.telephone}</span>
                  )}
                  {r.email && <span className="text-blue-700 break-all">{r.email}</span>}
                  {r.adresse && <span className="break-words">{r.adresse}</span>}
                </div>

                {(r.nomPere || r.nomMere) && (
                  <p className="text-[11px] text-slate-500 break-words">
                    {r.nomPere ? `Père : ${r.nomPere}` : ''}
                    {r.nomPere && r.nomMere ? ' · ' : ''}
                    {r.nomMere ? `Mère : ${r.nomMere}` : ''}
                  </p>
                )}

                <p
                  className={`text-[11px] font-medium ${
                    r.error
                      ? 'text-red-700'
                      : r.warning || r.status === 'duplicate_inscription'
                        ? 'text-amber-700'
                        : r.status === 'reinscription' ||
                            r.status === 'double_filiere'
                          ? 'text-blue-700'
                          : 'text-slate-500'
                  }`}
                >
                  {formatRowObservation(r)}
                </p>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto max-h-[540px]">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 z-10">
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-3">Ligne</th>
                  <th className="py-2.5 px-3">Statut</th>
                  <th className="py-2.5 px-3">Réf / Inscr. (Adm. &amp; Péd.)</th>
                  <th className="py-2.5 px-3">Identité &amp; Naissance</th>
                  <th className="py-2.5 px-3">Sexe</th>
                  <th className="py-2.5 px-3">CIN &amp; Délivrance</th>
                  <th className="py-2.5 px-3">Contact &amp; Adresse</th>
                  <th className="py-2.5 px-3">Filiation</th>
                  <th className="py-2.5 px-3">Formation &amp; Année</th>
                  <th className="py-2.5 px-3">Observation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {displayedRows.slice(0, 250).map((r) => (
                  <tr key={r.rowIndex} className="hover:bg-slate-50/70 align-top">
                    <td className="py-2.5 px-3 font-mono text-slate-400">
                      #{r.rowIndex}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {r.status === 'new' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3 h-3" /> Nouveau
                        </span>
                      )}
                      {r.status === 'reinscription' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                          <RefreshCw className="w-3 h-3" /> Réinscription
                        </span>
                      )}
                      {r.status === 'double_filiere' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-medium">
                          <Layers className="w-3 h-3" /> Double filière
                        </span>
                      )}
                      {r.status === 'duplicate_inscription' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-medium">
                          <AlertTriangle className="w-3 h-3" /> Même filière
                        </span>
                      )}
                      {r.status === 'error' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 text-red-700 font-medium">
                          <AlertCircle className="w-3 h-3" /> Erreur
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 space-y-0.5">
                      <div>Réf : {r.reference || '—'}</div>
                      <div>Adm : {r.numInscription || '—'}</div>
                      {r.numInscriptionPedagogique && (
                        <div className="text-blue-700">
                          Péd : {r.numInscriptionPedagogique}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-start gap-2">
                        {r.photo && (
                          <img
                            src={r.photo}
                            alt={`Photo ${r.nom}`}
                            className="w-8 h-10 rounded object-cover object-top border border-slate-200 shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            {r.nom} {r.prenom}
                          </div>
                          {(r.dateNaissance || r.lieuNaissance) && (
                            <div className="text-[11px] text-slate-500">
                              {r.dateNaissance ? formatDateFR(r.dateNaissance) : '—'}
                              {r.lieuNaissance ? ` à ${r.lieuNaissance}` : ''}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono">{r.sexe}</td>
                    <td className="py-2.5 px-3 text-slate-600 text-[11px] space-y-0.5">
                      <div className="font-mono">{r.numeroCin || '—'}</div>
                      {(r.dateCin || r.lieuDelivrance) && (
                        <div className="text-slate-500">
                          {r.dateCin ? formatDateFR(r.dateCin) : '—'}
                          {r.lieuDelivrance ? ` · ${r.lieuDelivrance}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 text-[11px] space-y-0.5 max-w-[200px]">
                      <div className="font-mono">{r.telephone || '—'}</div>
                      {r.email && (
                        <div className="text-blue-700 truncate" title={r.email}>
                          {r.email}
                        </div>
                      )}
                      {r.adresse && (
                        <div className="text-slate-500 truncate" title={r.adresse}>
                          {r.adresse}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 text-[11px] space-y-0.5 max-w-[180px]">
                      {r.nomPere || r.nomMere ? (
                        <>
                          {r.nomPere && (
                            <div className="truncate" title={r.nomPere}>
                              P : {r.nomPere}
                            </div>
                          )}
                          {r.nomMere && (
                            <div className="truncate" title={r.nomMere}>
                              M : {r.nomMere}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 text-[11px] space-y-0.5">
                      <div className="font-medium text-slate-900">
                        {r.niveau} ({r.grade}) · {r.mention}
                      </div>
                      <div className="text-slate-500">
                        {r.faculte} · {r.domaine}
                        {r.parcours ? ` · ${r.parcours}` : ''}
                      </div>
                      <div className="font-mono text-blue-700">{r.annee}</div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-500">
                      {formatRowObservation(r)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {displayedRows.length > 250 && (
            <div className="px-5 py-2.5 border-t border-slate-200 bg-slate-50 text-[11px] text-slate-500">
              Aperçu limité aux 250 premières lignes affichées (
              {displayedRows.length} au total dans ce filtre). Toutes les lignes
              valides seront traitées lors de l&apos;importation.
            </div>
          )}
        </div>
      )}
      {pendingExcelImport && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Options d'importation Excel"
        >
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900">
                  Importer depuis Excel
                </h3>
                <p className="text-xs text-slate-600 mt-1 break-words">
                  Fichier : <span className="font-medium text-slate-800">{pendingExcelImport.fileName}</span>.
                  Souhaitez-vous importer les photos d&apos;identité intégrées ?
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void confirmExcelImportWithPhotos(true)}
                className="px-3.5 py-2.5 text-left rounded-lg border border-emerald-300 bg-emerald-50/70 hover:bg-emerald-100/80 transition-colors"
              >
                <div className="text-xs font-semibold text-emerald-900">
                  Avec photos
                </div>
                <div className="text-[11px] text-emerald-800/80 mt-0.5">
                  Extrait et importe les photos de la colonne Photo
                </div>
              </button>
              <button
                type="button"
                onClick={() => void confirmExcelImportWithPhotos(false)}
                className="px-3.5 py-2.5 text-left rounded-lg border border-slate-300 bg-white hover:bg-slate-50 transition-colors"
              >
                <div className="text-xs font-semibold text-slate-900">
                  Sans photos
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Données uniquement (plus rapide, sans images)
                </div>
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setPendingExcelImport(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
              >
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}
      <LoadingWaitModal
        open={Boolean(loadingMessage)}
        title="Veuillez patienter..."
        message={loadingMessage ?? undefined}
      />
    </div>
  );
}
