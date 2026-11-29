# Portail Scolarité Uu

Portail de gestion de la scolarité, des inscriptions universitaires et d'édition des certificats de scolarité de l'Université de Toliara.

> Application 100 % front-end : les données sont conservées dans le navigateur (localStorage). Aucun backend ni clé API n'est nécessaire pour le build ou la production.

## Développement local

**Prérequis :** Node.js `^20.19.0` ou `>=22.12.0` (la version exacte est aussi épinglée dans `.node-version`).

1. Installer les dépendances : `npm install`
2. Lancer l'application : `npm run dev` (port 3000)
3. Vérifier : `npm run lint` · `npm test` · `npm run build`

## Déploiement sur Cloudflare (Workers Builds)

Le site est déployé par **Cloudflare Workers Builds** (assets statiques) et non par Cloudflare Pages :

| Paramètre (dashboard Cloudflare) | Valeur recommandée |
| --- | --- |
| Build command | `npm run build` (désormais aussi défini dans `wrangler.jsonc` → `build.command`, donc une valeur vide fonctionne) |
| Deploy command | `npx wrangler deploy` |
| Framework | Vite (auto-détecté) |
| Production branch | `main` |

Points importants :

- **Node.js** : Vite 8 exige Node `^20.19.0 || >=22.12.0`. Le fichier `.node-version` (`22.12.0`) est lu automatiquement par le builder — ne pas le supprimer.
- **Gestionnaire de paquets** : le projet utilise **npm** en local (`package-lock.json`) et **bun** sur Cloudflare Workers Builds, qui exécute `bun install --frozen-lockfile` à partir de `bun.lock`. Les deux lockfiles sont donc **versionnés** et doivent rester synchronisés avec `package.json` (un test le vérifie).

  > **Après toute modification de `package.json`**, régénérer le lockfile bun, sinon le déploiement échoue avec `error: lockfile had changes, but lockfile is frozen` :
  >
  > ```bash
  > npx bun@1.4.4 install --lockfile-only   # met à jour bun.lock
  > npx bun@1.4.4 install --frozen-lockfile # vérifie comme le builder
  > ```
  >
  > **Filet de sécurité** : le builder Cloudflare restaure parfois un `bun.lock`
  > obsolète depuis son cache de dépendances (`esbuild ^0.25.0`), ce qui fait
  > échouer `bun install --frozen-lockfile`. La commande de build commence donc
  > par `npm run sync:lock` (`bun install --lockfile-only || true`), qui
  > resynchronise le lockfile avec `package.json` avant `vite build`.

- **Configuration wrangler** : `wrangler.jsonc` est **versionné** (nom du Worker, `assets.directory: ./dist`, repli SPA `not_found_handling: single-page-application`). Il est indispensable : sans lui, `wrangler deploy` tente une auto-configuration **interactive** et échoue dans un environnement de CI (message « If there is code to deploy, you can either… »).
- **SPA fallback** : géré par `wrangler.jsonc`. **Ne pas ajouter de `public/_redirects` avec `/* /index.html 200`** : l'API Workers Assets le rejette (`Infinite loop detected`, code `100324`) et fait échouer le déploiement.
- **Variables d'environnement** : aucune n'est requise. `GEMINI_API_KEY` (voir `.env.example`) n'est pas utilisée par le code.
- Les assets statiques sont référencés en chemins absolus (`/assets/...`) : le site doit être servi à la racine du domaine, pas dans un sous-dossier.
