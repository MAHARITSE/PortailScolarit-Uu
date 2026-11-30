import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';

// `import.meta.dirname` requires Node >= 20.11; derive the root from the
// module URL instead so the config loads on any Node version.
const rootDir = fileURLToPath(new URL('.', import.meta.url));

const WAMP_HTACCESS = `# Configuration Apache / WampServer — Portail Scolarité Uu
Options -Indexes
DirectoryIndex index.html

<IfModule mod_mime.c>
  AddType application/javascript .js .mjs
  AddType text/css .css
  AddType image/jpeg .jpg .jpeg
  AddType image/png .png
  AddType image/svg+xml .svg
</IfModule>

<IfModule mod_rewrite.c>
  RewriteEngine On
  RewriteCond %{REQUEST_FILENAME} !-f
  RewriteCond %{REQUEST_FILENAME} !-d
  RewriteRule ^ index.html [L]
</IfModule>
`;

export default defineConfig(() => {
  let resolvedOutDir = path.resolve(rootDir, 'dist');
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into the build output directory (dist/ or wamp/) so
      // unbundled static assets still resolve in production builds, and writes
      // wamp/.htaccess when building the standalone WAMP bundle.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        configResolved(config): void {
          resolvedOutDir = path.resolve(rootDir, config.build.outDir);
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
          if (
            path.basename(resolvedOutDir).toLowerCase() === 'wamp' &&
            fs.existsSync(resolvedOutDir)
          ) {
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
