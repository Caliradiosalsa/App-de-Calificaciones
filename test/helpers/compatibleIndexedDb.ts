/**
 * High-fidelity in-memory IndexedDB implementation for automated test environments.
 * Strictly adheres to transaction lifecycle contracts:
 * - req.onsuccess fires when request completes
 * - tx.oncomplete fires only after all staged writes are committed
 * - tx.abort() cancels staged writes and fires tx.onabort without firing tx.oncomplete
 * - Databases and object stores persist across connections to simulate page reloads
 */

interface StoreMeta {
  keyPath?: string;
  data: Map<any, any>;
  indices: Map<string, { keyPath: string; unique?: boolean }>;
}

interface PersistentDB {
  name: string;
  version: number;
  stores: Map<string, StoreMeta>;
}

export class CompatibleIndexedDBRegistry {
  private dbs = new Map<string, PersistentDB>();

  public getOrCreateDB(name: string): PersistentDB {
    let db = this.dbs.get(name);
    if (!db) {
      db = {
        name,
        version: 0,
        stores: new Map(),
      };
      this.dbs.set(name, db);
    }
    return db;
  }

  public deleteDB(name: string): void {
    this.dbs.delete(name);
  }

  public clearAll(): void {
    this.dbs.clear();
  }
}

export function createCompatibleIndexedDB(registry = new CompatibleIndexedDBRegistry()): any {
  return {
    open(name: string, version = 1): any {
      const openReq: any = {
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };

      queueMicrotask(() => {
        try {
          const dbState = registry.getOrCreateDB(name);
          const isUpgrade = version > dbState.version;
          const oldVersion = dbState.version;

          const dbInstance = createIDBDatabaseInstance(name, version, dbState, registry);
          openReq.result = dbInstance;

          if (isUpgrade) {
            dbState.version = version;
            if (openReq.onupgradeneeded) {
              const upgradeEvent = {
                type: 'upgradeneeded',
                oldVersion,
                newVersion: version,
                target: { result: dbInstance },
              };
              openReq.onupgradeneeded(upgradeEvent);
            }
          }

          if (openReq.onsuccess) {
            const successEvent = {
              type: 'success',
              target: { result: dbInstance },
            };
            openReq.onsuccess(successEvent);
          }
        } catch (err) {
          openReq.error = err;
          if (openReq.onerror) {
            openReq.onerror({ target: { error: err } });
          }
        }
      });

      return openReq;
    },

    deleteDatabase(name: string): any {
      const delReq: any = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        registry.deleteDB(name);
        if (delReq.onsuccess) {
          delReq.onsuccess({ type: 'success' });
        }
      });
      return delReq;
    },
  };
}

function createIDBDatabaseInstance(
  dbName: string,
  dbVersion: number,
  dbState: PersistentDB,
  registry: CompatibleIndexedDBRegistry
): any {
  let isClosed = false;

  const db: any = {
    name: dbName,
    version: dbVersion,
    onclose: null,
    onversionchange: null,

    get objectStoreNames(): any {
      const names = Array.from(dbState.stores.keys());
      return {
        contains: (storeName: string) => names.includes(storeName),
        item: (index: number) => names[index] || null,
        length: names.length,
        [Symbol.iterator]: function* () {
          yield* names;
        },
      };
    },

    createObjectStore(storeName: string, options: { keyPath?: string } = {}): any {
      if (isClosed) throw new Error('Database is closed');
      if (dbState.stores.has(storeName)) {
        throw new Error(`ObjectStore '${storeName}' already exists`);
      }
      const storeMeta: StoreMeta = {
        keyPath: options.keyPath,
        data: new Map(),
        indices: new Map(),
      };
      dbState.stores.set(storeName, storeMeta);
      return createIDBObjectStoreInstance(storeName, storeMeta, null);
    },

    transaction(storeNames: string | string[], mode: 'readonly' | 'readwrite' = 'readonly'): any {
      if (isClosed) throw new Error('Database is closed');
      const stores = Array.isArray(storeNames) ? storeNames : [storeNames];
      for (const s of stores) {
        if (!dbState.stores.has(s)) {
          throw new Error(`NotFoundError: ObjectStore '${s}' does not exist`);
        }
      }

      return createIDBTransactionInstance(db, dbState, stores, mode);
    },

    close(): void {
      if (!isClosed) {
        isClosed = true;
        if (db.onclose) {
          db.onclose({ type: 'close' });
        }
      }
    },
  };

  return db;
}

function createIDBTransactionInstance(
  dbInstance: any,
  dbState: PersistentDB,
  storeNames: string[],
  mode: 'readonly' | 'readwrite'
): any {
  let isAborted = false;
  let isDone = false;
  let activeOps = 0;
  const stagedActions: Array<() => void> = [];

  const tx: any = {
    db: dbInstance,
    mode,
    error: null,
    oncomplete: null,
    onerror: null,
    onabort: null,

    abort(): void {
      if (isDone || isAborted) return;
      isAborted = true;
      stagedActions.length = 0;
      tx.error = new Error('Transacción abortada');
      queueMicrotask(() => {
        if (tx.onabort) {
          tx.onabort({ type: 'abort', target: tx });
        }
      });
    },

    objectStore(storeName: string): any {
      if (!storeNames.includes(storeName)) {
        throw new Error(`NotFoundError: Transaction not open for store '${storeName}'`);
      }
      const storeMeta = dbState.stores.get(storeName)!;
      return createIDBObjectStoreInstance(storeName, storeMeta, tx, {
        recordStagedAction(action: () => void) {
          stagedActions.push(action);
        },
        incrementOps() {
          activeOps++;
        },
        decrementOps() {
          activeOps--;
          if (activeOps === 0) {
            queueMicrotask(() => {
              if (activeOps === 0 && !isDone && !isAborted) {
                // Commit staged operations to persistent store
                for (const act of stagedActions) {
                  act();
                }
                isDone = true;
                if (tx.oncomplete) {
                  tx.oncomplete({ type: 'complete', target: tx });
                }
              }
            });
          }
        },
        isAborted: () => isAborted,
      });
    },
  };

  return tx;
}

function createIDBObjectStoreInstance(
  storeName: string,
  storeMeta: StoreMeta,
  tx: any | null,
  txHooks?: {
    recordStagedAction: (act: () => void) => void;
    incrementOps: () => void;
    decrementOps: () => void;
    isAborted: () => boolean;
  }
): any {
  const store: any = {
    name: storeName,
    keyPath: storeMeta.keyPath,

    createIndex(indexName: string, keyPath: string, options: any = {}): void {
      storeMeta.indices.set(indexName, { keyPath, unique: options.unique });
    },

    get(key: any): any {
      const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
      if (txHooks) txHooks.incrementOps();

      queueMicrotask(() => {
        if (txHooks?.isAborted()) return;
        const raw = storeMeta.data.get(key);
        req.result = raw ? JSON.parse(JSON.stringify(raw)) : undefined;
        if (req.onsuccess) req.onsuccess({ type: 'success', target: req });
        if (txHooks) txHooks.decrementOps();
      });

      return req;
    },

    getAll(): any {
      const req: any = { result: [], error: null, onsuccess: null, onerror: null };
      if (txHooks) txHooks.incrementOps();

      queueMicrotask(() => {
        if (txHooks?.isAborted()) return;
        const all = Array.from(storeMeta.data.values()).map((v) => JSON.parse(JSON.stringify(v)));
        req.result = all;
        if (req.onsuccess) req.onsuccess({ type: 'success', target: req });
        if (txHooks) txHooks.decrementOps();
      });

      return req;
    },

    put(value: any): any {
      if (tx && tx.mode === 'readonly') {
        throw new Error('ReadOnlyError: Transaction is readonly');
      }
      const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
      const key = storeMeta.keyPath ? value[storeMeta.keyPath] : undefined;
      if (!key) {
        throw new Error(`DataError: Missing keyPath '${storeMeta.keyPath}'`);
      }

      const cloned = JSON.parse(JSON.stringify(value));
      if (txHooks) {
        txHooks.incrementOps();
        // Stage the write to be committed on tx.oncomplete
        txHooks.recordStagedAction(() => {
          storeMeta.data.set(key, cloned);
        });
      } else {
        // Direct write in versionchange
        storeMeta.data.set(key, cloned);
      }

      queueMicrotask(() => {
        if (txHooks?.isAborted()) return;
        req.result = key;
        if (req.onsuccess) req.onsuccess({ type: 'success', target: req });
        if (txHooks) txHooks.decrementOps();
      });

      return req;
    },

    delete(key: any): any {
      if (tx && tx.mode === 'readonly') {
        throw new Error('ReadOnlyError: Transaction is readonly');
      }
      const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
      if (txHooks) {
        txHooks.incrementOps();
        txHooks.recordStagedAction(() => {
          storeMeta.data.delete(key);
        });
      } else {
        storeMeta.data.delete(key);
      }

      queueMicrotask(() => {
        if (txHooks?.isAborted()) return;
        if (req.onsuccess) req.onsuccess({ type: 'success', target: req });
        if (txHooks) txHooks.decrementOps();
      });

      return req;
    },

    clear(): any {
      if (tx && tx.mode === 'readonly') {
        throw new Error('ReadOnlyError: Transaction is readonly');
      }
      const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
      if (txHooks) {
        txHooks.incrementOps();
        txHooks.recordStagedAction(() => {
          storeMeta.data.clear();
        });
      } else {
        storeMeta.data.clear();
      }

      queueMicrotask(() => {
        if (txHooks?.isAborted()) return;
        if (req.onsuccess) req.onsuccess({ type: 'success', target: req });
        if (txHooks) txHooks.decrementOps();
      });

      return req;
    },
  };

  return store;
}
