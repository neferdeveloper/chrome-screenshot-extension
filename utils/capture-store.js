'use strict';

// Yakalanan görüntüyü service worker'dan düzenleyiciye taşıyan yerel depo.
// Görüntüler yalnızca bu cihazda, uzantının IndexedDB alanında tutulur ve 24 saat sonra silinir.
const captureStore = (() => {
  const DATABASE = 'nfr-captures';
  const STORE = 'images';
  const MAX_AGE = 24 * 60 * 60 * 1000;
  const MAX_RECORDS = 24;
  const MAX_BYTES = 128 * 1024 * 1024;
  const MAX_IMAGE_BYTES = 96 * 1024 * 1024;
  const isId = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
  const isName = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,140}$/.test(value) &&
    !value.startsWith('.') && !value.includes('..');
  function validRecord(record, now = Date.now()) {
    return record && isId(record.id) && isName(record.name) &&
      record.blob instanceof Blob && record.blob.type === 'image/png' &&
      record.blob.size > 0 && record.blob.size <= MAX_IMAGE_BYTES &&
      Number.isFinite(record.createdAt) && record.createdAt <= now && now - record.createdAt < MAX_AGE;
  }
  function evictions(records, incomingBytes = 0, now = Date.now()) {
    const sorted = records.slice().sort((a, b) => b.createdAt - a.createdAt);
    let count = incomingBytes ? 1 : 0;
    let bytes = incomingBytes;
    return sorted.filter(record => {
      if (!validRecord(record, now) || count >= MAX_RECORDS || bytes + record.blob.size > MAX_BYTES) return true;
      count++;
      bytes += record.blob.size;
      return false;
    }).map(record => record.id);
  }


  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function run(mode, operation) {
    const database = await open();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, mode);
        const request = operation(transaction.objectStore(STORE));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error('Görüntü saklanamadı'));
      });
    } finally {
      database.close();
    }
  }

  function scanStore(store, incoming) {
    const records = [];
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor) {
        records.push(cursor.value);
        cursor.continue();
        return;
      }
      for (const id of evictions(records, incoming?.blob.size || 0)) store.delete(id);
      if (incoming) store.put(incoming);
    };
    return request;
  }
  async function put({ blob, name }) {
    const id = crypto.randomUUID();
    const record = { id, blob, name, createdAt: Date.now() };
    if (!validRecord(record)) throw new Error('Goruntu saklama siniri asildi');
    await run('readwrite', store => scanStore(store, record));
    return id;
  }

  async function get(id) {
    if (!isId(id)) return null;
    const record = await run('readonly', store => store.get(id));
    if (!record) return null;
    if (validRecord(record)) return record;
    await run('readwrite', store => store.delete(id));
    return null;
  }

  function purge() {
    return run('readwrite', store => scanStore(store));
  }

  return { put, get, purge, validRecord, evictions };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = captureStore;
