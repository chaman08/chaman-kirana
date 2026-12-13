// Makes the key pair for push notifications (VAPID). Run once: node scripts/make-vapid.mjs
// The PUBLIC key goes into .env.local and Vercel as VITE_VAPID_PUBLIC_KEY (safe to share).
// The PRIVATE key goes ONLY into Supabase:  supabase secrets set VAPID_PRIVATE_KEY=...  Never commit it.
import { webcrypto as crypto } from 'node:crypto';

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const pub = await crypto.subtle.exportKey('raw', pair.publicKey);
const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);

console.log('Public key  (VITE_VAPID_PUBLIC_KEY and VAPID_PUBLIC_KEY):');
console.log(b64url(pub));
console.log('\nPrivate key (VAPID_PRIVATE_KEY, Supabase secret only):');
console.log(jwk.d);
