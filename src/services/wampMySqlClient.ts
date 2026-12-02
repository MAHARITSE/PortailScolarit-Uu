import {
  CertificateSettings,
  DocumentTemplates,
  ScolariteDatabase,
} from '../types/scolarite';

declare const __WAMP_MYSQL_MODE__: boolean | undefined;

const LEGACY_DB_STORAGE_KEY = 'portail_scolarite_uu_db_v1';

/** Intervalle de surveillance continue de la connexion serveur (ms). */
export const SERVER_MONITOR_INTERVAL_MS = 3000;
/** Délai maximal d'attente pour une sonde de disponibilité serveur (ms). */
export const SERVER_HEARTBEAT_TIMEOUT_MS = 4000;
const SERVER_BOOTSTRAP_TIMEOUT_MS = 10000;
const SERVER_WRITE_TIMEOUT_MS = 15000;

export interface WampServerProbeResult {
  ok: boolean;
  revision?: string;
}

export interface WampMySqlServerInfo {
  engine: string;
  version: string;
  host: string;
  port: string;
  database: string;
  configSource?: string;
}

export interface WampBootstrapSettings {
  activeAnnee?: string;
  certificateSettings?: Partial<CertificateSettings>;
  documentTemplates?: Partial<DocumentTemplates>;
}

export interface WampBootstrapPayload {
  database: ScolariteDatabase;
  server: WampMySqlServerInfo;
  settings: WampBootstrapSettings;
  revision?: string;
}

export interface WampSyncResult {
  ok: boolean;
  error?: string;
  server?: WampMySqlServerInfo;
  revision?: string;
}

export type WampSettingKey =
  | 'active_annee'
  | 'certificate_settings'
  | 'document_templates';

let modeOverride: boolean | null = null;
let preferFallbackWampRoute = false;
const pendingSettingTimers = new Map<
  WampSettingKey,
  ReturnType<typeof globalThis.setTimeout>
>();

/**
 * Permet aux tests unitaires de simuler le mode WAMP MySQL forcé sans
 * recompiler le bundle. Passer `null` rétablit la valeur compilée par Vite.
 */
export function setWampMySqlModeOverride(value: boolean | null): void {
  modeOverride = value;
  preferFallbackWampRoute = false;
  for (const timer of pendingSettingTimers.values()) {
    globalThis.clearTimeout(timer);
  }
  pendingSettingTimers.clear();
}

/**
 * Indique si le portail s'exécute dans le paquet WAMP (build `deploy/wamp/`).
 * En mode WAMP, MySQL est l'unique source de données (aucun repli vers
 * `localStorage` ni vers le jeu de démonstration de 727 étudiants).
 */
export function isWampMySqlMode(): boolean {
  if (modeOverride !== null) {
    return modeOverride;
  }
  return typeof __WAMP_MYSQL_MODE__ !== 'undefined' && __WAMP_MYSQL_MODE__ === true;
}

/** Base vide en mémoire (0 étudiant, 0 inscription) sans écriture localStorage. */
export function createBlankDatabase(): ScolariteDatabase {
  return {
    annees: [],
    facultes: [],
    domaines: [],
    mentions: [],
    niveaux: [],
    parcours: [],
    etudiants: [],
    inscriptions: [],
  };
}

/** Supprime un éventuel ancien cache localStorage (727 étudiants démo) en mode WAMP. */
export function clearLegacyBrowserDbCache(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LEGACY_DB_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Calcule les URLs d'appel vers l'API PHP WAMP :
 *  1. Route propre via .htaccess (`./api/...`)
 *  2. Repli direct sans mod_rewrite (`./api/index.php?route=/api/...`)
 */
export function resolveWampApiUrls(route: string): [string, string] {
  const normalized = route.startsWith('/api')
    ? route
    : `/api/${route.replace(/^\/+/, '')}`;
  const cleanRel = `.${normalized}`;
  const fallbackRel = `./api/index.php?route=${encodeURIComponent(normalized)}`;

  if (typeof document !== 'undefined' && document.baseURI) {
    try {
      return [
        new URL(cleanRel, document.baseURI).toString(),
        new URL(fallbackRel, document.baseURI).toString(),
      ];
    } catch {
      // ignore invalid baseURI in test environments
    }
  }
  return [cleanRel, fallbackRel];
}

interface JsonFetchOutcome {
  ok: boolean;
  status: number;
  data: Record<string, unknown> | null;
  rawText: string;
}

async function fetchJsonOnce(
  url: string,
  init: RequestInit,
  timeoutMs = SERVER_BOOTSTRAP_TIMEOUT_MS
): Promise<JsonFetchOutcome> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Connexion réseau indisponible.');
  }

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && timeoutMs > 0
      ? globalThis.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const response = await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: controller ? controller.signal : init.signal,
      headers: {
        Accept: 'application/json',
        ...(init.headers ?? {}),
      },
    });
    const rawText = await response.text();
    let data: Record<string, unknown> | null = null;
    if (rawText.trim() !== '') {
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      } catch {
        data = null;
      }
    }
    return { ok: response.ok, status: response.status, data, rawText };
  } finally {
    if (timeoutId !== null) {
      globalThis.clearTimeout(timeoutId);
    }
  }
}

function buildDiagnosticError(outcome: JsonFetchOutcome): string {
  if (outcome.data && typeof outcome.data.error === 'string' && outcome.data.error.trim()) {
    return outcome.data.error.trim();
  }
  if (outcome.status === 404) {
    return 'Service de données introuvable.';
  }
  return 'Service de données temporairement indisponible.';
}

async function requestWampApi(
  route: string,
  init: RequestInit,
  timeoutMs = SERVER_BOOTSTRAP_TIMEOUT_MS
): Promise<Record<string, unknown>> {
  const [primaryUrl, fallbackUrl] = resolveWampApiUrls(route);
  let outcome: JsonFetchOutcome;

  if (preferFallbackWampRoute) {
    try {
      outcome = await fetchJsonOnce(fallbackUrl, init, timeoutMs);
    } catch {
      throw new Error('Impossible de joindre le service de données.');
    }
  } else {
    try {
      outcome = await fetchJsonOnce(primaryUrl, init, timeoutMs);
    } catch {
      throw new Error('Impossible de joindre le service de données.');
    }

    // Repli automatique vers la route directe si la réécriture d'URL est désactivée,
    // puis mémorisation pour éviter un 404 inutile à chaque requête suivante.
    if (outcome.status === 404 && !outcome.data) {
      try {
        outcome = await fetchJsonOnce(fallbackUrl, init, timeoutMs);
        if (outcome.ok && outcome.data) {
          preferFallbackWampRoute = true;
        }
      } catch {
        throw new Error('Impossible de joindre le service de données.');
      }
    }
  }

  if (!outcome.ok || !outcome.data) {
    throw new Error(buildDiagnosticError(outcome));
  }

  return outcome.data;
}

function parseServerMeta(raw: unknown): WampMySqlServerInfo {
  const meta =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const engine = String(meta.engine ?? '');
  const version = String(meta.version ?? '');

  if (
    engine.toLowerCase() !== 'mysql' ||
    version.toLowerCase().includes('mariadb')
  ) {
    throw new Error('Configuration du serveur de données incompatible.');
  }

  return {
    engine: 'MySQL',
    version,
    host: String(meta.host ?? ''),
    port: String(meta.port ?? ''),
    database: String(meta.database ?? ''),
    configSource:
      typeof meta.configSource === 'string' ? meta.configSource : undefined,
  };
}

/**
 * Charge l'intégralité de la base depuis MySQL (WAMP).
 * Vérifie strictement que le serveur est bien MySQL et ne retombe jamais sur
 * le jeu de démonstration (727 étudiants).
 */
export async function fetchWampBootstrap(): Promise<WampBootstrapPayload> {
  const data = await requestWampApi('/api/bootstrap', { method: 'GET' });
  const server = parseServerMeta(data._meta);

  const database: ScolariteDatabase = {
    annees: Array.isArray(data.annees) ? data.annees : [],
    facultes: Array.isArray(data.facultes) ? data.facultes : [],
    domaines: Array.isArray(data.domaines) ? data.domaines : [],
    mentions: Array.isArray(data.mentions) ? data.mentions : [],
    niveaux: Array.isArray(data.niveaux) ? data.niveaux : [],
    parcours: Array.isArray(data.parcours) ? data.parcours : [],
    etudiants: Array.isArray(data.etudiants) ? data.etudiants : [],
    inscriptions: Array.isArray(data.inscriptions) ? data.inscriptions : [],
  };

  const rawSettings =
    data.settings && typeof data.settings === 'object'
      ? (data.settings as WampBootstrapSettings)
      : {};

  return {
    database,
    server,
    settings: rawSettings,
    revision: typeof data.revision === 'string' ? data.revision : undefined,
  };
}

/**
 * Interroge l'empreinte légère de révision (`GET /api/version`, < 1 ms)
 * afin de détecter automatiquement les changements effectués depuis un autre
 * poste ou téléphone sur le réseau local et vérifier que le serveur répond.
 */
export async function fetchWampRevision(
  timeoutMs = SERVER_HEARTBEAT_TIMEOUT_MS
): Promise<string> {
  const data = await requestWampApi('/api/version', { method: 'GET' }, timeoutMs);
  if (data.ok !== true || typeof data.revision !== 'string') {
    throw new Error('Réponse de disponibilité serveur invalide.');
  }
  return data.revision;
}

/**
 * Sonde unique vérifiant que la partie serveur et la base de données répondent.
 * Ne lève jamais d'exception : renvoie `{ ok: true, revision }` ou `{ ok: false }`.
 */
export async function checkWampServerConnection(
  timeoutMs = SERVER_HEARTBEAT_TIMEOUT_MS
): Promise<WampServerProbeResult> {
  try {
    const revision = await fetchWampRevision(timeoutMs);
    return { ok: true, revision };
  } catch {
    return { ok: false };
  }
}

/**
 * Sonde de disponibilité tolérant un bref micro-aléa réseau (1 nouvelle tentative
 * rapide) mais verrouillant immédiatement si le navigateur est hors-ligne ou si
 * le serveur reste injoignable.
 */
export async function probeWampServerAvailability(options?: {
  retries?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
}): Promise<WampServerProbeResult> {
  const retries = options?.retries ?? 1;
  const retryDelayMs = options?.retryDelayMs ?? 600;
  const timeoutMs = options?.timeoutMs ?? SERVER_HEARTBEAT_TIMEOUT_MS;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false };
    }
    const res = await checkWampServerConnection(timeoutMs);
    if (res.ok) {
      return res;
    }
    if (attempt < retries && retryDelayMs > 0) {
      await new Promise<void>((resolve) =>
        globalThis.setTimeout(resolve, retryDelayMs)
      );
    }
  }
  return { ok: false };
}

/**
 * Enregistre ou supprime uniquement la photo d'un étudiant
 * (`POST` / `DELETE /api/students/{id}/photo`) sans réécrire toute la base.
 */
export async function saveWampStudentPhoto(
  studentId: number,
  dataUrl: string
): Promise<WampSyncResult> {
  const cleaned = dataUrl.trim();
  try {
    const data = cleaned
      ? await requestWampApi(
          `/api/students/${studentId}/photo`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dataUrl: cleaned }),
          },
          SERVER_WRITE_TIMEOUT_MS
        )
      : await requestWampApi(
          `/api/students/${studentId}/photo`,
          {
            method: 'DELETE',
          },
          SERVER_WRITE_TIMEOUT_MS
        );
    const server = data._meta ? parseServerMeta(data._meta) : undefined;
    return {
      ok: true,
      server,
      revision: typeof data.revision === 'string' ? data.revision : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Erreur lors de l'enregistrement de la photo.",
    };
  }
}

/**
 * Détecte si la transition `prevDb -> nextDb` ne modifie que la photo d'un seul
 * étudiant (ex. ajout/prise de photo depuis un téléphone ou la fiche étudiant).
 * Permet d'emprunter l'endpoint dédié `/api/students/{id}/photo`.
 */
export function detectSingleStudentPhotoChange(
  prevDb: ScolariteDatabase,
  nextDb: ScolariteDatabase
): { studentId: number; photo: string } | null {
  if (
    prevDb.annees !== nextDb.annees ||
    prevDb.facultes !== nextDb.facultes ||
    prevDb.domaines !== nextDb.domaines ||
    prevDb.mentions !== nextDb.mentions ||
    prevDb.niveaux !== nextDb.niveaux ||
    prevDb.parcours !== nextDb.parcours ||
    prevDb.inscriptions !== nextDb.inscriptions ||
    prevDb.etudiants.length !== nextDb.etudiants.length
  ) {
    return null;
  }

  let changed: { studentId: number; photo: string } | null = null;
  for (let i = 0; i < prevDb.etudiants.length; i++) {
    const a = prevDb.etudiants[i];
    const b = nextDb.etudiants[i];
    if (a === b) continue;
    if (
      a.id !== b.id ||
      a.nom !== b.nom ||
      a.prenom !== b.prenom ||
      a.dateNaissance !== b.dateNaissance ||
      a.lieuNaissance !== b.lieuNaissance ||
      a.sexe !== b.sexe ||
      a.telephone !== b.telephone ||
      a.adresse !== b.adresse ||
      a.email !== b.email ||
      a.numeroCin !== b.numeroCin ||
      a.dateCin !== b.dateCin ||
      a.lieuDelivrance !== b.lieuDelivrance ||
      a.nationalite !== b.nationalite ||
      a.nomPere !== b.nomPere ||
      a.nomMere !== b.nomMere
    ) {
      return null;
    }
    const prevPhoto = a.photo ?? '';
    const nextPhoto = b.photo ?? '';
    if (prevPhoto !== nextPhoto) {
      if (changed !== null) return null;
      changed = { studentId: b.id, photo: nextPhoto };
    }
  }

  return changed;
}

/**
 * Construit un court message informatif décrivant une mise à jour reçue depuis
 * un autre poste / téléphone via la synchronisation automatique MySQL.
 */
export function describeRemoteDbDiff(
  prevDb: ScolariteDatabase,
  nextDb: ScolariteDatabase
): string {
  const prevPhotos = new Map<number, string>();
  for (const e of prevDb.etudiants) {
    prevPhotos.set(e.id, e.photo ?? '');
  }
  let addedPhotos = 0;
  let changedPhotos = 0;
  let removedPhotos = 0;
  for (const e of nextDb.etudiants) {
    const before = prevPhotos.get(e.id) ?? '';
    const after = e.photo ?? '';
    if (!before && after) addedPhotos++;
    else if (before && !after) removedPhotos++;
    else if (before !== after) changedPhotos++;
  }

  const sameCounts =
    prevDb.etudiants.length === nextDb.etudiants.length &&
    prevDb.inscriptions.length === nextDb.inscriptions.length &&
    prevDb.facultes.length === nextDb.facultes.length &&
    prevDb.mentions.length === nextDb.mentions.length &&
    prevDb.parcours.length === nextDb.parcours.length &&
    prevDb.annees.length === nextDb.annees.length;

  const totalPhotoDiffs = addedPhotos + changedPhotos + removedPhotos;
  if (sameCounts && totalPhotoDiffs > 0) {
    if (addedPhotos > 0 && changedPhotos === 0 && removedPhotos === 0) {
      return addedPhotos === 1
        ? 'Nouvelle photo reçue et affichée automatiquement.'
        : `${addedPhotos} nouvelles photos reçues automatiquement.`;
    }
    if (removedPhotos > 0 && addedPhotos === 0 && changedPhotos === 0) {
      return 'Suppression de photo synchronisée automatiquement.';
    }
    return 'Photo d’identité mise à jour automatiquement.';
  }

  return 'Données actualisées automatiquement.';
}

/**
 * Enregistre de manière transactionnelle la base complète sur le serveur.
 */
export async function syncWampDatabase(
  database: ScolariteDatabase
): Promise<WampSyncResult> {
  try {
    const data = await requestWampApi(
      '/api/database',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ database }),
      },
      SERVER_WRITE_TIMEOUT_MS
    );
    const server = data._meta ? parseServerMeta(data._meta) : undefined;
    return {
      ok: true,
      server,
      revision: typeof data.revision === 'string' ? data.revision : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Erreur lors de la synchronisation des données.',
    };
  }
}

/**
 * Enregistre un réglage applicatif (année active, certificats, modèles).
 */
export async function saveWampSetting(
  key: WampSettingKey,
  value: unknown
): Promise<void> {
  try {
    await requestWampApi(`/api/settings/${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });
  } catch {
    // Persistance silencieuse des réglages
  }
}

/**
 * Regroupe (debounce) les envois rapides d'un même réglage applicatif afin
 * d'éviter d'envoyer des dizaines de requêtes POST/sec lors d'un glisser-déposer
 * ou d'une saisie continue dans le studio de modèles.
 */
export function scheduleWampSettingSave(
  key: WampSettingKey,
  value: unknown,
  delayMs = 400
): void {
  const existing = pendingSettingTimers.get(key);
  if (existing !== undefined) {
    globalThis.clearTimeout(existing);
  }
  const timer = globalThis.setTimeout(() => {
    pendingSettingTimers.delete(key);
    void saveWampSetting(key, value);
  }, delayMs);
  pendingSettingTimers.set(key, timer);
}
