/**
 * STEP 3F — FINALIDAD DEL BORRADO DE NOTAS (D8 / ADR-3F-008)
 *
 * Demuestra que NO existe ninguna vía destructiva para notas de una ronda
 * CLOSED o PUBLISHED: el borrado se bloquea con 409 `score_finality` y la nota
 * sobrevive. El mecanismo correcto para un resultado oficializado es la
 * CORRECCIÓN ADMINISTRATIVA (ver `correction_audit_row_present.test.ts`).
 *
 * Invariantes cubiertos:
 *  - F-01 DELETE /api/scores/:id de una nota inexistente → 404.
 *  - F-02 DELETE /api/scores/:id con la ronda en `open` → 200 y la nota desaparece.
 *  - F-03 DELETE /api/scores/:id con la ronda en `scoring` → 200 y la nota desaparece.
 *  - F-04 DELETE /api/scores/:id con la ronda en `closed` → 409 `score_finality`
 *    y la nota SIGUE existiendo.
 *  - F-05 DELETE /api/scores/:id con la ronda en `published` → 409 `score_finality`
 *    y la nota SIGUE existiendo.
 *  - F-06 DELETE /api/scores/:id de una nota legacy cuya ronda NO se puede
 *    resolver → permitido (200) y la nota desaparece.
 *  - F-07 DELETE /api/dancers/:id de un participante con notas en ronda cerrada
 *    → 409 `score_finality` y el participante SIGUE existiendo.
 *  - F-08 DELETE /api/dancers/:id de un participante inexistente → 404.
 *  - F-09 DELETE /api/dancers/:id de un participante SIN notas en ronda cerrada
 *    → permitido (200).
 *  - F-10 El borrado de notas es exclusivo del superadministrador (403 para el resto).
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import type { AppDatabaseState } from '../src/types/scoring.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

// ============================================================================
// FIXTURES
// ============================================================================

function createCleanTestState(): AppDatabaseState {
  const now = new Date().toISOString();
  return {
    schemaVersion: 3,
    version: 1,
    rulesetVersions: [
      {
        id: 'ruleset-mundial-v1',
        rulesetId: 'ruleset-mundial',
        name: 'Reglamento Mundial v1',
        versionNumber: 1,
        status: 'active',
        isLocked: true,
        rubricId: 'rubric-mundial-v1',
        scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.1, 0.5] },
        penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge', maxPenalty: 5 },
        createdAt: now,
      },
    ],
    rubrics: [],
    criteria: [
      { id: 'crit-tecnica', name: 'Técnica', order: 1, active: true },
      { id: 'crit-sabor', name: 'Sabor', order: 2, active: true },
    ],
    penaltyDefinitions: [],
    rounds: [],
    roundSnapshots: {},
    qualifications: {},
    categories: [
      {
        id: 'cat-salsa',
        name: 'Salsa',
        order: 1,
        modalities: [
          {
            id: 'mod-on1',
            categoryId: 'cat-salsa',
            name: 'Pareja On1 / On2',
            rulesetVersionId: 'ruleset-mundial-v1',
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
          } as any,
        ],
      },
    ],
    dancers: [
      { id: 'dan-1', name: 'Dancer One', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '101' },
      { id: 'dan-2', name: 'Dancer Two', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '102' },
      { id: 'dan-3', name: 'Dancer Three', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '103' },
      { id: 'dan-sin-notas', name: 'Dancer Sin Notas', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '104' },
    ],
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin User', active: true },
      { id: 'usr-super', username: 'superadmin', role: 'superadmin', name: 'Super Admin', active: true },
      { id: 'usr-juez-1', username: 'juez1', role: 'judge', name: 'Juez Uno', active: true },
      { id: 'usr-juez-2', username: 'juez2', role: 'judge', name: 'Juez Dos', active: true },
      { id: 'usr-juez-3', username: 'juez3', role: 'judge', name: 'Juez Tres', active: true },
    ],
    scores: [
      /*
       * Nota histórica que apunta a una ronda que ya no existe: su ronda NO es
       * resoluble, así que la puerta de finalidad no puede aplicarse (la nota
       * no compite con ningún resultado oficializado).
       */
      {
        id: 'score-legacy-no-resoluble',
        roundId: 'round-inexistente-legacy',
        dancerId: 'dan-3',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez Uno',
        criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
        totalCriteria: 8,
        penalty: 0,
        finalScore: 8,
        timestamp: now,
        confirmed: true,
        revision: 1,
      },
    ],
    auditLog: [],
    competition: { minScore: 5, maxScore: 10 },
    podiumVotes: [],
    debateMessages: [],
    tieResolutions: {},
    processedOperations: {},
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
  } as unknown as AppDatabaseState;
}

// ============================================================================
// HARNESS HTTP
// ============================================================================

function cleanupTempDb(dbPath: string): void {
  const dir = path.dirname(dbPath);
  const base = path.basename(dbPath, '.json');
  try {
    for (const entry of fs.readdirSync(dir)) {
      if (entry.startsWith(base)) {
        try {
          fs.unlinkSync(path.join(dir, entry));
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }
}

interface Harness {
  server: http.Server;
  baseUrl: string;
  dbPath: string;
  close: () => Promise<void>;
}

async function startHarness(state: AppDatabaseState, label: string): Promise<Harness> {
  const dbPath = path.join(
    os.tmpdir(),
    `danza_3f_finality_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
  );
  fs.writeFileSync(dbPath, JSON.stringify(state, null, 2), 'utf-8');

  const app = createApp({ dbPath, isProduction: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as any;

  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    dbPath,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      cleanupTempDb(dbPath);
    },
  };
}

interface ApiResponse {
  status: number;
  body: any;
}

async function api(
  baseUrl: string,
  cookie: string,
  method: string,
  routePath: string,
  body?: unknown
): Promise<ApiResponse> {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { raw: text };
  }
  return { status: res.status, body: parsed };
}

async function loginCookie(baseUrl: string, username: string, password?: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: password ?? username }),
  });
  assert.equal(res.status, 200, `Login falló para ${username}`);
  return res.headers.get('set-cookie')?.split(';')[0] || '';
}

// ============================================================================
// SUITE
// ============================================================================

describe('STEP 3F: FINALIDAD DEL BORRADO DE NOTAS (closed/published)', () => {
  let h: Harness;
  let adminCookie: string;
  let superCookie: string;
  let judge1Cookie: string;
  let judge2Cookie: string;

  before(async () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'server_db.json debe estar intacto al inicio del test'
    );

    h = await startHarness(createCleanTestState(), 'main');
    adminCookie = await loginCookie(h.baseUrl, 'admin');
    superCookie = await loginCookie(h.baseUrl, 'superadmin', 'super');
    judge1Cookie = await loginCookie(h.baseUrl, 'juez1');
    judge2Cookie = await loginCookie(h.baseUrl, 'juez2');
  });

  after(async () => {
    await h.close();
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json no debe ser modificado por estas pruebas'
    );
  });

  async function createRound(id: string): Promise<any> {
    const res = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds', {
      id,
      name: `Ronda ${id}`,
      modalityId: 'mod-on1',
      type: 'final',
      rulesetVersionId: 'ruleset-mundial-v1',
      qualifyingSlots: 2,
      judgePanel: {
        assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
        quorum: { mode: 'minimum_count', minJudgeCount: 2 },
      },
    });
    assert.equal(res.status, 201, `La creación de la ronda ${id} debe responder 201`);
    return res.body.round;
  }

  async function postScore(
    roundId: string,
    dancerId: string,
    cookie: string,
    tecnica: number,
    sabor: number
  ): Promise<any> {
    const res = await api(h.baseUrl, cookie, 'POST', '/api/scores', {
      roundId,
      dancerId,
      criteriaScores: { 'crit-tecnica': tecnica, 'crit-sabor': sabor },
    });
    assert.equal(res.status, 200, `La nota de ${dancerId} en ${roundId} debe aceptarse`);
    return res.body.score;
  }

  async function stateScores(): Promise<any[]> {
    const res = await api(h.baseUrl, adminCookie, 'GET', '/api/state');
    assert.equal(res.status, 200);
    return res.body.scores as any[];
  }

  async function stateDancers(): Promise<any[]> {
    const res = await api(h.baseUrl, adminCookie, 'GET', '/api/state');
    assert.equal(res.status, 200);
    return res.body.dancers as any[];
  }

  /** Abre la ronda y registra una nota del juez 1 (deja la ronda en `open`). */
  async function openRoundWithScore(id: string, dancerId = 'dan-1'): Promise<string> {
    const opened = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/open`, {});
    assert.equal(opened.status, 200, 'la ronda debe abrirse');
    const score = await postScore(id, dancerId, judge1Cookie, 8, 8);
    return score.id as string;
  }

  /**
   * Cierra formalmente la ronda (quórum satisfecho por los dos jueces del panel).
   * El segundo juez califica al MISMO participante para no generar un empate que
   * exigiría deliberación humana.
   */
  async function closeRound(id: string, dancerId = 'dan-1'): Promise<void> {
    const score2 = await postScore(id, dancerId, judge2Cookie, 8, 8);
    assert.ok(score2);
    const closed = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    assert.equal(closed.status, 200, `la ronda debe cerrarse (respuesta: ${JSON.stringify(closed.body)})`);
  }

  // ==========================================================================
  // F-01 … F-06: borrado de notas
  // ==========================================================================

  it('F-01: DELETE /api/scores/:id de una nota inexistente responde 404', async () => {
    const res = await api(h.baseUrl, superCookie, 'DELETE', '/api/scores/no-existe-esta-nota');
    assert.equal(res.status, 404, 'una nota inexistente debe responderse 404, no 200 vacío');
    assert.match(String(res.body.error), /no existe/i);
  });

  it('F-02: DELETE /api/scores/:id con la ronda en `open` está permitido y la nota desaparece', async () => {
    const id = 'rnd-finality-open';
    await createRound(id);
    const scoreId = await openRoundWithScore(id);
    assert.ok((await stateScores()).some((s) => s.id === scoreId), 'la nota debe existir');

    const res = await api(h.baseUrl, superCookie, 'DELETE', `/api/scores/${scoreId}`);
    assert.equal(res.status, 200, 'en una ronda abierta el borrado está permitido');
    assert.equal(res.body.success, true);
    assert.equal(
      (await stateScores()).some((s) => s.id === scoreId),
      false,
      'la nota debe desaparecer del estado'
    );
  });

  it('F-03: DELETE /api/scores/:id con la ronda en `scoring` está permitido y la nota desaparece', async () => {
    const id = 'rnd-finality-scoring';
    await createRound(id);
    const scoreId = await openRoundWithScore(id);
    // La segunda nota del mismo juez lleva la ronda a `scoring`.
    const second = await postScore(id, 'dan-2', judge1Cookie, 7, 7);
    assert.ok(second);
    const round = (await api(h.baseUrl, adminCookie, 'GET', `/api/rounds/${id}`)).body.round;
    assert.equal(round.status, 'scoring');

    const res = await api(h.baseUrl, superCookie, 'DELETE', `/api/scores/${scoreId}`);
    assert.equal(res.status, 200, 'en una ronda en captura el borrado está permitido');
    assert.equal(
      (await stateScores()).some((s) => s.id === scoreId),
      false,
      'la nota debe desaparecer del estado'
    );
  });

  it('F-04: DELETE /api/scores/:id con la ronda en `closed` responde 409 score_finality y la nota SIGUE existiendo', async () => {
    const id = 'rnd-finality-closed';
    await createRound(id);
    const scoreId = await openRoundWithScore(id);
    await closeRound(id);

    const res = await api(h.baseUrl, superCookie, 'DELETE', `/api/scores/${scoreId}`);
    assert.equal(res.status, 409, 'una ronda cerrada no admite borrado destructivo');
    assert.equal(res.body.conflict.scope, 'score_finality');
    assert.equal(res.body.conflict.roundId, id);
    assert.equal(res.body.conflict.roundStatus, 'closed');
    assert.equal(res.body.conflict.scoreId, scoreId);

    const survivor = (await stateScores()).find((s) => s.id === scoreId);
    assert.ok(survivor, 'la nota debe SOBREVIVIR al intento de borrado');
    assert.equal(survivor.judgeId, 'usr-juez-1', 'la nota conserva su autoría');
  });

  it('F-05: DELETE /api/scores/:id con la ronda en `published` responde 409 score_finality y la nota SIGUE existiendo', async () => {
    const id = 'rnd-finality-published';
    await createRound(id);
    const scoreId = await openRoundWithScore(id);
    await closeRound(id);
    const published = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    assert.equal(published.status, 200, 'la ronda debe publicarse');

    const res = await api(h.baseUrl, superCookie, 'DELETE', `/api/scores/${scoreId}`);
    assert.equal(res.status, 409, 'una ronda publicada no admite borrado destructivo');
    assert.equal(res.body.conflict.scope, 'score_finality');
    assert.equal(res.body.conflict.roundId, id);
    assert.equal(res.body.conflict.roundStatus, 'published');
    assert.equal(res.body.conflict.scoreId, scoreId);

    const survivor = (await stateScores()).find((s) => s.id === scoreId);
    assert.ok(survivor, 'la nota debe SOBREVIVIR al intento de borrado');
  });

  it('F-06: DELETE /api/scores/:id de una nota legacy cuya ronda NO se resuelve está permitido', async () => {
    const scoreId = 'score-legacy-no-resoluble';
    assert.ok(
      (await stateScores()).some((s) => s.id === scoreId),
      'la nota legacy debe existir en el estado inicial'
    );

    const res = await api(h.baseUrl, superCookie, 'DELETE', `/api/scores/${scoreId}`);
    assert.equal(res.status, 200, 'sin ronda resoluble la puerta de finalidad no aplica');
    assert.equal(
      (await stateScores()).some((s) => s.id === scoreId),
      false,
      'la nota legacy debe eliminarse'
    );
  });

  // ==========================================================================
  // F-07 … F-09: borrado de participantes
  // ==========================================================================

  it('F-07: DELETE /api/dancers/:id de un participante con notas en ronda cerrada responde 409 score_finality y el participante SIGUE existiendo', async () => {
    const id = 'rnd-finality-dancer';
    await createRound(id);
    await openRoundWithScore(id, 'dan-2');
    await closeRound(id, 'dan-2');

    const res = await api(h.baseUrl, adminCookie, 'DELETE', '/api/dancers/dan-2');
    assert.equal(res.status, 409, 'no se puede descartar en silencio un resultado oficializado');
    assert.equal(res.body.conflict.scope, 'score_finality');
    assert.equal(res.body.conflict.roundId, id);
    assert.equal(res.body.conflict.roundStatus, 'closed');
    assert.equal(res.body.conflict.dancerId, 'dan-2');

    assert.ok(
      (await stateDancers()).some((d) => d.id === 'dan-2'),
      'el participante debe SOBREVIVIR al intento de borrado'
    );
    assert.ok(
      (await stateScores()).some((s) => s.dancerId === 'dan-2'),
      'las notas del participante deben sobrevivir'
    );
  });

  it('F-08: DELETE /api/dancers/:id de un participante inexistente responde 404', async () => {
    const res = await api(h.baseUrl, adminCookie, 'DELETE', '/api/dancers/dan-inexistente');
    assert.equal(res.status, 404);
    assert.match(String(res.body.error), /no existe/i);
  });

  it('F-09: DELETE /api/dancers/:id de un participante SIN notas en ronda cerrada está permitido', async () => {
    const id = 'rnd-finality-dancer-libre';
    await createRound(id);
    await openRoundWithScore(id, 'dan-1');
    await closeRound(id);

    const res = await api(h.baseUrl, adminCookie, 'DELETE', '/api/dancers/dan-sin-notas');
    assert.equal(res.status, 200, 'un participante sin notas en ronda cerrada puede eliminarse');
    assert.equal(
      (await stateDancers()).some((d) => d.id === 'dan-sin-notas'),
      false,
      'el participante debe eliminarse del estado'
    );
  });

  // ==========================================================================
  // F-10: control de rol
  // ==========================================================================

  it('F-10: el borrado de notas es exclusivo del superadministrador (403 para admin y juez)', async () => {
    const id = 'rnd-finality-rol';
    await createRound(id);
    const scoreId = await openRoundWithScore(id);

    const asAdmin = await api(h.baseUrl, adminCookie, 'DELETE', `/api/scores/${scoreId}`);
    assert.equal(asAdmin.status, 403, 'un admin no puede borrar notas');

    const asJudge = await api(h.baseUrl, judge1Cookie, 'DELETE', `/api/scores/${scoreId}`);
    assert.equal(asJudge.status, 403, 'un juez no puede borrar notas');

    assert.ok(
      (await stateScores()).some((s) => s.id === scoreId),
      'la nota debe sobrevivir a los intentos no autorizados'
    );
  });
});
