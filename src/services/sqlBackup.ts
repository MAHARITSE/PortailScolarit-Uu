import {
  AnneeUniversitaire,
  Domaine,
  Etudiant,
  Faculte,
  Inscription,
  Mention,
  Niveau,
  Parcours,
  ScolariteDatabase,
} from '../types/scolarite';

// =====================================================================
//  Utilitaires binaires / encodage (browser + Node)
// =====================================================================

const HEX_TABLE: string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0').toUpperCase()
);

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToHexLiteral(bytes: Uint8Array): string {
  const parts = new Array<string>(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    parts[i] = HEX_TABLE[bytes[i]];
  }
  return `0x${parts.join('')}`;
}

function hexToBytes(rawHex: string): Uint8Array {
  const clean = rawHex.replace(/^0x/i, '').replace(/\s+/g, '');
  const padded = clean.length % 2 === 1 ? `0${clean}` : clean;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
    out[i] = Number.isNaN(byte) ? 0 : byte;
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x2000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

function binaryStringToBytes(raw: string): Uint8Array {
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i) & 0xff;
  }
  return out;
}

function parseDataUrlPhoto(
  photo?: string
): { contentType: string; bytes: Uint8Array } | null {
  if (!photo) return null;
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(photo.trim());
  if (!match) return null;
  try {
    const bytes = base64ToBytes(match[2]);
    if (bytes.length === 0) return null;
    return {
      contentType: match[1].toLowerCase(),
      bytes,
    };
  } catch {
    return null;
  }
}

// =====================================================================
//  Échappement & formatage SQL MySQL 8 / MariaDB
// =====================================================================

function sqlString(value: string): string {
  let escaped = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    switch (ch) {
      case '\0':
        escaped += '\\0';
        break;
      case '\\':
        escaped += '\\\\';
        break;
      case "'":
        escaped += "\\'";
        break;
      case '\r':
        escaped += '\\r';
        break;
      case '\n':
        escaped += '\\n';
        break;
      case '\u001a':
        escaped += '\\Z';
        break;
      default:
        escaped += ch;
    }
  }
  return `'${escaped}'`;
}

function sqlNullableString(value: string | null | undefined): string {
  if (value === undefined || value === null || value === '') return 'NULL';
  return sqlString(value);
}

function sqlDateOrNull(value: string | null | undefined): string {
  const trimmed = (value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return 'NULL';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) {
    return 'NULL';
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return 'NULL';
  }
  return `'${trimmed}'`;
}

function sqlInt(value: number | null | undefined): string {
  const n = Number(value);
  return Number.isFinite(n) ? String(Math.trunc(n)) : '0';
}

function sqlNullableInt(value: number | null | undefined): string {
  if (value === undefined || value === null) return 'NULL';
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? String(Math.trunc(n)) : 'NULL';
}

function buildBatchedInserts(
  table: string,
  columns: string[],
  rows: string[],
  batchSize = 100,
  insertVerb: 'INSERT INTO' | 'INSERT IGNORE INTO' = 'INSERT INTO'
): string {
  if (rows.length === 0) return '';
  const colList = columns.map((c) => `\`${c}\``).join(', ');
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    out.push(`${insertVerb} \`${table}\` (${colList}) VALUES\n${chunk.join(',\n')};`);
  }
  return out.join('\n\n');
}

function nextAutoIncrement(items: { id: number }[]): number {
  let max = 0;
  for (const item of items) {
    const n = Math.trunc(Number(item.id) || 0);
    if (n > max) max = n;
  }
  return max + 1;
}

// =====================================================================
//  Export SQL complet (compatible WampServer / MySQL 8 / phpMyAdmin)
// =====================================================================

const SCHEMA_DDL = `CREATE TABLE IF NOT EXISTS \`annee_universitaire\` (
  \`id\`    INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`annee\` VARCHAR(9)   NOT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_annee\` (\`annee\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`faculte\` (
  \`id\`      INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`faculte\` VARCHAR(180) NOT NULL,
  \`logo\`    MEDIUMTEXT   NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_faculte\` (\`faculte\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`domaine\` (
  \`id\`         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`domaine\`    VARCHAR(180) NOT NULL,
  \`id_faculte\` INT UNSIGNED NOT NULL,
  PRIMARY KEY (\`id\`),
  KEY \`idx_domaine_faculte\` (\`id_faculte\`),
  CONSTRAINT \`fk_domaine_faculte\` FOREIGN KEY (\`id_faculte\`)
    REFERENCES \`faculte\` (\`id\`) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`mention\` (
  \`id\`         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`mention\`    VARCHAR(180) NOT NULL,
  \`id_domaine\` INT UNSIGNED NOT NULL,
  PRIMARY KEY (\`id\`),
  KEY \`idx_mention_domaine\` (\`id_domaine\`),
  CONSTRAINT \`fk_mention_domaine\` FOREIGN KEY (\`id_domaine\`)
    REFERENCES \`domaine\` (\`id\`) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`niveau\` (
  \`id\`     INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`niveau\` VARCHAR(60)  NOT NULL,
  \`grade\`  VARCHAR(60)  NOT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_niveau\` (\`niveau\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`parcours\` (
  \`id\`         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`parcours\`   VARCHAR(180) NOT NULL,
  \`id_mention\` INT UNSIGNED NOT NULL,
  \`id_niveau\`  INT UNSIGNED NOT NULL,
  PRIMARY KEY (\`id\`),
  KEY \`idx_parcours_mention\` (\`id_mention\`),
  KEY \`idx_parcours_niveau\` (\`id_niveau\`),
  CONSTRAINT \`fk_parcours_mention\` FOREIGN KEY (\`id_mention\`)
    REFERENCES \`mention\` (\`id\`) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT \`fk_parcours_niveau\` FOREIGN KEY (\`id_niveau\`)
    REFERENCES \`niveau\` (\`id\`) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`etudiant\` (
  \`id\`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`nom\`             VARCHAR(120) NOT NULL,
  \`prenom\`          VARCHAR(120) NOT NULL,
  \`date_naissance\`  DATE         NULL,
  \`lieu_naissance\`  VARCHAR(160) NOT NULL DEFAULT '',
  \`sexe\`            VARCHAR(10)  NOT NULL DEFAULT '',
  \`telephone\`       VARCHAR(40)  NOT NULL DEFAULT '',
  \`adresse\`         VARCHAR(255) NOT NULL DEFAULT '',
  \`email\`           VARCHAR(180) NOT NULL DEFAULT '',
  \`numero_cin\`      VARCHAR(60)  NOT NULL DEFAULT '',
  \`date_cin\`        DATE         NULL,
  \`lieu_delivrance\` VARCHAR(160) NOT NULL DEFAULT '',
  \`nationalite\`     VARCHAR(80)  NOT NULL DEFAULT '',
  \`nom_pere\`        VARCHAR(160) NOT NULL DEFAULT '',
  \`nom_mere\`        VARCHAR(160) NOT NULL DEFAULT '',
  \`created_at\`      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\`      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  KEY \`idx_etudiant_nom\` (\`nom\`, \`prenom\`),
  KEY \`idx_etudiant_cin\` (\`numero_cin\`),
  KEY \`idx_etudiant_date_naissance\` (\`date_naissance\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`student_photo\` (
  \`etudiant_id\`  INT UNSIGNED      NOT NULL,
  \`data\`         MEDIUMBLOB        NOT NULL,
  \`content_type\` VARCHAR(50)       NOT NULL DEFAULT 'image/jpeg',
  \`width_px\`     SMALLINT UNSIGNED NULL,
  \`height_px\`    SMALLINT UNSIGNED NULL,
  \`byte_size\`    INT UNSIGNED      NULL,
  \`updated_at\`   TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`etudiant_id\`),
  CONSTRAINT \`fk_photo_etudiant\` FOREIGN KEY (\`etudiant_id\`)
    REFERENCES \`etudiant\` (\`id\`) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`inscription\` (
  \`id\`                          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`id_etudiant\`                 INT UNSIGNED NOT NULL,
  \`id_niveau\`                   INT UNSIGNED NOT NULL,
  \`id_annee\`                    INT UNSIGNED NOT NULL,
  \`id_mention\`                  INT UNSIGNED NOT NULL,
  \`id_parcours\`                 INT UNSIGNED NULL,
  \`num_inscription\`             VARCHAR(60)  NOT NULL,
  \`num_inscription_pedagogique\` VARCHAR(60)  NOT NULL DEFAULT '',
  \`reference\`                   VARCHAR(120) NOT NULL DEFAULT '',
  \`custom_values\`               JSON         NULL,
  \`created_at\`                  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\`                  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_inscription_filiere\` (\`id_etudiant\`, \`id_annee\`, \`id_mention\`, \`id_niveau\`, \`id_parcours\`),
  KEY \`idx_inscription_annee\` (\`id_annee\`),
  KEY \`idx_inscription_mention\` (\`id_mention\`),
  KEY \`idx_inscription_matricule\` (\`num_inscription\`),
  CONSTRAINT \`fk_inscription_etudiant\` FOREIGN KEY (\`id_etudiant\`)
    REFERENCES \`etudiant\` (\`id\`) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT \`fk_inscription_niveau\` FOREIGN KEY (\`id_niveau\`)
    REFERENCES \`niveau\` (\`id\`) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT \`fk_inscription_annee\` FOREIGN KEY (\`id_annee\`)
    REFERENCES \`annee_universitaire\` (\`id\`) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT \`fk_inscription_mention\` FOREIGN KEY (\`id_mention\`)
    REFERENCES \`mention\` (\`id\`) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT \`fk_inscription_parcours\` FOREIGN KEY (\`id_parcours\`)
    REFERENCES \`parcours\` (\`id\`) ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`schema_version\` (
  \`version\`     INT UNSIGNED NOT NULL,
  \`applied_at\`  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`description\` VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (\`version\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`;

export type SqlBackupScope = 'full' | 'annee';

export interface SqlBackupMetadata {
  scope: SqlBackupScope;
  anneeLabel: string | null;
}

export function detectSqlBackupMetadata(sqlText: string): SqlBackupMetadata {
  const headerSlice = sqlText.slice(0, 4096);
  const scopeMatch = /^--\s*Portail-Scolarite-Backup-Scope:\s*(annee|full)\b/im.exec(
    headerSlice
  );
  const anneeMatch = /^--\s*Portail-Scolarite-Annee:\s*([^\r\n]+)/im.exec(
    headerSlice
  );
  const scope: SqlBackupScope =
    scopeMatch?.[1]?.toLowerCase() === 'annee' ? 'annee' : 'full';
  const anneeLabel = anneeMatch?.[1]?.trim() || null;
  return { scope, anneeLabel };
}

export function buildAcademicYearBackupFilename(
  anneeLabel: string,
  now = new Date()
): string {
  const safeAnnee =
    anneeLabel
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'Annee';
  const stamp = now.toISOString().slice(0, 10);
  return `Sauvegarde_Annee_${safeAnnee}_${stamp}.sql`;
}

export function downloadSqlFile(payload: string, fileName: string): void {
  const blob = new Blob([payload], { type: 'application/sql;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function serializeDatabaseToSql(
  db: ScolariteDatabase,
  options?: { generatedAt?: Date; scope?: SqlBackupScope; anneeLabel?: string }
): string {
  const now = options?.generatedAt ?? new Date();
  const timestamp = now.toISOString().replace('T', ' ').slice(0, 19);
  const scope: SqlBackupScope = options?.scope ?? 'full';
  const isYearScope = scope === 'annee';
  const anneeLabel = (options?.anneeLabel ?? db.annees[0]?.annee ?? '').trim();
  const insertVerb: 'INSERT INTO' | 'INSERT IGNORE INTO' = isYearScope
    ? 'INSERT IGNORE INTO'
    : 'INSERT INTO';

  const hasLongFacultyLogo = db.facultes.some(
    (f) => typeof f.logo === 'string' && f.logo.length > 255
  );

  const photoRows: string[] = [];
  for (const e of db.etudiants) {
    const parsed = parseDataUrlPhoto(e.photo);
    if (!parsed) continue;
    photoRows.push(
      `(${sqlInt(e.id)}, ${bytesToHexLiteral(parsed.bytes)}, ${sqlString(parsed.contentType)}, NULL, NULL, ${parsed.bytes.length})`
    );
  }

  const headerLines = isYearScope
    ? `-- =====================================================================
--  Portail Scolarité Uu — Sauvegarde d'année scolaire MySQL / WampServer (.sql)
--  Portail-Scolarite-Backup-Scope: annee
--  Portail-Scolarite-Annee: ${anneeLabel}
--  Générée le : ${timestamp} UTC
--  Compatible : MySQL 8.0+ / MariaDB / phpMyAdmin (WAMP) & Portail Scolarité Uu
--  Contenu    : Année ${anneeLabel} — ${db.etudiants.length} étudiant(s), ${db.inscriptions.length} inscription(s), ${photoRows.length} photo(s)
-- =====================================================================`
    : `-- =====================================================================
--  Portail Scolarité Uu — Sauvegarde complète MySQL / WampServer (.sql)
--  Générée le : ${timestamp} UTC
--  Compatible : MySQL 8.0+ / MariaDB / phpMyAdmin (WAMP) & Portail Scolarité Uu
--  Contenu    : ${db.etudiants.length} étudiant(s), ${db.inscriptions.length} inscription(s), ${photoRows.length} photo(s)
-- =====================================================================`;

  const sections: string[] = [
    `${headerLines}

SET NAMES utf8mb4;
SET CHARACTER SET utf8mb4;
SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

CREATE DATABASE IF NOT EXISTS \`portail_scolarite\`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE \`portail_scolarite\`;`,
    SCHEMA_DDL,
  ];

  if (hasLongFacultyLogo) {
    sections.push(
      `-- Certains logos de faculté sont intégrés en data URL (> 255 caractères)
ALTER TABLE \`faculte\` MODIFY COLUMN \`logo\` MEDIUMTEXT NULL;`
    );
  }

  if (isYearScope) {
    sections.push(`START TRANSACTION;`);
  } else {
    sections.push(`START TRANSACTION;

DELETE FROM \`inscription\`;
DELETE FROM \`student_photo\`;
DELETE FROM \`etudiant\`;
DELETE FROM \`parcours\`;
DELETE FROM \`niveau\`;
DELETE FROM \`mention\`;
DELETE FROM \`domaine\`;
DELETE FROM \`faculte\`;
DELETE FROM \`annee_universitaire\`;`);
  }

  const anneeInsert = buildBatchedInserts(
    'annee_universitaire',
    ['id', 'annee'],
    db.annees.map((a) => `(${sqlInt(a.id)}, ${sqlString(a.annee ?? '')})`),
    100,
    insertVerb
  );
  if (anneeInsert) sections.push(anneeInsert);

  const faculteInsert = buildBatchedInserts(
    'faculte',
    ['id', 'faculte', 'logo'],
    db.facultes.map(
      (f) => `(${sqlInt(f.id)}, ${sqlString(f.faculte ?? '')}, ${sqlNullableString(f.logo)})`
    ),
    100,
    insertVerb
  );
  if (faculteInsert) sections.push(faculteInsert);

  const domaineInsert = buildBatchedInserts(
    'domaine',
    ['id', 'domaine', 'id_faculte'],
    db.domaines.map(
      (d) => `(${sqlInt(d.id)}, ${sqlString(d.domaine ?? '')}, ${sqlInt(d.idFaculte)})`
    ),
    100,
    insertVerb
  );
  if (domaineInsert) sections.push(domaineInsert);

  const mentionInsert = buildBatchedInserts(
    'mention',
    ['id', 'mention', 'id_domaine'],
    db.mentions.map(
      (m) => `(${sqlInt(m.id)}, ${sqlString(m.mention ?? '')}, ${sqlInt(m.idDomaine)})`
    ),
    100,
    insertVerb
  );
  if (mentionInsert) sections.push(mentionInsert);

  const niveauInsert = buildBatchedInserts(
    'niveau',
    ['id', 'niveau', 'grade'],
    db.niveaux.map(
      (n) => `(${sqlInt(n.id)}, ${sqlString(n.niveau ?? '')}, ${sqlString(n.grade ?? '')})`
    ),
    100,
    insertVerb
  );
  if (niveauInsert) sections.push(niveauInsert);

  const parcoursInsert = buildBatchedInserts(
    'parcours',
    ['id', 'parcours', 'id_mention', 'id_niveau'],
    db.parcours.map(
      (p) =>
        `(${sqlInt(p.id)}, ${sqlString(p.parcours ?? '')}, ${sqlInt(p.idMention)}, ${sqlInt(p.idNiveau)})`
    ),
    100,
    insertVerb
  );
  if (parcoursInsert) sections.push(parcoursInsert);

  const etudiantInsert = buildBatchedInserts(
    'etudiant',
    [
      'id',
      'nom',
      'prenom',
      'date_naissance',
      'lieu_naissance',
      'sexe',
      'telephone',
      'adresse',
      'email',
      'numero_cin',
      'date_cin',
      'lieu_delivrance',
      'nationalite',
      'nom_pere',
      'nom_mere',
    ],
    db.etudiants.map(
      (e) =>
        `(${sqlInt(e.id)}, ${sqlString(e.nom ?? '')}, ${sqlString(e.prenom ?? '')}, ${sqlDateOrNull(e.dateNaissance)}, ${sqlString(e.lieuNaissance ?? '')}, ${sqlString(e.sexe ?? '')}, ${sqlString(e.telephone ?? '')}, ${sqlString(e.adresse ?? '')}, ${sqlString(e.email ?? '')}, ${sqlString(e.numeroCin ?? '')}, ${sqlDateOrNull(e.dateCin)}, ${sqlString(e.lieuDelivrance ?? '')}, ${sqlString(e.nationalite ?? '')}, ${sqlString(e.nomPere ?? '')}, ${sqlString(e.nomMere ?? '')})`
    ),
    100,
    insertVerb
  );
  if (etudiantInsert) sections.push(etudiantInsert);

  // Une photo par instruction INSERT afin de ne jamais saturer max_allowed_packet
  const photoInsert = buildBatchedInserts(
    'student_photo',
    ['etudiant_id', 'data', 'content_type', 'width_px', 'height_px', 'byte_size'],
    photoRows,
    1,
    insertVerb
  );
  if (photoInsert) sections.push(photoInsert);

  const inscriptionInsert = buildBatchedInserts(
    'inscription',
    [
      'id',
      'id_etudiant',
      'id_niveau',
      'id_annee',
      'id_mention',
      'id_parcours',
      'num_inscription',
      'num_inscription_pedagogique',
      'reference',
      'custom_values',
    ],
    db.inscriptions.map((i) => {
      const hasCustom =
        i.customValues && Object.keys(i.customValues).length > 0;
      const customSql = hasCustom
        ? sqlString(JSON.stringify(i.customValues))
        : 'NULL';
      return `(${sqlInt(i.id)}, ${sqlInt(i.idEtudiant)}, ${sqlInt(i.idNiveau)}, ${sqlInt(i.idAnnee)}, ${sqlInt(i.idMention)}, ${sqlNullableInt(i.idParcours)}, ${sqlString(i.numInscription ?? '')}, ${sqlString(i.numInscriptionPedagogique ?? '')}, ${sqlString(i.reference ?? '')}, ${customSql})`;
    }),
    100,
    insertVerb
  );
  if (inscriptionInsert) sections.push(inscriptionInsert);

  if (isYearScope) {
    sections.push(`INSERT IGNORE INTO \`schema_version\` (\`version\`, \`description\`) VALUES
(1, 'Schéma initial : référentiel, étudiants, photos, inscriptions'),
(2, 'Double filière : unicité par (étudiant, année, mention, niveau, parcours)'),
(3, 'Suppression des colonnes numero_certificat, date_delivrance et certificate_token');

COMMIT;

SET FOREIGN_KEY_CHECKS = 1;`);
  } else {
    sections.push(`INSERT IGNORE INTO \`schema_version\` (\`version\`, \`description\`) VALUES
(1, 'Schéma initial : référentiel, étudiants, photos, inscriptions'),
(2, 'Double filière : unicité par (étudiant, année, mention, niveau, parcours)'),
(3, 'Suppression des colonnes numero_certificat, date_delivrance et certificate_token');

COMMIT;

ALTER TABLE \`annee_universitaire\` AUTO_INCREMENT = ${nextAutoIncrement(db.annees)};
ALTER TABLE \`faculte\` AUTO_INCREMENT = ${nextAutoIncrement(db.facultes)};
ALTER TABLE \`domaine\` AUTO_INCREMENT = ${nextAutoIncrement(db.domaines)};
ALTER TABLE \`mention\` AUTO_INCREMENT = ${nextAutoIncrement(db.mentions)};
ALTER TABLE \`niveau\` AUTO_INCREMENT = ${nextAutoIncrement(db.niveaux)};
ALTER TABLE \`parcours\` AUTO_INCREMENT = ${nextAutoIncrement(db.parcours)};
ALTER TABLE \`etudiant\` AUTO_INCREMENT = ${nextAutoIncrement(db.etudiants)};
ALTER TABLE \`inscription\` AUTO_INCREMENT = ${nextAutoIncrement(db.inscriptions)};

SET FOREIGN_KEY_CHECKS = 1;`);
  }

  return `${sections.join('\n\n')}\n`;
}

export function exportDatabaseSql(db: ScolariteDatabase): void {
  const payload = serializeDatabaseToSql(db);
  const stamp = new Date().toISOString().slice(0, 10);
  downloadSqlFile(payload, `Sauvegarde_Scolarite_Uu_${stamp}.sql`);
}

// =====================================================================
//  Parseur SQL MySQL / phpMyAdmin / mysqldump -> ScolariteDatabase
// =====================================================================

type SqlToken =
  | { type: 'word'; value: string }
  | { type: 'ident'; value: string }
  | { type: 'string'; value: string }
  | { type: 'hex'; value: string }
  | { type: 'number'; value: string }
  | { type: 'punct'; value: string };

type ParsedSqlValue =
  | null
  | string
  | number
  | { kind: 'hex'; hex: string }
  | { kind: 'base64'; base64: string }
  | { kind: 'binary'; raw: string };

const KNOWN_DATA_TABLES = new Set([
  'annee_universitaire',
  'faculte',
  'domaine',
  'mention',
  'niveau',
  'parcours',
  'etudiant',
  'student_photo',
  'inscription',
]);

const DEFAULT_TABLE_COLUMNS: Record<string, string[]> = {
  annee_universitaire: ['id', 'annee'],
  faculte: ['id', 'faculte', 'logo'],
  domaine: ['id', 'domaine', 'id_faculte'],
  mention: ['id', 'mention', 'id_domaine'],
  niveau: ['id', 'niveau', 'grade'],
  parcours: ['id', 'parcours', 'id_mention', 'id_niveau'],
  etudiant: [
    'id',
    'nom',
    'prenom',
    'date_naissance',
    'lieu_naissance',
    'sexe',
    'telephone',
    'adresse',
    'email',
    'numero_cin',
    'date_cin',
    'lieu_delivrance',
    'nationalite',
    'nom_pere',
    'nom_mere',
    'created_at',
    'updated_at',
  ],
  student_photo: [
    'etudiant_id',
    'data',
    'content_type',
    'width_px',
    'height_px',
    'byte_size',
    'updated_at',
  ],
  inscription: [
    'id',
    'id_etudiant',
    'id_niveau',
    'id_annee',
    'id_mention',
    'id_parcours',
    'num_inscription',
    'num_inscription_pedagogique',
    'reference',
    'custom_values',
    'created_at',
    'updated_at',
  ],
};

function readQuotedString(
  sql: string,
  start: number,
  quote: "'" | '"'
): { value: string; next: number } {
  let i = start + 1;
  let out = '';
  const len = sql.length;
  while (i < len) {
    const ch = sql[i];
    if (ch === '\\') {
      if (i + 1 >= len) break;
      const esc = sql[i + 1];
      switch (esc) {
        case '0':
          out += '\0';
          break;
        case 'b':
          out += '\b';
          break;
        case 'n':
          out += '\n';
          break;
        case 'r':
          out += '\r';
          break;
        case 't':
          out += '\t';
          break;
        case 'Z':
          out += '\u001a';
          break;
        case '\\':
          out += '\\';
          break;
        case "'":
          out += "'";
          break;
        case '"':
          out += '"';
          break;
        default:
          out += esc;
          break;
      }
      i += 2;
      continue;
    }
    if (ch === quote) {
      if (i + 1 < len && sql[i + 1] === quote) {
        out += quote;
        i += 2;
        continue;
      }
      return { value: out, next: i + 1 };
    }
    out += ch;
    i++;
  }
  return { value: out, next: i };
}

function tokenizeSql(rawSql: string): SqlToken[] {
  const sql = rawSql.replace(/^\uFEFF/, '');
  const tokens: SqlToken[] = [];
  const len = sql.length;
  let i = 0;

  while (i < len) {
    const ch = sql[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
      i++;
      continue;
    }

    // Line comment: -- ...
    if (
      ch === '-' &&
      i + 1 < len &&
      sql[i + 1] === '-' &&
      (i + 2 >= len ||
        sql[i + 2] === ' ' ||
        sql[i + 2] === '\t' ||
        sql[i + 2] === '\r' ||
        sql[i + 2] === '\n')
    ) {
      i += 2;
      while (i < len && sql[i] !== '\n') i++;
      continue;
    }

    // Line comment: # ...
    if (ch === '#') {
      i++;
      while (i < len && sql[i] !== '\n') i++;
      continue;
    }

    // Block comment: /* ... */ (y compris commentaires conditionnels /*!40101 ... */)
    if (ch === '/' && i + 1 < len && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }

    // Backtick identifier: `table`
    if (ch === '`') {
      i++;
      let name = '';
      while (i < len) {
        if (sql[i] === '`') {
          if (i + 1 < len && sql[i + 1] === '`') {
            name += '`';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        name += sql[i++];
      }
      tokens.push({ type: 'ident', value: name });
      continue;
    }

    // Hex literal: X'...' or x'...'
    if ((ch === 'X' || ch === 'x') && i + 1 < len && sql[i + 1] === "'") {
      const end = sql.indexOf("'", i + 2);
      const hex = end === -1 ? sql.slice(i + 2) : sql.slice(i + 2, end);
      tokens.push({ type: 'hex', value: hex });
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Single-quoted string
    if (ch === "'") {
      const res = readQuotedString(sql, i, "'");
      tokens.push({ type: 'string', value: res.value });
      i = res.next;
      continue;
    }

    // Double-quoted identifier / string
    if (ch === '"') {
      const res = readQuotedString(sql, i, '"');
      tokens.push({ type: 'ident', value: res.value });
      i = res.next;
      continue;
    }

    // Hex literal: 0x...
    if (
      ch === '0' &&
      i + 1 < len &&
      (sql[i + 1] === 'x' || sql[i + 1] === 'X')
    ) {
      let j = i + 2;
      while (j < len && /[0-9a-fA-F]/.test(sql[j])) j++;
      if (j > i + 2) {
        tokens.push({ type: 'hex', value: sql.slice(i + 2, j) });
        i = j;
        continue;
      }
    }

    // Signed/unsigned numeric literal
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '-' && i + 1 < len && sql[i + 1] >= '0' && sql[i + 1] <= '9')
    ) {
      let j = i + (ch === '-' ? 1 : 0);
      while (j < len && ((sql[j] >= '0' && sql[j] <= '9') || sql[j] === '.')) {
        j++;
      }
      tokens.push({ type: 'number', value: sql.slice(i, j) });
      i = j;
      continue;
    }

    // Punctuation
    if (ch === '(' || ch === ')' || ch === ',' || ch === ';' || ch === '.') {
      tokens.push({ type: 'punct', value: ch });
      i++;
      continue;
    }

    // Bare word / keyword / identifier
    if (/[A-Za-z0-9_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_$]/.test(sql[j])) j++;
      tokens.push({ type: 'word', value: sql.slice(i, j) });
      i = j;
      continue;
    }

    // Autre caractère (opérateurs =, +, etc.)
    tokens.push({ type: 'punct', value: ch });
    i++;
  }

  return tokens;
}

function readTableName(
  tokens: SqlToken[],
  pos: number
): { name: string; next: number } | null {
  const tok = tokens[pos];
  if (!tok || (tok.type !== 'ident' && tok.type !== 'word')) return null;
  let name = tok.value;
  let next = pos + 1;
  // Supporte `db`.`table`
  if (
    tokens[next]?.type === 'punct' &&
    tokens[next].value === '.' &&
    tokens[next + 1] &&
    (tokens[next + 1].type === 'ident' || tokens[next + 1].type === 'word')
  ) {
    name = tokens[next + 1].value;
    next += 2;
  }
  return { name: name.toLowerCase(), next };
}

function parseSqlValueExpression(
  tokens: SqlToken[],
  pos: number
): { value: ParsedSqlValue; next: number } {
  const tok = tokens[pos];
  if (!tok) return { value: null, next: pos };

  if (tok.type === 'string') {
    return { value: tok.value, next: pos + 1 };
  }
  if (tok.type === 'hex') {
    return { value: { kind: 'hex', hex: tok.value }, next: pos + 1 };
  }
  if (tok.type === 'number') {
    const n = Number(tok.value);
    return { value: Number.isNaN(n) ? tok.value : n, next: pos + 1 };
  }
  if (tok.type === 'ident') {
    return { value: tok.value, next: pos + 1 };
  }
  if (tok.type === 'word') {
    const upper = tok.value.toUpperCase();
    if (upper === 'NULL' || upper === 'DEFAULT') {
      return { value: null, next: pos + 1 };
    }
    if (upper === 'TRUE') return { value: 1, next: pos + 1 };
    if (upper === 'FALSE') return { value: 0, next: pos + 1 };

    // Introducteurs de jeu de caractères MySQL : _binary '...', _utf8mb4 '...'
    if (upper.startsWith('_') && tokens[pos + 1]?.type === 'string') {
      const strVal = tokens[pos + 1].value;
      if (upper === '_BINARY') {
        return { value: { kind: 'binary', raw: strVal }, next: pos + 2 };
      }
      return { value: strVal, next: pos + 2 };
    }

    // Appel de fonction SQL : ex. FROM_BASE64('...'), NOW(), UNHEX('...')
    if (tokens[pos + 1]?.type === 'punct' && tokens[pos + 1].value === '(') {
      let depth = 0;
      let j = pos + 1;
      const innerArgs: SqlToken[] = [];
      while (j < tokens.length) {
        const t = tokens[j];
        if (t.type === 'punct' && t.value === '(') {
          depth++;
          if (depth > 1) innerArgs.push(t);
        } else if (t.type === 'punct' && t.value === ')') {
          depth--;
          if (depth === 0) {
            j++;
            break;
          }
          innerArgs.push(t);
        } else {
          innerArgs.push(t);
        }
        j++;
      }

      if (upper === 'FROM_BASE64' && innerArgs[0]?.type === 'string') {
        return {
          value: { kind: 'base64', base64: innerArgs[0].value },
          next: j,
        };
      }
      if (upper === 'UNHEX' && innerArgs[0]?.type === 'string') {
        return {
          value: { kind: 'hex', hex: innerArgs[0].value },
          next: j,
        };
      }
      return { value: null, next: j };
    }

    return { value: tok.value, next: pos + 1 };
  }

  return { value: null, next: pos + 1 };
}

function asString(v: ParsedSqlValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (v.kind === 'binary') return v.raw;
  return '';
}

function asOptionalString(v: ParsedSqlValue): string | undefined {
  const s = asString(v);
  return s ? s : undefined;
}

function asInt(v: ParsedSqlValue): number {
  if (typeof v === 'number') return Math.trunc(v);
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  }
  return 0;
}

function asNullableInt(v: ParsedSqlValue): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = asInt(v);
  return n > 0 ? n : null;
}

function asPhotoDataUrl(
  dataVal: ParsedSqlValue,
  contentTypeVal: ParsedSqlValue
): string | undefined {
  if (!dataVal) return undefined;
  const contentType = asString(contentTypeVal).trim() || 'image/jpeg';

  if (typeof dataVal === 'object' && 'kind' in dataVal) {
    if (dataVal.kind === 'hex') {
      const bytes = hexToBytes(dataVal.hex);
      if (bytes.length === 0) return undefined;
      return `data:${contentType};base64,${bytesToBase64(bytes)}`;
    }
    if (dataVal.kind === 'base64') {
      const clean = dataVal.base64.replace(/\s+/g, '');
      if (!clean) return undefined;
      return `data:${contentType};base64,${clean}`;
    }
    if (dataVal.kind === 'binary') {
      const bytes = binaryStringToBytes(dataVal.raw);
      if (bytes.length === 0) return undefined;
      return `data:${contentType};base64,${bytesToBase64(bytes)}`;
    }
  }

  if (typeof dataVal === 'string') {
    if (dataVal.startsWith('data:image/')) return dataVal;
    if (dataVal.length > 0) {
      const bytes = binaryStringToBytes(dataVal);
      return `data:${contentType};base64,${bytesToBase64(bytes)}`;
    }
  }

  return undefined;
}

function upsertById<T extends { id: number }>(map: Map<number, T>, item: T): void {
  map.set(item.id, item);
}

export function importDatabaseSql(rawSql: string): ScolariteDatabase {
  const trimmed = rawSql.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error('Fichier SQL vide.');
  }

  const tokens = tokenizeSql(trimmed);
  const recognizedTables = new Set<string>();

  const anneesMap = new Map<number, AnneeUniversitaire>();
  const facultesMap = new Map<number, Faculte>();
  const domainesMap = new Map<number, Domaine>();
  const mentionsMap = new Map<number, Mention>();
  const niveauxMap = new Map<number, Niveau>();
  const parcoursMap = new Map<number, Parcours>();
  const etudiantsMap = new Map<number, Etudiant>();
  const inscriptionsMap = new Map<number, Inscription>();
  const photosMap = new Map<number, string>();

  let insertedRowsTotal = 0;
  let i = 0;

  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.type !== 'word') {
      i++;
      continue;
    }

    const kw = tok.value.toUpperCase();

    // Repère CREATE TABLE / DELETE FROM / TRUNCATE TABLE pour valider même une base vide
    if (kw === 'CREATE') {
      let j = i + 1;
      if (tokens[j]?.type === 'word' && tokens[j].value.toUpperCase() === 'TABLE') {
        j++;
        if (
          tokens[j]?.type === 'word' &&
          tokens[j].value.toUpperCase() === 'IF' &&
          tokens[j + 1]?.type === 'word' &&
          tokens[j + 1].value.toUpperCase() === 'NOT' &&
          tokens[j + 2]?.type === 'word' &&
          tokens[j + 2].value.toUpperCase() === 'EXISTS'
        ) {
          j += 3;
        }
        const tbl = readTableName(tokens, j);
        if (tbl && KNOWN_DATA_TABLES.has(tbl.name)) {
          recognizedTables.add(tbl.name);
        }
      }
      while (i < tokens.length && !(tokens[i].type === 'punct' && tokens[i].value === ';')) {
        i++;
      }
      i++;
      continue;
    }

    if (kw === 'DELETE' || kw === 'TRUNCATE') {
      let j = i + 1;
      if (
        tokens[j]?.type === 'word' &&
        (tokens[j].value.toUpperCase() === 'FROM' ||
          tokens[j].value.toUpperCase() === 'TABLE')
      ) {
        j++;
      }
      const tbl = readTableName(tokens, j);
      if (tbl && KNOWN_DATA_TABLES.has(tbl.name)) {
        recognizedTables.add(tbl.name);
      }
      while (i < tokens.length && !(tokens[i].type === 'punct' && tokens[i].value === ';')) {
        i++;
      }
      i++;
      continue;
    }

    // INSERT [IGNORE] [INTO] table [(cols)] VALUES (...), (...);
    // REPLACE [INTO] table [(cols)] VALUES (...), (...);
    if (kw === 'INSERT' || kw === 'REPLACE') {
      let j = i + 1;
      while (
        tokens[j]?.type === 'word' &&
        ['IGNORE', 'LOW_PRIORITY', 'DELAYED', 'HIGH_PRIORITY', 'INTO'].includes(
          tokens[j].value.toUpperCase()
        )
      ) {
        j++;
      }

      const tbl = readTableName(tokens, j);
      if (!tbl) {
        i++;
        continue;
      }
      j = tbl.next;
      const tableName = tbl.name;

      // Liste explicite de colonnes (optionnelle)
      let columns: string[] | null = null;
      if (tokens[j]?.type === 'punct' && tokens[j].value === '(') {
        columns = [];
        j++;
        while (j < tokens.length && !(tokens[j].type === 'punct' && tokens[j].value === ')')) {
          const colTok = tokens[j];
          if (colTok.type === 'ident' || colTok.type === 'word') {
            columns.push(colTok.value.toLowerCase());
          }
          j++;
        }
        if (tokens[j]?.type === 'punct' && tokens[j].value === ')') j++;
      }

      if (
        tokens[j]?.type !== 'word' ||
        (tokens[j].value.toUpperCase() !== 'VALUES' &&
          tokens[j].value.toUpperCase() !== 'VALUE')
      ) {
        while (i < tokens.length && !(tokens[i].type === 'punct' && tokens[i].value === ';')) {
          i++;
        }
        i++;
        continue;
      }
      j++; // après VALUES

      if (!KNOWN_DATA_TABLES.has(tableName)) {
        // Table auxiliaire (ex. schema_version, audit_log) -> sauter jusqu'au ';'
        while (j < tokens.length && !(tokens[j].type === 'punct' && tokens[j].value === ';')) {
          j++;
        }
        i = j + 1;
        continue;
      }

      recognizedTables.add(tableName);
      const resolvedCols = columns ?? DEFAULT_TABLE_COLUMNS[tableName] ?? [];

      // Lecture des tuples (...), (...), ...
      while (j < tokens.length) {
        if (tokens[j].type === 'punct' && tokens[j].value === ';') {
          j++;
          break;
        }
        if (tokens[j].type === 'punct' && tokens[j].value === ',') {
          j++;
          continue;
        }
        if (tokens[j].type === 'punct' && tokens[j].value === '(') {
          j++;
          const values: ParsedSqlValue[] = [];
          while (
            j < tokens.length &&
            !(tokens[j].type === 'punct' && tokens[j].value === ')')
          ) {
            if (tokens[j].type === 'punct' && tokens[j].value === ',') {
              j++;
              continue;
            }
            const parsed = parseSqlValueExpression(tokens, j);
            values.push(parsed.value);
            j = parsed.next;
          }
          if (tokens[j]?.type === 'punct' && tokens[j].value === ')') j++;

          const row: Record<string, ParsedSqlValue> = {};
          for (let c = 0; c < resolvedCols.length; c++) {
            row[resolvedCols[c]] = c < values.length ? values[c] : null;
          }

          insertedRowsTotal++;

          switch (tableName) {
            case 'annee_universitaire':
              upsertById(anneesMap, {
                id: asInt(row.id),
                annee: asString(row.annee),
              });
              break;
            case 'faculte': {
              const logo = asOptionalString(row.logo);
              upsertById(facultesMap, {
                id: asInt(row.id),
                faculte: asString(row.faculte),
                ...(logo ? { logo } : {}),
              });
              break;
            }
            case 'domaine':
              upsertById(domainesMap, {
                id: asInt(row.id),
                domaine: asString(row.domaine),
                idFaculte: asInt(row.id_faculte),
              });
              break;
            case 'mention':
              upsertById(mentionsMap, {
                id: asInt(row.id),
                mention: asString(row.mention),
                idDomaine: asInt(row.id_domaine),
              });
              break;
            case 'niveau':
              upsertById(niveauxMap, {
                id: asInt(row.id),
                niveau: asString(row.niveau),
                grade: asString(row.grade),
              });
              break;
            case 'parcours':
              upsertById(parcoursMap, {
                id: asInt(row.id),
                parcours: asString(row.parcours),
                idMention: asInt(row.id_mention),
                idNiveau: asInt(row.id_niveau),
              });
              break;
            case 'etudiant': {
              const adresse = asOptionalString(row.adresse);
              const email = asOptionalString(row.email);
              upsertById(etudiantsMap, {
                id: asInt(row.id),
                nom: asString(row.nom),
                prenom: asString(row.prenom),
                dateNaissance: asString(row.date_naissance),
                lieuNaissance: asString(row.lieu_naissance),
                sexe: asString(row.sexe),
                telephone: asString(row.telephone),
                ...(adresse ? { adresse } : {}),
                ...(email ? { email } : {}),
                numeroCin: asString(row.numero_cin),
                dateCin: asString(row.date_cin),
                lieuDelivrance: asString(row.lieu_delivrance),
                nationalite: asString(row.nationalite),
                nomPere: asString(row.nom_pere),
                nomMere: asString(row.nom_mere),
              });
              break;
            }
            case 'student_photo': {
              const stuId = asInt(row.etudiant_id);
              const dataUrl = asPhotoDataUrl(row.data, row.content_type);
              if (stuId > 0 && dataUrl) {
                photosMap.set(stuId, dataUrl);
              }
              break;
            }
            case 'inscription': {
              let customValues: Record<string, string> | undefined;
              const rawCustom = asString(row.custom_values).trim();
              if (rawCustom) {
                try {
                  const parsedJson = JSON.parse(rawCustom);
                  if (
                    parsedJson &&
                    typeof parsedJson === 'object' &&
                    !Array.isArray(parsedJson) &&
                    Object.keys(parsedJson).length > 0
                  ) {
                    customValues = parsedJson as Record<string, string>;
                  }
                } catch {
                  // Ignorer un JSON malformé
                }
              }
              const numPed = asOptionalString(row.num_inscription_pedagogique);
              upsertById(inscriptionsMap, {
                id: asInt(row.id),
                idEtudiant: asInt(row.id_etudiant),
                idNiveau: asInt(row.id_niveau),
                idAnnee: asInt(row.id_annee),
                idMention: asInt(row.id_mention),
                idParcours: asNullableInt(row.id_parcours),
                numInscription: asString(row.num_inscription),
                ...(numPed ? { numInscriptionPedagogique: numPed } : {}),
                reference: asString(row.reference),
                ...(customValues ? { customValues } : {}),
              });
              break;
            }
          }
          continue;
        }

        // Clause optionnelle ON DUPLICATE KEY UPDATE ... -> sauter jusqu'au ';'
        while (j < tokens.length && !(tokens[j].type === 'punct' && tokens[j].value === ';')) {
          j++;
        }
        if (tokens[j]?.type === 'punct' && tokens[j].value === ';') j++;
        break;
      }

      i = j;
      continue;
    }

    // Autre instruction SQL (SET, USE, ALTER, COMMIT, etc.) -> sauter jusqu'au ';'
    while (i < tokens.length && !(tokens[i].type === 'punct' && tokens[i].value === ';')) {
      i++;
    }
    i++;
  }

  if (recognizedTables.size === 0 || (insertedRowsTotal === 0 && recognizedTables.size < 2)) {
    throw new Error(
      "Fichier SQL invalide : aucune table du Portail Scolarité (annee_universitaire, etudiant, inscription...) n'a été reconnue."
    );
  }

  // Rattache les photos binaires décodées sur les fiches étudiants
  const etudiants = Array.from(etudiantsMap.values()).map((e) => {
    const photo = photosMap.get(e.id);
    return photo ? { ...e, photo } : e;
  });

  return {
    annees: Array.from(anneesMap.values()),
    facultes: Array.from(facultesMap.values()),
    domaines: Array.from(domainesMap.values()),
    mentions: Array.from(mentionsMap.values()),
    niveaux: Array.from(niveauxMap.values()),
    parcours: Array.from(parcoursMap.values()),
    etudiants,
    inscriptions: Array.from(inscriptionsMap.values()),
  };
}
