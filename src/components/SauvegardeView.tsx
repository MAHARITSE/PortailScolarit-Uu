import { ChangeEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CalendarX2,
  CheckCircle2,
  Download,
  HardDrive,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  analyzeSqlImport,
  applySqlImport,
  buildAcademicYearBackup,
  deleteAcademicYear,
  downloadSqlFile,
  exportDatabaseSql,
  formatMatchReasonLabel,
  getDatabaseStorageSizeKB,
  importDatabaseJson,
  importDatabaseSql,
  listAcademicYearSummaries,
  resetToSeedDatabase,
  restoreAcademicYearSql,
  SqlImportMode,
  SqlImportPreview,
} from '../services/database';
import {
  YearBackupArchive,
  createYearArchiveId,
  deleteYearBackupArchive,
  listYearBackupArchives,
  saveYearBackupArchive,
} from '../services/yearArchiveStore';
import { ScolariteDatabase } from '../types/scolarite';
import { LoadingWaitModal, nextAnimationFrame } from './LoadingWaitModal';

interface SauvegardeViewProps {
  db: ScolariteDatabase;
  anneeActive?: string;
  onUpdateDb: (nextDb: ScolariteDatabase, toastMessage?: string) => void;
}

type ConfirmModalState =
  | { kind: 'delete-year'; anneeId: number }
  | { kind: 'restore-archive'; archive: YearBackupArchive }
  | { kind: 'delete-archive'; archive: YearBackupArchive }
  | {
      kind: 'sql-import';
      sqlText: string;
      preview: SqlImportPreview;
      mode: SqlImportMode;
      yearOnlySource: boolean;
    }
  | { kind: 'reset' }
  | null;

const LOCAL_STORAGE_LIMIT_KB = 5120; // ~5 Mo browser standard

function formatArchiveDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function SauvegardeView({
  db,
  anneeActive,
  onUpdateDb,
}: SauvegardeViewProps) {
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>(null);
  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [archives, setArchives] = useState<YearBackupArchive[]>([]);
  const [selectedAnneeId, setSelectedAnneeId] = useState<number | null>(null);

  const yearSummaries = useMemo(() => listAcademicYearSummaries(db), [db]);

  const effectiveSelectedAnneeId = useMemo(() => {
    if (
      selectedAnneeId !== null &&
      yearSummaries.some((s) => s.annee.id === selectedAnneeId)
    ) {
      return selectedAnneeId;
    }
    if (anneeActive) {
      const match = yearSummaries.find((s) => s.annee.annee === anneeActive);
      if (match) return match.annee.id;
    }
    return yearSummaries[0]?.annee.id ?? null;
  }, [selectedAnneeId, yearSummaries, anneeActive]);

  const selectedSummary = useMemo(
    () =>
      yearSummaries.find((s) => s.annee.id === effectiveSelectedAnneeId) ??
      null,
    [yearSummaries, effectiveSelectedAnneeId]
  );

  const refreshArchives = useCallback(async () => {
    const items = await listYearBackupArchives();
    setArchives(items);
  }, []);

  useEffect(() => {
    void refreshArchives();
  }, [refreshArchives]);

  useEffect(() => {
    if (!confirmModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConfirmModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmModal]);

  const storageKB = useMemo(() => getDatabaseStorageSizeKB(db), [db]);
  const storagePercent = Math.min(
    100,
    Math.round((storageKB / LOCAL_STORAGE_LIMIT_KB) * 100)
  );

  const handleRestoreFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadingMessage(
      `Analyse et détection des doublons dans "${file.name}" en cours...`
    );
    try {
      await nextAnimationFrame();
      const text = await file.text();
      await nextAnimationFrame();
      const isJson =
        file.name.toLowerCase().endsWith('.json') ||
        text.replace(/^\uFEFF/, '').trimStart().startsWith('{');

      if (isJson) {
        const restored = importDatabaseJson(text);
        onUpdateDb(
          restored,
          `Base restaurée depuis ${file.name} (${restored.etudiants.length} étudiants, ${restored.inscriptions.length} inscriptions).`
        );
        setStatusMessage({
          type: 'success',
          text: `Restauration réussie depuis ${file.name} (${restored.etudiants.length} étudiants, ${restored.inscriptions.length} inscriptions).`,
        });
        return;
      }

      const preview = analyzeSqlImport(db, text, file.name);
      setConfirmModal({
        kind: 'sql-import',
        sqlText: text,
        preview,
        mode: preview.recommendedMode,
        yearOnlySource: false,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Erreur de lecture du fichier SQL.',
      });
    } finally {
      setLoadingMessage(null);
      e.target.value = '';
    }
  };

  const handleRestoreYearFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadingMessage(
      `Analyse de l'année scolaire et détection des doublons dans "${file.name}"...`
    );
    try {
      await nextAnimationFrame();
      const text = await file.text();
      await nextAnimationFrame();
      const preview = analyzeSqlImport(db, text, file.name);
      if (preview.incomingAnnees.length === 0) {
        throw new Error(
          "Cette sauvegarde SQL ne contient aucune année scolaire à restaurer."
        );
      }
      setConfirmModal({
        kind: 'sql-import',
        sqlText: text,
        preview,
        mode: 'merge_deduplicate',
        yearOnlySource: true,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : "Impossible d'analyser l'année depuis ce fichier SQL.",
      });
    } finally {
      setLoadingMessage(null);
      e.target.value = '';
    }
  };

  const handleBackupYearOnly = async (anneeId: number) => {
    const summary = yearSummaries.find((s) => s.annee.id === anneeId);
    if (!summary) return;
    setLoadingMessage(
      `Création de la sauvegarde de l'année ${summary.annee.annee} en cours...`
    );
    try {
      await nextAnimationFrame();
      const now = new Date();
      const payload = buildAcademicYearBackup(db, anneeId, {
        generatedAt: now,
      });
      // Vérifie l'intégrité du SQL généré avant de le proposer
      importDatabaseSql(payload.sql);

      const archive: YearBackupArchive = {
        id: createYearArchiveId(payload.annee.annee, now),
        annee: payload.annee.annee,
        createdAt: now.toISOString(),
        etudiantsCount: payload.etudiantsCount,
        inscriptionsCount: payload.inscriptionsCount,
        fileName: payload.fileName,
        sizeKB: payload.sizeKB,
        sql: payload.sql,
      };
      const savedLocally = await saveYearBackupArchive(archive);
      downloadSqlFile(payload.sql, payload.fileName);
      await refreshArchives();

      setStatusMessage({
        type: 'success',
        text: savedLocally
          ? `Sauvegarde de l'année ${payload.annee.annee} téléchargée (${payload.fileName}) et ajoutée aux archives restaurables (${payload.inscriptionsCount} inscription(s), ${payload.etudiantsCount} étudiant(s)).`
          : `Sauvegarde de l'année ${payload.annee.annee} téléchargée (${payload.fileName}, ${payload.inscriptionsCount} inscription(s), ${payload.etudiantsCount} étudiant(s)).`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : "Erreur lors de la création de la sauvegarde de l'année.",
      });
    } finally {
      setLoadingMessage(null);
    }
  };

  const handleConfirmAction = async () => {
    const action = confirmModal;
    setConfirmModal(null);
    if (!action) return;

    if (action.kind === 'delete-year') {
      const summary = yearSummaries.find((s) => s.annee.id === action.anneeId);
      if (!summary) return;
      setLoadingMessage(
        `Sauvegarde préalable puis suppression de l'année ${summary.annee.annee}...`
      );
      try {
        await nextAnimationFrame();
        const now = new Date();
        // Étape 1 : création et vérification de la sauvegarde AVANT toute suppression
        const payload = buildAcademicYearBackup(db, action.anneeId, {
          generatedAt: now,
        });
        importDatabaseSql(payload.sql);

        const archive: YearBackupArchive = {
          id: createYearArchiveId(payload.annee.annee, now),
          annee: payload.annee.annee,
          createdAt: now.toISOString(),
          etudiantsCount: payload.etudiantsCount,
          inscriptionsCount: payload.inscriptionsCount,
          fileName: payload.fileName,
          sizeKB: payload.sizeKB,
          sql: payload.sql,
        };
        const savedLocally = await saveYearBackupArchive(archive);
        downloadSqlFile(payload.sql, payload.fileName);

        await nextAnimationFrame();
        // Étape 2 : suppression ciblée uniquement de cette année scolaire
        const deleted = deleteAcademicYear(db, action.anneeId);
        await refreshArchives();

        const sharedNote =
          deleted.keptSharedEtudiants > 0
            ? `, ${deleted.keptSharedEtudiants} étudiant(s) inscrit(s) dans d'autres années conservé(s)`
            : '';
        const archiveNote = savedLocally
          ? ' et conservée dans les archives ci-dessous'
          : '';
        const msg = `Année ${deleted.deletedAnnee.annee} supprimée (${deleted.removedInscriptions} inscription(s), ${deleted.removedEtudiants} étudiant(s) exclusif(s)${sharedNote}). Sauvegarde créée (${payload.fileName})${archiveNote} pour restauration ultérieure.`;
        onUpdateDb(deleted.nextDb, msg);
        setStatusMessage({ type: 'success', text: msg });
      } catch (err) {
        setStatusMessage({
          type: 'error',
          text:
            err instanceof Error
              ? `Suppression annulée : ${err.message}`
              : "Suppression annulée : impossible de créer la sauvegarde préalable de l'année.",
        });
      } finally {
        setLoadingMessage(null);
      }
      return;
    }

    if (action.kind === 'sql-import') {
      const { sqlText, preview, mode } = action;
      setLoadingMessage(
        `Importation SQL de "${preview.fileName}" avec cohérence multi-années...`
      );
      try {
        await nextAnimationFrame();
        const res = applySqlImport(db, sqlText, mode);
        const yearsText =
          res.restoredAnneeLabels.length > 0
            ? res.restoredAnneeLabels.join(', ')
            : '—';

        let msg: string;
        if (mode === 'merge_deduplicate') {
          const parts: string[] = [
            `+${res.addedInscriptions} inscription(s)`,
            `+${res.addedEtudiants} nouveau(x) étudiant(s)`,
          ];
          if (res.matchedEtudiants > 0) {
            parts.push(
              `${res.matchedEtudiants} étudiant(s) existant(s) rattaché(s) sans doublon`
            );
          }
          if (res.skippedDuplicateInscriptions > 0) {
            parts.push(
              `${res.skippedDuplicateInscriptions} doublon(s) d'inscription ignoré(s)`
            );
          }
          if (res.consolidatedIntraFileStudents > 0) {
            parts.push(
              `${res.consolidatedIntraFileStudents} doublon(s) multi-années consolidé(s)`
            );
          }
          msg = `Importation SQL fusionnée depuis ${preview.fileName} (années : ${yearsText}) : ${parts.join(', ')}.`;
        } else if (mode === 'replace_deduplicate') {
          const dedupNote =
            res.consolidatedIntraFileStudents > 0
              ? ` (${res.consolidatedIntraFileStudents} doublon(s) étudiant(s) multi-années consolidé(s), ${res.consolidatedIntraFileInscriptions} doublon(s) d'inscription retiré(s))`
              : '';
          msg = `Base restaurée et dédoublonnée depuis ${preview.fileName} (${res.nextDb.etudiants.length} étudiants, ${res.nextDb.inscriptions.length} inscriptions)${dedupNote}.`;
        } else {
          msg = `Base restaurée à l'identique depuis ${preview.fileName} (${res.nextDb.etudiants.length} étudiants, ${res.nextDb.inscriptions.length} inscriptions).`;
        }

        onUpdateDb(res.nextDb, msg);
        setStatusMessage({ type: 'success', text: msg });
      } catch (err) {
        setStatusMessage({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : "Erreur lors de l'importation du fichier SQL.",
        });
      } finally {
        setLoadingMessage(null);
      }
      return;
    }

    if (action.kind === 'restore-archive') {
      const { archive } = action;
      setLoadingMessage(
        `Restauration de l'année ${archive.annee} depuis l'archive...`
      );
      try {
        await nextAnimationFrame();
        const result = restoreAcademicYearSql(db, archive.sql);
        const notes: string[] = [];
        if (result.matchedEtudiants > 0) {
          notes.push(
            `${result.matchedEtudiants} étudiant(s) existant(s) rattaché(s) sans doublon`
          );
        }
        if (result.skippedDuplicateInscriptions > 0) {
          notes.push(
            `${result.skippedDuplicateInscriptions} inscription(s) déjà présente(s) ignorée(s)`
          );
        }
        const extraNote = notes.length > 0 ? ` (${notes.join(', ')})` : '';
        const msg = `Année scolaire ${archive.annee} restaurée (+${result.addedInscriptions} inscription(s), +${result.addedEtudiants} étudiant(s))${extraNote}. Les autres années restent intactes.`;
        onUpdateDb(result.nextDb, msg);
        setStatusMessage({ type: 'success', text: msg });
      } catch (err) {
        setStatusMessage({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : "Impossible de restaurer cette archive d'année.",
        });
      } finally {
        setLoadingMessage(null);
      }
      return;
    }

    if (action.kind === 'delete-archive') {
      const { archive } = action;
      await deleteYearBackupArchive(archive.id);
      await refreshArchives();
      setStatusMessage({
        type: 'success',
        text: `Archive locale de l'année ${archive.annee} retirée du navigateur (le fichier ${archive.fileName} téléchargé reste utilisable sur votre ordinateur).`,
      });
      return;
    }

    if (action.kind === 'reset') {
      setLoadingMessage("Réinitialisation des données d'origine en cours...");
      try {
        await nextAnimationFrame();
        const seeded = resetToSeedDatabase();
        onUpdateDb(
          seeded,
          `Base réinitialisée aux données d'origine (${seeded.etudiants.length} étudiants).`
        );
        setStatusMessage({
          type: 'success',
          text: 'Jeu de données initial restauré avec succès.',
        });
      } finally {
        setLoadingMessage(null);
      }
    }
  };

  const quotaColor =
    storagePercent >= 80
      ? 'bg-red-600'
      : storagePercent >= 55
        ? 'bg-amber-500'
        : 'bg-blue-600';

  const confirmDeleteSummary =
    confirmModal?.kind === 'delete-year'
      ? (yearSummaries.find((s) => s.annee.id === confirmModal.anneeId) ?? null)
      : null;

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0">
      {/* Storage Quota & Summary Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-blue-50 text-blue-700 shrink-0">
              <HardDrive className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 font-display">
                Sauvegarde, Restauration &amp; Stockage Local
              </h2>
              <p className="text-xs text-slate-500">
                Export SQL complet ou par année scolaire (compatible WampServer / MySQL / phpMyAdmin)
              </p>
            </div>
          </div>

          <div className="text-left sm:text-right text-xs">
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {storageKB.toLocaleString('fr-FR')} Ko
            </span>
            <span className="text-slate-500">
              {' '}
              / {(LOCAL_STORAGE_LIMIT_KB / 1024).toFixed(0)} Mo ({storagePercent}
              %)
            </span>
          </div>
        </div>

        <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${quotaColor}`}
            style={{ width: `${storagePercent}%` }}
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-1">
          <div className="p-3 bg-slate-50 rounded border border-slate-200">
            <p className="text-slate-500">Étudiants</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums font-display">
              {db.etudiants.length.toLocaleString('fr-FR')}
            </p>
          </div>
          <div className="p-3 bg-slate-50 rounded border border-slate-200">
            <p className="text-slate-500">Inscriptions</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums font-display">
              {db.inscriptions.length.toLocaleString('fr-FR')}
            </p>
          </div>
          <div className="p-3 bg-slate-50 rounded border border-slate-200">
            <p className="text-slate-500">Mentions / Parcours</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums font-display">
              {db.mentions.length} / {db.parcours.length}
            </p>
          </div>
          <div className="p-3 bg-slate-50 rounded border border-slate-200">
            <p className="text-slate-500">Années / Facultés</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums font-display">
              {db.annees.length} / {db.facultes.length}
            </p>
          </div>
        </div>

        {storagePercent >= 80 && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Espace localStorage élevé ({storagePercent}%). Pensez à exporter
              une sauvegarde SQL externe ou à archiver/supprimer une ancienne
              année scolaire ci-dessous.
            </span>
          </div>
        )}

        {statusMessage && (
          <div
            className={`p-3 rounded text-xs flex items-start gap-2 border ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}
      </div>

      {/* Backup & Restore Actions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">
            1. Exporter une sauvegarde complète (.sql)
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            Télécharge l&apos;intégralité des 8 tables relationnelles (et les
            photos d&apos;identité en binaire) dans un fichier SQL horodaté,
            prêt à être importé dans WampServer / MySQL / phpMyAdmin.
          </p>
          <button
            type="button"
            onClick={() => exportDatabaseSql(db)}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            Télécharger la sauvegarde SQL
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">
            2. Importer / Restaurer depuis un fichier (.sql)
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            Analyse automatiquement le fichier SQL (sauvegarde complète, archive
            d&apos;année ou dump phpMyAdmin) avec{' '}
            <strong className="font-semibold text-slate-800">
              détection automatique des doublons multi-années (5 à 10 ans)
            </strong>{' '}
            par CIN, matricule, identité et filiation avant validation.
            Compatibilité conservée avec les anciennes archives .json.
          </p>
          <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer">
            <Upload className="w-4 h-4" />
            Choisir un fichier SQL à analyser &amp; importer
            <input
              type="file"
              accept=".sql,.json,application/sql,text/sql,text/plain"
              onChange={handleRestoreFile}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Danger / Maintenance Zone — Suppression par année scolaire avec sauvegarde préalable */}
      <div className="bg-white border border-red-200 rounded-lg p-5 sm:p-6 space-y-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-red-700">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <h3 className="text-sm font-semibold">
              Zone de réinitialisation et de suppression par année scolaire
            </h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            La suppression s&apos;effectue uniquement{' '}
            <strong className="font-semibold text-slate-800">
              par année scolaire
            </strong>
            . Avant toute suppression, une sauvegarde SQL dédiée de cette année
            est créée automatiquement (téléchargée sur votre poste et archivée
            ci-dessous) afin de pouvoir la restaurer ultérieurement sans affecter
            les autres années.
          </p>
        </div>

        {/* Sélecteur et actions par année scolaire */}
        {yearSummaries.length > 0 && selectedSummary ? (
          <div className="bg-red-50/40 border border-red-100 rounded-lg p-4 space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-end">
              <div className="space-y-1.5">
                <label
                  htmlFor="delete-academic-year-select"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Année scolaire concernée
                </label>
                <select
                  id="delete-academic-year-select"
                  value={selectedSummary.annee.id}
                  onChange={(e) => setSelectedAnneeId(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-400"
                >
                  {yearSummaries.map((s) => (
                    <option key={s.annee.id} value={s.annee.id}>
                      {s.annee.annee} — {s.inscriptionsCount.toLocaleString('fr-FR')}{' '}
                      inscription(s), {s.etudiantsCount.toLocaleString('fr-FR')}{' '}
                      étudiant(s)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="p-2.5 bg-white rounded border border-red-100">
                  <p className="text-[11px] text-slate-500 truncate">
                    Inscriptions
                  </p>
                  <p className="text-sm font-bold text-red-700 tabular-nums">
                    {selectedSummary.inscriptionsCount.toLocaleString('fr-FR')}
                  </p>
                </div>
                <div className="p-2.5 bg-white rounded border border-red-100">
                  <p className="text-[11px] text-slate-500 truncate">
                    Étudiants exclusifs
                  </p>
                  <p className="text-sm font-bold text-red-700 tabular-nums">
                    {selectedSummary.exclusiveEtudiantsCount.toLocaleString(
                      'fr-FR'
                    )}
                  </p>
                </div>
                <div className="p-2.5 bg-white rounded border border-slate-200">
                  <p className="text-[11px] text-slate-500 truncate">
                    Conservés (autres années)
                  </p>
                  <p className="text-sm font-bold text-slate-800 tabular-nums">
                    {selectedSummary.sharedEtudiantsCount.toLocaleString('fr-FR')}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  setConfirmModal({
                    kind: 'delete-year',
                    anneeId: selectedSummary.annee.id,
                  })
                }
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-700 inline-flex items-center gap-2 transition-colors"
              >
                <CalendarX2 className="w-4 h-4 shrink-0" />
                Sauvegarder puis supprimer l&apos;année{' '}
                {selectedSummary.annee.annee}
              </button>

              <button
                type="button"
                onClick={() => handleBackupYearOnly(selectedSummary.annee.id)}
                className="px-3.5 py-2 text-xs font-semibold text-blue-700 bg-white border border-blue-200 rounded-md hover:bg-blue-50 inline-flex items-center gap-2 transition-colors"
              >
                <Download className="w-4 h-4 shrink-0" />
                Sauvegarder l&apos;année {selectedSummary.annee.annee} sans
                supprimer
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
            Aucune année scolaire présente dans la base locale. Vous pouvez
            restaurer une année depuis les archives ci-dessous ou importer un
            fichier SQL.
          </div>
        )}

        {/* Archives des années sauvegardées / supprimées */}
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Archive className="w-4 h-4 text-blue-700 shrink-0" />
              <h4 className="text-xs sm:text-sm font-semibold text-slate-900">
                Archives des années scolaires sauvegardées ({archives.length})
              </h4>
            </div>

            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-md cursor-pointer transition-colors">
              <Upload className="w-3.5 h-3.5 shrink-0" />
              Restaurer une année depuis un fichier (.sql)
              <input
                type="file"
                accept=".sql,application/sql,text/sql,text/plain"
                onChange={handleRestoreYearFile}
                className="hidden"
              />
            </label>
          </div>

          {archives.length === 0 ? (
            <p className="text-xs text-slate-500">
              Aucune archive locale enregistrée pour le moment. Chaque
              suppression d&apos;année crée automatiquement une sauvegarde ici
              ainsi qu&apos;un fichier <span className="font-mono">.sql</span>{' '}
              téléchargé sur votre ordinateur.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-md overflow-hidden">
              {archives.map((archive) => {
                const alreadyPresent = db.annees.some(
                  (a) =>
                    a.annee.trim().toLowerCase() ===
                    archive.annee.trim().toLowerCase()
                );
                return (
                  <div
                    key={archive.id}
                    className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 font-mono font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded">
                          {archive.annee}
                        </span>
                        <span className="font-medium text-slate-800">
                          {archive.inscriptionsCount.toLocaleString('fr-FR')}{' '}
                          inscription(s) ·{' '}
                          {archive.etudiantsCount.toLocaleString('fr-FR')}{' '}
                          étudiant(s)
                        </span>
                        {alreadyPresent && (
                          <span className="px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded">
                            Présente dans la base
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">
                        Sauvegardée le {formatArchiveDate(archive.createdAt)} ·{' '}
                        {archive.sizeKB.toLocaleString('fr-FR')} Ko ·{' '}
                        <span className="font-mono">{archive.fileName}</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmModal({
                            kind: 'restore-archive',
                            archive,
                          })
                        }
                        className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 inline-flex items-center gap-1.5 transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Restaurer
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadSqlFile(archive.sql, archive.fileName)
                        }
                        title={`Télécharger ${archive.fileName}`}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        .sql
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmModal({
                            kind: 'delete-archive',
                            archive,
                          })
                        }
                        title="Retirer cette archive locale du navigateur"
                        aria-label={`Retirer l'archive locale ${archive.annee}`}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Maintenance secondaire : réinitialisation aux données d'origine */}
        <div className="border-t border-red-100 pt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-slate-500">
            Pour revenir au jeu de données de démonstration initial :
          </p>
          <button
            type="button"
            onClick={() => setConfirmModal({ kind: 'reset' })}
            className="px-4 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 inline-flex items-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            Réinitialiser aux données initiales (727 étudiants)
          </button>
        </div>
      </div>

      {/* Confirmation Dialog */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            className={`bg-white rounded-lg shadow-xl w-full border border-slate-200 p-6 space-y-4 max-h-[90vh] overflow-y-auto ${
              confirmModal.kind === 'sql-import' ? 'max-w-xl' : 'max-w-md'
            }`}
          >
            {confirmModal.kind === 'sql-import' && (
              <>
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-full bg-blue-50 text-blue-700 shrink-0">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div className="space-y-1 text-xs min-w-0 flex-1">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Analyse SQL &amp; détection automatique des doublons
                    </h4>
                    <p className="text-slate-600 break-words">
                      Fichier :{' '}
                      <span className="font-mono font-semibold text-slate-800">
                        {confirmModal.preview.fileName}
                      </span>{' '}
                      · Année(s) détectée(s) :{' '}
                      <strong className="text-blue-800">
                        {confirmModal.preview.incomingAnnees.join(', ') || '—'}
                      </strong>
                    </p>
                  </div>
                </div>

                {/* Bilan de détection des doublons */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2.5 bg-blue-50/70 border border-blue-200 rounded-md">
                    <p className="text-[11px] text-blue-800">
                      Déjà connus (multi-ans)
                    </p>
                    <p className="text-base font-bold text-blue-900 tabular-nums">
                      {confirmModal.preview.matchedExistingStudents.toLocaleString(
                        'fr-FR'
                      )}
                    </p>
                  </div>
                  <div className="p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-md">
                    <p className="text-[11px] text-emerald-800">
                      Nouveaux étudiants
                    </p>
                    <p className="text-base font-bold text-emerald-900 tabular-nums">
                      {confirmModal.preview.addedStudentsInMerge.toLocaleString(
                        'fr-FR'
                      )}
                    </p>
                  </div>
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md">
                    <p className="text-[11px] text-slate-600">
                      Inscriptions ajoutées
                    </p>
                    <p className="text-base font-bold text-slate-900 tabular-nums">
                      {confirmModal.preview.addedInscriptionsInMerge.toLocaleString(
                        'fr-FR'
                      )}
                    </p>
                  </div>
                  <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-md">
                    <p className="text-[11px] text-amber-800">
                      Doublons bloqués
                    </p>
                    <p className="text-base font-bold text-amber-900 tabular-nums">
                      {(
                        confirmModal.preview
                          .skippedDuplicateInscriptionsInMerge +
                        confirmModal.preview.intraFileDuplicateStudents
                      ).toLocaleString('fr-FR')}
                    </p>
                  </div>
                </div>

                {(confirmModal.preview.intraFileDuplicateStudents > 0 ||
                  confirmModal.preview.maxMultiYearSpan >= 2) && (
                  <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-md text-xs text-blue-950 space-y-1">
                    {confirmModal.preview.maxMultiYearSpan >= 2 && (
                      <p>
                        Cohérence multi-années détectée : suivi continu jusqu&apos;à{' '}
                        <strong>
                          {confirmModal.preview.maxMultiYearSpan} année(s)
                        </strong>{' '}
                        par étudiant sans création de doublon.
                      </p>
                    )}
                    {confirmModal.preview.intraFileDuplicateStudents > 0 && (
                      <p>
                        <strong>
                          {confirmModal.preview.intraFileDuplicateStudents}
                        </strong>{' '}
                        fiche(s) étudiant dupliquée(s) sur plusieurs années à
                        l&apos;intérieur même du fichier SQL seront consolidées
                        automatiquement en une seule fiche par étudiant.
                      </p>
                    )}
                  </div>
                )}

                {confirmModal.preview.matchedSamples.length > 0 && (
                  <div className="border border-slate-200 rounded-md overflow-hidden">
                    <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-700">
                      Exemples d&apos;étudiants existants rattachés
                      automatiquement (
                      {confirmModal.preview.matchedExistingStudents} au total)
                    </div>
                    <div className="divide-y divide-slate-100 max-h-36 overflow-y-auto text-[11px]">
                      {confirmModal.preview.matchedSamples.map((s, idx) => (
                        <div
                          key={`${s.nom}-${s.prenom}-${idx}`}
                          className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2"
                        >
                          <span className="font-semibold text-slate-800">
                            {s.nom} {s.prenom}
                          </span>
                          <span className="text-slate-500">
                            {formatMatchReasonLabel(s.reason)}
                            {s.existingAnnees.length > 0
                              ? ` · déjà : ${s.existingAnnees.join(', ')}`
                              : ''}
                            {s.incomingAnnees.length > 0
                              ? ` → +${s.incomingAnnees.join(', ')}`
                              : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Choix de la stratégie d'importation */}
                <div className="space-y-2 text-xs">
                  <p className="font-semibold text-slate-800">
                    Mode d&apos;importation SQL
                  </p>
                  <label className="flex items-start gap-2.5 p-2.5 rounded-md border border-slate-200 hover:bg-slate-50 cursor-pointer">
                    <input
                      type="radio"
                      name="sql-import-mode"
                      checked={confirmModal.mode === 'merge_deduplicate'}
                      onChange={() =>
                        setConfirmModal({
                          ...confirmModal,
                          mode: 'merge_deduplicate',
                        })
                      }
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="text-slate-900">
                        Fusionner avec détection automatique des doublons
                        (recommandé multi-années)
                      </strong>
                      <span className="block text-[11px] text-slate-500">
                        Conserve toutes les années existantes, rattache les
                        étudiants réinscrits (5–10 ans) à leur fiche unique et
                        ignore les doublons exacts.
                      </span>
                    </span>
                  </label>

                  {!confirmModal.yearOnlySource && (
                    <>
                      <label className="flex items-start gap-2.5 p-2.5 rounded-md border border-slate-200 hover:bg-slate-50 cursor-pointer">
                        <input
                          type="radio"
                          name="sql-import-mode"
                          checked={confirmModal.mode === 'replace_deduplicate'}
                          onChange={() =>
                            setConfirmModal({
                              ...confirmModal,
                              mode: 'replace_deduplicate',
                            })
                          }
                          className="mt-0.5"
                        />
                        <span>
                          <strong className="text-slate-900">
                            Remplacer toute la base locale avec dédoublonnage
                            multi-années
                          </strong>
                          <span className="block text-[11px] text-slate-500">
                            Remplace les tables locales par ce fichier SQL tout
                            en consolidant les étudiants présents sur plusieurs
                            années.
                          </span>
                        </span>
                      </label>

                      <label className="flex items-start gap-2.5 p-2.5 rounded-md border border-slate-200 hover:bg-slate-50 cursor-pointer">
                        <input
                          type="radio"
                          name="sql-import-mode"
                          checked={confirmModal.mode === 'replace_exact'}
                          onChange={() =>
                            setConfirmModal({
                              ...confirmModal,
                              mode: 'replace_exact',
                            })
                          }
                          className="mt-0.5"
                        />
                        <span>
                          <strong className="text-slate-900">
                            Remplacer à l&apos;identique (restauration brute)
                          </strong>
                          <span className="block text-[11px] text-slate-500">
                            Restaure exactement le contenu du fichier SQL sans
                            fusion ni modification.
                          </span>
                        </span>
                      </label>
                    </>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setConfirmModal(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmAction}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700"
                  >
                    {confirmModal.mode === 'merge_deduplicate'
                      ? 'Fusionner sans doublon'
                      : 'Remplacer la base'}
                  </button>
                </div>
              </>
            )}

            {confirmModal.kind === 'delete-year' && confirmDeleteSummary && (
              <>
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-full bg-red-50 text-red-600 shrink-0">
                    <CalendarX2 className="w-5 h-5" />
                  </div>
                  <div className="space-y-2 text-xs">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Sauvegarder et supprimer l&apos;année{' '}
                      {confirmDeleteSummary.annee.annee} ?
                    </h4>
                    <ol className="list-decimal pl-4 space-y-1 text-slate-600">
                      <li>
                        <strong className="text-slate-800">
                          Sauvegarde automatique préalable
                        </strong>{' '}
                        : un fichier{' '}
                        <span className="font-mono text-slate-800">.sql</span>{' '}
                        de l&apos;année {confirmDeleteSummary.annee.annee} sera
                        téléchargé et enregistré dans vos archives restaurables.
                      </li>
                      <li>
                        <strong className="text-slate-800">
                          Suppression ciblée
                        </strong>{' '}
                        :{' '}
                        {confirmDeleteSummary.inscriptionsCount.toLocaleString(
                          'fr-FR'
                        )}{' '}
                        inscription(s) et{' '}
                        {confirmDeleteSummary.exclusiveEtudiantsCount.toLocaleString(
                          'fr-FR'
                        )}{' '}
                        étudiant(s) uniquement inscrit(s) sur cette année seront
                        supprimés.
                        {confirmDeleteSummary.sharedEtudiantsCount > 0 && (
                          <>
                            {' '}
                            Les{' '}
                            {confirmDeleteSummary.sharedEtudiantsCount.toLocaleString(
                              'fr-FR'
                            )}{' '}
                            étudiant(s) également inscrit(s) dans d&apos;autres
                            années seront conservés.
                          </>
                        )}
                      </li>
                    </ol>
                    <p className="text-[11px] text-slate-500">
                      Les autres années scolaires ainsi que les facultés,
                      domaines, mentions, niveaux et parcours restent intacts.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setConfirmModal(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmAction}
                    className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-700"
                  >
                    Sauvegarder et supprimer
                  </button>
                </div>
              </>
            )}

            {confirmModal.kind === 'restore-archive' && (
              <>
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-full bg-emerald-50 text-emerald-700 shrink-0">
                    <RotateCcw className="w-5 h-5" />
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Restaurer l&apos;année {confirmModal.archive.annee} ?
                    </h4>
                    <p className="text-slate-600">
                      Cette opération réintègre les{' '}
                      {confirmModal.archive.inscriptionsCount.toLocaleString(
                        'fr-FR'
                      )}{' '}
                      inscription(s) et{' '}
                      {confirmModal.archive.etudiantsCount.toLocaleString(
                        'fr-FR'
                      )}{' '}
                      étudiant(s) sauvegardés le{' '}
                      {formatArchiveDate(confirmModal.archive.createdAt)} sans
                      effacer les autres années déjà présentes.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setConfirmModal(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmAction}
                    className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700"
                  >
                    Restaurer l&apos;année
                  </button>
                </div>
              </>
            )}

            {confirmModal.kind === 'delete-archive' && (
              <>
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-full bg-red-50 text-red-600 shrink-0">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Retirer l&apos;archive locale {confirmModal.archive.annee}{' '}
                      ?
                    </h4>
                    <p className="text-slate-600">
                      L&apos;archive sera retirée de la liste du navigateur. Si
                      vous avez conservé le fichier{' '}
                      <span className="font-mono">
                        {confirmModal.archive.fileName}
                      </span>{' '}
                      sur votre ordinateur, vous pourrez toujours le restaurer
                      plus tard.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setConfirmModal(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmAction}
                    className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-700"
                  >
                    Retirer l&apos;archive
                  </button>
                </div>
              </>
            )}

            {confirmModal.kind === 'reset' && (
              <>
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-full bg-amber-50 text-amber-600 shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div className="space-y-1 text-xs">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Réinitialiser la base ?
                    </h4>
                    <p className="text-slate-600">
                      Toutes les modifications locales non sauvegardées seront
                      remplacées par le jeu de données initial.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setConfirmModal(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmAction}
                    className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-700"
                  >
                    Confirmer
                  </button>
                </div>
              </>
            )}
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
