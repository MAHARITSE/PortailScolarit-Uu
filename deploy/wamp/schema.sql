-- =====================================================================
--  Portail Scolarité Uu — schéma MySQL 8 (WAMP)
-- ---------------------------------------------------------------------
--  Serveur REQUIS : MySQL 8.0+ (LTS 8.4 recommandée).
--  La version WAMP force l'utilisation de MySQL (MariaDB est refusé par
--  l'API `api/index.php` via `require_mysql => true`).
--  Base initiale VIDE : 0 étudiant, 0 inscription, 0 photo (aucune
--  donnée de démonstration préremplie).
--  Encodage : utf8mb4 partout (noms malgaches, apostrophes, accents).
--
--  Principes de conception (voir guides/DEPLOIEMENT-WAMP.md) :
--   1. Tables normalisées, identiques au modèle TypeScript
--      (src/types/scolarite.ts) : annees, facultes, domaines, mentions,
--      niveaux, parcours, etudiants, inscriptions.
--   2. Les PHOTOS ne sont jamais en base64 : elles vivent dans la table
--      `student_photo`, en MEDIUMBLOB (octets JPEG bruts).
--   3. Les données de configuration souples (modèles de documents,
--      paramètres de certificats) sont en JSON : elles évoluent souvent.
--   4. Une table `schema_version` trace les migrations appliquées.
--
--  Note MySQL : la collation d'indexation `utf8mb4_unicode_ci` est
--  conservée (au lieu de `utf8mb4_0900_ai_ci`, défaut de MySQL 8) afin de
--  garder un tri cohérent avec les données existantes du front.
--  `utf8mb4_unicode_ci` est parfaitement supportée par MySQL 8.
--
--  Utilisation :
--    mysql -u root -p < schema.sql
--  ou via phpMyAdmin : onglet « Importer ».
-- =====================================================================

CREATE DATABASE IF NOT EXISTS portail_scolarite
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE portail_scolarite;

-- ---------------------------------------------------------------------
--  1. Référentiel pédagogique
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS annee_universitaire (
  id     INT UNSIGNED NOT NULL AUTO_INCREMENT,
  annee  VARCHAR(9)   NOT NULL COMMENT 'Format AAAA-AAAA, ex. 2025-2026',
  PRIMARY KEY (id),
  UNIQUE KEY uq_annee (annee)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS faculte (
  id      INT UNSIGNED NOT NULL AUTO_INCREMENT,
  faculte VARCHAR(180) NOT NULL,
  -- Logo : on garde le CHEMIN, jamais le contenu (fichier statique)
  logo    VARCHAR(255) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_faculte (faculte)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS domaine (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  domaine    VARCHAR(180) NOT NULL,
  id_faculte INT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY idx_domaine_faculte (id_faculte),
  CONSTRAINT fk_domaine_faculte FOREIGN KEY (id_faculte)
    REFERENCES faculte (id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mention (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  mention    VARCHAR(180) NOT NULL,
  id_domaine INT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mention_domaine (id_domaine),
  CONSTRAINT fk_mention_domaine FOREIGN KEY (id_domaine)
    REFERENCES domaine (id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS niveau (
  id     INT UNSIGNED NOT NULL AUTO_INCREMENT,
  niveau VARCHAR(60)  NOT NULL,
  grade  VARCHAR(60)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_niveau (niveau)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS parcours (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  parcours   VARCHAR(180) NOT NULL,
  id_mention INT UNSIGNED NOT NULL,
  id_niveau  INT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY idx_parcours_mention (id_mention),
  KEY idx_parcours_niveau (id_niveau),
  CONSTRAINT fk_parcours_mention FOREIGN KEY (id_mention)
    REFERENCES mention (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_parcours_niveau FOREIGN KEY (id_niveau)
    REFERENCES niveau (id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
--  2. Étudiants
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS etudiant (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  nom            VARCHAR(120) NOT NULL,
  prenom         VARCHAR(120) NOT NULL,
  date_naissance DATE         NULL,
  lieu_naissance VARCHAR(160) NOT NULL DEFAULT '',
  sexe           VARCHAR(10)  NOT NULL DEFAULT '' COMMENT 'M, F ou autre',
  telephone      VARCHAR(40)  NOT NULL DEFAULT '',
  adresse        VARCHAR(255) NOT NULL DEFAULT '',
  email          VARCHAR(180) NOT NULL DEFAULT '',
  numero_cin     VARCHAR(60)  NOT NULL DEFAULT '',
  date_cin       DATE         NULL,
  lieu_delivrance VARCHAR(160) NOT NULL DEFAULT '',
  nationalite    VARCHAR(80)  NOT NULL DEFAULT '',
  nom_pere       VARCHAR(160) NOT NULL DEFAULT '',
  nom_mere       VARCHAR(160) NOT NULL DEFAULT '',
  -- Traçabilité : indispensable sur 10 ans
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
                              ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_etudiant_nom (nom, prenom),
  KEY idx_etudiant_cin (numero_cin),
  KEY idx_etudiant_date_naissance (date_naissance)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
--  3. Photos d'identité — table séparée, binaire
-- ---------------------------------------------------------------------
--  Le front redimensionne déjà à 360 px / JPEG qualité 0,8 (~48 Ko).
--  MEDIUMBLOB = 16 Mo de marge : aucun risque de troncature silencieuse
--  (TEXT s'arrêterait à 65 535 octets, soit ~48 Ko en base64 : trop juste).
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS student_photo (
  etudiant_id  INT UNSIGNED NOT NULL,
  data         MEDIUMBLOB   NOT NULL COMMENT 'Octets JPEG bruts, jamais du base64',
  content_type VARCHAR(50)  NOT NULL DEFAULT 'image/jpeg',
  width_px     SMALLINT UNSIGNED NULL,
  height_px    SMALLINT UNSIGNED NULL,
  byte_size    INT UNSIGNED NULL,
  updated_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
                            ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (etudiant_id),
  CONSTRAINT fk_photo_etudiant FOREIGN KEY (etudiant_id)
    REFERENCES etudiant (id) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
--  4. Inscriptions
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS inscription (
  id                          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  id_etudiant                 INT UNSIGNED NOT NULL,
  id_niveau                   INT UNSIGNED NOT NULL,
  id_annee                    INT UNSIGNED NOT NULL,
  id_mention                  INT UNSIGNED NOT NULL,
  id_parcours                 INT UNSIGNED NULL,
  num_inscription             VARCHAR(60)  NOT NULL COMMENT 'Matricule administratif',
  num_inscription_pedagogique VARCHAR(60)  NOT NULL DEFAULT '',
  reference                   VARCHAR(120) NOT NULL DEFAULT '',
  -- Champs personnalisés définis dans l'administration (évolutifs)
  custom_values               JSON         NULL,
  created_at                  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
                              ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  -- Unicité par filière : autorise les doubles filières (même année et même niveau
  -- dans deux mentions/parcours distincts) sans dupliquer la fiche étudiant.
  UNIQUE KEY uq_inscription_filiere (id_etudiant, id_annee, id_mention, id_niveau, id_parcours),
  KEY idx_inscription_annee (id_annee),
  KEY idx_inscription_mention (id_mention),
  KEY idx_inscription_matricule (num_inscription),
  CONSTRAINT fk_inscription_etudiant FOREIGN KEY (id_etudiant)
    REFERENCES etudiant (id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_inscription_niveau FOREIGN KEY (id_niveau)
    REFERENCES niveau (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_inscription_annee FOREIGN KEY (id_annee)
    REFERENCES annee_universitaire (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_inscription_mention FOREIGN KEY (id_mention)
    REFERENCES mention (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_inscription_parcours FOREIGN KEY (id_parcours)
    REFERENCES parcours (id) ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
--  5. Configuration souple (JSON)
-- ---------------------------------------------------------------------

-- Modèles de documents (carte étudiant, certificats) : structure évolutive
CREATE TABLE IF NOT EXISTS document_template (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  kind       VARCHAR(30)  NOT NULL COMMENT 'carte | certificat',
  name       VARCHAR(160) NOT NULL DEFAULT '',
  payload    JSON         NOT NULL COMMENT 'Objet DocumentTemplate complet',
  is_default TINYINT(1)   NOT NULL DEFAULT 0,
  updated_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
                          ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_template_kind (kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Paramètres de certificats et année active
CREATE TABLE IF NOT EXISTS app_setting (
  setting_key VARCHAR(80) NOT NULL,
  payload     JSON        NOT NULL,
  updated_at  TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP
                          ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
--  6. Journal d'audit (traçabilité des modifications)
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  happened_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actor       VARCHAR(120) NOT NULL DEFAULT '' COMMENT 'Utilisateur ou poste',
  action      VARCHAR(40)  NOT NULL COMMENT 'insert|update|delete|import',
  entity      VARCHAR(60)  NOT NULL COMMENT 'etudiant|inscription|...',
  entity_id   INT UNSIGNED NULL,
  details     JSON         NULL,
  PRIMARY KEY (id),
  KEY idx_audit_happened (happened_at),
  KEY idx_audit_entity (entity, entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
--  7. Suivi des migrations
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS schema_version (
  version     INT UNSIGNED NOT NULL,
  applied_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  description VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_version (version, description)
VALUES
  (1, 'Schéma initial : référentiel, étudiants, photos, inscriptions'),
  (2, 'Double filière : unicité par (étudiant, année, mention, niveau, parcours)'),
  (3, 'Suppression des colonnes numero_certificat, date_delivrance et certificate_token');

-- Pour migrer une base déjà créée en v1 vers v2 :
--   ALTER TABLE inscription
--     DROP INDEX uq_inscription_etudiant_annee,
--     ADD UNIQUE KEY uq_inscription_filiere (id_etudiant, id_annee, id_mention, id_niveau, id_parcours);
--
-- Pour migrer une base déjà créée en v2 vers v3 :
--   ALTER TABLE inscription
--     DROP INDEX idx_inscription_token,
--     DROP COLUMN numero_certificat,
--     DROP COLUMN date_delivrance,
--     DROP COLUMN certificate_token;
