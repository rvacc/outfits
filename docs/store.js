// Everything is kept on this device, in the browser's own database.
let dbp;
const db = () => dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('outfits', 1);
  r.onupgradeneeded = () => ['items', 'looks', 'kv'].forEach((s) => r.result.createObjectStore(s));
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function run(store, mode, fn) {
  const tx = (await db()).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((ok, no) => {
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}
export const get = (s, k) => run(s, 'readonly', (o) => o.get(k));
export const all = (s) => run(s, 'readonly', (o) => o.getAll());
export const put = (s, k, v) => run(s, 'readwrite', (o) => o.put(v, k));
export const del = (s, k) => run(s, 'readwrite', (o) => o.delete(k));
