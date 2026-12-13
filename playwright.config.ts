import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    ...devices['Pixel 7'],
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    trace: 'retain-on-failure',
  },
  // A pretend Supabase in memory (scripts/local-cloud.mjs), and both apps built against it and served like Vercel does.
  webServer: [
    {
      command: 'node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/local-cloud.mjs --port 54329',
      url: 'http://127.0.0.1:54329/health',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'npx vite build && npx vite build -c vite.customer.config.ts && node scripts/serve-dist.mjs --port 4173',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
      timeout: 180_000,
      env: { VITE_SUPABASE_URL: 'http://127.0.0.1:54329', VITE_SUPABASE_ANON_KEY: 'local-anon-key' },
    },
  ],
});
