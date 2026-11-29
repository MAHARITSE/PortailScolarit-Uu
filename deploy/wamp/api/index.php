<?php
/**
 * Portail Scolarité Uu — API minimale en PHP (PDO / MySQL 8).
 *
 * Lecture (une requête = tout l'état de l'application) :
 *   GET    /api/bootstrap                 Référentiel + étudiants + inscriptions
 *   GET    /api/state                     Comme bootstrap + modèles, réglages,
 *                                         année active, profils et registre
 *
 * Référentiel pédagogique :
 *   GET/POST    /api/years                Années universitaires
 *   DELETE      /api/years/{id}
 *   GET/POST    /api/levels               Niveaux (L1, L2, M1…)
 *   PUT/DELETE  /api/levels/{id}
 *
 * Étudiants :
 *   GET    /api/students                  Liste
 *   GET    /api/students/{id}             Un étudiant
 *   POST   /api/students                  Créer un étudiant
 *   PUT    /api/students/{id}             Modifier un étudiant
 *   DELETE /api/students/{id}             Supprimer (photos en cascade)
 *   GET    /api/students/{id}/photo       Renvoie la photo JPEG
 *   PUT    /api/students/{id}/photo       Enregistre une photo (multipart ou base64)
 *   DELETE /api/students/{id}/photo       Supprime la photo
 *
 * Inscriptions :
 *   GET    /api/inscriptions              Liste (filtre ?annee={id})
 *   POST   /api/inscriptions              Créer une inscription
 *   PUT    /api/inscriptions/{id}         Modifier
 *   DELETE /api/inscriptions/{id}         Supprimer
 *
 * Configuration souple (JSON) :
 *   GET/PUT  /api/templates               Modèles de documents (carte, certificat)
 *   GET/PUT  /api/settings/{key}          Paramètres (certificats, année active…)
 *   GET/PUT  /api/profiles                Profils de modèles enregistrés
 *   GET      /api/registry                Registre des certificats délivrés
 *
 * Import :
 *   POST   /api/import                    Import du JSON exporté par l'application
 *
 * Sécurité : requêtes préparées PDO partout, aucune concaténation SQL.
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');

$configFile = __DIR__ . '/config.php';
if (!is_file($configFile)) {
    http_response_code(500);
    echo json_encode([
        'error' => 'Configuration absente : copiez config.example.php en config.php.',
    ]);
    exit;
}
$config = require $configFile;

if (!empty($config['allow_cors'])) {
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
}
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// ---------------------------------------------------------------------
//  Connexion
// ---------------------------------------------------------------------

function db(array $config): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $c = $config['db'];
    $dsn = sprintf(
        'mysql:host=%s;port=%s;dbname=%s;charset=%s',
        $c['host'],
        $c['port'],
        $c['name'],
        $c['charset']
    );
    $pdo = new PDO($dsn, $c['user'], $c['pass'], [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
    ]);
    return $pdo;
}

function fail(string $message, int $status = 400): void
{
    http_response_code($status);
    echo json_encode(['error' => $message], JSON_UNESCAPED_UNICODE);
    exit;
}

function ok(mixed $data, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function body(): array
{
    $raw = file_get_contents('php://input') ?: '';
    $parsed = json_decode($raw, true);
    return is_array($parsed) ? $parsed : [];
}

/** Convertit 'AAAA-MM-JJ' en date SQL ou null (jamais de date invalide en base). */
function sqlDate(?string $value): ?string
{
    $value = trim((string) $value);
    if ($value === '') {
        return null;
    }
    $d = DateTimeImmutable::createFromFormat('Y-m-d', $value);
    return ($d && $d->format('Y-m-d') === $value) ? $value : null;
}

function audit(PDO $pdo, string $action, string $entity, ?int $id, array $details = []): void
{
    $stmt = $pdo->prepare(
        'INSERT INTO audit_log (actor, action, entity, entity_id, details)
         VALUES (:actor, :action, :entity, :entity_id, :details)'
    );
    $stmt->execute([
        ':actor'    => $_SERVER['REMOTE_ADDR'] ?? '',
        ':action'   => $action,
        ':entity'   => $entity,
        ':entity_id'=> $id,
        ':details'  => json_encode($details, JSON_UNESCAPED_UNICODE),
    ]);
}

// ---------------------------------------------------------------------
//  Routage
// ---------------------------------------------------------------------

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$path   = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$path   = preg_replace('#^.*?/api#', '/api', $path) ?? $path;
$path   = rtrim($path, '/');

$pdo = db($config);

// --- Configuration souple : lecture / écriture de JSON --------------
/**
 * Renvoie le contenu JSON d'une ligne de `app_setting`, ou `$default`.
 */
function readSetting(PDO $pdo, string $key, mixed $default = null): mixed
{
    $stmt = $pdo->prepare('SELECT payload FROM app_setting WHERE setting_key = ?');
    $stmt->execute([$key]);
    $raw = $stmt->fetchColumn();
    if ($raw === false) {
        return $default;
    }
    $decoded = json_decode((string) $raw, true);
    return $decoded === null ? $default : $decoded;
}

/** Enregistre (ou remplace) le contenu JSON d'une ligne de `app_setting`. */
function writeSetting(PDO $pdo, string $key, mixed $value): void
{
    $stmt = $pdo->prepare(
        'INSERT INTO app_setting (setting_key, payload) VALUES (:k, :p)
         ON DUPLICATE KEY UPDATE payload = VALUES(payload)'
    );
    $stmt->execute([
        ':k' => $key,
        ':p' => json_encode($value, JSON_UNESCAPED_UNICODE),
    ]);
}

// --- GET /api/state -------------------------------------------------
// État complet de l'application : tout ce que le front stockait en
// localStorage, en une seule requête (au démarrage).
if ($method === 'GET' && $path === '/api/state') {
    $state = [
        'database' => [
            'annees'    => $pdo->query('SELECT id, annee FROM annee_universitaire ORDER BY annee')->fetchAll(),
            'facultes'  => $pdo->query('SELECT id, faculte, logo FROM faculte ORDER BY faculte')->fetchAll(),
            'domaines'  => $pdo->query('SELECT id, domaine, id_faculte AS idFaculte FROM domaine ORDER BY domaine')->fetchAll(),
            'mentions'  => $pdo->query('SELECT id, mention, id_domaine AS idDomaine FROM mention ORDER BY mention')->fetchAll(),
            'niveaux'   => $pdo->query('SELECT id, niveau, grade FROM niveau ORDER BY id')->fetchAll(),
            'parcours'  => $pdo->query('SELECT id, parcours, id_mention AS idMention, id_niveau AS idNiveau FROM parcours ORDER BY parcours')->fetchAll(),
            'etudiants' => $pdo->query(
                'SELECT id, nom, prenom,
                        DATE_FORMAT(date_naissance, "%Y-%m-%d") AS dateNaissance,
                        lieu_naissance AS lieuNaissance, sexe, telephone,
                        adresse, email, numero_cin AS numeroCin,
                        DATE_FORMAT(date_cin, "%Y-%m-%d") AS dateCin,
                        lieu_delivrance AS lieuDelivrance, nationalite,
                        nom_pere AS nomPere, nom_mere AS nomMere
                 FROM etudiant ORDER BY nom, prenom'
            )->fetchAll(),
            'inscriptions' => $pdo->query(
                'SELECT id, id_etudiant AS idEtudiant, id_niveau AS idNiveau,
                        id_annee AS idAnnee, id_mention AS idMention,
                        id_parcours AS idParcours, num_inscription AS numInscription,
                        num_inscription_pedagogique AS numInscriptionPedagogique,
                        reference, custom_values AS customValues,
                        numero_certificat AS numeroCertificat,
                        DATE_FORMAT(date_delivrance, "%Y-%m-%d") AS dateDelivrance,
                        certificate_token AS certificateToken
                 FROM inscription ORDER BY id'
            )->fetchAll(),
        ],
        'templates'     => readSetting($pdo, 'document_templates', null),
        'certSettings'  => readSetting($pdo, 'certificate_settings', null),
        'activeAnnee'   => readSetting($pdo, 'active_annee', null),
        'profiles'      => readSetting($pdo, 'saved_profiles', []),
        'registry'      => readSetting($pdo, 'certificate_registry', []),
    ];
    foreach ($state['database']['inscriptions'] as &$row) {
        $row['customValues'] = $row['customValues']
            ? (json_decode((string) $row['customValues'], true) ?: new stdClass())
            : new stdClass();
    }
    unset($row);
    ok($state);
}

// --- GET/PUT /api/templates -----------------------------------------
if ($path === '/api/templates') {
    if ($method === 'GET') {
        ok(readSetting($pdo, 'document_templates', new stdClass()));
    }
    if ($method === 'PUT' || $method === 'POST') {
        $in = body();
        if (!isset($in['carte']) && !isset($in['certificat'])) {
            fail('Objet attendu : { carte: {...}, certificat: {...} }.');
        }
        writeSetting($pdo, 'document_templates', $in);
        audit($pdo, 'update', 'document_templates', null);
        ok(['ok' => true]);
    }
}

// --- GET/PUT /api/settings/{key} ------------------------------------
if (preg_match('#^/api/settings/([a-z_]+)$#', $path, $m)) {
    $key = $m[1];
    if ($method === 'GET') {
        ok(readSetting($pdo, $key, null));
    }
    if ($method === 'PUT' || $method === 'POST') {
        writeSetting($pdo, $key, body());
        audit($pdo, 'update', 'setting:' . $key, null);
        ok(['ok' => true]);
    }
}

// --- GET/PUT /api/profiles ------------------------------------------
if ($path === '/api/profiles') {
    if ($method === 'GET') {
        ok(readSetting($pdo, 'saved_profiles', []));
    }
    if ($method === 'PUT' || $method === 'POST') {
        $in = body();
        if (!is_array($in)) {
            fail('Tableau de profils attendu.');
        }
        writeSetting($pdo, 'saved_profiles', $in);
        audit($pdo, 'update', 'saved_profiles', null);
        ok(['ok' => true]);
    }
}

// --- GET /api/registry ----------------------------------------------
if ($method === 'GET' && $path === '/api/registry') {
    ok(readSetting($pdo, 'certificate_registry', []));
}

// --- Référentiel : années -------------------------------------------
if ($path === '/api/years') {
    if ($method === 'GET') {
        ok($pdo->query('SELECT id, annee FROM annee_universitaire ORDER BY annee')->fetchAll());
    }
    if ($method === 'POST') {
        $annee = trim((string) (body()['annee'] ?? ''));
        if (!preg_match('/^\d{4}-\d{4}$/', $annee)) {
            fail('Format attendu : AAAA-AAAA (ex. 2025-2026).');
        }
        $stmt = $pdo->prepare('INSERT INTO annee_universitaire (annee) VALUES (?)');
        $stmt->execute([$annee]);
        $id = (int) $pdo->lastInsertId();
        audit($pdo, 'insert', 'annee_universitaire', $id, ['annee' => $annee]);
        ok(['id' => $id, 'annee' => $annee], 201);
    }
}
if (preg_match('#^/api/years/(\d+)$#', $path, $m) && $method === 'DELETE') {
    $stmt = $pdo->prepare('DELETE FROM annee_universitaire WHERE id = ?');
    $stmt->execute([(int) $m[1]]);
    audit($pdo, 'delete', 'annee_universitaire', (int) $m[1]);
    ok(['ok' => true]);
}

// --- Référentiel : niveaux ------------------------------------------
if ($path === '/api/levels') {
    if ($method === 'GET') {
        ok($pdo->query('SELECT id, niveau, grade FROM niveau ORDER BY id')->fetchAll());
    }
    if ($method === 'POST') {
        $in = body();
        $niveau = trim((string) ($in['niveau'] ?? ''));
        if ($niveau === '') {
            fail('Le champ « niveau » est obligatoire.');
        }
        $stmt = $pdo->prepare('INSERT INTO niveau (niveau, grade) VALUES (?, ?)');
        $stmt->execute([$niveau, (string) ($in['grade'] ?? '')]);
        $id = (int) $pdo->lastInsertId();
        audit($pdo, 'insert', 'niveau', $id);
        ok(['id' => $id], 201);
    }
}
if (preg_match('#^/api/levels/(\d+)$#', $path, $m)) {
    $id = (int) $m[1];
    if ($method === 'PUT') {
        $in = body();
        $stmt = $pdo->prepare('UPDATE niveau SET niveau = ?, grade = ? WHERE id = ?');
        $stmt->execute([
            (string) ($in['niveau'] ?? ''),
            (string) ($in['grade'] ?? ''),
            $id,
        ]);
        audit($pdo, 'update', 'niveau', $id);
        ok(['ok' => true]);
    }
    if ($method === 'DELETE') {
        $stmt = $pdo->prepare('DELETE FROM niveau WHERE id = ?');
        $stmt->execute([$id]);
        audit($pdo, 'delete', 'niveau', $id);
        ok(['ok' => true]);
    }
}

// --- Inscriptions ---------------------------------------------------
if ($path === '/api/inscriptions') {
    if ($method === 'GET') {
        $annee = isset($_GET['annee']) ? (int) $_GET['annee'] : 0;
        $sql = 'SELECT id, id_etudiant AS idEtudiant, id_niveau AS idNiveau,
                       id_annee AS idAnnee, id_mention AS idMention,
                       id_parcours AS idParcours, num_inscription AS numInscription,
                       num_inscription_pedagogique AS numInscriptionPedagogique,
                       reference, custom_values AS customValues,
                       numero_certificat AS numeroCertificat,
                       DATE_FORMAT(date_delivrance, "%Y-%m-%d") AS dateDelivrance,
                       certificate_token AS certificateToken
                FROM inscription';
        $params = [];
        if ($annee > 0) {
            $sql .= ' WHERE id_annee = ?';
            $params[] = $annee;
        }
        $sql .= ' ORDER BY id';
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $rows = $stmt->fetchAll();
        foreach ($rows as &$row) {
            $row['customValues'] = $row['customValues']
                ? (json_decode((string) $row['customValues'], true) ?: new stdClass())
                : new stdClass();
        }
        unset($row);
        ok($rows);
    }
    if ($method === 'POST') {
        $in = body();
        foreach (['idEtudiant', 'idNiveau', 'idAnnee', 'idMention'] as $required) {
            if (empty($in[$required])) {
                fail("Le champ « $required » est obligatoire.");
            }
        }
        $stmt = $pdo->prepare(
            'INSERT INTO inscription
                (id_etudiant, id_niveau, id_annee, id_mention, id_parcours,
                 num_inscription, num_inscription_pedagogique, reference,
                 custom_values, numero_certificat, date_delivrance,
                 certificate_token)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
        );
        $stmt->execute([
            (int) $in['idEtudiant'],
            (int) $in['idNiveau'],
            (int) $in['idAnnee'],
            (int) $in['idMention'],
            !empty($in['idParcours']) ? (int) $in['idParcours'] : null,
            (string) ($in['numInscription'] ?? ''),
            (string) ($in['numInscriptionPedagogique'] ?? ''),
            (string) ($in['reference'] ?? ''),
            !empty($in['customValues'])
                ? json_encode($in['customValues'], JSON_UNESCAPED_UNICODE)
                : null,
            (string) ($in['numeroCertificat'] ?? ''),
            sqlDate($in['dateDelivrance'] ?? null),
            (string) ($in['certificateToken'] ?? ''),
        ]);
        $id = (int) $pdo->lastInsertId();
        audit($pdo, 'insert', 'inscription', $id);
        ok(['id' => $id], 201);
    }
}
if (preg_match('#^/api/inscriptions/(\d+)$#', $path, $m)) {
    $id = (int) $m[1];
    if ($method === 'PUT') {
        $in = body();
        $sets = [];
        $params = [];
        $map = [
            'idNiveau' => 'id_niveau',
            'idAnnee' => 'id_annee',
            'idMention' => 'id_mention',
            'numInscription' => 'num_inscription',
            'numInscriptionPedagogique' => 'num_inscription_pedagogique',
            'reference' => 'reference',
            'numeroCertificat' => 'numero_certificat',
            'certificateToken' => 'certificate_token',
        ];
        foreach ($map as $jsKey => $col) {
            if (array_key_exists($jsKey, $in)) {
                $sets[] = "$col = :$col";
                $params[":$col"] = is_int($in[$jsKey]) ? $in[$jsKey] : (string) $in[$jsKey];
            }
        }
        if (array_key_exists('idParcours', $in)) {
            $sets[] = 'id_parcours = :id_parcours';
            $params[':id_parcours'] = !empty($in['idParcours']) ? (int) $in['idParcours'] : null;
        }
        if (array_key_exists('dateDelivrance', $in)) {
            $sets[] = 'date_delivrance = :date_delivrance';
            $params[':date_delivrance'] = sqlDate($in['dateDelivrance']);
        }
        if (array_key_exists('customValues', $in)) {
            $sets[] = 'custom_values = :custom_values';
            $params[':custom_values'] = !empty($in['customValues'])
                ? json_encode($in['customValues'], JSON_UNESCAPED_UNICODE)
                : null;
        }
        if (!$sets) {
            fail('Aucun champ à mettre à jour.');
        }
        $params[':id'] = $id;
        $stmt = $pdo->prepare('UPDATE inscription SET ' . implode(', ', $sets) . ' WHERE id = :id');
        $stmt->execute($params);
        audit($pdo, 'update', 'inscription', $id);
        ok(['ok' => true]);
    }
    if ($method === 'DELETE') {
        $stmt = $pdo->prepare('DELETE FROM inscription WHERE id = ?');
        $stmt->execute([$id]);
        audit($pdo, 'delete', 'inscription', $id);
        ok(['ok' => true]);
    }
}

// --- GET /api/bootstrap ---------------------------------------------
if ($method === 'GET' && $path === '/api/bootstrap') {
    $out = [
        'annees'    => $pdo->query('SELECT id, annee FROM annee_universitaire ORDER BY annee')->fetchAll(),
        'facultes'  => $pdo->query('SELECT id, faculte, logo FROM faculte ORDER BY faculte')->fetchAll(),
        'domaines'  => $pdo->query('SELECT id, domaine, id_faculte AS idFaculte FROM domaine ORDER BY domaine')->fetchAll(),
        'mentions'  => $pdo->query('SELECT id, mention, id_domaine AS idDomaine FROM mention ORDER BY mention')->fetchAll(),
        'niveaux'   => $pdo->query('SELECT id, niveau, grade FROM niveau ORDER BY id')->fetchAll(),
        'parcours'  => $pdo->query('SELECT id, parcours, id_mention AS idMention, id_niveau AS idNiveau FROM parcours ORDER BY parcours')->fetchAll(),
        'etudiants' => $pdo->query(
            'SELECT id, nom, prenom,
                    DATE_FORMAT(date_naissance, "%Y-%m-%d") AS dateNaissance,
                    lieu_naissance AS lieuNaissance, sexe, telephone,
                    adresse, email, numero_cin AS numeroCin,
                    DATE_FORMAT(date_cin, "%Y-%m-%d") AS dateCin,
                    lieu_delivrance AS lieuDelivrance, nationalite,
                    nom_pere AS nomPere, nom_mere AS nomMere
             FROM etudiant ORDER BY nom, prenom'
        )->fetchAll(),
        'inscriptions' => $pdo->query(
            'SELECT id, id_etudiant AS idEtudiant, id_niveau AS idNiveau,
                    id_annee AS idAnnee, id_mention AS idMention,
                    id_parcours AS idParcours, num_inscription AS numInscription,
                    num_inscription_pedagogique AS numInscriptionPedagogique,
                    reference, custom_values AS customValues,
                    numero_certificat AS numeroCertificat,
                    DATE_FORMAT(date_delivrance, "%Y-%m-%d") AS dateDelivrance,
                    certificate_token AS certificateToken
             FROM inscription ORDER BY id'
        )->fetchAll(),
    ];

    // customValues est stocké en JSON : on le renvoie déjà décodé
    foreach ($out['inscriptions'] as &$row) {
        $row['customValues'] = $row['customValues']
            ? (json_decode((string) $row['customValues'], true) ?: new stdClass())
            : new stdClass();
    }
    unset($row);

    ok($out);
}

// --- Routes /api/students/{id}/photo --------------------------------
if (preg_match('#^/api/students/(\d+)/photo$#', $path, $m)) {
    $studentId = (int) $m[1];

    if ($method === 'GET') {
        $stmt = $pdo->prepare('SELECT data, content_type FROM student_photo WHERE etudiant_id = ?');
        $stmt->execute([$studentId]);
        $row = $stmt->fetch();
        if (!$row) {
            fail('Aucune photo pour cet étudiant.', 404);
        }
        header('Content-Type: ' . $row['content_type']);
        header('Cache-Control: public, max-age=86400');
        header('Content-Length: ' . strlen((string) $row['data']));
        echo $row['data'];
        exit;
    }

    if ($method === 'PUT' || $method === 'POST') {
        $binary = null;

        // Cas 1 : multipart/form-data (champ « photo »)
        if (!empty($_FILES['photo']['tmp_name']) && is_uploaded_file($_FILES['photo']['tmp_name'])) {
            if ((int) $_FILES['photo']['size'] > (int) $config['max_photo_bytes']) {
                fail('Photo trop volumineuse.', 413);
            }
            $binary = file_get_contents($_FILES['photo']['tmp_name']);
        } else {
            // Cas 2 : JSON { "dataUrl": "data:image/jpeg;base64,..." }
            $dataUrl = (string) (body()['dataUrl'] ?? '');
            if (!preg_match('#^data:(image/[a-z+]+);base64,(.+)$#is', $dataUrl, $mm)) {
                fail('Format attendu : data URL base64 ou fichier multipart.');
            }
            $binary = base64_decode($mm[2], true);
            if ($binary === false) {
                fail('Base64 invalide.');
            }
            if (strlen($binary) > (int) $config['max_photo_bytes']) {
                fail('Photo trop volumineuse.', 413);
            }
            $contentType = strtolower($mm[1]);
        }
        $contentType = $contentType ?? 'image/jpeg';

        $size = @getimagesizefromstring($binary);
        if ($size === false) {
            fail('Le contenu fourni n’est pas une image valide.');
        }

        // Vérifie que l'étudiant existe (contrainte FK explicite et lisible)
        $check = $pdo->prepare('SELECT 1 FROM etudiant WHERE id = ?');
        $check->execute([$studentId]);
        if (!$check->fetchColumn()) {
            fail('Étudiant introuvable.', 404);
        }

        $stmt = $pdo->prepare(
            'INSERT INTO student_photo
                (etudiant_id, data, content_type, width_px, height_px, byte_size)
             VALUES (:id, :data, :type, :w, :h, :size)
             ON DUPLICATE KEY UPDATE
                data = VALUES(data), content_type = VALUES(content_type),
                width_px = VALUES(width_px), height_px = VALUES(height_px),
                byte_size = VALUES(byte_size)'
        );
        $stmt->bindValue(':id', $studentId, PDO::PARAM_INT);
        $stmt->bindValue(':data', $binary, PDO::PARAM_LOB);
        $stmt->bindValue(':type', $contentType);
        $stmt->bindValue(':w', $size[0], PDO::PARAM_INT);
        $stmt->bindValue(':h', $size[1], PDO::PARAM_INT);
        $stmt->bindValue(':size', strlen($binary), PDO::PARAM_INT);
        $stmt->execute();

        audit($pdo, 'update', 'student_photo', $studentId, ['bytes' => strlen($binary)]);
        ok(['ok' => true, 'bytes' => strlen($binary), 'width' => $size[0], 'height' => $size[1]]);
    }

    if ($method === 'DELETE') {
        $stmt = $pdo->prepare('DELETE FROM student_photo WHERE etudiant_id = ?');
        $stmt->execute([$studentId]);
        audit($pdo, 'delete', 'student_photo', $studentId);
        ok(['ok' => true]);
    }
}

// --- Routes /api/students[/{id}] ------------------------------------
if ($path === '/api/students' && $method === 'POST') {
    $in = body();
    foreach (['nom', 'prenom'] as $required) {
        if (trim((string) ($in[$required] ?? '')) === '') {
            fail("Le champ « $required » est obligatoire.");
        }
    }
    $stmt = $pdo->prepare(
        'INSERT INTO etudiant
            (nom, prenom, date_naissance, lieu_naissance, sexe, telephone,
             adresse, email, numero_cin, date_cin, lieu_delivrance,
             nationalite, nom_pere, nom_mere)
         VALUES (:nom, :prenom, :dn, :ln, :sexe, :tel, :adresse, :email,
                 :cin, :dc, :ld, :nat, :pere, :mere)'
    );
    $stmt->execute([
        ':nom'     => trim((string) $in['nom']),
        ':prenom'  => trim((string) $in['prenom']),
        ':dn'      => sqlDate($in['dateNaissance'] ?? null),
        ':ln'      => (string) ($in['lieuNaissance'] ?? ''),
        ':sexe'    => (string) ($in['sexe'] ?? ''),
        ':tel'     => (string) ($in['telephone'] ?? ''),
        ':adresse' => (string) ($in['adresse'] ?? ''),
        ':email'   => (string) ($in['email'] ?? ''),
        ':cin'     => (string) ($in['numeroCin'] ?? ''),
        ':dc'      => sqlDate($in['dateCin'] ?? null),
        ':ld'      => (string) ($in['lieuDelivrance'] ?? ''),
        ':nat'     => (string) ($in['nationalite'] ?? ''),
        ':pere'    => (string) ($in['nomPere'] ?? ''),
        ':mere'    => (string) ($in['nomMere'] ?? ''),
    ]);
    $id = (int) $pdo->lastInsertId();
    audit($pdo, 'insert', 'etudiant', $id);
    ok(['id' => $id], 201);
}

if (preg_match('#^/api/students/(\d+)$#', $path, $m)) {
    $id = (int) $m[1];

    if ($method === 'GET') {
        $stmt = $pdo->prepare(
            'SELECT id, nom, prenom,
                    DATE_FORMAT(date_naissance, "%Y-%m-%d") AS dateNaissance,
                    lieu_naissance AS lieuNaissance, sexe, telephone,
                    adresse, email, numero_cin AS numeroCin,
                    DATE_FORMAT(date_cin, "%Y-%m-%d") AS dateCin,
                    lieu_delivrance AS lieuDelivrance, nationalite,
                    nom_pere AS nomPere, nom_mere AS nomMere
             FROM etudiant WHERE id = ?'
        );
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        if (!$row) {
            fail('Étudiant introuvable.', 404);
        }
        ok($row);
    }

    if ($method === 'PUT') {
        $in = body();
        $fields = [
            'nom'             => 'nom',
            'prenom'          => 'prenom',
            'lieuNaissance'   => 'lieu_naissance',
            'sexe'            => 'sexe',
            'telephone'       => 'telephone',
            'adresse'         => 'adresse',
            'email'           => 'email',
            'numeroCin'       => 'numero_cin',
            'lieuDelivrance'  => 'lieu_delivrance',
            'nationalite'     => 'nationalite',
            'nomPere'         => 'nom_pere',
            'nomMere'         => 'nom_mere',
        ];
        $sets = [];
        $params = [];
        foreach ($fields as $jsKey => $col) {
            if (array_key_exists($jsKey, $in)) {
                $sets[] = "$col = :$col";
                $params[":$col"] = (string) $in[$jsKey];
            }
        }
        foreach (['dateNaissance' => 'date_naissance', 'dateCin' => 'date_cin'] as $jsKey => $col) {
            if (array_key_exists($jsKey, $in)) {
                $sets[] = "$col = :$col";
                $params[":$col"] = sqlDate($in[$jsKey]);
            }
        }
        if (!$sets) {
            fail('Aucun champ à mettre à jour.');
        }
        $params[':id'] = $id;
        $stmt = $pdo->prepare('UPDATE etudiant SET ' . implode(', ', $sets) . ' WHERE id = :id');
        $stmt->execute($params);
        audit($pdo, 'update', 'etudiant', $id);
        ok(['ok' => true]);
    }

    if ($method === 'DELETE') {
        $stmt = $pdo->prepare('DELETE FROM etudiant WHERE id = ?');
        $stmt->execute([$id]);
        audit($pdo, 'delete', 'etudiant', $id);
        ok(['ok' => true]);
    }
}

// --- POST /api/import -----------------------------------------------
// Reçoit l'export JSON de l'application (bouton « Sauvegarde ») et
// remplit la base. Les photos en data URL sont décodées vers MEDIUMBLOB.
if ($method === 'POST' && $path === '/api/import') {
    $in = body();
    $db = $in['database'] ?? $in; // tolère les deux formes
    if (!is_array($db) || !isset($db['annees'])) {
        fail('Payload invalide : clé « database » (ou « annees ») attendue.');
    }

    $map = []; // id JSON -> id SQL

    $pdo->beginTransaction();
    try {
        foreach (($db['annees'] ?? []) as $a) {
            $stmt = $pdo->prepare(
                'INSERT INTO annee_universitaire (annee) VALUES (?)
                 ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)'
            );
            $stmt->execute([(string) $a['annee']]);
            $map['annees'][(int) $a['id']] = (int) $pdo->lastInsertId();
        }
        foreach (($db['facultes'] ?? []) as $f) {
            $stmt = $pdo->prepare(
                'INSERT INTO faculte (faculte, logo) VALUES (?, ?)
                 ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)'
            );
            $stmt->execute([(string) $f['faculte'], $f['logo'] ?? null]);
            $map['facultes'][(int) $f['id']] = (int) $pdo->lastInsertId();
        }
        foreach (($db['domaines'] ?? []) as $d) {
            $stmt = $pdo->prepare(
                'INSERT INTO domaine (domaine, id_faculte) VALUES (?, ?)'
            );
            $stmt->execute([
                (string) $d['domaine'],
                $map['facultes'][(int) $d['idFaculte']] ?? (int) $d['idFaculte'],
            ]);
            $map['domaines'][(int) $d['id']] = (int) $pdo->lastInsertId();
        }
        foreach (($db['mentions'] ?? []) as $mn) {
            $stmt = $pdo->prepare('INSERT INTO mention (mention, id_domaine) VALUES (?, ?)');
            $stmt->execute([
                (string) $mn['mention'],
                $map['domaines'][(int) $mn['idDomaine']] ?? (int) $mn['idDomaine'],
            ]);
            $map['mentions'][(int) $mn['id']] = (int) $pdo->lastInsertId();
        }
        foreach (($db['niveaux'] ?? []) as $n) {
            $stmt = $pdo->prepare(
                'INSERT INTO niveau (niveau, grade) VALUES (?, ?)
                 ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)'
            );
            $stmt->execute([(string) $n['niveau'], (string) $n['grade']]);
            $map['niveaux'][(int) $n['id']] = (int) $pdo->lastInsertId();
        }
        foreach (($db['parcours'] ?? []) as $p) {
            $stmt = $pdo->prepare(
                'INSERT INTO parcours (parcours, id_mention, id_niveau) VALUES (?, ?, ?)'
            );
            $stmt->execute([
                (string) $p['parcours'],
                $map['mentions'][(int) $p['idMention']] ?? (int) $p['idMention'],
                $map['niveaux'][(int) $p['idNiveau']] ?? (int) $p['idNiveau'],
            ]);
            $map['parcours'][(int) $p['id']] = (int) $pdo->lastInsertId();
        }

        $insertStudent = $pdo->prepare(
            'INSERT INTO etudiant
                (nom, prenom, date_naissance, lieu_naissance, sexe, telephone,
                 adresse, email, numero_cin, date_cin, lieu_delivrance,
                 nationalite, nom_pere, nom_mere)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
        );
        $insertPhoto = $pdo->prepare(
            'INSERT INTO student_photo
                (etudiant_id, data, content_type, width_px, height_px, byte_size)
             VALUES (?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE data = VALUES(data), byte_size = VALUES(byte_size)'
        );

        $photoCount = 0;
        foreach (($db['etudiants'] ?? []) as $e) {
            $insertStudent->execute([
                trim((string) $e['nom']),
                trim((string) $e['prenom']),
                sqlDate($e['dateNaissance'] ?? null),
                (string) ($e['lieuNaissance'] ?? ''),
                (string) ($e['sexe'] ?? ''),
                (string) ($e['telephone'] ?? ''),
                (string) ($e['adresse'] ?? ''),
                (string) ($e['email'] ?? ''),
                (string) ($e['numeroCin'] ?? ''),
                sqlDate($e['dateCin'] ?? null),
                (string) ($e['lieuDelivrance'] ?? ''),
                (string) ($e['nationalite'] ?? ''),
                (string) ($e['nomPere'] ?? ''),
                (string) ($e['nomMere'] ?? ''),
            ]);
            $studentId = (int) $pdo->lastInsertId();
            $map['etudiants'][(int) $e['id']] = $studentId;

            // Photo : data URL base64 -> octets bruts
            $dataUrl = (string) ($e['photo'] ?? '');
            if (preg_match('#^data:(image/[a-z+]+);base64,(.+)$#is', $dataUrl, $mm)) {
                $binary = base64_decode($mm[2], true);
                if ($binary !== false && $binary !== '') {
                    $size = @getimagesizefromstring($binary);
                    $insertPhoto->bindValue(1, $studentId, PDO::PARAM_INT);
                    $insertPhoto->bindValue(2, $binary, PDO::PARAM_LOB);
                    $insertPhoto->bindValue(3, strtolower($mm[1]));
                    $insertPhoto->bindValue(4, $size ? $size[0] : null, $size ? PDO::PARAM_INT : PDO::PARAM_NULL);
                    $insertPhoto->bindValue(5, $size ? $size[1] : null, $size ? PDO::PARAM_INT : PDO::PARAM_NULL);
                    $insertPhoto->bindValue(6, strlen($binary), PDO::PARAM_INT);
                    $insertPhoto->execute();
                    $photoCount++;
                }
            }
        }

        $insertInscription = $pdo->prepare(
            'INSERT INTO inscription
                (id_etudiant, id_niveau, id_annee, id_mention, id_parcours,
                 num_inscription, num_inscription_pedagogique, reference,
                 custom_values, numero_certificat, date_delivrance,
                 certificate_token)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
        );
        foreach (($db['inscriptions'] ?? []) as $i) {
            $insertInscription->execute([
                $map['etudiants'][(int) $i['idEtudiant']] ?? (int) $i['idEtudiant'],
                $map['niveaux'][(int) $i['idNiveau']] ?? (int) $i['idNiveau'],
                $map['annees'][(int) $i['idAnnee']] ?? (int) $i['idAnnee'],
                $map['mentions'][(int) $i['idMention']] ?? (int) $i['idMention'],
                isset($i['idParcours']) && $i['idParcours'] !== null
                    ? ($map['parcours'][(int) $i['idParcours']] ?? (int) $i['idParcours'])
                    : null,
                (string) ($i['numInscription'] ?? ''),
                (string) ($i['numInscriptionPedagogique'] ?? ''),
                (string) ($i['reference'] ?? ''),
                !empty($i['customValues'])
                    ? json_encode($i['customValues'], JSON_UNESCAPED_UNICODE)
                    : null,
                (string) ($i['numeroCertificat'] ?? ''),
                sqlDate($i['dateDelivrance'] ?? null),
                (string) ($i['certificateToken'] ?? ''),
            ]);
        }

        audit($pdo, 'import', 'database', null, [
            'etudiants'   => count($db['etudiants'] ?? []),
            'inscriptions'=> count($db['inscriptions'] ?? []),
            'photos'      => $photoCount,
        ]);

        $pdo->commit();
        ok([
            'ok'          => true,
            'etudiants'   => count($db['etudiants'] ?? []),
            'inscriptions'=> count($db['inscriptions'] ?? []),
            'photos'      => $photoCount,
        ]);
    } catch (Throwable $e) {
        $pdo->rollBack();
        fail('Import annulé : ' . $e->getMessage(), 500);
    }
}

fail('Route inconnue : ' . $method . ' ' . $path, 404);
