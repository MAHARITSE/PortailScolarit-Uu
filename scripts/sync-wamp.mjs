#!/usr/bin/env node
/**
 * Déploiement vers un serveur local WAMP — Portail Scolarité Uu
 * ---------------------------------------------------------------------
 * Copie le build et l'API vers le dossier servi par Apache, sans risque
 * d'écraser la configuration locale (`config.php`, qui contient les
 * identifiants MySQL).
 *
 * Utilisation :
 *   npm run build && npm run sync:wamp
 *   npm run sync:wamp -- --target "D:/wamp64/www/portail-scolarite"
 *
 * La cible peut aussi être définie par la variable d'environnement
 * WAMP_TARGET, plus pratique pour un script récurrent.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const API_SRC = path.join(ROOT, 'deploy', 'wamp', 'api');

const argumentTarget = (() => {
  const index = process.argv.indexOf('--target');
  return index !== -1 ? process.argv[index + 1] : undefined;
})();

const target =
  argumentTarget ||
  process.env.WAMP_TARGET ||
  'C:/wamp64/www/portail-scolarite';

function fail(message) {
  console.error(`\n  ERREUR : ${message}\n`);
  process.exit(1);
}

console.log('\nPortail Scolarité — déploiement vers WAMP');
console.log(`  source : ${DIST}`);
console.log(`  cible  : ${target}\n`);

if (!existsSync(DIST) || readdirSync(DIST).length === 0) {
  fail('le dossier dist/ est absent ou vide. Lancez `npm run build` d’abord.');
}
if (!existsSync(API_SRC)) {
  fail(`l’API est introuvable : ${API_SRC}`);
}
if (path.resolve(target) === path.resolve(ROOT)) {
  fail('la cible ne peut pas être la racine du projet.');
}

mkdirSync(target, { recursive: true });

// ---------------------------------------------------------------------
// 1. Fichiers du site (build Vite)
// ---------------------------------------------------------------------
// On ne supprime PAS tout le dossier cible : il contient `api/` avec la
// configuration MySQL de l'administrateur. Seuls `assets/` et `index.html`
// sont remplacés, plus les fichiers statiques de premier niveau.
const apiTarget = path.join(target, 'api');
const keep = new Set(['api']);

for (const entry of readdirSync(target)) {
  if (keep.has(entry)) continue;
  rmSync(path.join(target, entry), { recursive: true, force: true });
}

cpSync(DIST, target, { recursive: true });
console.log('  ✔ site copié (index.html + assets/)');

// ---------------------------------------------------------------------
// 2. API PHP
// ---------------------------------------------------------------------
mkdirSync(apiTarget, { recursive: true });
for (const entry of readdirSync(API_SRC)) {
  // config.php est la configuration LOCALE de l'administrateur (identifiants
  // MySQL) : elle ne doit jamais être écrasée par le modèle d'exemple.
  if (entry === 'config.php') continue;
  cpSync(path.join(API_SRC, entry), path.join(apiTarget, entry), {
    recursive: true,
    force: true,
  });
}
const hasConfig = existsSync(path.join(apiTarget, 'config.php'));
console.log(
  hasConfig
    ? '  ✔ API copiée (config.php existant conservé)'
    : '  ✔ API copiée — ⚠ config.php manquant : copiez config.example.php'
);

// ---------------------------------------------------------------------
// 3. Rappels
// ---------------------------------------------------------------------
console.log('\nTerminé.');
if (!hasConfig) {
  console.log(
    `\n  À FAIRE : copiez ${path.join(apiTarget, 'config.example.php')}\n` +
      `            vers ${path.join(apiTarget, 'config.php')} puis renseignez MySQL.\n`
  );
}
console.log('  Pensez à vider le cache du navigateur (Ctrl+Shift+R).\n');
