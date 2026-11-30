# Portail Scolarité Uu

Portail de gestion de la scolarité, des inscriptions universitaires et d'édition des certificats de scolarité de l'Université de Toliara.

> Application 100 % front-end : les données sont conservées dans le navigateur (localStorage). Aucun backend ni clé API n'est nécessaire pour le build ou la production.

## Développement local

**Prérequis :** Node.js `^20.19.0` ou `>=22.12.0` (la version exacte est aussi épinglée dans `.node-version`).

1. Installer les dépendances : `npm install`
2. Lancer l'application : `npm run dev` (port 3000)
3. Vérifier : `npm run lint` · `npm test` · `npm run build`

## Déploiement local sur WampServer (`deploy/wamp/`)

Le dossier unique **[`deploy/wamp/`](deploy/wamp/GUIDE-DEPLOIEMENT.md)** regroupe tout ce qu'il faut pour déployer sur WampServer (Windows / réseau local), prêt à l'emploi sans Node.js :

- `index.html`, `assets/`, `.htaccess` — build autonome compilé avec chemins relatifs (`./`), utilisable à la racine ou dans un sous-dossier ;
- `schema.sql` — base **MySQL 8** : 13 tables, photos en `MEDIUMBLOB`, suivi des migrations ;
- `api/` — API PHP (PDO) : étudiants, photos, import ;
- `apache-vhost.conf` — VirtualHost Apache ;
- `scripts/backup.bat` + `verifier-restauration.sql` — sauvegarde quotidienne et contrôles.

Mise en place rapide :

1. Copier le contenu de `deploy/wamp/` dans `C:\wamp64\www\portail-scolarite\`.
2. Ouvrir `http://localhost/portail-scolarite/` (ou configurer le VirtualHost `http://portail-scolarite.local/`).
3. Après une modification du code source, régénérer le build dans `deploy/wamp/` avec : `npm run build:wamp` (préserve `api/`, `schema.sql` et `scripts/`).

Guide pas à pas : **[deploy/wamp/GUIDE-DEPLOIEMENT.md](deploy/wamp/GUIDE-DEPLOIEMENT.md)**.

> ⚠️ Les photos ne sont **jamais** stockées en base64 : elles sont converties en
> octets JPEG bruts (`MEDIUMBLOB`). Le fichier `.htaccess` bloque l'accès HTTP
> direct aux fichiers `.sql`, `.bat`, `.conf`, `.md` et au dossier `scripts/`.
> `deploy/wamp/api/config.php` contient des identifiants et n'est jamais versionné.

## Déploiement sur Cloudflare (Workers Builds)

Le site est déployé par **Cloudflare Workers Builds** (assets statiques) et non par Cloudflare Pages :

| Paramètre (dashboard Cloudflare) | Valeur recommandée |
| --- | --- |
| Build command | `npm run build` (aussi défini dans `wrangler.jsonc` → `build.command`, donc une valeur vide fonctionne) |
| Deploy command | `npx wrangler deploy` |
| Framework | Vite (auto-détecté) |
| Production branch | `main` |

Points importants :

- **Node.js** : Vite 8 exige Node `^20.19.0 || >=22.12.0`. Le fichier `.node-version` (`22.12.0`) est lu automatiquement par le builder — ne pas le supprimer.
- **Gestionnaire de paquets** : le projet utilise **npm** en local (`package-lock.json`). Le builder Cloudflare, lui, installe avec **bun** (`bun install --frozen-lockfile`).

  > ⚠️ **Ne jamais versionner `bun.lock`** (il est dans `.gitignore`). Un `bun.lock` commité, même parfaitement synchronisé, casse le déploiement : si le builder en restaure une version obsolète (cache de dépendances ou ancienne branche de fonctionnalité), l'installation figée échoue avec
  > `error: lockfile had changes, but lockfile is frozen`.
  >
  > **Sans `bun.lock`, `bun install --frozen-lockfile` ne fait aucune vérification de lockfile et résout simplement les dépendances** — le problème disparaît définitivement. `package-lock.json` reste le lockfile de référence et doit être à jour après toute modification de `package.json` (`npm install`).

- **Configuration wrangler** : `wrangler.jsonc` est **versionné** (nom du Worker, `assets.directory: ./dist`, repli SPA `not_found_handling: single-page-application`). Il est indispensable : sans lui, `wrangler deploy` tente une auto-configuration **interactive** et échoue dans un environnement de CI (message « If there is code to deploy, you can either… »).
- **SPA fallback** : géré par `wrangler.jsonc`. **Ne pas ajouter de `public/_redirects` avec `/* /index.html 200`** : l'API Workers Assets le rejette (`Infinite loop detected`, code `100324`) et fait échouer le déploiement.
- **Variables d'environnement** : aucune n'est requise. `GEMINI_API_KEY` (voir `.env.example`) n'est pas utilisée par le code.
- Les assets statiques sont résolus automatiquement selon le mode de build (`/` sur Cloudflare, `./` dans `deploy/wamp/`).

## Vérifier que le site déployé est à jour

Après une fusion sur `main`, Cloudflare Workers Builds reconstruit et redéploie
automatiquement. Pour vérifier quelle version est réellement en ligne :

1. **GitHub** → onglet *Actions* / checks du commit `main` : le check
   `Workers Builds: portailscolarit-uu` doit être **vert**.
2. **Cloudflare** → *Workers & Pages* → `portailscolarit-uu` → *Déploiements* :
   le déploiement le plus récent doit correspondre au **dernier commit de
   `main`** (et non à un commit plus ancien).
3. Dans l'application, la page unifiée **Inscriptions & Certificats** doit
   proposer les boutons **« Certificats (n) »**, **« Cartes (n) »** et
   **« Vérifier QR »**, et l'onglet **Sauvegarde & Purge** l'export `.sql`.

**Si un déploiement semble bloqué** sur un ancien commit (« Déployé
manuellement ») : bouton *Réessayer de générer le déploiement*, ou pousser un
nouveau commit sur `main` pour redéclencher le build.

> L'étape « Installation » échoue en quelques secondes avec
> `lockfile had changes, but lockfile is frozen` quand le builder compile un
> commit **antérieur** à la suppression de `bun.lock`. C'est un symptôme de
> version obsolète, pas du code actuel : voir la section « Gestionnaire de
> paquets » ci-dessus.
