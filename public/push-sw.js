/* Push notifications for Chaman Kirana Stores (loaded into the generated service worker with importScripts).
   Same file in public/ (owner app) and shop/public/ (customer app). Keep them identical. */
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: 'Chaman Kirana Stores', body: event.data ? event.data.text() : '' }; }
  const scope = self.registration.scope;
  const icon = new URL('icons/icon-192.png', scope).href;
  event.waitUntil((async () => {
    // Tell open screens to refresh now (this replaces live database updates).
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of open) c.postMessage({ type: 'ck-push', kind: d.kind || null, order_id: d.order_id || null });
    await self.registration.showNotification(d.title || 'Chaman Kirana Stores', {
      body: d.body || '', icon, badge: icon, tag: d.tag || undefined, renotify: !!d.tag,
      data: { url: d.url || scope }, lang: 'hi-IN',
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || self.registration.scope, self.location.origin).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of open) {
      if (c.url.startsWith(self.registration.scope) && 'focus' in c) {
        await c.focus();
        if ('navigate' in c) { try { await c.navigate(url); } catch (e) { /* not controlled yet */ } }
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
