# Portail Scolarité Uu

Portail de gestion de la scolarité, des inscriptions universitaires et d'édition des certificats de scolarité de l'Université de Toliara.

> Application 100 % front-end : les données sont conservées dans le navigateur (localStorage). Aucun backend ni clé API n'est nécessaire pour le build ou la production.

## Développement local

**Prérequis :** Node.js `^20.19.0` ou `>=22.12.0` (la version exacte est aussi épinglée dans `.node-version`).

1. Installer les dépendances : `npm install`
2. Lancer l'application : `npm run dev` (port 3000)
3. Vérifier : `npm run lint` · `npm test` · `npm run build`

## Déploiement sur un serveur local (WAMP + MySQL)

Pour une installation sur site (serveur universitaire, réseau local), un
paquet complet est fourni dans [`deploy/wamp/`](deploy/wamp/GUIDE-DEPLOIEMENT.md) :

- `schema.sql` — base **MySQL 8** : 13 tables, photos en `MEDIUMBLOB`, suivi des migrations ;
- `api/` — API PHP (PDO) : étudiants, photos, import du JSON existant ;
- `apache-vhost.conf` — VirtualHost Apache ;
- `scripts/backup.bat` + `verifier-restauration.sql` — sauvegarde quotidienne et contrôles.

Guide pas à pas : **[deploy/wamp/GUIDE-DEPLOIEMENT.md](deploy/wamp/GUIDE-DEPLOIEMENT.md)**.

> ⚠️ Les photos ne sont **jamais** stockées en base64 : elles sont converties en
> octets JPEG bruts (`MEDIUMBLOB`). Le base64 ne sert que de format d'échange dans l'API.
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
- Les assets statiques sont résolus automatiquement selon le mode de build (`/` sur Cloudflare, `./` dans `wamp/`).

## Build autonome prêt à l'emploi pour WampServer (`wamp/`)

Le dossier **`wamp/`** contient directement **`wamp/index.html`**, ses assets compilés (`wamp/assets/`) et `wamp/.htaccess` prêts à l'emploi sans Node.js :

1. Copier le dossier `wamp/` (ou son contenu) dans `C:\wamp64\www\` (ex. `C:\wamp64\www\portail-scolarite\`).
2. Ouvrir dans le navigateur : `http://localhost/portail-scolarite/` (ou `http://localhost/PortailScolarit-Uu/wamp/`).
3. Après une modification du code source, régénérer le dossier avec : `npm run build:wamp`.

## Vérifier que le site déployé est à jour

Après une fusion sur `main`, Cloudflare Workers Builds reconstruit et redéploie
automatiquement. Pour vérifier quelle version est réellement en ligne :

1. **GitHub** → onglet *Actions* / checks du commit `main` : le check
   `Workers Builds: portailscolarit-uu` doit être **vert**.
2. **Cloudflare** → *Workers & Pages* → `portailscolarit-uu` → *Déploiements* :
   le déploiement le plus récent doit correspondre au **dernier commit de
   `main`** (et non à un commit plus ancien).
3. Dans l'application, l'onglet **Certificats de scolarité** doit afficher les
   boutons **« Cartes (n) »** et **« Toutes les cartes (n) »**. Si ces boutons
   sont absents, le site sert une ancienne version : relancer le déploiement.

**Si un déploiement semble bloqué** sur un ancien commit (« Déployé
manuellement ») : bouton *Réessayer de générer le déploiement*, ou pousser un
nouveau commit sur `main` pour redéclencher le build.

> L'étape « Installation » échoue en quelques secondes avec
> `lockfile had changes, but lockfile is frozen` quand le builder compile un
> commit **antérieur** à la suppression de `bun.lock`. C'est un symptôme de
> version obsolète, pas du code actuel : voir la section « Gestionnaire de
> paquets » ci-dessus.
