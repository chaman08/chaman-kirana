/** Every migration can be undone, and applied again after that. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { freshDb, migrationFiles } from './harness';

it('down files undo the migrations in reverse order, and the migrations apply again', async () => {
  const db = await freshDb();
  const dir = join(import.meta.dirname, '..', 'migrations');
  const files = migrationFiles();
  for (const f of [...files].reverse()) await db.pg.exec(readFileSync(join(dir, f.replace(/\.sql$/, '.down.sql')), 'utf8'));
  const left = await db.pg.query<{ n: string }>(`select count(*) n from pg_tables where schemaname in ('public','private')`);
  expect(Number(left.rows[0]!.n)).toBe(0);
  for (const f of files) await db.pg.exec(readFileSync(join(dir, f), 'utf8'));
  const back = await db.pg.query<{ n: string }>(`select count(*) n from pg_tables where schemaname = 'public'`);
  expect(Number(back.rows[0]!.n)).toBeGreaterThan(25);
}, 60_000);
