import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './customer.css';
import { CustomerApp } from './App';

// Opened from the QR poster in the shop (/shop/?in_store=1): remember it for this visit.
try {
  if (new URLSearchParams(location.search).get('in_store') === '1') sessionStorage.setItem('ckc.inStore', '1');
} catch { /* private mode */ }

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CustomerApp />
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }));
}
