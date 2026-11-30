# Déploiement local sur WAMP — Portail Scolarité Uu

Guide pas à pas pour installer l'application sur un serveur Windows local (WAMP),
avec **MySQL 8** comme base et PHP comme API.

Durée estimée : **30 à 45 minutes**.

---

## 1. Ce que contient ce dossier

```
deploy/wamp/
├── index.html                    Application compilée prête à l'emploi (chemins relatifs ./)
├── .htaccess                     Réécriture SPA (hors /api/) + protection des fichiers serveur
├── assets/                       JS/CSS compilés, logos et modèle Excel d'importation
├── schema.sql                    Création complète de la base (tables, index, FK)
├── apache-vhost.conf             Configuration du VirtualHost Apache
├── api/
│   ├── config.example.php        Modèle de configuration (à copier en config.php)
│   ├── index.php                 API REST : étudiants, photos, import
│   └── .htaccess                 Réécriture d'URL + protection de la config
└── scripts/
    ├── backup.bat                Sauvegarde quotidienne (Planificateur Windows)
    └── verifier-restauration.sql Contrôles de cohérence après restauration
```

---

## 2. Architecture

Le paquet unifié `deploy/wamp/` **force l'utilisation du serveur MySQL** comme
unique source de données (aucun repli sur `localStorage`, aucun jeu de
démonstration de 727 étudiants) : au premier démarrage, la base des étudiants
est **vide (0 étudiant, 0 inscription)** et chaque création, modification ou
importation Excel/SQL est enregistrée directement dans MySQL :

```
Apache (WAMP) — DocumentRoot → deploy/wamp/
  ├── /              → index.html + assets/ (front React compilé en mode MySQL forcé)
  └── /api/index.php → API PHP (PDO, vérifie MySQL et refuse MariaDB)
                            │
                            └──→ MySQL 8  (base portail_scolarite, vide au départ)
                                   ├── etudiant / inscription / ...
                                   └── student_photo (JPEG en MEDIUMBLOB)
```

**Pourquoi `MEDIUMBLOB` et pas du base64 en `TEXT` :**

| | `MEDIUMBLOB` (retenu) | `TEXT` (à éviter) |
|---|---|---|
| Limite | 16 Mo | **65 535 octets** — soit ~48 Ko en base64 : casse silencieusement |
| Taille d'une photo de 48 Ko | 48 Ko | 65 Ko (+33 %) |
| Décodage à la lecture | aucun | base64 à décoder à chaque requête |

Le base64 reste utilisé **uniquement dans l'API** (échange JSON, comme le fait
déjà le front) ; il n'est jamais stocké tel quel.

---

## 3. Prérequis

| Élément | Version |
|---|---|
| WAMP | 3.3+ avec **PHP 8.1+** et **MySQL 8.0+** (8.4 LTS recommandé) |
| Navigateur | Chrome/Edge/Firefox récent |
| Poste de build | Node.js `^20.19` ou `>=22.12` (pour `npm run build`) |

Vérifier dans WAMP (menu de l'icône → *PHP* → *Version*) que PHP ≥ 8.1 est actif.
WAMP démarre Apache et MySQL automatiquement (icône **verte**).

Vérifier la version de MySQL : icône WAMP → *MySQL* → *Version*.

> **Serveur MySQL obligatoire (MariaDB refusé)** : la partie WAMP vérifie
> automatiquement le moteur SQL (`require_mysql => true`). Si MariaDB écoute
> sur le port 3306, l'API refuse la connexion et indique comment activer
> **MySQL** dans WampServer (icône WAMP → *Paramètres Wamp* → *Autoriser
> MySQL* et basculer MySQL sur le port 3306, ou indiquer le port MySQL dans
> `api/config.php`).


---

## 4. Construire ou mettre à jour le paquet WAMP

Le dossier `deploy/wamp/` est **déjà compilé et prêt à l'emploi** (aucun Node.js
requis sur le serveur Windows).

Si vous modifiez le code source sur un poste de développement, régénérez-le avec :

```bash
git clone https://github.com/MAHARITSE/PortailScolarit-Uu.git
cd PortailScolarit-Uu
npm ci
npm run build:wamp
```

Cette commande met à jour `deploy/wamp/index.html`, `deploy/wamp/assets/` et
`deploy/wamp/.htaccess` avec des chemins relatifs (`./`), **sans toucher** à
`api/`, `schema.sql`, `scripts/` ni `apache-vhost.conf`.

---

## 5. Copier les fichiers sur le serveur

Copier **tout le contenu** de `deploy\wamp\` dans :

```
C:\wamp64\www\portail-scolarite\
```

Résultat attendu :

```
C:\wamp64\www\portail-scolarite\
├── index.html
├── .htaccess
├── assets\
├── api\
│   ├── index.php
│   ├── config.php          ← à créer (étape 7)
│   └── .htaccess
├── schema.sql
└── scripts\
```

> Le build unifié utilisant des chemins relatifs (`./assets/...`), l'application
> fonctionne aussi bien sur un VirtualHost (`http://portail-scolarite.local/`)
> que dans un sous-dossier (`http://localhost/portail-scolarite/`).
> Le fichier `.htaccess` bloque l'accès HTTP direct aux fichiers `.sql`, `.bat`,
> `.conf`, `.md` et au dossier `scripts/`.

---

## 6. Créer la base de données

**Option A — phpMyAdmin** (le plus simple)

1. Ouvrir `http://localhost/phpmyadmin`
2. Onglet **Importer** → choisir `deploy\wamp\schema.sql` → **Exécuter**

**Option B — ligne de commande**

```bat
cd C:\wamp64\bin\mysql\mysql8.4.0\bin
mysql -u root -p < C:\chemin\vers\deploy\wamp\schema.sql
```

Vérification : la base `portail_scolarite` doit contenir 13 tables.

```sql
USE portail_scolarite;
SHOW TABLES;
```

---

## 7. Configurer l'API

```bat
cd C:\wamp64\www\portail-scolarite\api
copy config.example.php config.php
```

Éditer `config.php` avec les identifiants MySQL.

> **En production, ne restez pas sur `root` sans mot de passe.**
> Créez un utilisateur dédié :
>
> ```sql
> CREATE USER 'portail'@'localhost' IDENTIFIED BY 'motdepasse_solide';
> GRANT SELECT, INSERT, UPDATE, DELETE ON portail_scolarite.* TO 'portail'@'localhost';
> FLUSH PRIVILEGES;
> ```
>
> Pas de `DROP` ni `ALTER` : l'application n'en a pas besoin.

---

## 8. Configurer Apache

1. Éditer `C:\wamp64\bin\apache\apache2.4.xx\conf\extra\httpd-vhosts.conf`
2. Y coller le contenu de `deploy/wamp/apache-vhost.conf`
3. Ajouter le nom d'hôte dans `C:\Windows\System32\drivers\etc\hosts` :

```
127.0.0.1   portail-scolarite.local
```

4. Redémarrer Apache : icône WAMP → *Redémarrer tous les services*

Ouvrir `http://portail-scolarite.local` → l'application doit s'afficher.

**Vérifier l'API :**

```
http://portail-scolarite.local/api/bootstrap
```

Doit renvoyer un JSON avec `annees`, `etudiants`, `inscriptions` (vides au début).

---

## 9. Migrer les données existantes

Les données actuelles sont dans le navigateur. Deux étapes :

1. **Exporter** depuis l'application : onglet *Sauvegarde & Purge* → télécharger
   le fichier `Sauvegarde_Scolarite_Uu_*.sql`.

2. **Importer** directement dans MySQL / WAMP :

   - **Option A — phpMyAdmin** : ouvrir `http://localhost/phpmyadmin` → onglet
     **Importer** → choisir `Sauvegarde_Scolarite_Uu_2026-11-30.sql` → **Exécuter**.
   - **Option B — ligne de commande** :

```bat
cd C:\wamp64\bin\mysql\mysql8.4.0\bin
mysql -u root -p < C:\chemin\vers\Sauvegarde_Scolarite_Uu_2026-11-30.sql
```

Le fichier `.sql` contient le schéma complet (`CREATE TABLE IF NOT EXISTS`),
les 8 tables relationnelles et les photos d'identité encodées en octets bruts
(`0x...` vers `student_photo.data` en `MEDIUMBLOB`). Il peut aussi être
réimporté à tout moment dans le portail depuis l'onglet *Sauvegarde & Purge*.

> Faites l'export **avant** de basculer les utilisateurs sur la nouvelle version,
> et conservez le fichier SQL comme archive.

---

## 10. Sauvegarder — l'étape la plus importante

> Une base sans sauvegarde testée n'est pas une base : c'est un risque.
> Sur 10 ans, c'est **la** pratique qui protège vos dossiers.

### Planifier la sauvegarde quotidienne

1. Éditer `deploy/wamp/scripts/backup.bat` : adapter `MYSQL_BIN`, `DB_PASS`,
   `BACKUP_DIR`.
2. Copier le fichier dans `C:\wamp64\www\portail-scolarite\scripts\`.
3. Ouvrir le **Planificateur de tâches** Windows → *Créer une tâche de base* :
   - Déclencheur : **quotidien, 20h00**
   - Action : démarrer `backup.bat`
   - Cocher **« Exécuter même si l'utilisateur n'est pas connecté »**
4. **Copier le dossier `BACKUP_DIR` sur un support externe** (NAS, disque USB,
   cloud). Une sauvegarde sur le même disque que la base ne protège pas d'une
   panne matérielle.

### Restaurer (à tester une fois par an)

```bat
mysql -u root -p portail_scolarite < D:\sauvegardes\portail-scolarite\schema_20261129_2000.sql
```

Puis exécuter `scripts/verifier-restauration.sql` dans phpMyAdmin : les compteurs
`inscriptions_orphelines` et `photos_orphelines` doivent valoir **0**.

---

## 11. Checklist de mise en production

- [ ] `schema.sql` importé, 13 tables créées
- [ ] `config.php` créé avec un **utilisateur dédié** (pas `root`)
- [ ] `http://portail-scolarite.local` affiche l'application
- [ ] `api/bootstrap` renvoie du JSON
- [ ] Import du JSON effectué, **photos visibles** sur les cartes
- [ ] `backup.bat` planifié et **un test de restauration réussi**
- [ ] Sauvegardes copiées hors du serveur
- [ ] `display_errors = Off` en production (php.ini)
- [ ] `config.php` retiré de tout dépôt Git (il est déjà dans `.gitignore`)

---

## 12. Limites connues et évolutions

| Point | État actuel | Recommandation |
|---|---|---|
| **Authentification** | ❌ Aucune : l'API est ouverte sur le réseau local | À traiter **avant** toute exposition hors LAN (jeton, puis comptes et rôles) |
| HTTPS | ❌ HTTP simple | `localStorage` fonctionne en HTTP, mais la **prise de photo par caméra** exige HTTPS (certificat auto-signé suffisant sur LAN) |
| Front-end WAMP | **Connecté directement à MySQL** via `/api/bootstrap` et `/api/database` (base vide au démarrage) | Aucun repli sur `localStorage` ni données de démo |
| WAMP | Outil de **développement** | Au-delà de 2-3 ans, migrer vers Linux (Debian/Ubuntu) + paquets système |
| MySQL 8.4 LTS | Premier support jusqu'en **avril 2029**, étendu **avril 2032** | Planifier la montée de version majeure en 2029 |
| Volumétrie photos | ~48 Ko/étudiant → **20 000 étudiants ≈ 1 Go** | Confortable ; surveiller avec la requête de volumétrie fournie |

---

## 13. Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| Page blanche, logos cassés | Build `dist/` copié dans un sous-dossier au lieu de `deploy/wamp/` | Copier le contenu de `deploy/wamp/` (généré par `npm run build:wamp`) |
| `404` sur `/api/bootstrap` | `mod_rewrite` désactivé | WAMP → Apache → modules → `rewrite_module` |
| `SQLSTATE[HY000] [1045]` | Mauvais identifiants | Corriger `config.php` |
| `Configuration absente` | `config.php` non créé | Copier `config.example.php` |
| Photo tronquée / vide | Colonne `TEXT` au lieu de `MEDIUMBLOB` | Rejouer `schema.sql` |
| `1040 Too many connections` | WAMP en mode développement | Redémarrer MySQL |
| Ancienne version affichée | Cache de `index.html` | Forcer le rechargement (`Ctrl+Shift+R`) |
