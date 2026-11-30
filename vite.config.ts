import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';

// `import.meta.dirname` requires Node >= 20.11; derive the root from the
// module URL instead so the config loads on any Node version.
const rootDir = fileURLToPath(new URL('.', import.meta.url));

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

# Masque les signatures techniques et évite le cache figé sur index.html
<IfModule mod_headers.c>
  Header always unset X-Powered-By
  Header always set X-Content-Type-Options "nosniff"
  Header always set X-Frame-Options "SAMEORIGIN"
  Header always set Referrer-Policy "strict-origin-when-cross-origin"
  <Files "index.html">
    Header set Cache-Control "no-cache, must-revalidate"
  </Files>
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
