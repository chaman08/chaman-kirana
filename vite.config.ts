import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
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
        globIgnores: ['shop/**'],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },
  build: { target: 'es2020', sourcemap: false },
});
