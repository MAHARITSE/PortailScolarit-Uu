import * as XLSX from 'xlsx';
import seedDataRaw from '../data/seedData.json';
import {
  buildStudentsExcelBuffer,
  extractExcelSheetPhotos,
} from './excelPhotoHelper';
import {
  StudentIdentityCandidate,
  StudentIdentityIndex,
  StudentMatchReason,
  backfillEmptyStudentFields,
  buildStudentIdentityIndexFromDb,
  normalizeIdentityText,
} from './studentDeduplication';
import {
  WampBootstrapSettings,
  createBlankDatabase,
  isWampMySqlMode,
  scheduleWampSettingSave,
} from './wampMySqlClient';
import {
  AnneeUniversitaire,
  BirthdateAnomaly,
  BreakdownItem,
  CardEditableLine,
  CertificateSettings,
  CertificateSectionKey,
  DashboardStats,
  DocumentKind,
  DocumentTemplate,
  DocumentTemplateRow,
  DocumentTemplates,
  FieldDefinition,
  HeaderLineItem,
  QrSize,
  DatabaseAuditReport,
  DoubleFiliereEntry,
  DuplicateCodeEntry,
  DuplicateStudentGroup,
  EnrichedInscription,
  Etudiant,
  ImportDuplicateMode,
  Niveau,
  NormalizedSex,
  SaveResult,
  ScolariteDatabase,
  StudentAssistedAssignment,
  StudentAssistedSuggestion,
  TableEntityKey,
} from '../types/scolarite';

const STORAGE_KEY = 'portail_scolarite_uu_db_v1';
const CERT_SETTINGS_KEY = 'portail_scolarite_uu_cert_settings_v1';
const ACTIVE_ANNEE_KEY = 'portail_scolarite_uu_active_annee_v1';
const DOC_TEMPLATES_KEY = 'portail_scolarite_uu_doc_templates_v1';

export const DEFAULT_SECTION_ORDER: CertificateSectionKey[] = [
  'reference',
  'title',
  'body',
  'signatureQr',
  'footer',
  'legalMention',
];

export const DEFAULT_CARD_FRONT_FIELDS: string[] = [
  'numInscription',
  'niveau',
  'mention',
  'grade',
  'dateNaissance',
  'lieuNaissance',
  'numeroCin',
  'telephone',
];

export const DEFAULT_CARD_BACK_FIELDS: string[] = [
  'faculte',
  'domaine',
  'mention',
  'parcours',
  'grade',
  'niveau',
  'annee',
  'numInscription',
  'reference',
];

export const CARD_FRONT_FIELD_OPTIONS: { id: string; label: string }[] = [
  { id: 'numInscription', label: 'N° inscr. administrative' },
  { id: 'numInscriptionPedagogique', label: 'N° inscr. pédagogique' },
  { id: 'niveau', label: 'Niveau' },
  { id: 'mention', label: 'Mention' },
  { id: 'dateNaissance', label: 'Date de naissance' },
  { id: 'lieuNaissance', label: 'Lieu de naissance' },
  { id: 'parcours', label: 'Parcours' },
  { id: 'domaine', label: 'Domaine' },
  { id: 'grade', label: 'Grade' },
  { id: 'faculte', label: 'Faculté / Établissement' },
  { id: 'telephone', label: 'Téléphone' },
  { id: 'adresse', label: 'Adresse exacte' },
  { id: 'email', label: 'E-mail' },
  { id: 'numeroCin', label: 'N° CIN' },
  { id: 'nationalite', label: 'Nationalité' },
  { id: 'reference', label: 'Référence' },
  { id: 'annee', label: 'Année universitaire' },
];

export const DEFAULT_CERTIFICATE_SETTINGS: CertificateSettings = {
  issueDate: '',
  signatoryTitle: '',
  signatoryName: '',
  showFiliation: true,
};

export function getSeedDatabase(): ScolariteDatabase {
  return structuredClone(seedDataRaw as ScolariteDatabase);
}

/**
 * Supprime d'éventuels anciens champs de certificat (`numeroCertificat`,
 * `dateDelivrance`, `certificateToken`) qui ne font plus partie de la base.
 */
function stripLegacyCertificateFields(db: ScolariteDatabase): ScolariteDatabase {
  const inscriptions = db.inscriptions.map((ins) => {
    const raw = ins as unknown as Record<string, unknown>;
    if (
      !('numeroCertificat' in raw) &&
      !('dateDelivrance' in raw) &&
      !('certificateToken' in raw)
    ) {
      return ins;
    }
    const {
      numeroCertificat: _n,
      dateDelivrance: _d,
      certificateToken: _t,
      ...rest
    } = raw;
    void _n;
    void _d;
    void _t;
    return rest as unknown as ScolariteDatabase['inscriptions'][number];
  });
  return { ...db, inscriptions };
}

export function loadDatabase(): ScolariteDatabase {
  // En mode WAMP (build deploy/wamp/), MySQL est l'unique source de données
  // et la base initiale est vide (jamais les 727 étudiants de démonstration).
  if (isWampMySqlMode()) {
    return createBlankDatabase();
  }
  try {
    if (typeof localStorage === 'undefined') {
      return getSeedDatabase();
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = getSeedDatabase();
      saveDatabase(seed);
      return seed;
    }
    const parsed = JSON.parse(raw) as ScolariteDatabase;
    if (
      !parsed ||
      !Array.isArray(parsed.etudiants) ||
      !Array.isArray(parsed.inscriptions) ||
      !Array.isArray(parsed.facultes) ||
      !Array.isArray(parsed.domaines) ||
      !Array.isArray(parsed.mentions) ||
      !Array.isArray(parsed.niveaux) ||
      !Array.isArray(parsed.parcours) ||
      !Array.isArray(parsed.annees)
    ) {
      const seed = getSeedDatabase();
      saveDatabase(seed);
      return seed;
    }
    return stripLegacyCertificateFields(parsed);
  } catch {
    return getSeedDatabase();
  }
}

export function saveDatabase(db: ScolariteDatabase): SaveResult {
  // En mode WAMP, la persistance passe directement par MySQL (/api/database) :
  // on n'écrit jamais la base dans localStorage (pas de limite 5 Mo navigateur).
  if (isWampMySqlMode()) {
    return { ok: true };
  }
  try {
    if (typeof localStorage === 'undefined') {
      return { ok: true };
    }
    const serialized = JSON.stringify(db);
    localStorage.setItem(STORAGE_KEY, serialized);
    return { ok: true };
  } catch (err) {
    console.error('Impossible de sauvegarder dans localStorage:', err);
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
    return {
      ok: false,
      error: isQuota
        ? 'Espace de stockage local saturé (5 Mo). Exportez une sauvegarde SQL et réduisez la taille des logos ou données.'
        : 'Erreur lors de la sauvegarde locale des données.',
    };
  }
}

export function getDatabaseStorageSizeKB(db: ScolariteDatabase): number {
  try {
    const bytes = new Blob([JSON.stringify(db)]).size;
    return Math.round(bytes / 1024);
  } catch {
    return Math.round(JSON.stringify(db).length / 1024);
  }
}

/** Année de début d'un libellé "2024-2025" (0 si non reconnue). */
export function anneeStartYear(label: string | null | undefined): number {
  const match = String(label ?? '').match(/(\d{4})/);
  return match ? Number(match[1]) : 0;
}

/** Trie les années universitaires de la plus récente à la plus ancienne. */
export function sortAnneesDesc<T extends { annee: string }>(annees: T[]): T[] {
  return [...annees].sort(
    (a, b) =>
      anneeStartYear(b.annee) - anneeStartYear(a.annee) ||
      b.annee.localeCompare(a.annee, 'fr')
  );
}

/** Année universitaire la plus récente du référentiel ("dernière année"). */
export function getLatestAnneeLabel(annees: { annee: string }[]): string {
  return sortAnneesDesc(annees)[0]?.annee ?? '';
}

/**
 * Année universitaire de travail : une seule année à la fois, par défaut la
 * plus récente. Le choix de l'utilisateur est mémorisé localement.
 */
export function loadActiveAnnee(annees: { annee: string }[]): string {
  const latest = getLatestAnneeLabel(annees);
  try {
    if (typeof localStorage === 'undefined') return latest;
    const stored = localStorage.getItem(ACTIVE_ANNEE_KEY);
    if (stored && annees.some((a) => a.annee === stored)) return stored;
  } catch {
    // ignore storage errors
  }
  return latest;
}

export function saveActiveAnnee(annee: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTIVE_ANNEE_KEY, annee);
    }
  } catch {
    // ignore preference persistence errors
  }
  if (isWampMySqlMode()) {
    scheduleWampSettingSave('active_annee', { annee }, 250);
  }
}

/**
 * Hydrate les réglages applicatifs (année active, certificats, modèles)
 * renvoyés par MySQL au démarrage en mode WAMP.
 */
export function hydrateWampSettings(settings: WampBootstrapSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (typeof settings.activeAnnee === 'string' && settings.activeAnnee.trim() !== '') {
      localStorage.setItem(ACTIVE_ANNEE_KEY, settings.activeAnnee);
    }
    if (settings.certificateSettings) {
      localStorage.setItem(
        CERT_SETTINGS_KEY,
        JSON.stringify(settings.certificateSettings)
      );
    }
    if (settings.documentTemplates) {
      localStorage.setItem(
        DOC_TEMPLATES_KEY,
        JSON.stringify(settings.documentTemplates)
      );
      emitPrimaryLogoUpdated(getPrimaryLogoUrl());
    }
  } catch {
    // ignore preference cache errors
  }
}

export function loadCertificateSettings(): CertificateSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_CERTIFICATE_SETTINGS };
    const raw = localStorage.getItem(CERT_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_CERTIFICATE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<CertificateSettings>;
    return {
      issueDate: typeof parsed.issueDate === 'string' ? parsed.issueDate : '',
      signatoryTitle:
        typeof parsed.signatoryTitle === 'string' &&
        parsed.signatoryTitle !== 'Le Responsable de la Scolarité Centrale'
          ? parsed.signatoryTitle
          : '',
      signatoryName: typeof parsed.signatoryName === 'string' ? parsed.signatoryName : '',
      showFiliation:
        typeof parsed.showFiliation === 'boolean'
          ? parsed.showFiliation
          : DEFAULT_CERTIFICATE_SETTINGS.showFiliation,
    };
  } catch {
    return { ...DEFAULT_CERTIFICATE_SETTINGS };
  }
}

export function saveCertificateSettings(settings: CertificateSettings): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CERT_SETTINGS_KEY, JSON.stringify(settings));
    }
  } catch {
    // ignore preference persistence errors
  }
  if (isWampMySqlMode()) {
    scheduleWampSettingSave('certificate_settings', settings, 350);
  }
}

export function resetToSeedDatabase(): ScolariteDatabase {
  const seed = getSeedDatabase();
  saveDatabase(seed);
  return seed;
}

export function createEmptyDatabase(): ScolariteDatabase {
  const empty: ScolariteDatabase = {
    annees: [],
    facultes: [],
    domaines: [],
    mentions: [],
    niveaux: [],
    parcours: [],
    etudiants: [],
    inscriptions: [],
  };
  saveDatabase(empty);
  return empty;
}

export function getNextId(items: { id: number }[]): number {
  if (items.length === 0) return 1;
  let max = 0;
  for (const item of items) {
    if (item.id > max) max = item.id;
  }
  return max + 1;
}

export function normalizeSex(raw: string | undefined | null): NormalizedSex {
  const s = (raw ?? '').trim().toUpperCase();
  if (s === 'M' || s === 'G' || s === 'H' || s === 'MASCULIN' || s === 'GARCON' || s === 'GARÇON') {
    return 'M';
  }
  if (s === 'F' || s === 'FEMININ' || s === 'FÉMININ') {
    return 'F';
  }
  return 'Autre';
}

/**
 * Formate progressivement un numéro de téléphone malgache selon le masque
 * `037 43 001 41` (groupes 3-2-3-2) pendant la saisie.
 * Sans espace final parasite afin que la touche Effacer reste fluide.
 */
export function formatPhoneMask(raw: string): string {
  let digits = String(raw ?? '').replace(/\D+/g, '');
  if (!digits) return '';
  // Accepte un collage au format international malgache (+261 3X XX XXX XX)
  if (digits.length >= 12 && digits.startsWith('261') && digits[3] === '3') {
    digits = `0${digits.slice(3, 12)}`;
  }
  const capped = digits.slice(0, 10);
  const parts: string[] = [];
  if (capped.length > 0) parts.push(capped.slice(0, 3));
  if (capped.length > 3) parts.push(capped.slice(3, 5));
  if (capped.length > 5) parts.push(capped.slice(5, 8));
  if (capped.length > 8) parts.push(capped.slice(8, 10));
  return parts.join(' ');
}

export function normalizePhone(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const digits = s.replace(/\D+/g, '');
  // Si le numéro dépasse 10 chiffres (ex. +261..., 00261..., préfixe ou chiffres en trop),
  // on prend uniquement les 9 derniers chiffres et on ajoute un 0 devant selon le masque 3-2-3-2.
  if (digits.length > 10) {
    return formatPhoneMask(`0${digits.slice(-9)}`);
  }
  // Excel often strips leading zero from 10-digit Madagascar numbers (373024156 -> 0373024156)
  if (digits.length === 9 && digits.startsWith('3')) {
    return formatPhoneMask(`0${digits}`);
  }
  if (digits.length === 10 && digits.startsWith('03')) {
    return formatPhoneMask(digits);
  }
  // Si la saisie ne contient que des chiffres/séparateurs locaux (jusqu'à 10 chiffres), conserver le masque 3-2-3-2
  if (digits.length > 0 && digits.length <= 10 && /^[\d\s.\-()]+$/.test(s)) {
    return formatPhoneMask(digits);
  }
  return s;
}

export const DEFAULT_NATIONALITE = 'MALAGASY';

/**
 * Normalise la nationalité : toujours en MAJUSCULES, avec `MALAGASY` par défaut
 * lorsque la valeur est vide.
 */
export function normalizeNationalite(raw: unknown): string {
  const cleaned = String(raw ?? '').trim().toLocaleUpperCase('fr-FR');
  return cleaned || DEFAULT_NATIONALITE;
}

/** Met la nationalité en majuscules en temps réel pendant la saisie. */
export function formatNationaliteInput(raw: string): string {
  return String(raw ?? '').toLocaleUpperCase('fr-FR');
}

const EMPTY_DOCUMENT_VALUE_RE =
  /^(?:—|-|–|aucun|aucune|—\s*aucun\s*—|non\s+renseign[ée]e?)$/i;

/**
 * Indique si une valeur est considérée comme vide pour l'affichage sur une
 * carte d'étudiant ou un certificat de scolarité (vide, tiret, « — Aucun — »,
 * « Non renseigné(e) »).
 */
export function isEmptyDocumentValue(value: string | null | undefined): boolean {
  const cleaned = (value ?? '').trim();
  if (!cleaned) return true;
  return EMPTY_DOCUMENT_VALUE_RE.test(cleaned);
}

export function normalizeCin(raw: string | undefined | null): string {
  return (raw ?? '').replace(/\s+/g, '').trim();
}

/**
 * Formate progressivement un numéro CIN malgache selon le masque
 * `509 132 011 877` (12 chiffres en groupes 3-3-3-3) pendant la saisie.
 * Sans espace final parasite afin que la touche Effacer reste fluide.
 */
export function formatCinMask(raw: string): string {
  const digits = String(raw ?? '').replace(/\D+/g, '').slice(0, 12);
  if (!digits) return '';
  const parts: string[] = [];
  for (let i = 0; i < digits.length; i += 3) {
    parts.push(digits.slice(i, i + 3));
  }
  return parts.join(' ');
}

/**
 * Formate un numéro CIN pour l'enregistrement et l'affichage (`509 132 011 877`)
 * tout en préservant un identifiant alphanumérique exceptionnel s'il n'est pas
 * composé uniquement de chiffres.
 */
export function formatCinDisplay(raw: string | null | undefined): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const digits = s.replace(/\D+/g, '');
  if (digits.length > 0 && digits.length <= 12 && /^[\d\s.\-/]+$/.test(s)) {
    return formatCinMask(digits);
  }
  return s;
}

const NIVEAU_CYCLES = ['licence', 'master', 'doctorat'] as const;
type NiveauCycle = (typeof NIVEAU_CYCLES)[number];

const NIVEAU_CYCLE_RANK: Record<NiveauCycle, number> = {
  licence: 0,
  master: 1,
  doctorat: 2,
};

/**
 * Clé canonique d'un niveau : "L1", "licence1", "Licence 1" et "1ère année Licence"
 * donnent tous "licence 1". Les libellés non reconnus sont simplement normalisés.
 */
export function normalizeNiveauKey(raw: string | null | undefined): string {
  const cleaned = (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[._\-/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const compact = cleaned.replace(/\s+/g, '');
  const cycleFor = (prefix: string): NiveauCycle | null => {
    if (prefix.startsWith('lic') || prefix === 'l') return 'licence';
    if (prefix.startsWith('mas') || prefix === 'm') return 'master';
    if (prefix.startsWith('doc') || prefix === 'd') return 'doctorat';
    return null;
  };
  const prefixPattern = '(licence|lic|master|mast|doctorat|doct|doctorant|m|l|d)';

  // "l1", "m2", "d3", "licence1", "master2", ...
  const shortMatch = compact.match(new RegExp(`^${prefixPattern}(\\d{1,2})$`));
  if (shortMatch) {
    const cycle = cycleFor(shortMatch[1]);
    if (cycle) return `${cycle} ${Number(shortMatch[2])}`;
  }

  // "1ereanneelicence", "2eanneemaster", ...
  const yearFirstMatch = compact.match(
    new RegExp(`^(\\d{1,2})(?:ere|ieme|e|nd|re)?annee(licence|lic|master|mast|doctorat|doct|m|l|d)$`)
  );
  if (yearFirstMatch) {
    const cycle = cycleFor(yearFirstMatch[2]);
    if (cycle) return `${cycle} ${Number(yearFirstMatch[1])}`;
  }

  // "licence1ereannee", "master2emeannee", ...
  const cycleFirstMatch = compact.match(
    new RegExp(`^${prefixPattern}(\\d{1,2})(?:ere|ieme|e|nd|re)?annee$`)
  );
  if (cycleFirstMatch) {
    const cycle = cycleFor(cycleFirstMatch[1]);
    if (cycle) return `${cycle} ${Number(cycleFirstMatch[2])}`;
  }

  return cleaned;
}

/** Tri lisible des niveaux : Licence 1..3, Master 1..2, Doctorat 1..3, puis alphabétique. */
export function compareNiveauKeys(a: string, b: string): number {
  const parse = (key: string) => {
    const match = key.match(/^(licence|master|doctorat)\s+(\d{1,2})$/);
    if (!match) return null;
    return {
      rank: NIVEAU_CYCLE_RANK[match[1] as NiveauCycle],
      year: Number(match[2]),
    };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa && pb) return pa.rank - pb.rank || pa.year - pb.year;
  if (pa) return -1;
  if (pb) return 1;
  return a.localeCompare(b, 'fr');
}

export interface NiveauFilterOption {
  /** Clé canonique utilisée pour le filtrage (ex. "licence 1") */
  key: string;
  /** Libellé le plus explicite rencontré (ex. "Licence 1", jamais "L1") */
  label: string;
  /** Nombre d'inscriptions concernées */
  count: number;
}

/**
 * Construit la liste des niveaux réellement présents dans un jeu de données,
 * en fusionnant les alias ("L1" + "Licence 1") et en triant les niveaux.
 */
export function buildNiveauFilterOptions(
  labels: Iterable<string>
): NiveauFilterOption[] {
  const groups = new Map<
    string,
    { count: number; labels: Map<string, number> }
  >();

  for (const raw of labels) {
    const key = normalizeNiveauKey(raw);
    if (!key) continue;
    const display = (raw ?? '').trim() || key;
    const group = groups.get(key) ?? { count: 0, labels: new Map() };
    group.count += 1;
    group.labels.set(display, (group.labels.get(display) ?? 0) + 1);
    groups.set(key, group);
  }

  return [...groups.entries()]
    .map(([key, group]) => {
      const canonical = key.match(/^(licence|master|doctorat) (\d{1,2})$/);
      if (canonical) {
        // Libellé officiel lisible, même si la base ne contient que l'alias "L1"
        const cycle =
          canonical[1].charAt(0).toUpperCase() + canonical[1].slice(1);
        return { key, label: `${cycle} ${canonical[2]}`, count: group.count };
      }
      const [label] = [...group.labels.entries()].sort(
        (a, b) => b[0].length - a[0].length || b[1] - a[1]
      )[0];
      return {
        key,
        label: label.charAt(0).toUpperCase() + label.slice(1),
        count: group.count,
      };
    })
    .sort((a, b) => compareNiveauKeys(a.key, b.key));
}

export function formatDateFR(isoOrRaw: string): string {
  if (!isoOrRaw) return '';
  const trimmed = isoOrRaw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-');
    return `${d}/${m}/${y}`;
  }
  if (/^\d{8}$/.test(trimmed)) {
    return `${trimmed.slice(6, 8)}/${trimmed.slice(4, 6)}/${trimmed.slice(0, 4)}`;
  }
  return trimmed;
}

export function parseDateToISO(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = String(value.getFullYear()).padStart(4, '0');
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'number' && !Number.isNaN(value)) {
    // Excel serial date
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const y = String(parsed.y).padStart(4, '0');
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  const s = String(value).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const frMatch = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (frMatch) {
    const [, d, m, y] = frMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return '';
}

export function calculateAge(dateNaissance: string, refDate = new Date()): number | null {
  if (!dateNaissance || !/^\d{4}-\d{2}-\d{2}$/.test(dateNaissance)) return null;
  const [y, m, d] = dateNaissance.split('-').map(Number);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  let age = refDate.getFullYear() - y;
  const monthDiff = refDate.getMonth() + 1 - m;
  if (monthDiff < 0 || (monthDiff === 0 && refDate.getDate() < d)) {
    age--;
  }
  return age;
}

export function getBirthdateAnomalyReason(
  dateNaissance: string,
  refDate = new Date()
): string | null {
  if (!dateNaissance) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateNaissance)) {
    return `Format invalide (${dateNaissance})`;
  }
  const [y, m, d] = dateNaissance.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return `Date calendaire invalide (${formatDateFR(dateNaissance)})`;
  }
  const currentYear = refDate.getFullYear();
  if (y > currentYear) {
    return `Année future / erronée (${y})`;
  }
  if (y < 1940) {
    return `Année trop ancienne (${y})`;
  }
  const age = calculateAge(dateNaissance, refDate);
  if (age !== null && age < 13) {
    return `Âge trop jeune pour l'université (${age} ans)`;
  }
  return null;
}

export function enrichInscriptions(
  db: ScolariteDatabase,
  anneeFilter?: string
): EnrichedInscription[] {
  const targetAnneeIds =
    anneeFilter && anneeFilter !== 'ALL'
      ? new Set(
          db.annees
            .filter((a) => a.annee === anneeFilter)
            .map((a) => a.id)
        )
      : null;

  const etuMap = new Map(db.etudiants.map((e) => [e.id, e]));
  const anneeMap = new Map(db.annees.map((a) => [a.id, a]));
  const facMap = new Map(db.facultes.map((f) => [f.id, f]));
  const domMap = new Map(db.domaines.map((d) => [d.id, d]));
  const menMap = new Map(db.mentions.map((m) => [m.id, m]));
  const nivMap = new Map(db.niveaux.map((n) => [n.id, n]));
  const parMap = new Map(db.parcours.map((p) => [p.id, p]));

  const result: EnrichedInscription[] = [];
  for (const ins of db.inscriptions) {
    if (targetAnneeIds && !targetAnneeIds.has(ins.idAnnee)) continue;
    const etu = etuMap.get(ins.idEtudiant);
    const annee = anneeMap.get(ins.idAnnee);
    const mention = menMap.get(ins.idMention);
    const niveau = nivMap.get(ins.idNiveau);
    if (!etu || !annee || !mention || !niveau) continue;

    const domaine = domMap.get(mention.idDomaine);
    const faculte = domaine ? facMap.get(domaine.idFaculte) : undefined;
    const parcours = ins.idParcours ? parMap.get(ins.idParcours) : undefined;

    result.push({
      idInscription: ins.id,
      idEtudiant: etu.id,
      idAnnee: annee.id,
      idFaculte: faculte?.id ?? 0,
      idDomaine: domaine?.id ?? 0,
      idMention: mention.id,
      idNiveau: niveau.id,
      idParcours: parcours?.id ?? null,
      reference: ins.reference,
      numInscription: ins.numInscription,
      numInscriptionPedagogique: ins.numInscriptionPedagogique ?? '',
      nom: etu.nom,
      prenom: etu.prenom,
      dateNaissance: etu.dateNaissance,
      lieuNaissance: etu.lieuNaissance,
      sexe: etu.sexe,
      sexeNormalized: normalizeSex(etu.sexe),
      telephone: etu.telephone,
      adresse: etu.adresse ?? '',
      email: etu.email ?? '',
      numeroCin: etu.numeroCin,
      dateCin: etu.dateCin,
      lieuDelivrance: etu.lieuDelivrance,
      nationalite: normalizeNationalite(etu.nationalite),
      nomPere: etu.nomPere,
      nomMere: etu.nomMere,
      faculte: faculte?.faculte ?? 'Non renseignée',
      faculteLogo: faculte?.logo ?? '/assets/logo-uu.jpg',
      domaine: domaine?.domaine ?? 'Non renseigné',
      mention: mention.mention,
      grade: niveau.grade,
      niveau: niveau.niveau,
      parcours: parcours ? parcours.parcours : '— Aucun —',
      annee: annee.annee,
      chefScolariteNom: annee.chefScolariteNom ?? '',
      chefScolariteSignature: annee.chefScolariteSignature ?? '',
      photo: etu.photo ?? '',
      customValues: ins.customValues ?? {},
    });
  }

  result.sort((a, b) => {
    const c = a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' });
    if (c !== 0) return c;
    return a.prenom.localeCompare(b.prenom, 'fr', { sensitivity: 'base' });
  });

  return result;
}

function buildBreakdown(
  rows: EnrichedInscription[],
  selector: (r: EnrichedInscription) => string
): BreakdownItem[] {
  const map = new Map<string, BreakdownItem>();
  for (const r of rows) {
    const label = selector(r) || 'Non renseigné';
    let item = map.get(label);
    if (!item) {
      item = { label, total: 0, male: 0, female: 0, other: 0 };
      map.set(label, item);
    }
    item.total++;
    if (r.sexeNormalized === 'M') item.male++;
    else if (r.sexeNormalized === 'F') item.female++;
    else item.other++;
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total);
}

/**
 * Compte, pour chaque couple `(idEtudiant, idAnnee)`, le nombre d'inscriptions
 * enregistrées afin d'identifier rapidement les étudiants en double filière.
 */
export function buildDoubleFiliereCountMap(
  inscriptions: readonly { idEtudiant: number; idAnnee: number }[]
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const ins of inscriptions) {
    const key = `${ins.idEtudiant}:${ins.idAnnee}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Indique si une inscription appartient à un étudiant inscrit dans au moins 2 filières la même année. */
export function isDoubleFiliereInscription(
  countMap: Map<string, number>,
  row: { idEtudiant: number; idAnnee: number }
): boolean {
  return (countMap.get(`${row.idEtudiant}:${row.idAnnee}`) ?? 0) > 1;
}

export function computeDashboardStats(
  db: ScolariteDatabase,
  filterAnnee = 'ALL'
): DashboardStats {
  const allRows = enrichInscriptions(db);
  const rows =
    filterAnnee === 'ALL' || !filterAnnee
      ? allRows
      : allRows.filter((r) => r.annee === filterAnnee);

  const uniqueStudentIds = new Set(rows.map((r) => r.idEtudiant));
  const doubleFiliereMap = buildDoubleFiliereCountMap(rows);
  const doubleFiliereStudentSet = new Set<number>();
  for (const r of rows) {
    if (isDoubleFiliereInscription(doubleFiliereMap, r)) {
      doubleFiliereStudentSet.add(r.idEtudiant);
    }
  }
  const doubleFiliereStudents = doubleFiliereStudentSet.size;
  const studentYearsMap = new Map<number, Set<number>>();
  for (const ins of db.inscriptions) {
    if (!studentYearsMap.has(ins.idEtudiant)) {
      studentYearsMap.set(ins.idEtudiant, new Set());
    }
    studentYearsMap.get(ins.idEtudiant)!.add(ins.idAnnee);
  }
  let multiYearStudents = 0;
  for (const id of uniqueStudentIds) {
    if ((studentYearsMap.get(id)?.size ?? 0) > 1) multiYearStudents++;
  }

  let maleCount = 0;
  let femaleCount = 0;
  let otherSexCount = 0;
  let withCinCount = 0;
  const lieuxMap = new Map<string, number>();

  for (const r of rows) {
    if (r.sexeNormalized === 'M') maleCount++;
    else if (r.sexeNormalized === 'F') femaleCount++;
    else otherSexCount++;

    if (normalizeCin(r.numeroCin).length > 0) withCinCount++;

    const lieu = r.lieuDelivrance.trim().toUpperCase();
    if (lieu) {
      lieuxMap.set(lieu, (lieuxMap.get(lieu) ?? 0) + 1);
    }
  }

  const cinCompletionRate =
    rows.length > 0 ? Math.round((withCinCount / rows.length) * 100) : 0;

  const topLieuxDelivrance = Array.from(lieuxMap.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    totalInscriptions: rows.length,
    uniqueStudents: uniqueStudentIds.size,
    multiYearStudents,
    doubleFiliereStudents,
    maleCount,
    femaleCount,
    otherSexCount,
    cinCompletionRate,
    withCinCount,
    byMention: buildBreakdown(rows, (r) => r.mention),
    byFaculte: buildBreakdown(rows, (r) => r.faculte),
    byNiveau: buildBreakdown(rows, (r) => r.niveau),
    byGrade: buildBreakdown(rows, (r) => r.grade),
    byAnnee: buildBreakdown(allRows, (r) => r.annee),
    topLieuxDelivrance,
  };
}

export function auditDatabase(
  db: ScolariteDatabase,
  refDate = new Date()
): DatabaseAuditReport {
  const suspiciousBirthdates: BirthdateAnomaly[] = [];
  const nonStandardSex: Etudiant[] = [];
  const missingCin: Etudiant[] = [];
  const missingTelephone: Etudiant[] = [];

  const cinGroups = new Map<string, Etudiant[]>();
  const identityGroups = new Map<string, Etudiant[]>();

  for (const e of db.etudiants) {
    const dobReason = getBirthdateAnomalyReason(e.dateNaissance, refDate);
    if (dobReason) {
      suspiciousBirthdates.push({ etudiant: e, reason: dobReason });
    }

    if (e.sexe !== 'M' && e.sexe !== 'F') {
      nonStandardSex.push(e);
    }

    const cinNorm = normalizeCin(e.numeroCin);
    if (!cinNorm) {
      missingCin.push(e);
    } else {
      if (!cinGroups.has(cinNorm)) cinGroups.set(cinNorm, []);
      cinGroups.get(cinNorm)!.push(e);
    }

    if (!e.telephone || !e.telephone.trim()) {
      missingTelephone.push(e);
    }

    const idKey = `${e.nom.trim().toLowerCase()}|${e.prenom.trim().toLowerCase()}|${e.dateNaissance.trim()}`;
    if (e.nom.trim()) {
      if (!identityGroups.has(idKey)) identityGroups.set(idKey, []);
      identityGroups.get(idKey)!.push(e);
    }
  }

  const duplicateStudents: DuplicateStudentGroup[] = [];
  const seenGroupIds = new Set<string>();

  for (const [cin, list] of cinGroups.entries()) {
    if (list.length > 1) {
      const sig = list.map((x) => x.id).sort((a, b) => a - b).join(',');
      seenGroupIds.add(sig);
      duplicateStudents.push({
        key: `cin:${cin}`,
        reason: `Même numéro CIN (${cin})`,
        etudiants: list,
      });
    }
  }

  for (const [key, list] of identityGroups.entries()) {
    if (list.length > 1) {
      const sig = list.map((x) => x.id).sort((a, b) => a - b).join(',');
      if (!seenGroupIds.has(sig)) {
        seenGroupIds.add(sig);
        duplicateStudents.push({
          key: `id:${key}`,
          reason: 'Même Nom, Prénom(s) et Date de naissance',
          etudiants: list,
        });
      }
    }
  }

  // Check duplicate references / numInscription within same academic year
  const anneeMap = new Map(db.annees.map((a) => [a.id, a.annee]));
  const refGroups = new Map<string, number[]>();
  const numGroups = new Map<string, { inscriptionIds: number[]; studentIds: Set<number> }>();

  const etuMap = new Map(db.etudiants.map((e) => [e.id, e]));
  const etuIds = new Set(db.etudiants.map((e) => e.id));
  const menIds = new Set(db.mentions.map((m) => m.id));
  const nivIds = new Set(db.niveaux.map((n) => n.id));
  const annIds = new Set(db.annees.map((a) => a.id));
  const orphanInscriptions = [];

  for (const ins of db.inscriptions) {
    if (
      !etuIds.has(ins.idEtudiant) ||
      !menIds.has(ins.idMention) ||
      !nivIds.has(ins.idNiveau) ||
      !annIds.has(ins.idAnnee)
    ) {
      orphanInscriptions.push(ins);
    }
    if (ins.reference.trim()) {
      const k = `${ins.idAnnee}::${ins.reference.trim().toLowerCase()}`;
      if (!refGroups.has(k)) refGroups.set(k, []);
      refGroups.get(k)!.push(ins.id);
    }
    if (ins.numInscription.trim()) {
      const k = `${ins.idAnnee}::${ins.numInscription.trim().toLowerCase()}`;
      let grp = numGroups.get(k);
      if (!grp) {
        grp = { inscriptionIds: [], studentIds: new Set<number>() };
        numGroups.set(k, grp);
      }
      grp.inscriptionIds.push(ins.id);
      grp.studentIds.add(ins.idEtudiant);
    }
  }

  const duplicateReferences: DuplicateCodeEntry[] = [];
  for (const [k, ids] of refGroups.entries()) {
    if (ids.length > 1) {
      const [idAnneeStr, value] = k.split('::');
      duplicateReferences.push({
        value,
        annee: anneeMap.get(Number(idAnneeStr)) ?? idAnneeStr,
        inscriptionIds: ids,
      });
    }
  }

  const duplicateNumInscriptions: DuplicateCodeEntry[] = [];
  for (const [k, grp] of numGroups.entries()) {
    // Un même étudiant en double filière peut partager son matricule administratif
    // entre ses deux filières : on ne signale un doublon que s'il concerne deux étudiants distincts.
    if (grp.inscriptionIds.length > 1 && grp.studentIds.size > 1) {
      const [idAnneeStr, value] = k.split('::');
      duplicateNumInscriptions.push({
        value,
        annee: anneeMap.get(Number(idAnneeStr)) ?? idAnneeStr,
        inscriptionIds: grp.inscriptionIds,
      });
    }
  }

  // Synthèse informative des étudiants inscrits en double filière (même année, même fiche étudiant)
  const enrichedByStudentYear = new Map<string, EnrichedInscription[]>();
  for (const row of enrichInscriptions(db)) {
    const k = `${row.idEtudiant}:${row.idAnnee}`;
    const list = enrichedByStudentYear.get(k);
    if (list) list.push(row);
    else enrichedByStudentYear.set(k, [row]);
  }
  const doubleFiliereEntries: DoubleFiliereEntry[] = [];
  for (const list of enrichedByStudentYear.values()) {
    if (list.length < 2) continue;
    const first = list[0];
    const etudiant = etuMap.get(first.idEtudiant);
    if (!etudiant) continue;
    doubleFiliereEntries.push({
      etudiant,
      idAnnee: first.idAnnee,
      annee: first.annee,
      inscriptions: list,
    });
  }
  doubleFiliereEntries.sort(
    (a, b) =>
      b.annee.localeCompare(a.annee, 'fr', { numeric: true }) ||
      a.etudiant.nom.localeCompare(b.etudiant.nom, 'fr', { sensitivity: 'base' }) ||
      a.etudiant.prenom.localeCompare(b.etudiant.prenom, 'fr', { sensitivity: 'base' })
  );

  const totalAnomalies =
    duplicateStudents.length +
    suspiciousBirthdates.length +
    nonStandardSex.length +
    duplicateReferences.length +
    duplicateNumInscriptions.length +
    orphanInscriptions.length;

  return {
    duplicateStudents,
    doubleFiliereEntries,
    suspiciousBirthdates,
    nonStandardSex,
    missingCin,
    missingTelephone,
    duplicateReferences,
    duplicateNumInscriptions,
    orphanInscriptions,
    totalAnomalies,
  };
}

/** Construit les lignes structurées du rapport d'audit qualité (pour export Excel). */
export function buildAuditReportRows(
  audit: DatabaseAuditReport
): Record<string, string>[] {
  const rows: Record<string, string>[] = [];

  const studentRow = (
    category: string,
    detail: string,
    e: Etudiant
  ): Record<string, string> => ({
    Catégorie: category,
    Détail: detail,
    'ID étudiant': String(e.id),
    NOM: e.nom,
    PRÉNOMS: e.prenom,
    'Date de naissance': formatDateFR(e.dateNaissance),
    Téléphone: e.telephone,
    CIN: e.numeroCin,
  });

  for (const group of audit.duplicateStudents) {
    for (const e of group.etudiants) {
      rows.push(studentRow('Doublon étudiant', group.reason, e));
    }
  }
  for (const { etudiant, reason } of audit.suspiciousBirthdates) {
    rows.push(studentRow('Date de naissance', reason, etudiant));
  }
  for (const e of audit.nonStandardSex) {
    rows.push(
      studentRow(
        'Code sexe non standard',
        `« ${e.sexe} » → ${normalizeSex(e.sexe)}`,
        e
      )
    );
  }
  for (const e of audit.missingCin) {
    rows.push(studentRow('CIN manquant', '', e));
  }
  for (const e of audit.missingTelephone) {
    rows.push(studentRow('Téléphone manquant', '', e));
  }
  for (const dup of audit.duplicateReferences) {
    rows.push({
      Catégorie: 'Référence dupliquée',
      Détail: `${dup.value} (${dup.annee}) — inscriptions ${dup.inscriptionIds.join(', ')}`,
      'ID étudiant': '',
      NOM: '',
      PRÉNOMS: '',
      'Date de naissance': '',
      Téléphone: '',
      CIN: '',
    });
  }
  for (const dup of audit.duplicateNumInscriptions) {
    rows.push({
      Catégorie: 'N° inscription dupliqué',
      Détail: `${dup.value} (${dup.annee}) — inscriptions ${dup.inscriptionIds.join(', ')}`,
      'ID étudiant': '',
      NOM: '',
      PRÉNOMS: '',
      'Date de naissance': '',
      Téléphone: '',
      CIN: '',
    });
  }
  for (const ins of audit.orphanInscriptions) {
    rows.push({
      Catégorie: 'Inscription orpheline',
      Détail: `#${ins.id} (étudiant #${ins.idEtudiant})`,
      'ID étudiant': '',
      NOM: '',
      PRÉNOMS: '',
      'Date de naissance': '',
      Téléphone: '',
      CIN: '',
    });
  }

  return rows;
}

export function exportAuditReportToXlsx(
  audit: DatabaseAuditReport,
  anneeLabel?: string
): void {
  const rows = buildAuditReportRows(audit);
  const ws =
    rows.length > 0
      ? XLSX.utils.json_to_sheet(rows)
      : XLSX.utils.aoa_to_sheet([
          [
            'Catégorie',
            'Détail',
            'ID étudiant',
            'NOM',
            'PRÉNOMS',
            'Date de naissance',
            'Téléphone',
            'CIN',
          ],
        ]);
  ws['!cols'] = [
    { wch: 24 },
    { wch: 40 },
    { wch: 14 },
    { wch: 22 },
    { wch: 26 },
    { wch: 18 },
    { wch: 16 },
    { wch: 18 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Audit');
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const suffix = (anneeLabel || 'Toutes').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `Audit qualite donnees ${suffix} du ${dd}-${mm}-${yy}.xlsx`);
}

/* ------------------------------------------------------------------ */
/* Modèles de documents (administration)                              */
/* ------------------------------------------------------------------ */

const DOC_TEMPLATE_ROWS: { id: string; label: string }[] = [
  { id: 'institution', label: 'Institution' },
  { id: 'domaine', label: 'Domaine' },
  { id: 'mention', label: 'Mention' },
  { id: 'parcours', label: 'Parcours' },
  { id: 'grade', label: 'Grade' },
  { id: 'niveau', label: 'Niveau' },
  { id: 'annee', label: 'Année universitaire' },
  { id: 'numInscription', label: 'N° inscription' },
  { id: 'reference', label: 'Référence' },
];

/** Champs standard proposés dans l'administration (ordre par défaut). */
export const STANDARD_FIELD_DEFINITIONS: FieldDefinition[] = [
  { id: 'nom', label: 'Nom', type: 'text', enabled: true, required: true, custom: false, uppercase: true, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'prenom', label: 'Prénom(s)', type: 'text', enabled: true, required: true, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'dateNaissance', label: 'Date de naissance', type: 'date', enabled: true, required: true, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'lieuNaissance', label: 'Lieu de naissance', type: 'text', enabled: true, required: false, custom: false, uppercase: true, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'niveau', label: 'Classe / Niveau', type: 'text', enabled: true, required: true, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'mention', label: 'Mention', type: 'text', enabled: true, required: false, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'annee', label: 'Année scolaire', type: 'text', enabled: true, required: true, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'matricule', label: 'Matricule', type: 'text', enabled: true, required: false, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'faculte', label: 'Établissement / Faculté', type: 'text', enabled: false, required: false, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'domaine', label: 'Domaine', type: 'text', enabled: false, required: false, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'parcours', label: 'Parcours', type: 'text', enabled: false, required: false, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'numeroCin', label: 'CIN', type: 'text', enabled: false, required: false, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '999 999 999 999', options: [], help: '', fullWidth: false },
  { id: 'telephone', label: 'Téléphone', type: 'text', enabled: false, required: false, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'nationalite', label: 'Nationalité', type: 'text', enabled: false, required: false, custom: false, uppercase: true, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
  { id: 'filiation', label: 'Filiation (père / mère)', type: 'text', enabled: false, required: false, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: true },
  { id: 'reference', label: 'Référence', type: 'text', enabled: false, required: false, custom: false, uppercase: false, dateFormat: 'JJ/MM/AAAA', mask: '', options: [], help: '', fullWidth: false },
];

/** Variables insérables dans le corps du certificat. */
export const CERTIFICATE_VARIABLES: { key: string; label: string }[] = [
  { key: 'civilite', label: 'Civilité' },
  { key: 'accord_e', label: 'Accord féminin (« e »)' },
  { key: 'enfant_de', label: 'Fils de / Fille de' },
  { key: 'nom', label: 'Nom' },
  { key: 'prenom', label: 'Prénom(s)' },
  { key: 'nom_complet', label: 'Nom complet' },
  { key: 'date_naissance', label: 'Date de naissance' },
  { key: 'lieu_naissance', label: 'Lieu de naissance' },
  { key: 'nationalite', label: 'Nationalité' },
  { key: 'cin', label: 'N° CIN' },
  { key: 'nom_pere', label: 'Nom du père' },
  { key: 'nom_mere', label: 'Nom de la mère' },
  { key: 'telephone', label: 'Téléphone' },
  { key: 'classe', label: 'Classe / Niveau' },
  { key: 'domaine', label: 'Domaine' },
  { key: 'mention', label: 'Mention' },
  { key: 'annee_scolaire', label: 'Année scolaire' },
  { key: 'matricule', label: 'N° inscr. administrative / Matricule' },
  { key: 'num_inscription_pedagogique', label: 'N° inscription pédagogique' },
  { key: 'reference', label: 'Référence' },
  { key: 'adresse', label: 'Adresse exacte' },
  { key: 'email', label: 'E-mail' },
  { key: 'grade', label: 'Grade' },
  { key: 'parcours', label: 'Parcours' },
  { key: 'faculte', label: 'Établissement' },
  { key: 'signataire_titre', label: 'Titre du signataire' },
  { key: 'signataire_nom', label: 'Nom du signataire' },
  { key: 'lieu_signature', label: 'Lieu de signature' },
];

/**
 * Certificat complet par défaut : inclut l'ensemble des informations officielles
 * de l'étudiant afin que l'utilisateur puisse simplement retirer ce qu'il juge
 * inutile dans le Studio de Modèles.
 */
export const DEFAULT_CERTIFICATE_PHRASE =
  'Je soussigné(e), {{signataire_titre}}, certifie que {{civilite}} {{nom_complet}}, ' +
  'né{{accord_e}} le {{date_naissance}} à {{lieu_naissance}}, de nationalité {{nationalite}}, ' +
  'titulaire de la CIN n° {{cin}}, {{enfant_de}} {{nom_pere}} et de {{nom_mere}}, ' +
  'domicilié{{accord_e}} à {{adresse}},\n\n' +
  'est régulièrement inscrit{{accord_e}} à {{faculte}} — Domaine : {{domaine}} — ' +
  'Mention : {{mention}} — Parcours : {{parcours}} — Niveau : {{classe}} ({{grade}}), ' +
  'au titre de l’année universitaire {{annee_scolaire}}, sous le matricule {{matricule}} ' +
  '(n° pédagogique : {{num_inscription_pedagogique}}).\n\n' +
  'Le présent certificat est délivré à l’intéressé{{accord_e}} pour servir et valoir ' +
  'ce que de droit.';

export const QR_PIXEL_SIZES: Record<QrSize, number> = {
  small: 72,
  medium: 96,
  large: 128,
};

/** Valeur affichée pour un champ du certificat. */
export function getCertificateFieldValue(
  record: EnrichedInscription,
  field: FieldDefinition
): string {
  const formatDate = (iso: string) => {
    if (!iso) return '';
    return field.dateFormat === 'AAAA-MM-JJ' ? iso : formatDateFR(iso);
  };
  const clean = (val: string | null | undefined) =>
    isEmptyDocumentValue(val) ? '' : String(val ?? '').trim();
  switch (field.id) {
    case 'nom':
      return record.nom;
    case 'prenom':
      return record.prenom;
    case 'dateNaissance':
      return formatDate(record.dateNaissance);
    case 'lieuNaissance':
      return clean(record.lieuNaissance);
    case 'niveau':
      return clean(record.niveau);
    case 'mention':
      return clean(record.mention);
    case 'annee':
      return clean(record.annee);
    case 'matricule':
      return clean(record.numInscription);
    case 'faculte':
      return clean(record.faculte);
    case 'domaine':
      return clean(record.domaine);
    case 'parcours':
      return clean(record.parcours);
    case 'numeroCin':
      return formatCinDisplay(clean(record.numeroCin));
    case 'telephone':
      return clean(record.telephone);
    case 'nationalite':
      return normalizeNationalite(record.nationalite);
    case 'filiation':
      return [record.nomPere, record.nomMere].filter(Boolean).join(' · ');
    case 'reference':
      return clean(record.reference);
    default:
      return clean(record.customValues?.[field.id]);
  }
}

/** Applique le formatage configuré (majuscules, masque) à une valeur. */
export function formatFieldValue(field: FieldDefinition, raw: string): string {
  let value = (raw ?? '').trim();
  if (!value) return '';
  if (field.type === 'date') {
    value = parseDateToISO(value) || value;
    return field.dateFormat === 'AAAA-MM-JJ' ? value : formatDateFR(value);
  }
  if (field.uppercase) value = value.toLocaleUpperCase('fr-FR');
  if (field.mask) {
    const digits = value.replace(/\D+/g, '');
    let index = 0;
    let masked = '';
    for (const char of field.mask) {
      if (index >= digits.length) break;
      masked += char === '9' ? digits[index++] : char;
    }
    if (digits.length > index) masked += digits.slice(index);
    return masked;
  }
  return value;
}

/** Variables disponibles dans le corps du certificat. */
export function buildCertificateVariables(
  record: EnrichedInscription,
  template: DocumentTemplate,
  extra: {
    signataireTitre?: string;
    signataireNom?: string;
  } = {}
): Record<string, string> {
  const isFemale = (record.sexeNormalized ?? normalizeSex(record.sexe)) === 'F';
  const fieldById = new Map(template.fields.map((f) => [f.id, f]));
  const clean = (raw: string | null | undefined) =>
    isEmptyDocumentValue(raw) ? '' : String(raw ?? '').trim();
  const formatStd = (id: string, raw: string) => {
    const cleaned = clean(raw);
    if (!cleaned) return '';
    const def =
      fieldById.get(id) ?? STANDARD_FIELD_DEFINITIONS.find((f) => f.id === id);
    return def ? formatFieldValue(def, cleaned) : cleaned;
  };

  const vars: Record<string, string> = {
    civilite: isFemale ? 'Mme/Mlle' : 'M.',
    nom: formatStd('nom', record.nom),
    prenom: formatStd('prenom', record.prenom),
    nom_complet: `${formatStd('nom', record.nom)} ${formatStd('prenom', record.prenom)}`.trim(),
    date_naissance: formatStd('dateNaissance', record.dateNaissance),
    lieu_naissance: formatStd('lieuNaissance', record.lieuNaissance),
    classe: formatStd('niveau', record.niveau),
    niveau: formatStd('niveau', record.niveau),
    mention: formatStd('mention', record.mention),
    annee_scolaire: formatStd('annee', record.annee),
    annee: formatStd('annee', record.annee),
    matricule: formatStd('matricule', record.numInscription),
    num_inscription_administrative: formatStd('matricule', record.numInscription),
    num_inscription_pedagogique: clean(record.numInscriptionPedagogique),
    adresse: clean(record.adresse),
    email: clean(record.email),
    grade: clean(record.grade),
    parcours: clean(record.parcours),
    nationalite: normalizeNationalite(record.nationalite),
    cin: formatStd('numeroCin', record.numeroCin),
    nom_pere: formatStd('nomPere', record.nomPere),
    nom_mere: formatStd('nomMere', record.nomMere),
    telephone: formatStd('telephone', record.telephone),
    enfant_de: isFemale ? 'Fille de' : 'Fils de',
    faculte: formatStd('faculte', record.faculte),
    accord_e: isFemale ? 'e' : '',
    signataire_titre: extra.signataireTitre ?? template.signature.title,
    signataire_nom: extra.signataireNom ?? template.signature.name,
    lieu_signature: template.signature.place,
    domaine: formatStd('domaine', record.domaine),
    filiere: formatStd('mention', record.mention),
    reference: formatStd('reference', record.reference),
  };

  for (const field of template.fields) {
    if (!field.custom) continue;
    vars[field.id] = formatFieldValue(field, clean(record.customValues?.[field.id]));
  }
  return vars;
}

const ACADEMIC_VAR_LABEL_PATTERNS: Record<string, string> = {
  parcours: '(?:parcours)',
  faculte:
    '(?:facult[ée]\\s*\\/\\s*[ée]tablissement|facult[ée]|[ée]tablissement|institution)',
  domaine: '(?:domaine)',
  mention: '(?:mention|fili[èe]re)',
  filiere: '(?:fili[èe]re|mention)',
  niveau: '(?:classe\\s*\\/\\s*niveau|niveau|classe)',
  classe: '(?:classe\\s*\\/\\s*niveau|classe|niveau)',
  grade: '(?:grade)',
};

/** Remplace les {{variables}} du corps du certificat en omettant les mentions académiques vides. */
export function renderCertificateBody(
  bodyTemplate: string,
  variables: Record<string, string>
): string {
  const emptyAcademicKeys = Object.keys(ACADEMIC_VAR_LABEL_PATTERNS).filter(
    (key) => key in variables && isEmptyDocumentValue(variables[key])
  );

  let processed = bodyTemplate ?? '';

  if (emptyAcademicKeys.length > 0 && processed.includes('{{')) {
    const lines = processed.split('\n');
    const keptLines: string[] = [];

    for (const line of lines) {
      let dropLine = false;
      let nextLine = line;
      let touched = false;

      for (const key of emptyAcademicKeys) {
        const varTokenRe = new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`);
        if (!varTokenRe.test(nextLine)) continue;

        const labelPat = ACADEMIC_VAR_LABEL_PATTERNS[key];
        const standaloneLineRe = new RegExp(
          `^[ \\t]*(?:[-•*–—][ \\t]*)?${labelPat}[ \\t]*:?[ \\t]*\\{\\{\\s*${key}\\s*\\}\\}[ \\t.,;]*$`,
          'i'
        );
        if (standaloneLineRe.test(nextLine)) {
          dropLine = true;
          break;
        }

        // Parenthèse contenant uniquement la mention académique vide : ex. « (parcours : {{parcours}}) »
        nextLine = nextLine.replace(
          new RegExp(
            `[ \\t]*\\(\\s*(?:${labelPat}\\s*:?\\s*)?\\{\\{\\s*${key}\\s*\\}\\}\\s*\\)`,
            'gi'
          ),
          ''
        );
        // Segment encadré ou introduit par un tiret : ex. « — mention {{mention}} »
        nextLine = nextLine.replace(
          new RegExp(
            `[ \\t]*[—–-][ \\t]*${labelPat}[ \\t]*:?[ \\t]*\\{\\{\\s*${key}\\s*\\}\\}(?=[ \\t]*(?:[—–.,;)]|$))`,
            'gi'
          ),
          ''
        );
        // Segment introduit par virgule / point-virgule / slash : ex. « , parcours : {{parcours}} »
        nextLine = nextLine.replace(
          new RegExp(
            `[ \\t]*[,;/][ \\t]*${labelPat}[ \\t]*:?[ \\t]*\\{\\{\\s*${key}\\s*\\}\\}`,
            'gi'
          ),
          ''
        );
        // Étiquette directe suivie de la variable vide : ex. « parcours : {{parcours}} »
        nextLine = nextLine.replace(
          new RegExp(
            `\\b${labelPat}[ \\t]*:?[ \\t]*\\{\\{\\s*${key}\\s*\\}\\}`,
            'gi'
          ),
          ''
        );
        touched = true;
      }

      if (dropLine) continue;
      if (touched) {
        nextLine = nextLine
          .replace(/[ \t]{2,}/g, ' ')
          .replace(/[ \t]+([,.;:)])/g, '$1')
          .replace(/\(\s*\)/g, '')
          .trimEnd();
      }
      keptLines.push(nextLine);
    }

    processed = keptLines.join('\n');
  }

  return processed.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, key) => {
    // Une variable connue mais vide est remplacée par une chaîne vide
    // (ex. {{accord_e}} = '' au masculin) ; une variable inconnue est conservée.
    return key in variables ? variables[key] : match;
  });
}

/** Taille en pixels du QR code selon le préréglage choisi. */
export function getQrPixelSize(template: DocumentTemplate, scale = 1): number {
  const base = QR_PIXEL_SIZES[template.qr.preset] ?? template.qr.size ?? 96;
  return Math.round(base * scale);
}

/** Contenu encodé dans le QR code du certificat (URL, résumé ou les deux). */
export function buildCertificateQrPayload(
  record: EnrichedInscription,
  template: DocumentTemplate
): string {
  const refValue = record.reference || record.numInscription || String(record.idInscription);
  const fill = (value: string) =>
    value
      .replace(/\{\{\s*reference\s*\}\}/g, refValue)
      .replace(/\{\{\s*matricule\s*\}\}/g, record.numInscription)
      .replace(/\{\{\s*annee\s*\}\}/g, record.annee);

  const url = fill(template.qr.urlTemplate || '');
  const classeParts = [
    isEmptyDocumentValue(record.niveau) ? '' : record.niveau,
    isEmptyDocumentValue(record.mention) ? '' : record.mention,
  ].filter(Boolean);
  const summaryLines = [
    template.qr.header,
    `Référence     : ${refValue}`,
    `Matricule     : ${record.numInscription || '—'}`,
    `Étudiant      : ${record.nom} ${record.prenom}`.trim(),
  ];
  if (classeParts.length > 0) {
    summaryLines.push(`Classe        : ${classeParts.join(' · ')}`);
  }
  if (!isEmptyDocumentValue(record.annee)) {
    summaryLines.push(`Année         : ${record.annee}`);
  }
  summaryLines.push('=========================');
  const summary = summaryLines.join('\n');

  if (template.qr.mode === 'url') return url || summary;
  if (template.qr.mode === 'both') return `${url}\n${summary}`;
  return summary;
}

export function buildDefaultHeaderLines(
  header?: Partial<DocumentTemplate['header']>
): HeaderLineItem[] {
  return [
    {
      id: 'h1',
      label: 'République / Entité principale',
      text: header?.line1 ?? "Repoblikan'i Madagasikara",
      fontFamily: 'Arial',
      fontSize: 11,
      bold: true,
      italic: false,
      underline: false,
      align: 'center',
      uppercase: true,
      color: '#334155',
    },
    {
      id: 'h2',
      label: 'Devise',
      text: header?.line2 ?? 'Fitiavana - Tanindrazana - Fandrosoana',
      fontFamily: 'Arial',
      fontSize: 10,
      bold: false,
      italic: true,
      underline: false,
      align: 'center',
      uppercase: false,
      color: '#64748b',
    },
    {
      id: 'h3',
      label: 'Ministère / Tutelle',
      text:
        header?.line3 ??
        "Ministère de l'Enseignement Supérieur et de la Recherche Scientifique",
      fontFamily: 'Arial',
      fontSize: 11,
      bold: true,
      italic: false,
      underline: false,
      align: 'center',
      uppercase: true,
      color: '#1e293b',
    },
    {
      id: 'h4',
      label: "Nom principal de l'établissement",
      text: header?.line4 ?? 'Université de Toliara',
      fontFamily: 'Arial',
      fontSize: 18,
      bold: true,
      italic: false,
      underline: false,
      align: 'center',
      uppercase: true,
      color: '',
    },
    {
      id: 'h5',
      label: 'Direction / Service',
      text:
        header?.line5 ??
        "Direction des Systèmes d'Information et du Numérique · Scolarité Centrale",
      fontFamily: 'Arial',
      fontSize: 11,
      bold: false,
      italic: false,
      underline: false,
      align: 'center',
      uppercase: false,
      color: '#334155',
    },
  ];
}

export function getResolvedHeaderLines(
  header: DocumentTemplate['header']
): HeaderLineItem[] {
  if (Array.isArray(header.lines) && header.lines.length > 0) {
    return header.lines;
  }
  return buildDefaultHeaderLines(header);
}

export function syncHeaderLegacyFields(
  header: DocumentTemplate['header'],
  lines: HeaderLineItem[]
): DocumentTemplate['header'] {
  const mainLine = lines.find((l) => l.id === 'h4') ?? lines[3] ?? lines[0];
  return {
    ...header,
    lines,
    line1: lines[0]?.text ?? '',
    line2: lines[1]?.text ?? '',
    line3: lines[2]?.text ?? '',
    line4: mainLine?.text ?? '',
    line5: lines[4]?.text ?? '',
  };
}

function baseDocumentTemplate(kind: DocumentKind): DocumentTemplate {
  return {
    version: 1,
    kind,
    updatedAt: '',
    header: {
      showLogo: true,
      logoUrl: '/assets/logo-uu.jpg',
      showSecondaryLogo: true,
      secondaryLogoUrl: '/assets/phoenix-logo.png',
      line1: "Repoblikan'i Madagasikara",
      line2: 'Fitiavana - Tanindrazana - Fandrosoana',
      line3:
        "Ministère de l'Enseignement Supérieur et de la Recherche Scientifique",
      line4: 'Université de Toliara',
      line5: "Direction des Systèmes d'Information et du Numérique · Scolarité Centrale",
      lines: buildDefaultHeaderLines(),
    },
    texts: {
      title: 'Certificat de Scolarité',
      intro:
        "Le Responsable de la Scolarité Centrale de l'Université de Toliara certifie par la présente que :",
      closing:
        "En foi de quoi, le présent certificat est délivré à l'intéressé(e) pour servir et valoir ce que de droit.",
      legalMention:
        "Document officiel de l'Université de Toliara — toute falsification est passible de poursuites.",
    },
    signature: {
      title: 'Le Responsable de la Scolarité Centrale',
      name: '',
      place: 'Toliara',
      showDate: true,
      imageUrl: '',
      showImage: false,
    },
    footer: {
      showFooter: false,
      address: 'BP 185 — Toliara 601, Madagascar',
      contacts: 'scolarite@univ-toliara.mg · +261 34 00 000 00',
      note: 'Document généré par le Portail Scolarité Uu',
    },
    body: {
      template: '',
      mode: 'phrase',
      style: {
        fontFamily: 'sans',
        fontSize: 0,
        bold: false,
        italic: false,
        underline: false,
        align: 'justify',
        uppercase: false,
        lineHeight: 1.5,
      },
    },
    fields: STANDARD_FIELD_DEFINITIONS.map((field) => ({ ...field })),
    blocks: {
      header: true,
      reference: true,
      title: true,
      identity: true,
      filiation: true,
      academicTable: true,
      qr: true,
      signature: true,
      watermark: false,
      legalMention: true,
    },
    rows: DOC_TEMPLATE_ROWS.map((row) => ({ ...row, enabled: true })),
    qr: {
      enabled: true,
      preset: 'medium',
      mode: 'structured',
      urlTemplate: 'https://scolarite.univ-toliara.mg/verifier?ref={{reference}}',
      position: 'bottom-left',
      label: "Scanner pour vérifier l'authenticité",
      showLabel: true,
      size: 96,
      includeName: true,
      includeInstitution: true,
      includeMention: true,
      includeLevel: true,
      includeYear: true,
      includeReference: true,
      header: '===== SCOLARITE LOG =====',
    },
    appearance: {
      accentColor: '#0f172a',
      textColor: '#0f172a',
      borderStyle: 'none',
      watermarkText: 'UNIVERSITÉ DE TOLIARA',
      watermarkOpacity: 0.08,
      fontFamily: 'display',
      fontSize: 14,
    },
    layout: {
      sectionOrder: [...DEFAULT_SECTION_ORDER],
      headerLayout: 'classic',
      logoSizePx: 80,
      secondaryLogoSizePx: 40,
      showHeaderDivider: true,
      headerDividerColor: '',
      titleAlign: 'center',
      titleUnderline: true,
      titleUppercase: true,
      titleSizeEm: 1.65,
      referenceTemplate: 'Réf : {{reference}}/MEsupRes/U. U/DSIN/Sco.Cent',
      matriculeLabel: 'Matricule :',
      signatureAlign: 'right',
      datePhraseTemplate: 'Fait à {{lieu}}, le {{date}}',
      signatureImageHeightPx: 64,
      pagePaddingPx: 36,
      borderWidthPx: 1,
      borderRadiusPx: 2,
      backgroundColor: '#ffffff',
      freeZones: [],
      elementStyles: {},
    },
    print: {
      // Économie de papier : 2 certificats par feuille A4 (empilés, pointillés
      // de découpe) par défaut. loadDocumentTemplates migre les réglages
      // d'impression jamais modifiés (ancienne valeur par défaut : 1/page).
      perSheet: 2,
      orientation: 'portrait',
      twoUpLayout: 'stacked',
      duplicateSame: false,
      cutLine: true,
      marginMm: 12,
    },
    card: {
      printMode: 'fold',
      // Impression multiple par défaut : 5 cartes par feuille A4. C'est le
      // maximum physique d'une A4 portrait en recto/verso côte à côte
      // (5 rangées de 54 mm), les cartes étant réduites à ~97 %.
      sheetLayout: 'sheet',
      perSheet: 5,
      cutLine: true,
      marginMm: 12,
      // Les cartes sont légèrement réduites si nécessaire pour tenir sur la
      // feuille (indispensable pour 5 cartes et plus par page).
      sizeToSheet: true,
      showPhoto: true,
      photoHint: 'Photo non fournie',
      photoPosition: 'left',
      photoShape: 'rounded',
      qrPlacement: 'back',
      headerStyle: 'solid',
      headerColor: '#1d4ed8',
      showValidity: true,
      validityYears: 1,
      backTitle: 'Carte d’étudiant',
      backNote:
        "Cette carte est strictement personnelle. Elle doit être présentée à toute demande des autorités universitaires.",
      footerText: '',
      frontFields: [...DEFAULT_CARD_FRONT_FIELDS],
      backFields: [...DEFAULT_CARD_BACK_FIELDS],
      frontLayout: '2col',
      backLayout: '1col',
      showEmptyFields: true,
      rounded: true,
    },
  };
}

export const DEFAULT_DOCUMENT_TEMPLATES: DocumentTemplates = {
  certificat: {
    ...baseDocumentTemplate('certificat'),
    footer: {
      ...baseDocumentTemplate('certificat').footer,
      showFooter: true,
    },
    body: {
      template: DEFAULT_CERTIFICATE_PHRASE,
      mode: 'phrase',
      style: {
        ...baseDocumentTemplate('certificat').body.style,
      },
    },
    qr: {
      ...baseDocumentTemplate('certificat').qr,
      enabled: true,
    },
  },
  carte: {
    ...baseDocumentTemplate('carte'),
    header: {
      ...baseDocumentTemplate('carte').header,
      showSecondaryLogo: false,
      secondaryLogoUrl: '',
    },
    card: {
      ...baseDocumentTemplate('carte').card,
      primaryLogoSizeMm: 7,
      showFacultyLogo: false,
      facultyLogoSizeMm: 7,
    },
    texts: {
      title: 'Carte d’Étudiant',
      intro: '',
      closing: '',
      legalMention:
        "Carte officielle de l'Université de Toliara — non transférable.",
    },
    signature: {
      title: 'Le Responsable de la Scolarité Centrale',
      name: '',
      place: 'Toliara',
      showDate: false,
      imageUrl: '',
      showImage: false,
    },
    blocks: {
      ...baseDocumentTemplate('carte').blocks,
      reference: false,
      filiation: false,
      academicTable: false,
      legalMention: true,
    },
    qr: {
      ...baseDocumentTemplate('carte').qr,
      size: 64,
      header: '===== CARTE ETUDIANT =====',
    },
    appearance: {
      ...baseDocumentTemplate('carte').appearance,
      accentColor: '#1d4ed8',
      fontFamily: 'sans',
      fontSize: 12,
    },
  },
};

/**
 * Résout l'image du logo de la faculté à afficher sur une carte étudiant :
 * 1. Utilise en priorité le logo spécifique défini sur la faculté dans Tables de saisie ;
 * 2. À défaut, utilise le logo de faculté de secours configuré dans le modèle de carte ;
 * 3. Enfin, retombe sur le logo par défaut de la fiche si présent.
 */
export function resolveCardFacultyLogo(
  record: Pick<EnrichedInscription, 'faculteLogo'>,
  header: Pick<DocumentTemplate['header'], 'logoUrl' | 'secondaryLogoUrl'>
): string {
  const rawFacLogo = (record.faculteLogo || '').trim();
  const primaryLogo = (header.logoUrl || '').trim();
  const fallbackLogo = (header.secondaryLogoUrl || '').trim();
  if (
    rawFacLogo &&
    rawFacLogo !== '/assets/logo-uu.jpg' &&
    rawFacLogo !== primaryLogo
  ) {
    return rawFacLogo;
  }
  return fallbackLogo || rawFacLogo;
}

/**
 * Fusionne un modèle enregistré avec les valeurs par défaut (tolère les
 * évolutions de schéma sans perdre les personnalisations).
 */
export function mergeDocumentTemplate(
  kind: DocumentKind,
  stored: Partial<DocumentTemplate> | null | undefined
): DocumentTemplate {
  const base = structuredClone(DEFAULT_DOCUMENT_TEMPLATES[kind]);
  if (!stored) return base;
  const mergeObject = (
    target: Record<string, unknown>,
    patch: unknown
  ): Record<string, unknown> => {
    if (!patch || typeof patch !== 'object') return target;
    const next: Record<string, unknown> = { ...target };
    for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
      const current = target[key];
      if (value === null || value === undefined) continue;
      if (
        current &&
        typeof current === 'object' &&
        !Array.isArray(current) &&
        typeof value === 'object' &&
        !Array.isArray(value)
      ) {
        next[key] = mergeObject(current as Record<string, unknown>, value);
      } else {
        next[key] = value;
      }
    }
    return next;
  };
  const merged = mergeObject(
    base as unknown as Record<string, unknown>,
    stored
  ) as unknown as DocumentTemplate;

  // Les champs standard sont fusionnés par identifiant : un nouveau champ
  // standard apparaît même si le modèle enregistré ne le connaissait pas.
  if (Array.isArray(stored.fields)) {
    const storedById = new Map(stored.fields.map((field) => [field.id, field]));
    const baseIds = new Set(base.fields.map((field) => field.id));
    const standard = base.fields.map((field) => ({
      ...field,
      ...(storedById.get(field.id) ?? {}),
    }));
    const customs = stored.fields.filter(
      (field) => field.custom && !baseIds.has(field.id)
    );
    merged.fields = [...standard, ...customs];
  }
  if (Array.isArray(stored.layout?.sectionOrder)) {
    const valid = new Set<CertificateSectionKey>(DEFAULT_SECTION_ORDER);
    const ordered = stored.layout.sectionOrder.filter((k): k is CertificateSectionKey =>
      valid.has(k)
    );
    for (const defKey of DEFAULT_SECTION_ORDER) {
      if (!ordered.includes(defKey)) ordered.push(defKey);
    }
    merged.layout.sectionOrder = ordered;
  }
  if (Array.isArray(stored.header?.lines) && stored.header.lines.length > 0) {
    const normalizedLines: HeaderLineItem[] = stored.header.lines.map(
      (line, idx) => ({
        id: line.id || `hl_${idx + 1}`,
        label: line.label || `Ligne ${idx + 1}`,
        text: typeof line.text === 'string' ? line.text : '',
        fontFamily: line.fontFamily || 'Arial',
        fontSize:
          typeof line.fontSize === 'number' && line.fontSize > 0
            ? line.fontSize
            : 11,
        bold: Boolean(line.bold),
        italic: Boolean(line.italic),
        underline: Boolean(line.underline),
        align:
          line.align === 'left' || line.align === 'right' ? line.align : 'center',
        uppercase: Boolean(line.uppercase),
        color: typeof line.color === 'string' ? line.color : '',
      })
    );
    merged.header = syncHeaderLegacyFields(merged.header, normalizedLines);
  } else {
    merged.header.lines = buildDefaultHeaderLines(merged.header);
  }

  // Nettoie les anciennes références aux champs supprimés (numero_certificat,
  // date_delivrance, token) dans les modèles déjà enregistrés dans le navigateur.
  if (kind === 'certificat') {
    if (merged.body?.template) {
      merged.body.template = merged.body.template
        .split('\n')
        .filter(
          (line) =>
            !/\{\{\s*(?:numero_certificat|date_delivrance|token)\s*\}\}/i.test(line)
        )
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/\n+$/, '');
    }
    if (
      merged.qr?.urlTemplate &&
      /\{\{\s*(?:token|numero_certificat)\s*\}\}/i.test(merged.qr.urlTemplate)
    ) {
      merged.qr.urlTemplate =
        'https://scolarite.univ-toliara.mg/verifier?ref={{reference}}';
    }
  }
  return merged;
}

/**
 * Migration de l'ancien défaut d'impression des cartes : 4 cartes par feuille
 * (grille 2 × 2) -> 5 cartes (maximum physique d'une A4 en recto/verso côte à
 * côte). Sans cette migration, un poste déjà utilisé restait bloqué à 4 cartes
 * par feuille : l'aperçu comme l'impression n'en affichaient que 4, malgré la
 * mise à jour.
 *
 * Seuls les modèles restés strictement sur l'ancien défaut sont migrés. Toute
 * personnalisation (autre nombre, taille réelle, marge, mode paire…) est
 * respectée : la fonction renvoie alors l'objet d'origine, à l'identique.
 */
export function migrateCardPrintDefaults(
  card: DocumentTemplate['card']
): DocumentTemplate['card'] {
  const untouchedDefaultV1 =
    card.perSheet === 4 &&
    (card.printMode ?? 'fold') === 'fold' &&
    (card.sheetLayout ?? 'sheet') === 'sheet' &&
    card.marginMm === 12 &&
    card.cutLine === true &&
    card.sizeToSheet !== false;
  if (!untouchedDefaultV1) return card;
  return { ...card, perSheet: 5 };
}

const LEGACY_SPARSE_FRONT_FIELDS = [
  'numInscription',
  'niveau',
  'mention',
  'dateNaissance',
];

const LEGACY_SPARSE_BACK_FIELDS = [
  'numeroCin',
  'dateNaissance',
  'lieuNaissance',
  'telephone',
  'email',
  'adresse',
];

export function migrateCardFullFieldsDefaults(
  card: DocumentTemplate['card']
): DocumentTemplate['card'] {
  const sameArray = (a: string[] | undefined, b: string[]) =>
    Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
  const hasCustomPositions =
    (card.frontFieldPositions &&
      Object.keys(card.frontFieldPositions).length > 0) ||
    (card.backFieldPositions &&
      Object.keys(card.backFieldPositions).length > 0);
  if (hasCustomPositions) return card;

  const isLegacyFront = sameArray(card.frontFields, LEGACY_SPARSE_FRONT_FIELDS);
  const isLegacyBack =
    sameArray(card.backFields, LEGACY_SPARSE_BACK_FIELDS) &&
    card.backLayout === '2col';

  if (!isLegacyFront && !isLegacyBack) return card;
  return {
    ...card,
    ...(isLegacyFront ? { frontFields: [...DEFAULT_CARD_FRONT_FIELDS] } : {}),
    ...(isLegacyBack
      ? {
          backFields: [...DEFAULT_CARD_BACK_FIELDS],
          backLayout: '1col' as const,
        }
      : {}),
  };
}

export function loadDocumentTemplates(): DocumentTemplates {
  try {
    if (typeof localStorage === 'undefined') return structuredClone(DEFAULT_DOCUMENT_TEMPLATES);
    const raw = localStorage.getItem(DOC_TEMPLATES_KEY);
    if (!raw) return structuredClone(DEFAULT_DOCUMENT_TEMPLATES);
    const parsed = JSON.parse(raw) as Partial<DocumentTemplates>;
    const carte = mergeDocumentTemplate('carte', parsed.carte);
    const certificat = mergeDocumentTemplate('certificat', parsed.certificat);
    let migrated = false;
    // Migration unique : on passe les réglages d'impression jamais modifiés
    // (ancienne valeur par défaut : 1 certificat/page) au nouveau défaut
    // économique (2 par page, empilés). Tout réglage personnalisé est respecté.
    const p = certificat.print;
    const untouchedDefaultV1 =
      p.perSheet === 1 &&
      p.orientation === 'portrait' &&
      p.twoUpLayout === 'side-by-side' &&
      p.duplicateSame === true &&
      p.cutLine === true &&
      p.marginMm === 12;
    if (untouchedDefaultV1) {
      certificat.print = {
        ...p,
        perSheet: 2,
        twoUpLayout: 'stacked',
        duplicateSame: false,
      };
      migrated = true;
    }
    // Migration unique : QR code de la carte sur le verso (Page 2) uniquement
    const cardQrMigrationKey = 'portail_scolarite_uu_card_qr_back_v1';
    if (localStorage.getItem(cardQrMigrationKey) !== '1') {
      if (carte.card.qrPlacement === 'both') {
        carte.card = { ...carte.card, qrPlacement: 'back' };
        migrated = true;
      }
      localStorage.setItem(cardQrMigrationKey, '1');
    }
    // Migration de l'ancien défaut d'impression des cartes (4 -> 5) et du
    // modèle complet Recto/Verso si les champs par défaut n'ont pas été personnalisés.
    let migratedCard = migrateCardPrintDefaults(carte.card);
    migratedCard = migrateCardFullFieldsDefaults(migratedCard);
    if (migratedCard !== carte.card) {
      carte.card = migratedCard;
      migrated = true;
    }
    if (migrated) {
      saveDocumentTemplates({ certificat, carte });
    }
    return { certificat, carte };
  } catch {
    return structuredClone(DEFAULT_DOCUMENT_TEMPLATES);
  }
}

export const DEFAULT_PRIMARY_LOGO_URL = '/assets/logo-uu.jpg';
export const PRIMARY_LOGO_UPDATED_EVENT =
  'portail-scolarite:primary-logo-updated';

function emitPrimaryLogoUpdated(logoUrl: string): void {
  if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') {
    return;
  }
  try {
    window.dispatchEvent(
      new CustomEvent<string>(PRIMARY_LOGO_UPDATED_EVENT, { detail: logoUrl })
    );
  } catch {
    // ignore in non-DOM environments
  }
}

export function getPrimaryLogoUrl(templates?: DocumentTemplates): string {
  const current = templates ?? loadDocumentTemplates();
  const certLogo = (current.certificat?.header?.logoUrl ?? '').trim();
  const cardLogo = (current.carte?.header?.logoUrl ?? '').trim();
  return certLogo || cardLogo;
}

export function savePrimaryLogoUrl(logoUrl: string): DocumentTemplates {
  const clean = logoUrl.trim();
  const current = loadDocumentTemplates();
  const updatedAt = new Date().toISOString();
  const next: DocumentTemplates = {
    certificat: {
      ...current.certificat,
      updatedAt,
      header: {
        ...current.certificat.header,
        logoUrl: clean,
        showLogo: clean ? true : current.certificat.header.showLogo,
      },
    },
    carte: {
      ...current.carte,
      updatedAt,
      header: {
        ...current.carte.header,
        logoUrl: clean,
        showLogo: clean ? true : current.carte.header.showLogo,
      },
    },
  };
  saveDocumentTemplates(next);
  return next;
}

export function saveDocumentTemplates(templates: DocumentTemplates): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DOC_TEMPLATES_KEY, JSON.stringify(templates));
    }
  } catch {
    // ignore preference persistence errors
  }
  emitPrimaryLogoUpdated(getPrimaryLogoUrl(templates));
  if (isWampMySqlMode()) {
    scheduleWampSettingSave('document_templates', templates, 450);
  }
}

export function resetDocumentTemplate(kind: DocumentKind): DocumentTemplate {
  return structuredClone(DEFAULT_DOCUMENT_TEMPLATES[kind]);
}

export interface DocumentThemePreset {
  id: string;
  kind: DocumentKind;
  name: string;
  description: string;
  patch: Partial<DocumentTemplate>;
}

export const DOCUMENT_THEME_PRESETS: DocumentThemePreset[] = [
  {
    id: 'cert-classique',
    kind: 'certificat',
    name: 'Classique officiel',
    description: 'En-tête symétrique, phrase rédigée justifiée',
    patch: {
      texts: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.texts,
        title: 'Certificat de Scolarité',
      },
      appearance: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.appearance,
        accentColor: '#0f172a',
        textColor: '#0f172a',
        borderStyle: 'none',
      },
      body: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.body,
        mode: 'phrase',
        style: {
          ...DEFAULT_DOCUMENT_TEMPLATES.certificat.body.style,
          fontFamily: 'sans',
          align: 'justify',
        },
      },
      layout: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.layout,
        headerLayout: 'classic',
        titleAlign: 'center',
        titleUnderline: true,
        backgroundColor: '#ffffff',
        borderWidthPx: 1,
      },
    },
  },
  {
    id: 'cert-solemn-serif',
    kind: 'certificat',
    name: 'Solennel serif',
    description: 'Police Serif académique, filigrane discret, accent bordeaux',
    patch: {
      appearance: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.appearance,
        accentColor: '#7f1d1d',
        textColor: '#1e293b',
        borderStyle: 'none',
      },
      blocks: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.blocks,
        watermark: true,
      },
      body: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.body,
        mode: 'phrase',
        style: {
          ...DEFAULT_DOCUMENT_TEMPLATES.certificat.body.style,
          fontFamily: 'serif',
          align: 'justify',
          lineHeight: 1.65,
        },
      },
      layout: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.layout,
        headerLayout: 'centered',
        titleAlign: 'center',
        titleUnderline: true,
        backgroundColor: '#fffdf9',
        borderWidthPx: 4,
      },
    },
  },
  {
    id: 'cert-moderne-bleu',
    kind: 'certificat',
    name: 'Moderne institutionnel',
    description: 'En-tête aligné à gauche, bleu universitaire, sans bordure extérieure',
    patch: {
      appearance: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.appearance,
        accentColor: '#1d4ed8',
        textColor: '#0f172a',
        borderStyle: 'none',
      },
      body: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.body,
        mode: 'phrase',
        style: {
          ...DEFAULT_DOCUMENT_TEMPLATES.certificat.body.style,
          fontFamily: 'display',
          align: 'left',
          lineHeight: 1.6,
        },
      },
      layout: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.layout,
        headerLayout: 'left',
        titleAlign: 'left',
        titleUnderline: false,
        backgroundColor: '#ffffff',
      },
    },
  },
  {
    id: 'cert-tableau-compact',
    kind: 'certificat',
    name: 'Fiche structurée (Tableau)',
    description: 'Données présentées en tableau clair · idéal pour impression A5',
    patch: {
      body: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.body,
        mode: 'table',
      },
      print: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.print,
        perSheet: 2,
        twoUpLayout: 'side-by-side',
      },
    },
  },
  {
    id: 'carte-bleue',
    kind: 'carte',
    name: 'Bleu universitaire',
    description: 'Bandeau bleu vif, photo à gauche, QR recto & verso',
    patch: {
      appearance: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.appearance,
        accentColor: '#1d4ed8',
        textColor: '#0f172a',
      },
      card: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.card,
        headerColor: '#1d4ed8',
        headerStyle: 'solid',
        photoPosition: 'left',
        photoShape: 'rounded',
        qrPlacement: 'back',
        rounded: true,
      },
    },
  },
  {
    id: 'carte-ardoise-degrade',
    kind: 'carte',
    name: 'Ardoise & Or',
    description: 'Bandeau dégradé sombre, photo circulaire à droite',
    patch: {
      appearance: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.appearance,
        accentColor: '#0f172a',
        textColor: '#0f172a',
      },
      card: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.card,
        headerColor: '#0f172a',
        headerStyle: 'gradient',
        photoPosition: 'right',
        photoShape: 'circle',
        qrPlacement: 'back',
        rounded: true,
      },
    },
  },
  {
    id: 'carte-emeraude',
    kind: 'carte',
    name: 'Émeraude épuré',
    description: 'Bandeau minimaliste vert foncé, coins nets',
    patch: {
      appearance: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.appearance,
        accentColor: '#047857',
        textColor: '#0f172a',
      },
      card: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.card,
        headerColor: '#047857',
        headerStyle: 'minimal',
        photoPosition: 'left',
        photoShape: 'rect',
        qrPlacement: 'back',
        rounded: false,
      },
    },
  },
];

/** Texte encodé dans le QR Code du document, selon les champs activés. */
export function buildDocumentQrPayload(
  record: EnrichedInscription,
  template: DocumentTemplate
): string {
  const refCode =
    record.reference || record.numInscription || String(record.idInscription);
  const lines = [template.qr.header];
  if (template.qr.includeName) lines.push(`NOM        : ${record.nom} ${record.prenom}`);
  if (template.qr.includeInstitution && !isEmptyDocumentValue(record.faculte)) {
    lines.push(`Institution : ${record.faculte}`);
  }
  if (template.qr.includeMention && !isEmptyDocumentValue(record.mention)) {
    lines.push(`Mention     : ${record.mention}`);
  }
  if (template.qr.includeLevel && !isEmptyDocumentValue(record.niveau)) {
    lines.push(`Niveau      : ${record.niveau}`);
  }
  if (template.qr.includeYear && !isEmptyDocumentValue(record.annee)) {
    lines.push(`Année       : ${record.annee}`);
  }
  if (template.qr.includeReference && !isEmptyDocumentValue(refCode)) {
    lines.push(`Référence   : ${refCode}`);
  }
  lines.push('=========================');
  return lines.join('\n');
}

/** Valeur affichée pour une ligne du tableau académique ou d'une carte (chaîne vide si absente ou « — Aucun — »). */
export function getDocumentRowValue(
  record: EnrichedInscription,
  rowId: string
): string {
  const clean = (val: string | null | undefined) =>
    isEmptyDocumentValue(val) ? '' : String(val ?? '').trim();
  switch (rowId) {
    case 'institution':
    case 'faculte':
      return clean(record.faculte);
    case 'domaine':
      return clean(record.domaine);
    case 'mention':
      return clean(record.mention);
    case 'parcours':
      return clean(record.parcours);
    case 'grade':
      return clean(record.grade);
    case 'niveau':
      return clean(record.niveau);
    case 'annee':
      return clean(record.annee);
    case 'numInscription':
      return clean(record.numInscription);
    case 'numInscriptionPedagogique':
      return clean(record.numInscriptionPedagogique);
    case 'reference':
      return clean(record.reference);
    case 'dateNaissance':
      return clean(formatDateFR(record.dateNaissance));
    case 'lieuNaissance':
      return clean(record.lieuNaissance);
    case 'telephone':
      return clean(record.telephone);
    case 'adresse':
      return clean(record.adresse);
    case 'email':
      return clean(record.email);
    case 'numeroCin':
      return formatCinDisplay(clean(record.numeroCin));
    case 'nationalite':
      return normalizeNationalite(record.nationalite);
    default:
      return clean(record.customValues?.[rowId]);
  }
}

/**
 * Filtre les lignes d'un document (tableau académique d'un certificat ou verso
 * d'une carte d'étudiant) pour omettre celles qui sont désactivées ou dont la
 * valeur est vide / « — Aucun — ».
 */
export function getVisibleDocumentRows(
  record: EnrichedInscription,
  rows: readonly DocumentTemplateRow[]
): Array<DocumentTemplateRow & { value: string }> {
  const result: Array<DocumentTemplateRow & { value: string }> = [];
  for (const row of rows) {
    if (!row.enabled) continue;
    const value = getDocumentRowValue(record, row.id);
    if (isEmptyDocumentValue(value)) continue;
    result.push({ ...row, value });
  }
  return result;
}

/**
 * Filtre les champs affichés au recto d'une carte d'étudiant afin de ne pas
 * mentionner les champs vides (ex. Parcours « — Aucun — », Faculté, Domaine,
 * Mention, Niveau).
 */
export function getVisibleCardFrontFields(
  record: EnrichedInscription,
  fieldIds: readonly string[]
): Array<{ id: string; value: string }> {
  const result: Array<{ id: string; value: string }> = [];
  for (const id of fieldIds) {
    const value = getDocumentRowValue(record, id);
    if (isEmptyDocumentValue(value)) continue;
    result.push({ id, value });
  }
  return result;
}

export function getVisibleCardBackFields(
  record: EnrichedInscription,
  fieldIds: readonly string[]
): Array<{ id: string; value: string }> {
  const result: Array<{ id: string; value: string }> = [];
  for (const id of fieldIds) {
    const value = getDocumentRowValue(record, id);
    if (isEmptyDocumentValue(value)) continue;
    result.push({ id, value });
  }
  return result;
}

export interface CardFieldCoordinate {
  row: number;
  col: number;
}

export interface CardGridCell {
  id: string;
  row: number;
  col: number;
  value: string;
  empty: boolean;
}

export interface CardGridRow {
  rowNumber: number;
  columnCount: number;
  cellsByCol: Array<{ col: number; items: CardGridCell[] }>;
}

/**
 * Analyse une coordonnée manuelle de position (`"1.1"`, `"2.1"`, `"3.3"`, `"2"`).
 * Repli sur l'index séquentiel si absent ou invalide.
 */
export function parseCardFieldCoordinate(
  raw: string | undefined,
  fallbackIndex: number,
  layout: '2col' | '1col' = '2col'
): CardFieldCoordinate {
  const fallback: CardFieldCoordinate =
    layout === '1col'
      ? { row: fallbackIndex + 1, col: 1 }
      : {
          row: Math.floor(fallbackIndex / 2) + 1,
          col: (fallbackIndex % 2) + 1,
        };
  if (!raw) return fallback;
  const cleaned = raw.trim().replace(',', '.');
  const match = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return fallback;
  const row = Math.max(1, Math.min(12, Number(match[1]) || 1));
  const col = match[2] ? Math.max(1, Math.min(6, Number(match[2]) || 1)) : 1;
  return { row, col };
}

export function formatCardFieldCoordinate(
  coord: CardFieldCoordinate,
  layout: '2col' | '1col' = '2col'
): string {
  if (layout === '1col' && coord.col === 1) {
    return String(coord.row);
  }
  return `${coord.row}.${coord.col}`;
}

export function nextCardFieldCoordinate(
  fieldIds: readonly string[],
  positions: Record<string, string> | undefined,
  layout: '2col' | '1col' = '2col'
): string {
  if (fieldIds.length === 0) {
    return layout === '1col' ? '1' : '1.1';
  }
  let maxRow = 1;
  let maxColOnMaxRow = 0;
  fieldIds.forEach((id, idx) => {
    const coord = parseCardFieldCoordinate(positions?.[id], idx, layout);
    if (coord.row > maxRow) {
      maxRow = coord.row;
      maxColOnMaxRow = coord.col;
    } else if (coord.row === maxRow && coord.col > maxColOnMaxRow) {
      maxColOnMaxRow = coord.col;
    }
  });
  if (layout === '1col') {
    return String(maxRow + 1);
  }
  if (maxColOnMaxRow < 2) {
    return `${maxRow}.${maxColOnMaxRow + 1}`;
  }
  return `${maxRow + 1}.1`;
}

export function sortCardFieldIdsByPosition(
  fieldIds: readonly string[],
  positions: Record<string, string> | undefined,
  layout: '2col' | '1col' = '2col'
): string[] {
  return fieldIds
    .map((id, idx) => ({
      id,
      idx,
      coord: parseCardFieldCoordinate(positions?.[id], idx, layout),
    }))
    .sort((a, b) => {
      if (a.coord.row !== b.coord.row) return a.coord.row - b.coord.row;
      if (a.coord.col !== b.coord.col) return a.coord.col - b.coord.col;
      return a.idx - b.idx;
    })
    .map((entry) => entry.id);
}

/**
 * Construit les lignes et colonnes exactes d'affichage d'une face de carte
 * en respectant strictement les coordonnées `ligne.colonne` saisies (ex. `3.3`),
 * sans jamais faire remonter les champs dans un espace libre au-dessus.
 */
export function buildCardFieldGridRows(
  record: EnrichedInscription,
  fieldIds: readonly string[],
  positions: Record<string, string> | undefined,
  layout: '2col' | '1col' = '2col'
): CardGridRow[] {
  if (fieldIds.length === 0) return [];
  const entries: CardGridCell[] = fieldIds.map((id, idx) => {
    const coord = parseCardFieldCoordinate(positions?.[id], idx, layout);
    const rawValue = getDocumentRowValue(record, id);
    const empty = isEmptyDocumentValue(rawValue);
    return {
      id,
      row: coord.row,
      col: coord.col,
      value: empty ? '' : rawValue,
      empty,
    };
  });

  const maxRow = Math.max(...entries.map((e) => e.row));
  const baseCols = layout === '1col' ? 1 : 2;
  const rows: CardGridRow[] = [];

  for (let r = 1; r <= maxRow; r++) {
    const rowItems = entries.filter((e) => e.row === r);
    const maxColOnRow =
      rowItems.length > 0 ? Math.max(...rowItems.map((e) => e.col)) : baseCols;
    const columnCount = Math.max(baseCols, maxColOnRow);
    const cellsByCol: Array<{ col: number; items: CardGridCell[] }> = [];
    for (let c = 1; c <= columnCount; c++) {
      cellsByCol.push({
        col: c,
        items: rowItems.filter((e) => e.col === c),
      });
    }
    rows.push({
      rowNumber: r,
      columnCount,
      cellsByCol,
    });
  }

  return rows;
}

export function getResolvedCardTitleLines(
  template: DocumentTemplate,
  side: 'front' | 'back'
): CardEditableLine[] {
  if (side === 'front') {
    if (Array.isArray(template.card.frontTitleLines)) {
      return template.card.frontTitleLines;
    }
    return [
      {
        id: 'ct_front_1',
        side: 'front',
        text: template.header.line4 || 'Université de Toliara',
        fontFamily: 'Arial',
        fontSize: 9,
        bold: true,
        italic: false,
        underline: false,
        uppercase: true,
        align: 'left',
        offsetX: 0,
        offsetY: 0,
      },
      {
        id: 'ct_front_2',
        side: 'front',
        text: template.texts.title || "Carte d'Étudiant",
        fontFamily: 'Arial',
        fontSize: 7,
        bold: false,
        italic: false,
        underline: false,
        uppercase: true,
        align: 'left',
        offsetX: 0,
        offsetY: 0,
      },
    ];
  }
  if (Array.isArray(template.card.backTitleLines)) {
    return template.card.backTitleLines;
  }
  return [
    {
      id: 'ct_back_1',
      side: 'back',
      text: template.card.backTitle || template.texts.title || 'Carte d’étudiant',
      fontFamily: 'Arial',
      fontSize: 8,
      bold: true,
      italic: false,
      underline: false,
      uppercase: true,
      align: 'left',
      offsetX: 0,
      offsetY: 0,
    },
  ];
}

export function updateTemplateCardTitleLines(
  current: DocumentTemplate,
  side: 'front' | 'back',
  nextLines: CardEditableLine[]
): DocumentTemplate {
  if (side === 'front') {
    const first = nextLines.find((l) => l.id === 'ct_front_1') ?? nextLines[0];
    const second = nextLines.find((l) => l.id === 'ct_front_2') ?? nextLines[1];
    return {
      ...current,
      header: {
        ...current.header,
        line4: first ? first.text : current.header.line4,
      },
      texts: {
        ...current.texts,
        title: second ? second.text : current.texts.title,
      },
      card: {
        ...current.card,
        frontTitleLines: nextLines,
      },
    };
  }
  const firstBack = nextLines.find((l) => l.id === 'ct_back_1') ?? nextLines[0];
  return {
    ...current,
    card: {
      ...current.card,
      backTitle: firstBack ? firstBack.text : current.card.backTitle,
      backTitleLines: nextLines,
    },
  };
}

/**
 * Résout le titre, le nom et l'image de signature à afficher sur la carte
 * étudiant en donnant priorité au Chef de la Scolarité défini dans
 * « Tables de saisie → Années » pour l'année de l'inscription, puis au
 * modèle de carte en repli.
 */
export function getResolvedCardSignature(
  record: Pick<
    EnrichedInscription,
    'chefScolariteNom' | 'chefScolariteSignature'
  >,
  template: DocumentTemplate
): {
  title: string;
  name: string;
  imageUrl: string;
  nameSource: 'annee' | 'template' | 'none';
  imageSource: 'annee' | 'template' | 'none';
} {
  const yearName = (record.chefScolariteNom ?? '').trim();
  const tplName = (template.signature.name ?? '').trim();
  const yearImage = (record.chefScolariteSignature ?? '').trim();
  const tplImage = (template.signature.imageUrl ?? '').trim();
  return {
    title:
      template.signature.title || 'Le Responsable de la Scolarité Centrale',
    name: yearName || tplName,
    imageUrl: yearImage || tplImage,
    nameSource: yearName ? 'annee' : tplName ? 'template' : 'none',
    imageSource: yearImage ? 'annee' : tplImage ? 'template' : 'none',
  };
}

/** Étudiant fictif utilisé pour l'aperçu des modèles dans l'administration. */
export function getSampleInscription(
  db: ScolariteDatabase,
  anneeFilter?: string
): EnrichedInscription {
  if (anneeFilter && anneeFilter !== 'ALL') {
    const filteredRows = enrichInscriptions(db, anneeFilter);
    if (filteredRows[0]) {
      return { ...filteredRows[0], photo: filteredRows[0].photo || '' };
    }
  }
  const rows = enrichInscriptions(db);
  const sample = rows[0];
  if (sample) return { ...sample, photo: sample.photo || '' };
  const fallbackAnnee =
    (anneeFilter
      ? db.annees.find((a) => a.annee === anneeFilter)
      : undefined) ?? db.annees[0];
  return {
    idInscription: 0,
    idEtudiant: 0,
    idAnnee: fallbackAnnee?.id ?? 0,
    idFaculte: 0,
    idDomaine: 0,
    idMention: 0,
    idNiveau: 0,
    idParcours: null,
    reference: '000000',
    numInscription: '000000',
    numInscriptionPedagogique: 'PED-2024-0001',
    nom: 'RAKOTO',
    prenom: 'Naivo',
    dateNaissance: '2003-04-12',
    lieuNaissance: 'TOLIARA',
    sexe: 'M',
    sexeNormalized: 'M',
    telephone: '034 12 345 67',
    adresse: 'Lot II A 14, Toliara',
    email: 'naivo.rakoto@univ-toliara.mg',
    numeroCin: '501011012345',
    dateCin: '2021-06-01',
    lieuDelivrance: 'TOLIARA',
    nationalite: 'MALAGASY',
    nomPere: 'RAKOTO Jean',
    nomMere: 'RASOA Marie',
    faculte: 'Faculté des Lettres et Sciences Humaines',
    faculteLogo: '/assets/logo-uu.jpg',
    domaine: 'Sciences de la Société',
    mention: 'SOCIOLOGIE',
    grade: 'Licence',
    niveau: 'L1',
    parcours: '— Aucun —',
    annee: fallbackAnnee?.annee ?? '2024-2025',
    chefScolariteNom: fallbackAnnee?.chefScolariteNom ?? '',
    chefScolariteSignature: fallbackAnnee?.chefScolariteSignature ?? '',
    photo: '',
    customValues: {},
  };
}

export function normalizeAllSexCodes(db: ScolariteDatabase): {
  nextDb: ScolariteDatabase;
  updatedCount: number;
} {
  const nextDb = structuredClone(db);
  let updatedCount = 0;
  for (const e of nextDb.etudiants) {
    const norm = normalizeSex(e.sexe);
    if ((norm === 'M' || norm === 'F') && e.sexe !== norm) {
      e.sexe = norm;
      updatedCount++;
    }
  }
  return { nextDb, updatedCount };
}

export function mergeDuplicateStudents(
  db: ScolariteDatabase,
  keepId: number,
  removeId: number
): ScolariteDatabase {
  if (keepId === removeId) return db;
  const nextDb = structuredClone(db);
  const keepIdx = nextDb.etudiants.findIndex((e) => e.id === keepId);
  const removeIdx = nextDb.etudiants.findIndex((e) => e.id === removeId);
  if (keepIdx === -1 || removeIdx === -1) return db;

  const keep = nextDb.etudiants[keepIdx];
  const rem = nextDb.etudiants[removeIdx];

  // Fill blank fields on keep from rem
  if (!keep.prenom.trim() && rem.prenom.trim()) keep.prenom = rem.prenom;
  if (!keep.dateNaissance && rem.dateNaissance) keep.dateNaissance = rem.dateNaissance;
  if (!keep.lieuNaissance.trim() && rem.lieuNaissance.trim()) keep.lieuNaissance = rem.lieuNaissance;
  if (!keep.telephone.trim() && rem.telephone.trim()) keep.telephone = rem.telephone;
  if (!keep.adresse?.trim() && rem.adresse?.trim()) keep.adresse = rem.adresse;
  if (!keep.email?.trim() && rem.email?.trim()) keep.email = rem.email;
  if (!keep.numeroCin.trim() && rem.numeroCin.trim()) keep.numeroCin = rem.numeroCin;
  if (!keep.dateCin && rem.dateCin) keep.dateCin = rem.dateCin;
  if (!keep.lieuDelivrance.trim() && rem.lieuDelivrance.trim()) keep.lieuDelivrance = rem.lieuDelivrance;
  if (!keep.nomPere.trim() && rem.nomPere.trim()) keep.nomPere = rem.nomPere;
  if (!keep.nomMere.trim() && rem.nomMere.trim()) keep.nomMere = rem.nomMere;
  if (!keep.photo?.trim() && rem.photo?.trim()) keep.photo = rem.photo;

  // Re-link inscriptions from removeId to keepId
  for (const ins of nextDb.inscriptions) {
    if (ins.idEtudiant === removeId) {
      ins.idEtudiant = keepId;
    }
  }

  nextDb.etudiants = nextDb.etudiants.filter((e) => e.id !== removeId);
  return nextDb;
}

/**
 * Met à jour ou supprime (chaîne vide) la photo d'identité d'un étudiant.
 */
export function updateStudentPhoto(
  db: ScolariteDatabase,
  etudiantId: number,
  photo: string
): ScolariteDatabase {
  const cleaned = photo.trim();
  const exists = db.etudiants.some((e) => e.id === etudiantId);
  if (!exists) return db;
  return {
    ...db,
    etudiants: db.etudiants.map((e) => {
      if (e.id !== etudiantId) return e;
      if (!cleaned) {
        const { photo: _removed, ...rest } = e;
        return rest;
      }
      return { ...e, photo: cleaned };
    }),
  };
}

export function getDependencyInfo(
  db: ScolariteDatabase,
  entity: TableEntityKey,
  id: number
): { blocked: boolean; count: number; message: string } {
  if (entity === 'facultes') {
    const count = db.domaines.filter((d) => d.idFaculte === id).length;
    return {
      blocked: count > 0,
      count,
      message:
        count > 0
          ? `Suppression impossible : ${count} domaine(s) sont rattaché(s) à cette faculté.`
          : '',
    };
  }
  if (entity === 'domaines') {
    const count = db.mentions.filter((m) => m.idDomaine === id).length;
    return {
      blocked: count > 0,
      count,
      message:
        count > 0
          ? `Suppression impossible : ${count} mention(s) sont rattachée(s) à ce domaine.`
          : '',
    };
  }
  if (entity === 'mentions') {
    const insCount = db.inscriptions.filter((i) => i.idMention === id).length;
    const parCount = db.parcours.filter((p) => p.idMention === id).length;
    const count = insCount + parCount;
    return {
      blocked: count > 0,
      count,
      message:
        count > 0
          ? `Suppression impossible : ${insCount} inscription(s) et ${parCount} parcours utilisent cette mention.`
          : '',
    };
  }
  if (entity === 'niveaux') {
    const insCount = db.inscriptions.filter((i) => i.idNiveau === id).length;
    const parCount = db.parcours.filter((p) => p.idNiveau === id).length;
    const count = insCount + parCount;
    return {
      blocked: count > 0,
      count,
      message:
        count > 0
          ? `Suppression impossible : ${insCount} inscription(s) et ${parCount} parcours utilisent ce niveau.`
          : '',
    };
  }
  if (entity === 'parcours') {
    const count = db.inscriptions.filter((i) => i.idParcours === id).length;
    return {
      blocked: count > 0,
      count,
      message:
        count > 0
          ? `Suppression impossible : ${count} inscription(s) utilisent ce parcours.`
          : '',
    };
  }
  if (entity === 'annees') {
    const count = db.inscriptions.filter((i) => i.idAnnee === id).length;
    return {
      blocked: count > 0,
      count,
      message:
        count > 0
          ? `Suppression impossible : ${count} inscription(s) appartiennent à cette année universitaire.`
          : '',
    };
  }
  if (entity === 'etudiants') {
    const count = db.inscriptions.filter((i) => i.idEtudiant === id).length;
    return {
      blocked: false,
      count,
      message:
        count > 0
          ? `Attention : supprimer cet étudiant supprimera également ses ${count} inscription(s).`
          : '',
    };
  }
  return { blocked: false, count: 0, message: '' };
}

export type ReassignableEntityKey =
  | 'facultes'
  | 'domaines'
  | 'mentions'
  | 'niveaux'
  | 'parcours'
  | 'annees';

export type ReferentialReassignmentTarget =
  | {
      mode: 'existing';
      /** Pour `parcours`, `null` permet de détacher les inscriptions (« Aucun parcours »). */
      targetId: number | null;
    }
  | {
      mode: 'create';
      label: string;
      /** Faculté parente pour `domaines` */
      idFaculte?: number;
      /** Domaine parent pour `mentions` */
      idDomaine?: number;
      /** Grade pour `niveaux` */
      grade?: string;
      /** Mention & niveau parents pour `parcours` */
      idMention?: number;
      idNiveau?: number;
    };

export interface ReferentialDeletionResult {
  nextDb: ScolariteDatabase;
  targetId: number | null;
  targetLabel: string;
  createdNewTarget: boolean;
  reassignedCount: number;
  reassignedSecondaryCount: number;
  deduplicatedInscriptionsCount: number;
}

function deduplicateInscriptionsByFiliere(db: ScolariteDatabase): number {
  const seen = new Map<string, ScolariteDatabase['inscriptions'][number]>();
  const kept: ScolariteDatabase['inscriptions'] = [];
  let removed = 0;

  for (const ins of db.inscriptions) {
    const key = `${ins.idEtudiant}|${ins.idAnnee}|${ins.idMention}|${ins.idNiveau}|${ins.idParcours ?? 'null'}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, ins);
      kept.push(ins);
    } else {
      // Préserve d'éventuelles informations renseignées sur le doublon fusionné
      if (!existing.numInscription && ins.numInscription) {
        existing.numInscription = ins.numInscription;
      }
      if (!existing.numInscriptionPedagogique && ins.numInscriptionPedagogique) {
        existing.numInscriptionPedagogique = ins.numInscriptionPedagogique;
      }
      if (!existing.reference && ins.reference) {
        existing.reference = ins.reference;
      }
      removed++;
    }
  }

  db.inscriptions = kept;
  return removed;
}

function mergeDuplicateParcoursAfterRemap(db: ScolariteDatabase): void {
  const byKey = new Map<string, number>();
  const idMap = new Map<number, number>();
  const kept: ScolariteDatabase['parcours'] = [];

  for (const p of db.parcours) {
    const key = `${p.idMention}|${p.idNiveau}|${normalizeIdentityText(p.parcours)}`;
    const existingId = byKey.get(key);
    if (existingId === undefined) {
      byKey.set(key, p.id);
      kept.push(p);
    } else {
      idMap.set(p.id, existingId);
    }
  }

  if (idMap.size > 0) {
    db.parcours = kept;
    for (const ins of db.inscriptions) {
      if (ins.idParcours !== null && idMap.has(ins.idParcours)) {
        ins.idParcours = idMap.get(ins.idParcours)!;
      }
    }
  }
}

/**
 * Supprime un élément référentiel (`facultes`, `domaines`, `mentions`, `niveaux`,
 * `parcours`, `annees`) déjà référencé en réaffectant tous les enregistrements
 * liés soit vers un autre élément existant, soit vers un nouvel élément créé
 * à la volée, tout en préservant l'intégrité des clés étrangères et l'unicité
 * MySQL (`uq_inscription_filiere`).
 */
export function deleteReferentialWithReassignment(
  db: ScolariteDatabase,
  entity: ReassignableEntityKey,
  sourceId: number,
  target: ReferentialReassignmentTarget
): ReferentialDeletionResult {
  const nextDb: ScolariteDatabase = structuredClone(db);

  const getSourceLabel = (): string => {
    switch (entity) {
      case 'facultes': {
        const rec = nextDb.facultes.find((x) => x.id === sourceId);
        if (!rec) throw new Error(`Faculté #${sourceId} introuvable.`);
        return rec.faculte;
      }
      case 'domaines': {
        const rec = nextDb.domaines.find((x) => x.id === sourceId);
        if (!rec) throw new Error(`Domaine #${sourceId} introuvable.`);
        return rec.domaine;
      }
      case 'mentions': {
        const rec = nextDb.mentions.find((x) => x.id === sourceId);
        if (!rec) throw new Error(`Mention #${sourceId} introuvable.`);
        return rec.mention;
      }
      case 'niveaux': {
        const rec = nextDb.niveaux.find((x) => x.id === sourceId);
        if (!rec) throw new Error(`Niveau #${sourceId} introuvable.`);
        return rec.niveau;
      }
      case 'parcours': {
        const rec = nextDb.parcours.find((x) => x.id === sourceId);
        if (!rec) throw new Error(`Parcours #${sourceId} introuvable.`);
        return rec.parcours;
      }
      case 'annees': {
        const rec = nextDb.annees.find((x) => x.id === sourceId);
        if (!rec) throw new Error(`Année #${sourceId} introuvable.`);
        return rec.annee;
      }
    }
  };

  const sourceLabel = getSourceLabel();
  let targetId: number | null = null;
  let targetLabel = '';
  let createdNewTarget = false;

  if (target.mode === 'existing') {
    if (target.targetId === null) {
      if (entity !== 'parcours') {
        throw new Error(
          'Vous devez choisir un élément existant ou en créer un nouveau pour rattacher les enregistrements.'
        );
      }
      targetId = null;
      targetLabel = 'Aucun parcours';
    } else {
      if (target.targetId === sourceId) {
        throw new Error(
          "Veuillez choisir un autre élément que celui en cours de suppression."
        );
      }
      if (entity === 'facultes') {
        const rec = nextDb.facultes.find((x) => x.id === target.targetId);
        if (!rec) throw new Error('Faculté de destination introuvable.');
        targetId = rec.id;
        targetLabel = rec.faculte;
      } else if (entity === 'domaines') {
        const rec = nextDb.domaines.find((x) => x.id === target.targetId);
        if (!rec) throw new Error('Domaine de destination introuvable.');
        targetId = rec.id;
        targetLabel = rec.domaine;
      } else if (entity === 'mentions') {
        const rec = nextDb.mentions.find((x) => x.id === target.targetId);
        if (!rec) throw new Error('Mention / filière de destination introuvable.');
        targetId = rec.id;
        targetLabel = rec.mention;
      } else if (entity === 'niveaux') {
        const rec = nextDb.niveaux.find((x) => x.id === target.targetId);
        if (!rec) throw new Error('Niveau de destination introuvable.');
        targetId = rec.id;
        targetLabel = rec.niveau;
      } else if (entity === 'parcours') {
        const rec = nextDb.parcours.find((x) => x.id === target.targetId);
        if (!rec) throw new Error('Parcours de destination introuvable.');
        targetId = rec.id;
        targetLabel = rec.parcours;
      } else {
        const rec = nextDb.annees.find((x) => x.id === target.targetId);
        if (!rec) throw new Error('Année de destination introuvable.');
        targetId = rec.id;
        targetLabel = rec.annee;
      }
    }
  } else {
    const cleanLabel = target.label.trim();
    if (!cleanLabel) {
      throw new Error(
        'Veuillez saisir le nom du nouvel élément de rattachement.'
      );
    }
    const cleanNorm = normalizeIdentityText(cleanLabel);
    if (cleanNorm === normalizeIdentityText(sourceLabel)) {
      throw new Error(
        "Le nouveau nom est identique à l'élément à supprimer. Saisissez un autre nom ou modifiez l'élément existant."
      );
    }

    if (entity === 'facultes') {
      const existing = nextDb.facultes.find(
        (x) => x.id !== sourceId && normalizeIdentityText(x.faculte) === cleanNorm
      );
      if (existing) {
        targetId = existing.id;
        targetLabel = existing.faculte;
      } else {
        const created = {
          id: getNextId(nextDb.facultes),
          faculte: cleanLabel,
          logo: '/assets/logo-uu.jpg',
        };
        nextDb.facultes.push(created);
        targetId = created.id;
        targetLabel = created.faculte;
        createdNewTarget = true;
      }
    } else if (entity === 'domaines') {
      const sourceDom = nextDb.domaines.find((x) => x.id === sourceId)!;
      const parentFacId = target.idFaculte ?? sourceDom.idFaculte;
      if (!nextDb.facultes.some((f) => f.id === parentFacId)) {
        throw new Error('Faculté parente introuvable pour le nouveau domaine.');
      }
      const existing = nextDb.domaines.find(
        (x) =>
          x.id !== sourceId &&
          x.idFaculte === parentFacId &&
          normalizeIdentityText(x.domaine) === cleanNorm
      );
      if (existing) {
        targetId = existing.id;
        targetLabel = existing.domaine;
      } else {
        const created = {
          id: getNextId(nextDb.domaines),
          domaine: cleanLabel,
          idFaculte: parentFacId,
        };
        nextDb.domaines.push(created);
        targetId = created.id;
        targetLabel = created.domaine;
        createdNewTarget = true;
      }
    } else if (entity === 'mentions') {
      const sourceMen = nextDb.mentions.find((x) => x.id === sourceId)!;
      const parentDomId = target.idDomaine ?? sourceMen.idDomaine;
      if (!nextDb.domaines.some((d) => d.id === parentDomId)) {
        throw new Error('Domaine parent introuvable pour la nouvelle filière.');
      }
      const existing = nextDb.mentions.find(
        (x) =>
          x.id !== sourceId &&
          x.idDomaine === parentDomId &&
          normalizeIdentityText(x.mention) === cleanNorm
      );
      if (existing) {
        targetId = existing.id;
        targetLabel = existing.mention;
      } else {
        const created = {
          id: getNextId(nextDb.mentions),
          mention: cleanLabel,
          idDomaine: parentDomId,
        };
        nextDb.mentions.push(created);
        targetId = created.id;
        targetLabel = created.mention;
        createdNewTarget = true;
      }
    } else if (entity === 'niveaux') {
      const sourceNiv = nextDb.niveaux.find((x) => x.id === sourceId)!;
      const existing = nextDb.niveaux.find(
        (x) => x.id !== sourceId && normalizeIdentityText(x.niveau) === cleanNorm
      );
      if (existing) {
        targetId = existing.id;
        targetLabel = existing.niveau;
      } else {
        const created = {
          id: getNextId(nextDb.niveaux),
          niveau: cleanLabel,
          grade: (target.grade ?? sourceNiv.grade).trim() || 'Licence',
        };
        nextDb.niveaux.push(created);
        targetId = created.id;
        targetLabel = created.niveau;
        createdNewTarget = true;
      }
    } else if (entity === 'parcours') {
      const sourcePar = nextDb.parcours.find((x) => x.id === sourceId)!;
      const parentMenId = target.idMention ?? sourcePar.idMention;
      const parentNivId = target.idNiveau ?? sourcePar.idNiveau;
      if (!nextDb.mentions.some((m) => m.id === parentMenId)) {
        throw new Error('Mention parente introuvable pour le nouveau parcours.');
      }
      if (!nextDb.niveaux.some((n) => n.id === parentNivId)) {
        throw new Error('Niveau parent introuvable pour le nouveau parcours.');
      }
      const existing = nextDb.parcours.find(
        (x) =>
          x.id !== sourceId &&
          x.idMention === parentMenId &&
          x.idNiveau === parentNivId &&
          normalizeIdentityText(x.parcours) === cleanNorm
      );
      if (existing) {
        targetId = existing.id;
        targetLabel = existing.parcours;
      } else {
        const created = {
          id: getNextId(nextDb.parcours),
          parcours: cleanLabel,
          idMention: parentMenId,
          idNiveau: parentNivId,
        };
        nextDb.parcours.push(created);
        targetId = created.id;
        targetLabel = created.parcours;
        createdNewTarget = true;
      }
    } else {
      const existing = nextDb.annees.find(
        (x) => x.id !== sourceId && normalizeIdentityText(x.annee) === cleanNorm
      );
      if (existing) {
        targetId = existing.id;
        targetLabel = existing.annee;
      } else {
        const created = {
          id: getNextId(nextDb.annees),
          annee: cleanLabel,
        };
        nextDb.annees.push(created);
        targetId = created.id;
        targetLabel = created.annee;
        createdNewTarget = true;
      }
    }
  }

  let reassignedCount = 0;
  let reassignedSecondaryCount = 0;
  let deduplicatedInscriptionsCount = 0;

  if (entity === 'facultes') {
    for (const d of nextDb.domaines) {
      if (d.idFaculte === sourceId) {
        d.idFaculte = targetId!;
        reassignedCount++;
      }
    }
    nextDb.facultes = nextDb.facultes.filter((f) => f.id !== sourceId);
  } else if (entity === 'domaines') {
    for (const m of nextDb.mentions) {
      if (m.idDomaine === sourceId) {
        m.idDomaine = targetId!;
        reassignedCount++;
      }
    }
    nextDb.domaines = nextDb.domaines.filter((d) => d.id !== sourceId);
  } else if (entity === 'mentions') {
    for (const p of nextDb.parcours) {
      if (p.idMention === sourceId) {
        p.idMention = targetId!;
        reassignedSecondaryCount++;
      }
    }
    mergeDuplicateParcoursAfterRemap(nextDb);
    for (const ins of nextDb.inscriptions) {
      if (ins.idMention === sourceId) {
        ins.idMention = targetId!;
        reassignedCount++;
      }
    }
    deduplicatedInscriptionsCount = deduplicateInscriptionsByFiliere(nextDb);
    nextDb.mentions = nextDb.mentions.filter((m) => m.id !== sourceId);
  } else if (entity === 'niveaux') {
    for (const p of nextDb.parcours) {
      if (p.idNiveau === sourceId) {
        p.idNiveau = targetId!;
        reassignedSecondaryCount++;
      }
    }
    mergeDuplicateParcoursAfterRemap(nextDb);
    for (const ins of nextDb.inscriptions) {
      if (ins.idNiveau === sourceId) {
        ins.idNiveau = targetId!;
        reassignedCount++;
      }
    }
    deduplicatedInscriptionsCount = deduplicateInscriptionsByFiliere(nextDb);
    nextDb.niveaux = nextDb.niveaux.filter((n) => n.id !== sourceId);
  } else if (entity === 'parcours') {
    const destParcours =
      targetId !== null
        ? (nextDb.parcours.find((p) => p.id === targetId) ?? null)
        : null;
    for (const ins of nextDb.inscriptions) {
      if (ins.idParcours === sourceId) {
        ins.idParcours = targetId;
        if (destParcours) {
          ins.idMention = destParcours.idMention;
          ins.idNiveau = destParcours.idNiveau;
        }
        reassignedCount++;
      }
    }
    deduplicatedInscriptionsCount = deduplicateInscriptionsByFiliere(nextDb);
    nextDb.parcours = nextDb.parcours.filter((p) => p.id !== sourceId);
  } else if (entity === 'annees') {
    for (const ins of nextDb.inscriptions) {
      if (ins.idAnnee === sourceId) {
        ins.idAnnee = targetId!;
        reassignedCount++;
      }
    }
    deduplicatedInscriptionsCount = deduplicateInscriptionsByFiliere(nextDb);
    nextDb.annees = nextDb.annees.filter((a) => a.id !== sourceId);
  }

  return {
    nextDb,
    targetId,
    targetLabel,
    createdNewTarget,
    reassignedCount,
    reassignedSecondaryCount,
    deduplicatedInscriptionsCount,
  };
}

export function suggestNextAnneeLabel(annees: { annee: string }[]): string {
  const existing = new Set(
    annees.map((a) => a.annee.trim().toLowerCase()).filter(Boolean)
  );
  const latest = getLatestAnneeLabel(annees);
  const rangeMatch = latest.match(/(\d{4})\s*[-–/]\s*(\d{4})/);
  let startYear = new Date().getFullYear();
  let endYear = startYear + 1;

  if (rangeMatch) {
    startYear = Number(rangeMatch[1]) + 1;
    endYear = Number(rangeMatch[2]) + 1;
  } else {
    const singleMatch = latest.match(/(\d{4})/);
    if (singleMatch) {
      startYear = Number(singleMatch[1]) + 1;
      endYear = startYear + 1;
    }
  }

  let candidate = `${startYear}-${endYear}`;
  let guard = 0;
  while (existing.has(candidate.toLowerCase()) && guard < 20) {
    startYear += 1;
    endYear += 1;
    candidate = `${startYear}-${endYear}`;
    guard += 1;
  }
  return candidate;
}

export function getLatestBaseAnneeId(
  db: ScolariteDatabase,
  excludeAnneeId?: number
): number {
  const sorted = sortAnneesDesc(db.annees).filter((a) => a.id !== excludeAnneeId);
  if (sorted.length === 0) return db.annees[0]?.id ?? 0;
  const counts = new Map<number, number>();
  for (const ins of db.inscriptions) {
    counts.set(ins.idAnnee, (counts.get(ins.idAnnee) ?? 0) + 1);
  }
  const withInscriptions = sorted.find((a) => (counts.get(a.id) ?? 0) > 0);
  return withInscriptions?.id ?? sorted[0].id;
}

export function findNextNiveauId(
  niveaux: Niveau[],
  currentNiveauId: number
): number {
  const current = niveaux.find((n) => n.id === currentNiveauId);
  if (!current) return currentNiveauId;

  const key = normalizeNiveauKey(current.niveau);
  let nextKey = '';
  const match = key.match(/^(licence|master|doctorat)\s+(\d+)$/);
  if (match) {
    const cycle = match[1];
    const num = Number(match[2]);
    if (cycle === 'licence') {
      nextKey = num < 3 ? `licence ${num + 1}` : 'master 1';
    } else if (cycle === 'master') {
      nextKey = num < 2 ? `master ${num + 1}` : 'doctorat 1';
    } else if (cycle === 'doctorat') {
      nextKey = num < 3 ? `doctorat ${num + 1}` : '';
    }
  }

  if (!nextKey) return currentNiveauId;

  const candidates = niveaux.filter(
    (n) => normalizeNiveauKey(n.niveau) === nextKey
  );
  if (candidates.length === 0) return currentNiveauId;
  if (candidates.length === 1) return candidates[0].id;

  const currentIsShort = /^[lmd]\s*\d+/i.test(current.niveau.trim());
  const styled = candidates.find(
    (c) => /^[lmd]\s*\d+/i.test(c.niveau.trim()) === currentIsShort
  );
  return (styled ?? candidates[0]).id;
}

/**
 * Crée une nouvelle année universitaire vide (ou retrouve l'année existante
 * si le même libellé est déjà présent dans le référentiel).
 */
export function createAcademicYear(
  db: ScolariteDatabase,
  anneeLabel: string,
  extra?: { chefScolariteNom?: string; chefScolariteSignature?: string }
): {
  nextDb: ScolariteDatabase;
  annee: AnneeUniversitaire;
  created: boolean;
} {
  const cleanLabel = anneeLabel
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*/g, '-');

  if (!cleanLabel) {
    throw new Error("Veuillez indiquer un libellé d'année universitaire.");
  }

  const existing = db.annees.find(
    (a) => a.annee.trim().toLowerCase() === cleanLabel.toLowerCase()
  );
  if (existing) {
    return { nextDb: db, annee: existing, created: false };
  }

  const nextDb = structuredClone(db);
  const annee: AnneeUniversitaire = {
    id: getNextId(nextDb.annees),
    annee: cleanLabel,
    ...(extra?.chefScolariteNom !== undefined
      ? { chefScolariteNom: extra.chefScolariteNom.trim() }
      : {}),
    ...(extra?.chefScolariteSignature !== undefined
      ? { chefScolariteSignature: extra.chefScolariteSignature.trim() }
      : {}),
  };
  nextDb.annees.push(annee);
  return { nextDb, annee, created: true };
}

/**
 * Génère un couple (référence, numéro d'inscription) unique pour l'année cible.
 */
export function generateNextInscriptionCodes(
  db: ScolariteDatabase,
  idAnnee: number
): { reference: string; numInscription: string } {
  const targetAnnee = db.annees.find((a) => a.id === idAnnee);
  const yearDigits = (targetAnnee?.annee ?? '').slice(0, 4).replace(/\D/g, '');
  const yearPrefix = (yearDigits || String(new Date().getFullYear())).slice(-2);

  const existingRefs = new Set(
    db.inscriptions.map((i) => i.reference.trim().toLowerCase()).filter(Boolean)
  );
  const existingNums = new Set(
    db.inscriptions
      .map((i) => i.numInscription.trim().toLowerCase())
      .filter(Boolean)
  );

  let seq = getNextId(db.inscriptions);
  let reference = '';
  let numInscription = '';
  do {
    reference = `${yearPrefix}${String(seq).padStart(4, '0')}`;
    numInscription = String(seq).padStart(6, '0');
    seq++;
  } while (
    existingRefs.has(reference.toLowerCase()) ||
    existingNums.has(numInscription.toLowerCase())
  );

  return { reference, numInscription };
}

function normalizeAssistedSearchText(raw: string | null | undefined): string {
  return (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function compareInscriptionsMostRecentFirst(
  a: EnrichedInscription,
  b: EnrichedInscription
): number {
  const yearDiff = anneeStartYear(b.annee) - anneeStartYear(a.annee);
  if (yearDiff !== 0) return yearDiff;
  const nivDiff = compareNiveauKeys(
    normalizeNiveauKey(b.niveau),
    normalizeNiveauKey(a.niveau)
  );
  if (nivDiff !== 0) return nivDiff;
  return b.idInscription - a.idInscription;
}

/**
 * Résout un parcours compatible pour le couple (mention, niveau) cible à partir
 * de la dernière inscription (conserve le parcours si identique ou de même nom).
 */
export function resolveCompatibleParcoursId(
  db: ScolariteDatabase,
  lastInscription: EnrichedInscription | null,
  targetMentionId: number,
  targetNiveauId: number
): number | null {
  if (!lastInscription || !lastInscription.idParcours) return null;
  if (
    lastInscription.idMention === targetMentionId &&
    lastInscription.idNiveau === targetNiveauId
  ) {
    return db.parcours.some((p) => p.id === lastInscription.idParcours)
      ? lastInscription.idParcours
      : null;
  }
  const prevParcours = db.parcours.find(
    (p) => p.id === lastInscription.idParcours
  );
  if (!prevParcours) return null;
  const prevName = prevParcours.parcours.trim().toLowerCase();
  const match = db.parcours.find(
    (p) =>
      p.idMention === targetMentionId &&
      p.idNiveau === targetNiveauId &&
      p.parcours.trim().toLowerCase() === prevName
  );
  return match?.id ?? null;
}

/**
 * Construit un index des étudiants avec leur dernière inscription connue et
 * la proposition d'affectation pour l'année cible (passage au niveau supérieur).
 */
export function buildStudentAssistedIndex(
  db: ScolariteDatabase,
  targetAnneeId?: number
): Map<number, StudentAssistedSuggestion> {
  const allEnriched = enrichInscriptions(db);
  const byStudent = new Map<number, EnrichedInscription[]>();
  for (const ins of allEnriched) {
    const list = byStudent.get(ins.idEtudiant);
    if (list) list.push(ins);
    else byStudent.set(ins.idEtudiant, [ins]);
  }
  for (const list of byStudent.values()) {
    list.sort(compareInscriptionsMostRecentFirst);
  }

  const targetAnneeObj = targetAnneeId
    ? db.annees.find((a) => a.id === targetAnneeId)
    : undefined;
  const niveauById = new Map(db.niveaux.map((n) => [n.id, n]));

  const index = new Map<number, StudentAssistedSuggestion>();

  for (const etudiant of db.etudiants) {
    const inscriptions = byStudent.get(etudiant.id) ?? [];
    const targetYearInscriptions = targetAnneeId
      ? inscriptions.filter((i) => i.idAnnee === targetAnneeId)
      : [];
    const targetYearInscription = targetYearInscriptions[0] ?? null;
    const lastInscription =
      (targetAnneeId
        ? inscriptions.find((i) => i.idAnnee !== targetAnneeId)
        : inscriptions[0]) ??
      inscriptions[0] ??
      null;

    let suggestedAssignment: StudentAssistedAssignment | null = null;
    if (lastInscription) {
      const idNiveauSame = lastInscription.idNiveau;
      const idNiveauNext = findNextNiveauId(db.niveaux, idNiveauSame);
      const hasProgression = idNiveauNext !== idNiveauSame;

      let isNewerYear = true;
      if (targetAnneeObj) {
        const targetStart = anneeStartYear(targetAnneeObj.annee);
        const baseStart = anneeStartYear(lastInscription.annee);
        isNewerYear =
          targetStart > 0 && baseStart > 0
            ? targetStart > baseStart
            : targetAnneeObj.id !== lastInscription.idAnnee;
      }

      const recommendedNiveauId = isNewerYear ? idNiveauNext : idNiveauSame;
      const sameNiveauLabel =
        niveauById.get(idNiveauSame)?.niveau ?? lastInscription.niveau;
      const nextNiveauLabel =
        niveauById.get(idNiveauNext)?.niveau ?? sameNiveauLabel;
      const recommendedNiveauLabel =
        niveauById.get(recommendedNiveauId)?.niveau ?? sameNiveauLabel;
      const idParcours = resolveCompatibleParcoursId(
        db,
        lastInscription,
        lastInscription.idMention,
        recommendedNiveauId
      );

      suggestedAssignment = {
        idFaculte: lastInscription.idFaculte,
        idDomaine: lastInscription.idDomaine,
        idMention: lastInscription.idMention,
        recommendedNiveauId,
        idNiveauNext,
        idNiveauSame,
        idParcours,
        faculteLabel: lastInscription.faculte,
        domaineLabel: lastInscription.domaine,
        mentionLabel: lastInscription.mention,
        recommendedNiveauLabel,
        nextNiveauLabel,
        sameNiveauLabel,
        hasProgression,
      };
    }

    index.set(etudiant.id, {
      etudiant,
      lastInscription,
      targetYearInscription,
      targetYearInscriptions,
      suggestedAssignment,
    });
  }

  return index;
}

/**
 * Vérifie si un étudiant possède déjà une inscription strictement identique
 * (même année, même mention, même niveau et même parcours).
 * Autorise en revanche une double filière (mention, niveau ou parcours différent)
 * sur la même fiche étudiant sans créer de doublon dans `db.etudiants`.
 */
export function findDuplicateFiliereInscription(
  inscriptions: readonly EnrichedInscription[],
  candidate: {
    idEtudiant: number;
    idAnnee: number;
    idMention: number;
    idNiveau: number;
    idParcours: number | null;
    excludeInscriptionId?: number | null;
  }
): EnrichedInscription | null {
  const normParcours = candidate.idParcours ?? null;
  return (
    inscriptions.find(
      (ins) =>
        ins.idInscription !== (candidate.excludeInscriptionId ?? -1) &&
        ins.idEtudiant === candidate.idEtudiant &&
        ins.idAnnee === candidate.idAnnee &&
        ins.idMention === candidate.idMention &&
        ins.idNiveau === candidate.idNiveau &&
        (ins.idParcours ?? null) === normParcours
    ) ?? null
  );
}

/**
 * Réinitialisation lors de « Créer homonyme » : conserve uniquement le nom et
 * le prénom saisis et efface toutes les autres informations personnelles et
 * académiques afin d'éviter toute copie de données entre deux personnes distinctes.
 */
export function createHomonymFormDefaults(
  nom: string,
  prenom: string,
  db: ScolariteDatabase
) {
  const defaults = getDefaultInitialAcademicSelection(db);
  return {
    nom,
    prenom,
    dateNaissance: '',
    lieuNaissance: '',
    sexe: 'M' as const,
    telephone: '',
    adresse: '',
    email: '',
    numeroCin: '',
    dateCin: '',
    lieuDelivrance: '',
    nationalite: DEFAULT_NATIONALITE,
    nomPere: '',
    nomMere: '',
    photo: '',
    customValues: {} as Record<string, string>,
    reference: '',
    numInscription: '',
    numInscriptionPedagogique: '',
    idFaculte: defaults.idFaculte,
    idDomaine: defaults.idDomaine,
    idMention: defaults.idMention,
    idNiveau: defaults.idNiveau,
    idParcours: '' as const,
  };
}

/**
 * Seuls champs facultatifs lors d'une « Nouvelle inscription ».
 * Tous les autres champs du formulaire de saisie sont obligatoires.
 */
export const NEW_INSCRIPTION_OPTIONAL_FIELDS = [
  'numeroCin',
  'dateCin',
  'lieuDelivrance',
  'nomPere',
  'idParcours',
] as const;

export interface NewInscriptionValidationInput {
  photo: string;
  nom: string;
  prenom: string;
  dateNaissance: string;
  lieuNaissance: string;
  sexe: string;
  telephone: string;
  email: string;
  adresse: string;
  nationalite: string;
  nomMere: string;
  reference: string;
  numInscription: string;
  numInscriptionPedagogique: string;
  idAnnee: number;
  idFaculte: number;
  idDomaine: number;
  idMention: number;
  idNiveau: number;
}

/**
 * Valide une « Nouvelle inscription » : tous les champs sont obligatoires sauf
 * Numéro CIN, Date de délivrance CIN, Lieu de délivrance CIN, Nom du père et Parcours.
 */
export function validateNewInscriptionFields(
  input: NewInscriptionValidationInput
): { valid: boolean; missingKeys: string[]; missingLabels: string[] } {
  const checks: Array<{ key: string; label: string; ok: boolean }> = [
    { key: 'photo', label: "Photo d'identité", ok: Boolean(input.photo?.trim()) },
    { key: 'nom', label: 'Nom', ok: Boolean(input.nom?.trim()) },
    { key: 'prenom', label: 'Prénom(s)', ok: Boolean(input.prenom?.trim()) },
    {
      key: 'dateNaissance',
      label: 'Date de naissance',
      ok: Boolean(input.dateNaissance?.trim()),
    },
    {
      key: 'lieuNaissance',
      label: 'Lieu de naissance',
      ok: Boolean(input.lieuNaissance?.trim()),
    },
    { key: 'sexe', label: 'Sexe', ok: Boolean(input.sexe?.trim()) },
    { key: 'telephone', label: 'Téléphone', ok: Boolean(input.telephone?.trim()) },
    { key: 'email', label: 'E-mail', ok: Boolean(input.email?.trim()) },
    {
      key: 'adresse',
      label: 'Adresse exacte',
      ok: Boolean(input.adresse?.trim()),
    },
    {
      key: 'nationalite',
      label: 'Nationalité',
      ok: Boolean(input.nationalite?.trim()),
    },
    {
      key: 'nomMere',
      label: 'Nom de la mère',
      ok: Boolean(input.nomMere?.trim()),
    },
    {
      key: 'reference',
      label: 'N° de référence',
      ok: Boolean(input.reference?.trim()),
    },
    {
      key: 'numInscription',
      label: "N° d'inscription administrative",
      ok: Boolean(input.numInscription?.trim()),
    },
    {
      key: 'numInscriptionPedagogique',
      label: "N° d'inscription pédagogique",
      ok: Boolean(input.numInscriptionPedagogique?.trim()),
    },
    { key: 'idAnnee', label: 'Année universitaire', ok: Boolean(input.idAnnee) },
    {
      key: 'idFaculte',
      label: 'Faculté / Établissement',
      ok: Boolean(input.idFaculte),
    },
    { key: 'idDomaine', label: 'Domaine', ok: Boolean(input.idDomaine) },
    { key: 'idMention', label: 'Mention', ok: Boolean(input.idMention) },
    { key: 'idNiveau', label: 'Niveau', ok: Boolean(input.idNiveau) },
  ];

  const missing = checks.filter((c) => !c.ok);
  return {
    valid: missing.length === 0,
    missingKeys: missing.map((c) => c.key),
    missingLabels: missing.map((c) => c.label),
  };
}

/**
 * Retourne la dernière inscription chronologique d'un étudiant (hors `excludeAnneeId`
 * en priorité lorsqu'une année cible est fournie).
 */
export function getStudentLastInscription(
  db: ScolariteDatabase,
  idEtudiant: number,
  excludeAnneeId?: number
): EnrichedInscription | null {
  const index = buildStudentAssistedIndex(db, excludeAnneeId);
  return index.get(idEtudiant)?.lastInscription ?? null;
}

/**
 * Recherche assistée sur le nom (et prénom / CIN / matricule) pour l'autocomplétion
 * du formulaire d'inscription sur la base de la dernière inscription.
 */
export function searchStudentsForAssistedEntry(
  db: ScolariteDatabase,
  query: string,
  options?: {
    targetAnneeId?: number;
    limit?: number;
    index?: Map<number, StudentAssistedSuggestion>;
  }
): StudentAssistedSuggestion[] {
  const qNorm = normalizeAssistedSearchText(query);
  if (!qNorm) return [];

  const limit = options?.limit ?? 8;
  const tokens = qNorm.split(' ').filter(Boolean);
  const qCompact = qNorm.replace(/\s+/g, '');
  const index =
    options?.index ?? buildStudentAssistedIndex(db, options?.targetAnneeId);

  const scored: Array<{ item: StudentAssistedSuggestion; score: number }> = [];

  for (const item of index.values()) {
    const { etudiant, lastInscription } = item;
    const nomNorm = normalizeAssistedSearchText(etudiant.nom);
    const prenomNorm = normalizeAssistedSearchText(etudiant.prenom);
    const fullNorm = `${nomNorm} ${prenomNorm}`.trim();
    const cinSpaced = normalizeAssistedSearchText(etudiant.numeroCin);
    const cinCompact = normalizeCin(etudiant.numeroCin).toLowerCase();
    const refNorm = normalizeAssistedSearchText(lastInscription?.reference);
    const numInsNorm = normalizeAssistedSearchText(
      lastInscription?.numInscription
    );
    const numPedNorm = normalizeAssistedSearchText(
      lastInscription?.numInscriptionPedagogique
    );
    const emailNorm = normalizeAssistedSearchText(etudiant.email);

    const haystack = `${fullNorm} ${cinSpaced} ${cinCompact} ${refNorm} ${numInsNorm} ${numPedNorm} ${emailNorm}`;
    const matchesAllTokens = tokens.every((tok) => haystack.includes(tok));
    const matchesCompactCin =
      qCompact.length >= 4 && cinCompact.includes(qCompact);

    if (!matchesAllTokens && !matchesCompactCin) continue;

    let score = 5;
    if (nomNorm === qNorm || fullNorm === qNorm) {
      score = 0;
    } else if (nomNorm.startsWith(qNorm)) {
      score = 1;
    } else if (fullNorm.startsWith(qNorm)) {
      score = 2;
    } else if (
      nomNorm.split(' ').some((w) => w.startsWith(tokens[0])) ||
      prenomNorm.split(' ').some((w) => w.startsWith(tokens[0]))
    ) {
      score = 3;
    } else if (
      (qCompact.length >= 4 && cinCompact.startsWith(qCompact)) ||
      refNorm === qNorm ||
      numInsNorm === qNorm
    ) {
      score = 4;
    }

    scored.push({ item, score });
  }

  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const aEnrolled = a.item.targetYearInscription ? 1 : 0;
    const bEnrolled = b.item.targetYearInscription ? 1 : 0;
    if (aEnrolled !== bEnrolled) return aEnrolled - bEnrolled;
    const aHasLast = a.item.lastInscription ? 1 : 0;
    const bHasLast = b.item.lastInscription ? 1 : 0;
    if (aHasLast !== bHasLast) return bHasLast - aHasLast;
    const aYear = anneeStartYear(a.item.lastInscription?.annee);
    const bYear = anneeStartYear(b.item.lastInscription?.annee);
    if (aYear !== bYear) return bYear - aYear;
    const aName = `${a.item.etudiant.nom} ${a.item.etudiant.prenom}`;
    const bName = `${b.item.etudiant.nom} ${b.item.etudiant.prenom}`;
    return aName.localeCompare(bName, 'fr', { sensitivity: 'base' });
  });

  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Valeurs académiques par défaut pertinentes pour une première inscription
 * (faculté possédant réellement des domaines/mentions et niveau initial L1).
 */
export function getDefaultInitialAcademicSelection(db: ScolariteDatabase): {
  idFaculte: number;
  idDomaine: number;
  idMention: number;
  idNiveau: number;
} {
  const domaineIdsWithMentions = new Set(db.mentions.map((m) => m.idDomaine));
  const faculteIdsWithBranches = new Set(
    db.domaines
      .filter((d) => domaineIdsWithMentions.has(d.id))
      .map((d) => d.idFaculte)
  );

  // Préfère la faculté la plus représentée parmi celles ayant des mentions
  const mentionToFaculte = new Map<number, number>();
  const domaineById = new Map(db.domaines.map((d) => [d.id, d]));
  for (const m of db.mentions) {
    const dom = domaineById.get(m.idDomaine);
    if (dom) mentionToFaculte.set(m.id, dom.idFaculte);
  }
  const facCounts = new Map<number, number>();
  for (const ins of db.inscriptions) {
    const facId = mentionToFaculte.get(ins.idMention);
    if (facId) facCounts.set(facId, (facCounts.get(facId) ?? 0) + 1);
  }

  const validFacultes = db.facultes.filter((f) =>
    faculteIdsWithBranches.has(f.id)
  );
  validFacultes.sort(
    (a, b) => (facCounts.get(b.id) ?? 0) - (facCounts.get(a.id) ?? 0)
  );

  const chosenFaculte = validFacultes[0] ?? db.facultes[0];
  const idFaculte = chosenFaculte?.id ?? 0;

  const chosenDomaine =
    db.domaines.find(
      (d) => d.idFaculte === idFaculte && domaineIdsWithMentions.has(d.id)
    ) ??
    db.domaines.find((d) => d.idFaculte === idFaculte) ??
    db.domaines[0];
  const idDomaine = chosenDomaine?.id ?? 0;

  const chosenMention =
    db.mentions.find((m) => m.idDomaine === idDomaine) ?? db.mentions[0];
  const idMention = chosenMention?.id ?? 0;

  const l1Candidate =
    db.niveaux.find((n) => normalizeNiveauKey(n.niveau) === 'licence 1') ??
    db.niveaux[0];
  const idNiveau = l1Candidate?.id ?? 0;

  return { idFaculte, idDomaine, idMention, idNiveau };
}

export function exportInscriptionsToXlsx(
  rows: EnrichedInscription[],
  anneeLabel: string,
  includePhotos = true
): void {
  const bytes = buildStudentsExcelBuffer(rows, formatDateFR, includePhotos);
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const safeAnnee = (anneeLabel || 'Tous').replace(/[^a-zA-Z0-9_-]/g, '_');
  a.href = url;
  a.download = `Export Etudiant Année ${safeAnnee} du ${dd}-${mm}-${yy}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

export type ExcelRowStatus =
  | 'new'
  | 'reinscription'
  | 'double_filiere'
  | 'duplicate_inscription'
  | 'error';

export interface ExcelImportFieldInfo {
  key: string;
  label: string;
  required?: boolean;
}

/** Les 23 informations complètes d'un étudiant reconnues lors de l'importation Excel. */
export const EXCEL_IMPORT_FIELDS: ExcelImportFieldInfo[] = [
  { key: 'photo', label: 'Photo' },
  { key: 'reference', label: 'N° de référence' },
  { key: 'numInscriptionPedagogique', label: 'N° inscription pédagogique' },
  { key: 'numInscription', label: 'N° inscription administrative' },
  { key: 'nom', label: 'Nom', required: true },
  { key: 'prenom', label: 'Prénom' },
  { key: 'dateNaissance', label: 'Date de naissance' },
  { key: 'lieuNaissance', label: 'Lieu de naissance' },
  { key: 'sexe', label: 'Sexe' },
  { key: 'numeroCin', label: 'CIN' },
  { key: 'dateCin', label: 'Date de délivrance' },
  { key: 'lieuDelivrance', label: 'Lieu de délivrance' },
  { key: 'telephone', label: 'Téléphone' },
  { key: 'adresse', label: 'Adresse exacte' },
  { key: 'email', label: 'E-mail' },
  { key: 'nomPere', label: 'Nom de Père' },
  { key: 'nomMere', label: 'Nom de Mère' },
  { key: 'faculte', label: 'Faculté/Institut', required: true },
  { key: 'domaine', label: 'Domaine', required: true },
  { key: 'mention', label: 'Mention', required: true },
  { key: 'parcours', label: 'Parcours' },
  { key: 'grade', label: 'Grade' },
  { key: 'niveau', label: 'Niveau', required: true },
  { key: 'annee', label: 'Année Universitaire', required: true },
];

export interface ParsedExcelRow {
  rowIndex: number;
  reference: string;
  numInscription: string;
  numInscriptionPedagogique: string;
  nom: string;
  prenom: string;
  dateNaissance: string;
  lieuNaissance: string;
  sexe: string;
  telephone: string;
  adresse: string;
  email: string;
  numeroCin: string;
  dateCin: string;
  lieuDelivrance: string;
  nationalite: string;
  nomPere: string;
  nomMere: string;
  faculte: string;
  domaine: string;
  mention: string;
  grade: string;
  niveau: string;
  parcours: string;
  annee: string;
  /** Photo d'identité intégrée dans la ligne Excel (colonne Photo) */
  photo?: string;
  valid: boolean;
  status: ExcelRowStatus;
  matchedEtudiantId?: number;
  matchReason?: StudentMatchReason;
  /** Années scolaires où cet étudiant est déjà inscrit (base + lignes précédentes) */
  existingAnnees?: string[];
  /** Champs académiques vides dans Excel qui ont été remplis automatiquement */
  autoFilledFields?: string[];
  error?: string;
  warning?: string;
}

export interface ExcelImportDefaults {
  /** Remplit automatiquement Faculté / Domaine / Filière (Mention) / Niveau / Année lorsqu'ils sont vides dans Excel */
  autoCreateEmptyReferentials?: boolean;
  /** Crée aussi un parcours par défaut lorsque la cellule Parcours est vide */
  autoCreateEmptyParcours?: boolean;
  /** Inclut l'extraction et l'importation des photos d'identité intégrées (défaut: true) */
  includePhotos?: boolean;
  faculte?: string;
  domaine?: string;
  mention?: string;
  parcours?: string;
  niveau?: string;
  grade?: string;
  annee?: string;
}

export interface ExcelReferentialsPreview {
  facultes: string[];
  domaines: string[];
  mentions: string[];
  niveaux: string[];
  parcours: string[];
  annees: string[];
  totalNew: number;
}

export interface ExcelHeaderInspection {
  detectedFields: string[];
  unrecognizedHeaders: string[];
  looksLikeHeader: boolean;
}

export function getWorkbookSheetNames(buffer: ArrayBuffer): string[] {
  const wb = XLSX.read(buffer, { type: 'array' });
  return wb.SheetNames;
}

function normalizeHeaderKey(header: unknown): string {
  return String(header ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const HEADER_ALIASES: Record<string, string> = {
  // Photo d'identité
  photo: 'photo',
  photo_identite: 'photo',
  photo_d_identite: 'photo',
  photo_etudiant: 'photo',
  image: 'photo',
  portrait: 'photo',

  // N° de référence
  ref: 'reference',
  reference: 'reference',
  n_reference: 'reference',
  n_de_reference: 'reference',
  no_reference: 'reference',
  no_de_reference: 'reference',
  num_ref: 'reference',
  num_reference: 'reference',
  numero_reference: 'reference',
  numero_de_reference: 'reference',
  ref_quittance: 'reference',
  reference_quittance: 'reference',

  // N° inscription pédagogique
  n_inscription_pedagogique: 'numInscriptionPedagogique',
  n_d_inscription_pedagogique: 'numInscriptionPedagogique',
  no_inscription_pedagogique: 'numInscriptionPedagogique',
  no_d_inscription_pedagogique: 'numInscriptionPedagogique',
  num_inscription_pedagogique: 'numInscriptionPedagogique',
  numero_inscription_pedagogique: 'numInscriptionPedagogique',
  numero_d_inscription_pedagogique: 'numInscriptionPedagogique',
  num_inscr_pedagogique: 'numInscriptionPedagogique',
  num_inscr_ped: 'numInscriptionPedagogique',
  n_inscr_pedagogique: 'numInscriptionPedagogique',
  n_inscr_ped: 'numInscriptionPedagogique',
  inscription_pedagogique: 'numInscriptionPedagogique',
  inscr_pedagogique: 'numInscriptionPedagogique',

  // N° inscription administrative (matricule)
  n_inscription_administrative: 'numInscription',
  n_d_inscription_administrative: 'numInscription',
  no_inscription_administrative: 'numInscription',
  no_d_inscription_administrative: 'numInscription',
  num_inscription_administrative: 'numInscription',
  numero_inscription_administrative: 'numInscription',
  numero_d_inscription_administrative: 'numInscription',
  num_inscr_administrative: 'numInscription',
  num_inscr_admin: 'numInscription',
  n_inscr_administrative: 'numInscription',
  n_inscr_admin: 'numInscription',
  inscription_administrative: 'numInscription',
  inscr_administrative: 'numInscription',
  num_inscr: 'numInscription',
  num_inscription: 'numInscription',
  n_inscription: 'numInscription',
  n_d_inscription: 'numInscription',
  numero_inscription: 'numInscription',
  numero_d_inscription: 'numInscription',
  matricule: 'numInscription',

  // Identité
  nom: 'nom',
  nom_de_famille: 'nom',
  nom_etudiant: 'nom',
  prenoms: 'prenom',
  prenom: 'prenom',
  prenom_s: 'prenom',
  date_de_naissance: 'dateNaissance',
  date_naissance: 'dateNaissance',
  date_naiss: 'dateNaissance',
  ne_e_le: 'dateNaissance',
  ne_le: 'dateNaissance',
  lieu_de_naissance: 'lieuNaissance',
  lieu_naissance: 'lieuNaissance',
  lieu_naiss: 'lieuNaissance',
  sexe: 'sexe',
  genre: 'sexe',

  // Contact & Adresse
  telephone: 'telephone',
  tel: 'telephone',
  contact: 'telephone',
  numero_telephone: 'telephone',
  num_telephone: 'telephone',
  n_telephone: 'telephone',
  num_tel: 'telephone',
  n_tel: 'telephone',
  telephone_etudiant: 'telephone',
  mobile: 'telephone',
  portable: 'telephone',
  adresse: 'adresse',
  adresse_exacte: 'adresse',
  adresse_etudiant: 'adresse',
  adresse_complete: 'adresse',
  domicile: 'adresse',
  residence: 'adresse',
  e_mail: 'email',
  email: 'email',
  mail: 'email',
  adresse_email: 'email',
  adresse_e_mail: 'email',
  adresse_mail: 'email',
  courriel: 'email',

  // CIN & Délivrance
  cin: 'numeroCin',
  numero_cin: 'numeroCin',
  num_cin: 'numeroCin',
  n_cin: 'numeroCin',
  no_cin: 'numeroCin',
  n_de_cin: 'numeroCin',
  date_delivrance: 'dateCin',
  date_de_delivrance: 'dateCin',
  date_cin: 'dateCin',
  date_delivrance_cin: 'dateCin',
  date_de_delivrance_cin: 'dateCin',
  delivre_le: 'dateCin',
  lieu_delivrance: 'lieuDelivrance',
  lieu_de_delivrance: 'lieuDelivrance',
  delivrance_cin: 'lieuDelivrance',
  lieu_delivrance_cin: 'lieuDelivrance',
  lieu_de_delivrance_cin: 'lieuDelivrance',
  delivre_a: 'lieuDelivrance',
  nationalite: 'nationalite',

  // Filiation
  pere: 'nomPere',
  nom_pere: 'nomPere',
  nom_de_pere: 'nomPere',
  nom_du_pere: 'nomPere',
  fils_de: 'nomPere',
  mere: 'nomMere',
  nom_mere: 'nomMere',
  nom_de_mere: 'nomMere',
  nom_de_la_mere: 'nomMere',

  // Cursus académique
  faculte: 'faculte',
  faculte_institut: 'faculte',
  faculte_ou_institut: 'faculte',
  faculte_etablissement: 'faculte',
  institut: 'faculte',
  etablissement: 'faculte',
  institution: 'faculte',
  ecole: 'faculte',
  ufr: 'faculte',
  domaine: 'domaine',
  mention: 'mention',
  filiere: 'mention',
  parcours: 'parcours',
  specialite: 'parcours',
  option: 'parcours',
  grade: 'grade',
  drade: 'grade',
  cycle: 'grade',
  niveau: 'niveau',
  classe: 'niveau',
  niveau_etude: 'niveau',
  niveau_d_etude: 'niveau',
  annee: 'annee',
  annee_universitaire: 'annee',
  annee_scolaire: 'annee',
  annee_univ: 'annee',
  annee_academique: 'annee',
};

const LEGACY_POSITIONAL_COLUMNS: Record<string, number> = {
  reference: 0,
  numInscription: 1,
  nom: 2,
  prenom: 3,
  dateNaissance: 4,
  lieuNaissance: 5,
  sexe: 6,
  telephone: 7,
  numeroCin: 8,
  dateCin: 9,
  lieuDelivrance: 10,
  nationalite: 11,
  faculte: 12,
  domaine: 13,
  mention: 14,
  grade: 15,
  niveau: 16,
  parcours: 17,
  annee: 18,
};

function resolveExcelColumnMap(rawRows: unknown[][]): {
  colIndex: Record<string, number>;
  detectedFields: string[];
  unrecognizedHeaders: string[];
  looksLikeHeader: boolean;
} {
  const headerRow = (rawRows[0] as unknown[]) ?? [];
  const headerKeys = headerRow.map(normalizeHeaderKey);
  const mappedFields = new Set(
    headerKeys.map((hk) => HEADER_ALIASES[hk]).filter(Boolean)
  );
  const looksLikeHeader =
    mappedFields.has('nom') &&
    (mappedFields.has('prenom') ||
      mappedFields.has('mention') ||
      mappedFields.has('faculte') ||
      mappedFields.has('annee') ||
      mappedFields.has('niveau') ||
      mappedFields.has('parcours') ||
      mappedFields.has('numInscription'));

  if (!looksLikeHeader) {
    return {
      colIndex: { ...LEGACY_POSITIONAL_COLUMNS },
      detectedFields: Object.keys(LEGACY_POSITIONAL_COLUMNS),
      unrecognizedHeaders: [],
      looksLikeHeader: false,
    };
  }

  const colIndex: Record<string, number> = {};
  const claimedIndexes = new Set<number>();
  const unrecognizedHeaders: string[] = [];

  headerKeys.forEach((hk, idx) => {
    if (!hk) return;
    const mapped = HEADER_ALIASES[hk];
    if (mapped) {
      if (colIndex[mapped] === undefined) {
        colIndex[mapped] = idx;
        claimedIndexes.add(idx);
      }
    } else {
      const rawLabel = String(headerRow[idx] ?? '').trim();
      if (rawLabel) unrecognizedHeaders.push(rawLabel);
    }
  });

  // Rétrocompatibilité IMPORTATION_Format.xlsx : la colonne H (index 7) a un en-tête vide mais contient le téléphone
  if (
    colIndex.telephone === undefined &&
    !claimedIndexes.has(7) &&
    headerKeys.length > 7 &&
    headerKeys[7] === ''
  ) {
    colIndex.telephone = 7;
  }

  return {
    colIndex,
    detectedFields: Object.keys(colIndex),
    unrecognizedHeaders,
    looksLikeHeader: true,
  };
}

export function inspectExcelHeaders(
  buffer: ArrayBuffer,
  sheetName?: string
): ExcelHeaderInspection {
  const wb = XLSX.read(buffer, { type: 'array' });
  const targetSheet =
    sheetName && wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0];
  if (!targetSheet) {
    return { detectedFields: [], unrecognizedHeaders: [], looksLikeHeader: false };
  }
  const sheet = wb.Sheets[targetSheet];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (rawRows.length === 0) {
    return { detectedFields: [], unrecognizedHeaders: [], looksLikeHeader: false };
  }
  const { detectedFields, unrecognizedHeaders, looksLikeHeader } =
    resolveExcelColumnMap(rawRows);
  return { detectedFields, unrecognizedHeaders, looksLikeHeader };
}

export function parseExcelWorkbook(
  buffer: ArrayBuffer,
  sheetName?: string,
  existingDb?: ScolariteDatabase,
  defaults?: ExcelImportDefaults
): ParsedExcelRow[] {
  const wb = XLSX.read(buffer, { type: 'array' });
  const targetSheet =
    sheetName && wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0];
  if (!targetSheet) return [];
  const sheet = wb.Sheets[targetSheet];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (rawRows.length <= 1) return [];

  const { colIndex } = resolveExcelColumnMap(rawRows);
  const includePhotos = defaults?.includePhotos !== false;
  const embeddedPhotos = includePhotos
    ? extractExcelSheetPhotos(buffer, targetSheet)
    : new Map<number, string>();
  const startSheetRow = sheet['!ref']
    ? XLSX.utils.decode_range(sheet['!ref']).s.r
    : 0;

  // Index unifié multi-années (CIN, matricule conservé sur 5-10 ans, identité
  // insensible aux accents + naissance ou filiation) pour détecter automatiquement
  // réinscriptions, doubles filières et doublons exacts.
  const studentIndex = new StudentIdentityIndex<string>();
  const knownStudentAnnees = new Set<string>();
  const knownExactFilieres = new Set<string>();

  const normalizeParcoursKey = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '— Aucun —') return '';
    return normalizeIdentityText(trimmed);
  };

  if (existingDb) {
    const anneeById = new Map(
      existingDb.annees.map((a) => [a.id, a.annee.trim()])
    );
    const mentionById = new Map(
      existingDb.mentions.map((m) => [m.id, normalizeIdentityText(m.mention)])
    );
    const niveauById = new Map(
      existingDb.niveaux.map((n) => [n.id, normalizeIdentityText(n.niveau)])
    );
    const parcoursById = new Map(
      existingDb.parcours.map((p) => [p.id, normalizeParcoursKey(p.parcours)])
    );

    const matsByStudent = new Map<number, Set<string>>();
    const anneesByStudent = new Map<number, Set<string>>();

    for (const ins of existingDb.inscriptions) {
      const key = `db:${ins.idEtudiant}`;
      const annLabel = anneeById.get(ins.idAnnee) ?? '';
      const annNorm = normalizeIdentityText(annLabel);
      const menNorm = mentionById.get(ins.idMention) ?? '';
      const nivNorm = niveauById.get(ins.idNiveau) ?? '';
      const parNorm =
        ins.idParcours !== null ? (parcoursById.get(ins.idParcours) ?? '') : '';

      if (ins.numInscription?.trim()) {
        let mSet = matsByStudent.get(ins.idEtudiant);
        if (!mSet) {
          mSet = new Set();
          matsByStudent.set(ins.idEtudiant, mSet);
        }
        mSet.add(ins.numInscription.trim());
      }
      if (annLabel) {
        let aSet = anneesByStudent.get(ins.idEtudiant);
        if (!aSet) {
          aSet = new Set();
          anneesByStudent.set(ins.idEtudiant, aSet);
        }
        aSet.add(annLabel);
        knownStudentAnnees.add(`${key}|${annNorm}`);
        knownExactFilieres.add(
          `${key}|${annNorm}|${menNorm}|${nivNorm}|${parNorm}`
        );
      }
    }

    for (const e of existingDb.etudiants) {
      studentIndex.addRecord(
        `db:${e.id}`,
        {
          id: e.id,
          nom: e.nom,
          prenom: e.prenom,
          dateNaissance: e.dateNaissance,
          lieuNaissance: e.lieuNaissance,
          numeroCin: e.numeroCin,
          nomPere: e.nomPere,
          nomMere: e.nomMere,
          numInscriptions: Array.from(matsByStudent.get(e.id) ?? []),
        },
        anneesByStudent.get(e.id) ?? []
      );
    }
  }

  const parsed: ParsedExcelRow[] = [];
  for (let i = 1; i < rawRows.length; i++) {
    const row = rawRows[i] as unknown[];
    if (!row || row.every((c) => String(c ?? '').trim() === '')) continue;

    const cell = (field: string) => {
      const idx = colIndex[field];
      if (idx === undefined || idx < 0) return '';
      return String(row[idx] ?? '').trim();
    };
    const rawVal = (field: string) => {
      const idx = colIndex[field];
      if (idx === undefined || idx < 0) return '';
      return row[idx];
    };

    const nom = cell('nom');
    const prenom = cell('prenom');
    const dateNaissance = parseDateToISO(rawVal('dateNaissance'));
    const lieuNaissance = cell('lieuNaissance');
    const numInscription = cell('numInscription');
    const nomPere = cell('nomPere');
    const nomMere = cell('nomMere');

    const autoFilledFields: string[] = [];
    const fallbackFaculte = defaults?.faculte?.trim() ?? '';
    const fallbackDomaine = defaults?.domaine?.trim() ?? '';
    const fallbackMention = defaults?.mention?.trim() ?? '';
    const fallbackNiveau = defaults?.niveau?.trim() ?? '';
    const fallbackGrade = defaults?.grade?.trim() ?? '';
    const fallbackParcours = defaults?.parcours?.trim() ?? '';
    const fallbackAnnee = defaults?.annee?.trim() ?? '';

    let faculte = cell('faculte');
    if (!faculte) {
      if (fallbackFaculte) {
        faculte = fallbackFaculte;
        autoFilledFields.push('Faculté');
      } else if (defaults?.autoCreateEmptyReferentials) {
        faculte = 'Faculté à définir';
        autoFilledFields.push('Faculté');
      }
    }

    let domaine = cell('domaine');
    if (!domaine) {
      if (fallbackDomaine) {
        domaine = fallbackDomaine;
        autoFilledFields.push('Domaine');
      } else if (defaults?.autoCreateEmptyReferentials) {
        domaine =
          faculte && faculte !== 'Faculté à définir'
            ? `Domaine ${faculte}`
            : 'Domaine à définir';
        autoFilledFields.push('Domaine');
      }
    }

    let mention = cell('mention');
    if (!mention) {
      if (fallbackMention) {
        mention = fallbackMention;
        autoFilledFields.push('Filière/Mention');
      } else if (defaults?.autoCreateEmptyReferentials) {
        mention = 'Filière à définir';
        autoFilledFields.push('Filière/Mention');
      }
    }

    let niveau = cell('niveau');
    if (!niveau) {
      if (fallbackNiveau) {
        niveau = fallbackNiveau;
        autoFilledFields.push('Niveau');
      } else if (defaults?.autoCreateEmptyReferentials) {
        niveau = 'Niveau à définir';
        autoFilledFields.push('Niveau');
      }
    }

    let parcours = cell('parcours');
    if (!parcours || parcours === '— Aucun —') {
      if (fallbackParcours) {
        parcours = fallbackParcours;
        autoFilledFields.push('Parcours');
      } else if (defaults?.autoCreateEmptyParcours) {
        parcours = 'Parcours général';
        autoFilledFields.push('Parcours');
      }
    }

    let annee = cell('annee');
    if (!annee) {
      if (fallbackAnnee) {
        annee = fallbackAnnee;
        autoFilledFields.push('Année');
      } else if (defaults?.autoCreateEmptyReferentials) {
        annee =
          getLatestAnneeLabel(existingDb?.annees ?? []) ||
          suggestNextAnneeLabel(existingDb?.annees ?? []);
        autoFilledFields.push('Année');
      }
    }

    const grade = cell('grade') || fallbackGrade || 'Licence';

    const missing: string[] = [];
    if (!nom) missing.push('Nom');
    if (!faculte) missing.push('Faculté/Institut');
    if (!domaine) missing.push('Domaine');
    if (!mention) missing.push('Mention');
    if (!niveau) missing.push('Niveau');
    if (!annee) missing.push('Année Universitaire');

    const normSex = normalizeSex(cell('sexe'));
    const sexe = normSex === 'Autre' ? 'M' : normSex;
    const numeroCin = cell('numeroCin');

    const candidate: StudentIdentityCandidate = {
      nom,
      prenom,
      dateNaissance,
      lieuNaissance,
      numeroCin,
      nomPere,
      nomMere,
      numInscriptions: numInscription ? [numInscription] : [],
    };

    const match = studentIndex.findMatch(candidate, { allowIdMatch: false });
    const matchedKey = match?.record.key;
    const matchedEtudiantId = match?.record.id;
    const matchReason = match?.reason;
    const existingAnnees = match
      ? Array.from(match.record.annees).sort((a, b) => {
          const diff = anneeStartYear(a) - anneeStartYear(b);
          return diff !== 0 ? diff : a.localeCompare(b);
        })
      : undefined;

    const annNorm = normalizeIdentityText(annee);
    const menNorm = normalizeIdentityText(mention);
    const nivNorm = normalizeIdentityText(niveau);
    const parNorm = normalizeParcoursKey(parcours);

    const hasSameFiliere =
      matchedKey !== undefined &&
      knownExactFilieres.has(
        `${matchedKey}|${annNorm}|${menNorm}|${nivNorm}|${parNorm}`
      );
    const hasSameYearOtherFiliere =
      matchedKey !== undefined &&
      !hasSameFiliere &&
      knownStudentAnnees.has(`${matchedKey}|${annNorm}`);

    const dobAnomaly = getBirthdateAnomalyReason(dateNaissance);

    let status: ExcelRowStatus = 'new';
    if (missing.length > 0) {
      status = 'error';
    } else if (hasSameFiliere) {
      status = 'duplicate_inscription';
    } else if (hasSameYearOtherFiliere) {
      status = 'double_filiere';
    } else if (matchedKey !== undefined) {
      status = 'reinscription';
    }

    if (missing.length === 0) {
      const effectiveKey = matchedKey ?? `file:${i}`;
      if (matchedKey) {
        studentIndex.enrichRecord(matchedKey, candidate, annee);
      } else {
        studentIndex.addRecord(effectiveKey, candidate, [annee]);
      }
      knownStudentAnnees.add(`${effectiveKey}|${annNorm}`);
      knownExactFilieres.add(
        `${effectiveKey}|${annNorm}|${menNorm}|${nivNorm}|${parNorm}`
      );
    }

    const cellPhotoRaw = cell('photo');
    const embeddedPhoto = embeddedPhotos.get(startSheetRow + i);
    const photo = includePhotos
      ? embeddedPhoto ||
        (/^data:image\/[a-z0-9.+-]+;base64,/i.test(cellPhotoRaw)
          ? cellPhotoRaw
          : undefined)
      : undefined;

    parsed.push({
      rowIndex: i + 1,
      reference: cell('reference'),
      numInscription,
      numInscriptionPedagogique: cell('numInscriptionPedagogique'),
      nom,
      prenom,
      dateNaissance,
      lieuNaissance,
      sexe,
      telephone: normalizePhone(rawVal('telephone')),
      adresse: cell('adresse'),
      email: cell('email'),
      numeroCin,
      dateCin: parseDateToISO(rawVal('dateCin')),
      lieuDelivrance: cell('lieuDelivrance'),
      nationalite: normalizeNationalite(cell('nationalite')),
      nomPere,
      nomMere,
      faculte,
      domaine,
      mention,
      grade,
      niveau,
      parcours,
      annee,
      ...(photo ? { photo } : {}),
      valid: missing.length === 0,
      status,
      matchedEtudiantId,
      matchReason,
      existingAnnees:
        existingAnnees && existingAnnees.length > 0 ? existingAnnees : undefined,
      autoFilledFields:
        autoFilledFields.length > 0 ? autoFilledFields : undefined,
      error: missing.length > 0 ? `Manquant : ${missing.join(', ')}` : undefined,
      warning: dobAnomaly ?? undefined,
    });
  }
  return parsed;
}

/**
 * Calcule la liste exacte des nouveaux référentiels (facultés, domaines,
 * mentions/filières, niveaux, parcours, années) qui seront créés
 * automatiquement lors de la validation de l'import Excel.
 */
export function previewExcelReferentialsToCreate(
  db: ScolariteDatabase,
  rows: ParsedExcelRow[]
): ExcelReferentialsPreview {
  const existingFacs = new Map<string, number>();
  for (const f of db.facultes) {
    existingFacs.set(normalizeIdentityText(f.faculte), f.id);
  }
  const existingDoms = new Map<string, number>();
  for (const d of db.domaines) {
    existingDoms.set(`${d.idFaculte}|${normalizeIdentityText(d.domaine)}`, d.id);
  }
  const existingMens = new Map<string, number>();
  for (const m of db.mentions) {
    existingMens.set(`${m.idDomaine}|${normalizeIdentityText(m.mention)}`, m.id);
  }
  const existingNivs = new Map<string, number>();
  for (const n of db.niveaux) {
    existingNivs.set(normalizeIdentityText(n.niveau), n.id);
  }
  const existingAnns = new Set<string>(
    db.annees.map((a) => normalizeIdentityText(a.annee))
  );
  const existingPars = new Set<string>(
    db.parcours.map(
      (p) => `${p.idMention}|${p.idNiveau}|${normalizeIdentityText(p.parcours)}`
    )
  );

  let tempId = -1;
  const newFacultes: string[] = [];
  const newDomaines: string[] = [];
  const newMentions: string[] = [];
  const newNiveaux: string[] = [];
  const newParcours: string[] = [];
  const newAnnees: string[] = [];

  for (const r of rows) {
    if (!r.valid) continue;

    const facKey = normalizeIdentityText(r.faculte);
    let facId = existingFacs.get(facKey);
    if (facId === undefined) {
      facId = tempId--;
      existingFacs.set(facKey, facId);
      newFacultes.push(r.faculte.trim());
    }

    const domKey = `${facId}|${normalizeIdentityText(r.domaine)}`;
    let domId = existingDoms.get(domKey);
    if (domId === undefined) {
      domId = tempId--;
      existingDoms.set(domKey, domId);
      newDomaines.push(r.domaine.trim());
    }

    const menKey = `${domId}|${normalizeIdentityText(r.mention)}`;
    let menId = existingMens.get(menKey);
    if (menId === undefined) {
      menId = tempId--;
      existingMens.set(menKey, menId);
      newMentions.push(r.mention.trim());
    }

    const nivKey = normalizeIdentityText(r.niveau);
    let nivId = existingNivs.get(nivKey);
    if (nivId === undefined) {
      nivId = tempId--;
      existingNivs.set(nivKey, nivId);
      newNiveaux.push(r.niveau.trim());
    }

    const annKey = normalizeIdentityText(r.annee);
    if (!existingAnns.has(annKey)) {
      existingAnns.add(annKey);
      newAnnees.push(r.annee.trim());
    }

    if (r.parcours && r.parcours !== '— Aucun —') {
      const parKey = `${menId}|${nivId}|${normalizeIdentityText(r.parcours)}`;
      if (!existingPars.has(parKey)) {
        existingPars.add(parKey);
        newParcours.push(r.parcours.trim());
      }
    }
  }

  return {
    facultes: newFacultes,
    domaines: newDomaines,
    mentions: newMentions,
    niveaux: newNiveaux,
    parcours: newParcours,
    annees: newAnnees,
    totalNew:
      newFacultes.length +
      newDomaines.length +
      newMentions.length +
      newNiveaux.length +
      newParcours.length +
      newAnnees.length,
  };
}

export function commitExcelImport(
  db: ScolariteDatabase,
  rows: ParsedExcelRow[],
  mode: ImportDuplicateMode = 'skip_existing_inscription'
): {
  nextDb: ScolariteDatabase;
  importedCount: number;
  reinscriptionCount: number;
  doubleFiliereCount: number;
  updatedCount: number;
  skippedCount: number;
  createdReferentials: {
    facultes: number;
    domaines: number;
    mentions: number;
    niveaux: number;
    parcours: number;
    annees: number;
  };
} {
  const next: ScolariteDatabase = structuredClone(db);
  const initialRefCounts = {
    facultes: next.facultes.length,
    domaines: next.domaines.length,
    mentions: next.mentions.length,
    niveaux: next.niveaux.length,
    parcours: next.parcours.length,
    annees: next.annees.length,
  };
  let importedCount = 0;
  let reinscriptionCount = 0;
  let doubleFiliereCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  let nextFacId = getNextId(next.facultes);
  let nextDomId = getNextId(next.domaines);
  let nextMenId = getNextId(next.mentions);
  let nextNivId = getNextId(next.niveaux);
  let nextAnnId = getNextId(next.annees);
  let nextParId = getNextId(next.parcours);
  let nextEtuId = getNextId(next.etudiants);
  let nextInsId = getNextId(next.inscriptions);

  const studentIndex = buildStudentIdentityIndexFromDb(next);
  const studentById = new Map(next.etudiants.map((e) => [e.id, e]));

  for (const r of rows) {
    if (!r.valid) {
      skippedCount++;
      continue;
    }

    // 1. Faculte
    const facKey = normalizeIdentityText(r.faculte);
    let fac = next.facultes.find(
      (f) => normalizeIdentityText(f.faculte) === facKey
    );
    if (!fac) {
      fac = {
        id: nextFacId++,
        faculte: r.faculte.trim(),
        logo: '/assets/logo-uu.jpg',
      };
      next.facultes.push(fac);
    }

    // 2. Domaine
    const domKey = normalizeIdentityText(r.domaine);
    let dom = next.domaines.find(
      (d) => normalizeIdentityText(d.domaine) === domKey && d.idFaculte === fac!.id
    );
    if (!dom) {
      dom = {
        id: nextDomId++,
        domaine: r.domaine.trim(),
        idFaculte: fac.id,
      };
      next.domaines.push(dom);
    }

    // 3. Mention
    const menKey = normalizeIdentityText(r.mention);
    let men = next.mentions.find(
      (m) => normalizeIdentityText(m.mention) === menKey && m.idDomaine === dom!.id
    );
    if (!men) {
      men = {
        id: nextMenId++,
        mention: r.mention.trim(),
        idDomaine: dom.id,
      };
      next.mentions.push(men);
    }

    // 4. Niveau
    const nivKey = normalizeIdentityText(r.niveau);
    let niv = next.niveaux.find(
      (n) => normalizeIdentityText(n.niveau) === nivKey
    );
    if (!niv) {
      niv = {
        id: nextNivId++,
        niveau: r.niveau.trim(),
        grade: r.grade.trim() || 'Licence',
      };
      next.niveaux.push(niv);
    } else if (!niv.grade && r.grade.trim()) {
      niv.grade = r.grade.trim();
    }

    // 5. Annee universitaire
    const annKey = normalizeIdentityText(r.annee);
    let ann = next.annees.find(
      (a) => normalizeIdentityText(a.annee) === annKey
    );
    if (!ann) {
      ann = {
        id: nextAnnId++,
        annee: r.annee.trim(),
      };
      next.annees.push(ann);
    }

    // 6. Parcours (optional)
    let idParcours: number | null = null;
    if (r.parcours && r.parcours !== '— Aucun —') {
      const parKey = normalizeIdentityText(r.parcours);
      let par = next.parcours.find(
        (p) =>
          normalizeIdentityText(p.parcours) === parKey &&
          p.idMention === men!.id &&
          p.idNiveau === niv!.id
      );
      if (!par) {
        par = {
          id: nextParId++,
          parcours: r.parcours.trim(),
          idMention: men.id,
          idNiveau: niv.id,
        };
        next.parcours.push(par);
      }
      idParcours = par.id;
    }

    // 7. Etudiant & Inscription according to duplicate mode
    const candidate: StudentIdentityCandidate = {
      nom: r.nom,
      prenom: r.prenom,
      dateNaissance: r.dateNaissance,
      lieuNaissance: r.lieuNaissance,
      numeroCin: r.numeroCin,
      nomPere: r.nomPere,
      nomMere: r.nomMere,
      numInscriptions: r.numInscription ? [r.numInscription] : [],
    };
    const match =
      mode !== 'create_new'
        ? studentIndex.findMatch(candidate, { allowIdMatch: false })
        : null;
    const existingStudent = match ? studentById.get(match.record.key) : undefined;
    let studentId: number;
    let isDoubleFiliereRow = false;
    let isReinscriptionRow = false;

    if (existingStudent) {
      studentId = existingStudent.id;
      const existingSameFiliere = next.inscriptions.find(
        (i) =>
          i.idEtudiant === studentId &&
          i.idAnnee === ann!.id &&
          i.idMention === men!.id &&
          i.idNiveau === niv!.id &&
          (i.idParcours ?? null) === idParcours
      );
      const hasOtherFiliereSameYear = next.inscriptions.some(
        (i) => i.idEtudiant === studentId && i.idAnnee === ann!.id
      );

      // Enrichit automatiquement les champs vides (ex. CIN obtenu en L2, téléphone, e-mail)
      // sans écraser les données déjà enregistrées.
      backfillEmptyStudentFields(existingStudent, {
        dateNaissance: r.dateNaissance,
        lieuNaissance: r.lieuNaissance,
        telephone: r.telephone,
        adresse: r.adresse,
        email: r.email,
        numeroCin: r.numeroCin,
        dateCin: r.dateCin,
        lieuDelivrance: r.lieuDelivrance,
        nomPere: r.nomPere,
        nomMere: r.nomMere,
        photo: r.photo,
      });
      studentIndex.enrichRecord(studentId, candidate, ann.annee);

      if (mode === 'update_student') {
        if (r.photo) {
          existingStudent.photo = r.photo;
        }
        if (existingSameFiliere) {
          if (r.numInscription) existingSameFiliere.numInscription = r.numInscription;
          if (r.numInscriptionPedagogique)
            existingSameFiliere.numInscriptionPedagogique = r.numInscriptionPedagogique;
          if (r.reference) existingSameFiliere.reference = r.reference;
          updatedCount++;
          continue;
        }
      } else if (existingSameFiliere) {
        skippedCount++;
        continue;
      }

      if (hasOtherFiliereSameYear) {
        isDoubleFiliereRow = true;
      } else {
        isReinscriptionRow = true;
      }
    } else {
      const newEtudiant: Etudiant = {
        id: nextEtuId++,
        nom: r.nom,
        prenom: r.prenom,
        dateNaissance: r.dateNaissance,
        lieuNaissance: r.lieuNaissance,
        sexe: r.sexe,
        telephone: r.telephone,
        adresse: r.adresse,
        email: r.email,
        numeroCin: r.numeroCin,
        dateCin: r.dateCin,
        lieuDelivrance: r.lieuDelivrance,
        nationalite: normalizeNationalite(r.nationalite),
        nomPere: r.nomPere,
        nomMere: r.nomMere,
        ...(r.photo ? { photo: r.photo } : {}),
      };
      next.etudiants.push(newEtudiant);
      studentById.set(newEtudiant.id, newEtudiant);
      studentId = newEtudiant.id;
      if (mode !== 'create_new') {
        studentIndex.addRecord(
          newEtudiant.id,
          { ...candidate, id: newEtudiant.id },
          [ann.annee]
        );
      }
    }

    // 8. Inscription
    next.inscriptions.push({
      id: nextInsId++,
      idEtudiant: studentId,
      idNiveau: niv.id,
      idAnnee: ann.id,
      idMention: men.id,
      idParcours,
      numInscription: r.numInscription,
      numInscriptionPedagogique: r.numInscriptionPedagogique,
      reference: r.reference,
    });
    importedCount++;
    if (isDoubleFiliereRow) {
      doubleFiliereCount++;
    } else if (isReinscriptionRow) {
      reinscriptionCount++;
    }
  }

  return {
    nextDb: next,
    importedCount,
    reinscriptionCount,
    doubleFiliereCount,
    updatedCount,
    skippedCount,
    createdReferentials: {
      facultes: next.facultes.length - initialRefCounts.facultes,
      domaines: next.domaines.length - initialRefCounts.domaines,
      mentions: next.mentions.length - initialRefCounts.mentions,
      niveaux: next.niveaux.length - initialRefCounts.niveaux,
      parcours: next.parcours.length - initialRefCounts.parcours,
      annees: next.annees.length - initialRefCounts.annees,
    },
  };
}

export function verifyCertificateQuery(
  db: ScolariteDatabase,
  queryText: string
): EnrichedInscription[] {
  const trimmed = queryText.trim();
  if (!trimmed) return [];

  const all = enrichInscriptions(db);

  // URL de vérification (?ref=...)
  const urlRefMatch = trimmed.match(/[?&]ref=([^&\s]+)/i);
  if (urlRefMatch) {
    const refVal = decodeURIComponent(urlRefMatch[1]).trim().toLowerCase();
    const byUrlRef = all.filter(
      (r) =>
        r.reference.toLowerCase() === refVal ||
        r.numInscription.toLowerCase() === refVal ||
        String(r.idInscription) === refVal
    );
    if (byUrlRef.length > 0) return byUrlRef;
  }

  // Contenu QR multi-lignes
  const refMatch = trimmed.match(/R[ée]f[ée]rence\s*:\s*([^\n\r]+)/i);
  const matriculeMatch = trimmed.match(/Matricule\s*:\s*([^\n\r]+)/i);
  const nomMatch = trimmed.match(/(?:NOM|[ÉE]tudiant)\s*:\s*([^\n\r]+)/i);
  const anneeMatch = trimmed.match(/Ann[ée]e\s*:\s*([^\n\r]+)/i);

  const filterByAnnee = (matches: EnrichedInscription[]) => {
    if (!anneeMatch) return matches;
    const ann = anneeMatch[1].trim().toLowerCase();
    const exact = matches.filter((r) => r.annee.toLowerCase() === ann);
    return exact.length > 0 ? exact : matches;
  };

  if (refMatch) {
    const refVal = refMatch[1].trim().toLowerCase();
    if (refVal && refVal !== '—') {
      const byRef = all.filter(
        (r) =>
          r.reference.toLowerCase() === refVal ||
          r.numInscription.toLowerCase() === refVal ||
          String(r.idInscription) === refVal
      );
      if (byRef.length > 0) return filterByAnnee(byRef);
    }
  }

  if (matriculeMatch) {
    const matVal = matriculeMatch[1].trim().toLowerCase();
    if (matVal && matVal !== '—') {
      const byMat = all.filter(
        (r) =>
          r.numInscription.toLowerCase() === matVal ||
          r.reference.toLowerCase() === matVal
      );
      if (byMat.length > 0) return filterByAnnee(byMat);
    }
  }

  if (nomMatch) {
    const targetNom = nomMatch[1].trim().toLowerCase();
    const byName = all.filter(
      (r) => `${r.nom} ${r.prenom}`.trim().toLowerCase() === targetNom
    );
    if (byName.length > 0) return filterByAnnee(byName);
  }

  // Handle #idEtudiant / #idInscription format
  const idMatch = trimmed.match(/^#?(\d+)\s*\/\s*#?(\d+)$/);
  if (idMatch) {
    const etuId = Number(idMatch[1]);
    const insId = Number(idMatch[2]);
    return all.filter((r) => r.idEtudiant === etuId && r.idInscription === insId);
  }

  const q = trimmed.toLowerCase();
  const qNoSpaces = q.replace(/\s+/g, '');
  return all.filter((r) => {
    if (r.reference.toLowerCase() === q) return true;
    if (r.numInscription.toLowerCase() === q) return true;
    if (r.numInscriptionPedagogique && r.numInscriptionPedagogique.toLowerCase() === q) return true;
    if (normalizeCin(r.numeroCin).toLowerCase() === qNoSpaces && qNoSpaces.length >= 6) return true;
    if (String(r.idInscription) === q) return true;
    const fullName = `${r.nom} ${r.prenom}`.toLowerCase();
    return fullName.includes(q);
  });
}

export function downloadExcelTemplate(): void {
  const sampleRows = [
    {
      Photo: '',
      'N° de référence': '250001',
      'N° inscription pédagogique': 'PED-2025-0001',
      'N° inscription administrative': '000001',
      Nom: 'RAKOTO',
      Prénom: 'Jean',
      'Date de naissance': '15/03/2004',
      'Lieu de naissance': 'Toliara',
      Sexe: 'M',
      CIN: '501011012345',
      'Date de délivrance': '20/05/2022',
      'Lieu de délivrance': 'Toliara I',
      Téléphone: '034 12 345 67',
      'Adresse exacte': 'Lot II A 14, Tsianengea, Toliara',
      'E-mail': 'jean.rakoto@univ-toliara.mg',
      'Nom de Père': 'RAKOTO Paul',
      'Nom de Mère': 'RASOA Marie',
      'Faculté/Institut': 'FACULTE DROIT ECONOMIE GESTION SOCIOLOGIE',
      Domaine: 'Sciences de la Société',
      Mention: 'DROIT',
      Parcours: 'Droit Public',
      Grade: 'Licence',
      Niveau: 'L1',
      'Année Universitaire': '2025-2026',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  ws['!cols'] = [{ wch: 11 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Modele_Import');
  XLSX.writeFile(wb, 'Modele_Importation_Scolarite_Uu.xlsx');
}

export function exportDatabaseJson(db: ScolariteDatabase): void {
  const payload = JSON.stringify(db, null, 2);
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `Sauvegarde_Scolarite_Uu_${stamp}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function importDatabaseJson(rawText: string): ScolariteDatabase {
  const parsed = JSON.parse(rawText) as Partial<ScolariteDatabase>;
  const requiredKeys: (keyof ScolariteDatabase)[] = [
    'annees',
    'facultes',
    'domaines',
    'mentions',
    'niveaux',
    'parcours',
    'etudiants',
    'inscriptions',
  ];
  for (const key of requiredKeys) {
    if (!parsed || !Array.isArray(parsed[key])) {
      throw new Error(`Structure JSON invalide : table "${key}" manquante.`);
    }
  }
  return stripLegacyCertificateFields(parsed as ScolariteDatabase);
}

export {
  buildAcademicYearBackupFilename,
  detectSqlBackupMetadata,
  downloadSqlFile,
  exportDatabaseSql,
  importDatabaseSql,
  serializeDatabaseToSql,
} from './sqlBackup';

export {
  analyzeSqlImport,
  applySqlImport,
  buildAcademicYearBackup,
  deleteAcademicYear,
  extractAcademicYearDatabase,
  getAcademicYearSummary,
  listAcademicYearSummaries,
  mergeAcademicYearBackup,
  restoreAcademicYearSql,
} from './yearBackup';
export type {
  AcademicYearBackupPayload,
  AcademicYearDeletionResult,
  AcademicYearRestoreResult,
  AcademicYearSummary,
  SqlImportApplyResult,
  SqlImportMode,
  SqlImportPreview,
  SqlMatchedStudentPreview,
} from './yearBackup';

/**
 * Retourne les identifiants des nouvelles inscriptions ajoutées entre `prevDb`
 * et `nextDb` (dans leur ordre d'apparition).
 */
export function findAddedInscriptionIds(
  prevDb: ScolariteDatabase,
  nextDb: ScolariteDatabase
): number[] {
  const prevIds = new Set(prevDb.inscriptions.map((ins) => ins.id));
  return nextDb.inscriptions
    .filter((ins) => !prevIds.has(ins.id))
    .map((ins) => ins.id);
}

/**
 * Conserve toutes les sélections déjà actives (dans leur ordre exact) et y
 * ajoute les inscriptions nouvellement ouvertes ou ajoutées.
 */
export function mergeSelectedInscriptionIds(
  previousSelectedIds: Iterable<number>,
  idsToAdd: Iterable<number>
): Set<number> {
  const next = new Set<number>(previousSelectedIds);
  for (const id of idsToAdd) {
    if (Number.isFinite(id) && id > 0) {
      next.add(id);
    }
  }
  return next;
}

/**
 * Sépare les inscriptions cochées (épinglées en tête dans leur ordre exact de
 * sélection, même lorsqu'elles ne correspondent pas à la recherche/filtre en
 * cours) et les résultats filtrés non sélectionnés (sans doublons).
 */
export function splitPinnedAndUnselectedInscriptions(
  allInscriptions: EnrichedInscription[],
  filteredInscriptions: EnrichedInscription[],
  selectedIds: Iterable<number>
): {
  pinnedSelectedRows: EnrichedInscription[];
  unselectedFilteredRows: EnrichedInscription[];
} {
  const byId = new Map<number, EnrichedInscription>();
  for (const row of allInscriptions) {
    byId.set(row.idInscription, row);
  }
  const selectedSet = new Set<number>();
  const pinnedSelectedRows: EnrichedInscription[] = [];
  for (const id of selectedIds) {
    if (selectedSet.has(id)) continue;
    const row = byId.get(id);
    if (row) {
      selectedSet.add(id);
      pinnedSelectedRows.push(row);
    }
  }
  const unselectedFilteredRows = filteredInscriptions.filter(
    (row) => !selectedSet.has(row.idInscription)
  );
  return { pinnedSelectedRows, unselectedFilteredRows };
}

export {
  consolidateMultiYearDuplicates,
  formatMatchReasonLabel,
} from './studentDeduplication';
export type {
  MultiYearConsolidationResult,
  StudentMatchReason,
} from './studentDeduplication';

export {
  buildStudentsExcelBuffer,
  extractExcelSheetPhotos,
} from './excelPhotoHelper';

export {
  SERVER_HEARTBEAT_TIMEOUT_MS,
  SERVER_MONITOR_INTERVAL_MS,
  checkWampServerConnection,
  clearLegacyBrowserDbCache,
  createBlankDatabase,
  describeRemoteDbDiff,
  detectSingleStudentPhotoChange,
  fetchWampBootstrap,
  fetchWampRevision,
  isWampMySqlMode,
  probeWampServerAvailability,
  resolveWampApiUrls,
  saveWampSetting,
  saveWampStudentPhoto,
  setWampMySqlModeOverride,
  syncWampDatabase,
} from './wampMySqlClient';
export type {
  WampBootstrapPayload,
  WampBootstrapSettings,
  WampMySqlServerInfo,
  WampServerProbeResult,
  WampSettingKey,
  WampSyncResult,
} from './wampMySqlClient';

