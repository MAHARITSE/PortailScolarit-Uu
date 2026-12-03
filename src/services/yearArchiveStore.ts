import { ScolariteDatabase } from '../types/scolarite';
import { serializeDatabaseToSql } from './sqlBackup';

export type BackupArchiveScope = 'year' | 'full';
export type BackupArchiveKind =
  | 'year-manual'
  | 'year-delete'
  | 'pre-import-excel'
  | 'pre-import-sql';

export interface YearBackupArchive {
  id: string;
  annee: string;
  createdAt: string; // ISO timestamp
  etudiantsCount: number;
  inscriptionsCount: number;
  fileName: string;
  sizeKB: number;
  sql: string;
  /** 'full' = instantané complet (ex. avant importation Excel/SQL), 'year' = sauvegarde d'une seule année */
  scope?: BackupArchiveScope;
  /** Origine de la sauvegarde */
  kind?: BackupArchiveKind;
  /** Fichier ou contexte ayant déclenché la sauvegarde automatique */
  sourceLabel?: string;
}

const IDB_NAME = 'portail_scolarite_uu_archives_v1';
const IDB_VERSION = 1;
const STORE_NAME = 'year_backups';
export const MAX_AUTO_PRE_IMPORT_ARCHIVES = 20;

function openArchiveDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function createYearArchiveId(annee: string, now = new Date()): string {
  const safeAnnee = annee.replace(/[^A-Za-z0-9_-]+/g, '_') || 'annee';
  const rand = Math.random().toString(36).slice(2, 8);
  return `${safeAnnee}_${now.getTime()}_${rand}`;
}

export function isPreImportArchive(archive: YearBackupArchive): boolean {
  return (
    archive.scope === 'full' ||
    archive.kind === 'pre-import-excel' ||
    archive.kind === 'pre-import-sql'
  );
}

/**
 * Construit un instantané SQL complet de la base courante avant une importation
 * Excel ou SQL afin de permettre une restauration rapide en un clic.
 */
export function buildPreImportBackupArchive(
  db: ScolariteDatabase,
  options: {
    kind: 'pre-import-excel' | 'pre-import-sql';
    sourceFileName?: string;
    anneeActive?: string;
    now?: Date;
  }
): YearBackupArchive {
  const now = options.now ?? new Date();
  const anneeLabel =
    options.anneeActive?.trim() ||
    (db.annees.length > 0 ? db.annees[db.annees.length - 1].annee : 'Base complète');
  const sql = serializeDatabaseToSql(db, {
    generatedAt: now,
    scope: 'full',
    anneeLabel,
  });

  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');

  const typeTag = options.kind === 'pre-import-excel' ? 'excel' : 'sql';
  const sizeKB = Math.max(
    1,
    Math.round((new TextEncoder().encode(sql).byteLength / 1024) * 10) / 10
  );

  return {
    id: createYearArchiveId(`auto_${typeTag}`, now),
    annee: anneeLabel,
    createdAt: now.toISOString(),
    etudiantsCount: db.etudiants.length,
    inscriptionsCount: db.inscriptions.length,
    fileName: `auto-avant-import-${typeTag}-${stamp}.sql`,
    sizeKB,
    sql,
    scope: 'full',
    kind: options.kind,
    sourceLabel: options.sourceFileName?.trim() || undefined,
  };
}

/**
 * Enregistre en arrière-plan un instantané complet de la base avant une
 * importation Excel ou SQL dans les archives restaurables du navigateur.
 */
export async function createAndSavePreImportBackup(
  db: ScolariteDatabase,
  options: {
    kind: 'pre-import-excel' | 'pre-import-sql';
    sourceFileName?: string;
    anneeActive?: string;
    now?: Date;
  }
): Promise<YearBackupArchive | null> {
  try {
    const archive = buildPreImportBackupArchive(db, options);
    const saved = await saveYearBackupArchive(archive);
    return saved ? archive : null;
  } catch {
    return null;
  }
}

export async function listYearBackupArchives(): Promise<YearBackupArchive[]> {
  const db = await openArchiveDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = Array.isArray(req.result)
          ? (req.result as YearBackupArchive[])
          : [];
        items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        resolve(items);
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
      tx.onabort = () => db.close();
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function saveYearBackupArchive(
  archive: YearBackupArchive
): Promise<boolean> {
  const db = await openArchiveDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(archive);

      // Conserve au maximum MAX_AUTO_PRE_IMPORT_ARCHIVES sauvegardes automatiques
      // pré-import (sans jamais toucher aux archives manuelles ou de suppression d'année).
      if (isPreImportArchive(archive)) {
        const allReq = store.getAll();
        allReq.onsuccess = () => {
          const items = Array.isArray(allReq.result)
            ? (allReq.result as YearBackupArchive[])
            : [];
          const autoItems = items
            .filter((item) => isPreImportArchive(item))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          if (autoItems.length > MAX_AUTO_PRE_IMPORT_ARCHIVES) {
            for (const stale of autoItems.slice(MAX_AUTO_PRE_IMPORT_ARCHIVES)) {
              store.delete(stale.id);
            }
          }
        };
      }

      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function deleteYearBackupArchive(id: string): Promise<boolean> {
  const db = await openArchiveDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}
