import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, ServerDatabaseState } from '../server.ts';
import { computeFileHash } from '../src/server/persistence.ts';
import { INITIAL_CATEGORIES, INITIAL_CRITERIA, INITIAL_DANCERS } from '../src/types/scoring.ts';
import { hashPassword } from '../src/server/auth.ts';
import { ApiService, ScoreConflictError } from '../src/services/api.ts';
import { SyncQueue, isRejectedByConcurrency } from '../src/services/syncQueue.ts';
import { IndexedDbQueueStorage } from '../src/services/storage.ts';
import {
  CompatibleIndexedDBRegistry,
  createCompatibleIndexedDB,
} from './helpers/compatibleIndexedDb.ts';

/**
 * Conflicto de concurrencia (409) en el lado del cliente: la nota rechazada NO puede
 * quedar por encima de la versión vigente del servidor.
 *
 * El servidor devuelve 409 y no toca nada, pero en el cliente el ítem de la cola quedaba
 * en `failed_terminal` y se seguía fusionando sobre el estado remoto en cada sondeo. Como la
 * clave de idempotencia rechazada nunca llega a `processedOperations` (el 409 no la
 * registra), el emparejamiento por `idempotencyKey` tampoco encontraba su nota y el
 * fallback por (participante, juez) la colocaba encima de la corrección de la mesa de
 * control. El juez que acababa de pulsar "descartar mi cambio" seguía viendo su nota.
 *
 * Estos casos fijan el comportamiento correcto:
 *  - la fusión respeta la versión vigente del servidor tras un 409;
 *  - la carga de la cola al arrancar tampoco resucita la nota rechazada;
 *  - descartar el cambio la retira de la cola durable y deja el estado local coherente;
 *  - las capturas `pending` legítimas y los rechazos terminales que NO son de concurrencia
 *    siguen fusionándose como antes.
 */

function createTestDatabaseState(): ServerDatabaseState {
  const categoriesWithAssignedJudges = INITIAL_CATEGORIES.map((c) => ({
    ...c,
    modalities: c.modalities.map((m) =>
      m.id === 'mod-urb-1'
        ? { ...m, assignedJudgeIds: ['usr-juez-1'], roundType: 'final' as const }
        : m
    ),
  }));

  return {
    competition: { minScore: 5.0, maxScore: 10.0 },
    users: [
      { id: 'usr-admin', username: 'admin', name: 'Administrador', role: 'admin', passwordHash: hashPassword('admin') },
      { id: 'usr-superadmin', username: 'superadmin', name: 'Super Admin', role: 'superadmin', passwordHash: hashPassword('superadmin') },
      { id: 'usr-juez-1', username: 'juez1', name: 'Juez 1 - Técnica', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('juez1') },
    ],
    categories: categoriesWithAssignedJudges,
    criteria: INITIAL_CRITERIA,
    dancers: INITIAL_DANCERS,
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    version: 1,
  };
}

describe('Conflicto 409: la nota rechazada no pisa la versión vigente del servidor', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let server: http.Server;
  let tempDbPath: string;
  let baseUrl: string;

  /** Registro de IndexedDB compartido: permite simular recargas de página reales. */
  const idbRegistry = new CompatibleIndexedDBRegistry();
  const originalIndexedDB = (globalThis as any).indexedDB;
  const originalFetch = globalThis.fetch;

  /** Cookie que inyecta el fetch globalizado (la que usa ApiService). */
  let sessionCookie = '';
  /** Simula la caída de red para probar el camino offline de la cola. */
  let offline = false;

  const JUDGE_ID = 'usr-juez-1';
  const JUDGE_NAME = 'Juez 1 - Técnica';

  before(async () => {
    initialOfficialDbHash = computeFileHash(officialDbPath);

    tempDbPath = path.join(
      os.tmpdir(),
      `test_conflict_discard_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
    fs.writeFileSync(tempDbPath, JSON.stringify(createTestDatabaseState(), null, 2), 'utf-8');

    const app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as any;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    (globalThis as any).indexedDB = createCompatibleIndexedDB(idbRegistry);

    globalThis.fetch = (async (input: any, init: any = {}) => {
      if (offline) {
        throw new TypeError('Failed to fetch: Network is offline');
      }
      const url = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : input;
      const headers = new Headers(init.headers || {});
      if (sessionCookie) headers.set('Cookie', sessionCookie);
      return originalFetch(url, { ...init, headers });
    }) as typeof fetch;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    (globalThis as any).indexedDB = originalIndexedDB;

    if (server) {
      // Sin esto, las conexiones keep-alive de undici dejan el proceso colgado.
      (server as any).closeAllConnections?.();
      (server as any).closeIdleConnections?.();
      server.unref?.();
      server.close();
    }
    if (fs.existsSync(tempDbPath)) {
      try {
        fs.unlinkSync(tempDbPath);
      } catch {}
    }
    // La base oficial nunca debe haber sido tocada por esta suite.
    assert.equal(
      computeFileHash(officialDbPath),
      initialOfficialDbHash,
      'server_db.json oficial no debe modificarse'
    );
    await new Promise((r) => setTimeout(r, 50));
  });

  const login = async (username: string): Promise<string> => {
    const res = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: username }),
    });
    const cookie = res.headers.get('set-cookie')?.split(';')[0] || '';
    assert.ok(cookie, `Debe iniciar sesión ${username}`);
    return cookie;
  };

  const postScore = async (
    cookie: string,
    body: Record<string, unknown>,
    idempotencyKey: string
  ) => {
    const res = await originalFetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'X-Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const serverStateFor = async (cookie: string, dancerId: string) => {
    const res = await originalFetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } });
    const state = await res.json();
    return state.scores.find(
      (s: any) => s.dancerId === dancerId && s.judgeId === JUDGE_ID
    );
  };

  const clientScoreFor = (client: ApiService, dancerId: string) =>
    client.getState().scores.find((s) => s.dancerId === dancerId && s.judgeId === JUDGE_ID) || null;

  /** Cliente del juez con cola durable (IndexedDB) sobre una base concreta. */
  const createJudgeClient = (dbName: string) => {
    const storage = new IndexedDbQueueStorage(dbName, 'sync_queue');
    const queue = new SyncQueue(storage);
    const client = new ApiService();
    client.setSyncQueue(queue);
    return { client, queue, storage };
  };

  // P0-3: el servidor exige la rúbrica activa completa; la escala es la de INITIAL_CRITERIA.
  const uniformCriteria = (value: number) =>
    Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, value])) as Record<string, number>;

  /**
   * Deja el escenario completo de la carrera: el juez tiene una nota en revisión 1 y la
   * mesa de control la corrige a revisión 2 mientras el cliente sigue con la copia vieja.
   * Devuelve la cookie del juez, la del admin y la clave de la operación rechazada.
   *
   * Cada caso usa un participante distinto para que los escenarios no se contaminen entre
   * sí: la nota corregida de una prueba anterior sería, para la siguiente, una corrección
   * administrativa viva.
   */
  let dancerCounter = 0;
  const nextDancerId = () => `dan-${++dancerCounter}`;

  const arrangeAdminCorrectionRace = async (suffix: string) => {
    const judge = await login('juez1');
    const admin = await login('admin');
    const dancerId = nextDancerId();

    // 1. El juez califica a ese participante (revisión 1).
    const seeded = await postScore(
      judge,
      {
        dancerId,
        criteriaScores: uniformCriteria(7),
        penalty: 0,
        totalCriteria: 7,
        finalScore: 7,
        expectedRevision: 0,
      },
      `seed_score_${suffix}`
    );
    assert.equal(seeded.status, 200, 'La calificación inicial del juez debe aceptarse');
    assert.equal(seeded.data.score.revision, 1);

    // 2. El cliente del juez carga el estado: tiene la revisión 1.
    sessionCookie = judge;
    const dbName = `test_conflict_${suffix}`;
    const { client, queue, storage } = createJudgeClient(dbName);
    await client.fetchRemoteState();
    assert.equal(clientScoreFor(client, dancerId)?.revision, 1, 'El cliente parte de la revisión 1');

    // 3. La mesa de control corrige la nota (revisión 2). El cliente ya quedó atrás.
    const correction = await originalFetch(`${baseUrl}/api/scores/${seeded.data.score.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({
        criteriaScores: uniformCriteria(6),
        penalty: 0,
        totalCriteria: 6,
        finalScore: 6,
        administrativeCorrectionReason: 'Corrección de mesa de control: doble deduction.',
      }),
    });
    assert.equal(correction.status, 200, 'El admin debe poder corregir la nota');
    assert.equal((await correction.json()).score.revision, 2);

    const rejectedKey = `rejected_score_${suffix}`;
    return { judge, admin, dancerId, client, queue, storage, dbName, rejectedKey };
  };

  it('1. Tras un 409, un fetchRemoteState NO deja la nota rechazada por encima de la del servidor', async () => {
    const { judge, dancerId, client, queue, storage, rejectedKey } = await arrangeAdminCorrectionRace('a');

    try {
      sessionCookie = judge;

      // El juez guarda sobre su copia obsoleta: el servidor responde 409.
      let thrown: ScoreConflictError | null = null;
      try {
        await client.submitScore({
          dancerId,
          judgeId: JUDGE_ID,
          judgeName: JUDGE_NAME,
          criteriaScores: uniformCriteria(9.5),
          penalty: 0,
          penaltyReason: undefined,
          totalCriteria: 9.5,
          finalScore: 9.5,
          idempotencyKey: rejectedKey,
        });
      } catch (err: any) {
        thrown = err;
      }

      assert.ok(thrown instanceof ScoreConflictError, 'El 409 debe llegar como conflicto tipado');
      assert.equal(thrown!.conflict.scope, 'score_revision');
      assert.equal(thrown!.conflict.currentRevision, 2);
      assert.equal(thrown!.conflict.currentScore?.finalScore, 6);

      // El ítem queda en la cola durable marcado como rechazado POR CONCURRENCIA.
      const item = await queue.getItem(rejectedKey);
      assert.ok(item, 'El ítem rechazado debe seguir en la cola durable');
      assert.equal(item!.status, 'failed_terminal');
      assert.ok(isRejectedByConcurrency(item!), 'El 409 debe quedar identificado como conflicto');
      assert.equal(item!.conflict?.currentRevision, 2);
      assert.equal(item!.conflict?.dancerId, dancerId);

      // El estado local todavía muestra la nota rechazada, señalizada como rechazada:
      // el juez tiene que ver que su guardado no prosperó.
      const rejected = clientScoreFor(client, dancerId);
      assert.equal(rejected?.finalScore, 9.5);
      assert.equal(rejected?.syncStatus, 'failed_terminal');

      // --- El defecto: este fetchRemoteState es el que se ejecuta en cada sondeo ---
      await client.fetchRemoteState();

      const afterPoll = clientScoreFor(client, dancerId);
      assert.ok(afterPoll, 'La nota vigente del servidor debe seguir presente');
      assert.equal(
        afterPoll!.finalScore,
        6,
        'La corrección de la mesa de control debe quedar por encima de la nota rechazada'
      );
      assert.equal(afterPoll!.criteriaScores['crit-1'], 6);
      assert.equal(afterPoll!.revision, 2);
      assert.equal(afterPoll!.isAdministrativeCorrection, true);
      assert.equal(
        afterPoll!.syncStatus,
        undefined,
        'La versión vigente del servidor no está rechazada: no puede llevar esa marca'
      );

      // Y el servidor nunca recibió la nota rechazada.
      const serverScore = await serverStateFor(judge, dancerId);
      assert.equal(serverScore.finalScore, 6);
      assert.equal(serverScore.revision, 2);
    } finally {
      await storage.close();
    }
  });

  it('2. Al cargar la cola en un arranque nuevo tampoco se resucita la nota rechazada', async () => {
    const { judge, dancerId, client, queue, storage, dbName, rejectedKey } = await arrangeAdminCorrectionRace('b');

    try {
      sessionCookie = judge;
      let thrown: any = null;
      try {
        await client.submitScore({
          dancerId,
          judgeId: JUDGE_ID,
          judgeName: JUDGE_NAME,
          criteriaScores: uniformCriteria(9.5),
          penalty: 0,
          totalCriteria: 9.5,
          finalScore: 9.5,
          idempotencyKey: rejectedKey,
        });
      } catch (err) {
        thrown = err;
      }
      assert.ok(thrown instanceof ScoreConflictError);
      await storage.close();

      // Recarga de página: cliente nuevo sobre el MISMO almacenamiento durable y sin red.
      // `loadAndMergePendingQueue` es lo primero que corre al arrancar, y el ítem
      // rechazado no puede volver a colocar la nota por encima de la del servidor.
      offline = true;
      const reloaded = createJudgeClient(dbName);
      try {
        await reloaded.client.loadAndMergePendingQueue();

        assert.equal(
          clientScoreFor(reloaded.client, dancerId),
          null,
          'La nota rechazada por 409 no debe reaparecer al cargar la cola'
        );

        // Con el servidor de vuelta, lo que se muestra es su versión.
        offline = false;
        await reloaded.client.fetchRemoteState();
        const score = clientScoreFor(reloaded.client, dancerId);
        assert.ok(score, 'Al reconectar debe verse la versión vigente del servidor');
        assert.equal(score!.finalScore, 6);
        assert.equal(score!.revision, 2);
      } finally {
        await reloaded.storage.close();
        offline = false;
      }

      // El ítem sigue ahí: la nota del juez no se pierde, simplemente no manda.
      const item = await queue.getItem(rejectedKey);
      assert.ok(item, 'El ítem rechazado permanece en la cola durable hasta que el juez decida');
    } finally {
      await storage.close();
    }
  });

  it('3. Descartar el cambio deja la versión del servidor en el estado local y retira el ítem', async () => {
    const { judge, dancerId, client, queue, storage, rejectedKey } = await arrangeAdminCorrectionRace('c');

    try {
      sessionCookie = judge;
      try {
        await client.submitScore({
          dancerId,
          judgeId: JUDGE_ID,
          judgeName: JUDGE_NAME,
          criteriaScores: uniformCriteria(9.5),
          penalty: 0,
          totalCriteria: 9.5,
          finalScore: 9.5,
          idempotencyKey: rejectedKey,
        });
        assert.fail('El 409 debía lanzar ScoreConflictError');
      } catch (err: any) {
        assert.ok(err instanceof ScoreConflictError);
      }

      // El juez pulsa "Cargar la versión del servidor y descartar mi cambio".
      const rejectedItem = await queue.getItem(rejectedKey);
      assert.ok(rejectedItem, 'El ítem rechazado debe conservarse antes de descartarlo');
      const rejectedRoundId =
        rejectedItem.payload.submission?.roundId || rejectedItem.payload.roundId;
      const removedKeys = await client.discardRejectedScore(dancerId, JUDGE_ID, rejectedRoundId);

      assert.deepEqual(removedKeys, [rejectedKey], 'Debe retirarse el ítem rechazado de la cola');
      assert.equal(await queue.getItem(rejectedKey), undefined, 'El ítem no debe quedar en la cola');
      assert.equal(
        (await queue.getAll()).length,
        0,
        'La cola durable queda sin operaciones sin confirmar de esta calificación'
      );

      // El estado local muestra la versión vigente del servidor.
      const kept = clientScoreFor(client, dancerId);
      assert.ok(kept, 'Debe quedar la nota del servidor');
      assert.equal(kept!.finalScore, 6);
      assert.equal(kept!.criteriaScores['crit-4'], 6);
      assert.equal(kept!.revision, 2);
      assert.equal(kept!.isAdministrativeCorrection, true);
      assert.equal(kept!.syncStatus, undefined);
      assert.ok(client.isServerReachable());

      // El siguiente ciclo de sondeo tampoco puede resucitarla.
      await client.processSyncQueue();
      await client.fetchRemoteState();
      await client.fetchRemoteState();
      const afterPolls = clientScoreFor(client, dancerId);
      assert.equal(afterPolls!.finalScore, 6, 'La nota descartada no debe reaparecer');
      assert.equal(afterPolls!.revision, 2);

      // Y el servidor conserva su versión.
      const serverScore = await serverStateFor(judge, dancerId);
      assert.equal(serverScore.finalScore, 6);
      assert.equal(serverScore.revision, 2);
    } finally {
      await storage.close();
    }
  });

  it('4. Reemplazar con mi nota se reinscribe sobre la revisión que el juez está viendo', async () => {
    const { judge, dancerId, client, queue, storage, rejectedKey, dbName } =
      await arrangeAdminCorrectionRace('d');

    try {
      sessionCookie = judge;
      let conflict: any = null;
      try {
        await client.submitScore({
          dancerId,
          judgeId: JUDGE_ID,
          judgeName: JUDGE_NAME,
          criteriaScores: uniformCriteria(9.5),
          penalty: 0,
          totalCriteria: 9.5,
          finalScore: 9.5,
          idempotencyKey: rejectedKey,
        });
        assert.fail('El 409 debía lanzar ScoreConflictError');
      } catch (err: any) {
        assert.ok(err instanceof ScoreConflictError);
        conflict = err.conflict;
      }

      // El juez elige defender su nota: se reinscribe sobre la revisión vigente (2).
      const overwriteKey = 'overwrite_score_d';
      await client.submitScore({
        dancerId,
        judgeId: JUDGE_ID,
        judgeName: JUDGE_NAME,
        criteriaScores: uniformCriteria(9.5),
        penalty: 0,
        totalCriteria: 9.5,
        finalScore: 9.5,
        expectedRevision: conflict.currentRevision,
        idempotencyKey: overwriteKey,
      });

      const serverScore = await serverStateFor(judge, dancerId);
      assert.equal(serverScore.finalScore, 9.5, 'La nota del juez debe quedar vigente');
      assert.equal(serverScore.revision, 3, 'La reinscripción avanza la revisión');

      await client.fetchRemoteState();
      const local = clientScoreFor(client, dancerId);
      assert.equal(local!.finalScore, 9.5);
      assert.equal(local!.revision, 3);
      assert.equal(local!.confirmed, true, 'La nota del juez quedó confirmada en el servidor');
      assert.equal(
        local!.isAdministrativeCorrection,
        undefined,
        'Al reinscribir la nota, deja de ser una corrección administrativa'
      );

      // El ítem rechazado fue sustituido por el nuevo, ya confirmado.
      assert.equal(await queue.getItem(rejectedKey), undefined);
      const confirmed = await queue.getItem(overwriteKey);
      assert.equal(confirmed?.status, 'confirmed');

      // Y no queda nada sin confirmar en la cola.
      const pending = (await queue.getAll()).filter((i) => i.status !== 'confirmed');
      assert.equal(pending.length, 0);
    } finally {
      await storage.close();
    }
  });

  it('5. Una captura pending de otro participante se conserva y se sincroniza', async () => {
    const { judge, client, queue, storage } = await arrangeAdminCorrectionRace('e');

    try {
      sessionCookie = judge;

      // Captura offline de otro participante: es una operación pendiente de verdad.
      offline = true;
      const offlineKey = 'pending_score_e';
      await client.submitScore({
        dancerId: 'dan-8',
        judgeId: JUDGE_ID,
        judgeName: JUDGE_NAME,
        criteriaScores: uniformCriteria(8),
        penalty: 0,
        totalCriteria: 8,
        finalScore: 8,
        idempotencyKey: offlineKey,
      });
      offline = false;

      const pendingItem = await queue.getItem(offlineKey);
      assert.equal(pendingItem?.status, 'pending');
      assert.equal(isRejectedByConcurrency(pendingItem!), false);

      // Al fusionar el estado remoto, la captura pendiente sigue ganarle al servidor
      // (el filtro nuevo solo excluye los rechazos por concurrencia).
      await client.fetchRemoteState();
      const localPending = clientScoreFor(client, 'dan-8');
      assert.ok(localPending, 'La captura pendiente no debe perderse al fusionar');
      assert.equal(localPending!.finalScore, 8);
      assert.equal(localPending!.confirmed, false);

      await client.processSyncQueue();
      await client.fetchRemoteState();
      const synced = clientScoreFor(client, 'dan-8');
      assert.equal(synced!.finalScore, 8);
      assert.equal(synced!.confirmed, true);
      assert.equal((await queue.getItem(offlineKey))?.status, 'confirmed');
    } finally {
      await storage.close();
    }
  });

  it('6. Un rechazo terminal que NO es de concurrencia sigue dejando la nota local a la vista', async () => {
    const { judge, client, queue, storage } = await arrangeAdminCorrectionRace('f');

    try {
      sessionCookie = judge;

      // Una penalización rechazada (400) no es un conflicto de versiones: no hay otra
      // versión vigente contra la que queden enfrentadas. El juez debe poder ver y
      // corregir lo que escribió, así que su valor local se conserva.
      const invalidKey = 'invalid_penalty_f';
      await queue.enqueue(
        'submit_score',
        {
          submission: {
            dancerId: 'dan-9',
            judgeId: JUDGE_ID,
            judgeName: JUDGE_NAME,
            criteriaScores: uniformCriteria(5.2),
            penalty: 0.5,
            totalCriteria: 5.2,
            finalScore: 4.7,
            idempotencyKey: invalidKey,
          },
        },
        invalidKey
      );
      await queue.markFailedTerminal(invalidKey, { statusCode: 400, message: 'Penalización rechazada' });

      const item = await queue.getItem(invalidKey);
      assert.equal(item?.status, 'failed_terminal');
      assert.equal(isRejectedByConcurrency(item!), false, 'Un 400 no es un conflicto de versiones');

      await client.fetchRemoteState();
      const local = clientScoreFor(client, 'dan-9');
      assert.ok(local, 'El juez debe seguir viendo su captura rechazada para poder corregirla');
      assert.equal(local!.penalty, 0.5);
      assert.equal(local!.syncStatus, 'failed_terminal');

      // Descartarla sí la retira: la decisión del juez también aplica aquí.
      const removed = await client.discardRejectedScore('dan-9', JUDGE_ID);
      assert.deepEqual(removed, [invalidKey]);
      assert.equal(clientScoreFor(client, 'dan-9'), null);
    } finally {
      await storage.close();
    }
  });

  it('7. Un 409 por nota inexistente en el servidor no deja una nota fantasma', async () => {
    const { judge, client, queue, storage } = await arrangeAdminCorrectionRace('g');

    try {
      sessionCookie = judge;

      // El cliente cree que existe una nota de dan-10 que el servidor nunca vio.
      const ghostKey = 'ghost_score_g';
      try {
        await client.submitScore({
          dancerId: 'dan-10',
          judgeId: JUDGE_ID,
          judgeName: JUDGE_NAME,
          criteriaScores: uniformCriteria(8.5),
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          expectedRevision: 7,
          idempotencyKey: ghostKey,
        });
        assert.fail('Debía rechazarse por conflicto');
      } catch (err: any) {
        assert.ok(err instanceof ScoreConflictError);
        assert.equal(err.conflict.scope, 'score_missing');
      }

      await client.fetchRemoteState();
      assert.equal(
        clientScoreFor(client, 'dan-10'),
        null,
        'Lo que el servidor nunca guardó no debe aparecer como nota vigente'
      );

      const serverScore = await serverStateFor(judge, 'dan-10');
      assert.equal(serverScore, undefined, 'Tampoco debe haberse creado nada en el servidor');
      assert.ok(await queue.getItem(ghostKey), 'El intento queda registrado en la cola del juez');
    } finally {
      await storage.close();
    }
  });
});