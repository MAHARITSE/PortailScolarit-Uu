<?php
/**
 * Portail Scolarité Uu — configuration de l'API (WAMP).
 *
 * Copier ce fichier en `config.php` puis adapter les identifiants.
 * `config.php` ne doit JAMAIS être versionné (il est dans .gitignore).
 *
 * WAMP par défaut : utilisateur `root`, mot de passe vide.
 * En production, créez un utilisateur dédié (voir DEPLOIEMENT-WAMP.md).
 */

declare(strict_types=1);

return [
    'db' => [
        'host'    => getenv('PSU_DB_HOST') ?: '127.0.0.1',
        'port'    => getenv('PSU_DB_PORT') ?: '3306',
        'name'    => getenv('PSU_DB_NAME') ?: 'portail_scolarite',
        'user'    => getenv('PSU_DB_USER') ?: 'root',
        'pass'    => getenv('PSU_DB_PASS') ?: '',
        'charset' => 'utf8mb4',
    ],

    // Taille maximale acceptée pour une photo d'identité (le front plafonne
    // déjà à ~48 Ko après compression ; on garde de la marge).
    'max_photo_bytes' => 2 * 1024 * 1024,

    // Autorise les appels depuis le front servi par le même Apache.
    // Mettre à false si le front est servi par un autre domaine.
    'allow_cors' => true,
];
