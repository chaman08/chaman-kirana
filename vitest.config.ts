import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'supabase/tests/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/unit/setup.ts'],
    // the SQL tests build a Postgres database on first use
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
