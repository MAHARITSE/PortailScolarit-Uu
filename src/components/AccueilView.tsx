import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { resolveAssetUrl } from '../services/assetUrl';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  Layers,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { computeCardPrintMetrics } from '../services/cardPrintLayout';
import {
  buildDoubleFiliereCountMap,
  buildNiveauFilterOptions,
  enrichInscriptions,
  exportInscriptionsToXlsx,
  findAddedInscriptionIds,
  formatDateFR,
  getBirthdateAnomalyReason,
  isDoubleFiliereInscription,
  loadCertificateSettings,
  loadDocumentTemplates,
  mergeSelectedInscriptionIds,
  normalizeNiveauKey,
  saveCertificateSettings,
  splitPinnedAndUnselectedInscriptions,
} from '../services/database';
import {
  CertificateSettings,
  EnrichedInscription,
  ScolariteDatabase,
} from '../types/scolarite';
import { BatchReinscriptionModal } from './BatchReinscriptionModal';
import { CertificateDocument } from './CertificateDocument';
import { CertificatePrintSheets } from './CertificatePrintSheets';
import { LoadingWaitModal, nextAnimationFrame } from './LoadingWaitModal';
import { ResponsiveDocumentFrame } from './ResponsiveDocumentFrame';
import { StudentCardPrintSheets } from './StudentCardPrintSheets';
import { StudentDetailModal } from './StudentDetailModal';
import { StudentInscriptionModal } from './StudentInscriptionModal';

interface AccueilViewProps {
  db: ScolariteDatabase;
  /** Année universitaire de travail (une seule à la fois) */
  anneeActive: string;
  onUpdateDb: (nextDb: ScolariteDatabase, toastMessage?: string) => void;
  initialQuickFilter?: QuickFilterMode;
  onClearInitialFilter?: () => void;
}

const CERT_CHUNK_SIZE = 150;
const SELECTED_INSCRIPTIONS_STORAGE_KEY =
  'portail_scolarite_uu_selected_inscriptions_v1';

function loadStoredSelectedIds(): Set<number> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.sessionStorage.getItem(SELECTED_INSCRIPTIONS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter(
        (id): id is number => typeof id === 'number' && Number.isFinite(id)
      )
    );
  } catch {
    return new Set();
  }
}

export type QuickFilterMode =
  | 'all'
  | 'male'
  | 'female'
  | 'double_filiere'
  | 'no_cin'
  | 'anomalies';

type SortKey =
  | 'reference'
  | 'numInscription'
  | 'nom'
  | 'prenom'
  | 'dateNaissance'
  | 'faculte'
  | 'mention'
  | 'niveau'
  | 'annee';

export function AccueilView({
  db,
  anneeActive,
  onUpdateDb,
  initialQuickFilter = 'all',
  onClearInitialFilter,
}: AccueilViewProps) {
  const [selectedFaculte, setSelectedFaculte] = useState<string>('');
  const [selectedDomaine, setSelectedDomaine] = useState<string>('');
  const [selectedMention, setSelectedMention] = useState<string>('');
  const [selectedNiveau, setSelectedNiveau] = useState<string>('');
  const [selectedParcours, setSelectedParcours] = useState<string>('');
  const [quickFilter, setQuickFilter] = useState<QuickFilterMode>(initialQuickFilter);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [sortKey, setSortKey] = useState<SortKey>('nom');
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(() =>
    loadStoredSelectedIds()
  );
  const [showSelectedList, setShowSelectedList] = useState<boolean>(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const ids = Array.from(selectedIds);
      if (ids.length === 0) {
        window.sessionStorage.removeItem(SELECTED_INSCRIPTIONS_STORAGE_KEY);
      } else {
        window.sessionStorage.setItem(
          SELECTED_INSCRIPTIONS_STORAGE_KEY,
          JSON.stringify(ids)
        );
      }
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [selectedIds]);

  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [editingRow, setEditingRow] = useState<EnrichedInscription | null>(null);
  const [reinscribeId, setReinscribeId] = useState<number | null>(null);
  const [detailStudentId, setDetailStudentId] = useState<number | null>(null);
  const [batchReinscribeOpen, setBatchReinscribeOpen] = useState<boolean>(false);

  const [certificateRow, setCertificateRow] = useState<EnrichedInscription | null>(null);
  const [batchPrintActive, setBatchPrintActive] = useState<boolean>(false);
  const [batchCardPrint, setBatchCardPrint] = useState<boolean>(false);
  const [batchCertRecords, setBatchCertRecords] = useState<EnrichedInscription[]>([]);
  const [batchCardRecords, setBatchCardRecords] = useState<EnrichedInscription[]>([]);
  const [printLoading, setPrintLoading] = useState<{
    message: string;
    processed?: number;
    total?: number;
  } | null>(null);
  const printJobIdRef = useRef(0);
  const [deleteTarget, setDeleteTarget] = useState<EnrichedInscription | null>(null);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState<boolean>(false);
  const [pendingExcelExportRows, setPendingExcelExportRows] = useState<
    EnrichedInscription[] | null
  >(null);

  // Options d'édition des certificats (date affichée) & vérificateur QR
  const [certSettings, setCertSettings] = useState<CertificateSettings>(() => ({
    ...loadCertificateSettings(),
    signatoryTitle: '',
    signatoryName: '',
    showFiliation: true,
  }));
  const [showCertOptions, setShowCertOptions] = useState<boolean>(false);
  const [enlargedPhoto, setEnlargedPhoto] = useState<{
    src: string;
    name: string;
  } | null>(null);

  const updateCertSettings = (patch: Partial<CertificateSettings>) => {
    setCertSettings((prev) => {
      const next = { ...prev, ...patch };
      saveCertificateSettings(next);
      return next;
    });
  };

  useEffect(() => {
    if (initialQuickFilter && initialQuickFilter !== 'all') {
      setQuickFilter(initialQuickFilter);
      setPage(1);
      onClearInitialFilter?.();
    }
  }, [initialQuickFilter, onClearInitialFilter]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modalOpen) {
        if (enlargedPhoto) setEnlargedPhoto(null);
        else if (certificateRow) setCertificateRow(null);
        else if (deleteTarget) setDeleteTarget(null);
        else if (bulkDeleteOpen) setBulkDeleteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enlargedPhoto, certificateRow, deleteTarget, bulkDeleteOpen, modalOpen]);

  useEffect(() => {
    const onAfterPrint = () => {
      setBatchCardPrint(false);
      setBatchPrintActive(false);
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, []);

  // Une seule année universitaire de travail : celle choisie dans l'en-tête
  const effectiveAnnee = anneeActive;

  const docTemplates = useMemo(() => loadDocumentTemplates(), [db]);
  const allEnriched = useMemo(
    () => enrichInscriptions(db, effectiveAnnee),
    [db, effectiveAnnee]
  );
  const liveCertificateRow = useMemo(() => {
    if (!certificateRow) return null;
    return (
      allEnriched.find((r) => r.idInscription === certificateRow.idInscription) ??
      certificateRow
    );
  }, [allEnriched, certificateRow]);
  const liveBatchCardRecords = useMemo(() => {
    if (batchCardRecords.length === 0) return batchCardRecords;
    const byId = new Map(allEnriched.map((r) => [r.idInscription, r]));
    return batchCardRecords.map((r) => byId.get(r.idInscription) ?? r);
  }, [allEnriched, batchCardRecords]);


  const faculteOptions = useMemo(
    () => db.facultes.map((f) => f.faculte).sort((a, b) => a.localeCompare(b, 'fr')),
    [db.facultes]
  );

  const domaineOptions = useMemo(() => {
    const facObj = db.facultes.find((f) => f.faculte === selectedFaculte);
    return db.domaines
      .filter((d) => !facObj || d.idFaculte === facObj.id)
      .map((d) => d.domaine)
      .sort((a, b) => a.localeCompare(b, 'fr'));
  }, [db.facultes, db.domaines, selectedFaculte]);

  const mentionOptions = useMemo(() => {
    const facObj = db.facultes.find((f) => f.faculte === selectedFaculte);
    const domObj = db.domaines.find(
      (d) => d.domaine === selectedDomaine && (!facObj || d.idFaculte === facObj.id)
    );
    const validDomIds = domObj
      ? [domObj.id]
      : facObj
        ? db.domaines.filter((d) => d.idFaculte === facObj.id).map((d) => d.id)
        : null;
    return db.mentions
      .filter((m) => !validDomIds || validDomIds.includes(m.idDomaine))
      .map((m) => m.mention)
      .sort((a, b) => a.localeCompare(b, 'fr'));
  }, [db.facultes, db.domaines, db.mentions, selectedFaculte, selectedDomaine]);

  // Niveaux présents dans les inscriptions, alias fusionnés ("L1" ≡ "Licence 1")
  const niveauOptions = useMemo(
    () => buildNiveauFilterOptions(allEnriched.map((row) => row.niveau)),
    [allEnriched]
  );

  const selectedNiveauIds = useMemo(
    () =>
      new Set(
        db.niveaux
          .filter((n) => normalizeNiveauKey(n.niveau) === selectedNiveau)
          .map((n) => n.id)
      ),
    [db.niveaux, selectedNiveau]
  );

  const selectedNiveauLabel = useMemo(
    () =>
      niveauOptions.find((option) => option.key === selectedNiveau)?.label ?? '',
    [niveauOptions, selectedNiveau]
  );

  const parcoursOptions = useMemo(() => {
    const menObj = db.mentions.find((m) => m.mention === selectedMention);
    return db.parcours
      .filter(
        (p) =>
          (!menObj || p.idMention === menObj.id) &&
          (!selectedNiveau || selectedNiveauIds.has(p.idNiveau))
      )
      .map((p) => p.parcours)
      .sort((a, b) => a.localeCompare(b, 'fr'));
  }, [db.mentions, db.parcours, selectedMention, selectedNiveau, selectedNiveauIds]);

  // Base filtered rows before quick filter (used to compute chip counts)
  const baseFilteredRows = useMemo(() => {
    const tokens = searchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return allEnriched.filter((row) => {
      if (row.annee !== effectiveAnnee) return false;
      if (selectedFaculte && row.faculte !== selectedFaculte) return false;
      if (selectedDomaine && row.domaine !== selectedDomaine) return false;
      if (selectedMention && row.mention !== selectedMention) return false;
      if (selectedNiveau && normalizeNiveauKey(row.niveau) !== selectedNiveau) return false;
      if (selectedParcours && row.parcours !== selectedParcours) return false;

      if (tokens.length > 0) {
        const haystack =
          `${row.nom} ${row.prenom} ${row.reference} ${row.numInscription} ${row.numInscriptionPedagogique} ${row.numeroCin} ${row.mention} ${row.telephone} ${row.email} ${row.adresse}`.toLowerCase();
        if (!tokens.every((t) => haystack.includes(t))) return false;
      }
      return true;
    });
  }, [
    allEnriched,
    effectiveAnnee,
    selectedFaculte,
    selectedDomaine,
    selectedMention,
    selectedNiveau,
    selectedParcours,
    searchQuery,
  ]);

  const doubleFiliereCounts = useMemo(
    () => buildDoubleFiliereCountMap(db.inscriptions),
    [db.inscriptions]
  );

  const quickCounts = useMemo(() => {
    let male = 0;
    let female = 0;
    let doubleFiliere = 0;
    let noCin = 0;
    let anomalies = 0;
    for (const r of baseFilteredRows) {
      if (r.sexeNormalized === 'M') male++;
      else if (r.sexeNormalized === 'F') female++;
      if (isDoubleFiliereInscription(doubleFiliereCounts, r)) doubleFiliere++;
      if (!r.numeroCin.trim()) noCin++;
      if (getBirthdateAnomalyReason(r.dateNaissance) || (r.sexe !== 'M' && r.sexe !== 'F')) {
        anomalies++;
      }
    }
    return {
      all: baseFilteredRows.length,
      male,
      female,
      double_filiere: doubleFiliere,
      no_cin: noCin,
      anomalies,
    };
  }, [baseFilteredRows, doubleFiliereCounts]);

  const filteredRows = useMemo(() => {
    const list = baseFilteredRows.filter((row) => {
      if (quickFilter === 'male') return row.sexeNormalized === 'M';
      if (quickFilter === 'female') return row.sexeNormalized === 'F';
      if (quickFilter === 'double_filiere') {
        return isDoubleFiliereInscription(doubleFiliereCounts, row);
      }
      if (quickFilter === 'no_cin') return !row.numeroCin.trim();
      if (quickFilter === 'anomalies') {
        return (
          Boolean(getBirthdateAnomalyReason(row.dateNaissance)) ||
          (row.sexe !== 'M' && row.sexe !== 'F')
        );
      }
      return true;
    });

    list.sort((a, b) => {
      const av = String(a[sortKey] ?? '');
      const bv = String(b[sortKey] ?? '');
      const cmp = av.localeCompare(bv, 'fr', { sensitivity: 'base', numeric: true });
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [baseFilteredRows, quickFilter, doubleFiliereCounts, sortKey, sortAsc]);

  const { pinnedSelectedRows: selectedRows, unselectedFilteredRows } = useMemo(
    () =>
      splitPinnedAndUnselectedInscriptions(
        allEnriched,
        filteredRows,
        selectedIds
      ),
    [allEnriched, filteredRows, selectedIds]
  );

  const totalPages = Math.max(
    1,
    Math.ceil(unselectedFilteredRows.length / pageSize)
  );
  const safePage = Math.min(page, totalPages);
  const paginatedUnselectedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return unselectedFilteredRows.slice(start, start + pageSize);
  }, [unselectedFilteredRows, safePage, pageSize]);

  // Les étudiants cochés restent toujours épinglés en tête de liste (fixes même pendant une recherche)
  const displayedRows = useMemo(
    () => [...selectedRows, ...paginatedUnselectedRows],
    [selectedRows, paginatedUnselectedRows]
  );

  const selectedInFilteredCount = useMemo(
    () =>
      filteredRows.reduce(
        (count, r) => count + (selectedIds.has(r.idInscription) ? 1 : 0),
        0
      ),
    [filteredRows, selectedIds]
  );

  const selectedOutsideFilterCount = Math.max(
    0,
    selectedRows.length - selectedInFilteredCount
  );

  const allPageSelected =
    filteredRows.length > 0 && paginatedUnselectedRows.length === 0;

  const activeMentionsCount = useMemo(
    () => new Set(filteredRows.map((r) => r.mention)).size,
    [filteredRows]
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc(!sortAsc);
    } else {
      setSortKey(key);
      setSortAsc(true);
    }
    setPage(1);
  };

  const resetFilters = () => {
    setSelectedFaculte('');
    setSelectedDomaine('');
    setSelectedMention('');
    setSelectedNiveau('');
    setSelectedParcours('');
    setQuickFilter('all');
    setSearchQuery('');
    setPage(1);
  };

  const toggleSelectRow = (idInscription: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(idInscription)) next.delete(idInscription);
      else next.add(idInscription);
      return next;
    });
  };

  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        filteredRows.forEach((r) => next.delete(r.idInscription));
      } else {
        paginatedUnselectedRows.forEach((r) => next.add(r.idInscription));
      }
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filteredRows.forEach((r) => next.add(r.idInscription));
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    setShowSelectedList(false);
  };

  // Ouvre la fiche dossier tout en gardant la sélection active et en sélectionnant cet étudiant
  const openStudentDetail = (row: EnrichedInscription) => {
    setSelectedIds((prev) =>
      mergeSelectedInscriptionIds(prev, [row.idInscription])
    );
    setDetailStudentId(row.idEtudiant);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const next = structuredClone(db);
    next.inscriptions = next.inscriptions.filter((i) => i.id !== deleteTarget.idInscription);
    const stillHasInscription = next.inscriptions.some(
      (i) => i.idEtudiant === deleteTarget.idEtudiant
    );
    if (!stillHasInscription) {
      next.etudiants = next.etudiants.filter((e) => e.id !== deleteTarget.idEtudiant);
    }
    onUpdateDb(
      next,
      `Inscription de ${deleteTarget.nom} ${deleteTarget.prenom} supprimée.`
    );
    setSelectedIds((prev) => {
      const s = new Set(prev);
      s.delete(deleteTarget.idInscription);
      return s;
    });
    setDeleteTarget(null);
  };

  const confirmBulkDelete = () => {
    if (selectedRows.length === 0) return;
    const toRemoveIds = new Set(selectedRows.map((r) => r.idInscription));
    const affectedStudentIds = new Set(selectedRows.map((r) => r.idEtudiant));
    const next = structuredClone(db);
    next.inscriptions = next.inscriptions.filter((i) => !toRemoveIds.has(i.id));
    next.etudiants = next.etudiants.filter(
      (e) =>
        !affectedStudentIds.has(e.id) ||
        next.inscriptions.some((i) => i.idEtudiant === e.id)
    );
    onUpdateDb(next, `${selectedRows.length} inscription(s) supprimée(s).`);
    setSelectedIds(new Set());
    setBulkDeleteOpen(false);
  };

  const openCertificate = (row: EnrichedInscription) => {
    setBatchPrintActive(false);
    setCertificateRow(row);
  };

  const cancelPrintPreparation = () => {
    printJobIdRef.current++;
    setPrintLoading(null);
    setBatchPrintActive(false);
    setBatchCardPrint(false);
    setBatchCertRecords([]);
    setBatchCardRecords([]);
  };

  const handlePrintCertificates = async (targets: EnrichedInscription[]) => {
    if (targets.length === 0) return;
    const jobId = ++printJobIdRef.current;
    const total = targets.length;

    setPrintLoading({
      message:
        total > 1
          ? `Chargement de l'état pour ${total.toLocaleString('fr-FR')} certificats...`
          : "Chargement de l'état d'impression...",
      processed: total > 1 ? 0 : undefined,
      total: total > 1 ? total : undefined,
    });
    setCertificateRow(null);
    setBatchCardPrint(false);
    setBatchCertRecords([]);
    setBatchPrintActive(true);

    await nextAnimationFrame();
    if (printJobIdRef.current !== jobId) return;

    const prepared = targets;

    const RENDER_BATCH = 20;
    if (prepared.length <= RENDER_BATCH) {
      setBatchCertRecords(prepared);
      await nextAnimationFrame();
      await nextAnimationFrame();
    } else {
      for (let end = RENDER_BATCH; end < prepared.length + RENDER_BATCH; end += RENDER_BATCH) {
        if (printJobIdRef.current !== jobId) return;
        const clampedEnd = Math.min(end, prepared.length);
        setBatchCertRecords(prepared.slice(0, clampedEnd));
        setPrintLoading({
          message: "Préparation des certificats pour l'impression...",
          processed: clampedEnd,
          total: prepared.length,
        });
        await nextAnimationFrame();
      }
      await nextAnimationFrame();
    }

    if (printJobIdRef.current !== jobId) return;
    setPrintLoading(null);
    await nextAnimationFrame();
    if (printJobIdRef.current !== jobId) return;
    window.print();
  };

  const handlePrintCards = async (records: EnrichedInscription[]) => {
    if (records.length === 0) return;
    const jobId = ++printJobIdRef.current;
    const targets = records.slice(0, 200);
    const total = targets.length;

    setPrintLoading({
      message:
        total > 1
          ? `Chargement de l'état pour ${total.toLocaleString('fr-FR')} cartes...`
          : "Chargement de l'état d'impression...",
      processed: total > 1 ? 0 : undefined,
      total: total > 1 ? total : undefined,
    });
    setCertificateRow(null);
    setBatchPrintActive(false);
    setBatchCardRecords([]);
    setBatchCardPrint(true);

    await nextAnimationFrame();
    if (printJobIdRef.current !== jobId) return;

    const RENDER_BATCH = 20;
    if (targets.length <= RENDER_BATCH) {
      setBatchCardRecords(targets);
      await nextAnimationFrame();
      await nextAnimationFrame();
    } else {
      for (let end = RENDER_BATCH; end < targets.length + RENDER_BATCH; end += RENDER_BATCH) {
        if (printJobIdRef.current !== jobId) return;
        const clampedEnd = Math.min(end, targets.length);
        setBatchCardRecords(targets.slice(0, clampedEnd));
        setPrintLoading({
          message: "Préparation des cartes d'étudiant pour l'impression...",
          processed: clampedEnd,
          total: targets.length,
        });
        await nextAnimationFrame();
      }
      await nextAnimationFrame();
    }

    if (printJobIdRef.current !== jobId) return;
    setPrintLoading(null);
    await nextAnimationFrame();
    if (printJobIdRef.current !== jobId) return;
    window.print();
  };

  const handlePrintSingleCard = async (record: EnrichedInscription) => {
    await handlePrintCards([record]);
  };

  const handlePrintRoster = async () => {
    setBatchPrintActive(false);
    setBatchCardPrint(false);
    setCertificateRow(null);
    if (filteredRows.length > 150) {
      setPrintLoading({
        message: `Chargement de la liste (${filteredRows.length.toLocaleString('fr-FR')} étudiants)...`,
      });
      await nextAnimationFrame();
      await nextAnimationFrame();
      setPrintLoading(null);
      await nextAnimationFrame();
      window.print();
    } else {
      setTimeout(() => window.print(), 40);
    }
  };

  const defaultAnneeId =
    db.annees.find((a) => a.annee === effectiveAnnee)?.id ?? db.annees[0]?.id;

  const isCertificatePrinting =
    Boolean(certificateRow) || batchPrintActive || batchCardPrint;

  const activeCascadeFilterCount = [
    selectedFaculte,
    selectedDomaine,
    selectedMention,
    selectedNiveau,
    selectedParcours,
  ].filter(Boolean).length;

  const hasAnyActiveFilter =
    activeCascadeFilterCount > 0 ||
    quickFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const certChunkCount = Math.ceil(filteredRows.length / CERT_CHUNK_SIZE);
  const cardPerSheetLabel =
    docTemplates.carte.card.sheetLayout === 'pair'
      ? '1 carte par feuille A4 (recto / verso côte à côte)'
      : `${computeCardPrintMetrics(docTemplates.carte).perSheet} cartes par feuille A4 (recto / verso)`;

  return (
    <div className="space-y-3 sm:space-y-4 min-w-0 print:space-y-0">
      {/* Main interactive workspace: ALWAYS hidden in print when a certificate print is active, and hidden in print because we have a dedicated clean print roster */}
      <div className="no-print space-y-3 sm:space-y-4 min-w-0">
        {/* Toolbar & Cascading Filters (FEN_Acceuil1) — allégé */}
        <div className="bg-white border border-slate-200/90 rounded-lg p-3 sm:p-3.5 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2">
            <div className="relative w-full sm:flex-1 sm:min-w-[240px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Rechercher nom, réf., n° inscr., CIN, tél..."
                className="w-full pl-9 pr-8 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setPage(1);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Effacer la recherche"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMobileFiltersOpen((v) => !v)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md border inline-flex items-center gap-1.5 whitespace-nowrap ${
                  mobileFiltersOpen || activeCascadeFilterCount > 0
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Filtres
                {activeCascadeFilterCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-semibold bg-blue-600 text-white">
                    {activeCascadeFilterCount}
                  </span>
                )}
              </button>
              {hasAnyActiveFilter && (
                <button
                  type="button"
                  onClick={resetFilters}
                  title="Réinitialiser les filtres et la recherche"
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Réinitialiser</span>
                </button>
              )}
              {!isMobile && (
                <>
                  <button
                    type="button"
                    onClick={handlePrintRoster}
                    disabled={filteredRows.length === 0}
                    title="Imprimer la liste affichée"
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Liste</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingExcelExportRows(filteredRows)}
                    disabled={filteredRows.length === 0}
                    title="Exporter en Excel (.xlsx)"
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCertOptions((s) => !s)}
                    title="Date d'édition des certificats"
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md border inline-flex items-center gap-1.5 whitespace-nowrap ${
                      showCertOptions || certSettings.issueDate
                        ? 'bg-blue-50 text-blue-800 border-blue-200'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                    <span>Date</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditingRow(null);
                  setReinscribeId(null);
                  setModalOpen(true);
                }}
                title="Inscrire un nouvel étudiant ou réinscrire un ancien étudiant par saisie assistée sur le nom"
                className="w-full sm:w-auto justify-center px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Nouvelle inscription
              </button>
            </div>
          </div>

          {mobileFiltersOpen && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-2 border-t border-slate-100">
            <select
              value={selectedFaculte}
              onChange={(e) => {
                setSelectedFaculte(e.target.value);
                setSelectedDomaine('');
                setSelectedMention('');
                setSelectedParcours('');
                setPage(1);
              }}
              aria-label="Faculté"
              className="w-full min-w-0 px-2.5 py-2 sm:py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
            >
              <option value="">Toutes les facultés</option>
              {faculteOptions.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>

            <select
              value={selectedDomaine}
              onChange={(e) => {
                setSelectedDomaine(e.target.value);
                setSelectedMention('');
                setSelectedParcours('');
                setPage(1);
              }}
              aria-label="Domaine"
              className="w-full min-w-0 px-2.5 py-2 sm:py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
            >
              <option value="">Tous les domaines</option>
              {domaineOptions.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <select
              value={selectedMention}
              onChange={(e) => {
                setSelectedMention(e.target.value);
                setSelectedParcours('');
                setPage(1);
              }}
              aria-label="Mention"
              className="w-full min-w-0 px-2.5 py-2 sm:py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
            >
              <option value="">Toutes les mentions</option>
              {mentionOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              value={selectedNiveau}
              onChange={(e) => {
                setSelectedNiveau(e.target.value);
                setSelectedParcours('');
                setPage(1);
              }}
              aria-label="Niveau"
              className="w-full min-w-0 px-2.5 py-2 sm:py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
            >
              <option value="">Tous les niveaux</option>
              {niveauOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label} ({option.count})
                </option>
              ))}
            </select>

            <select
              value={selectedParcours}
              onChange={(e) => {
                setSelectedParcours(e.target.value);
                setPage(1);
              }}
              aria-label="Parcours"
              className="w-full min-w-0 px-2.5 py-2 sm:py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
            >
              <option value="">Tous les parcours</option>
              {parcoursOptions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          )}

          {/* Filtres rapides + Impression groupée sur une seule ligne légère (masqués sur téléphone/tablette) */}
          {!isMobile && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {(
                    [
                      { key: 'all', label: 'Tous', count: quickCounts.all },
                      { key: 'male', label: 'Hommes', count: quickCounts.male },
                      { key: 'female', label: 'Femmes', count: quickCounts.female },
                      {
                        key: 'double_filiere',
                        label: 'Double filière',
                        count: quickCounts.double_filiere,
                      },
                      { key: 'no_cin', label: 'Sans CIN', count: quickCounts.no_cin },
                      { key: 'anomalies', label: 'À vérifier', count: quickCounts.anomalies },
                    ] as const
                  ).map((chip) => {
                    const active = quickFilter === chip.key;
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={() => {
                          setQuickFilter(chip.key);
                          setPage(1);
                        }}
                        className={`shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px] font-medium rounded-full border transition-colors inline-flex items-center gap-1.5 ${
                          active
                            ? chip.key === 'anomalies'
                              ? 'bg-amber-600 text-white border-amber-600'
                              : chip.key === 'double_filiere'
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-slate-900 text-white border-slate-900'
                            : chip.key === 'double_filiere' && chip.count > 0
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {chip.key === 'anomalies' && chip.count > 0 && !active && (
                          <AlertTriangle className="w-3 h-3 text-amber-600" />
                        )}
                        {chip.key === 'double_filiere' && (
                          <Layers
                            className={`w-3 h-3 ${
                              active ? 'text-white' : 'text-indigo-600'
                            }`}
                          />
                        )}
                        <span>{chip.label}</span>
                        <span
                          className={`font-mono tabular-nums text-[10px] ${
                            active
                              ? 'text-white/80'
                              : chip.key === 'double_filiere' && chip.count > 0
                                ? 'text-indigo-600'
                                : 'text-slate-400'
                          }`}
                        >
                          {chip.count}
                        </span>
                      </button>
                    );
                  })}
                  <span className="text-[11px] text-slate-400 pl-1 hidden xl:inline tabular-nums">
                    · {activeMentionsCount} mention(s)
                  </span>
                </div>

                {selectedRows.length === 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={filteredRows.length === 0}
                      onClick={() => handlePrintCertificates(filteredRows)}
                      title="Imprimer les certificats de scolarité de la liste affichée"
                      className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50/80 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Certificats ({filteredRows.length})
                    </button>
                    <button
                      type="button"
                      disabled={filteredRows.length === 0}
                      onClick={() => handlePrintCards(filteredRows)}
                      title={`Imprimer les cartes d'étudiant de la liste affichée (${cardPerSheetLabel})`}
                      className="px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50/80 border border-indigo-200 rounded-md hover:bg-indigo-100 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Cartes ({Math.min(filteredRows.length, 200)})
                    </button>
                  </div>
                )}
              </div>

              {/* Options d'édition des certificats */}
              {showCertOptions && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-[11px] font-medium text-slate-600">
                      Date d&apos;édition :
                    </label>
                    <input
                      type="date"
                      value={certSettings.issueDate}
                      onChange={(e) =>
                        updateCertSettings({ issueDate: e.target.value })
                      }
                      className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white"
                    />
                    {certSettings.issueDate && (
                      <button
                        type="button"
                        onClick={() => updateCertSettings({ issueDate: '' })}
                        className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-300 rounded hover:bg-slate-100"
                      >
                        Aujourd&apos;hui
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Cartes : {cardPerSheetLabel}
                  </p>
                </div>
              )}

              {/* Impression par tranches quand le lot filtré dépasse 150 certificats */}
              {filteredRows.length > CERT_CHUNK_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                  <span className="text-slate-600">
                    Lot volumineux ({filteredRows.length} certificats) — impression par
                    tranches recommandée ({CERT_CHUNK_SIZE}/tranche) :
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Array.from({ length: certChunkCount }, (_, i) => {
                      const start = i * CERT_CHUNK_SIZE;
                      const end = Math.min(filteredRows.length, start + CERT_CHUNK_SIZE);
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() =>
                            handlePrintCertificates(filteredRows.slice(start, end))
                          }
                          className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 rounded border border-slate-200 font-mono text-[11px]"
                        >
                          Tranche {i + 1} ({start + 1}–{end})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Bulk Selection Bar */}
        {selectedRows.length > 0 && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 text-xs text-blue-900">
                <span className="font-semibold tabular-nums">
                  {selectedRows.length} inscription(s) sélectionnée(s)
                </span>
                {selectedOutsideFilterCount > 0 && (
                  <span className="px-2 py-0.5 text-[11px] font-medium bg-white/90 text-blue-800 border border-blue-200 rounded-full tabular-nums">
                    dont {selectedOutsideFilterCount} hors recherche/filtre
                  </span>
                )}
                <span className="hidden sm:inline text-[11px] text-blue-700/80">
                  Cartes : {cardPerSheetLabel}
                </span>
                <button
                  type="button"
                  onClick={() => setShowSelectedList((v) => !v)}
                  className="text-blue-700 font-medium hover:underline"
                >
                  {showSelectedList
                    ? 'Masquer la liste'
                    : `Voir la sélection (${selectedRows.length})`}
                </button>
                {selectedInFilteredCount < filteredRows.length && (
                  <button
                    type="button"
                    onClick={selectAllFiltered}
                    className="text-blue-700 font-medium hover:underline"
                  >
                    Ajouter les {filteredRows.length} résultats
                  </button>
                )}
                <button
                  type="button"
                  onClick={clearSelection}
                  className="text-slate-600 hover:text-slate-900 hover:underline"
                >
                  Désélectionner tout
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!isMobile && (
                  <>
                    <button
                      type="button"
                      onClick={() => handlePrintCertificates(selectedRows)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 inline-flex items-center gap-1.5"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Imprimer certificats ({selectedRows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePrintCards(selectedRows)}
                      title="Imprimer les cartes étudiantes (plusieurs cartes par feuille A4, recto / verso)"
                      className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 inline-flex items-center gap-1.5"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Cartes ({Math.min(selectedRows.length, 200)})
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setBatchReinscribeOpen(true)}
                  className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-100 border border-emerald-300 rounded-md hover:bg-emerald-200 inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Réinscrire en lot
                </button>
                {!isMobile && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPendingExcelExportRows(selectedRows)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Exporter sélection
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkDeleteOpen(true)}
                      className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Supprimer
                    </button>
                  </>
                )}
              </div>
            </div>

            {showSelectedList && (
              <div className="pt-2 border-t border-blue-200/80 flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                {selectedRows.map((row) => (
                  <span
                    key={row.idInscription}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] bg-white border border-blue-200 text-slate-800 rounded-full"
                  >
                    <span className="font-semibold">{row.nom}</span>
                    <span>{row.prenom}</span>
                    <span className="text-slate-500">· {row.niveau}</span>
                    <button
                      type="button"
                      onClick={() => toggleSelectRow(row.idInscription)}
                      title={`Retirer ${row.nom} ${row.prenom} de la sélection`}
                      aria-label={`Retirer ${row.nom} ${row.prenom}`}
                      className="text-slate-400 hover:text-red-600 transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Data Grid (TABLE_Etudiant) — cartes fluides sur téléphone & tablette, tableau complet sur desktop */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {/* Mobile & Tablet List Header (select page + sort) */}
          <div className="lg:hidden px-3 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
            <label className="inline-flex items-center gap-2 font-medium text-slate-700 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={allPageSelected}
                onChange={toggleSelectPage}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Tout ({displayedRows.length})</span>
            </label>
            <div className="flex items-center gap-1.5 min-w-0">
              <select
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                aria-label="Trier par"
                className="px-2 py-1 text-xs border border-slate-300 rounded bg-white text-slate-700 max-w-[140px]"
              >
                <option value="nom">Tri : Nom</option>
                <option value="prenom">Tri : Prénom</option>
                <option value="reference">Tri : Référence</option>
                <option value="numInscription">Tri : N° Inscr.</option>
                <option value="mention">Tri : Mention</option>
                <option value="niveau">Tri : Niveau</option>
              </select>
              <button
                type="button"
                onClick={() => setSortAsc((a) => !a)}
                title={sortAsc ? 'Ordre croissant' : 'Ordre décroissant'}
                aria-label="Inverser le tri"
                className="p-1.5 border border-slate-300 rounded bg-white text-slate-600 hover:bg-slate-50 shrink-0"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Mobile & Tablet Card View (< lg) */}
          <div className="lg:hidden divide-y divide-slate-200">
            {displayedRows.length === 0 ? (
              <div className="px-4 py-10 text-center text-slate-500">
                {allEnriched.every((r) => r.annee !== effectiveAnnee) ? (
                  <div className="space-y-3">
                    <p className="font-medium text-slate-800 text-sm">
                      Aucune inscription enregistrée pour {effectiveAnnee}
                    </p>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Appuyez sur <strong>Nouvelle inscription</strong> et tapez
                      le nom : la saisie assistée retrouve automatiquement un
                      ancien étudiant.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingRow(null);
                        setReinscribeId(null);
                        setModalOpen(true);
                      }}
                      className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700 inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      Nouvelle inscription
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="font-medium text-slate-700 text-sm">
                      Aucun étudiant trouvé
                    </p>
                    <p className="text-xs mt-1">
                      Modifiez vos critères de recherche ou réinitialisez les filtres.
                    </p>
                  </>
                )}
              </div>
            ) : (
              displayedRows.map((row, idx) => {
                const isChecked = selectedIds.has(row.idInscription);
                const isLastPinned =
                  selectedRows.length > 0 && idx === selectedRows.length - 1;
                const dobAlert = getBirthdateAnomalyReason(row.dateNaissance);
                return (
                  <Fragment key={row.idInscription}>
                    <div
                      className={`p-3.5 space-y-2.5 transition-colors ${
                        isChecked
                          ? 'bg-blue-50/60 border-l-2 border-l-blue-500'
                          : 'bg-white'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectRow(row.idInscription)}
                        aria-label={`Sélectionner ${row.nom} ${row.prenom}`}
                        className="mt-1 rounded border-slate-300 text-blue-600 focus:ring-blue-600 shrink-0"
                      />
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openStudentDetail(row)}
                            className="text-left min-w-0 flex items-center gap-2"
                          >
                            {row.photo && (
                              <img
                                src={row.photo}
                                alt={`Photo de ${row.nom}`}
                                className="w-8 h-8 rounded-full object-cover object-top border border-slate-200 shrink-0"
                              />
                            )}
                            <span className="min-w-0">
                              <span className="font-semibold text-sm text-slate-900 break-words">
                                {row.nom}
                              </span>{' '}
                              <span className="text-sm text-slate-700 break-words">
                                {row.prenom}
                              </span>
                            </span>
                          </button>
                          <span
                            className={`inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-semibold rounded-full shrink-0 ${
                              row.sexeNormalized === 'F'
                                ? 'bg-pink-50 text-pink-700 border border-pink-200'
                                : row.sexeNormalized === 'M'
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                            }`}
                          >
                            {row.sexeNormalized}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-700">
                          <span className="font-semibold text-blue-700">
                            {row.niveau}
                          </span>
                          <span className="font-medium break-words">
                            {row.mention}
                          </span>
                          {row.parcours !== '— Aucun —' && (
                            <span className="text-slate-500">· {row.parcours}</span>
                          )}
                          {isDoubleFiliereInscription(doubleFiliereCounts, row) && (
                            <span
                              title={`Étudiant inscrit dans ${doubleFiliereCounts.get(`${row.idEtudiant}:${row.idAnnee}`)} filières en ${row.annee}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded"
                            >
                              <Layers className="w-2.5 h-2.5" />
                              Double filière
                            </span>
                          )}
                        </div>

                        <p className="text-[11px] text-slate-500 truncate">
                          {row.faculte}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-600 pt-0.5">
                          <span>Réf : {row.reference || '—'}</span>
                          <span>Adm : {row.numInscription || '—'}</span>
                          {row.numInscriptionPedagogique && (
                            <span>Péd : {row.numInscriptionPedagogique}</span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                          <span
                            className={
                              dobAlert
                                ? 'text-amber-700 font-semibold inline-flex items-center gap-1 font-mono'
                                : 'font-mono'
                            }
                          >
                            Né(e) : {formatDateFR(row.dateNaissance) || '—'}
                            {dobAlert && (
                              <AlertTriangle className="w-3 h-3 text-amber-600" />
                            )}
                          </span>
                          {row.telephone && (
                            <span className="font-mono">{row.telephone}</span>
                          )}
                          {row.numeroCin && (
                            <span className="font-mono">CIN {row.numeroCin}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => openStudentDetail(row)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 inline-flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Dossier
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRow(row);
                          setReinscribeId(null);
                          setModalOpen(true);
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Modifier
                      </button>
                    </div>
                  </div>
                  {isLastPinned && paginatedUnselectedRows.length > 0 && (
                    <div className="px-3.5 py-1.5 bg-slate-100/90 text-[11px] font-medium text-slate-600 flex items-center justify-between">
                      <span>
                        Sélectionnés épinglés en tête ({selectedRows.length})
                      </span>
                      <span className="tabular-nums text-slate-500">
                        Autres résultats ({unselectedFilteredRows.length})
                      </span>
                    </div>
                  )}
                  {isLastPinned &&
                    paginatedUnselectedRows.length === 0 &&
                    hasAnyActiveFilter && (
                      <div className="px-3.5 py-3 text-center text-xs text-slate-500 bg-slate-50/70">
                        Aucun autre étudiant pour ce filtre — vos{' '}
                        <strong>{selectedRows.length}</strong> sélectionné(s)
                        restent épinglés ci-dessus.
                      </div>
                    )}
                  </Fragment>
                );
              })
            )}
          </div>

          {/* Desktop Table View (>= lg) */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  <th className="px-3 py-2.5 w-9">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={toggleSelectPage}
                      aria-label="Tout sélectionner sur cette page"
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap text-center">
                    Photo
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('reference')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Référence <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('numInscription')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      N° Inscr. <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('nom')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Nom <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('prenom')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Prénom(s) <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Sexe</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('dateNaissance')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Date naiss. <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Téléphone</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">CIN</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('faculte')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Faculté <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('mention')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Mention <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('niveau')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Niveau <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 whitespace-nowrap text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[13px]">
                {displayedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={14}
                      className="px-6 py-12 text-center text-slate-500"
                    >
                      {allEnriched.every((r) => r.annee !== effectiveAnnee) ? (
                        <div className="max-w-md mx-auto space-y-3">
                          <p className="font-medium text-slate-800">
                            Aucune inscription enregistrée pour l&apos;année{' '}
                            {effectiveAnnee}
                          </p>
                          <p className="text-xs text-slate-500 leading-relaxed">
                            Cliquez sur <strong>Nouvelle inscription</strong> et
                            tapez le nom de l&apos;étudiant : la saisie assistée
                            retrouve automatiquement sa dernière inscription
                            (état civil, mention et passage au niveau
                            supérieur).
                          </p>
                          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRow(null);
                                setReinscribeId(null);
                                setModalOpen(true);
                              }}
                              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700 inline-flex items-center gap-1.5"
                            >
                              <Plus className="w-4 h-4" />
                              Nouvelle inscription
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className="font-medium text-slate-700">
                            Aucun étudiant trouvé
                          </p>
                          <p className="text-xs mt-1">
                            Modifiez vos critères de recherche ou ajoutez une nouvelle inscription.
                          </p>
                        </>
                      )}
                    </td>
                  </tr>
                ) : (
                  displayedRows.map((row, idx) => {
                    const isChecked = selectedIds.has(row.idInscription);
                    const isLastPinned =
                      selectedRows.length > 0 && idx === selectedRows.length - 1;
                    const dobAlert = getBirthdateAnomalyReason(row.dateNaissance);
                    return (
                      <Fragment key={row.idInscription}>
                        <tr
                          className={`transition-colors ${
                            isChecked
                              ? 'bg-blue-50/60 border-l-2 border-l-blue-500'
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectRow(row.idInscription)}
                            aria-label={`Sélectionner ${row.nom} ${row.prenom}`}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                          />
                        </td>
                        <td className="px-3 py-2 text-center">
                          {row.photo ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEnlargedPhoto({
                                  src: row.photo!,
                                  name: `${row.nom} ${row.prenom}`.trim(),
                                });
                              }}
                              title="Cliquer pour agrandir la photo"
                              className="inline-flex items-center justify-center rounded-full focus:outline-none focus:ring-2 focus:ring-blue-500"
                            >
                              <img
                                src={row.photo}
                                alt={`Photo de ${row.nom}`}
                                className="w-8 h-8 rounded-full object-cover object-top border border-slate-200 hover:scale-110 transition-transform cursor-zoom-in"
                              />
                            </button>
                          ) : (
                            <span className="text-slate-300 text-xs">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {row.reference || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          <div>{row.numInscription || '—'}</div>
                          {row.numInscriptionPedagogique && (
                            <div
                              className="text-[10px] text-slate-500"
                              title="N° inscription pédagogique"
                            >
                              Péd. {row.numInscriptionPedagogique}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 font-semibold text-slate-900 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openStudentDetail(row)}
                              className="text-left hover:text-blue-700 hover:underline inline-flex items-center gap-2"
                            >
                              <span>{row.nom}</span>
                            </button>
                            {isDoubleFiliereInscription(doubleFiliereCounts, row) && (
                              <span
                                title={`Inscrit(e) dans ${doubleFiliereCounts.get(`${row.idEtudiant}:${row.idAnnee}`)} filières en ${row.annee} (même fiche étudiant)`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded"
                              >
                                <Layers className="w-2.5 h-2.5" />
                                Double filière
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openStudentDetail(row)}
                            className="text-left hover:text-blue-700"
                          >
                            {row.prenom || '—'}
                          </button>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span
                            title={`Valeur source : ${row.sexe || 'vide'}`}
                            className={`inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-semibold rounded ${
                              row.sexeNormalized === 'F'
                                ? 'bg-pink-50 text-pink-700'
                                : row.sexeNormalized === 'M'
                                  ? 'bg-blue-50 text-blue-700'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {row.sexeNormalized === 'Autre' ? row.sexe || '?' : row.sexeNormalized}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs tabular-nums whitespace-nowrap">
                          <span
                            className={
                              dobAlert ? 'text-amber-700 font-semibold inline-flex items-center gap-1' : 'text-slate-600'
                            }
                            title={dobAlert ?? undefined}
                          >
                            {formatDateFR(row.dateNaissance) || '—'}
                            {dobAlert && <AlertTriangle className="w-3 h-3 text-amber-600" />}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {row.telephone || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {row.numeroCin || '—'}
                        </td>
                        <td
                          className="px-3 py-2 text-xs text-slate-700 max-w-[160px] truncate"
                          title={row.faculte}
                        >
                          {row.faculte}
                        </td>
                        <td className="px-3 py-2 text-xs font-medium text-slate-800 whitespace-nowrap">
                          {row.mention}
                        </td>
                        <td className="px-3 py-2 text-xs text-slate-700 whitespace-nowrap">
                          {row.niveau}
                          {row.parcours !== '— Aucun —' && (
                            <span className="ml-1 text-[11px] text-slate-400">
                              · {row.parcours}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => openStudentDetail(row)}
                              title="Voir le dossier étudiant"
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openCertificate(row)}
                              title="Aperçu et impression du certificat de scolarité"
                              className="p-1.5 text-blue-700 hover:bg-blue-50 rounded-md transition-colors"
                            >
                              <FileCheck2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePrintSingleCard(row)}
                              title="Imprimer la carte d'étudiant"
                              className="p-1.5 text-indigo-700 hover:bg-indigo-50 rounded-md transition-colors"
                            >
                              <CreditCard className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRow(row);
                                setReinscribeId(null);
                                setModalOpen(true);
                              }}
                              title="Modifier"
                              className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-md transition-colors"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            {!isMobile && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(row)}
                                title="Supprimer"
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isLastPinned && paginatedUnselectedRows.length > 0 && (
                        <tr className="bg-slate-100/90 border-y border-slate-200">
                          <td
                            colSpan={14}
                            className="px-3 py-1 text-[11px] font-medium text-slate-600"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span>
                                Sélectionnés épinglés en tête (
                                {selectedRows.length}) — fixes pendant vos
                                recherches
                              </span>
                              <span className="tabular-nums text-slate-500">
                                Autres résultats (
                                {unselectedFilteredRows.length})
                              </span>
                            </div>
                          </td>
                        </tr>
                      )}
                      {isLastPinned &&
                        paginatedUnselectedRows.length === 0 &&
                        hasAnyActiveFilter && (
                          <tr className="bg-slate-50/70">
                            <td
                              colSpan={14}
                              className="px-4 py-3 text-center text-xs text-slate-500"
                            >
                              Aucun autre étudiant ne correspond à votre
                              recherche — vos{' '}
                              <strong className="text-slate-700">
                                {selectedRows.length}
                              </strong>{' '}
                              étudiant(s) sélectionné(s) restent épinglés
                              ci-dessus.
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center gap-3">
              <span className="tabular-nums">
                Affichage{' '}
                <strong className="text-slate-900">
                  {unselectedFilteredRows.length === 0
                    ? 0
                    : (safePage - 1) * pageSize + 1}
                </strong>
                –
                <strong className="text-slate-900">
                  {Math.min(safePage * pageSize, unselectedFilteredRows.length)}
                </strong>{' '}
                sur{' '}
                <strong className="text-slate-900">
                  {unselectedFilteredRows.length}
                </strong>
                {selectedRows.length > 0 && (
                  <span className="text-blue-700 font-medium">
                    {' '}
                    + {selectedRows.length} épinglé(s) en tête
                  </span>
                )}
              </span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Lignes par page"
                className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="p-1.5 border border-slate-300 rounded bg-white hover:bg-slate-50 disabled:opacity-40"
                aria-label="Page précédente"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-mono tabular-nums">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="p-1.5 border border-slate-300 rounded bg-white hover:bg-slate-50 disabled:opacity-40"
                aria-label="Page suivante"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Print-only Official Roster (only rendered in print when NOT printing certificates) */}
      {!isCertificatePrinting && (
        <div className="hidden print:block">
          <div className="flex items-center justify-between border-b-2 border-slate-800 pb-3 mb-4">
            <img src={resolveAssetUrl('/assets/logo-uu.jpg')} alt="Logo" className="w-12 h-12 object-contain" />
            <div className="text-center">
              <p className="text-[11px] uppercase font-semibold text-slate-700">
                Université de Toliara · Scolarité Centrale
              </p>
              <h2 className="text-base font-bold uppercase">
                Liste officielle des étudiants inscrits
              </h2>
              <p className="text-xs text-slate-600">
                Année : {effectiveAnnee || '—'}
                {selectedFaculte ? ` · ${selectedFaculte}` : ''}
                {selectedMention ? ` · ${selectedMention}` : ''}
                {selectedNiveau ? ` · ${selectedNiveauLabel}` : ''} — {filteredRows.length} étudiant(s)
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums">
              {new Date().toLocaleDateString('fr-FR')}
            </span>
          </div>

          <table className="w-full text-left border-collapse text-[10px]">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-100">
                <th className="py-1.5 px-2">N°</th>
                <th className="py-1.5 px-2">Réf.</th>
                <th className="py-1.5 px-2">N° Inscr.</th>
                <th className="py-1.5 px-2">Nom &amp; Prénom(s)</th>
                <th className="py-1.5 px-2">Sexe</th>
                <th className="py-1.5 px-2">Né(e) le</th>
                <th className="py-1.5 px-2">CIN</th>
                <th className="py-1.5 px-2">Mention / Niveau</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRows.map((r, idx) => (
                <tr key={r.idInscription}>
                  <td className="py-1 px-2 font-mono">{idx + 1}</td>
                  <td className="py-1 px-2 font-mono">{r.reference || '—'}</td>
                  <td className="py-1 px-2 font-mono">{r.numInscription || '—'}</td>
                  <td className="py-1 px-2 font-semibold">
                    {r.nom} {r.prenom}
                  </td>
                  <td className="py-1 px-2">{r.sexeNormalized}</td>
                  <td className="py-1 px-2 font-mono">{formatDateFR(r.dateNaissance) || '—'}</td>
                  <td className="py-1 px-2 font-mono">{r.numeroCin || '—'}</td>
                  <td className="py-1 px-2">
                    {r.mention} · {r.niveau}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Batch Certificate Print Area for Selected Rows */}
      {batchPrintActive && batchCertRecords.length > 0 && (
        <div className="hidden print:block print:mt-0">
          <CertificatePrintSheets
            records={batchCertRecords}
            template={docTemplates.certificat}
            settings={certSettings}
          />
        </div>
      )}

      {/* Batch Student Card Print Area (recto / verso par étudiant) */}
      {batchCardPrint && batchCardRecords.length > 0 && (
        <div className="hidden print:block print:mt-0">
          <StudentCardPrintSheets
            records={liveBatchCardRecords}
            template={docTemplates.carte}
          />
        </div>
      )}

      {/* Student Detail Modal */}
      {detailStudentId !== null && (
        <StudentDetailModal
          db={db}
          etudiantId={detailStudentId}
          onClose={() => setDetailStudentId(null)}
          onEditInscription={(rec) => {
            setDetailStudentId(null);
            setEditingRow(rec);
            setReinscribeId(null);
            setModalOpen(true);
          }}
          onPrintCertificate={(rec) => {
            setDetailStudentId(null);
            openCertificate(rec);
          }}
          onPrintCard={(rec) => {
            handlePrintSingleCard(rec);
          }}
          onReinscribe={(stuId) => {
            setDetailStudentId(null);
            setEditingRow(null);
            setReinscribeId(stuId);
            setModalOpen(true);
          }}
          onUpdateDb={onUpdateDb}
        />
      )}

      {/* Add / Edit / Reinscribe Modal */}
      {modalOpen && (
        <StudentInscriptionModal
          db={db}
          editing={editingRow}
          reinscribeStudentId={reinscribeId}
          defaultAnneeId={defaultAnneeId}
          allowAddAcademicYear={!isMobile}
          onClose={() => {
            setModalOpen(false);
            setEditingRow(null);
            setReinscribeId(null);
          }}
          onSave={(nextDb, msg, opts) => {
            const addedIds = findAddedInscriptionIds(db, nextDb);
            onUpdateDb(nextDb, msg);
            if (addedIds.length > 0) {
              // Garde la sélection active et sélectionne le dernier ajout
              setSelectedIds((prev) =>
                mergeSelectedInscriptionIds(prev, addedIds)
              );
            }
            if (certificateRow && editingRow?.idInscription === certificateRow.idInscription) {
              const refreshed = enrichInscriptions(nextDb).find(
                (r) => r.idInscription === certificateRow.idInscription
              );
              if (refreshed) setCertificateRow(refreshed);
            }
            if (!opts?.keepOpen) {
              setModalOpen(false);
              setEditingRow(null);
              setReinscribeId(null);
            }
          }}
        />
      )}

      {/* Batch Reinscription Modal */}
      {batchReinscribeOpen && selectedRows.length > 0 && (
        <BatchReinscriptionModal
          db={db}
          selectedStudentIds={selectedRows.map((r) => r.idEtudiant)}
          onClose={() => setBatchReinscribeOpen(false)}
          onConfirm={(nextDb, created, skipped) => {
            const addedIds = findAddedInscriptionIds(db, nextDb);
            onUpdateDb(
              nextDb,
              `${created} réinscription(s) créée(s)${
                skipped > 0 ? `, ${skipped} déjà inscrit(s) ignoré(s)` : ''
              }.`
            );
            setBatchReinscribeOpen(false);
            if (addedIds.length > 0) {
              setSelectedIds((prev) =>
                mergeSelectedInscriptionIds(prev, addedIds)
              );
            }
          }}
        />
      )}

      {/* Single Certificate Preview & Print Modal */}
      {liveCertificateRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto p-2 sm:p-4 print:static print:bg-white print:p-0">
          <div className="max-w-[840px] mx-auto space-y-3 sm:space-y-4">
            <div className="no-print bg-white border border-slate-200 rounded-lg px-3.5 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 sm:gap-4 sticky top-2 sm:top-4 z-10 shadow-md">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  Certificat — {liveCertificateRow.nom} {liveCertificateRow.prenom}
                </p>
                <p className="text-xs text-slate-500 truncate">
                  {liveCertificateRow.faculte} · {liveCertificateRow.mention} · {liveCertificateRow.niveau}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingRow(liveCertificateRow);
                    setReinscribeId(null);
                    setModalOpen(true);
                  }}
                  className="px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Modifier les infos</span>
                  <span className="sm:hidden">Modifier</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const rec = liveCertificateRow;
                    // Imprime la feuille A4 dimensionnée (zoom auto), pas l'article de prévisualisation
                    setBatchCertRecords([rec]);
                    setBatchPrintActive(true);
                    setCertificateRow(null);
                    setTimeout(() => window.print(), 80);
                  }}
                  className="px-3 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  Imprimer / PDF
                </button>
                <button
                  type="button"
                  onClick={() => setCertificateRow(null)}
                  className="p-1.5 sm:p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md"
                  aria-label="Fermer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <ResponsiveDocumentFrame naturalWidth={794}>
              <CertificateDocument
                record={liveCertificateRow}
                settings={certSettings}
                template={docTemplates.certificat}
              />
            </ResponsiveDocumentFrame>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal (FEN_ChoixAvantSuppression) */}
      {deleteTarget && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-slate-900">
              Confirmation de suppression
            </h3>
            <p className="text-sm text-slate-600">
              Voulez-vous vraiment supprimer l&apos;inscription de{' '}
              <strong className="text-slate-900">
                {deleteTarget.nom} {deleteTarget.prenom}
              </strong>{' '}
              ({deleteTarget.mention} · {deleteTarget.niveau}) ?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-700"
              >
                Supprimer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteOpen && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setBulkDeleteOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-red-700">
              Suppression groupée ({selectedRows.length})
            </h3>
            <p className="text-sm text-slate-600">
              Voulez-vous supprimer les <strong>{selectedRows.length}</strong> inscription(s)
              sélectionnée(s) ? Les fiches étudiants n&apos;ayant plus d&apos;autres inscriptions
              seront également supprimées.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBulkDeleteOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={confirmBulkDelete}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-700"
              >
                Supprimer {selectedRows.length} inscription(s)
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingExcelExportRows && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Options d'exportation Excel"
        >
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Exporter en Excel (.xlsx)
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  {pendingExcelExportRows.length} étudiant(s) sélectionné(s).
                  Souhaitez-vous inclure les photos d&apos;identité dans le
                  fichier Excel ?
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const rowsToExport = pendingExcelExportRows;
                  setPendingExcelExportRows(null);
                  exportInscriptionsToXlsx(rowsToExport, effectiveAnnee, true);
                }}
                className="px-3.5 py-2.5 text-left rounded-lg border border-emerald-300 bg-emerald-50/70 hover:bg-emerald-100/80 transition-colors"
              >
                <div className="text-xs font-semibold text-emerald-900">
                  Avec photos
                </div>
                <div className="text-[11px] text-emerald-800/80 mt-0.5">
                  Intègre les photos dans la colonne Photo
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  const rowsToExport = pendingExcelExportRows;
                  setPendingExcelExportRows(null);
                  exportInscriptionsToXlsx(rowsToExport, effectiveAnnee, false);
                }}
                className="px-3.5 py-2.5 text-left rounded-lg border border-slate-300 bg-white hover:bg-slate-50 transition-colors"
              >
                <div className="text-xs font-semibold text-slate-900">
                  Sans photos
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Données uniquement (fichier léger)
                </div>
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setPendingExcelExportRows(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
              >
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}
      {enlargedPhoto && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Photo de ${enlargedPhoto.name}`}
          onClick={() => setEnlargedPhoto(null)}
        >
          <div
            className="relative bg-white rounded-xl shadow-2xl border border-slate-200 p-3 max-w-md w-full flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between gap-2 px-1">
              <span className="text-sm font-semibold text-slate-900 truncate">
                {enlargedPhoto.name}
              </span>
              <button
                type="button"
                onClick={() => setEnlargedPhoto(null)}
                className="p-1 rounded-md hover:bg-slate-100 text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={enlargedPhoto.src}
              alt={`Photo de ${enlargedPhoto.name}`}
              className="max-h-[70vh] w-auto rounded-lg object-contain border border-slate-200"
            />
          </div>
        </div>
      )}
      <LoadingWaitModal
        open={Boolean(printLoading)}
        title="Veuillez patienter..."
        message={printLoading?.message}
        processed={printLoading?.processed}
        total={printLoading?.total}
        onCancel={cancelPrintPreparation}
      />
    </div>
  );
}
