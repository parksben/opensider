const DATABASE = "opensider-ui";
const STORE = "state";
const META_KEY = "meta";
const LEGACY_KEY = "current";
const SESSION_PREFIX = "session:";
const CACHE_FORMAT = 2;

type CachedMeta = Record<string, unknown> & {
  cacheFormat?: number;
  sessionOrder?: string[];
};

function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("State cache upgrade blocked"));
  });
}

export async function readStateCache<T>(): Promise<T | undefined> {
  const db = await openCache();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readonly");
      const store = transaction.objectStore(STORE);
      let settled = false;
      const finish = (value: T | undefined) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
      transaction.oncomplete = () => {
        if (!settled) finish(undefined);
      };
      const metaRequest = store.get(META_KEY);
      metaRequest.onsuccess = () => {
        const meta = metaRequest.result as CachedMeta | undefined;
        if (!meta || meta.cacheFormat !== CACHE_FORMAT || !Array.isArray(meta.sessionOrder)) {
          const legacy = store.get(LEGACY_KEY);
          legacy.onsuccess = () => finish(legacy.result as T | undefined);
          legacy.onerror = () => finish(undefined);
          return;
        }
        const { cacheFormat: _format, sessionOrder, ...rest } = meta;
        const order = sessionOrder.filter((id): id is string => typeof id === "string" && id.length > 0);
        if (order.length === 0) {
          finish({ ...rest, sessions: [] } as T);
          return;
        }
        const sessions: unknown[] = new Array(order.length);
        let remaining = order.length;
        const settleOne = () => {
          remaining -= 1;
          if (remaining > 0) return;
          const present = sessions.filter((session) => session !== undefined);
          finish({ ...rest, sessions: present } as T);
        };
        order.forEach((id, index) => {
          const row = store.get(SESSION_PREFIX + id);
          row.onsuccess = () => {
            sessions[index] = row.result;
            settleOne();
          };
          row.onerror = () => settleOne();
        });
      };
      metaRequest.onerror = () => {
        const legacy = store.get(LEGACY_KEY);
        legacy.onsuccess = () => finish(legacy.result as T | undefined);
        legacy.onerror = () => finish(undefined);
      };
    });
  } finally {
    db.close();
  }
}

/**
 * Persist the small profile meta and only the sessions that changed since the last write.
 * Storing each transcript under its own key keeps a 50MB pinned session from being
 * structured-cloned every time a running conversation checkpoints.
 */
export async function writeStateCachePatch(
  meta: Record<string, unknown>,
  sessions: Array<{ id: string }>,
  sessionOrder: string[],
): Promise<void> {
  const db = await openCache();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readwrite");
      const store = transaction.objectStore(STORE);
      const { sessions: _sessions, ...rest } = meta;
      store.put({ ...rest, cacheFormat: CACHE_FORMAT, sessionOrder }, META_KEY);
      store.delete(LEGACY_KEY);
      for (const session of sessions) {
        if (session && typeof session.id === "string" && session.id) {
          store.put(session, SESSION_PREFIX + session.id);
        }
      }
      const keep = new Set(sessionOrder);
      const cursorRequest = store.openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        const key = cursor.key;
        if (typeof key === "string" && key.startsWith(SESSION_PREFIX)) {
          const id = key.slice(SESSION_PREFIX.length);
          if (!keep.has(id)) cursor.delete();
        }
        cursor.continue();
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function writeStateCache(value: unknown): Promise<void> {
  const state = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const rawSessions = Array.isArray(state.sessions) ? state.sessions : [];
  const sessions = rawSessions.filter(
    (session): session is { id: string } =>
      Boolean(session) && typeof session === "object" && typeof (session as { id?: unknown }).id === "string",
  );
  const order = sessions.map((session) => session.id);
  await writeStateCachePatch(state, sessions, order);
}
