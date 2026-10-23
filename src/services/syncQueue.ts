import {
  SyncQueueItem,
  SyncQueueItemConflict,
  SyncQueueStorage,
  createDefaultQueueStorage,
} from './storage';

export type QueueOperationType = 'submit_score' | 'mark_absent';

/**
 * Identifica la calificación (participante + juez) a la que apunta un ítem de la cola.
 * Ambos tipos de operación llevan esos datos en distinto lugar del payload.
 */
function getItemTarget(item: SyncQueueItem): {
  dancerId?: string;
  judgeId?: string;
  roundId?: string;
} {
  return {
    dancerId: item.payload?.submission?.dancerId || item.payload?.dancerId,
    judgeId: item.payload?.submission?.judgeId || item.payload?.judgeId,
    roundId: item.payload?.submission?.roundId || item.payload?.roundId,
  };
}

/**
 * Un ítem rechazado por concurrencia NO es una captura pendiente: el servidor tiene otra
 * versión vigente de esa misma nota. Por eso sus valores locales no deben volver a
 * aplicarse encima del estado del servidor, ni al arrancar ni en cada sondeo.
 */
export function isRejectedByConcurrency(item: SyncQueueItem): boolean {
  return item.status === 'failed_terminal' && !!item.conflict;
}

export class SyncQueue {
  private storage: SyncQueueStorage;
  private allowNonDurableForTesting = false;

  constructor(storage?: SyncQueueStorage) {
    this.storage = storage || createDefaultQueueStorage();
  }

  public getStorage(): SyncQueueStorage {
    return this.storage;
  }

  public setStorage(storage: SyncQueueStorage): void {
    this.storage = storage;
  }

  public isDurable(): boolean {
    return typeof (this.storage as any).isDurable === 'function'
      ? (this.storage as any).isDurable()
      : false;
  }

  public getStorageType(): string {
    return typeof (this.storage as any).getStorageType === 'function'
      ? (this.storage as any).getStorageType()
      : (this.isDurable() ? 'indexeddb' : 'memory');
  }

  public setAllowNonDurable(allow: boolean): void {
    this.allowNonDurableForTesting = allow;
  }

  public allowsNonDurable(): boolean {
    return this.allowNonDurableForTesting;
  }

  /**
   * Recovers operations stuck in 'sending' state (due to abrupt page close / crash),
   * reverting them to 'pending' so they can be safely retried with their existing idempotencyKey.
   * Operations in 'failed_terminal' or 'confirmed' are strictly untouched.
   */
  public async recoverStaleSendingOperations(): Promise<number> {
    const all = await this.storage.getAllItems();
    let recoveredCount = 0;
    for (const item of all) {
      if (item.status === 'sending') {
        item.status = 'pending';
        item.updatedAt = new Date().toISOString();
        await this.storage.setItem(item);
        recoveredCount++;
      }
    }
    return recoveredCount;
  }

  /**
   * Generates a collision-resistant unique idempotency key with UUIDv4 or high-entropy fallback.
   */
  public generateIdempotencyKey(prefix = 'op'): string {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return `${prefix}_${globalThis.crypto.randomUUID()}`;
    }
    const timestamp = Date.now();
    const randomHex = Math.random().toString(36).substring(2, 10);
    const counter = Math.floor(Math.random() * 1000000);
    return `${prefix}_${timestamp}_${randomHex}_${counter}`;
  }

  /**
   * Enqueues an operation into persistent storage.
   * If an older unconfirmed operation exists for the same dancer and judge (pending, sending, failed_terminal),
   * it removes or supersedes the stale unconfirmed item to avoid syncing outdated intermediate scores.
   */
  public async enqueue(
    type: QueueOperationType,
    payload: any,
    customKey?: string
  ): Promise<SyncQueueItem> {
    const idempotencyKey =
      customKey || this.generateIdempotencyKey(type === 'submit_score' ? 'score' : 'absent');
    const now = new Date().toISOString();

    const targetDancerId = payload?.submission?.dancerId || payload?.dancerId;
    const targetJudgeId = payload?.submission?.judgeId || payload?.judgeId;

    if (targetDancerId && targetJudgeId) {
      const allItems = await this.storage.getAllItems();
      const existingUnconfirmed = allItems.filter((item) => {
        const target = getItemTarget(item);
        return (
          item.status !== 'confirmed' &&
          target.dancerId === targetDancerId &&
          target.judgeId === targetJudgeId &&
          target.roundId === (payload?.submission?.roundId || payload?.roundId)
        );
      });
      for (const stale of existingUnconfirmed) {
        await this.storage.removeItem(stale.idempotencyKey);
      }
    }

    const item: SyncQueueItem = {
      idempotencyKey,
      type,
      payload,
      createdAt: now,
      updatedAt: now,
      status: 'pending',
      attempts: 0,
    };

    await this.storage.setItem(item);
    return item;
  }

  public async getAll(): Promise<SyncQueueItem[]> {
    return this.storage.getAllItems();
  }

  public async getPendingItems(): Promise<SyncQueueItem[]> {
    const all = await this.storage.getAllItems();
    return all.filter((item) => item.status === 'pending');
  }

  public async getItem(idempotencyKey: string): Promise<SyncQueueItem | undefined> {
    return this.storage.getItem(idempotencyKey);
  }

  public async markSending(idempotencyKey: string): Promise<void> {
    const item = await this.storage.getItem(idempotencyKey);
    if (!item) return;
    item.status = 'sending';
    item.updatedAt = new Date().toISOString();
    item.lastAttemptAt = item.updatedAt;
    item.attempts += 1;
    await this.storage.setItem(item);
  }

  public async markConfirmed(idempotencyKey: string, serverResponse?: any): Promise<void> {
    const item = await this.storage.getItem(idempotencyKey);
    if (!item) return;
    item.status = 'confirmed';
    item.updatedAt = new Date().toISOString();
    item.serverResponse = serverResponse;
    item.error = undefined;
    await this.storage.setItem(item);
  }

  public async markAttemptFailed(
    idempotencyKey: string,
    error: { statusCode?: number; message: string }
  ): Promise<void> {
    const item = await this.storage.getItem(idempotencyKey);
    if (!item) return;
    // Transient failure (network/timeout): stays pending to retry upon reconnect
    item.status = 'pending';
    item.updatedAt = new Date().toISOString();
    item.lastAttemptAt = item.updatedAt;
    item.error = {
      statusCode: error.statusCode,
      message: error.message,
      isTerminal: false,
      timestamp: item.updatedAt,
    };
    await this.storage.setItem(item);
  }

  public async markFailedTerminal(
    idempotencyKey: string,
    error: { statusCode?: number; message: string }
  ): Promise<void> {
    const item = await this.storage.getItem(idempotencyKey);
    if (!item) return;
    // Definitive server rejection (400, 401, 403, 422): stops auto-retry until user corrects
    item.status = 'failed_terminal';
    item.updatedAt = new Date().toISOString();
    item.lastAttemptAt = item.updatedAt;
    item.error = {
      statusCode: error.statusCode,
      message: error.message,
      isTerminal: true,
      timestamp: item.updatedAt,
    };
    await this.storage.setItem(item);
  }

  /**
   * Deja constancia de que el rechazo terminal de este ítem fue un 409 de concurrencia.
   *
   * Sin esta marca el cliente no distingue "el servidor rechazó mi nota porque otra
   * versión está vigente" de "el servidor rechazó mi nota porque el dato era inválido",
   * y trataría ambas igual al fusionar la cola con el estado remoto.
   */
  public async markConflict(idempotencyKey: string, conflict: SyncQueueItemConflict): Promise<void> {
    const item = await this.storage.getItem(idempotencyKey);
    if (!item) return;
    item.conflict = conflict;
    item.updatedAt = new Date().toISOString();
    await this.storage.setItem(item);
  }

  /**
   * Retira los ítems ya rechazados de forma terminal de una calificación concreta.
   *
   * Es la operación que ejecuta el juez cuando decide no defender su nota en el diálogo
   * de conflicto. Nada se pierde sin rastro: el servidor registró el intento rechazado en
   * su bitácora de auditoría, y el ítem ya no se reenvía (la cola solo reintenta los
   * 'pending'). Lo que sí se evita es que siga presente en la cola local.
   */
  public async removeRejectedItems(
    dancerId: string,
    judgeId: string,
    roundId?: string
  ): Promise<string[]> {
    if (!dancerId || !judgeId) return [];
    const allItems = await this.storage.getAllItems();
    const rejected = allItems.filter((item) => {
      if (item.status !== 'failed_terminal') return false;
      const target = getItemTarget(item);
      return (
        target.dancerId === dancerId &&
        target.judgeId === judgeId &&
        (roundId ? target.roundId === roundId : !target.roundId)
      );
    });
    for (const item of rejected) {
      await this.storage.removeItem(item.idempotencyKey);
    }
    return rejected.map((item) => item.idempotencyKey);
  }

  public async remove(idempotencyKey: string): Promise<void> {
    await this.storage.removeItem(idempotencyKey);
  }

  public async clear(): Promise<void> {
    await this.storage.clear();
  }
}
