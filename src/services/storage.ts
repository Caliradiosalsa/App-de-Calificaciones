/**
 * Abstraction layer for offline synchronization queue persistence.
 * Uses native IndexedDB in browser environments with strict transaction completion.
 * MemoryQueueStorage is available for non-durable test scenarios.
 */

export type SyncQueueItemStatus = 'pending' | 'sending' | 'confirmed' | 'failed_terminal';

export interface SyncQueueItemError {
  statusCode?: number;
  message: string;
  isTerminal: boolean;
  timestamp: string;
}

/**
 * Datos del rechazo por concurrencia (HTTP 409) que dejó un ítem en estado terminal.
 *
 * Se guardan en el ítem porque su efecto NO es el de un rechazo cualquiera: una
 * penalización inválida (422) o una falta de permisos (403) se resuelven con un
 * reintento del juez, pero un 409 significa que el servidor tiene OTRA versión vigente
 * de esa misma nota. Aplicar el payload local encima dejaría la nota rechazada por
 * encima de la corrección administrativa en cada ciclo de sondeo.
 */
export interface SyncQueueItemConflict {
  scope: 'score_revision' | 'score_missing';
  dancerId: string;
  judgeId: string;
  roundId?: string;
  expectedRevision: number;
  currentRevision: number;
  detectedAt: string;
}

export interface SyncQueueItem<TPayload = any> {
  idempotencyKey: string;
  type: 'submit_score' | 'mark_absent';
  payload: TPayload;
  createdAt: string;
  updatedAt: string;
  status: SyncQueueItemStatus;
  attempts: number;
  lastAttemptAt?: string;
  error?: SyncQueueItemError;
  serverResponse?: any;
  /** Presente solo si el rechazo terminal fue un 409 de concurrencia. */
  conflict?: SyncQueueItemConflict;
}

export interface SyncQueueStorage {
  getItem(idempotencyKey: string): Promise<SyncQueueItem | undefined>;
  setItem(item: SyncQueueItem): Promise<void>;
  removeItem(idempotencyKey: string): Promise<void>;
  getAllItems(): Promise<SyncQueueItem[]>;
  clear(): Promise<void>;
  isDurable(): boolean;
  getStorageType(): string;
}

export const INDEXED_DB_NAME = 'danza_juez_offline_v1';
export const INDEXED_DB_STORE_NAME = 'sync_queue';
export const INDEXED_DB_VERSION = 1;

/**
 * Native IndexedDB implementation for web browsers and compliant environments.
 * Strictly guarantees that writes/deletes resolve only on tx.oncomplete and handles aborted transactions.
 * If IndexedDB fails to open or write, errors are thrown to prevent reporting non-durable captures.
 */
export class IndexedDbQueueStorage implements SyncQueueStorage {
  private dbName: string;
  private storeName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = INDEXED_DB_NAME, storeName = INDEXED_DB_STORE_NAME) {
    this.dbName = dbName;
    this.storeName = storeName;
  }

  public isDurable(): boolean {
    return true;
  }

  public getStorageType(): string {
    return 'indexeddb';
  }

  public async close(): Promise<void> {
    if (this.dbPromise) {
      try {
        const db = await this.dbPromise;
        db.close();
      } catch {}
      this.dbPromise = null;
    }
  }

  private async getDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    if (typeof globalThis === 'undefined' || !('indexedDB' in globalThis) || !globalThis.indexedDB) {
      throw new Error('IndexedDB no está disponible en este entorno');
    }

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const request = globalThis.indexedDB.open(this.dbName, INDEXED_DB_VERSION);

        request.onupgradeneeded = (event: any) => {
          const db = event.target.result as IDBDatabase;
          if (!db.objectStoreNames.contains(this.storeName)) {
            const store = db.createObjectStore(this.storeName, { keyPath: 'idempotencyKey' });
            store.createIndex('status', 'status', { unique: false });
            store.createIndex('createdAt', 'createdAt', { unique: false });
          }
        };

        request.onsuccess = (event: any) => {
          const db = event.target.result as IDBDatabase;
          db.onclose = () => {
            this.dbPromise = null;
          };
          db.onversionchange = () => {
            db.close();
            this.dbPromise = null;
          };
          resolve(db);
        };

        request.onerror = (event: any) => {
          this.dbPromise = null;
          reject(new Error(`Fallo al abrir IndexedDB: ${event.target.error?.message || 'Error desconocido'}`));
        };
      } catch (err: any) {
        this.dbPromise = null;
        reject(err);
      }
    });

    return this.dbPromise;
  }

  async getItem(idempotencyKey: string): Promise<SyncQueueItem | undefined> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const req = store.get(idempotencyKey);
      let result: SyncQueueItem | undefined;

      req.onsuccess = () => {
        result = req.result ? JSON.parse(JSON.stringify(req.result)) : undefined;
      };
      req.onerror = () => reject(req.error || new Error('Error al obtener elemento de IndexedDB'));
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('Error en transacción de lectura'));
      tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
    });
  }

  async setItem(item: SyncQueueItem): Promise<void> {
    const db = await this.getDB();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const cloned = JSON.parse(JSON.stringify(item));
      const req = store.put(cloned);

      req.onerror = () => reject(req.error || new Error('Error al escribir en IndexedDB'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Error en transacción de escritura'));
      tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
    });
  }

  async removeItem(idempotencyKey: string): Promise<void> {
    const db = await this.getDB();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const req = store.delete(idempotencyKey);

      req.onerror = () => reject(req.error || new Error('Error al eliminar en IndexedDB'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Error en transacción de eliminación'));
      tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
    });
  }

  async getAllItems(): Promise<SyncQueueItem[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const req = store.getAll();
      let result: SyncQueueItem[] = [];

      req.onsuccess = () => {
        result = (req.result || []).map((i: any) => JSON.parse(JSON.stringify(i)));
      };
      req.onerror = () => reject(req.error || new Error('Error al listar elementos de IndexedDB'));
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('Error en transacción de lectura'));
      tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
    });
  }

  async clear(): Promise<void> {
    const db = await this.getDB();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const req = store.clear();

      req.onerror = () => reject(req.error || new Error('Error al vaciar almacén en IndexedDB'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Error en transacción al vaciar'));
      tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
    });
  }
}

/**
 * In-memory fallback and test store.
 */
export class MemoryQueueStorage implements SyncQueueStorage {
  private store = new Map<string, SyncQueueItem>();

  constructor(initialItems: SyncQueueItem[] = []) {
    for (const item of initialItems) {
      this.store.set(item.idempotencyKey, JSON.parse(JSON.stringify(item)));
    }
  }

  public isDurable(): boolean {
    return false;
  }

  public getStorageType(): string {
    return 'memory';
  }

  async getItem(idempotencyKey: string): Promise<SyncQueueItem | undefined> {
    const item = this.store.get(idempotencyKey);
    return item ? JSON.parse(JSON.stringify(item)) : undefined;
  }

  async setItem(item: SyncQueueItem): Promise<void> {
    this.store.set(item.idempotencyKey, JSON.parse(JSON.stringify(item)));
  }

  async removeItem(idempotencyKey: string): Promise<void> {
    this.store.delete(idempotencyKey);
  }

  async getAllItems(): Promise<SyncQueueItem[]> {
    return Array.from(this.store.values()).map((i) => JSON.parse(JSON.stringify(i)));
  }

  async clear(): Promise<void> {
    this.store.clear();
  }
}

/**
 * Creates default storage based on runtime capability.
 */
export function createDefaultQueueStorage(): SyncQueueStorage {
  if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
    return new IndexedDbQueueStorage();
  }
  return new MemoryQueueStorage();
}
