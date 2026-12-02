import {
  ChangeEvent,
  DragEvent,
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Database,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { resolveAssetUrl } from '../services/assetUrl';
import {
  DEFAULT_NATIONALITE,
  ReassignableEntityKey,
  ReferentialReassignmentTarget,
  deleteReferentialWithReassignment,
  formatCinDisplay,
  formatCinMask,
  formatDateFR,
  formatNationaliteInput,
  formatPhoneMask,
  getDependencyInfo,
  getNextId,
  normalizeNationalite,
  normalizePhone,
  normalizeSex,
  suggestNextAnneeLabel,
} from '../services/database';
import { ScolariteDatabase, TableEntityKey } from '../types/scolarite';

interface TablesSaisieViewProps {
  db: ScolariteDatabase;
  onUpdateDb: (nextDb: ScolariteDatabase, toastMessage?: string) => void;
  onOpenCreateYear?: () => void;
}

const TABLE_TABS: { key: TableEntityKey; label: string }[] = [
  { key: 'annees', label: 'Années' },
  { key: 'facultes', label: 'Facultés' },
  { key: 'domaines', label: 'Domaines' },
  { key: 'mentions', label: 'Mentions' },
  { key: 'niveaux', label: 'Niveaux' },
  { key: 'parcours', label: 'Parcours' },
  { key: 'etudiants', label: 'Étudiants' },
  { key: 'inscriptions', label: 'Inscriptions' },
];

const REASSIGNABLE_ENTITIES = new Set<TableEntityKey>([
  'facultes',
  'domaines',
  'mentions',
  'niveaux',
  'parcours',
  'annees',
]);

function isReassignableEntity(
  entity: TableEntityKey
): entity is ReassignableEntityKey {
  return REASSIGNABLE_ENTITIES.has(entity);
}

const ENTITY_SINGULAR_LABELS: Record<ReassignableEntityKey, string> = {
  facultes: 'faculté',
  domaines: 'domaine',
  mentions: 'filière / mention',
  niveaux: 'niveau',
  parcours: 'parcours',
  annees: 'année universitaire',
};

const PAGE_SIZE = 50;
const DEFAULT_FACULTE_LOGO = '/assets/logo-uu.jpg';

/** Resize uploaded logo client-side to <= 240x240 WebP (preserving transparency) to protect localStorage quota */
async function compressLogoFile(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Lecture image impossible'));
    reader.readAsDataURL(file);
  });

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 240;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const webp = canvas.toDataURL('image/webp', 0.86);
      if (webp.startsWith('data:image/webp')) {
        resolve(webp);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function TablesSaisieView({
  db,
  onUpdateDb,
  onOpenCreateYear,
}: TablesSaisieViewProps) {
  const [activeTable, setActiveTable] = useState<TableEntityKey>('annees');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [editingRecord, setEditingRecord] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [studentPickerQuery, setStudentPickerQuery] = useState('');
  const [logoFileName, setLogoFileName] = useState<string>('');
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [isDraggingLogo, setIsDraggingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // Delete confirmation with dependency check & reassignment / create-new target
  const [pendingDelete, setPendingDelete] = useState<{
    entity: TableEntityKey;
    id: number;
    label: string;
    blocked: boolean;
    count: number;
    message: string;
    reassignMode: 'existing' | 'create';
    targetExistingId: string; // numeric string or '__NULL__' for parcours detach
    newLabel: string;
    newParentFaculteId: number;
    newParentDomaineId: number;
    newGrade: string;
    newParentMentionId: number;
    newParentNiveauId: number;
    error: string | null;
  } | null>(null);

  const counts: Record<TableEntityKey, number> = {
    annees: db.annees.length,
    facultes: db.facultes.length,
    domaines: db.domaines.length,
    mentions: db.mentions.length,
    niveaux: db.niveaux.length,
    parcours: db.parcours.length,
    etudiants: db.etudiants.length,
    inscriptions: db.inscriptions.length,
  };

  useEffect(() => {
    setPage(1);
    setSearch('');
  }, [activeTable]);

  useEffect(() => {
    setPage(1);
  }, [search]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditingRecord(null);
        setPendingDelete(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const currentItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = db[activeTable] as unknown as Record<string, unknown>[];
    if (!q) return list;
    return list.filter((row) =>
      Object.values(row).some(
        (v) =>
          v !== null && v !== undefined && String(v).toLowerCase().includes(q)
      )
    );
  }, [db, activeTable, search]);

  const totalPages = Math.max(1, Math.ceil(currentItems.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(
    () =>
      currentItems.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [currentItems, safePage]
  );

  // Lookup maps for readable labels
  const etudiantById = useMemo(
    () => new Map(db.etudiants.map((e) => [e.id, e])),
    [db.etudiants]
  );
  const anneeById = useMemo(
    () => new Map(db.annees.map((a) => [a.id, a.annee])),
    [db.annees]
  );
  const faculteById = useMemo(
    () => new Map(db.facultes.map((f) => [f.id, f.faculte])),
    [db.facultes]
  );
  const domaineById = useMemo(
    () => new Map(db.domaines.map((d) => [d.id, d.domaine])),
    [db.domaines]
  );
  const mentionById = useMemo(
    () => new Map(db.mentions.map((m) => [m.id, m.mention])),
    [db.mentions]
  );
  const niveauById = useMemo(
    () => new Map(db.niveaux.map((n) => [n.id, n.niveau])),
    [db.niveaux]
  );
  const anneeInscriptionCounts = useMemo(() => {
    const map = new Map<number, number>();
    for (const ins of db.inscriptions) {
      map.set(ins.idAnnee, (map.get(ins.idAnnee) ?? 0) + 1);
    }
    return map;
  }, [db.inscriptions]);

  const openCreate = () => {
    if (activeTable === 'annees' && onOpenCreateYear) {
      onOpenCreateYear();
      return;
    }
    setIsCreating(true);
    setStudentPickerQuery('');
    setLogoFileName('');
    setLogoError(null);
    setIsDraggingLogo(false);
    const defaults: Record<TableEntityKey, Record<string, unknown>> = {
      annees: {
        annee: suggestNextAnneeLabel(db.annees),
        chefScolariteNom: db.annees[0]?.chefScolariteNom ?? '',
        chefScolariteSignature: db.annees[0]?.chefScolariteSignature ?? '',
      },
      facultes: {
        faculte: '',
        logo: DEFAULT_FACULTE_LOGO,
      },
      domaines: { domaine: '', idFaculte: db.facultes[0]?.id ?? 1 },
      mentions: { mention: '', idDomaine: db.domaines[0]?.id ?? 1 },
      niveaux: {
        niveau: '',
        grade: 'Licence',
      },
      parcours: {
        parcours: '',
        idMention: db.mentions[0]?.id ?? 1,
        idNiveau: db.niveaux[0]?.id ?? 1,
      },
      etudiants: {
        nom: '',
        prenom: '',
        sexe: 'M',
        dateNaissance: '',
        lieuNaissance: '',
        nationalite: 'MALAGASY',
        numeroCin: '',
        dateCin: '',
        lieuDelivrance: '',
        telephone: '',
        adresse: '',
        email: '',
        nomPere: '',
        nomMere: '',
      },
      inscriptions: {
        idEtudiant: db.etudiants[0]?.id ?? 1,
        idAnnee: db.annees[0]?.id ?? 1,
        idMention: db.mentions[0]?.id ?? 1,
        idNiveau: db.niveaux[0]?.id ?? 1,
        idParcours: null,
        numInscription: '',
        numInscriptionPedagogique: '',
        reference: '',
      },
    };
    setEditingRecord(defaults[activeTable]);
  };

  const openEdit = (row: Record<string, unknown>) => {
    setIsCreating(false);
    setStudentPickerQuery('');
    setLogoFileName('');
    setLogoError(null);
    setIsDraggingLogo(false);
    if (activeTable === 'etudiants') {
      setEditingRecord({
        ...row,
        nationalite: normalizeNationalite(row.nationalite),
        telephone: formatPhoneMask(String(row.telephone ?? '')),
        numeroCin: formatCinDisplay(String(row.numeroCin ?? '')),
      });
      return;
    }
    setEditingRecord({ ...row });
  };

  const requestDelete = (row: Record<string, unknown>) => {
    const id = Number(row.id);
    const deps = getDependencyInfo(db, activeTable, id);
    const label =
      String(
        row.annee ??
          row.faculte ??
          row.domaine ??
          row.mention ??
          row.niveau ??
          row.parcours ??
          row.numInscription ??
          row.reference ??
          `${row.nom ?? ''} ${row.prenom ?? ''}`.trim()
      ) || `#${id}`;

    // Calcule la meilleure destination par défaut si des enregistrements sont rattachés
    const otherIds = (
      db[activeTable] as unknown as Array<{ id: number }>
    )
      .filter((item) => item.id !== id)
      .map((item) => item.id);

    const hasExistingOption =
      otherIds.length > 0 || activeTable === 'parcours';
    const defaultTargetExistingId =
      otherIds.length > 0
        ? String(otherIds[0])
        : activeTable === 'parcours'
          ? '__NULL__'
          : '';

    setPendingDelete({
      entity: activeTable,
      id,
      label,
      blocked: deps.blocked,
      count: deps.count,
      message: deps.message,
      reassignMode: hasExistingOption ? 'existing' : 'create',
      targetExistingId: defaultTargetExistingId,
      newLabel:
        activeTable === 'annees' ? suggestNextAnneeLabel(db.annees) : '',
      newParentFaculteId: Number(row.idFaculte ?? db.facultes[0]?.id ?? 0),
      newParentDomaineId: Number(row.idDomaine ?? db.domaines[0]?.id ?? 0),
      newGrade: String(row.grade ?? 'Licence'),
      newParentMentionId: Number(row.idMention ?? db.mentions[0]?.id ?? 0),
      newParentNiveauId: Number(row.idNiveau ?? db.niveaux[0]?.id ?? 0),
      error: null,
    });
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    const { entity, id, label } = pendingDelete;

    // Cas 1 : élément référentiel utilisé -> réaffectation (existant ou création) puis suppression
    if (pendingDelete.blocked && isReassignableEntity(entity)) {
      let target: ReferentialReassignmentTarget;
      if (pendingDelete.reassignMode === 'existing') {
        if (pendingDelete.targetExistingId === '__NULL__') {
          target = { mode: 'existing', targetId: null };
        } else {
          const parsedId = Number(pendingDelete.targetExistingId);
          if (!Number.isFinite(parsedId) || parsedId <= 0) {
            setPendingDelete((prev) =>
              prev
                ? {
                    ...prev,
                    error:
                      'Veuillez sélectionner un élément existant ou choisir d’en créer un nouveau.',
                  }
                : null
            );
            return;
          }
          target = { mode: 'existing', targetId: parsedId };
        }
      } else {
        target = {
          mode: 'create',
          label: pendingDelete.newLabel,
          idFaculte: pendingDelete.newParentFaculteId || undefined,
          idDomaine: pendingDelete.newParentDomaineId || undefined,
          grade: pendingDelete.newGrade,
          idMention: pendingDelete.newParentMentionId || undefined,
          idNiveau: pendingDelete.newParentNiveauId || undefined,
        };
      }

      try {
        const res = deleteReferentialWithReassignment(db, entity, id, target);
        const parts: string[] = [];
        if (res.reassignedCount > 0) {
          parts.push(`${res.reassignedCount} enregistrement(s) rattaché(s)`);
        }
        if (res.reassignedSecondaryCount > 0) {
          parts.push(`${res.reassignedSecondaryCount} parcours rattaché(s)`);
        }
        if (res.deduplicatedInscriptionsCount > 0) {
          parts.push(
            `${res.deduplicatedInscriptionsCount} doublon(s) d'inscription fusionné(s)`
          );
        }
        const actionDesc = res.createdNewTarget
          ? `au nouvel élément « ${res.targetLabel} »`
          : `à « ${res.targetLabel} »`;
        const summaryText =
          parts.length > 0 ? ` (${parts.join(', ')} ${actionDesc})` : '';
        onUpdateDb(
          res.nextDb,
          `« ${label} » supprimé${summaryText}.`
        );
        setPendingDelete(null);
      } catch (err) {
        setPendingDelete((prev) =>
          prev
            ? {
                ...prev,
                error:
                  err instanceof Error
                    ? err.message
                    : 'Impossible de réaffecter et supprimer cet élément.',
              }
            : null
        );
      }
      return;
    }

    if (pendingDelete.blocked) return;
    const nextList = (
      db[entity] as unknown as Array<{ id: number }>
    ).filter((r) => r.id !== id);

    // Cascade delete inscriptions if an etudiant is deleted so no orphans remain
    const nextDb: ScolariteDatabase = {
      ...db,
      [entity]: nextList,
      inscriptions:
        entity === 'etudiants'
          ? db.inscriptions.filter((ins) => ins.idEtudiant !== id)
          : db.inscriptions,
    };

    onUpdateDb(nextDb, `Enregistrement #${id} supprimé de ${entity}.`);
    setPendingDelete(null);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;

    const list = db[activeTable] as unknown as Array<Record<string, unknown>>;
    const recordId = isCreating
      ? getNextId(list as unknown as Array<{ id: number }>)
      : Number(editingRecord.id);

    let sanitized: Record<string, unknown> = {
      ...editingRecord,
      id: recordId,
    };

    if (activeTable === 'etudiants') {
      const normSex = normalizeSex(String(sanitized.sexe ?? ''));
      sanitized = {
        ...sanitized,
        nom: String(sanitized.nom ?? '').trim().toUpperCase(),
        prenom: String(sanitized.prenom ?? '').trim(),
        sexe: normSex === 'Autre' ? 'M' : normSex,
        nationalite: normalizeNationalite(sanitized.nationalite),
        telephone: normalizePhone(String(sanitized.telephone ?? '')),
        adresse: String(sanitized.adresse ?? '').trim(),
        email: String(sanitized.email ?? '').trim(),
        numeroCin: formatCinDisplay(String(sanitized.numeroCin ?? '')),
      };
    }

    if (activeTable === 'parcours') {
      sanitized = {
        ...sanitized,
        idMention: Number(sanitized.idMention),
        idNiveau: Number(sanitized.idNiveau),
      };
    }

    if (activeTable === 'domaines') {
      sanitized = {
        ...sanitized,
        idFaculte: Number(sanitized.idFaculte),
      };
    }

    if (activeTable === 'mentions') {
      sanitized = {
        ...sanitized,
        idDomaine: Number(sanitized.idDomaine),
      };
    }

    if (activeTable === 'inscriptions') {
      const idMention = Number(sanitized.idMention);
      const idNiveau = Number(sanitized.idNiveau);
      const rawParcours = sanitized.idParcours;
      const validParcours =
        rawParcours !== null &&
        rawParcours !== '' &&
        rawParcours !== undefined &&
        db.parcours.some(
          (p) => p.id === Number(rawParcours) && p.idMention === idMention
        )
          ? Number(rawParcours)
          : null;

      sanitized = {
        ...sanitized,
        idEtudiant: Number(sanitized.idEtudiant),
        idAnnee: Number(sanitized.idAnnee),
        idMention,
        idNiveau,
        idParcours: validParcours,
        numInscription: String(sanitized.numInscription ?? '').trim(),
        numInscriptionPedagogique: String(
          sanitized.numInscriptionPedagogique ?? ''
        ).trim(),
        reference: String(sanitized.reference ?? '').trim(),
      };
    }

    const nextList = isCreating
      ? [sanitized, ...list]
      : list.map((item) => (Number(item.id) === recordId ? sanitized : item));

    const nextDb = { ...db, [activeTable]: nextList };

    onUpdateDb(
      nextDb,
      isCreating
        ? `Nouvel enregistrement ajouté dans ${activeTable}.`
        : `Enregistrement #${recordId} mis à jour.`
    );
    setEditingRecord(null);
  };

  const processLogoFile = async (file: File) => {
    if (!editingRecord) return;
    if (!file.type.startsWith('image/')) {
      setLogoError(
        'Veuillez sélectionner un fichier image valide (PNG, JPG, WebP ou SVG).'
      );
      return;
    }
    setLogoError(null);
    setLogoUploading(true);
    try {
      const compressed = await compressLogoFile(file);
      setEditingRecord((prev) => (prev ? { ...prev, logo: compressed } : prev));
      setLogoFileName(file.name);
    } catch {
      setLogoError("Impossible de charger ce logo. Essayez une autre image.");
    } finally {
      setLogoUploading(false);
    }
  };

  const handleLogoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processLogoFile(file);
  };

  const handleLogoDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingLogo) setIsDraggingLogo(true);
  };

  const handleLogoDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingLogo(false);
  };

  const handleLogoDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingLogo(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processLogoFile(file);
  };

  // Filtered students for searchable student picker inside Inscriptions modal
  const matchingStudents = useMemo(() => {
    const q = studentPickerQuery.trim().toLowerCase();
    const list = db.etudiants;
    if (!q) return list.slice(0, 60);
    return list
      .filter(
        (st) =>
          st.nom.toLowerCase().includes(q) ||
          st.prenom.toLowerCase().includes(q) ||
          st.numeroCin.toLowerCase().includes(q) ||
          String(st.id) === q
      )
      .slice(0, 60);
  }, [db.etudiants, studentPickerQuery]);

  const currentSelectedStudent = useMemo(() => {
    if (activeTable !== 'inscriptions' || !editingRecord) return null;
    return etudiantById.get(Number(editingRecord.idEtudiant)) ?? null;
  }, [activeTable, editingRecord, etudiantById]);

  const parcoursForSelectedMention = useMemo(() => {
    if (activeTable !== 'inscriptions' || !editingRecord) return [];
    const mid = Number(editingRecord.idMention);
    return db.parcours.filter((p) => p.idMention === mid);
  }, [activeTable, editingRecord, db.parcours]);

  const formatTableRowSummary = (row: Record<string, unknown>) => {
    const id = Number(row.id);
    let primary = '';
    let detail = '';

    switch (activeTable) {
      case 'annees': {
        const insCount = anneeInscriptionCounts.get(id) ?? 0;
        const chefNom = String(row.chefScolariteNom ?? '').trim();
        const hasSig = Boolean(row.chefScolariteSignature);
        primary = String(row.annee ?? '');
        detail = [
          `Année universitaire · ${insCount} inscription(s)`,
          chefNom ? `Chef Scolarité : ${chefNom}` : null,
          hasSig ? 'Signature configurée' : null,
        ]
          .filter(Boolean)
          .join(' · ');
        break;
      }
      case 'facultes':
        primary = String(row.faculte ?? '');
        detail = row.logo
          ? 'Établissement / Faculté (logo configuré)'
          : 'Établissement / Faculté';
        break;
      case 'domaines':
        primary = String(row.domaine ?? '');
        detail = `Faculté : ${faculteById.get(Number(row.idFaculte)) ?? `#${row.idFaculte}`}`;
        break;
      case 'mentions':
        primary = String(row.mention ?? '');
        detail = `Domaine : ${domaineById.get(Number(row.idDomaine)) ?? `#${row.idDomaine}`}`;
        break;
      case 'niveaux':
        primary = String(row.niveau ?? '');
        detail = `Grade : ${row.grade ?? ''}`;
        break;
      case 'parcours':
        primary = String(row.parcours ?? '');
        detail = `Mention : ${mentionById.get(Number(row.idMention)) ?? `#${row.idMention}`} · Niveau : ${niveauById.get(Number(row.idNiveau)) ?? `#${row.idNiveau}`}`;
        break;
      case 'etudiants':
        primary = `${row.nom ?? ''} ${row.prenom ?? ''}`.trim();
        detail = `${row.sexe ?? ''} · Né(e) ${formatDateFR(String(row.dateNaissance ?? '')) || '—'} · CIN ${row.numeroCin || '—'} · Tél ${row.telephone || '—'}${row.email ? ` · ${row.email}` : ''}`;
        break;
      case 'inscriptions': {
        const st = etudiantById.get(Number(row.idEtudiant));
        primary = `${row.numInscription || row.reference || 'Sans N°'} — ${st ? `${st.nom} ${st.prenom}` : `Étudiant #${row.idEtudiant}`}`;
        detail = `${anneeById.get(Number(row.idAnnee)) ?? ''} · ${niveauById.get(Number(row.idNiveau)) ?? ''} ${mentionById.get(Number(row.idMention)) ?? ''} · Réf: ${row.reference || '—'}${row.numInscriptionPedagogique ? ` · Péd: ${row.numInscriptionPedagogique}` : ''}`;
        break;
      }
    }

    return { id, primary, detail };
  };

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0">
      {/* Header & Tabs */}
      <div className="no-print bg-white border border-slate-200 rounded-lg p-3.5 sm:p-5 space-y-3.5 sm:space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-blue-50 text-blue-700 shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 font-display">
                Tables de Référence &amp; Saisie Directe
              </h2>
              <p className="text-xs text-slate-500">
                Administration complète des 8 tables relationnelles avec contrôle d&apos;intégrité
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex-1 sm:flex-none justify-center px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              Imprimer
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="flex-1 sm:flex-none justify-center px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Ajouter
            </button>
          </div>
        </div>

        {/* Table Selector Pills — défilement tactile horizontal sur téléphone */}
        <div className="flex flex-nowrap sm:flex-wrap gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {TABLE_TABS.map((t) => {
            const active = activeTable === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTable(t.key)}
                className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-2 border transition-colors ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`font-mono text-[11px] px-1.5 py-0.2 rounded ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-200/80 text-slate-700'
                  }`}
                >
                  {counts[t.key]}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search */}
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Filtrer dans ${activeTable}...`}
            className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
          />
        </div>
      </div>

      {/* Table Data */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-3.5 sm:px-5 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 text-xs text-slate-500 bg-slate-50/70">
          <span className="truncate">
            Table <strong className="text-slate-900">{activeTable}</strong> —{' '}
            {currentItems.length} enregistrement(s)
          </span>
          <span className="shrink-0 font-mono">
            Page {safePage} / {totalPages}
          </span>
        </div>

        {/* Mobile Card List (< md) */}
        <div className="md:hidden divide-y divide-slate-200">
          {pagedItems.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-slate-400">
              Aucun enregistrement trouvé.
            </div>
          ) : (
            pagedItems.map((row) => {
              const { id, primary, detail } = formatTableRowSummary(row);
              return (
                <div key={id} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {activeTable === 'facultes' &&
                        (row.logo ? (
                          <img
                            src={resolveAssetUrl(String(row.logo))}
                            alt={`Logo ${primary}`}
                            className="h-10 w-10 rounded border border-slate-200 bg-white object-contain p-0.5 shrink-0"
                          />
                        ) : (
                          <span className="h-10 w-10 rounded border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 shrink-0">
                            <ImagePlus className="w-4 h-4" />
                          </span>
                        ))}
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-slate-900 break-words">
                          {primary}
                        </p>
                        <p className="text-[11px] font-mono text-slate-400">
                          #{id}
                        </p>
                      </div>
                    </div>

                    <div className="no-print flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(row)}
                        className="p-2 text-slate-600 bg-slate-50 border border-slate-200 hover:text-amber-700 hover:bg-amber-50 rounded-md"
                        title="Modifier"
                        aria-label={`Modifier ${primary}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => requestDelete(row)}
                        className="p-2 text-red-600 bg-red-50/70 border border-red-200 hover:bg-red-100 rounded-md"
                        title="Supprimer"
                        aria-label={`Supprimer ${primary}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-slate-600 leading-relaxed break-words">
                    {detail}
                  </p>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 w-16">ID</th>
                <th className="py-3 px-4">Libellé principal</th>
                <th className="py-3 px-4">Détails / Relations</th>
                <th className="py-3 px-4 text-right no-print">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="py-10 text-center text-slate-400"
                  >
                    Aucun enregistrement trouvé.
                  </td>
                </tr>
              ) : (
                pagedItems.map((row) => {
                  const { id, primary, detail } = formatTableRowSummary(row);

                  return (
                    <tr key={id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-slate-400">
                        #{id}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">
                        {activeTable === 'facultes' ? (
                          <div className="flex items-center gap-2.5">
                            {row.logo ? (
                              <img
                                src={resolveAssetUrl(String(row.logo))}
                                alt={`Logo ${primary}`}
                                className="h-8 w-8 rounded border border-slate-200 bg-white object-contain p-0.5 shrink-0"
                              />
                            ) : (
                              <span className="h-8 w-8 rounded border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 shrink-0">
                                <ImagePlus className="w-3.5 h-3.5" />
                              </span>
                            )}
                            <span>{primary}</span>
                          </div>
                        ) : (
                          primary
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {activeTable === 'annees' && row.chefScolariteSignature ? (
                          <div className="flex items-center gap-2.5">
                            <span>{detail}</span>
                            <img
                              src={resolveAssetUrl(
                                String(row.chefScolariteSignature)
                              )}
                              alt={`Signature ${primary}`}
                              className="h-6 w-14 rounded border border-slate-200 bg-white object-contain p-0.5 shrink-0"
                            />
                          </div>
                        ) : (
                          detail
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right no-print">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(row)}
                            className="p-1.5 text-slate-500 hover:text-amber-600 hover:bg-amber-50 rounded"
                            title="Modifier"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDelete(row)}
                            className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded"
                            title="Supprimer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="no-print px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs bg-slate-50/50">
            <span className="text-slate-500">
              Affichage {(safePage - 1) * PAGE_SIZE + 1} –{' '}
              {Math.min(safePage * PAGE_SIZE, currentItems.length)} sur{' '}
              {currentItems.length}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 border border-slate-300 rounded bg-white disabled:opacity-40 hover:bg-slate-50"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-mono text-slate-700">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 border border-slate-300 rounded bg-white disabled:opacity-40 hover:bg-slate-50"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Record Modal */}
      {editingRecord && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-xl sm:rounded-lg shadow-xl max-w-2xl w-full border border-slate-200 overflow-hidden max-h-[92dvh] flex flex-col">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="text-sm font-semibold text-slate-900 truncate">
                {isCreating ? 'Nouvel enregistrement' : 'Modifier'} —{' '}
                <span className="text-blue-700">{activeTable}</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="p-1.5 rounded hover:bg-slate-100 text-slate-500 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSave}
              className="p-4 sm:p-6 pb-safe space-y-4 overflow-y-auto text-xs"
            >
              {activeTable === 'annees' && (
                <div className="space-y-4">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Année universitaire *
                    </label>
                    <input
                      required
                      value={String(editingRecord.annee ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          annee: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Nom du Chef de la Scolarité
                    </label>
                    <input
                      type="text"
                      value={String(editingRecord.chefScolariteNom ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          chefScolariteNom: e.target.value,
                        })
                      }
                      placeholder="ex. RAKOTO Jean"
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Signature scannée du Chef de la Scolarité
                    </label>
                    <div className="flex flex-wrap items-center gap-3">
                      {editingRecord.chefScolariteSignature ? (
                        <img
                          src={resolveAssetUrl(
                            String(editingRecord.chefScolariteSignature)
                          )}
                          alt="Signature Chef Scolarité"
                          className="h-12 w-auto object-contain border border-slate-200 rounded bg-white p-1"
                        />
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          Aucune signature importée
                        </span>
                      )}
                      <label className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer">
                        {editingRecord.chefScolariteSignature
                          ? 'Changer la signature'
                          : 'Importer une signature'}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = () => {
                              if (typeof reader.result === 'string') {
                                setEditingRecord((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        chefScolariteSignature: reader.result as string,
                                      }
                                    : prev
                                );
                              }
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                      </label>
                      {Boolean(editingRecord.chefScolariteSignature) && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditingRecord({
                              ...editingRecord,
                              chefScolariteSignature: '',
                            })
                          }
                          className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100"
                        >
                          Supprimer
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTable === 'facultes' && (
                <div className="space-y-4">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Libellé / Nom de la Faculté / Institut *
                    </label>
                    <input
                      required
                      value={String(editingRecord.faculte ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          faculte: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1.5">
                      Logo de l&apos;établissement
                    </label>
                    <div
                      onDragOver={handleLogoDragOver}
                      onDragLeave={handleLogoDragLeave}
                      onDrop={handleLogoDrop}
                      className={`rounded-lg border-2 border-dashed p-4 transition-colors ${
                        isDraggingLogo
                          ? 'border-blue-500 bg-blue-50/70'
                          : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                      }`}
                    >
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleLogoUpload}
                        className="hidden"
                      />
                      <div className="flex flex-col sm:flex-row items-center gap-4">
                        <button
                          type="button"
                          onClick={() => logoInputRef.current?.click()}
                          disabled={logoUploading}
                          title="Cliquer pour choisir un logo"
                          className="group relative h-20 w-20 shrink-0 rounded-lg border border-slate-200 bg-white shadow-xs flex items-center justify-center overflow-hidden hover:border-blue-400 transition-colors"
                        >
                          {logoUploading ? (
                            <Loader2 className="w-6 h-6 text-blue-600 animate-spin" />
                          ) : editingRecord.logo ? (
                            <>
                              <img
                                src={resolveAssetUrl(String(editingRecord.logo))}
                                alt="Aperçu logo"
                                className="h-full w-full object-contain p-1.5"
                              />
                              <span className="absolute inset-0 bg-slate-900/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                <Upload className="w-4 h-4 text-white" />
                              </span>
                            </>
                          ) : (
                            <ImagePlus className="w-7 h-7 text-slate-300 group-hover:text-blue-500 transition-colors" />
                          )}
                        </button>

                        <div className="flex-1 min-w-0 space-y-2 text-center sm:text-left">
                          <div>
                            <p className="text-xs font-semibold text-slate-800 truncate">
                              {logoFileName
                                ? `Fichier sélectionné : ${logoFileName}`
                                : editingRecord.logo
                                  ? String(editingRecord.logo) ===
                                    DEFAULT_FACULTE_LOGO
                                    ? 'Logo institutionnel par défaut'
                                    : 'Logo personnalisé configuré'
                                  : 'Aucun logo défini'}
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Glissez-déposez une image ici ou cliquez sur le
                              bouton ci-dessous (PNG, JPG, WebP, SVG · optimisé
                              automatiquement à 240 px max).
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                            <button
                              type="button"
                              disabled={logoUploading}
                              onClick={() => logoInputRef.current?.click()}
                              className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              {editingRecord.logo
                                ? 'Changer le logo'
                                : 'Ajouter un logo'}
                            </button>

                            {String(editingRecord.logo ?? '') !==
                              DEFAULT_FACULTE_LOGO && (
                              <button
                                type="button"
                                disabled={logoUploading}
                                onClick={() => {
                                  setEditingRecord({
                                    ...editingRecord,
                                    logo: DEFAULT_FACULTE_LOGO,
                                  });
                                  setLogoFileName('');
                                  setLogoError(null);
                                }}
                                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md inline-flex items-center gap-1.5 transition-colors"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Par défaut
                              </button>
                            )}

                            {Boolean(editingRecord.logo) && (
                              <button
                                type="button"
                                disabled={logoUploading}
                                onClick={() => {
                                  setEditingRecord({
                                    ...editingRecord,
                                    logo: '',
                                  });
                                  setLogoFileName('');
                                  setLogoError(null);
                                }}
                                className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-md inline-flex items-center gap-1.5 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Supprimer
                              </button>
                            )}
                          </div>

                          {logoError && (
                            <p className="text-[11px] text-red-600 font-medium">
                              {logoError}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTable === 'domaines' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Nom du Domaine *
                    </label>
                    <input
                      required
                      value={String(editingRecord.domaine ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          domaine: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Faculté de rattachement
                    </label>
                    <select
                      value={Number(editingRecord.idFaculte)}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          idFaculte: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                    >
                      {db.facultes.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.faculte}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {activeTable === 'mentions' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Nom de la Mention *
                    </label>
                    <input
                      required
                      value={String(editingRecord.mention ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          mention: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Domaine de rattachement
                    </label>
                    <select
                      value={Number(editingRecord.idDomaine)}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          idDomaine: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                    >
                      {db.domaines.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.domaine}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {activeTable === 'niveaux' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Niveau *
                    </label>
                    <input
                      required
                      value={String(editingRecord.niveau ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          niveau: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Grade *
                    </label>
                    <input
                      required
                      value={String(editingRecord.grade ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          grade: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                </div>
              )}

              {activeTable === 'parcours' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Nom du Parcours *
                    </label>
                    <input
                      required
                      value={String(editingRecord.parcours ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          parcours: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Mention
                    </label>
                    <select
                      value={Number(editingRecord.idMention)}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          idMention: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                    >
                      {db.mentions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.mention}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Niveau
                    </label>
                    <select
                      value={Number(editingRecord.idNiveau)}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          idNiveau: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                    >
                      {db.niveaux.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.niveau} ({n.grade})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {activeTable === 'etudiants' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Nom *
                    </label>
                    <input
                      required
                      value={String(editingRecord.nom ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          nom: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Prénom
                    </label>
                    <input
                      value={String(editingRecord.prenom ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          prenom: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Sexe
                    </label>
                    <select
                      value={
                        normalizeSex(String(editingRecord.sexe ?? 'M')) === 'F'
                          ? 'F'
                          : 'M'
                      }
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          sexe: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                    >
                      <option value="M">M (Masculin)</option>
                      <option value="F">F (Féminin)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Date de naissance
                    </label>
                    <input
                      type="date"
                      value={String(editingRecord.dateNaissance ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          dateNaissance: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Lieu de naissance
                    </label>
                    <input
                      value={String(editingRecord.lieuNaissance ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          lieuNaissance: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Nationalité
                    </label>
                    <input
                      value={String(editingRecord.nationalite ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          nationalite: formatNationaliteInput(e.target.value),
                        })
                      }
                      onBlur={() =>
                        setEditingRecord((prev) =>
                          prev
                            ? {
                                ...prev,
                                nationalite: normalizeNationalite(
                                  prev.nationalite
                                ),
                              }
                            : prev
                        )
                      }
                      placeholder={DEFAULT_NATIONALITE}
                      className="w-full px-3 py-2 border border-slate-300 rounded uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Numéro CIN
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={15}
                      value={String(editingRecord.numeroCin ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          numeroCin: formatCinMask(e.target.value),
                        })
                      }
                      placeholder="509 132 011 877"
                      className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Date délivrance CIN
                    </label>
                    <input
                      type="date"
                      value={String(editingRecord.dateCin ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          dateCin: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Lieu délivrance CIN
                    </label>
                    <input
                      value={String(editingRecord.lieuDelivrance ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          lieuDelivrance: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Téléphone
                    </label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={13}
                      value={String(editingRecord.telephone ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          telephone: formatPhoneMask(e.target.value),
                        })
                      }
                      onBlur={() =>
                        setEditingRecord((prev) =>
                          prev
                            ? {
                                ...prev,
                                telephone: normalizePhone(
                                  String(prev.telephone ?? '')
                                ),
                              }
                            : prev
                        )
                      }
                      placeholder="037 43 001 41"
                      className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      E-mail
                    </label>
                    <input
                      type="email"
                      value={String(editingRecord.email ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          email: e.target.value,
                        })
                      }
                      placeholder="exemple@domaine.mg"
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block font-medium text-slate-700 mb-1">
                      Adresse exacte
                    </label>
                    <input
                      value={String(editingRecord.adresse ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          adresse: e.target.value,
                        })
                      }
                      placeholder="Lot, quartier, commune, ville..."
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Nom du Père
                    </label>
                    <input
                      value={String(editingRecord.nomPere ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          nomPere: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Nom de la Mère
                    </label>
                    <input
                      value={String(editingRecord.nomMere ?? '')}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          nomMere: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                </div>
              )}

              {activeTable === 'inscriptions' && (
                <div className="space-y-3">
                  {/* Searchable student picker */}
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="font-medium text-slate-700">
                        Étudiant sélectionné
                      </label>
                      {currentSelectedStudent && (
                        <span className="font-semibold text-blue-700">
                          #{currentSelectedStudent.id} —{' '}
                          {currentSelectedStudent.nom}{' '}
                          {currentSelectedStudent.prenom}
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={studentPickerQuery}
                      onChange={(e) => setStudentPickerQuery(e.target.value)}
                      placeholder="Rechercher un étudiant par nom, prénom, CIN ou #ID..."
                      className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                    />
                    <select
                      value={Number(editingRecord.idEtudiant)}
                      onChange={(e) =>
                        setEditingRecord({
                          ...editingRecord,
                          idEtudiant: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      {currentSelectedStudent &&
                        !matchingStudents.some(
                          (s) => s.id === currentSelectedStudent.id
                        ) && (
                          <option value={currentSelectedStudent.id}>
                            #{currentSelectedStudent.id} —{' '}
                            {currentSelectedStudent.nom}{' '}
                            {currentSelectedStudent.prenom}
                          </option>
                        )}
                      {matchingStudents.map((st) => (
                        <option key={st.id} value={st.id}>
                          #{st.id} — {st.nom} {st.prenom} (
                          {st.numeroCin || 'Sans CIN'})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Année universitaire
                      </label>
                      <select
                        value={Number(editingRecord.idAnnee)}
                        onChange={(e) =>
                          setEditingRecord({
                            ...editingRecord,
                            idAnnee: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                      >
                        {db.annees.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.annee}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Mention
                      </label>
                      <select
                        value={Number(editingRecord.idMention)}
                        onChange={(e) =>
                          setEditingRecord({
                            ...editingRecord,
                            idMention: Number(e.target.value),
                            idParcours: null,
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                      >
                        {db.mentions.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.mention}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Niveau
                      </label>
                      <select
                        value={Number(editingRecord.idNiveau)}
                        onChange={(e) =>
                          setEditingRecord({
                            ...editingRecord,
                            idNiveau: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                      >
                        {db.niveaux.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.niveau} ({n.grade})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Parcours (optionnel)
                      </label>
                      <select
                        value={
                          editingRecord.idParcours
                            ? String(editingRecord.idParcours)
                            : ''
                        }
                        onChange={(e) =>
                          setEditingRecord({
                            ...editingRecord,
                            idParcours: e.target.value
                              ? Number(e.target.value)
                              : null,
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                      >
                        <option value="">Aucun parcours</option>
                        {parcoursForSelectedMention.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.parcours}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        N° de référence
                      </label>
                      <input
                        value={String(editingRecord.reference ?? '')}
                        onChange={(e) =>
                          setEditingRecord({
                            ...editingRecord,
                            reference: e.target.value,
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        N° inscription administrative
                      </label>
                      <input
                        value={String(editingRecord.numInscription ?? '')}
                        onChange={(e) =>
                          setEditingRecord({
                            ...editingRecord,
                            numInscription: e.target.value,
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">
                        N° inscription pédagogique
                      </label>
                      <input
                        value={String(
                          editingRecord.numInscriptionPedagogique ?? ''
                        )}
                        onChange={(e) =>
                          setEditingRecord({
                            ...editingRecord,
                            numInscriptionPedagogique: e.target.value,
                          })
                        }
                        placeholder="Ex : PED-2025-0001"
                        className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700"
                >
                  Enregistrer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal with Reassignment / Create-New Target */}
      {pendingDelete && (() => {
        const reassignable =
          pendingDelete.blocked && isReassignableEntity(pendingDelete.entity);
        const entityKey = isReassignableEntity(pendingDelete.entity)
          ? pendingDelete.entity
          : null;
        const singularLabel = entityKey
          ? ENTITY_SINGULAR_LABELS[entityKey]
          : pendingDelete.entity;

        const existingOptions: { value: string; label: string }[] = [];
        if (entityKey === 'facultes') {
          for (const f of db.facultes) {
            if (f.id !== pendingDelete.id) {
              existingOptions.push({ value: String(f.id), label: f.faculte });
            }
          }
        } else if (entityKey === 'domaines') {
          for (const d of db.domaines) {
            if (d.id !== pendingDelete.id) {
              const facName = faculteById.get(d.idFaculte);
              existingOptions.push({
                value: String(d.id),
                label: facName ? `${d.domaine} (${facName})` : d.domaine,
              });
            }
          }
        } else if (entityKey === 'mentions') {
          for (const m of db.mentions) {
            if (m.id !== pendingDelete.id) {
              const dom = db.domaines.find((d) => d.id === m.idDomaine);
              const facName = dom ? faculteById.get(dom.idFaculte) : undefined;
              const ctx = [dom?.domaine, facName].filter(Boolean).join(' · ');
              existingOptions.push({
                value: String(m.id),
                label: ctx ? `${m.mention} (${ctx})` : m.mention,
              });
            }
          }
        } else if (entityKey === 'niveaux') {
          for (const n of db.niveaux) {
            if (n.id !== pendingDelete.id) {
              existingOptions.push({
                value: String(n.id),
                label: `${n.niveau} (${n.grade})`,
              });
            }
          }
        } else if (entityKey === 'parcours') {
          for (const p of db.parcours) {
            if (p.id !== pendingDelete.id) {
              const menName = mentionById.get(p.idMention);
              const nivName = niveauById.get(p.idNiveau);
              const ctx = [menName, nivName].filter(Boolean).join(' · ');
              existingOptions.push({
                value: String(p.id),
                label: ctx ? `${p.parcours} (${ctx})` : p.parcours,
              });
            }
          }
          existingOptions.push({
            value: '__NULL__',
            label: '— Aucun parcours (détacher les inscriptions) —',
          });
        } else if (entityKey === 'annees') {
          for (const a of db.annees) {
            if (a.id !== pendingDelete.id) {
              existingOptions.push({ value: String(a.id), label: a.annee });
            }
          }
        }

        const canUseExisting = existingOptions.length > 0;

        return (
          <div className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div
              className={`bg-white rounded-lg shadow-xl w-full border border-slate-200 p-6 space-y-4 max-h-[90vh] overflow-y-auto ${
                reassignable ? 'max-w-lg' : 'max-w-md'
              }`}
            >
              <div className="flex items-start gap-3">
                <div
                  className={`p-2 rounded-full shrink-0 ${
                    pendingDelete.blocked
                      ? 'bg-amber-50 text-amber-600'
                      : 'bg-red-50 text-red-600'
                  }`}
                >
                  {pendingDelete.blocked ? (
                    <ShieldAlert className="w-5 h-5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5" />
                  )}
                </div>
                <div className="space-y-1.5 text-xs min-w-0 flex-1">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {reassignable
                      ? `Rattacher les enregistrements avant de supprimer (${singularLabel})`
                      : pendingDelete.blocked
                        ? 'Suppression bloquée par intégrité référentielle'
                        : 'Confirmer la suppression'}
                  </h3>
                  <p className="text-slate-600">
                    Élément à supprimer :{' '}
                    <strong>{pendingDelete.label}</strong> (#{pendingDelete.id})
                    dans <strong>{pendingDelete.entity}</strong>.
                  </p>
                  {pendingDelete.message && (
                    <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded text-amber-900">
                      {reassignable
                        ? `${pendingDelete.count} enregistrement(s) déjà inscrit(s) sont liés à cet élément. Choisissez où les rattacher avant la suppression :`
                        : pendingDelete.message}
                    </div>
                  )}
                </div>
              </div>

              {reassignable && entityKey && (
                <div className="space-y-3 text-xs pt-1">
                  {/* Option 1 : affecter à un élément existant */}
                  <div
                    className={`p-3 rounded-lg border transition-colors ${
                      pendingDelete.reassignMode === 'existing'
                        ? 'border-blue-400 bg-blue-50/40'
                        : 'border-slate-200 bg-white'
                    } ${!canUseExisting ? 'opacity-60' : ''}`}
                  >
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="radio"
                        name="delete-reassign-mode"
                        disabled={!canUseExisting}
                        checked={pendingDelete.reassignMode === 'existing'}
                        onChange={() =>
                          setPendingDelete((prev) =>
                            prev
                              ? { ...prev, reassignMode: 'existing', error: null }
                              : null
                          )
                        }
                        className="mt-0.5"
                      />
                      <span className="flex-1 space-y-2">
                        <span className="block font-semibold text-slate-900">
                          Affecter à un(e) autre {singularLabel} existant(e)
                        </span>
                        {!canUseExisting ? (
                          <span className="block text-[11px] text-slate-500">
                            Aucun autre élément disponible dans cette table :
                            utilisez l&apos;option ci-dessous pour en créer un
                            nouveau.
                          </span>
                        ) : (
                          pendingDelete.reassignMode === 'existing' && (
                            <select
                              value={pendingDelete.targetExistingId}
                              onChange={(e) =>
                                setPendingDelete((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        targetExistingId: e.target.value,
                                        error: null,
                                      }
                                    : null
                                )
                              }
                              className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white text-xs text-slate-800"
                            >
                              {existingOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          )
                        )}
                      </span>
                    </label>
                  </div>

                  {/* Option 2 : créer un nouvel élément et y rattacher */}
                  <div
                    className={`p-3 rounded-lg border transition-colors ${
                      pendingDelete.reassignMode === 'create'
                        ? 'border-blue-400 bg-blue-50/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="radio"
                        name="delete-reassign-mode"
                        checked={pendingDelete.reassignMode === 'create'}
                        onChange={() =>
                          setPendingDelete((prev) =>
                            prev
                              ? { ...prev, reassignMode: 'create', error: null }
                              : null
                          )
                        }
                        className="mt-0.5"
                      />
                      <span className="flex-1 space-y-2.5">
                        <span className="block font-semibold text-slate-900">
                          Ajouter un(e) nouveau/nouvelle {singularLabel} et y
                          rattacher les enregistrements
                        </span>

                        {pendingDelete.reassignMode === 'create' && (
                          <div
                            className="space-y-2 pt-0.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div>
                              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                                Nom du nouveau / de la nouvelle {singularLabel}{' '}
                                *
                              </label>
                              <input
                                type="text"
                                autoFocus
                                value={pendingDelete.newLabel}
                                onChange={(e) =>
                                  setPendingDelete((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          newLabel: e.target.value,
                                          error: null,
                                        }
                                      : null
                                  )
                                }
                                placeholder={
                                  entityKey === 'annees'
                                    ? 'ex. 2025-2026'
                                    : entityKey === 'niveaux'
                                      ? 'ex. L1, Master 1...'
                                      : `Saisir le libellé (${singularLabel})`
                                }
                                className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white text-xs text-slate-900"
                              />
                            </div>

                            {entityKey === 'domaines' && (
                              <div>
                                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                                  Faculté de rattachement
                                </label>
                                <select
                                  value={pendingDelete.newParentFaculteId}
                                  onChange={(e) =>
                                    setPendingDelete((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            newParentFaculteId: Number(
                                              e.target.value
                                            ),
                                          }
                                        : null
                                    )
                                  }
                                  className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white text-xs"
                                >
                                  {db.facultes.map((f) => (
                                    <option key={f.id} value={f.id}>
                                      {f.faculte}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {entityKey === 'mentions' && (
                              <div>
                                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                                  Domaine de rattachement
                                </label>
                                <select
                                  value={pendingDelete.newParentDomaineId}
                                  onChange={(e) =>
                                    setPendingDelete((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            newParentDomaineId: Number(
                                              e.target.value
                                            ),
                                          }
                                        : null
                                    )
                                  }
                                  className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white text-xs"
                                >
                                  {db.domaines.map((d) => (
                                    <option key={d.id} value={d.id}>
                                      {d.domaine} (
                                      {faculteById.get(d.idFaculte) ?? '—'})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {entityKey === 'niveaux' && (
                              <div>
                                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                                  Grade
                                </label>
                                <input
                                  type="text"
                                  value={pendingDelete.newGrade}
                                  onChange={(e) =>
                                    setPendingDelete((prev) =>
                                      prev
                                        ? { ...prev, newGrade: e.target.value }
                                        : null
                                    )
                                  }
                                  placeholder="Licence, Master, Doctorat..."
                                  className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white text-xs"
                                />
                              </div>
                            )}

                            {entityKey === 'parcours' && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                                    Filière / Mention
                                  </label>
                                  <select
                                    value={pendingDelete.newParentMentionId}
                                    onChange={(e) =>
                                      setPendingDelete((prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              newParentMentionId: Number(
                                                e.target.value
                                              ),
                                            }
                                          : null
                                      )
                                    }
                                    className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white text-xs"
                                  >
                                    {db.mentions.map((m) => (
                                      <option key={m.id} value={m.id}>
                                        {m.mention}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                                    Niveau
                                  </label>
                                  <select
                                    value={pendingDelete.newParentNiveauId}
                                    onChange={(e) =>
                                      setPendingDelete((prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              newParentNiveauId: Number(
                                                e.target.value
                                              ),
                                            }
                                          : null
                                      )
                                    }
                                    className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white text-xs"
                                  >
                                    {db.niveaux.map((n) => (
                                      <option key={n.id} value={n.id}>
                                        {n.niveau} ({n.grade})
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </span>
                    </label>
                  </div>

                  {pendingDelete.error && (
                    <div className="p-2.5 rounded bg-red-50 border border-red-200 text-red-700 text-xs">
                      {pendingDelete.error}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingDelete(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Annuler
                </button>
                {(!pendingDelete.blocked || reassignable) && (
                  <button
                    type="button"
                    onClick={confirmDelete}
                    className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-700"
                  >
                    {reassignable
                      ? pendingDelete.reassignMode === 'create'
                        ? 'Créer, rattacher et supprimer'
                        : 'Réaffecter et supprimer'
                      : 'Supprimer'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
