import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './customer.css';
import { CustomerApp } from './App';
import { takeTokensFromHash } from './auth';
import { watchInstall } from './install';
import { saveToken, tokenFromQr } from './scanStore';

// Opened from the QR poster in the shop (/shop/?in_store=1&t=…): remember it for this visit, and keep the shop token.
try {
  if (new URLSearchParams(location.search).get('in_store') === '1') sessionStorage.setItem('ckc.inStore', '1');
  const token = tokenFromQr(location.href);
  if (token) saveToken(token);
} catch { /* private mode */ }
// Back from Google sign-in: keep the tokens (they arrive in the address after #).
takeTokensFromHash();
watchInstall();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CustomerApp />
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }));
}
