import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, ServerDatabaseState } from '../server.ts';
import { computeFileHash } from '../src/server/persistence.ts';
import { hashPassword } from '../src/server/auth.ts';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import { formatScore } from '../src/utils/numberParser.ts';

/**
 * Fase 2B: pruebas adversariales de los P0/P1 confirmados por el REVIEWER.
 *
 * Todas las pruebas HTTP usan un estado de dos criterios para que el conjunto completo
 * quepa en el payload y se pueda distinguir una nota completa de una parcial.
 */

const JUEZ = 'usr-juez-1';
const CRIT_A = 'crit-1';
const CRIT_B = 'crit-2';

function freshState(): ServerDatabaseState {
  return {
    // Escala de 100 puntos: la escala configurable debe funcionar de extremo a extremo.
    competition: { minScore: 0, maxScore: 100 },
    users: [
      { id: 'usr-admin', username: 'admin', name: 'Mesa', role: 'admin', passwordHash: hashPassword('admin') },
      { id: 'usr-super', username: 'super', name: 'Super', role: 'superadmin', passwordHash: hashPassword('super') },
      { id: JUEZ, username: 'juez1', name: 'Juez 1', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('juez1') },
    ],
    categories: [
      {
        id: 'cat-1',
        name: 'Categoría',
        order: 1,
        modalities: [
          { id: 'mod-1', categoryId: 'cat-1', name: 'Modalidad', order: 1, assignedJudgeIds: [JUEZ], roundType: 'final' as const, usesBibNumber: true },
        ],
      },
    ],
    criteria: [
      { id: CRIT_A, name: 'Criterio A', order: 1, active: true },
      { id: CRIT_B, name: 'Criterio B', order: 2, active: true },
    ],
    dancers: [
      { id: 'dan-1', name: 'Participante 1', categoryId: 'cat-1', modalityId: 'mod-1' },
      { id: 'dan-2', name: 'Participante 2', categoryId: 'cat-1', modalityId: 'mod-1' },
    ],
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
    scoreReviewRequests: [
      {
        id: 'rev-1',
        scoreId: 'score-x',
        dancerId: 'dan-1',
        dancerName: 'Participante 1',
        categoryId: 'cat-1',
        modalityId: 'mod-1',
        judgeId: JUEZ,
        judgeName: 'Juez 1',
        reason: 'Revisar nota',
        createdAt: new Date().toISOString(),
        status: 'pending' as const,
      },
    ],
    version: 1,
  };
}

describe('Fase 2B: endurecimiento P0/P1', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let server: http.Server | null = null;
  let tempDbPath = '';
  let baseUrl = '';

  const start = async (state: ServerDatabaseState) => {
    if (server) await stop();
    fs.writeFileSync(tempDbPath, JSON.stringify(state, null, 2), 'utf-8');
    const app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  };

  const stop = async () => {
    if (!server) return;
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  };

  const login = async (username: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: username }),
    });
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const submitScore = async (cookie: string, body: Record<string, unknown>) => {
    const res = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const putJson = async (cookie: string, url: string, body: unknown) => {
    const res = await fetch(`${baseUrl}${url}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const postJson = async (cookie: string, url: string, body: unknown) => {
    const res = await fetch(`${baseUrl}${url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const readState = async () =>
    (await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: await login('admin') } })).json()) as any;

  before(() => {
    initialOfficialDbHash = computeFileHash(officialDbPath);
    tempDbPath = path.join(os.tmpdir(), `test_phase2b_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`);
  });

  after(async () => {
    await stop();
    if (fs.existsSync(tempDbPath)) {
      try {
        fs.unlinkSync(tempDbPath);
      } catch {}
    }
    assert.equal(computeFileHash(officialDbPath), initialOfficialDbHash, 'server_db.json intacto');
  });

  // ---------------------------------------------------------------- P0-3
  describe('P0-3: política única de criterios', () => {
    const invalids: Array<[string, unknown]> = [
      ['valor 9999', { [CRIT_A]: 9999, [CRIT_B]: 8 }],
      ['valor negativo', { [CRIT_A]: -1, [CRIT_B]: 8 }],
      ['tres decimales', { [CRIT_A]: 10.001, [CRIT_B]: 8 }],
      ['NaN (JSON null)', { [CRIT_A]: null, [CRIT_B]: 8 }],
      ['string numérico', { [CRIT_A]: '8', [CRIT_B]: 8 }],
      ['null', null],
      ['array', [8, 9]],
      ['objeto vacío', {}],
      ['falta un criterio activo', { [CRIT_A]: 8 }],
      ['criterio desconocido', { [CRIT_A]: 8, [CRIT_B]: 8, 'crit-9': 8 }],
      ['alias duplicado', { crit1: 8, [CRIT_A]: 8, [CRIT_B]: 9 }],
    ];

    for (const [label, criteriaScores] of invalids) {
      it(`POST /api/scores rechaza ${label}`, async () => {
        await start(freshState());
        const judge = await login('juez1');
        const res = await submitScore(judge, {
          dancerId: 'dan-1',
          judgeId: JUEZ,
          criteriaScores,
          penalty: 0,
          totalCriteria: 8,
          finalScore: 8,
          expectedRevision: 0,
        });
        assert.equal(res.status, 400, JSON.stringify(res.data));
        const state = await readState();
        assert.equal(state.scores.length, 0, 'una nota rechazada no se guarda');
      });
    }

    it('POST /api/scores acepta el conjunto completo', async () => {
      await start(freshState());
      const judge = await login('juez1');
      const res = await submitScore(judge, {
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 90, [CRIT_B]: 100 },
        penalty: 0,
        totalCriteria: 0,
        finalScore: 0,
        expectedRevision: 0,
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      assert.equal(res.data.score.finalScore, 95, 'escala de 100 sin normalización /10');
      assert.deepEqual(res.data.score.criteriaScores, { [CRIT_A]: 90, [CRIT_B]: 100 });
    });

    it('POST /api/scores normaliza alias a ids canónicos', async () => {
      await start(freshState());
      const judge = await login('juez1');
      const res = await submitScore(judge, {
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { crit1: 80, crit2: 90 },
        penalty: 0,
        totalCriteria: 0,
        finalScore: 0,
        expectedRevision: 0,
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      assert.deepEqual(res.data.score.criteriaScores, { [CRIT_A]: 80, [CRIT_B]: 90 });
    });

    it('PUT /api/scores/:id aplica la misma política (9999, parcial)', async () => {
      await start(freshState());
      const judge = await login('juez1');
      const created = await submitScore(judge, {
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 80, [CRIT_B]: 80 },
        penalty: 0,
        totalCriteria: 80,
        finalScore: 80,
        expectedRevision: 0,
      });
      assert.equal(created.status, 200);
      const admin = await login('admin');
      const scoreId = created.data.score.id;

      const big = await putJson(admin, `/api/scores/${scoreId}`, {
        criteriaScores: { [CRIT_A]: 9999, [CRIT_B]: 80 },
        reason: 'corrección de prueba',
      });
      assert.equal(big.status, 400, JSON.stringify(big.data));

      const partial = await putJson(admin, `/api/scores/${scoreId}`, {
        criteriaScores: { [CRIT_A]: 80 },
        reason: 'corrección de prueba',
      });
      assert.equal(partial.status, 400, JSON.stringify(partial.data));

      const ok = await putJson(admin, `/api/scores/${scoreId}`, {
        criteriaScores: { [CRIT_A]: 70, [CRIT_B]: 90 },
        reason: 'corrección válida',
      });
      assert.equal(ok.status, 200, JSON.stringify(ok.data));
      assert.equal(ok.data.score.finalScore, 80);
    });

    it('la corrección administrativa directa usa la misma política', async () => {
      await start(freshState());
      const admin = await login('admin');
      const bad = await postJson(admin, '/api/scores/administrative-correction', {
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 9999, [CRIT_B]: 80 },
        reason: 'intento',
      });
      assert.equal(bad.status, 400, JSON.stringify(bad.data));

      const partial = await postJson(admin, '/api/scores/administrative-correction', {
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 80 },
        reason: 'intento',
      });
      assert.equal(partial.status, 400, JSON.stringify(partial.data));

      const ok = await postJson(admin, '/api/scores/administrative-correction', {
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 60, [CRIT_B]: 80 },
        reason: 'corrección válida',
      });
      assert.equal(ok.status, 200, JSON.stringify(ok.data));
      assert.equal(ok.data.score.finalScore, 70);
    });
  });

  // ---------------------------------------------------------------- P1-6
  describe('P1-6: escala configurable', () => {
    it('rechaza maxScore 1000, negativo y par incoherente', async () => {
      await start(freshState());
      const admin = await login('admin');
      assert.equal((await putJson(admin, '/api/competition', { maxScore: 1000 })).status, 400);
      assert.equal((await putJson(admin, '/api/competition', { maxScore: -5 })).status, 400);
      assert.equal((await putJson(admin, '/api/competition', { minScore: 50, maxScore: 40 })).status, 400);
      assert.equal((await putJson(admin, '/api/competition', { maxScore: Number.NaN })).status, 400);
    });

    it('acepta una escala de 100 puntos coherente', async () => {
      await start(freshState());
      const admin = await login('admin');
      const res = await putJson(admin, '/api/competition', { minScore: 40, maxScore: 100 });
      assert.equal(res.status, 200, JSON.stringify(res.data));
    });
  });

  // ---------------------------------------------------------------- REG-02
  describe('REG-02: additionalMedalists', () => {
    it('rechaza valores que el motor no puede procesar', async () => {
      await start(freshState());
      const admin = await login('admin');
      const base = freshState().categories;
      for (const value of [-1, 2.5, 50, '3']) {
        const res = await putJson(admin, '/api/categories', {
          categories: base.map((c) => ({ ...c, additionalMedalists: value })),
        });
        assert.equal(res.status, 400, `additionalMedalists=${String(value)} debe rechazarse`);
      }
    });

    it('acepta el rango canónico', async () => {
      await start(freshState());
      const admin = await login('admin');
      const res = await putJson(admin, '/api/categories', {
        categories: freshState().categories.map((c) => ({ ...c, additionalMedalists: 5 })),
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
    });
  });

  // ---------------------------------------------------------------- F-01/F-08
  describe('F-01/F-08: concurrencia en ausencias', () => {
    const baseScore = {
      dancerId: 'dan-1',
      judgeId: JUEZ,
      criteriaScores: { [CRIT_A]: 80, [CRIT_B]: 90 },
      penalty: 0,
      totalCriteria: 85,
      finalScore: 85,
    };

    it('rechaza con 409 una ausencia sin expectedRevision cuando ya hay nota', async () => {
      await start(freshState());
      const judge = await login('juez1');
      assert.equal((await submitScore(judge, { ...baseScore, expectedRevision: 0 })).status, 200);

      const res = await postJson(judge, '/api/scores/absent', { dancerId: 'dan-1', criteriaIds: [] });
      assert.equal(res.status, 409, JSON.stringify(res.data));
      const state = await readState();
      assert.equal(state.scores[0].finalScore, 85, 'la nota vigente no se sobrescribe');
    });

    it('rechaza con 400 un expectedRevision de tipo inválido', async () => {
      await start(freshState());
      const judge = await login('juez1');
      await submitScore(judge, { ...baseScore, expectedRevision: 0 });
      const res = await postJson(judge, '/api/scores/absent', {
        dancerId: 'dan-1',
        criteriaIds: [],
        expectedRevision: { nope: true },
      });
      assert.equal(res.status, 400);
    });

    it('acepta la ausencia con la revisión vigente', async () => {
      await start(freshState());
      const judge = await login('juez1');
      const created = await submitScore(judge, { ...baseScore, expectedRevision: 0 });
      const res = await postJson(judge, '/api/scores/absent', {
        dancerId: 'dan-1',
        criteriaIds: [],
        expectedRevision: created.data.score.revision,
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      assert.equal(res.data.score.didNotShow, true);
    });

    it('una corrección administrativa no se pisa ni con la revisión vieja', async () => {
      await start(freshState());
      const judge = await login('juez1');
      const created = await submitScore(judge, { ...baseScore, expectedRevision: 0 });
      const admin = await login('admin');
      const corrected = await postJson(admin, '/api/scores/administrative-correction', {
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 95, [CRIT_B]: 95 },
        reason: 'corrección de mesa',
      });
      assert.equal(corrected.status, 200);

      const stale = await postJson(judge, '/api/scores/absent', {
        dancerId: 'dan-1',
        criteriaIds: [],
        expectedRevision: created.data.score.revision,
      });
      assert.equal(stale.status, 409);
      const state = await readState();
      assert.equal(state.scores[0].finalScore, 95, 'la corrección sigue vigente');
    });
  });

  // ---------------------------------------------------------------- NEW-02
  describe('NEW-02: id de la nota', () => {
    it('ignora el id del cliente y conserva el de la nota existente', async () => {
      await start(freshState());
      const judge = await login('juez1');
      const first = await submitScore(judge, {
        id: 'id-inventado-por-el-cliente',
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 80, [CRIT_B]: 80 },
        penalty: 0,
        totalCriteria: 80,
        finalScore: 80,
        expectedRevision: 0,
      });
      assert.equal(first.status, 200);
      assert.notEqual(first.data.score.id, 'id-inventado-por-el-cliente');

      const second = await submitScore(judge, {
        id: 'otro-id',
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 90, [CRIT_B]: 90 },
        penalty: 0,
        totalCriteria: 90,
        finalScore: 90,
        expectedRevision: 1,
      });
      assert.equal(second.status, 200);
      assert.equal(second.data.score.id, first.data.score.id, 'la actualización conserva el id');

      const state = await readState();
      assert.equal(state.scores.length, 1);
    });
  });

  // ---------------------------------------------------------------- NEW-01/NEW-03
  describe('NEW-01/NEW-03: administración de usuarios', () => {
    it('rechaza eliminar el último superadministrador sin mutar el estado', async () => {
      await start(freshState());
      const superCookie = await login('super');
      const state = await readState();
      const withoutSuper = state.users.filter((u: any) => u.role !== 'superadmin');
      const res = await putJson(superCookie, '/api/users', { users: withoutSuper });
      assert.equal(res.status, 400, JSON.stringify(res.data));

      const after = await readState();
      assert.ok(after.users.some((u: any) => u.role === 'superadmin'));
    });

    it('rechaza degradar su propia cuenta si no queda otro superadmin', async () => {
      await start(freshState());
      const superCookie = await login('super');
      const state = await readState();
      const demoted = state.users.map((u: any) =>
        u.role === 'superadmin' ? { ...u, role: 'admin' } : u
      );
      const res = await putJson(superCookie, '/api/users', { users: demoted });
      assert.equal(res.status, 400);
    });

    it('rechaza roles fuera de la lista canónica', async () => {
      await start(freshState());
      const superCookie = await login('super');
      const state = await readState();
      const res = await putJson(superCookie, '/api/users', {
        users: [...state.users, { id: 'usr-x', username: 'x', name: 'X', role: 'owner' }],
      });
      assert.equal(res.status, 400, JSON.stringify(res.data));
    });

    it('acepta sustituir el superadmin por otro válido', async () => {
      await start(freshState());
      const superCookie = await login('super');
      const state = await readState();
      const users = state.users.map((u: any) =>
        u.role === 'superadmin' ? { ...u, username: 'super2', name: 'Super 2' } : u
      );
      const res = await putJson(superCookie, '/api/users', { users });
      assert.equal(res.status, 200, JSON.stringify(res.data));
    });
  });

  // ---------------------------------------------------------------- F-06
  describe('F-06: doble resolución de revisión', () => {
    it('la segunda resolución se rechaza sin sobrescribir la primera', async () => {
      await start(freshState());
      const admin = await login('admin');
      const first = await postJson(admin, '/api/scores/review-requests/rev-1/resolve', {
        status: 'approved',
        resolutionNotes: 'primera',
      });
      assert.equal(first.status, 200, JSON.stringify(first.data));

      const second = await postJson(admin, '/api/scores/review-requests/rev-1/resolve', {
        status: 'rejected',
        resolutionNotes: 'segunda',
      });
      assert.equal(second.status, 409, JSON.stringify(second.data));

      const state = await readState();
      assert.equal(state.scoreReviewRequests[0].status, 'approved');
    });
  });

  // ---------------------------------------------------------------- P0-4
  describe('P0-4: restauración validada', () => {
    const restore = async (payload: unknown) => {
      const admin = await login('super');
      return postJson(admin, '/api/admin/restore', payload);
    };

    it('rechaza roles inválidos en el respaldo', async () => {
      await start(freshState());
      const state = freshState();
      const res = await restore({
        ...state,
        users: [{ id: 'u1', username: 'u1', name: 'U1', role: 'owner' }],
      });
      assert.equal(res.status, 400);
    });

    it('rechaza credenciales forjadas', async () => {
      await start(freshState());
      const res = await restore({
        ...freshState(),
        users: [{ id: 'u1', username: 'u1', name: 'U1', role: 'superadmin', passwordHash: 'forjado' }],
      });
      assert.equal(res.status, 400);
    });

    it('rechaza criterios duplicados por alias', async () => {
      await start(freshState());
      const res = await restore({
        ...freshState(),
        criteria: [
          { id: 'crit-1', name: 'A', order: 1, active: true },
          { id: 'crit1', name: 'A bis', order: 2, active: true },
        ],
      });
      assert.equal(res.status, 400);
    });

    it('rechaza notas con finalScore fuera de escala o criterios inválidos', async () => {
      await start(freshState());
      const state = freshState();
      const badScore = {
        id: 'score-1',
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 80, [CRIT_B]: 80 },
        penalty: 0,
        totalCriteria: 80,
        finalScore: 999,
        timestamp: new Date().toISOString(),
        confirmed: true,
        revision: 1,
      };
      assert.equal((await restore({ ...state, scores: [badScore] })).status, 400);

      const badCriteria = { ...badScore, finalScore: 80, criteriaScores: { [CRIT_A]: 9999, [CRIT_B]: 80 } };
      assert.equal((await restore({ ...state, scores: [badCriteria] })).status, 400);

      const badRevision = { ...badScore, finalScore: 80, revision: 1.5 };
      assert.equal((await restore({ ...state, scores: [badRevision] })).status, 400);
    });

    it('rechaza paneles con jueces inexistentes y escala inválida', async () => {
      await start(freshState());
      const state = freshState();
      const badPanel = {
        ...state,
        categories: state.categories.map((c) => ({
          ...c,
          modalities: c.modalities.map((m) => ({ ...m, assignedJudgeIds: ['usr-fantasma'] })),
        })),
      };
      assert.equal((await restore(badPanel)).status, 400);

      const badScale = { ...state, competition: { minScore: 50, maxScore: 10 } };
      assert.equal((await restore(badScale)).status, 400);
    });

    it('acepta una penalización válida dentro del override de la modalidad', async () => {
      await start(freshState());
      const state = freshState();
      const { users: _omitUsers, ...stateWithoutUsers } = state;
      const payload = {
        ...stateWithoutUsers,
        categories: state.categories.map((c) => ({
          ...c,
          modalities: c.modalities.map((m) => ({ ...m, maxPenalty: 5 })),
        })),
        scores: [
          {
            id: 'score-r1',
            dancerId: 'dan-1',
            judgeId: JUEZ,
            criteriaScores: { [CRIT_A]: 80, [CRIT_B]: 80 },
            penalty: 4,
            totalCriteria: 80,
            finalScore: 76,
            timestamp: new Date().toISOString(),
            confirmed: true,
            revision: 1,
          },
        ],
      };
      const res = await restore(payload);
      assert.equal(res.status, 200, JSON.stringify(res.data));
    });

    it('un respaldo rechazado no altera el estado vigente', async () => {
      await start(freshState());
      const admin = await login('admin');
      const before = await readState();
      await restore({
        ...freshState(),
        users: [{ id: 'u1', username: 'u1', name: 'U1', role: 'owner' }],
      });
      const after = await readState();
      assert.deepEqual(after.categories, before.categories);
      assert.deepEqual(after.users, before.users);
      assert.equal(after.version, before.version);
      assert.ok(admin);
    });
  });

  // ---------------------------------------------------------------- REG-01 / P1-13
  describe('REG-01/P1-13: escala y redondeo', () => {
    it('calculateRoundResults respeta una escala de 100 sin dividir entre 10', () => {
      const summary = calculateRoundResults({
        category: { id: 'cat-1', name: 'Cat', order: 1, modalities: [] } as any,
        modality: {
          id: 'mod-1',
          name: 'Mod',
          assignedJudgeIds: ['j1'],
          aggregationMethod: 'average',
        } as any,
        dancers: [{ id: 'dan-1', name: 'D1', categoryId: 'cat-1', modalityId: 'mod-1' } as any],
        scores: [
          {
            id: 's1',
            dancerId: 'dan-1',
            judgeId: 'j1',
            judgeName: 'J1',
            criteriaScores: { [CRIT_A]: 95, [CRIT_B]: 95 },
            penalty: 0,
            totalCriteria: 95,
            finalScore: 95,
            timestamp: new Date().toISOString(),
            confirmed: true,
            revision: 1,
          } as any,
        ],
        competition: { minScore: 0, maxScore: 100 },
      });
      assert.equal(summary.rankedResults[0].finalNetScore, 95);
      assert.equal(summary.rankedResults[0].judgeScores[0].criteriaTotal, 95);
      assert.equal(summary.rankedResults[0].judgeScores[0].netScore, 95);
    });

    it('REG-03: el podio usa la misma regla de dorsal que el resto de la app', () => {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/PodiumView.tsx'),
        'utf-8'
      );
      assert.match(source, /isBibNumberEnabled\(/, 'debe usar el helper canónico');
      assert.ok(!source.includes('const isSalsaMode'), 'no debe deducir el modo por el nombre de la categoría');
      assert.ok(
        !source.includes("localStorage.getItem('danza_show_dorsal')"),
        'no debe leer una preferencia local distinta de la configuración de la competencia'
      );
    });

    it('formatScore comparte la política de roundToPrecision', () => {      assert.equal(formatScore(9.995), '10.00');
      assert.equal(formatScore(9.994), '9.99');
      assert.equal(formatScore(9.996), '10.00');
      assert.equal(formatScore(Number.NaN), '0.00');
      assert.equal(formatScore(Number.POSITIVE_INFINITY), '0.00');
    });
  });
});
