// ============================================================================
// ANIME UNIVERSE — E2EE Secure Device Key Store (IndexedDB)
// Strictly NO private keys or decrypted DM messages in localStorage/sessionStorage.
// Note: Browser IndexedDB protects against server/network compromise; it does NOT
// claim immunity against XSS or a compromised operating system/device.
// ============================================================================

const DB_NAME = 'au_dm_e2ee_v1';
const DB_VERSION = 1;

const STORES = {
  DEVICE: 'device_identity',
  SESSIONS: 'sessions',
  TRUST: 'peer_trust',
  CACHE: 'decrypted_cache'
};

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.DEVICE)) {
        db.createObjectStore(STORES.DEVICE, { keyPath: 'userId' });
      }
      if (!db.objectStoreNames.contains(STORES.SESSIONS)) {
        const s = db.createObjectStore(STORES.SESSIONS, { keyPath: 'key' });
        s.createIndex('by_user_peer_dev', ['userId', 'peerDeviceRowId'], { unique: false });
        s.createIndex('by_user', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.TRUST)) {
        db.createObjectStore(STORES.TRUST, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORES.CACHE)) {
        const c = db.createObjectStore(STORES.CACHE, { keyPath: 'key' });
        c.createIndex('by_user_conv', ['userId', 'conversationId'], { unique: false });
        c.createIndex('by_user', 'userId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open E2EE IndexedDB.'));
  });
}

function idbTx(dbPromise, storeName, mode, fn) {
  return dbPromise.then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let req;
        try {
          req = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
      })
  );
}

function deleteByUserIndex(dbPromise, storeName, userId) {
  return dbPromise.then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const idx = store.index('by_user');
        const req = idx.openKeyCursor(IDBKeyRange.only(userId));
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            store.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Failed to clear E2EE store.'));
      })
  );
}

export function createIndexedDbE2eeStore() {
  const dbPromise = openDb();

  return {
    getDevice: (userId) => idbTx(dbPromise, STORES.DEVICE, 'readonly', (s) => s.get(userId)),
    putDevice: (rec) => idbTx(dbPromise, STORES.DEVICE, 'readwrite', (s) => s.put(rec)),
    deleteDevice: (userId) => idbTx(dbPromise, STORES.DEVICE, 'readwrite', (s) => s.delete(userId)),

    getSession: (userId, peerDeviceRowId) =>
      idbTx(dbPromise, STORES.SESSIONS, 'readonly', (s) => s.get(`${userId}:${peerDeviceRowId}`)),
    putSession: (rec) =>
      idbTx(dbPromise, STORES.SESSIONS, 'readwrite', (s) =>
        s.put({ ...rec, key: `${rec.userId}:${rec.peerDeviceRowId}` })
      ),
    deleteSession: (userId, peerDeviceRowId) =>
      idbTx(dbPromise, STORES.SESSIONS, 'readwrite', (s) => s.delete(`${userId}:${peerDeviceRowId}`)),
    async getAllSessions(userId) {
      const db = await dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.SESSIONS, 'readonly');
        const idx = tx.objectStore(STORES.SESSIONS).index('by_user');
        const req = idx.getAll(IDBKeyRange.only(userId));
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error || new Error('Failed to list E2EE sessions.'));
      });
    },

    getPeerTrust: (userId, peerUserId) =>
      idbTx(dbPromise, STORES.TRUST, 'readonly', (s) => s.get(`${userId}:${peerUserId}`)),
    putPeerTrust: (rec) =>
      idbTx(dbPromise, STORES.TRUST, 'readwrite', (s) =>
        s.put({ ...rec, key: `${rec.userId}:${rec.peerUserId}` })
      ),
    async getAllPeerTrust(userId) {
      const db = await dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.TRUST, 'readonly');
        const req = tx.objectStore(STORES.TRUST).getAll();
        req.onsuccess = () => {
          const all = Array.isArray(req.result) ? req.result : [];
          resolve(all.filter((r) => r.userId === userId));
        };
        req.onerror = () => reject(req.error || new Error('Failed to read peer trust.'));
      });
    },

    getCachedMessage: (userId, messageId) =>
      idbTx(dbPromise, STORES.CACHE, 'readonly', (s) => s.get(`${userId}:${messageId}`)),
    putCachedMessage: (rec) =>
      idbTx(dbPromise, STORES.CACHE, 'readwrite', (s) =>
        s.put({ ...rec, key: `${rec.userId}:${rec.messageId}` })
      ),
    deleteCachedMessage: (userId, messageId) =>
      idbTx(dbPromise, STORES.CACHE, 'readwrite', (s) => s.delete(`${userId}:${messageId}`)),
    async getCachedMessagesForConversation(userId, conversationId) {
      const db = await dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.CACHE, 'readonly');
        const idx = tx.objectStore(STORES.CACHE).index('by_user_conv');
        const req = idx.getAll(IDBKeyRange.only([userId, conversationId]));
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error || new Error('Failed to read cached messages.'));
      });
    },
    async getAllCachedMessages(userId) {
      const db = await dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.CACHE, 'readonly');
        const idx = tx.objectStore(STORES.CACHE).index('by_user');
        const req = idx.getAll(IDBKeyRange.only(userId));
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error || new Error('Failed to list cached messages.'));
      });
    },

    async clearAllForUser(userId) {
      await idbTx(dbPromise, STORES.DEVICE, 'readwrite', (s) => s.delete(userId));
      await deleteByUserIndex(dbPromise, STORES.SESSIONS, userId);
      await deleteByUserIndex(dbPromise, STORES.CACHE, userId);
      const trustRows = await this.getAllPeerTrust(userId);
      for (const r of trustRows) {
        await idbTx(dbPromise, STORES.TRUST, 'readwrite', (s) => s.delete(r.key));
      }
    }
  };
}

// Pure in-memory adapter used strictly by automated tests (Node.js)
export function createMemoryE2eeStore() {
  const devices = new Map();
  const sessions = new Map();
  const trust = new Map();
  const cache = new Map();

  return {
    async getDevice(userId) { return devices.get(userId) || undefined; },
    async putDevice(rec) { devices.set(rec.userId, structuredClone(rec)); },
    async deleteDevice(userId) { devices.delete(userId); },

    async getSession(userId, peerDeviceRowId) { return sessions.get(`${userId}:${peerDeviceRowId}`) || undefined; },
    async putSession(rec) {
      const key = `${rec.userId}:${rec.peerDeviceRowId}`;
      sessions.set(key, structuredClone({ ...rec, key }));
    },
    async deleteSession(userId, peerDeviceRowId) { sessions.delete(`${userId}:${peerDeviceRowId}`); },
    async getAllSessions(userId) {
      return [...sessions.values()].filter((r) => r.userId === userId).map((r) => structuredClone(r));
    },

    async getPeerTrust(userId, peerUserId) { return trust.get(`${userId}:${peerUserId}`) || undefined; },
    async putPeerTrust(rec) {
      const key = `${rec.userId}:${rec.peerUserId}`;
      trust.set(key, structuredClone({ ...rec, key }));
    },
    async getAllPeerTrust(userId) {
      return [...trust.values()].filter((r) => r.userId === userId).map((r) => structuredClone(r));
    },

    async getCachedMessage(userId, messageId) { return cache.get(`${userId}:${messageId}`) || undefined; },
    async putCachedMessage(rec) {
      const key = `${rec.userId}:${rec.messageId}`;
      cache.set(key, structuredClone({ ...rec, key }));
    },
    async deleteCachedMessage(userId, messageId) { cache.delete(`${userId}:${messageId}`); },
    async getCachedMessagesForConversation(userId, conversationId) {
      return [...cache.values()]
        .filter((r) => r.userId === userId && r.conversationId === conversationId)
        .map((r) => structuredClone(r));
    },
    async getAllCachedMessages(userId) {
      return [...cache.values()]
        .filter((r) => r.userId === userId)
        .map((r) => structuredClone(r));
    },

    async clearAllForUser(userId) {
      devices.delete(userId);
      for (const [k, v] of sessions) if (v.userId === userId) sessions.delete(k);
      for (const [k, v] of trust) if (v.userId === userId) trust.delete(k);
      for (const [k, v] of cache) if (v.userId === userId) cache.delete(k);
    }
  };
}
