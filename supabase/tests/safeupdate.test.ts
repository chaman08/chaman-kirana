/**
 * Supabase loads the "safeupdate" guard for calls from the apps: an UPDATE or DELETE with no WHERE clause
 * is refused ("UPDATE requires a WHERE clause"), even inside a security definer function.
 * PGlite has no such guard, so this test reads the SQL of the latest version of every function instead.
 */
import { expect, it } from 'vitest';
import { freshDb } from './harness';

/** UPDATE / DELETE statements in `body` that have no WHERE before their `;`. INSERT … ON CONFLICT DO UPDATE is fine. */
export function unguardedWrites(body: string): string[] {
  const sql = body.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
  const out: string[] = [];
  for (const m of sql.matchAll(/\b(update|delete\s+from)\s+[\w.]+/gi)) {
    const before = sql.slice(Math.max(0, m.index! - 15), m.index!).toLowerCase();
    if (/(\bon|\bfor|\bbefore|\bafter|\bor|\bof|\bgrant|\bdo)\s*$/.test(before)) continue; // trigger events, locks, ON CONFLICT
    const end = sql.indexOf(';', m.index!);
    const stmt = sql.slice(m.index!, end < 0 ? undefined : end);
    if (!/\bwhere\b/i.test(stmt)) out.push(stmt.replace(/\s+/g, ' ').slice(0, 120));
  }
  return out;
}

it('the checker spots an UPDATE without WHERE and accepts the safe forms', () => {
  expect(unguardedWrites('begin update private.instance set a = 1; end')).toHaveLength(1);
  expect(unguardedWrites('delete from public.x;')).toHaveLength(1);
  expect(unguardedWrites('update t set a = 1 where one;')).toHaveLength(0);
  expect(unguardedWrites('insert into t values (1) on conflict (id) do update set n = t.n + 1 returning n into x;')).toHaveLength(0);
  expect(unguardedWrites("select * from t for update; create trigger x before insert or update on t")).toHaveLength(0);
});

it('no function in public or private runs an UPDATE or DELETE without a WHERE clause', async () => {
  const db = await freshDb();
  const fns = await db.pg.query<{ name: string; body: string }>(`
    select n.nspname || '.' || p.proname as name, p.prosrc as body
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prolang in (select oid from pg_language where lanname in ('plpgsql', 'sql'))`);
  const bad = fns.rows.flatMap((f) => unguardedWrites(f.body).map((s) => `${f.name}: ${s}`));
  expect(bad).toEqual([]);
}, 60_000);
