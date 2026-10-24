/**
 * STEP 3F — REAPERTURA Y PRESERVACIÓN DEL HISTORIAL DE PUBLICACIÓN (D6 / ADR-3F-006)
 *
 * La reapertura NO borra `closedAt`/`closedByUserId`/`publishedAt`/`publishedByUserId`:
 * los conserva en la ronda y traslada la publicación superada a un bloque de
 * historial append-only (`publicationHistory`), de modo que el resultado
 * publicado anterior siempre es reconstruible.
 *
 * Invariantes cubiertos:
 *  - R-01 reopen (superadmin, motivo ≥ 10) → 200: la ronda vuelve a `scoring` y
 *    CONSERVA closedAt/closedByUserId/publishedAt/publishedByUserId.
 *  - R-02 la reapertura añade una entrada a `publicationHistory` con
 *    previousPublishedAt/previousClosedAt/supersededAt/supersededByUserId/reason.
 *  - R-03 la auditoría `round_reopened` conserva el `previousValue` COMPLETO
 *    (estado, marcadores de cierre y de publicación).
 *  - R-04 reopen SIN motivo → 400 y la ronda NO se toca.
 *  - R-05 reopen con motivo corto (< 10) → 400 y la ronda NO se toca.
 *  - R-06 reopen por un admin (no superadmin) → 403 y la ronda NO se toca.
 *  - R-07 reopen de una ronda NO cerrada → 409 y la ronda NO se toca.
 *  - R-08 `publicationHistory` es append-only: una segunda reapertura no altera
 *    la entrada anterior.
 *  - R-09 la reapertura deja la ronda sin dispensa de quórum heredada.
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

const REOPEN_REASON = 'Motivo formal de reapertura con longitud suficiente';

// ============================================================================
// FIXTURES
// ============================================================================

function createCleanTestState(): AppDatabaseState {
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
        createdAt: new Date().toISOString(),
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
    ],
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin User', active: true },
      { id: 'usr-super', username: 'superadmin', role: 'superadmin', name: 'Super Admin', active: true },
      { id: 'usr-juez-1', username: 'juez1', role: 'judge', name: 'Juez Uno', active: true },
      { id: 'usr-juez-2', username: 'juez2', role: 'judge', name: 'Juez Dos', active: true },
      { id: 'usr-juez-3', username: 'juez3', role: 'judge', name: 'Juez Tres', active: true },
    ],
    scores: [],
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
    `danza_3f_reopen_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

describe('STEP 3F: REAPERTURA Y PRESERVACIÓN DEL HISTORIAL DE PUBLICACIÓN', () => {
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

  async function getRound(id: string): Promise<any> {
    const res = await api(h.baseUrl, adminCookie, 'GET', `/api/rounds/${id}`);
    assert.equal(res.status, 200, `La ronda ${id} debe existir`);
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

  /** Abre, califica, cierra y publica la ronda; devuelve la ronda publicada. */
  async function publishRound(id: string): Promise<any> {
    await createRound(id);
    const opened = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/open`, {});
    assert.equal(opened.status, 200, 'la ronda debe abrirse');
    await postScore(id, 'dan-1', judge1Cookie, 8, 8);
    await postScore(id, 'dan-1', judge2Cookie, 8, 8);
    const closed = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    assert.equal(closed.status, 200, 'la ronda debe cerrarse');
    const published = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    assert.equal(published.status, 200, 'la ronda debe publicarse');
    return published.body.round;
  }

  async function auditEntries(action: string): Promise<any[]> {
    const res = await api(h.baseUrl, adminCookie, 'GET', `/api/audit?action=${action}&limit=1000`);
    assert.equal(res.status, 200);
    return Array.isArray(res.body?.entries) ? res.body.entries : [];
  }

  // ==========================================================================
  // R-01 … R-03: la reapertura correcta
  // ==========================================================================

  it('R-01: reopen (superadmin, motivo ≥ 10) devuelve la ronda a scoring y CONSERVA los marcadores de cierre y publicación', async () => {
    const id = 'rnd-reopen-01';
    const published = await publishRound(id);
    assert.equal(published.status, 'published');
    assert.ok(published.closedAt);
    assert.ok(published.publishedAt);

    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: REOPEN_REASON,
    });
    assert.equal(res.status, 200, 'la reapertura con motivo válido debe aceptarse');
    assert.equal(res.body.round.status, 'scoring', 'la ronda vuelve a captura');

    const after = await getRound(id);
    assert.equal(after.closedAt, published.closedAt, 'closedAt NO se borra al reabrir');
    assert.equal(
      after.closedByUserId,
      published.closedByUserId,
      'closedByUserId NO se borra al reabrir'
    );
    assert.equal(after.publishedAt, published.publishedAt, 'publishedAt NO se borra al reabrir');
    assert.equal(
      after.publishedByUserId,
      published.publishedByUserId,
      'publishedByUserId NO se borra al reabrir'
    );
  });

  it('R-02: la reapertura añade una entrada a publicationHistory con la publicación superada', async () => {
    const id = 'rnd-reopen-02';
    const published = await publishRound(id);

    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: REOPEN_REASON,
    });
    assert.equal(res.status, 200);

    const after = await getRound(id);
    assert.ok(Array.isArray(after.publicationHistory), 'debe existir el historial de publicaciones');
    assert.equal(after.publicationHistory.length, 1, 'debe quedar una entrada de historial');

    const entry = after.publicationHistory[0];
    assert.equal(entry.previousPublishedAt, published.publishedAt, 'conserva la publicación superada');
    assert.equal(entry.previousPublishedByUserId, published.publishedByUserId);
    assert.equal(entry.previousClosedAt, published.closedAt, 'conserva el cierre superado');
    assert.equal(entry.previousClosedByUserId, published.closedByUserId);
    assert.ok(entry.supersededAt, 'la entrada registra cuándo fue superada');
    assert.equal(entry.supersededByUserId, 'usr-super', 'la entrada registra quién la superó');
    assert.equal(entry.reason, REOPEN_REASON, 'la entrada conserva el motivo de la reapertura');
  });

  it('R-03: la auditoría `round_reopened` conserva el previousValue completo', async () => {
    const id = 'rnd-reopen-03';
    const published = await publishRound(id);

    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: REOPEN_REASON,
    });
    assert.equal(res.status, 200);

    const entries = await auditEntries('round_reopened');
    const mine = entries.find((e) => e.roundId === id);
    assert.ok(mine, 'debe auditarse round_reopened');
    assert.equal(mine.userId, 'usr-super', 'la auditoría identifica al superadmin que reabre');
    assert.equal(mine.previousValue.status, 'published', 'el previousValue conserva el estado anterior');
    assert.equal(mine.previousValue.closedAt, published.closedAt);
    assert.equal(mine.previousValue.closedByUserId, published.closedByUserId);
    assert.equal(mine.previousValue.publishedAt, published.publishedAt);
    assert.equal(mine.previousValue.publishedByUserId, published.publishedByUserId);
    assert.ok(mine.timestamp, 'la auditoría lleva timestamp');
  });

  // ==========================================================================
  // R-04 … R-07: las reapertura NO permitidas
  // ==========================================================================

  it('R-04: reopen SIN motivo responde 400 y la ronda NO se toca', async () => {
    const id = 'rnd-reopen-04';
    const published = await publishRound(id);

    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {});
    assert.equal(res.status, 400, 'el motivo es obligatorio');
    assert.match(String(res.body.error), /motivo/i);

    const after = await getRound(id);
    assert.equal(after.status, 'published', 'la ronda NO debe reabrirse');
    assert.equal(after.publicationHistory, undefined, 'NO debe añadirse historial');
    assert.equal(after.publishedAt, published.publishedAt);
  });

  it('R-05: reopen con motivo corto (< 10 caracteres) responde 400 y la ronda NO se toca', async () => {
    const id = 'rnd-reopen-05';
    const published = await publishRound(id);

    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: 'corto',
    });
    assert.equal(res.status, 400, 'el motivo debe tener al menos 10 caracteres');
    assert.match(String(res.body.error), /motivo/i);

    const after = await getRound(id);
    assert.equal(after.status, 'published', 'la ronda NO debe reabrirse');
    assert.equal(after.publicationHistory, undefined, 'NO debe añadirse historial');
    assert.equal(after.publishedAt, published.publishedAt);
  });

  it('R-06: reopen por un admin (no superadmin) responde 403 y la ronda NO se toca', async () => {
    const id = 'rnd-reopen-06';
    const published = await publishRound(id);

    const res = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: REOPEN_REASON,
    });
    assert.equal(res.status, 403, 'solo el superadministrador puede reabrir');

    const after = await getRound(id);
    assert.equal(after.status, 'published', 'la ronda NO debe reabrirse');
    assert.equal(after.publicationHistory, undefined, 'NO debe añadirse historial');
    assert.equal(after.publishedAt, published.publishedAt);
  });

  it('R-07: reopen de una ronda NO cerrada responde 409 y la ronda NO se toca', async () => {
    const id = 'rnd-reopen-07';
    await createRound(id);
    const opened = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/open`, {});
    assert.equal(opened.status, 200);

    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: REOPEN_REASON,
    });
    assert.equal(res.status, 409, 'solo se reabren rondas cerradas o publicadas');

    const after = await getRound(id);
    assert.equal(after.status, 'open', 'la ronda NO debe reabrirse');
    assert.equal(after.publicationHistory, undefined, 'NO debe añadirse historial');
    assert.equal(after.closedAt, undefined);
  });

  // ==========================================================================
  // R-08 … R-09: historial append-only y limpieza de la dispensa
  // ==========================================================================

  it('R-08: publicationHistory es append-only: una segunda reapertura NO altera la entrada anterior', async () => {
    const id = 'rnd-reopen-08';
    const published = await publishRound(id);

    const first = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: REOPEN_REASON,
    });
    assert.equal(first.status, 200);
    const historyAfterFirst = JSON.parse(JSON.stringify((await getRound(id)).publicationHistory));
    assert.equal(historyAfterFirst.length, 1);

    // Nueva publicación y segunda reapertura.
    await postScore(id, 'dan-1', judge1Cookie, 9, 9);
    const closed = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    assert.equal(closed.status, 200);
    const republished = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    assert.equal(republished.status, 200);

    const second = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: 'Segunda reapertura formal con longitud suficiente',
    });
    assert.equal(second.status, 200);

    const after = await getRound(id);
    assert.equal(after.publicationHistory.length, 2, 'debe haber una entrada por reapertura');
    assert.deepEqual(
      after.publicationHistory[0],
      historyAfterFirst[0],
      'la entrada de la primera reapertura NO debe alterarse'
    );
    assert.equal(
      after.publicationHistory[1].previousPublishedAt,
      republished.body.round.publishedAt,
      'la segunda entrada apunta a la publicación que ella misma superó'
    );
    assert.equal(
      after.publicationHistory[1].reason,
      'Segunda reapertura formal con longitud suficiente'
    );
  });

  it('R-09: la reapertura deja la ronda sin la dispensa de quórum heredada', async () => {
    const id = 'rnd-reopen-09';
    await createRound(id);
    const opened = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/open`, {});
    assert.equal(opened.status, 200);

    const override = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/emergency-quorum-override`, {
      reason: 'Dispensa formal de quórum con longitud suficiente',
    });
    assert.equal(override.status, 200, 'la dispensa debe aplicarse');
    assert.equal(override.body.round.quorumOverridden, true);
    assert.equal(override.body.round.overrideReason, 'Dispensa formal de quórum con longitud suficiente');

    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: REOPEN_REASON,
    });
    assert.equal(res.status, 200);

    const after = await getRound(id);
    assert.equal(after.quorumOverridden, false, 'la dispensa consumida no debe seguir vigente');
    assert.equal(after.overrideReason, undefined, 'el motivo de la dispensa se retira');
    assert.equal(after.overrideByUserId, undefined, 'el autor de la dispensa se retira');
  });
});
