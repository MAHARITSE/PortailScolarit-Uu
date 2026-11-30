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
}

export interface WampSyncResult {
  ok: boolean;
  error?: string;
  server?: WampMySqlServerInfo;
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
  };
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
    return { ok: true, server };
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
