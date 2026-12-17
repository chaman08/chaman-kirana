import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { READER_CACHE, READER_DIR, READER_FILES } from './src/features/billscan/readerFiles.ts';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Files that are served from our own site as they are: pdf.js decoders for the picture formats scanners use
 * (JBIG2, JPEG 2000) and print colours, and the bill reader (Tesseract) with its language files.
 */
const OWN_FILES: Record<string, string> = {
  ...Object.fromEntries(['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm'].map((f) => [`/pdfjs/${f}`, `pdfjs-dist/wasm/${f}`])),
  ...Object.fromEntries(Object.entries(READER_FILES).map(([f, { from }]) => [READER_DIR + f, from])),
};
function ownFiles(): Plugin {
  const read = (from: string) => readFileSync(new URL(`node_modules/${from}`, import.meta.url));
  return {
    name: 'own-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const from = OWN_FILES[req.url?.split('?')[0] ?? ''];
        if (!from) { next(); return; }
        res.setHeader('Content-Type', from.endsWith('.js') ? 'text/javascript' : from.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        res.end(read(from));
      });
    },
    generateBundle() {
      for (const [to, from] of Object.entries(OWN_FILES)) this.emitFile({ type: 'asset', fileName: to.slice(1), source: read(from) });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    ownFiles(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icons/icon.svg'],
      manifest: {
        // same id as before (it defaulted to start_url), so the installed owner app is updated, not duplicated
        id: '/admin/bill',
        name: 'Chaman Kirana Stores',
        short_name: 'Chaman Kirana',
        description: 'Billing, stock and khata for Chaman Kirana Stores',
        lang: 'en-IN',
        start_url: '/admin/bill',
        // the customer app lives under /shop/ and installs on its own
        scope: '/admin/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#ffffff',
        theme_color: '#14532d',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        importScripts: ['push-sw.js'], // push notifications (public/push-sw.js)
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        // only owner pages open offline from this worker; "/" goes to the server, which sends it to the shop
        navigateFallbackAllowlist: [/^\/admin(\/|$)/],
        navigateFallbackDenylist: [/^\/shop(\/|$)/],
        // The PDF reader is big: downloaded when a PDF bill is first opened, then kept for use without internet.
        globIgnores: ['shop/**', 'assets/pdfjs-*', 'ocr/**'],
        runtimeCaching: [{
          urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/(assets\/pdfjs-|pdfjs\/)/.test(url.pathname),
          handler: 'CacheFirst',
          options: { cacheName: 'pdf-reader', expiration: { maxEntries: 8 } },
        }, {
          // filled by features/billscan/reader.ts
          urlPattern: new RegExp(`^https?://[^/]+${READER_DIR.replaceAll('.', '\\.')}`),
          handler: 'CacheFirst',
          options: { cacheName: READER_CACHE },
        }],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },
  build: {
    target: 'es2020',
    sourcemap: false,
    rolldownOptions: {
      output: {
        // a name of their own, so the offline cache above can tell the PDF files apart
        chunkFileNames: (c) => (c.moduleIds.some((m) => m.endsWith('/build/pdf.mjs')) ? 'assets/pdfjs-[hash].js' : 'assets/[name]-[hash].js'),
        assetFileNames: (a) => (a.names.some((n) => n.startsWith('pdf.worker')) ? 'assets/pdfjs-worker-[hash][extname]' : 'assets/[name]-[hash][extname]'),
      },
    },
  },
});
