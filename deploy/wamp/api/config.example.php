<?php
/**
 * Portail Scolarité Uu — configuration de l'API (WAMP / MySQL obligatoire).
 *
 * Copier ce fichier en `config.php` pour personnaliser les identifiants.
 * `config.php` ne doit JAMAIS être versionné (il est dans .gitignore).
 *
 * Par défaut sur WAMP, si `config.php` n'est pas encore créé, l'API utilise
 * automatiquement MySQL local (127.0.0.1:3306, base `portail_scolarite`,
 * utilisateur `root`, mot de passe vide) et crée la base vide au premier appel.
 * En production, créez `config.php` avec un utilisateur MySQL dédié.
 */

declare(strict_types=1);

return [
    'db' => [
        // Serveur forcé sur MySQL (MariaDB est refusé lorsque require_mysql = true).
        'driver'        => 'mysql',
        'require_mysql' => true,
        'host'          => getenv('PSU_DB_HOST') ?: '127.0.0.1',
        'port'          => getenv('PSU_DB_PORT') ?: '3306',
        'name'          => getenv('PSU_DB_NAME') ?: 'portail_scolarite',
        'user'          => getenv('PSU_DB_USER') ?: 'root',
        'pass'          => getenv('PSU_DB_PASS') ?: '',
        'charset'       => 'utf8mb4',
    ],

    // Crée automatiquement la base `portail_scolarite` et ses 13 tables vides
    // depuis ../schema.sql si elles n'existent pas encore dans MySQL.
    'auto_init_schema' => true,

    // Taille maximale acceptée pour une photo d'identité (le front plafonne
    // déjà à ~48 Ko après compression ; on garde de la marge).
    'max_photo_bytes' => 2 * 1024 * 1024,

    // Autorise les appels depuis le front servi par le même Apache.
    // Mettre à false si le front est servi par un autre domaine.
    'allow_cors' => true,
];
