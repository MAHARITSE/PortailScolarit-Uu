-- =====================================================================
--  Restauration d'une sauvegarde — Portail Scolarité Uu
-- ---------------------------------------------------------------------
--  Procédure à TESTER au moins une fois par an. Une sauvegarde jamais
--  restaurée n'est pas une sauvegarde.
--
--  En ligne de commande (WAMP) :
--    cd C:\wamp64\bin\mysql\mysql8.4.0\bin
--    mysql -u root -p portail_scolarite < D:\sauvegardes\...\schema_AAAAMMJJ.sql
--
--  Ou via phpMyAdmin : sélectionner la base > Importer > choisir le .sql
-- =====================================================================

-- 1. Vérifier ce que contient la sauvegarde AVANT d'écraser quoi que ce soit.
--    (à exécuter sur une base de test, pas en production)
SELECT 'etudiants'   AS objet, COUNT(*) AS total FROM etudiant
UNION ALL SELECT 'inscriptions', COUNT(*) FROM inscription
UNION ALL SELECT 'photos',       COUNT(*) FROM student_photo
UNION ALL SELECT 'annees',       COUNT(*) FROM annee_universitaire;

-- 2. Vérifier la cohérence après restauration
--    Aucune inscription sans étudiant (doit renvoyer 0) :
SELECT COUNT(*) AS inscriptions_orphelines
FROM inscription i
LEFT JOIN etudiant e ON e.id = i.id_etudiant
WHERE e.id IS NULL;

-- 3. Aucune photo orpheline (doit renvoyer 0) :
SELECT COUNT(*) AS photos_orphelines
FROM student_photo p
LEFT JOIN etudiant e ON e.id = p.etudiant_id
WHERE e.id IS NULL;

-- 4. Volumétrie des photos (surveiller la croissance sur 10 ans)
SELECT COUNT(*)                            AS nb_photos,
       ROUND(SUM(byte_size) / 1048576, 2)  AS total_mo,
       ROUND(AVG(byte_size) / 1024, 1)     AS moyenne_ko,
       MAX(updated_at)                     AS derniere_maj
FROM student_photo;

-- 5. Étudiants en double filière (plusieurs inscriptions sur une même année)
SELECT a.annee,
       COUNT(*) AS nb_etudiants_double_filiere
FROM (
  SELECT id_etudiant, id_annee
  FROM inscription
  GROUP BY id_etudiant, id_annee
  HAVING COUNT(*) > 1
) df
JOIN annee_universitaire a ON a.id = df.id_annee
GROUP BY a.annee
ORDER BY a.annee DESC;

-- 6. Vérifier le suivi des migrations
SELECT version, applied_at, description FROM schema_version ORDER BY version;
