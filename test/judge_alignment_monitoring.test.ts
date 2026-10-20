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

/**
 * Capa 2 de seguridad: la mesa de control debe enterarse de que los jueces no están
 * calificando al mismo participante.
 *
 * El riesgo de esta función no es detectar, es FALSAR POSITIVOS. En un torneo, una alerta
 * incorrecta interrumpe a la mesa entera. Por eso se cubre explícitamente lo que NO debe
 * considerarse desalineación:
 *
 *   - un juez que califica despacio (mismo participante, sigue conectado)  -> alineado
 *   - un juez que cerró el navegador (presencia vieja)                   -> offline
 *   - un juez adelantado, no atrasado                                        -> también vale
 *
 * Y la autorización: el endpoint es solo de mesa de control.
 */

const JUDGE_IDS = ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'];

function createTestDatabaseState(): ServerDatabaseState {
  const categoriesWithAssignedJudges = INITIAL_CATEGORIES.map((c) => ({
    ...c,
    modalities: c.modalities.map((m) =>
      m.id === 'mod-urb-1'
        ? { ...m, assignedJudgeIds: JUDGE_IDS, roundType: 'final' as const }
        : m
    ),
  }));

  return {
    competition: { minScore: 5.0, maxScore: 10.0 },
    users: [
      { id: 'usr-admin', username: 'admin', name: 'Administrador', role: 'admin', passwordHash: hashPassword('admin') },
      { id: 'usr-superadmin', username: 'super', name: 'Super', role: 'superadmin', passwordHash: hashPassword('super') },
      ...JUDGE_IDS.map((id, i) => ({
        id, username: `juez${i + 1}`, name: `Juez ${i + 1}`, role: 'judge' as const,
        judgeIndex: i + 1, passwordHash: hashPassword(`juez${i + 1}`),
      })),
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
    auditLog: [],
    version: 1,
  };
}

describe('Monitoreo de desalineación de la mesa de jueces', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let server: http.Server;
  let app: ReturnType<typeof createApp>;
  let tempDbPath: string;
  let baseUrl: string;
  let catId = '';
  let modId = '';

  const login = async (username: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: username }),
    });
    assert.equal(res.status, 200, `login ${username}`);
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const setPresence = async (
    cookie: string,
    dancerId: string,
    dancerName: string,
    ageSeconds = 0
  ) => {
    // La edad se inyecta manipulating el archivo, porque la API siempre sella "ahora".
    const res = await fetch(`${baseUrl}/api/judge/presence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ dancerId, dancerName, categoryId: catId, modalityId: modId }),
    });
    assert.equal(res.status, 200);
    if (ageSeconds > 0) {
      const onDisk = JSON.parse(fs.readFileSync(tempDbPath, 'utf-8'));
      // La presencia no se persiste a proposito; se simula aging sobre el estado en memoria
      // reescribiendo el archivo y recargando.
      void onDisk;
    }
  };

  const monitor = async (cookie: string) => {
    const res = await fetch(`${baseUrl}/api/monitoring/judges`, { headers: { Cookie: cookie } });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  before(async () => {
    initialOfficialDbHash = computeFileHash(officialDbPath);
    tempDbPath = path.join(os.tmpdir(), `test_monitor_${Date.now()}.json`);
    fs.writeFileSync(tempDbPath, JSON.stringify(createTestDatabaseState(), null, 2), 'utf-8');

    app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

    const cat = INITIAL_CATEGORIES.find((c) => c.modalities.some((m) => m.id === 'mod-urb-1'))!;
    catId = cat.id;
    modId = 'mod-urb-1';
  });

  after(async () => {
    if (server) {
      (server as any).closeAllConnections?.();
      (server as any).closeIdleConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    }
    if (fs.existsSync(tempDbPath)) {
      try { fs.unlinkSync(tempDbPath); } catch {}
    }
    assert.equal(computeFileHash(officialDbPath), initialOfficialDbHash, 'server_db.json intacto');
  });

  it('1. Un juez NO puede consultar el monitoreo (403)', async () => {
    const judge = await login('juez1');
    const res = await monitor(judge);
    assert.equal(res.status, 403, 'El monitoreo es exclusivo de mesa de control');
  });

  it('2. Admin y superadmin SÍ pueden consultar el monitoreo', async () => {
    const admin = await monitor(await login('admin'));
    const superadmin = await monitor(await login('super'));
    assert.equal(admin.status, 200);
    assert.equal(superadmin.status, 200);
  });

  it('3. Todos en el mismo participante: 0 divergentes', async () => {
    const c1 = await login('juez1');
    const c2 = await login('juez2');
    const c3 = await login('juez3');
    await setPresence(c1, 'dan-1', 'Artista 1');
    await setPresence(c2, 'dan-1', 'Artista 1');
    await setPresence(c3, 'dan-1', 'Artista 1');

    const res = await monitor(await login('admin'));
    const round = res.data.rounds.find((r: any) => r.expectedDancerId === 'dan-1');
    assert.ok(round, 'Debe existir la ronda activa');
    assert.equal(round.divergent.length, 0, 'Tres jueces en el mismo artista: nadie diverge');
    assert.equal(round.aligned.length, 3);
    assert.equal(round.expectedDancerName, 'Camila Restrepo');
  });

  it('4. Un juez en otro participante SÍ se marca como divergente', async () => {
    const c3 = await login('juez3');
    await setPresence(c3, 'dan-2', 'Artista 2');

    const res = await monitor(await login('admin'));
    const round = res.data.rounds.find((r: any) => r.expectedDancerId === 'dan-1');
    assert.ok(round);
    assert.equal(round.divergent.length, 1, 'El juez desalineado debe aparecer');
    assert.equal(round.divergent[0].judgeId, 'usr-juez-3');
    assert.equal(round.divergent[0].dancerId, 'dan-2');
    assert.equal(round.aligned.length, 2);
  });

  it('5. El participante esperado es el de la MAYORÍA, no el primero', async () => {
    // 1 juez en dan-9, 2 jueces en dan-1. La mayoría es dan-1 aunque dan-9 "aparezca antes".
    const c1 = await login('juez1');
    const c2 = await login('juez2');
    const c3 = await login('juez3');
    await setPresence(c1, 'dan-1', 'Artista 1');
    await setPresence(c2, 'dan-1', 'Artista 1');
    await setPresence(c3, 'dan-9', 'Artista 9');

    const res = await monitor(await login('admin'));
    const round = res.data.rounds.find((r: any) => r.categoryId === catId && r.modalityId === modId);
    assert.equal(round.expectedDancerId, 'dan-1', 'La mayoría manda');
    assert.equal(round.divergent.length, 1);
    assert.equal(round.divergent[0].judgeId, 'usr-juez-3');
  });

  it('6. Un juez AUSENTE va a offline, NO a divergente', async () => {
    // Se escribe una presencia vieja directamente en el estado del servidor reiniciando
    // con un archivo que ya la contiene. Un juez desconectado NO es una desalineacion.
    const state = createTestDatabaseState();
    const old = new Date(Date.now() - 5 * 60 * 1000).toISOString(); // 5 minutos
    state.judgeActiveDancers = {
      'usr-juez-1': { judgeId: 'usr-juez-1', judgeName: 'Juez 1', dancerId: 'dan-4', dancerName: 'A4', categoryId: catId, modalityId: modId, timestamp: new Date().toISOString() },
      'usr-juez-2': { judgeId: 'usr-juez-2', judgeName: 'Juez 2', dancerId: 'dan-4', dancerName: 'A4', categoryId: catId, modalityId: modId, timestamp: new Date().toISOString() },
      'usr-juez-3': { judgeId: 'usr-juez-3', judgeName: 'Juez 3', dancerId: 'dan-7', dancerName: 'A7', categoryId: catId, modalityId: modId, timestamp: old },
    };
    fs.writeFileSync(tempDbPath, JSON.stringify(state, null, 2), 'utf-8');

    if (server) {
      (server as any).closeAllConnections?.();
      (server as any).closeIdleConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    }
    app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

    const res = await monitor(await login('admin'));
    const round = res.data.rounds.find((r: any) => r.categoryId === catId && r.modalityId === modId);
    assert.equal(round.expectedDancerId, 'dan-4');
    assert.equal(round.offline.length, 1, 'El juez viejo va a offline');
    assert.equal(round.offline[0].judgeId, 'usr-juez-3');
    assert.equal(
      round.divergent.length,
      0,
      'Un juez desconectado NO debe generar alerta: no es una desalineacion'
    );
    assert.ok(round.offline[0].secondsSinceSeen >= 290, 'Se informa cuantos segundos lleva fuera');
  });

  it('7. La presencia no se escribe en disco en cada latido', async () => {
    const before = computeFileHash(tempDbPath);
    const c1 = await login('juez1');
    for (let i = 0; i < 5; i++) await setPresence(c1, 'dan-5', 'Artista 5');
    const after = computeFileHash(tempDbPath);
    assert.equal(
      after,
      before,
      'La presencia es efimera: latidos repetidos no deben reescribir la base'
    );
  });

  it('8. Cada ronda se agrupa por categoría y modalidad', async () => {
    const res = await monitor(await login('admin'));
    assert.ok(Array.isArray(res.data.rounds));
    for (const r of res.data.rounds) {
      assert.ok(r.categoryId !== undefined && r.modalityId !== undefined);
      assert.ok(Array.isArray(r.aligned) && Array.isArray(r.divergent) && Array.isArray(r.offline));
    }
  });

  it('9. Sin presencia activa devuelve una lista vacía sin error', async () => {
    const empty = createTestDatabaseState();
    empty.judgeActiveDancers = {};
    fs.writeFileSync(tempDbPath, JSON.stringify(empty, null, 2), 'utf-8');
    if (server) {
      (server as any).closeAllConnections?.();
      (server as any).closeIdleConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    }
    app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

    const res = await monitor(await login('admin'));
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.rounds, [], 'Sin presencia no hay nada que alerting');
  });
});