<?php
/**
 * Portail Scolarité Uu — API PHP (PDO / MySQL 8 obligatoire pour WAMP).
 *
 * Routes :
 *   GET       /api/health                 Vérifie MySQL (refuse MariaDB) + compteurs
 *   GET       /api/version                Empreinte légère de révision (synchro multi-appareils temps réel)
 *   GET       /api/bootstrap              Référentiel + étudiants + photos + inscriptions + réglages
 *   PUT|POST  /api/database               Synchronisation complète transactionnelle vers MySQL
 *   PUT|POST  /api/settings/{key}         Enregistre un réglage applicatif (JSON) dans app_setting
 *   GET       /api/students/{id}          Un étudiant
 *   POST      /api/students               Créer un étudiant
 *   PUT       /api/students/{id}          Modifier un étudiant
 *   DELETE    /api/students/{id}          Supprimer (photos en cascade)
 *   GET       /api/students/{id}/photo    Renvoie la photo JPEG
 *   PUT|POST  /api/students/{id}/photo    Enregistre une photo (multipart ou base64 -> MEDIUMBLOB)
 *   DELETE    /api/students/{id}/photo    Supprime la photo
 *   POST      /api/import                 Import du JSON exporté par l'application
 *
 * Compatibilité Apache : si mod_rewrite n'est pas actif, toutes les routes
 * fonctionnent aussi via `api/index.php?route=/api/bootstrap`.
 *
 * Sécurité : requêtes préparées PDO partout, aucune concaténation SQL sur données utilisateur.
 */

declare(strict_types=1);

// Empêche PHP (souvent display_errors=On sous WAMP) de corrompre les réponses JSON.
@ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');

// ---------------------------------------------------------------------
//  Configuration (config.php prioritaire, sinon défaut WAMP MySQL local)
// ---------------------------------------------------------------------

$defaultConfig = [
    'db' => [
        'driver'        => 'mysql',
        'require_mysql' => true,
        'host'          => getenv('PSU_DB_HOST') ?: '127.0.0.1',
        'port'          => getenv('PSU_DB_PORT') ?: '3306',
        'name'          => getenv('PSU_DB_NAME') ?: 'portail_scolarite',
        'user'          => getenv('PSU_DB_USER') ?: 'root',
        'pass'          => getenv('PSU_DB_PASS') ?: '',
        'charset'       => 'utf8mb4',
    ],
    'auto_init_schema' => true,
    'max_photo_bytes'  => 2 * 1024 * 1024,
    'allow_cors'       => true,
];

$configFile   = __DIR__ . '/config.php';
$configSource = 'wamp-default';
$config       = $defaultConfig;

if (is_file($configFile)) {
    $loaded = require $configFile;
    if (is_array($loaded)) {
        $config       = array_merge($defaultConfig, $loaded);
        $config['db'] = array_merge($defaultConfig['db'], is_array($loaded['db'] ?? null) ? $loaded['db'] : []);
        $configSource = 'config.php';
    }
}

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
//  Helpers JSON & Validation
// ---------------------------------------------------------------------

function fail(string $message, int $status = 400, ?string $code = null, array $extra = []): void
{
    http_response_code($status);
    $payload = array_merge(['ok' => false, 'error' => $message], $extra);
    if ($code !== null) {
        $payload['code'] = $code;
    }
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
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
    $raw    = file_get_contents('php://input') ?: '';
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
        ':actor'     => $_SERVER['REMOTE_ADDR'] ?? '',
        ':action'    => $action,
        ':entity'    => $entity,
        ':entity_id' => $id,
        ':details'   => json_encode($details, JSON_UNESCAPED_UNICODE),
    ]);
}

/**
 * Découpe un script DDL (schema.sql) en instructions SQL individuelles
 * en ignorant les commentaires `-- ...` et les `;` à l'intérieur des chaînes `'...'`.
 *
 * @return list<string>
 */
function splitSqlStatements(string $sql): array
{
    $statements = [];
    $current    = '';
    $inSingle   = false;
    $len        = strlen($sql);

    for ($i = 0; $i < $len; $i++) {
        $ch   = $sql[$i];
        $next = ($i + 1 < $len) ? $sql[$i + 1] : '';

        if (!$inSingle && $ch === '-' && $next === '-') {
            // Saute jusqu'à la fin de ligne
            while ($i < $len && $sql[$i] !== "\n") {
                $i++;
            }
            continue;
        }

        if ($ch === "'") {
            if ($inSingle && $next === "'") {
                $current .= "''";
                $i++;
                continue;
            }
            if ($inSingle && $i > 0 && $sql[$i - 1] === '\\') {
                $current .= $ch;
                continue;
            }
            $inSingle = !$inSingle;
            $current .= $ch;
            continue;
        }

        if (!$inSingle && $ch === ';') {
            $trimmed = trim($current);
            if ($trimmed !== '') {
                $statements[] = $trimmed;
            }
            $current = '';
            continue;
        }

        $current .= $ch;
    }

    $trimmed = trim($current);
    if ($trimmed !== '') {
        $statements[] = $trimmed;
    }

    return $statements;
}

// ---------------------------------------------------------------------
//  Connexion MySQL stricte (refuse MariaDB) + auto-init base vide
// ---------------------------------------------------------------------

/**
 * @return array{pdo: PDO, meta: array{engine: string, version: string, comment: string, host: string, port: string, database: string, configSource: string}}
 */
function connectMySql(array $config, string $configSource): array
{
    static $cached = null;
    if (is_array($cached)) {
        return $cached;
    }

    if (!extension_loaded('pdo_mysql')) {
        fail(
            'Extension PHP pdo_mysql manquante. Dans WampServer : activez pdo_mysql dans PHP > Extensions PHP.',
            500,
            'PDO_MYSQL_MISSING'
        );
    }

    $c = $config['db'];
    $driver = strtolower((string) ($c['driver'] ?? 'mysql'));
    if ($driver !== 'mysql') {
        fail(
            "Pilote de base de données non autorisé (« $driver »). La version WAMP force l'utilisation du serveur MySQL.",
            500,
            'MYSQL_DRIVER_REQUIRED'
        );
    }

    $host    = (string) ($c['host'] ?? '127.0.0.1');
    $port    = (string) ($c['port'] ?? '3306');
    $dbName  = (string) ($c['name'] ?? 'portail_scolarite');
    $user    = (string) ($c['user'] ?? 'root');
    $pass    = (string) ($c['pass'] ?? '');
    $charset = (string) ($c['charset'] ?? 'utf8mb4');

    if (!preg_match('/^[A-Za-z0-9_]+$/', $dbName)) {
        fail(
            "Nom de base MySQL invalide (« $dbName »). Utilisez uniquement lettres, chiffres et underscore.",
            500,
            'INVALID_DB_NAME'
        );
    }

    $pdoOptions = [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
        PDO::ATTR_STRINGIFY_FETCHES  => false,
    ];

    $serverDsn = sprintf('mysql:host=%s;port=%s;charset=%s', $host, $port, $charset);
    try {
        $pdo = new PDO($serverDsn, $user, $pass, $pdoOptions);
    } catch (PDOException $e) {
        $mysqlCode = (int) ($e->errorInfo[1] ?? 0);
        if ($mysqlCode === 1045) {
            fail(
                "Identifiants MySQL refusés pour l'utilisateur « $user » sur $host:$port. Créez ou vérifiez api/config.php.",
                503,
                'MYSQL_AUTH_FAILED'
            );
        }
        fail(
            "Impossible de se connecter au serveur MySQL sur $host:$port (" . $e->getMessage() . "). Vérifiez que le service MySQL de WampServer est démarré (icône verte) sur le port $port.",
            503,
            'MYSQL_UNREACHABLE'
        );
    }

    // Vérification stricte du moteur : MySQL obligatoire (MariaDB rejeté)
    $verRow  = $pdo->query('SELECT @@version AS version, @@version_comment AS comment')->fetch() ?: [];
    $version = (string) ($verRow['version'] ?? '');
    $comment = (string) ($verRow['comment'] ?? '');
    $requireMySql = ($c['require_mysql'] ?? true) !== false;

    if ($requireMySql && (stripos($version, 'mariadb') !== false || stripos($comment, 'mariadb') !== false)) {
        fail(
            "Serveur MariaDB détecté sur $host:$port ($version). La partie WAMP force l'utilisation du serveur MySQL. Dans WampServer : cliquez sur l'icône WAMP > Paramètres Wamp > basculez MySQL sur le port $port (ou indiquez le port MySQL dans api/config.php).",
            503,
            'MARIADB_REJECTED',
            [
                'detectedEngine'  => 'MariaDB',
                'detectedVersion' => $version,
            ]
        );
    }

    // Sélection ou création automatique de la base vide `portail_scolarite`
    $autoInit = ($config['auto_init_schema'] ?? true) !== false;
    try {
        $pdo->exec("USE `$dbName`");
    } catch (PDOException $e) {
        if (!$autoInit) {
            fail(
                "Base MySQL « $dbName » introuvable sur $host:$port. Importez deploy/wamp/schema.sql dans phpMyAdmin.",
                503,
                'MYSQL_DB_MISSING'
            );
        }
        try {
            $pdo->exec(
                "CREATE DATABASE IF NOT EXISTS `$dbName` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            );
            $pdo->exec("USE `$dbName`");
        } catch (PDOException $createErr) {
            fail(
                "Impossible de créer la base MySQL « $dbName » (" . $createErr->getMessage() . "). Importez deploy/wamp/schema.sql dans phpMyAdmin.",
                503,
                'MYSQL_DB_CREATE_FAILED'
            );
        }
    }

    // Initialisation automatique des 13 tables vides depuis ../schema.sql si absentes
    $tableExists = $pdo->query("SHOW TABLES LIKE 'etudiant'")->fetchColumn();
    if (!$tableExists) {
        if (!$autoInit) {
            fail(
                "Les tables de la base MySQL « $dbName » ne sont pas encore créées. Importez deploy/wamp/schema.sql dans phpMyAdmin.",
                503,
                'MYSQL_SCHEMA_MISSING'
            );
        }
        $schemaPath = dirname(__DIR__) . '/schema.sql';
        if (!is_file($schemaPath)) {
            fail(
                'Fichier schema.sql introuvable pour initialiser automatiquement la base MySQL.',
                500,
                'SCHEMA_FILE_MISSING'
            );
        }
        $schemaSql = file_get_contents($schemaPath);
        if ($schemaSql === false) {
            fail('Impossible de lire schema.sql.', 500, 'SCHEMA_FILE_UNREADABLE');
        }
        foreach (splitSqlStatements($schemaSql) as $stmtSql) {
            if (preg_match('/^\s*(CREATE\s+DATABASE|USE)\b/i', $stmtSql)) {
                continue;
            }
            $pdo->exec($stmtSql);
        }
    }

    $cached = [
        'pdo'  => $pdo,
        'meta' => [
            'engine'       => 'MySQL',
            'version'      => $version,
            'comment'      => $comment,
            'host'         => $host,
            'port'         => $port,
            'database'     => $dbName,
            'configSource' => $configSource,
        ],
    ];
    return $cached;
}

/** Charge les photos de la table `student_photo` (MEDIUMBLOB) indexées par `etudiant_id`. */
function loadPhotosByStudentId(PDO $pdo): array
{
    $rows = $pdo->query('SELECT etudiant_id, data, content_type FROM student_photo')->fetchAll();
    $map  = [];
    foreach ($rows as $row) {
        $bin = (string) ($row['data'] ?? '');
        if ($bin === '') {
            continue;
        }
        $mime = (string) ($row['content_type'] ?: 'image/jpeg');
        $map[(int) $row['etudiant_id']] = 'data:' . $mime . ';base64,' . base64_encode($bin);
    }
    return $map;
}

/** Charge les réglages applicatifs stockés en JSON dans `app_setting`. */
function loadAppSettings(PDO $pdo): array
{
    $settings = [];
    try {
        $rows = $pdo->query('SELECT setting_key, payload FROM app_setting')->fetchAll();
        foreach ($rows as $row) {
            $decoded = json_decode((string) ($row['payload'] ?? ''), true);
            if ($row['setting_key'] === 'active_annee' && is_array($decoded) && isset($decoded['annee'])) {
                $settings['activeAnnee'] = (string) $decoded['annee'];
            } elseif ($row['setting_key'] === 'certificate_settings' && is_array($decoded)) {
                $settings['certificateSettings'] = $decoded;
            } elseif ($row['setting_key'] === 'document_templates' && is_array($decoded)) {
                $settings['documentTemplates'] = $decoded;
            }
        }
    } catch (Throwable) {
        // Table optionnelle : on continue sans bloquer
    }
    return $settings;
}

/**
 * Calcule une empreinte légère et rapide (< 1 ms) de l'état courant de la base MySQL.
 * Permet à tous les postes (PC, téléphone, tablette) de détecter automatiquement
 * toute modification distante (ajout d'une photo, inscription, réglage, import SQL)
 * sans avoir à recharger la page manuellement.
 */
function computeDatabaseRevision(PDO $pdo): string
{
    $row = $pdo->query(
        'SELECT
            (SELECT COALESCE(MAX(id), 0) FROM audit_log) AS audit_max_id,
            (SELECT COUNT(*) FROM annee_universitaire) AS c_annees,
            (SELECT COUNT(*) FROM faculte) AS c_facultes,
            (SELECT COUNT(*) FROM domaine) AS c_domaines,
            (SELECT COUNT(*) FROM mention) AS c_mentions,
            (SELECT COUNT(*) FROM niveau) AS c_niveaux,
            (SELECT COUNT(*) FROM parcours) AS c_parcours,
            (SELECT COUNT(*) FROM etudiant) AS c_etudiants,
            (SELECT COALESCE(MAX(UNIX_TIMESTAMP(updated_at)), 0) FROM etudiant) AS ts_etudiants,
            (SELECT COUNT(*) FROM inscription) AS c_inscriptions,
            (SELECT COALESCE(MAX(UNIX_TIMESTAMP(updated_at)), 0) FROM inscription) AS ts_inscriptions,
            (SELECT COUNT(*) FROM student_photo) AS c_photos,
            (SELECT COALESCE(SUM(COALESCE(byte_size, OCTET_LENGTH(data))), 0) FROM student_photo) AS bytes_photos,
            (SELECT COALESCE(MAX(UNIX_TIMESTAMP(updated_at)), 0) FROM student_photo) AS ts_photos,
            (SELECT COUNT(*) FROM app_setting) AS c_settings,
            (SELECT COALESCE(MAX(UNIX_TIMESTAMP(updated_at)), 0) FROM app_setting) AS ts_settings'
    )->fetch();

    return sha1(json_encode($row ?: [], JSON_UNESCAPED_UNICODE) ?: 'empty');
}

/**
 * Normalise un étudiant pour garantir des types JSON stricts (id entier, dates chaîne).
 */
function formatStudentRow(array $row, ?string $photoDataUrl = null): array
{
    $item = [
        'id'             => (int) $row['id'],
        'nom'            => (string) ($row['nom'] ?? ''),
        'prenom'         => (string) ($row['prenom'] ?? ''),
        'dateNaissance'  => (string) ($row['dateNaissance'] ?? ''),
        'lieuNaissance'  => (string) ($row['lieuNaissance'] ?? ''),
        'sexe'           => (string) ($row['sexe'] ?? ''),
        'telephone'      => (string) ($row['telephone'] ?? ''),
        'adresse'        => (string) ($row['adresse'] ?? ''),
        'email'          => (string) ($row['email'] ?? ''),
        'numeroCin'      => (string) ($row['numeroCin'] ?? ''),
        'dateCin'        => (string) ($row['dateCin'] ?? ''),
        'lieuDelivrance' => (string) ($row['lieuDelivrance'] ?? ''),
        'nationalite'    => (string) ($row['nationalite'] ?? ''),
        'nomPere'        => (string) ($row['nomPere'] ?? ''),
        'nomMere'        => (string) ($row['nomMere'] ?? ''),
    ];
    if ($photoDataUrl !== null && $photoDataUrl !== '') {
        $item['photo'] = $photoDataUrl;
    }
    return $item;
}

/** Décode une data URL base64 vers ses octets bruts (pour stockage MEDIUMBLOB). */
function decodePhotoDataUrl(string $dataUrl, int $maxBytes): ?array
{
    if (!preg_match('#^data:(image/[a-z0-9.+-]+);base64,(.+)$#is', $dataUrl, $mm)) {
        return null;
    }
    $binary = base64_decode($mm[2], true);
    if ($binary === false || $binary === '') {
        return null;
    }
    if (strlen($binary) > $maxBytes) {
        return null;
    }
    $size = @getimagesizefromstring($binary);
    return [
        'binary'      => $binary,
        'contentType' => strtolower($mm[1]),
        'width'       => $size ? (int) $size[0] : null,
        'height'      => $size ? (int) $size[1] : null,
        'bytes'       => strlen($binary),
    ];
}

// ---------------------------------------------------------------------
//  Routage principal (protégé par try/catch global pour garantir du JSON)
// ---------------------------------------------------------------------

try {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    // Supporte le routage Apache mod_rewrite (/api/...) ET le repli ?route=/api/...
    $routeParam = isset($_GET['route']) ? trim((string) $_GET['route']) : '';
    if ($routeParam !== '') {
        $path = '/' . ltrim($routeParam, '/');
        if (!str_starts_with($path, '/api')) {
            $path = '/api' . $path;
        }
    } else {
        $path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
        $path = preg_replace('#^.*?/api(?:/index\.php)?#i', '/api', $path) ?? $path;
    }
    $path = rtrim($path, '/');
    if ($path === '') {
        $path = '/api';
    }

    $conn = connectMySql($config, $configSource);
    $pdo  = $conn['pdo'];
    $meta = $conn['meta'];

    // --- GET /api/health ------------------------------------------------
    if ($method === 'GET' && ($path === '/api/health' || $path === '/api')) {
        ok([
            'ok'     => true,
            'engine' => $meta['engine'],
            'version'=> $meta['version'],
            'host'   => $meta['host'],
            'port'   => $meta['port'],
            'database' => $meta['database'],
            'configSource' => $meta['configSource'],
            'revision' => computeDatabaseRevision($pdo),
            'counts' => [
                'annees'       => (int) $pdo->query('SELECT COUNT(*) FROM annee_universitaire')->fetchColumn(),
                'etudiants'    => (int) $pdo->query('SELECT COUNT(*) FROM etudiant')->fetchColumn(),
                'inscriptions' => (int) $pdo->query('SELECT COUNT(*) FROM inscription')->fetchColumn(),
                'photos'       => (int) $pdo->query('SELECT COUNT(*) FROM student_photo')->fetchColumn(),
            ],
        ]);
    }

    // --- GET /api/version -----------------------------------------------
    // Endpoint ultra-léger interrogé périodiquement par les postes connectés
    // (PC, téléphones, tablettes) pour détecter les modifications en temps réel.
    if ($method === 'GET' && $path === '/api/version') {
        ok([
            'ok'         => true,
            'revision'   => computeDatabaseRevision($pdo),
            'serverTime' => gmdate('c'),
        ]);
    }

    // --- GET /api/bootstrap ---------------------------------------------
    if ($method === 'GET' && $path === '/api/bootstrap') {
        $annees = array_map(
            static fn(array $r): array => ['id' => (int) $r['id'], 'annee' => (string) $r['annee']],
            $pdo->query('SELECT id, annee FROM annee_universitaire ORDER BY annee')->fetchAll()
        );
        $facultes = array_map(
            static fn(array $r): array => [
                'id'      => (int) $r['id'],
                'faculte' => (string) $r['faculte'],
                'logo'    => $r['logo'] !== null ? (string) $r['logo'] : null,
            ],
            $pdo->query('SELECT id, faculte, logo FROM faculte ORDER BY faculte')->fetchAll()
        );
        $domaines = array_map(
            static fn(array $r): array => [
                'id'        => (int) $r['id'],
                'domaine'   => (string) $r['domaine'],
                'idFaculte' => (int) $r['idFaculte'],
            ],
            $pdo->query('SELECT id, domaine, id_faculte AS idFaculte FROM domaine ORDER BY domaine')->fetchAll()
        );
        $mentions = array_map(
            static fn(array $r): array => [
                'id'        => (int) $r['id'],
                'mention'   => (string) $r['mention'],
                'idDomaine' => (int) $r['idDomaine'],
            ],
            $pdo->query('SELECT id, mention, id_domaine AS idDomaine FROM mention ORDER BY mention')->fetchAll()
        );
        $niveaux = array_map(
            static fn(array $r): array => [
                'id'     => (int) $r['id'],
                'niveau' => (string) $r['niveau'],
                'grade'  => (string) $r['grade'],
            ],
            $pdo->query('SELECT id, niveau, grade FROM niveau ORDER BY id')->fetchAll()
        );
        $parcours = array_map(
            static fn(array $r): array => [
                'id'        => (int) $r['id'],
                'parcours'  => (string) $r['parcours'],
                'idMention' => (int) $r['idMention'],
                'idNiveau'  => (int) $r['idNiveau'],
            ],
            $pdo->query('SELECT id, parcours, id_mention AS idMention, id_niveau AS idNiveau FROM parcours ORDER BY parcours')->fetchAll()
        );

        $photosByStudent = loadPhotosByStudentId($pdo);
        $rawStudents     = $pdo->query(
            'SELECT id, nom, prenom,
                    DATE_FORMAT(date_naissance, "%Y-%m-%d") AS dateNaissance,
                    lieu_naissance AS lieuNaissance, sexe, telephone,
                    adresse, email, numero_cin AS numeroCin,
                    DATE_FORMAT(date_cin, "%Y-%m-%d") AS dateCin,
                    lieu_delivrance AS lieuDelivrance, nationalite,
                    nom_pere AS nomPere, nom_mere AS nomMere
             FROM etudiant ORDER BY id'
        )->fetchAll();
        $etudiants = array_map(
            static fn(array $r): array => formatStudentRow($r, $photosByStudent[(int) $r['id']] ?? null),
            $rawStudents
        );

        $rawInscriptions = $pdo->query(
            'SELECT id, id_etudiant AS idEtudiant, id_niveau AS idNiveau,
                    id_annee AS idAnnee, id_mention AS idMention,
                    id_parcours AS idParcours, num_inscription AS numInscription,
                    num_inscription_pedagogique AS numInscriptionPedagogique,
                    reference, custom_values AS customValues
             FROM inscription ORDER BY id'
        )->fetchAll();
        $inscriptions = [];
        foreach ($rawInscriptions as $row) {
            $decodedCustom = $row['customValues']
                ? json_decode((string) $row['customValues'], true)
                : null;
            $item = [
                'id'                        => (int) $row['id'],
                'idEtudiant'                => (int) $row['idEtudiant'],
                'idNiveau'                  => (int) $row['idNiveau'],
                'idAnnee'                   => (int) $row['idAnnee'],
                'idMention'                 => (int) $row['idMention'],
                'idParcours'                => $row['idParcours'] !== null ? (int) $row['idParcours'] : null,
                'numInscription'            => (string) ($row['numInscription'] ?? ''),
                'numInscriptionPedagogique' => (string) ($row['numInscriptionPedagogique'] ?? ''),
                'reference'                 => (string) ($row['reference'] ?? ''),
            ];
            if (is_array($decodedCustom) && count($decodedCustom) > 0) {
                $item['customValues'] = $decodedCustom;
            }
            $inscriptions[] = $item;
        }

        ok([
            'annees'       => $annees,
            'facultes'     => $facultes,
            'domaines'     => $domaines,
            'mentions'     => $mentions,
            'niveaux'      => $niveaux,
            'parcours'     => $parcours,
            'etudiants'    => $etudiants,
            'inscriptions' => $inscriptions,
            'settings'     => loadAppSettings($pdo),
            'revision'     => computeDatabaseRevision($pdo),
            '_meta'        => $meta,
        ]);
    }

    // --- PUT / POST /api/database ---------------------------------------
    // Synchronise atomiquement l'état complet du portail dans MySQL en
    // préservant exactement les IDs et en stockant les photos en MEDIUMBLOB.
    if (($method === 'PUT' || $method === 'POST') && $path === '/api/database') {
        $in = body();
        $db = (isset($in['database']) && is_array($in['database'])) ? $in['database'] : $in;

        foreach (['annees', 'facultes', 'domaines', 'mentions', 'niveaux', 'parcours', 'etudiants', 'inscriptions'] as $requiredKey) {
            if (!isset($db[$requiredKey]) || !is_array($db[$requiredKey])) {
                fail("Payload invalide : tableau « $requiredKey » requis.");
            }
        }

        $pdo->beginTransaction();
        try {
            // Suppression transactionnelle (ordre inverse des clés étrangères)
            $pdo->exec('DELETE FROM inscription');
            $pdo->exec('DELETE FROM student_photo');
            $pdo->exec('DELETE FROM etudiant');
            $pdo->exec('DELETE FROM parcours');
            $pdo->exec('DELETE FROM mention');
            $pdo->exec('DELETE FROM domaine');
            $pdo->exec('DELETE FROM faculte');
            $pdo->exec('DELETE FROM niveau');
            $pdo->exec('DELETE FROM annee_universitaire');

            $insAnnee = $pdo->prepare('INSERT INTO annee_universitaire (id, annee) VALUES (?, ?)');
            foreach ($db['annees'] as $a) {
                $insAnnee->execute([(int) $a['id'], (string) $a['annee']]);
            }

            $insFaculte = $pdo->prepare('INSERT INTO faculte (id, faculte, logo) VALUES (?, ?, ?)');
            foreach ($db['facultes'] as $f) {
                $insFaculte->execute([
                    (int) $f['id'],
                    (string) $f['faculte'],
                    isset($f['logo']) && $f['logo'] !== '' ? (string) $f['logo'] : null,
                ]);
            }

            $insDomaine = $pdo->prepare('INSERT INTO domaine (id, domaine, id_faculte) VALUES (?, ?, ?)');
            foreach ($db['domaines'] as $d) {
                $insDomaine->execute([(int) $d['id'], (string) $d['domaine'], (int) $d['idFaculte']]);
            }

            $insMention = $pdo->prepare('INSERT INTO mention (id, mention, id_domaine) VALUES (?, ?, ?)');
            foreach ($db['mentions'] as $mn) {
                $insMention->execute([(int) $mn['id'], (string) $mn['mention'], (int) $mn['idDomaine']]);
            }

            $insNiveau = $pdo->prepare('INSERT INTO niveau (id, niveau, grade) VALUES (?, ?, ?)');
            foreach ($db['niveaux'] as $n) {
                $insNiveau->execute([(int) $n['id'], (string) $n['niveau'], (string) $n['grade']]);
            }

            $insParcours = $pdo->prepare(
                'INSERT INTO parcours (id, parcours, id_mention, id_niveau) VALUES (?, ?, ?, ?)'
            );
            foreach ($db['parcours'] as $p) {
                $insParcours->execute([
                    (int) $p['id'],
                    (string) $p['parcours'],
                    (int) $p['idMention'],
                    (int) $p['idNiveau'],
                ]);
            }

            $insStudent = $pdo->prepare(
                'INSERT INTO etudiant
                    (id, nom, prenom, date_naissance, lieu_naissance, sexe, telephone,
                     adresse, email, numero_cin, date_cin, lieu_delivrance,
                     nationalite, nom_pere, nom_mere)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
            );
            $insPhoto = $pdo->prepare(
                'INSERT INTO student_photo
                    (etudiant_id, data, content_type, width_px, height_px, byte_size)
                 VALUES (?,?,?,?,?,?)
                 ON DUPLICATE KEY UPDATE
                    data = VALUES(data), content_type = VALUES(content_type),
                    width_px = VALUES(width_px), height_px = VALUES(height_px),
                    byte_size = VALUES(byte_size)'
            );

            $photoCount = 0;
            $maxBytes   = (int) $config['max_photo_bytes'];
            foreach ($db['etudiants'] as $e) {
                $studentId = (int) $e['id'];
                $insStudent->execute([
                    $studentId,
                    trim((string) ($e['nom'] ?? '')),
                    trim((string) ($e['prenom'] ?? '')),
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

                $photoRaw = (string) ($e['photo'] ?? '');
                if ($photoRaw !== '') {
                    $decoded = decodePhotoDataUrl($photoRaw, $maxBytes);
                    if ($decoded !== null) {
                        $insPhoto->bindValue(1, $studentId, PDO::PARAM_INT);
                        $insPhoto->bindValue(2, $decoded['binary'], PDO::PARAM_LOB);
                        $insPhoto->bindValue(3, $decoded['contentType']);
                        $insPhoto->bindValue(4, $decoded['width'], $decoded['width'] !== null ? PDO::PARAM_INT : PDO::PARAM_NULL);
                        $insPhoto->bindValue(5, $decoded['height'], $decoded['height'] !== null ? PDO::PARAM_INT : PDO::PARAM_NULL);
                        $insPhoto->bindValue(6, $decoded['bytes'], PDO::PARAM_INT);
                        $insPhoto->execute();
                        $photoCount++;
                    }
                }
            }

            $insInscription = $pdo->prepare(
                'INSERT INTO inscription
                    (id, id_etudiant, id_niveau, id_annee, id_mention, id_parcours,
                     num_inscription, num_inscription_pedagogique, reference, custom_values)
                 VALUES (?,?,?,?,?,?,?,?,?,?)
                 ON DUPLICATE KEY UPDATE
                    num_inscription = VALUES(num_inscription),
                    num_inscription_pedagogique = VALUES(num_inscription_pedagogique),
                    reference = VALUES(reference),
                    custom_values = VALUES(custom_values)'
            );
            foreach ($db['inscriptions'] as $i) {
                $idParcours = (isset($i['idParcours']) && $i['idParcours'] !== null && $i['idParcours'] !== '')
                    ? (int) $i['idParcours']
                    : null;
                $customJson = (!empty($i['customValues']) && is_array($i['customValues']))
                    ? json_encode($i['customValues'], JSON_UNESCAPED_UNICODE)
                    : null;
                $insInscription->execute([
                    (int) $i['id'],
                    (int) $i['idEtudiant'],
                    (int) $i['idNiveau'],
                    (int) $i['idAnnee'],
                    (int) $i['idMention'],
                    $idParcours,
                    (string) ($i['numInscription'] ?? ''),
                    (string) ($i['numInscriptionPedagogique'] ?? ''),
                    (string) ($i['reference'] ?? ''),
                    $customJson,
                ]);
            }

            audit($pdo, 'sync', 'database', null, [
                'annees'       => count($db['annees']),
                'etudiants'    => count($db['etudiants']),
                'inscriptions' => count($db['inscriptions']),
                'photos'       => $photoCount,
            ]);

            $pdo->commit();

            ok([
                'ok'       => true,
                'revision' => computeDatabaseRevision($pdo),
                '_meta'    => $meta,
                'counts'   => [
                    'annees'       => count($db['annees']),
                    'etudiants'    => count($db['etudiants']),
                    'inscriptions' => count($db['inscriptions']),
                    'photos'       => $photoCount,
                ],
            ]);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            fail('Échec de sauvegarde MySQL : ' . $e->getMessage(), 500, 'MYSQL_SYNC_FAILED');
        }
    }

    // --- PUT / POST /api/settings/{key} ---------------------------------
    if (($method === 'PUT' || $method === 'POST') && preg_match('#^/api/settings/([a-z0-9_]+)$#', $path, $m)) {
        $key     = $m[1];
        $allowed = ['active_annee', 'certificate_settings', 'document_templates'];
        if (!in_array($key, $allowed, true)) {
            fail("Clé de réglage non autorisée : $key", 400);
        }
        $payload = body();
        $stmt    = $pdo->prepare(
            'INSERT INTO app_setting (setting_key, payload)
             VALUES (:k, :p)
             ON DUPLICATE KEY UPDATE payload = VALUES(payload)'
        );
        $stmt->execute([
            ':k' => $key,
            ':p' => json_encode($payload, JSON_UNESCAPED_UNICODE),
        ]);
        audit($pdo, 'update', 'app_setting', null, ['key' => $key]);
        ok([
            'ok'       => true,
            'key'      => $key,
            'revision' => computeDatabaseRevision($pdo),
        ]);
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
            header('Cache-Control: no-cache, must-revalidate');
            header('Content-Length: ' . strlen((string) $row['data']));
            echo $row['data'];
            exit;
        }

        if ($method === 'PUT' || $method === 'POST') {
            $binary      = null;
            $contentType = 'image/jpeg';

            // Cas 1 : multipart/form-data (champ « photo »)
            if (!empty($_FILES['photo']['tmp_name']) && is_uploaded_file($_FILES['photo']['tmp_name'])) {
                if ((int) $_FILES['photo']['size'] > (int) $config['max_photo_bytes']) {
                    fail('Photo trop volumineuse.', 413);
                }
                $binary = file_get_contents($_FILES['photo']['tmp_name']);
            } else {
                // Cas 2 : JSON { "dataUrl": "data:image/jpeg;base64,..." }
                $dataUrl = (string) (body()['dataUrl'] ?? '');
                if (!preg_match('#^data:(image/[a-z0-9.+-]+);base64,(.+)$#is', $dataUrl, $mm)) {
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

            $size = @getimagesizefromstring((string) $binary);
            if ($size === false) {
                fail('Le contenu fourni n’est pas une image valide.');
            }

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
            $stmt->bindValue(':size', strlen((string) $binary), PDO::PARAM_INT);
            $stmt->execute();

            audit($pdo, 'update', 'student_photo', $studentId, ['bytes' => strlen((string) $binary)]);
            ok([
                'ok'       => true,
                'bytes'    => strlen((string) $binary),
                'width'    => $size[0],
                'height'   => $size[1],
                'revision' => computeDatabaseRevision($pdo),
                '_meta'    => $meta,
            ]);
        }

        if ($method === 'DELETE') {
            $stmt = $pdo->prepare('DELETE FROM student_photo WHERE etudiant_id = ?');
            $stmt->execute([$studentId]);
            audit($pdo, 'delete', 'student_photo', $studentId);
            ok([
                'ok'       => true,
                'revision' => computeDatabaseRevision($pdo),
                '_meta'    => $meta,
            ]);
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
            $photos = loadPhotosByStudentId($pdo);
            ok(formatStudentRow($row, $photos[$id] ?? null));
        }

        if ($method === 'PUT') {
            $in     = body();
            $fields = [
                'nom'            => 'nom',
                'prenom'         => 'prenom',
                'lieuNaissance'  => 'lieu_naissance',
                'sexe'           => 'sexe',
                'telephone'      => 'telephone',
                'adresse'        => 'adresse',
                'email'          => 'email',
                'numeroCin'      => 'numero_cin',
                'lieuDelivrance' => 'lieu_delivrance',
                'nationalite'    => 'nationalite',
                'nomPere'        => 'nom_pere',
                'nomMere'        => 'nom_mere',
            ];
            $sets   = [];
            $params = [];
            foreach ($fields as $jsKey => $col) {
                if (array_key_exists($jsKey, $in)) {
                    $sets[]           = "$col = :$col";
                    $params[":$col"]  = (string) $in[$jsKey];
                }
            }
            foreach (['dateNaissance' => 'date_naissance', 'dateCin' => 'date_cin'] as $jsKey => $col) {
                if (array_key_exists($jsKey, $in)) {
                    $sets[]          = "$col = :$col";
                    $params[":$col"] = sqlDate($in[$jsKey]);
                }
            }
            if (!$sets) {
                fail('Aucun champ à mettre à jour.');
            }
            $params[':id'] = $id;
            $stmt          = $pdo->prepare('UPDATE etudiant SET ' . implode(', ', $sets) . ' WHERE id = :id');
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
    // Reçoit un export JSON et insère dans MySQL (photos -> MEDIUMBLOB).
    if ($method === 'POST' && $path === '/api/import') {
        $in = body();
        $db = $in['database'] ?? $in;
        if (!is_array($db) || !isset($db['annees'])) {
            fail('Payload invalide : clé « database » (ou « annees ») attendue.');
        }

        $map = [];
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
                $stmt = $pdo->prepare('INSERT INTO domaine (domaine, id_faculte) VALUES (?, ?)');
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
                $stmt = $pdo->prepare('INSERT INTO parcours (parcours, id_mention, id_niveau) VALUES (?, ?, ?)');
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
            $maxBytes   = (int) $config['max_photo_bytes'];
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

                $decoded = decodePhotoDataUrl((string) ($e['photo'] ?? ''), $maxBytes);
                if ($decoded !== null) {
                    $insertPhoto->bindValue(1, $studentId, PDO::PARAM_INT);
                    $insertPhoto->bindValue(2, $decoded['binary'], PDO::PARAM_LOB);
                    $insertPhoto->bindValue(3, $decoded['contentType']);
                    $insertPhoto->bindValue(4, $decoded['width'], $decoded['width'] !== null ? PDO::PARAM_INT : PDO::PARAM_NULL);
                    $insertPhoto->bindValue(5, $decoded['height'], $decoded['height'] !== null ? PDO::PARAM_INT : PDO::PARAM_NULL);
                    $insertPhoto->bindValue(6, $decoded['bytes'], PDO::PARAM_INT);
                    $insertPhoto->execute();
                    $photoCount++;
                }
            }

            $insertInscription = $pdo->prepare(
                'INSERT INTO inscription
                    (id_etudiant, id_niveau, id_annee, id_mention, id_parcours,
                     num_inscription, num_inscription_pedagogique, reference, custom_values)
                 VALUES (?,?,?,?,?,?,?,?,?)'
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
                ]);
            }

            audit($pdo, 'import', 'database', null, [
                'etudiants'    => count($db['etudiants'] ?? []),
                'inscriptions' => count($db['inscriptions'] ?? []),
                'photos'       => $photoCount,
            ]);

            $pdo->commit();
            ok([
                'ok'           => true,
                'etudiants'    => count($db['etudiants'] ?? []),
                'inscriptions' => count($db['inscriptions'] ?? []),
                'photos'       => $photoCount,
            ]);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            fail('Import annulé : ' . $e->getMessage(), 500);
        }
    }

    fail('Route inconnue : ' . $method . ' ' . $path, 404);
} catch (Throwable $e) {
    fail('Erreur interne du serveur API MySQL : ' . $e->getMessage(), 500, 'API_INTERNAL_ERROR');
}
