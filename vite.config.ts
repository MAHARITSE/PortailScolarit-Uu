import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';

// `import.meta.dirname` requires Node >= 20.11; derive the root from the
// module URL instead so the config loads on any Node version.
const rootDir = fileURLToPath(new URL('.', import.meta.url));

const CLOUDFLARE_HEADERS = `/
  Cache-Control: no-cache, no-store, must-revalidate
/index.html
  Cache-Control: no-cache, no-store, must-revalidate
/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;

const WAMP_HTACCESS = `# Configuration Apache / WampServer — Portail Scolarité Uu (paquet unifié deploy/wamp)
Options -Indexes
DirectoryIndex index.html

<IfModule mod_mime.c>
  AddType application/javascript .js .mjs
  AddType text/css .css
  AddType image/jpeg .jpg .jpeg
  AddType image/png .png
  AddType image/svg+xml .svg
</IfModule>

# Protège les fichiers d'installation / administration (schéma SQL, scripts, config Apache, guide)
<FilesMatch "\\.(sql|bat|conf|md)$">
  Require all denied
</FilesMatch>

# Masque les signatures techniques et évite le cache figé sur index.html / indisponible.html / sw.js
<IfModule mod_headers.c>
  Header always unset X-Powered-By
  Header always set X-Content-Type-Options "nosniff"
  Header always set X-Frame-Options "SAMEORIGIN"
  Header always set Referrer-Policy "strict-origin-when-cross-origin"
  <FilesMatch "^(index\\.html|indisponible\\.html|sw\\.js)$">
    Header set Cache-Control "no-cache, must-revalidate"
  </FilesMatch>
</IfModule>

<IfModule mod_rewrite.c>
  RewriteEngine On

  # Bloque l'accès HTTP direct au dossier scripts/
  RewriteRule ^scripts(/|$) - [F,L,NC]

  # Laisse api/.htaccess router /api/* vers api/index.php
  RewriteCond %{REQUEST_URI} !^(.*/)?api(/|$) [NC]
  RewriteCond %{REQUEST_FILENAME} !-f
  RewriteCond %{REQUEST_FILENAME} !-d
  RewriteRule ^ index.html [L]
</IfModule>
`;

const WAMP_UNAVAILABLE_HTML = `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Portail Scolarité Uu — Service indisponible</title>
    <style>
      *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        min-height: 100vh;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        background: linear-gradient(135deg, #f1f5f9 0%, #f8fafc 55%, #eff6ff 100%);
        color: #0f172a;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
      }
      .card {
        width: 100%;
        max-width: 440px;
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 16px;
        box-shadow: 0 12px 30px rgba(15, 23, 42, 0.08);
        overflow: hidden;
      }
      .header {
        background: #0f172a;
        color: #ffffff;
        padding: 20px 24px;
        display: flex;
        align-items: center;
        gap: 14px;
      }
      .logo {
        width: 44px;
        height: 44px;
        border-radius: 8px;
        object-fit: contain;
        background: #ffffff;
        padding: 2px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        flex-shrink: 0;
      }
      .title { font-size: 16px; font-weight: 700; line-height: 1.25; }
      .subtitle { font-size: 12px; color: #cbd5e1; margin-top: 2px; }
      .body { padding: 24px; text-align: center; }
      .icon-box {
        width: 56px;
        height: 56px;
        margin: 0 auto 12px;
        border-radius: 14px;
        background: #fef2f2;
        border: 1px solid #fecaca;
        color: #dc2626;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .badge {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        background: #fef2f2;
        border: 1px solid #fecaca;
        color: #b91c1c;
        font-size: 11px;
        font-weight: 600;
        margin-bottom: 12px;
      }
      h2 { font-size: 18px; font-weight: 700; color: #0f172a; margin-bottom: 10px; }
      .desc {
        font-size: 13px;
        line-height: 1.55;
        color: #475569;
        margin-bottom: 18px;
      }
      .monitor {
        display: flex;
        align-items: center;
        gap: 12px;
        text-align: left;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        padding: 12px 14px;
        font-size: 12px;
        line-height: 1.45;
        color: #475569;
        margin-bottom: 18px;
      }
      .dot {
        width: 10px;
        height: 10px;
        border-radius: 999px;
        background: #f59e0b;
        box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.55);
        animation: pulse 1.8s infinite;
        flex-shrink: 0;
      }
      @keyframes pulse {
        0% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.55); }
        70% { box-shadow: 0 0 0 8px rgba(245, 158, 11, 0); }
        100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0); }
      }
      .btn {
        width: 100%;
        border: 0;
        border-radius: 10px;
        background: #2563eb;
        color: #ffffff;
        font-size: 13px;
        font-weight: 600;
        padding: 11px 16px;
        cursor: pointer;
        transition: background 0.15s ease, opacity 0.15s ease;
      }
      .btn:hover { background: #1d4ed8; }
      .btn:disabled { opacity: 0.7; cursor: wait; }
    </style>
  </head>
  <body>
    <main class="card">
      <header class="header">
        <img
          class="logo"
          src="./assets/logo-uu.jpg"
          alt="Logo Université de Toliara"
          onerror="this.style.display='none'"
        />
        <div>
          <div class="title">Portail Scolarité Uu</div>
          <div class="subtitle">Université de Toliara</div>
        </div>
      </header>
      <section class="body">
        <div class="icon-box" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="2" y1="2" x2="22" y2="22"></line>
            <path d="M8.5 16.5a5 5 0 0 1 7 0"></path>
            <path d="M2 8.82a15 15 0 0 1 4.17-2.65"></path>
            <path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"></path>
            <path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"></path>
            <path d="M5 13a10 10 0 0 1 5.24-2.76"></path>
            <line x1="12" y1="20" x2="12.01" y2="20"></line>
          </svg>
        </div>
        <div class="badge">Accès temporairement bloqué</div>
        <h2>Service momentanément indisponible</h2>
        <p class="desc">
          La connexion avec le serveur est interrompue ou le service ne répond pas.
          Par mesure de sécurité, l&#39;accès à l&#39;application est suspendu jusqu&#39;au rétablissement du service.
        </p>
        <div class="monitor">
          <span class="dot" aria-hidden="true"></span>
          <span>Surveillance automatique de la connexion en cours. L&#39;application s&#39;ouvrira automatiquement dès le retour du serveur.</span>
        </div>
        <button id="retry-btn" class="btn" type="button">Vérifier la connexion</button>
      </section>
    </main>
    <script>
      (function () {
        var btn = document.getElementById('retry-btn');
        var checking = false;

        function fetchWithTimeout(url, timeoutMs) {
          var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          var timer = controller ? setTimeout(function () { controller.abort(); }, timeoutMs) : null;
          return fetch(url, {
            method: 'GET',
            cache: 'no-store',
            headers: { Accept: 'application/json' },
            signal: controller ? controller.signal : undefined
          }).finally(function () {
            if (timer) clearTimeout(timer);
          });
        }

        function probeUrl(url) {
          return fetchWithTimeout(url, 4000).then(function (res) {
            if (!res.ok) return false;
            return res.json().then(function (data) {
              return Boolean(data && data.ok === true);
            });
          }).catch(function () {
            return false;
          });
        }

        function checkServer(manual) {
          if (checking) return;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
          checking = true;
          if (manual && btn) {
            btn.disabled = true;
            btn.textContent = 'Vérification en cours…';
          }
          probeUrl('./api/version').then(function (ok) {
            if (ok) return true;
            return probeUrl('./api/index.php?route=%2Fapi%2Fversion');
          }).then(function (ok) {
            if (ok) {
              window.location.replace('./');
            }
          }).finally(function () {
            checking = false;
            if (manual && btn) {
              btn.disabled = false;
              btn.textContent = 'Vérifier la connexion';
            }
          });
        }

        if (btn) {
          btn.addEventListener('click', function () { checkServer(true); });
        }
        window.addEventListener('online', function () { checkServer(false); });
        window.addEventListener('focus', function () { checkServer(false); });
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') checkServer(false);
        });
        setInterval(function () { checkServer(false); }, 3000);
        checkServer(false);
      })();
    </script>
  </body>
</html>
`;

const WAMP_SERVICE_WORKER = `/* Garde-fou de navigation Portail Scolarité Uu — bloque l'accès hors-ligne sans mettre en cache les données */
const GUARD_CACHE = 'portail-scolarite-guard-v1';
const FALLBACK_PAGE = './indisponible.html';
const GUARD_ASSETS = [FALLBACK_PAGE, './assets/logo-uu.jpg'];
const NAV_TIMEOUT_MS = 4500;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(GUARD_CACHE)
      .then((cache) => cache.addAll(GUARD_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('portail-scolarite-guard-') && k !== GUARD_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchNavigationWithTimeout(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NAV_TIMEOUT_MS);
  return fetch(request, { cache: 'no-store', signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.pathname.includes('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetchNavigationWithTimeout(req)
        .then((response) => {
          if (response && response.status >= 500) {
            return caches.match(FALLBACK_PAGE).then((cached) => cached || response);
          }
          return response;
        })
        .catch(() =>
          caches.match(FALLBACK_PAGE).then(
            (cached) =>
              cached ||
              new Response('Service momentanément indisponible.', {
                status: 503,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
              })
          )
        )
    );
    return;
  }

  if (url.pathname.endsWith('/assets/logo-uu.jpg')) {
    event.respondWith(
      fetch(req).catch(() => caches.match('./assets/logo-uu.jpg'))
    );
  }
});
`;

export default defineConfig(({ command, mode }) => {
  let resolvedOutDir = path.resolve(rootDir, 'dist');
  const isWampOutDir = (): boolean =>
    path.basename(resolvedOutDir).toLowerCase() === 'wamp';
  const isWampBuild =
    command === 'build' &&
    (mode === 'wamp' ||
      process.argv.some((arg) => /(?:^|=).*[/\\]?wamp\/?$/i.test(arg)));

  return {
    define: {
      __WAMP_MYSQL_MODE__: JSON.stringify(isWampBuild),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Builds into dist/ or unified deploy/wamp/:
      // - In deploy/wamp/ (built with --emptyOutDir=false so api/, schema.sql,
      //   scripts/, apache-vhost.conf and GUIDE-DEPLOIEMENT.md are preserved),
      //   removes stale hashed JS/CSS bundles in assets/ before writing fresh ones.
      // - Copies src/assets if present and writes deploy/wamp/.htaccess.
      {
        name: 'manage-wamp-bundle',
        apply: 'build',
        configResolved(config): void {
          resolvedOutDir = path.resolve(rootDir, config.build.outDir);
        },
        buildStart(): void {
          if (!isWampOutDir()) return;
          const assetsDir = path.join(resolvedOutDir, 'assets');
          if (!fs.existsSync(assetsDir)) return;
          for (const entry of fs.readdirSync(assetsDir)) {
            if (/^index-[A-Za-z0-9_-]+\.(js|css|map)$/.test(entry)) {
              fs.rmSync(path.join(assetsDir, entry), {force: true});
            }
          }
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const outAssets = path.resolve(resolvedOutDir, 'src/assets');
          if (fs.existsSync(resolvedOutDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, outAssets, {recursive: true, force: true});
          }
          if (isWampOutDir() && fs.existsSync(resolvedOutDir)) {
            fs.writeFileSync(
              path.join(resolvedOutDir, '.htaccess'),
              WAMP_HTACCESS,
              'utf8'
            );
            fs.writeFileSync(
              path.join(resolvedOutDir, 'indisponible.html'),
              WAMP_UNAVAILABLE_HTML,
              'utf8'
            );
            fs.writeFileSync(
              path.join(resolvedOutDir, 'sw.js'),
              WAMP_SERVICE_WORKER,
              'utf8'
            );
          } else if (!isWampOutDir() && fs.existsSync(resolvedOutDir)) {
            fs.writeFileSync(
              path.join(resolvedOutDir, '_headers'),
              CLOUDFLARE_HEADERS,
              'utf8'
            );
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': rootDir,
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
