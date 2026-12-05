import type { Cache } from "./index.js";

/** Minimal IndexedDB surface we use; the browser's (or fake-indexeddb's) factory satisfies it. */
export type IDBFactoryLike = Pick<IDBFactory, "open">;

const STORE = "results";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
  });
}

/** Browser cache of compile results (06): keyed rows with an expiry time. */
export function indexedDbCache(
  factory: IDBFactoryLike,
  opts: { dbName?: string; now?: () => number } = {},
): Cache {
  const now = opts.now ?? Date.now;
  let dbp: Promise<IDBDatabase> | undefined;
  const db = () => {
    dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
      const open = factory.open(opts.dbName ?? "rf-ai-cache", 1);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE);
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error ?? new Error("IndexedDB open failed"));
    });
    return dbp;
  };
  return {
    async get(key) {
      const d = await db();
      const row = (await req(d.transaction(STORE, "readonly").objectStore(STORE).get(key))) as
        { value: string; expires: number } | undefined;
      if (!row) return undefined;
      if (row.expires <= now()) {
        await req(d.transaction(STORE, "readwrite").objectStore(STORE).delete(key));
        return undefined;
      }
      return JSON.parse(row.value) as unknown;
    },
    async set(key, value, ttlMs) {
      const d = await db();
      await req(
        d
          .transaction(STORE, "readwrite")
          .objectStore(STORE)
          .put({ value: JSON.stringify(value), expires: now() + ttlMs }, key),
      );
    },
  };
}
