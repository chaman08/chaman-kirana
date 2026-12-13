// Supabase Edge Function "send-push" (runs on Deno at Supabase, free tier).
//
// It is woken by the database (pg_net, at once when a message is waiting, and every minute as a backup),
// takes waiting messages with push_take(), sends each to the right phones with Web Push, and reports back
// with push_done(). Secrets live only here, set with `supabase secrets set` (see README "Notifications"):
//   PUSH_WEBHOOK_SECRET  the same random text you put in private.push_config (proves the call came from your database)
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY  from `node scripts/make-vapid.mjs`
//   VAPID_SUBJECT        mailto:you@example.com (push services contact this address if something goes wrong)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
//
// Deploy: supabase functions deploy send-push --no-verify-jwt

import webpush from 'npm:web-push@3.6.7';
import { buildMessage, type PushKind, type PushPayload } from './messages.ts';

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

interface Sub { id: string; endpoint: string; p256dh: string; auth: string }
interface Msg { id: number; kind: PushKind; payload: PushPayload; lang: string; shop_name: string; to_owner: boolean; subs: Sub[] }

const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Missing secret ${k}`);
  return v;
};

async function rpc<T>(fn: string, args: unknown): Promise<T> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${fn}: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  if (!sameSecret(req.headers.get('x-push-secret') ?? '', env('PUSH_WEBHOOK_SECRET'))) return new Response('Forbidden', { status: 403 });

  webpush.setVapidDetails(env('VAPID_SUBJECT'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));

  let total = 0;
  // A few rounds, so a burst of orders is sent in one wake-up; each round takes at most 50 messages.
  for (let round = 0; round < 4; round++) {
    const msgs = await rpc<Msg[]>('push_take', { p_limit: 50 });
    if (!msgs.length) break;
    const sent: number[] = []; const gone: string[] = []; const failed: string[] = []; const ok: string[] = [];

    await Promise.all(msgs.map(async (m) => {
      const note = buildMessage(m.kind, m.payload, m.lang, m.shop_name);
      const body = JSON.stringify({ ...note, kind: m.kind, order_id: m.payload.order_id ?? null });
      let anyOk = m.subs.length === 0; // nobody to tell: done
      await Promise.all(m.subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body,
            { TTL: m.kind === 'back_in_stock' ? 86_400 : 3_600, urgency: m.to_owner ? 'high' : 'normal' });
          ok.push(s.id); anyOk = true;
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) { gone.push(s.id); } else { failed.push(s.id); }
        }
      }));
      // A message counts as sent when at least one phone got it, or when every phone it was for has gone away.
      if (anyOk || m.subs.every((s) => gone.includes(s.id))) sent.push(m.id);
    }));

    await rpc('push_done', { p_results: { sent, gone, failed, ok } });
    total += msgs.length;
    if (msgs.length < 50) break;
  }
  return new Response(JSON.stringify({ handled: total }), { headers: { 'Content-Type': 'application/json' } });
});
