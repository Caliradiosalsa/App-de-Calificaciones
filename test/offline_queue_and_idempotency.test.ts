import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';
import { ApiService } from '../src/services/api.ts';
import { SyncQueue } from '../src/services/syncQueue.ts';
import { MemoryQueueStorage, IndexedDbQueueStorage } from '../src/services/storage.ts';
import {
  CompatibleIndexedDBRegistry,
  createCompatibleIndexedDB,
} from './helpers/compatibleIndexedDb.ts';

/**
 * P0-3: el servidor exige el conjunto EXACTO de criterios activos de la rúbrica.
 * Estas pruebas fijan notas y promedios, no la forma de la rúbrica: se completan los
 * criterios que falten con la media de los enviados para no alterar el promedio.
 */
const withFullRubric = (partial: Record<string, number>): Record<string, number> => {
  const values = Object.values(partial);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const fill = Math.round(mean * 100) / 100;
  const result: Record<string, number> = {};
  for (const criterion of INITIAL_CRITERIA) {
    const alias = criterion.id.replace(/^crit-(\d+)$/, 'crit$1');
    result[criterion.id] = partial[criterion.id] ?? partial[alias] ?? fill;
  }
  return result;
};


function computeFileHash(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('Fase 4: Cola Durable e Idempotente para Calificaciones y Ausencias Offline', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;

  async function loginJudge(username: string, password = username): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie, `Debe recibir cookie al autenticar a ${username}`);
    return setCookie.split(';')[0];
  }

  before(async () => {
    initialOfficialDbHash = computeFileHash(officialDbPath);

    tempDbPath = path.join(
      os.tmpdir(),
      `danza_offline_idempotency_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );

    const app = createApp({
      dbPath: tempDbPath,
      isProduction: false,
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Configurar panel de jueces en cat-urbano -> mod-urb-1 con jueces usr-juez-1, usr-juez-2, usr-juez-3
    const cookieAdmin = await loginJudge('admin', 'admin');
    const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
    const state = await stateRes.json();

    const categories = state.categories.map((c: any) => {
      if (c.id === 'cat-urbano') {
        return {
          ...c,
          modalities: c.modalities.map((m: any) => {
            if (m.id === 'mod-urb-1') {
              return {
                ...m,
                assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
              };
            }
            return m;
          }),
        };
      }
      return c;
    });

    await fetch(`${baseUrl}/api/categories`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({ categories }),
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
    } catch {}

    const finalHash = computeFileHash(officialDbPath);
    assert.equal(
      finalHash,
      initialOfficialDbHash,
      'CRÍTICO: server_db.json NO debe haber sido modificado por las pruebas de la cola durable e idempotencia'
    );
  });

  it('1. Captura offline conserva la operación en la cola persistente con confirmed: false (usando IndexedDbQueueStorage durable)', async () => {
    const registry = new CompatibleIndexedDBRegistry();
    const originalIndexedDB = (globalThis as any).indexedDB;
    (globalThis as any).indexedDB = createCompatibleIndexedDB(registry);

    const testDbName = `test_idb_offline_capture_${Date.now()}`;
    const storage = new IndexedDbQueueStorage(testDbName, 'sync_queue');
    const queue = new SyncQueue(storage);
    const client = new ApiService();
    client.setSyncQueue(queue);

    const originalFetch = globalThis.fetch;
    try {
      // Simular dispositivo completamente sin conexión (fetch falla de red)
      globalThis.fetch = async () => {
        throw new TypeError('Failed to fetch: Network is offline');
      };

      const customKey = `score_offline_test_1_${Date.now()}`;
      const submission = {
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1 - Técnica',
        criteriaScores: withFullRubric({ 'crit-1': 8.5, 'crit-2': 8.5, 'crit-3': 9.0 }),
        penalty: 0,
        totalCriteria: 8.67,
        finalScore: 8.67,
        idempotencyKey: customKey,
      };

      const result = await client.submitScore(submission);

      // Verificaciones clave:
      // a) La operación NO está confirmada hasta que el servidor lo haga
      assert.equal(result.confirmed, false, 'La calificación offline debe tener confirmed: false');
      assert.equal(result.syncStatus, 'pending', 'El estado de sincronización debe ser pending');

      // b) Se guardó en la cola persistente durable de IndexedDB
      const queueItem = await queue.getItem(customKey);
      assert.ok(queueItem, 'La operación debe estar guardada en el almacenamiento persistente');
      assert.equal(queueItem.status, 'pending');
      assert.equal(queueItem.type, 'submit_score');
      assert.equal(queueItem.attempts, 1);
      assert.equal(queueItem.error?.isTerminal, false, 'Un fallo de red no es un error terminal');

      // c) El estado local del cliente contiene la calificación no confirmada
      const state = client.getState();
      const localScore = state.scores.find((s) => s.idempotencyKey === customKey);
      assert.ok(localScore);
      assert.equal(localScore.confirmed, false);
      assert.equal(localScore.finalScore, 8.67);

      await storage.close();
    } finally {
      globalThis.fetch = originalFetch;
      (globalThis as any).indexedDB = originalIndexedDB;
    }
  });

  it('2b. Persistencia real IndexedDB entre instancias y reaperturas (sin memoria compartida): los datos sobreviven a cierres y reaperturas de conexiones independientes', async () => {
    const registry = new CompatibleIndexedDBRegistry();
    const originalIndexedDB = (globalThis as any).indexedDB;
    (globalThis as any).indexedDB = createCompatibleIndexedDB(registry);

    const testDb = `test_real_idb_persistence_${Date.now()}`;
    const testKey1 = `idb_item_score_${Date.now()}`;
    const testKey2 = `idb_item_absent_${Date.now()}`;

    try {
      // Instancia 1: Abrir conexión, escribir ítems y cerrar conexión
      const storage1 = new IndexedDbQueueStorage(testDb, 'sync_queue');
      assert.equal(storage1.isDurable(), true, 'IndexedDbQueueStorage debe identificarse como durable');
      assert.equal(storage1.getStorageType(), 'indexeddb');

      await storage1.setItem({
        idempotencyKey: testKey1,
        type: 'submit_score',
        payload: { dancerId: 'dan-1', judgeId: 'usr-juez-1', finalScore: 9.2 },
        createdAt: '2026-10-16T12:00:00.000Z',
        updatedAt: '2026-10-16T12:00:00.000Z',
        status: 'pending',
        attempts: 0,
      });

      await storage1.setItem({
        idempotencyKey: testKey2,
        type: 'mark_absent',
        payload: { dancerId: 'dan-2', judgeId: 'usr-juez-1', criteriaIds: ['crit-1'] },
        createdAt: '2026-10-16T12:05:00.000Z',
        updatedAt: '2026-10-16T12:05:00.000Z',
        status: 'pending',
        attempts: 0,
      });

      // Cerrar conexión 1
      await storage1.close();

      // Instancia 2: Nueva conexión independiente a la misma base IndexedDB
      const storage2 = new IndexedDbQueueStorage(testDb, 'sync_queue');
      const allItems2 = await storage2.getAllItems();
      assert.equal(allItems2.length, 2, 'Deben recuperarse ambos ítems de IndexedDB');

      const item1 = await storage2.getItem(testKey1);
      assert.ok(item1);
      assert.equal(item1.idempotencyKey, testKey1);
      assert.equal(item1.payload.finalScore, 9.2);

      const item2 = await storage2.getItem(testKey2);
      assert.ok(item2);
      assert.equal(item2.idempotencyKey, testKey2);
      assert.equal(item2.type, 'mark_absent');

      // Modificar item1 en instancia 2 (marcar sending y attempts = 1)
      item1.status = 'sending';
      item1.attempts = 1;
      await storage2.setItem(item1);
      await storage2.close();

      // Instancia 3: Abrir nueva conexión, verificar cambio y eliminar item2
      const storage3 = new IndexedDbQueueStorage(testDb, 'sync_queue');
      const item1After = await storage3.getItem(testKey1);
      assert.ok(item1After);
      assert.equal(item1After.status, 'sending', 'El cambio debe persistir en IndexedDB');
      assert.equal(item1After.attempts, 1);

      await storage3.removeItem(testKey2);
      await storage3.close();

      // Instancia 4: Abrir nueva conexión y verificar eliminación
      const storage4 = new IndexedDbQueueStorage(testDb, 'sync_queue');
      const item2AfterDelete = await storage4.getItem(testKey2);
      assert.equal(item2AfterDelete, undefined, 'El ítem eliminado no debe existir en la base');

      const finalItems = await storage4.getAllItems();
      assert.equal(finalItems.length, 1);
      assert.equal(finalItems[0].idempotencyKey, testKey1);

      await storage4.close();
    } finally {
      (globalThis as any).indexedDB = originalIndexedDB;
    }
  });

  it('2. Captura offline conserva la operación tras recargar la página (usando IndexedDbQueueStorage en entorno IndexedDB compatible)', async () => {
    const registry = new CompatibleIndexedDBRegistry();
    const originalIndexedDB = (globalThis as any).indexedDB;
    (globalThis as any).indexedDB = createCompatibleIndexedDB(registry);

    const testDbName = `test_idb_reload_${Date.now()}`;
    const storage1 = new IndexedDbQueueStorage(testDbName, 'sync_queue');
    const queue1 = new SyncQueue(storage1);
    const client1 = new ApiService();
    client1.setSyncQueue(queue1);

    const originalFetch = globalThis.fetch;
    const testKey = `score_reload_test_${Date.now()}`;

    try {
      // 1. Guardar calificación offline en client1 usando IndexedDbQueueStorage real
      globalThis.fetch = async () => {
        throw new TypeError('Failed to fetch: offline');
      };

      await client1.submitScore({
        dancerId: 'dan-2',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1 - Técnica',
        criteriaScores: withFullRubric({ 'crit-1': 9.0, 'crit-2': 9.0 }),
        penalty: 0,
        totalCriteria: 9.0,
        finalScore: 9.0,
        idempotencyKey: testKey,
      });

      // Cerrar la conexión de la primera instancia para simular cierre de pestaña/proceso
      await storage1.close();

      // 2. Simular recarga de página: crear client2 independiente con una nueva instancia de IndexedDbQueueStorage
      // conectada a la misma base de datos IndexedDB
      const storage2 = new IndexedDbQueueStorage(testDbName, 'sync_queue');
      const queue2 = new SyncQueue(storage2);
      const client2 = new ApiService();
      client2.setSyncQueue(queue2);

      // client2 recupera las operaciones pendientes del almacenamiento IndexedDB
      await client2.loadAndMergePendingQueue();

      const reloadedState = client2.getState();
      const restoredScore = reloadedState.scores.find((s) => s.idempotencyKey === testKey);

      assert.ok(restoredScore, 'La calificación debe conservarse tras recargar la página desde IndexedDB');
      assert.equal(restoredScore.confirmed, false, 'Debe mantenerse como confirmed: false');
      assert.equal(restoredScore.finalScore, 9.0);

      const restoredItem = await queue2.getItem(testKey);
      assert.ok(restoredItem);
      assert.equal(restoredItem.status, 'pending');

      await storage2.close();
    } finally {
      globalThis.fetch = originalFetch;
      (globalThis as any).indexedDB = originalIndexedDB;
    }
  });

  it('3. Una respuesta de polling (fetchRemoteState) NO elimina operaciones pendientes locales', async () => {
    const memoryStorage = new MemoryQueueStorage();
    const queue = new SyncQueue(memoryStorage);
    queue.setAllowNonDurable(true);
    const client = new ApiService();
    client.setSyncQueue(queue);

    const originalFetch = globalThis.fetch;
    const pendingKey = `score_polling_test_${Date.now()}`;

    try {
      // Simular offline para capturar un score pendiente
      globalThis.fetch = async () => {
        throw new TypeError('Failed to fetch');
      };

      await client.submitScore({
        dancerId: 'dan-3',
        judgeId: 'usr-juez-2',
        judgeName: 'Juez 2 - Musicalidad',
        criteriaScores: withFullRubric({ 'crit-1': 8.0 }),
        penalty: 0,
        totalCriteria: 8.0,
        finalScore: 8.0,
        idempotencyKey: pendingKey,
      });

      // Verificar que está pendiente localmente
      assert.equal(client.getState().scores.some((s) => s.idempotencyKey === pendingKey), true);

      // Ahora simular que el polling remoto responde con un estado del servidor que NO incluye este score aún
      globalThis.fetch = async (url: any) => {
        if (typeof url === 'string' && url.includes('/api/state')) {
          return new Response(
            JSON.stringify({
              users: [],
              categories: [],
              criteria: [],
              dancers: [{ id: 'dan-3', name: 'Lucía Fernández', categoryId: 'cat-urbano', modalityId: 'mod-urb-1' }],
              scores: [
                // Otro score distinto del servidor
                {
                  id: 'remote-score-999',
                  dancerId: 'dan-4',
                  judgeId: 'usr-juez-3',
                  judgeName: 'Juez 3 - Interpretación',
                  criteriaScores: {},
                  penalty: 0,
                  totalCriteria: 7.0,
                  finalScore: 7.0,
                  timestamp: new Date().toISOString(),
                  confirmed: true,
                },
              ],
              version: 5,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error('Unexpected call');
      };

      // Ejecutar fetchRemoteState (simulando ciclo de polling en segundo plano)
      await client.fetchRemoteState();

      // Comprobación crítica: El score pendiente NO fue eliminado ni sobrescrito por el polling
      const stateAfterPolling = client.getState();
      const preservedPending = stateAfterPolling.scores.find((s) => s.idempotencyKey === pendingKey);
      assert.ok(preservedPending, 'El polling no debe descartar trabajo local pendiente');
      assert.equal(preservedPending.confirmed, false, 'Debe conservar claramente su estado pendiente');
      assert.equal(preservedPending.finalScore, 8.0);

      // También debe contener los scores confirmados del servidor
      assert.ok(stateAfterPolling.scores.some((s) => s.id === 'remote-score-999'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('4. Reconexión sincroniza una vez hacia el servidor y actualiza confirmed: true', async () => {
    const memoryStorage = new MemoryQueueStorage();
    const queue = new SyncQueue(memoryStorage);
    const client = new ApiService();
    client.setSyncQueue(queue);

    const judgeCookie = await loginJudge('juez1');
    const syncKey = `score_sync_once_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    // 1. Encolar una calificación pendiente con usr-juez-1 y dan-1
    await queue.enqueue(
      'submit_score',
      {
        submission: {
          dancerId: 'dan-1',
          judgeId: 'usr-juez-1',
          judgeName: 'Juez 1 - Técnica',
          criteriaScores: withFullRubric({ 'crit-1': 8.8, 'crit-2': 8.8 }),
          penalty: 0,
          totalCriteria: 8.8,
          finalScore: 8.8,
          idempotencyKey: syncKey,
        },
      },
      syncKey
    );

    const originalFetch = globalThis.fetch;
    try {
      // Usar fetch real con la cookie de sesión del juez hacia el servidor de prueba
      globalThis.fetch = async (url: any, init: any = {}) => {
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${baseUrl}${url}` : url;
        const headers = new Headers(init.headers || {});
        headers.set('Cookie', judgeCookie);
        return originalFetch(fullUrl, { ...init, headers });
      };

      // Ejecutar sincronización
      await client.processSyncQueue();

      // Verificaciones:
      // a) La cola marca el ítem como confirmed
      const itemAfterSync = await queue.getItem(syncKey);
      assert.ok(itemAfterSync);
      assert.equal(itemAfterSync.status, 'confirmed');

      // b) El estado local del cliente se actualiza a confirmed: true
      const state = client.getState();
      const syncedScore = state.scores.find(
        (s) => s.idempotencyKey === syncKey || (s.dancerId === 'dan-1' && s.judgeId === 'usr-juez-1')
      );
      assert.ok(syncedScore);
      assert.equal(syncedScore.confirmed, true, 'La calificación debe quedar confirmada tras sincronizar');

      // c) Verificar en el servidor que la calificación existe
      const verifyRes = await originalFetch(`${baseUrl}/api/state`, {
        headers: { Cookie: judgeCookie },
      });
      const verifyState = await verifyRes.json();
      const serverScore = verifyState.scores.find((s: any) => s.dancerId === 'dan-1' && s.judgeId === 'usr-juez-1');
      assert.ok(serverScore);
      assert.equal(serverScore.finalScore, 8.8);
      assert.equal(serverScore.confirmed, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('5. Servidor rechaza reintentos duplicados con la misma clave de idempotencia y no duplica calificaciones', async () => {
    const judgeCookie = await loginJudge('juez2');
    const idempotencyKey = `idemp_test_duplicate_${Date.now()}`;

    const scorePayload = {
      dancerId: 'dan-2',
      judgeId: 'usr-juez-2',
      judgeName: 'Juez 2 - Musicalidad',
      criteriaScores: withFullRubric({ 'crit-1': 7.75, 'crit-2': 7.75 }),
      penalty: 0,
      totalCriteria: 7.75,
      finalScore: 7.75,
      idempotencyKey,
    };

    // Primer envío
    const res1 = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': idempotencyKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify(scorePayload),
    });
    assert.equal(res1.status, 200);
    const data1 = await res1.json();
    assert.equal(data1.success, true);
    const version1 = data1.version;

    // Segundo envío con la MISMA clave de idempotencia (simulando reintento por pérdida de red)
    const res2 = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': idempotencyKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify(scorePayload),
    });
    assert.equal(res2.status, 200);
    const data2 = await res2.json();
    assert.equal(data2.success, true);

    // Debe devolver la misma respuesta en caché sin duplicar versión ni registros
    assert.equal(data2.version, version1, 'La versión no debe incrementarse en reintento idempotente');

    // Verificar en la base de datos que solo existe 1 registro para dan-2 y usr-juez-2
    const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judgeCookie } });
    const state = await stateRes.json();
    const matchingScores = state.scores.filter(
      (s: any) => s.dancerId === 'dan-2' && s.judgeId === 'usr-juez-2'
    );
    assert.equal(matchingScores.length, 1, 'No debe existir duplicación de calificaciones');
  });

  it('6. Rechazos del servidor (400 / 403) quedan diferenciados de fallos de conexión (status: failed_terminal)', async () => {
    const memoryStorage = new MemoryQueueStorage();
    const queue = new SyncQueue(memoryStorage);
    queue.setAllowNonDurable(true);
    const client = new ApiService();
    client.setSyncQueue(queue);

    // Intentar calificar con juez4 que no pertenece al panel de mod-urb-1 (asignados: juez1, juez2, juez3)
    const judge4Cookie = await loginJudge('juez4');
    const originalFetch = globalThis.fetch;

    try {
      globalThis.fetch = async (url: any, init: any = {}) => {
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${baseUrl}${url}` : url;
        const headers = new Headers(init.headers || {});
        headers.set('Cookie', judge4Cookie);
        return originalFetch(fullUrl, { ...init, headers });
      };

      const unassignedKey = `score_unassigned_${Date.now()}`;

      // El submit debe lanzar error terminal
      await assert.rejects(
        async () => {
          await client.submitScore({
            dancerId: 'dan-1',
            judgeId: 'usr-juez-4',
            judgeName: 'Juez 4 - Coreografía',
            criteriaScores: withFullRubric({ 'crit-1': 8.0 }),
            penalty: 0,
            totalCriteria: 8.0,
            finalScore: 8.0,
            idempotencyKey: unassignedKey,
          });
        },
        /no está asignado al panel/i
      );

      // Verificación en la cola: el ítem queda marcado como 'failed_terminal', NO como 'pending'
      const item = await queue.getItem(unassignedKey);
      assert.ok(item);
      assert.equal(item.status, 'failed_terminal', 'Rechazo de autorización debe ser failed_terminal');
      assert.equal(item.error?.isTerminal, true);
      assert.equal(item.error?.statusCode, 403);

      // Verificación en el estado del cliente: el error es visible
      const scoreInState = client.getState().scores.find((s) => s.idempotencyKey === unassignedKey);
      assert.ok(scoreInState);
      assert.equal(scoreInState.syncStatus, 'failed_terminal');
      assert.equal(scoreInState.syncError?.statusCode, 403);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('7. Idempotencia en reporte de ausencia (POST /api/scores/absent)', async () => {
    const judgeCookie = await loginJudge('juez1');
    const absentKey = `absent_idemp_${Date.now()}`;

    // Primer envío de ausencia para dan-3
    const res1 = await fetch(`${baseUrl}/api/scores/absent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': absentKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        dancerId: 'dan-3',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1 - Técnica',
        criteriaIds: ['crit-1', 'crit-2'],
      }),
    });
    assert.equal(res1.status, 200);
    const data1 = await res1.json();
    assert.equal(data1.success, true);
    assert.equal(data1.score.didNotShow, true);
    const version1 = data1.version;

    // Reintento idéntico con la misma clave
    const res2 = await fetch(`${baseUrl}/api/scores/absent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': absentKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        dancerId: 'dan-3',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1 - Técnica',
        criteriaIds: ['crit-1', 'crit-2'],
      }),
    });
    assert.equal(res2.status, 200);
    const data2 = await res2.json();
    assert.equal(data2.version, version1, 'No debe incrementar versión en reintento idempotente');

    // Comprobar que en la base solo hay una entrada para ese participante y juez
    const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judgeCookie } });
    const state = await stateRes.json();
    const absences = state.scores.filter((s: any) => s.dancerId === 'dan-3' && s.judgeId === 'usr-juez-1');
    assert.equal(absences.length, 1);
  });

  it('7b. La ausencia offline envía la revisión de la nota vigente', async () => {
    const queue = new SyncQueue(new MemoryQueueStorage());
    const client = new ApiService();
    client.setSyncQueue(queue);
    client.setAllowNonDurableQueue(true);

    const dancerId = 'dan-absent-revision';
    const judgeId = 'usr-juez-1';
    const absentKey = `absent_revision_${Date.now()}`;
    client.getState().dancers = [
      { id: dancerId, name: 'Participante de prueba', categoryId: 'cat-test', modalityId: 'mod-test' },
    ];
    client.getState().scores = [
      {
        id: 'existing-score',
        dancerId,
        judgeId,
        judgeName: 'Juez de prueba',
        criteriaScores: {},
        totalCriteria: 8,
        penalty: 0,
        finalScore: 8,
        timestamp: new Date().toISOString(),
        confirmed: true,
        revision: 7,
      },
    ];

    const originalFetch = globalThis.fetch;
    let absentPayload: Record<string, unknown> | undefined;
    try {
      globalThis.fetch = async (input, init = {}) => {
        assert.equal(input, '/api/scores/absent');
        absentPayload = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      await client.markDancerAbsent(dancerId, judgeId, 'Juez de prueba', [], absentKey);

      assert.equal(absentPayload?.expectedRevision, 7);
      assert.equal(absentPayload?.dancerId, dancerId);
      assert.equal((await queue.getItem(absentKey))?.status, 'confirmed');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('8. Persistencia de idempotencia sobrevive al reinicio del servidor y no duplica operaciones', async () => {
    // 1. Enviar una operación con clave de idempotencia para dan-4 y juez3
    const judgeCookie = await loginJudge('juez3');
    const restartKey = `idemp_persist_restart_${Date.now()}`;

    const res1 = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': restartKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        dancerId: 'dan-4',
        judgeId: 'usr-juez-3',
        judgeName: 'Juez 3 - Interpretación',
        criteriaScores: withFullRubric({ 'crit-1': 8.0, 'crit-2': 8.0 }),
        penalty: 0,
        totalCriteria: 8.0,
        finalScore: 8.0,
      }),
    });
    assert.equal(res1.status, 200);
    const data1 = await res1.json();
    const versionBeforeRestart = data1.version;

    // 2. Detener el servidor
    await new Promise<void>((resolve) => server.close(() => resolve()));

    // 3. Reiniciar el servidor leyendo el mismo archivo de base de datos
    const restartedApp = createApp({
      dbPath: tempDbPath,
      isProduction: false,
    });

    server = http.createServer(restartedApp);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Iniciar sesión en el nuevo servidor
    const newJudgeCookie = await loginJudge('juez3');

    // 4. Reintentar la MISMA operación con restartKey en el servidor reiniciado
    const resRetry = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': restartKey,
        Cookie: newJudgeCookie,
      },
      body: JSON.stringify({
        dancerId: 'dan-4',
        judgeId: 'usr-juez-3',
        judgeName: 'Juez 3 - Interpretación',
        criteriaScores: withFullRubric({ 'crit-1': 8.0, 'crit-2': 8.0 }),
        penalty: 0,
        totalCriteria: 8.0,
        finalScore: 8.0,
      }),
    });

    assert.equal(resRetry.status, 200);
    const retryData = await resRetry.json();
    assert.equal(retryData.success, true);
    assert.equal(retryData.version, versionBeforeRestart, 'La versión no debe variar tras reinicio');

    // Comprobar que en la base de datos persistida solo existe una calificación
    const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: newJudgeCookie } });
    const state = await stateRes.json();
    const d4Scores = state.scores.filter((s: any) => s.dancerId === 'dan-4' && s.judgeId === 'usr-juez-3');
    assert.equal(d4Scores.length, 1, 'No debe duplicar calificaciones tras reiniciar el servidor');
  });

  it('9. Aislamiento estricto: rechaza el uso de una clave de idempotencia perteneciente a otro usuario', async () => {
    const judge1Cookie = await loginJudge('juez1');
    const judge2Cookie = await loginJudge('juez2');
    const sharedKey = `shared_key_attack_${Date.now()}`;

    // Juez 1 envía operación exitosamente con sharedKey
    const res1 = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': sharedKey,
        Cookie: judge1Cookie,
      },
      body: JSON.stringify({
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1 - Técnica',
        criteriaScores: withFullRubric({ 'crit-1': 9.2 }),
        penalty: 0,
        totalCriteria: 9.2,
        finalScore: 9.2,
      }),
    });
    assert.equal(res1.status, 200);

    // Juez 2 intenta reutilizar la misma clave de idempotencia
    const res2 = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': sharedKey,
        Cookie: judge2Cookie,
      },
      body: JSON.stringify({
        dancerId: 'dan-1',
        judgeId: 'usr-juez-2',
        judgeName: 'Juez 2 - Musicalidad',
        criteriaScores: withFullRubric({ 'crit-1': 9.0 }),
        penalty: 0,
        totalCriteria: 9.0,
        finalScore: 9.0,
      }),
    });

    assert.equal(res2.status, 403, 'Debe rechazar la colisión de clave de idempotencia entre distintos usuarios');
    const errData = await res2.json();
    assert.match(errData.error, /pertenece a otro usuario/i);
  });

  it('10. Actualización offline de una nota previamente confirmada no es revertida por polling y sincroniza al reconectar', async () => {
    const memoryStorage = new MemoryQueueStorage();
    const queue = new SyncQueue(memoryStorage);
    queue.setAllowNonDurable(true);
    const client = new ApiService();
    client.setSyncQueue(queue);

    const judgeCookie = await loginJudge('juez1');
    const originalFetch = globalThis.fetch;

    try {
      // 1. Enviar una nota inicial en línea (7.5) que se confirma en el servidor
      globalThis.fetch = async (url: any, init: any = {}) => {
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${baseUrl}${url}` : url;
        const headers = new Headers(init.headers || {});
        headers.set('Cookie', judgeCookie);
        return originalFetch(fullUrl, { ...init, headers });
      };

      const initialScore = await client.submitScore({
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1 - Técnica',
        criteriaScores: withFullRubric({ 'crit-1': 7.5, 'crit-2': 7.5 }),
        penalty: 0,
        totalCriteria: 7.5,
        finalScore: 7.5,
      });
      assert.equal(initialScore.confirmed, true);
      assert.equal(initialScore.finalScore, 7.5);

      // 2. Simular que el juez se queda offline y modifica la nota a 9.5
      globalThis.fetch = async () => {
        throw new TypeError('Failed to fetch: Offline');
      };

      const updateKey = `offline_update_${Date.now()}`;
      const offlineUpdated = await client.submitScore({
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1 - Técnica',
        criteriaScores: withFullRubric({ 'crit-1': 9.5, 'crit-2': 9.5 }),
        penalty: 0,
        totalCriteria: 9.5,
        finalScore: 9.5,
        idempotencyKey: updateKey,
      });
      assert.equal(offlineUpdated.confirmed, false, 'La nota actualizada offline debe tener confirmed: false');
      assert.equal(offlineUpdated.finalScore, 9.5);

      // 3. Simular que se recibe una respuesta de polling con el estado del servidor (que aún tiene la nota antigua 7.5)
      globalThis.fetch = async (url: any) => {
        if (typeof url === 'string' && url.includes('/api/state')) {
          // Servidor aún tiene la nota 7.5
          return new Response(
            JSON.stringify({
              users: [],
              categories: [],
              criteria: [],
              dancers: [{ id: 'dan-1', name: 'Carlos Morales', categoryId: 'cat-urbano', modalityId: 'mod-urb-1' }],
              scores: [
                {
                  id: initialScore.id,
                  dancerId: 'dan-1',
                  judgeId: 'usr-juez-1',
                  judgeName: 'Juez 1 - Técnica',
                  criteriaScores: withFullRubric({ 'crit-1': 7.5, 'crit-2': 7.5 }),
                  penalty: 0,
                  totalCriteria: 7.5,
                  finalScore: 7.5,
                  timestamp: initialScore.timestamp,
                  confirmed: true,
                  idempotencyKey: initialScore.idempotencyKey,
                },
              ],
              version: 10,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error('Offline for other endpoints');
      };

      await client.fetchRemoteState();

      // Comprobación crítica: El polling NO debe marcar confirmada la actualización de 9.5 ni revertir a 7.5
      const stateAfterPoll = client.getState();
      const currentD1Score = stateAfterPoll.scores.find((s) => s.dancerId === 'dan-1' && s.judgeId === 'usr-juez-1');
      assert.ok(currentD1Score);
      assert.equal(currentD1Score.confirmed, false, 'La actualización local no confirmada debe seguir unconfirmed');
      assert.equal(currentD1Score.finalScore, 9.5, 'La nota debe ser 9.5 y no la antigua 7.5');

      const queueItem = await queue.getItem(updateKey);
      assert.ok(queueItem);
      assert.equal(queueItem.status, 'pending', 'El ítem de actualización debe seguir en estado pending');

      // 4. Se restablece la conexión completa y se sincroniza la cola
      globalThis.fetch = async (url: any, init: any = {}) => {
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${baseUrl}${url}` : url;
        const headers = new Headers(init.headers || {});
        headers.set('Cookie', judgeCookie);
        return originalFetch(fullUrl, { ...init, headers });
      };

      await client.processSyncQueue();

      // Verificación: la nota 9.5 queda confirmada en el cliente y en el servidor
      const stateAfterSync = client.getState();
      const finalScoreInState = stateAfterSync.scores.find((s) => s.dancerId === 'dan-1' && s.judgeId === 'usr-juez-1');
      assert.ok(finalScoreInState);
      assert.equal(finalScoreInState.confirmed, true);
      assert.equal(finalScoreInState.finalScore, 9.5);

      const serverVerifyRes = await originalFetch(`${baseUrl}/api/state`, { headers: { Cookie: judgeCookie } });
      const serverState = await serverVerifyRes.json();
      const serverD1 = serverState.scores.find((s: any) => s.dancerId === 'dan-1' && s.judgeId === 'usr-juez-1');
      assert.ok(serverD1);
      assert.equal(serverD1.finalScore, 9.5, 'El servidor debe tener la nota actualizada 9.5');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('11. Corrección de nota tras rechazo terminal (failed_terminal) reemplaza el ítem fallido en la cola y sincroniza', async () => {
    const memoryStorage = new MemoryQueueStorage();
    const queue = new SyncQueue(memoryStorage);
    queue.setAllowNonDurable(true);
    const client = new ApiService();
    client.setSyncQueue(queue);

    const judgeCookie = await loginJudge('juez2');
    const originalFetch = globalThis.fetch;

    try {
      globalThis.fetch = async (url: any, init: any = {}) => {
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${baseUrl}${url}` : url;
        const headers = new Headers(init.headers || {});
        headers.set('Cookie', judgeCookie);
        return originalFetch(fullUrl, { ...init, headers });
      };

      // 1. Simular un rechazo terminal del servidor (p. ej. error 400 devuelto por backend)
      globalThis.fetch = async (url: any) => {
        if (typeof url === 'string' && url.includes('/api/scores')) {
          return new Response(JSON.stringify({ error: 'Rechazo de regla del servidor (400)' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(url);
      };

      const failedKey = `failed_item_${Date.now()}`;
      await assert.rejects(
        async () => {
          await client.submitScore({
            dancerId: 'dan-2',
            judgeId: 'usr-juez-2',
            judgeName: 'Juez 2 - Musicalidad',
            criteriaScores: withFullRubric({ 'crit-1': 7.0, 'crit-2': 7.0 }),
            penalty: 0,
            totalCriteria: 7.0,
            finalScore: 7.0,
            idempotencyKey: failedKey,
          });
        },
        /Rechazo de regla del servidor/
      );

      const failedQueueItem = await queue.getItem(failedKey);
      assert.ok(failedQueueItem);
      assert.equal(failedQueueItem.status, 'failed_terminal');

      // 2. Ahora el servidor opera normalmente y el juez corrige / reenvía
      globalThis.fetch = async (url: any, init: any = {}) => {
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${baseUrl}${url}` : url;
        const headers = new Headers(init.headers || {});
        headers.set('Cookie', judgeCookie);
        return originalFetch(fullUrl, { ...init, headers });
      };

      const correctedKey = `corrected_item_${Date.now()}`;
      const correctedResult = await client.submitScore({
        dancerId: 'dan-2',
        judgeId: 'usr-juez-2',
        judgeName: 'Juez 2 - Musicalidad',
        criteriaScores: withFullRubric({ 'crit-1': 7.5, 'crit-2': 7.5 }),
        penalty: 0,
        totalCriteria: 7.5,
        finalScore: 7.5,
        idempotencyKey: correctedKey,
      });

      assert.equal(correctedResult.confirmed, true);
      assert.equal(correctedResult.finalScore, 7.5);

      // Verificación: el ítem anterior failed_terminal fue retirado de la cola
      const oldItem = await queue.getItem(failedKey);
      assert.equal(oldItem, undefined, 'El ítem fallido debe ser reemplazado/eliminado de la cola al enviar la corrección');

      // El nuevo ítem está confirmado
      const newItem = await queue.getItem(correctedKey);
      assert.ok(newItem);
      assert.equal(newItem.status, 'confirmed');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('12. Solicitudes concurrentes a sendQueueItem reutilizan la promesa en vuelo y evitan peticiones HTTP duplicadas', async () => {
    const memoryStorage = new MemoryQueueStorage();
    const queue = new SyncQueue(memoryStorage);
    queue.setAllowNonDurable(true);
    const client = new ApiService();
    client.setSyncQueue(queue);

    const judgeCookie = await loginJudge('juez3');
    const originalFetch = globalThis.fetch;
    let fetchCount = 0;

    try {
      globalThis.fetch = async (url: any, init: any = {}) => {
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${baseUrl}${url}` : url;
        if (typeof fullUrl === 'string' && fullUrl.includes('/api/scores')) {
          fetchCount++;
          // Añadir un leve retardo para simular latencia de red
          await new Promise((r) => setTimeout(r, 40));
        }
        const headers = new Headers(init.headers || {});
        headers.set('Cookie', judgeCookie);
        return originalFetch(fullUrl, { ...init, headers });
      };

      const concurrentKey = `concurrent_dedup_${Date.now()}`;
      const item = await queue.enqueue(
        'submit_score',
        {
          submission: {
            dancerId: 'dan-3',
            judgeId: 'usr-juez-3',
            judgeName: 'Juez 3 - Interpretación',
            criteriaScores: withFullRubric({ 'crit-1': 8.5 }),
            penalty: 0,
            totalCriteria: 8.5,
            finalScore: 8.5,
            idempotencyKey: concurrentKey,
          },
        },
        concurrentKey
      );

      // Lanzar 3 llamadas paralelas para el mismo ítem
      const [res1, res2, res3] = await Promise.all([
        client.sendQueueItem(item),
        client.sendQueueItem(item),
        client.sendQueueItem(item),
      ]);

      assert.equal(res1.success, true);
      assert.equal(res2.success, true);
      assert.equal(res3.success, true);

      // CRÍTICO: solo 1 petición HTTP debe haberse realizado
      assert.equal(fetchCount, 1, 'Debe haber exactamente 1 petición HTTP debido a la deduplicación en vuelo');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('13. Si IndexedDB falla o el almacenamiento es MemoryQueueStorage, no degrada silenciosamente a memoria y la captura no se reporta como guardada', async () => {
    const originalIndexedDB = (globalThis as any).indexedDB;
    try {
      // 1. Verificar identificación de durabilidad
      const memStorage = new MemoryQueueStorage();
      assert.equal(memStorage.isDurable(), false, 'MemoryQueueStorage debe reportar isDurable() === false');
      assert.equal(memStorage.getStorageType(), 'memory');

      const memQueue = new SyncQueue(memStorage);
      const memClient = new ApiService();
      memClient.setSyncQueue(memQueue);
      assert.equal(memClient.isDurableStorage(), false);

      // Con MemoryQueueStorage activo sin permitir expresamente modo no-durable:
      // a) submitScore debe rechazar y no dejar la calificación en el estado
      await assert.rejects(
        async () => {
          await memClient.submitScore({
            dancerId: 'dan-1',
            judgeId: 'usr-juez-1',
            judgeName: 'Juez 1 - Técnica',
            criteriaScores: withFullRubric({ 'crit-1': 8.0 }),
            penalty: 0,
            totalCriteria: 8.0,
            finalScore: 8.0,
            idempotencyKey: 'mem_fail_key_1',
          });
        },
        /Almacenamiento no duradero: se requiere IndexedDB/i
      );
      assert.equal(
        memClient.getState().scores.find((s) => s.idempotencyKey === 'mem_fail_key_1'),
        undefined,
        'No debe guardarse localmente si el almacenamiento no es durable'
      );

      // b) markDancerAbsent debe rechazar y no dejar la ausencia en el estado
      await assert.rejects(
        async () => {
          await memClient.markDancerAbsent('dan-1', 'usr-juez-1', 'Juez 1', ['crit-1'], 'mem_fail_absent_1');
        },
        /Almacenamiento no duradero: se requiere IndexedDB/i
      );
      assert.equal(
        memClient.getState().scores.find((s) => s.idempotencyKey === 'mem_fail_absent_1'),
        undefined,
        'No debe guardarse reporte de ausencia si el almacenamiento no es durable'
      );

      // 2. Simular fallo al abrir IndexedDB (permiso denegado / cuota / error de disco)
      (globalThis as any).indexedDB = {
        open: () => {
          const req: any = {};
          setTimeout(() => {
            const err = new Error('IndexedDB permission denied or quota exceeded in private browsing');
            req.error = err;
            if (req.onerror) req.onerror({ target: { error: err } });
          }, 0);
          return req;
        },
      };

      const failingStorage = new IndexedDbQueueStorage('test_failing_db', 'sync_queue');
      assert.equal(failingStorage.isDurable(), true);
      assert.equal(failingStorage.getStorageType(), 'indexeddb');

      const testItem = {
        idempotencyKey: 'test_fail_key_1',
        type: 'submit_score' as const,
        payload: { dancerId: 'dan-1', judgeId: 'usr-juez-1' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        status: 'pending' as const,
        attempts: 0,
      };

      // a) La escritura en IndexedDbQueueStorage debe rechazar con el error, sin degradar silenciosamente a memoria
      await assert.rejects(
        async () => {
          await failingStorage.setItem(testItem);
        },
        /Fallo al abrir IndexedDB/i
      );

      // b) En el cliente, submitScore debe fallar y NO reportar la calificación como guardada en state ni localStorage
      const queue = new SyncQueue(failingStorage);
      const client = new ApiService();
      client.setSyncQueue(queue);

      await assert.rejects(
        async () => {
          await client.submitScore({
            dancerId: 'dan-1',
            judgeId: 'usr-juez-1',
            judgeName: 'Juez 1 - Técnica',
            criteriaScores: withFullRubric({ 'crit-1': 8.0 }),
            penalty: 0,
            totalCriteria: 8.0,
            finalScore: 8.0,
            idempotencyKey: 'test_fail_key_2',
          });
        },
        /Fallo al abrir IndexedDB/i
      );

      // Verificar que el estado del cliente no dejó la calificación como guardada
      const state = client.getState();
      const unpersistedScore = state.scores.find((s) => s.idempotencyKey === 'test_fail_key_2');
      assert.equal(
        unpersistedScore,
        undefined,
        'No debe dejarse una calificación visible como guardada si el almacenamiento durable falló'
      );

      // c) Verificar cuando indexedDB es undefined directamente
      (globalThis as any).indexedDB = undefined;
      const unavailStorage = new IndexedDbQueueStorage('test_unavail_db', 'sync_queue');
      await assert.rejects(
        async () => {
          await unavailStorage.setItem(testItem);
        },
        /IndexedDB no está disponible/i
      );
    } finally {
      (globalThis as any).indexedDB = originalIndexedDB;
    }
  });

  it('14. Transacciones de IndexedDB se completan sólo en tx.oncomplete y manejan transacciones abortadas', async () => {
    const registry = new CompatibleIndexedDBRegistry();
    const originalIndexedDB = (globalThis as any).indexedDB;
    (globalThis as any).indexedDB = createCompatibleIndexedDB(registry);

    const testDb = `test_tx_lifecycle_${Date.now()}`;
    const storage = new IndexedDbQueueStorage(testDb, 'sync_queue');

    try {
      const item1 = {
        idempotencyKey: 'tx_key_committed',
        type: 'submit_score' as const,
        payload: { dancerId: 'dan-1', judgeId: 'usr-juez-1' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        status: 'pending' as const,
        attempts: 0,
      };

      // a) Escritura normal se resuelve cuando termina tx.oncomplete
      await storage.setItem(item1);
      const fetched = await storage.getItem('tx_key_committed');
      assert.ok(fetched);
      assert.equal(fetched.idempotencyKey, 'tx_key_committed');

      // b) Manejo de transacción abortada
      const rawDbReq = (globalThis as any).indexedDB.open(testDb, 1);
      await new Promise<void>((resolve) => {
        rawDbReq.onsuccess = (e: any) => {
          const db = e.target.result;
          const tx = db.transaction('sync_queue', 'readwrite');
          const store = tx.objectStore('sync_queue');
          store.put({
            idempotencyKey: 'tx_key_aborted',
            type: 'submit_score',
            payload: { dancerId: 'dan-2', judgeId: 'usr-juez-1' },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            status: 'pending',
            attempts: 0,
          });

          // Abortar la transacción antes de que se complete
          tx.abort();

          tx.onabort = async () => {
            // Verificar que el ítem abortado NO fue guardado en el almacén
            const afterAbort = await storage.getItem('tx_key_aborted');
            assert.equal(afterAbort, undefined, 'La escritura abortada debe ser descartada');
            resolve();
          };
        };
      });

      await storage.close();
    } finally {
      (globalThis as any).indexedDB = originalIndexedDB;
    }
  });

  it('15. Recuperación de operaciones sending: al restaurar la cola vuelven a pending y se sincronizan sin duplicarse (failed_terminal no se reintenta)', async () => {
    const memoryStorage = new MemoryQueueStorage();
    const queue = new SyncQueue(memoryStorage);
    const client = new ApiService();
    client.setSyncQueue(queue);

    const judgeCookie = await loginJudge('juez1');
    const originalFetch = globalThis.fetch;

    const sendingKey = `sending_recover_test_${Date.now()}`;
    const failedTerminalKey = `failed_terminal_test_${Date.now()}`;

    // 1. Encolar una calificación y pasarla a estado 'sending' (simulando corte abrupto durante el envío)
    await queue.enqueue(
      'submit_score',
      {
        submission: {
          dancerId: 'dan-1',
          judgeId: 'usr-juez-1',
          judgeName: 'Juez 1 - Técnica',
          criteriaScores: withFullRubric({ 'crit-1': 8.9, 'crit-2': 8.9 }),
          penalty: 0,
          totalCriteria: 8.9,
          finalScore: 8.9,
          idempotencyKey: sendingKey,
        },
      },
      sendingKey
    );
    await queue.markSending(sendingKey);

    // 2. Encolar una operación en estado 'failed_terminal'
    await queue.enqueue(
      'submit_score',
      {
        submission: {
          dancerId: 'dan-2',
          judgeId: 'usr-juez-1',
          judgeName: 'Juez 1 - Técnica',
          criteriaScores: withFullRubric({ 'crit-1': 7.0 }),
          penalty: 0,
          totalCriteria: 7.0,
          finalScore: 7.0,
          idempotencyKey: failedTerminalKey,
        },
      },
      failedTerminalKey
    );
    await queue.markFailedTerminal(failedTerminalKey, {
      statusCode: 400,
      message: 'Rechazo terminal de prueba',
    });

    // Comprobar que en el storage el estado inicial es 'sending' y 'failed_terminal'
    const itemSendingBefore = await queue.getItem(sendingKey);
    assert.equal(itemSendingBefore?.status, 'sending');
    const itemFailedBefore = await queue.getItem(failedTerminalKey);
    assert.equal(itemFailedBefore?.status, 'failed_terminal');

    try {
      let retryCapturedHeaderKey: string | null = null;
      let retryCapturedBodyKey: string | null = null;

      // 3. Simular reinicio/restauración de la cola en nuevo cliente sobre el mismo storage
      globalThis.fetch = async (url: any, init: any = {}) => {
        const fullUrl = typeof url === 'string' && url.startsWith('/') ? `${baseUrl}${url}` : url;
        const headers = new Headers(init.headers || {});
        headers.set('Cookie', judgeCookie);

        if (typeof fullUrl === 'string' && fullUrl.includes('/api/scores')) {
          retryCapturedHeaderKey = headers.get('X-Idempotency-Key') || headers.get('idempotency-key');
          if (init.body) {
            try {
              const parsed = JSON.parse(init.body);
              retryCapturedBodyKey = parsed.submission?.idempotencyKey || parsed.idempotencyKey;
            } catch {}
          }
        }

        return originalFetch(fullUrl, { ...init, headers });
      };

      const restoredQueue = new SyncQueue(memoryStorage);
      const restoredClient = new ApiService();
      restoredClient.setSyncQueue(restoredQueue);

      await restoredClient.loadAndMergePendingQueue();

      // Verificación 1: La operación 'sending' volvió a 'pending' conservando su idempotencyKey
      const itemSendingAfter = await restoredQueue.getItem(sendingKey);
      assert.ok(itemSendingAfter);
      assert.equal(itemSendingAfter.status, 'pending', 'Operación sending debe volver a pending');
      assert.equal(itemSendingAfter.idempotencyKey, sendingKey, 'Debe conservar la misma clave de idempotencia');

      // Verificación 2: La operación 'failed_terminal' NO se modificó a 'pending'
      const itemFailedAfter = await restoredQueue.getItem(failedTerminalKey);
      assert.ok(itemFailedAfter);
      assert.equal(itemFailedAfter.status, 'failed_terminal', 'Operación failed_terminal no debe cambiar de estado');

      // 4. Reconectar y sincronizar la cola
      await restoredClient.processSyncQueue();

      // Verificación 2b: Confirmar que el reintento HTTP utilizó exactamente la misma clave de idempotencia
      assert.equal(
        retryCapturedHeaderKey,
        sendingKey,
        'CRÍTICO: El reintento HTTP debe usar la misma clave de idempotencia en la cabecera'
      );
      assert.equal(
        retryCapturedBodyKey,
        sendingKey,
        'CRÍTICO: El reintento HTTP debe usar la misma clave de idempotencia en el cuerpo'
      );

      // Verificación 3: La operación que era 'sending' se sincronizó exitosamente a 'confirmed'
      const itemFinal = await restoredQueue.getItem(sendingKey);
      assert.ok(itemFinal);
      assert.equal(itemFinal.status, 'confirmed');

      // Verificación 4: La operación 'failed_terminal' no fue sincronizada automáticamente
      const itemFailedFinal = await restoredQueue.getItem(failedTerminalKey);
      assert.equal(itemFailedFinal?.status, 'failed_terminal');

      // Verificación 5: En el servidor no hay duplicados para dan-1 y usr-juez-1
      const stateRes = await originalFetch(`${baseUrl}/api/state`, { headers: { Cookie: judgeCookie } });
      const state = await stateRes.json();
      const d1Scores = state.scores.filter((s: any) => s.dancerId === 'dan-1' && s.judgeId === 'usr-juez-1');
      assert.equal(d1Scores.length, 1, 'No debe haber duplicados tras recuperar la operación sending');
      assert.equal(d1Scores[0].finalScore, 8.9);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('16. Claves de idempotencia reutilizadas: responde 409 Conflict ante cambio de contenido o tipo, mantiene idempotencia idéntica y persiste tras reinicio', async () => {
    const judgeCookie = await loginJudge('juez2');
    const reuseKey = `reuse_key_fingerprint_${Date.now()}`;

    // 1. Envío original: dan-2, nota 8.5
    const originalPayload = {
      dancerId: 'dan-2',
      judgeId: 'usr-juez-2',
      judgeName: 'Juez 2 - Musicalidad',
      criteriaScores: withFullRubric({ 'crit-1': 8.5, 'crit-2': 8.5 }),
      penalty: 0,
      totalCriteria: 8.5,
      finalScore: 8.5,
    };

    const res1 = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': reuseKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify(originalPayload),
    });
    assert.equal(res1.status, 200);
    const data1 = await res1.json();
    assert.equal(data1.success, true);
    assert.equal(data1.score.finalScore, 8.5);
    const originalVersion = data1.version;

    // 2. Reintento idéntico (misma clave, mismo contenido) -> HTTP 200 con respuesta en caché
    const resIdentical = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': reuseKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify(originalPayload),
    });
    assert.equal(resIdentical.status, 200);
    const dataIdentical = await resIdentical.json();
    assert.equal(dataIdentical.version, originalVersion, 'Reintento idéntico devuelve respuesta en caché');

    // 3. Reutilización con CONTENIDO MODIFICADO (cambio de nota a 9.5) -> HTTP 409 Conflict
    const mutatedScorePayload = {
      ...originalPayload,
      criteriaScores: withFullRubric({ 'crit-1': 9.5, 'crit-2': 9.5 }),
      totalCriteria: 9.5,
      finalScore: 9.5,
    };
    const resMutatedScore = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': reuseKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify(mutatedScorePayload),
    });
    assert.equal(resMutatedScore.status, 409, 'Debe responder 409 Conflict ante contenido de notas modificado');
    const errDataScore = await resMutatedScore.json();
    assert.match(errDataScore.error, /Conflicto de idempotencia/i);

    // CRÍTICO (Req 5): Confirmar que la nota original en el servidor NO fue alterada y sigue siendo 8.5
    const stateVerify1Res = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judgeCookie } });
    const stateVerify1 = await stateVerify1Res.json();
    const scoreDan2AfterConflict = stateVerify1.scores.find(
      (s: any) => s.dancerId === 'dan-2' && s.judgeId === 'usr-juez-2'
    );
    assert.ok(scoreDan2AfterConflict, 'El registro original debe permanecer en el servidor');
    assert.equal(scoreDan2AfterConflict.finalScore, 8.5, 'La nota original debe ser exactamente 8.5 y no haberse modificado a 9.5');
    assert.equal(scoreDan2AfterConflict.criteriaScores['crit-1'], 8.5);

    // 4. Reutilización con OTRO PARTICIPANTE (dan-3) -> HTTP 409 Conflict
    const mutatedDancerPayload = {
      ...originalPayload,
      dancerId: 'dan-3',
    };
    const resMutatedDancer = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': reuseKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify(mutatedDancerPayload),
    });
    assert.equal(resMutatedDancer.status, 409, 'Debe responder 409 Conflict ante cambio de participante');

    // Confirmar que dan-3 no recibió calificación espuria
    const stateVerify2Res = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judgeCookie } });
    const stateVerify2 = await stateVerify2Res.json();
    const scoreDan3Spurious = stateVerify2.scores.find(
      (s: any) => s.dancerId === 'dan-3' && s.judgeId === 'usr-juez-2'
    );
    assert.equal(scoreDan3Spurious, undefined, 'No debe haberse creado calificación para dan-3');

    // 5. Reutilización con OTRO TIPO DE OPERACIÓN (mark_absent) -> HTTP 409 Conflict
    const resMutatedType = await fetch(`${baseUrl}/api/scores/absent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': reuseKey,
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        dancerId: 'dan-2',
        judgeId: 'usr-juez-2',
        judgeName: 'Juez 2 - Musicalidad',
        criteriaIds: ['crit-1', 'crit-2'],
      }),
    });
    assert.equal(resMutatedType.status, 409, 'Debe responder 409 Conflict si la clave se reutiliza en otra operación');

    // Confirmar que dan-2 no fue marcado como ausente
    const stateVerify3Res = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judgeCookie } });
    const stateVerify3 = await stateVerify3Res.json();
    const dancer2AfterAbsentConflict = stateVerify3.dancers.find((d: any) => d.id === 'dan-2');
    assert.equal(dancer2AfterAbsentConflict?.didNotShow, undefined, 'dan-2 no debe haber sido marcado como ausente tras 409');

    // 6. Reiniciar el servidor para verificar que el conflicto y la idempotencia sobreviven al reinicio
    await new Promise<void>((resolve) => server.close(() => resolve()));

    const restartedApp = createApp({
      dbPath: tempDbPath,
      isProduction: false,
    });
    server = http.createServer(restartedApp);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const newJudgeCookie = await loginJudge('juez2');

    // a) En el servidor reiniciado: reintento idéntico sigue devolviendo 200 con la versión original
    const resAfterRestartIdentical = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': reuseKey,
        Cookie: newJudgeCookie,
      },
      body: JSON.stringify(originalPayload),
    });
    assert.equal(resAfterRestartIdentical.status, 200);
    const dataAfterRestart = await resAfterRestartIdentical.json();
    assert.equal(dataAfterRestart.version, originalVersion);

    // b) En el servidor reiniciado: reintento modificado sigue respondiendo 409 Conflict sin alterar el registro
    const resAfterRestartConflict = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': reuseKey,
        Cookie: newJudgeCookie,
      },
      body: JSON.stringify(mutatedScorePayload),
    });
    assert.equal(resAfterRestartConflict.status, 409, 'El conflicto de idempotencia debe persistir tras reinicio');

    const stateVerifyPostRestartRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: newJudgeCookie } });
    const stateVerifyPostRestart = await stateVerifyPostRestartRes.json();
    const scoreAfterRestart = stateVerifyPostRestart.scores.find(
      (s: any) => s.dancerId === 'dan-2' && s.judgeId === 'usr-juez-2'
    );
    assert.ok(scoreAfterRestart);
    assert.equal(scoreAfterRestart.finalScore, 8.5, 'La nota original permanece intacta en 8.5 tras reinicio y 409');
  });
});
