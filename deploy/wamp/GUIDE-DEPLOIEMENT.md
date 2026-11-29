# Déploiement local sur WAMP — Portail Scolarité Uu

Guide pas à pas pour installer l'application sur un serveur Windows local (WAMP),
avec **MySQL 8** comme base et PHP comme API.

Durée estimée : **30 à 45 minutes**.

---

## 1. Ce que contient ce dossier

```
deploy/wamp/
├── schema.sql                    Création complète de la base (13 tables, index, FK)
├── apache-vhost.conf             Configuration du VirtualHost Apache
├── api/
│   ├── config.example.php        Modèle de configuration (à copier en config.php)
│   ├── index.php                 API REST complète (voir la liste des routes)
│   └── .htaccess                 Réécriture d'URL + protection de la config
└── scripts/
    ├── backup.bat                Sauvegarde quotidienne (Planificateur Windows)
    └── verifier-restauration.sql Contrôles de cohérence après restauration
```

À la racine du projet :

```
scripts/sync-wamp.mjs             Déploiement en une commande : npm run sync:wamp
```

---

## 2. Architecture

L'application est **100 % front-end** (React) : ses données vivent aujourd'hui
dans le `localStorage` de chaque navigateur. Ce déploiement les fait passer sur
un vrai serveur :

```
Apache (WAMP)
  ├── /              → dist/  (le front React compilé, fichiers statiques)
  └── /api/index.php → API PHP (PDO)
                            │
                            └──→ MySQL 8  (base portail_scolarite)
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

> **Si votre WAMP ne propose que MariaDB**, l'application fonctionne à
> l'identique : le schéma, l'API et les scripts sont compatibles avec les
> deux moteurs (PDO utilise le même driver `mysql:`), et `MEDIUMBLOB` a le
> même comportement. MySQL 8 est le moteur de référence choisi ici.
> Installez MySQL séparément (<https://dev.mysql.com/downloads/installer/>)
> si vous voulez MySQL absolument.


---

## 4. Déployer en une commande (recommandé)

Sur votre poste de développement, à la racine du projet :

```bash
npm ci
npm run build
npm run sync:wamp
```

`npm run sync:wamp` :
- copie le **contenu** de `dist/` vers la cible (`C:/wamp64/www/portail-scolarite` par défaut) ;
- copie l'API PHP à côté, dans `<cible>/api/` ;
- **ne touche jamais à `api/config.php`** (vos identifiants MySQL) ;
- supprime les anciens assets hachés pour éviter l'accumulation.

Cible personnalisée :

```bash
npm run sync:wamp -- --target "D:/wamp64/www/portail-scolarite"
# ou, en variable d'environnement :
set WAMP_TARGET=D:\wamp64\www\portail-scolarite && npm run sync:wamp
```

> Le site doit être servi à la **racine** du domaine : le build utilise des
> chemins absolus (`/assets/logo-uu.jpg`). Ne le placez jamais dans un
> sous-dossier.

### Déploiement manuel (équivalent)

1. Copier **le contenu** de `dist/` (pas le dossier `dist`) dans
   `C:\wamp64\www\portail-scolarite\`.
2. Copier `deploy/wamp/api/` dans `C:\wamp64\www\portail-scolarite\api\`.

Résultat attendu :

```
C:\wamp64\www\portail-scolarite\
├── index.html
├── assets\
├── logo-uu.jpg, phoenix-logo.png, ...
└── api\
    ├── index.php
    ├── config.php          ← à créer (étape 7)
    └── .htaccess
```

## 5. Mettre à jour une installation existante

Après une nouvelle version du code :

```bash
git pull
npm ci
npm run build
npm run sync:wamp
```

C'est tout. `config.php` et la base de données sont **préservés**. Si la mise à
jour ajoute des tables ou des colonnes, appliquez le script de migration
correspondant (voir `schema_version`, étape 6).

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

## 8 bis. Référence de l'API

Toutes les routes renvoient du JSON. En cas d'erreur :
`{ "error": "message" }` avec un code HTTP 4xx/5xx.

### Lecture de l'état complet

| Route | Description |
| --- | --- |
| `GET /api/state` | **Tout l'état** : base + modèles + réglages + année active + profils + registre |
| `GET /api/bootstrap` | Référentiel + étudiants + inscriptions seulement |

`/api/state` est conçu pour remplacer le `localStorage` : une seule requête au
démarrage suffit à reconstruire l'application côté client.

### Étudiants et photos

| Route | Description |
| --- | --- |
| `GET /api/students` | Liste des étudiants |
| `POST /api/students` | Créer (champs `nom` et `prenom` obligatoires) |
| `GET /api/students/{id}` | Un étudiant |
| `PUT /api/students/{id}` | Modifier (mise à jour partielle acceptée) |
| `DELETE /api/students/{id}` | Supprimer (photos supprimées en cascade) |
| `GET /api/students/{id}/photo` | Renvoie l'image (`image/jpeg`) |
| `PUT /api/students/{id}/photo` | Enregistrer : `multipart/form-data` (champ `photo`) **ou** JSON `{ "dataUrl": "data:image/jpeg;base64,..." }` |
| `DELETE /api/students/{id}/photo` | Supprimer la photo |

### Inscriptions

| Route | Description |
| --- | --- |
| `GET /api/inscriptions` | Liste (filtre optionnel `?annee={id}`) |
| `POST /api/inscriptions` | Créer (`idEtudiant`, `idNiveau`, `idAnnee`, `idMention` obligatoires) |
| `PUT /api/inscriptions/{id}` | Modifier |
| `DELETE /api/inscriptions/{id}` | Supprimer |

### Référentiel

| Route | Description |
| --- | --- |
| `GET` / `POST /api/years` | Années universitaires (`AAAA-AAAA`) |
| `DELETE /api/years/{id}` | Supprimer une année |
| `GET` / `POST /api/levels` | Niveaux (L1, L2, M1…) |
| `PUT` / `DELETE /api/levels/{id}` | Modifier / supprimer un niveau |

### Configuration souple (JSON)

| Route | Description |
| --- | --- |
| `GET` / `PUT /api/templates` | Modèles de documents (`carte`, `certificat`) |
| `GET` / `PUT /api/settings/{key}` | Paramètres : `certificate_settings`, `active_annee`… |
| `GET` / `PUT /api/profiles` | Profils de modèles enregistrés |
| `GET /api/registry` | Registre des certificats délivrés |

### Import

| Route | Description |
| --- | --- |
| `POST /api/import` | Importe le JSON exporté par l'application (transactionnel) |

### Exemples

```bash
# État complet
curl http://portail-scolarite.local/api/state

# Modifier un étudiant
curl -X PUT http://portail-scolarite.local/api/students/12 \
     -H "Content-Type: application/json" \
     -d '{"telephone":"034 12 345 67"}'

# Envoyer une photo (fichier)
curl -X PUT http://portail-scolarite.local/api/students/12/photo \
     -F "photo=@portrait.jpg"
```

## 9. Migrer les données existantes

Les données actuelles sont dans le navigateur. Deux étapes :

1. **Exporter** depuis l'application : onglet *Sauvegarde* → télécharger le
   fichier `Sauvegarde_Scolarite_Uu_*.json`.

2. **Importer** côté serveur, avec le script fourni :

```bat
curl -X POST http://portail-scolarite.local/api/import ^
     -H "Content-Type: application/json" ^
     --data-binary "@Sauvegarde_Scolarite_Uu_2026-11-29.json"
```

Réponse attendue :

```json
{"ok":true,"etudiants":812,"inscriptions":1503,"photos":790}
```

**Le script décode automatiquement les photos** : chaque `data:image/jpeg;base64,…`
est converti en octets bruts et stocké dans `student_photo.data` (`MEDIUMBLOB`).
L'import est transactionnel : en cas d'erreur, tout est annulé.

> Faites l'export **avant** de basculer les utilisateurs sur la nouvelle version,
> et conservez le fichier JSON comme archive.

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
| **Couverture de l'API** | ✅ Étudiants, photos, inscriptions, années, niveaux, modèles, réglages, import | Référentiel avancé (facultés, domaines, mentions, parcours) : édition encore côté front |
| HTTPS | ❌ HTTP simple | `localStorage` fonctionne en HTTP, mais la **prise de photo par caméra** exige HTTPS (certificat auto-signé suffisant sur LAN) |
| Front-end | Continue d'écrire dans `localStorage` | Le passage complet à l'API demande de remplacer `database.ts` par des appels `fetch` |
| WAMP | Outil de **développement** | Au-delà de 2-3 ans, migrer vers Linux (Debian/Ubuntu) + paquets système |
| MySQL 8.4 LTS | Premier support jusqu'en **avril 2029**, étendu **avril 2032** | Planifier la montée de version majeure en 2029 |
| Volumétrie photos | ~48 Ko/étudiant → **20 000 étudiants ≈ 1 Go** | Confortable ; surveiller avec la requête de volumétrie fournie |

---

## 13. Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| Page blanche, logos cassés | `dist/` copié dans un sous-dossier | Servir le **contenu** de `dist/` à la racine |
| `404` sur `/api/bootstrap` | `mod_rewrite` désactivé | WAMP → Apache → modules → `rewrite_module` |
| `SQLSTATE[HY000] [1045]` | Mauvais identifiants | Corriger `config.php` |
| `Configuration absente` | `config.php` non créé | Copier `config.example.php` |
| Photo tronquée / vide | Colonne `TEXT` au lieu de `MEDIUMBLOB` | Rejouer `schema.sql` |
| `1040 Too many connections` | WAMP en mode développement | Redémarrer MySQL |
| Ancienne version affichée | Cache de `index.html` | Forcer le rechargement (`Ctrl+Shift+R`) |
| `npm run sync:wamp` : « dist/ absent » | Build non lancé | `npm run build` d'abord |
| `npm run sync:wamp` : cible introuvable | Chemin WAMP différent | `--target "D:/wamp64/www/..."` |
| `405` / `404` sur une route | Mauvaise méthode HTTP | Vérifier le tableau des routes (section 8 bis) |
| `config.php` écrasé | Copie manuelle du dossier `api/` | `sync:wamp` préserve ce fichier : préférez-le |
