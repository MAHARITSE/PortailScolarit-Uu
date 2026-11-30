import {
  CertificateSettings,
  DocumentTemplates,
  ScolariteDatabase,
} from '../types/scolarite';

declare const __WAMP_MYSQL_MODE__: boolean | undefined;

const LEGACY_DB_STORAGE_KEY = 'portail_scolarite_uu_db_v1';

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

/**
 * Permet aux tests unitaires de simuler le mode WAMP MySQL forcé sans
 * recompiler le bundle. Passer `null` rétablit la valeur compilée par Vite.
 */
export function setWampMySqlModeOverride(value: boolean | null): void {
  modeOverride = value;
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
  init: RequestInit
): Promise<JsonFetchOutcome> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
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
}

function buildDiagnosticError(outcome: JsonFetchOutcome): string {
  if (outcome.data && typeof outcome.data.error === 'string' && outcome.data.error.trim()) {
    return outcome.data.error.trim();
  }
  const snippet = outcome.rawText.trimStart();
  if (snippet.startsWith('<?php')) {
    return "PHP n'est pas exécuté par le serveur web : ouvrez l'application via Apache (WampServer), par exemple http://localhost/portail-scolarite/ et non en double-cliquant sur index.html.";
  }
  if (outcome.status === 404) {
    return "API PHP introuvable (HTTP 404). Vérifiez que le dossier deploy/wamp/api/ a bien été copié dans votre dossier WAMP.";
  }
  return `Erreur serveur MySQL / API PHP (HTTP ${outcome.status}). Vérifiez que Apache et MySQL sont démarrés dans WampServer.`;
}

async function requestWampApi(
  route: string,
  init: RequestInit
): Promise<Record<string, unknown>> {
  const [primaryUrl, fallbackUrl] = resolveWampApiUrls(route);
  let outcome: JsonFetchOutcome;
  try {
    outcome = await fetchJsonOnce(primaryUrl, init);
  } catch (err) {
    throw new Error(
      `Impossible de joindre l'API WAMP / MySQL (${
        err instanceof Error ? err.message : 'erreur réseau'
      }). Vérifiez qu'Apache et MySQL sont actifs dans WampServer.`
    );
  }

  // Si mod_rewrite est désactivé sur Apache, la route propre renvoie 404 HTML :
  // on retente automatiquement sur api/index.php?route=...
  if (outcome.status === 404 && !outcome.data) {
    try {
      outcome = await fetchJsonOnce(fallbackUrl, init);
    } catch (err) {
      throw new Error(
        `Impossible de joindre l'API WAMP / MySQL (${
          err instanceof Error ? err.message : 'erreur réseau'
        }).`
      );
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
    throw new Error(
      `Moteur SQL incompatible détecté (« ${engine || 'inconnu'} ${version} »). La partie WAMP force l'utilisation du serveur MySQL.`
    );
  }

  return {
    engine: 'MySQL',
    version,
    host: String(meta.host ?? '127.0.0.1'),
    port: String(meta.port ?? '3306'),
    database: String(meta.database ?? 'portail_scolarite'),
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
 * Interroge l'empreinte légère de révision MySQL (`GET /api/version`, < 1 ms)
 * afin de détecter automatiquement les changements effectués depuis un autre
 * poste ou téléphone sur le réseau local sans recharger manuellement la page.
 */
export async function fetchWampRevision(): Promise<string> {
  const data = await requestWampApi('/api/version', { method: 'GET' });
  return typeof data.revision === 'string' ? data.revision : '';
}

/**
 * Enregistre ou supprime uniquement la photo d'un étudiant dans MySQL
 * (`POST` / `DELETE /api/students/{id}/photo`) sans réécrire toute la base.
 * Idéal sur téléphone mobile (envoi ultra-rapide de ~20-50 Ko, aucun conflit
 * avec les modifications simultanées faites sur un ordinateur).
 */
export async function saveWampStudentPhoto(
  studentId: number,
  dataUrl: string
): Promise<WampSyncResult> {
  const cleaned = dataUrl.trim();
  try {
    const data = cleaned
      ? await requestWampApi(`/api/students/${studentId}/photo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl: cleaned }),
        })
      : await requestWampApi(`/api/students/${studentId}/photo`, {
          method: 'DELETE',
        });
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
          : "Erreur lors de l'enregistrement de la photo dans MySQL.",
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
        ? 'Nouvelle photo reçue et affichée automatiquement depuis MySQL.'
        : `${addedPhotos} nouvelles photos reçues automatiquement depuis MySQL.`;
    }
    if (removedPhotos > 0 && addedPhotos === 0 && changedPhotos === 0) {
      return 'Suppression de photo synchronisée automatiquement depuis MySQL.';
    }
    return 'Photo d’identité mise à jour automatiquement depuis MySQL.';
  }

  return 'Données actualisées automatiquement depuis MySQL.';
}

/**
 * Enregistre de manière transactionnelle la base complète dans MySQL (WAMP).
 */
export async function syncWampDatabase(
  database: ScolariteDatabase
): Promise<WampSyncResult> {
  try {
    const data = await requestWampApi('/api/database', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ database }),
    });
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
          : 'Erreur lors de la synchronisation avec le serveur MySQL.',
    };
  }
}

/**
 * Enregistre un réglage applicatif (année active, certificats, modèles) dans
 * la table MySQL `app_setting`.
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
  } catch (err) {
    console.error(`Impossible d'enregistrer le réglage MySQL (${key}) :`, err);
  }
}
