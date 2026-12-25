// Everything the map keeps on the device lives in one IndexedDB database.
const STORES = ['tiles', 'areas', 'names', 'places', 'meta'];
let opening;

function open() {
  opening ||= new Promise((ok, fail) => {
    const req = indexedDB.open('offline-map', 1);
    req.onupgradeneeded = () => { for (const s of STORES) req.result.createObjectStore(s); };
    req.onsuccess = () => {
      const db = req.result;
      // iOS can close the database while the page sleeps, so open it again next time.
      db.onclose = () => { opening = null; };
      db.onversionchange = () => { db.close(); opening = null; };
      ok(db);
    };
    req.onerror = () => { opening = null; fail(req.error); };
  });
  return opening;
}

async function run(store, mode, work, again = true) {
  const db = await open();
  let tx;
  try {
    tx = db.transaction(store, mode);
  } catch (e) {
    if (!again) throw e;
    opening = null;
    return run(store, mode, work, false);
  }
  return new Promise((ok, fail) => {
    const req = work(tx.objectStore(store));
    tx.oncomplete = () => ok(req?.result);
    tx.onabort = tx.onerror = () => fail(tx.error || req?.error || new Error('Storage failed'));
  });
}

export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const all = (store) => run(store, 'readonly', (s) => s.getAll());
export const keys = (store) => run(store, 'readonly', (s) => s.getAllKeys());
export const put = (store, key, value) => run(store, 'readwrite', (s) => s.put(value, key));
export const remove = (store, key) => run(store, 'readwrite', (s) => s.delete(key));
export const removeMany = (store, list) => run(store, 'readwrite', (s) => { for (const k of list) s.delete(k); });

const canZip = typeof CompressionStream === 'function';
const pipe = (data, through) => new Response(new Blob([data]).stream().pipeThrough(through)).arrayBuffer();

export async function putTile(key, version, data) {
  const zip = canZip && data.byteLength > 0;
  const body = zip ? await pipe(data, new CompressionStream('gzip')) : data;
  await put('tiles', key, { v: version, zip, body });
  return body.byteLength;
}

export async function getTile(key) {
  const t = await get('tiles', key);
  if (!t) return null;
  return t.zip ? pipe(t.body, new DecompressionStream('gzip')) : t.body;
}
