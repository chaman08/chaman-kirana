/**
 * The customer app (/shop/): a separate build with its own manifest, icons and service worker,
 * so it installs separately from the owner app and never contains owner screens or the shop database.
 * Output: dist/shop/. Built after the owner app (npm run build does both).
 */
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

/** Start the connection to Supabase while the app's code is still downloading (saves a round trip on slow data). */
function preconnectSupabase(url: string | undefined): Plugin {
  return {
    name: 'preconnect-supabase',
    transformIndexHtml: () => (url ? [{ tag: 'link', attrs: { rel: 'preconnect', href: new URL(url).origin, crossorigin: '' }, injectTo: 'head' }] : []),
  };
}

const rootDir = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL('./shop', import.meta.url)),
  base: '/shop/',
  envDir: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: 'public',
  plugins: [
    react(),
    tailwindcss(),
    preconnectSupabase(process.env.VITE_SUPABASE_URL ?? loadEnv(mode, rootDir, 'VITE_').VITE_SUPABASE_URL),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icons/icon.svg'],
      manifest: {
        id: '/shop/',
        name: 'Chaman Kirana Stores',
        short_name: 'Chaman Kirana',
        description: 'Order for pickup, or scan and pay in the shop',
        lang: 'en-IN',
        start_url: '/shop/',
        scope: '/shop/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#ffffff',
        theme_color: '#9a3412',
        icons: [
          { src: '/shop/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/shop/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/shop/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        importScripts: ['push-sw.js'], // push notifications (shop/public/push-sw.js)
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/shop/index.html',
        navigateFallbackAllowlist: [/^\/shop\//],
        cleanupOutdatedCaches: true,
        // Catalogue data is cached by the app itself (it comes from POST requests); product photos are cached here.
        runtimeCaching: [{
          urlPattern: /\/storage\/v1\/object\/public\/product-images\//,
          handler: 'CacheFirst',
          options: { cacheName: 'product-images', expiration: { maxEntries: 600, maxAgeSeconds: 30 * 24 * 3600 } },
        }],
      },
    }),
  ],
  server: { fs: { allow: [fileURLToPath(new URL('.', import.meta.url))] } },
  build: {
    target: 'es2020',
    sourcemap: false,
    outDir: fileURLToPath(new URL('./dist/shop', import.meta.url)),
    emptyOutDir: true,
  },
}));
