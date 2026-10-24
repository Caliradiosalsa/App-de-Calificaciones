/**
 * STEP 3F — CONCURRENCIA OPTIMISTA DE RONDA (D7 / ADR-3F-007)
 *
 * Demuestra que cada mutación de ronda acepta un token `expectedVersion`:
 * con la versión VIGENTE la mutación se aplica y la versión de la ronda se
 * incrementa; con una versión OBSOLETA el servidor responde 409
 * `round_version_conflict` y NO muta nada (no hay lost update silencioso).
 *
 * Invariantes cubiertos:
 *  - C-01 PUT /api/rounds/:id con versión vigente → 200 + versión incrementada.
 *  - C-02 PUT /api/rounds/:id con versión obsoleta → 409 + conflicto + NO muta.
 *  - C-03 el conflicto queda auditado como `version_conflict`.
 *  - C-04 Retry con la versión YA APLICADA → 200 (reintento idempotente).
 *  - C-05 Sin token → 200 (compatibilidad last-write-wins).
 *  - C-06 PUT /:id/panel con versión vigente → 200; obsoleta → 409 + NO muta.
 *  - C-07 POST /:id/panel/lock con versión vigente → 200; obsoleta → 409 + NO muta.
 *  - C-08 POST /:id/open con versión vigente → 200; obsoleta → 409 + NO muta.
 *  - C-09 POST /:id/close con versión vigente → 200; obsoleta → 409 + NO muta.
 *  - C-10 POST /:id/finalize con versión vigente → 200; obsoleta sobre ronda YA
 *    publicada → 409 (la comprobación ocurre ANTES de la vía idempotente).
 *  - C-11 POST /:id/reopen con versión vigente → 200; obsoleta → 409 + NO muta.
 *  - C-12 POST /:id/emergency-quorum-override con versión vigente → 200;
 *    obsoleta → 409 + NO muta.
 *  - C-13 DELETE /:id con versión vigente → 200 + ronda eliminada; obsoleta →
 *    409 + la ronda SIGUE existiendo.
 *  - C-14 PUT /:id/quorum: el token se aplica ANTES de cualquier otra
 *    comprobación (obsoleta → 409) y el motor incrementa la versión.
 *  - C-15 Misma escritura con la misma versión esperada: la segunda recibe 409.
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import {
  updateQuorumRequirement,
  RoundVersionConflictError,
} from '../src/services/judgePanelEngine.ts';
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
    `danza_3f_concurrency_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

describe('STEP 3F: CONCURRENCIA OPTIMISTA DE RONDA (expectedVersion)', () => {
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

  async function createRound(id: string, overrides: Record<string, unknown> = {}): Promise<any> {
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
      ...overrides,
    });
    assert.equal(res.status, 201, `La creación de la ronda ${id} debe responder 201`);
    return res.body.round;
  }

  async function getRound(id: string): Promise<any> {
    const res = await api(h.baseUrl, adminCookie, 'GET', `/api/rounds/${id}`);
    assert.equal(res.status, 200, `La ronda ${id} debe existir`);
    return res.body.round;
  }

  async function roundVersion(id: string): Promise<number> {
    const round = await getRound(id);
    return round.version as number;
  }

  async function auditEntries(action: string): Promise<any[]> {
    const res = await api(h.baseUrl, adminCookie, 'GET', `/api/audit?action=${action}&limit=1000`);
    assert.equal(res.status, 200, 'GET /api/audit debe responder 200 para la mesa de control');
    return Array.isArray(res.body?.entries) ? res.body.entries : [];
  }

  async function postScore(
    roundId: string,
    dancerId: string,
    cookie: string,
    tecnica: number,
    sabor: number
  ): Promise<ApiResponse> {
    return api(h.baseUrl, cookie, 'POST', '/api/scores', {
      roundId,
      dancerId,
      criteriaScores: { 'crit-tecnica': tecnica, 'crit-sabor': sabor },
    });
  }

  /** Abre la ronda y deja a los dos jueces del panel calificando (quórum satisfecho). */
  async function openAndScore(id: string): Promise<void> {
    const opened = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/open`, {});
    assert.equal(opened.status, 200, 'la ronda debe abrirse');
    const s1 = await postScore(id, 'dan-1', judge1Cookie, 8, 8);
    assert.equal(s1.status, 200, 'el juez 1 debe poder calificar');
    const s2 = await postScore(id, 'dan-1', judge2Cookie, 8, 8);
    assert.equal(s2.status, 200, 'el juez 2 debe poder calificar');
  }

  // ==========================================================================
  // C-01 … C-05: PUT /api/rounds/:id
  // ==========================================================================

  it('C-01: PUT /api/rounds/:id con la versión VIGENTE se aplica e incrementa la versión de la ronda', async () => {
    const round = await createRound('rnd-conc-01');
    assert.equal(round.version, 0, 'una ronda recién creada arranca en versión 0');

    const res = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Ronda renombrada',
      expectedVersion: 0,
    });
    assert.equal(res.status, 200, 'con la versión vigente la mutación debe aceptarse');
    assert.equal(res.body.round.version, 1, 'la respuesta debe traer la nueva versión');
    assert.equal(res.body.round.name, 'Ronda renombrada');

    const after = await getRound(round.id);
    assert.equal(after.version, 1, 'la versión persistida debe incrementarse');
    assert.equal(after.name, 'Ronda renombrada');
  });

  it('C-02: PUT /api/rounds/:id con versión OBSOLETA responde 409 y NO muta la ronda', async () => {
    const round = await createRound('rnd-conc-02');
    await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Nombre vigente',
      expectedVersion: 0,
    });

    const res = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Nombre que NO debe aplicarse',
      expectedVersion: 0,
    });

    assert.equal(res.status, 409, 'un token obsoleto debe rechazarse con 409');
    assert.equal(res.body.code, 'round_version_conflict');
    assert.equal(res.body.conflict.scope, 'round_version');
    assert.equal(res.body.conflict.roundId, round.id);
    assert.equal(res.body.conflict.expectedVersion, 0);
    assert.equal(res.body.conflict.currentVersion, 1, 'el conflicto debe traer la versión vigente');
    assert.ok(res.body.conflict.currentRound, 'el conflicto debe traer la ronda vigente');
    assert.equal(res.body.conflict.currentRound.name, 'Nombre vigente');

    const after = await getRound(round.id);
    assert.equal(after.name, 'Nombre vigente', 'la mutación rechazada NO debe aplicarse');
    assert.equal(after.version, 1, 'la versión no debe avanzar en un conflicto');
  });

  it('C-03: el conflicto de versión deja una fila de auditoría `version_conflict`', async () => {
    const round = await createRound('rnd-conc-03');
    await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Primer nombre',
      expectedVersion: 0,
    });
    await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Segundo nombre',
      expectedVersion: 0,
    });

    const entries = await auditEntries('version_conflict');
    const mine = entries.find((e) => e.roundId === round.id);
    assert.ok(mine, 'debe existir una entrada version_conflict para la ronda');
    assert.deepEqual(mine.previousValue, { expectedVersion: 0 });
    assert.equal(mine.newValue.currentVersion, 1);
    assert.equal(mine.userId, 'usr-admin', 'la auditoría debe identificar al actor que intentó mutar');
  });

  it('C-04: reenviar la misma mutación con la versión YA APLICADA responde 200 (retry)', async () => {
    const round = await createRound('rnd-conc-04');
    const first = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Ronda reintentada',
      expectedVersion: 0,
    });
    assert.equal(first.status, 200);
    const appliedVersion = first.body.round.version as number;
    assert.equal(appliedVersion, 1);

    const retry = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Ronda reintentada',
      expectedVersion: appliedVersion,
    });
    assert.equal(retry.status, 200, 'el reintento con la versión ya aplicada debe aceptarse');
    assert.equal(retry.body.round.version, 2);
    assert.equal((await getRound(round.id)).name, 'Ronda reintentada');
  });

  it('C-05: SIN token de versión la mutación se aplica (compatibilidad last-write-wins)', async () => {
    const round = await createRound('rnd-conc-05');

    const res = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Ronda sin token',
    });
    assert.equal(res.status, 200, 'un cliente legacy sin token no debe romperse');
    assert.equal(res.body.round.version, 1, 'la versión se incrementa igualmente');
    assert.equal((await getRound(round.id)).name, 'Ronda sin token');
  });

  // ==========================================================================
  // C-06: PUT /:id/panel
  // ==========================================================================

  it('C-06: PUT /api/rounds/:id/panel con versión vigente se aplica; con versión obsoleta responde 409 sin mutar', async () => {
    const round = await createRound('rnd-conc-06');

    const ok = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}/panel`, {
      assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
      quorum: { mode: 'minimum_count', minJudgeCount: 2 },
      expectedVersion: 0,
    });
    assert.equal(ok.status, 200, 'con la versión vigente el panel debe actualizarse');
    assert.equal((await getRound(round.id)).version, 1, 'la versión debe incrementarse');
    assert.equal((await getRound(round.id)).judgePanel.assignedJudgeIds.length, 3);

    const stale = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}/panel`, {
      assignedJudgeIds: ['usr-juez-1'],
      quorum: { mode: 'minimum_count', minJudgeCount: 1 },
      expectedVersion: 0,
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'round_version_conflict');
    assert.equal(stale.body.conflict.scope, 'round_version');
    assert.equal(stale.body.conflict.currentVersion, 1);

    const after = await getRound(round.id);
    assert.equal(after.judgePanel.assignedJudgeIds.length, 3, 'el panel NO debe cambiar');
    assert.equal(after.version, 1, 'la versión NO debe avanzar');
  });

  // ==========================================================================
  // C-07: POST /:id/panel/lock
  // ==========================================================================

  it('C-07: POST /api/rounds/:id/panel/lock con versión vigente bloquea el panel; con versión obsoleta responde 409 sin bloquear', async () => {
    const round = await createRound('rnd-conc-07');

    const stale = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/panel/lock`, {
      expectedVersion: 7,
    });
    assert.equal(stale.status, 409, 'un token obsoleto debe rechazarse antes de bloquear');
    assert.equal(stale.body.code, 'round_version_conflict');
    assert.equal(stale.body.conflict.scope, 'round_version');
    assert.equal(stale.body.conflict.currentVersion, 0);

    const afterStale = await getRound(round.id);
    assert.equal(afterStale.isPanelLocked, false, 'el panel NO debe quedar bloqueado');
    assert.equal(afterStale.version, 0, 'la versión NO debe avanzar');

    const ok = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/panel/lock`, {
      expectedVersion: 0,
    });
    assert.equal(ok.status, 200, 'con la versión vigente el panel debe bloquearse');
    const after = await getRound(round.id);
    assert.equal(after.isPanelLocked, true);
    assert.equal(after.version, 1, 'la versión debe incrementarse');
  });

  // ==========================================================================
  // C-08: POST /:id/open
  // ==========================================================================

  it('C-08: POST /api/rounds/:id/open con versión vigente abre la ronda; con versión obsoleta responde 409 sin abrirla', async () => {
    const round = await createRound('rnd-conc-08');

    const stale = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`, {
      expectedVersion: 5,
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'round_version_conflict');
    assert.equal(stale.body.conflict.scope, 'round_version');
    assert.equal(stale.body.conflict.currentVersion, 0);

    const afterStale = await getRound(round.id);
    assert.equal(afterStale.status, 'draft', 'la ronda NO debe abrirse');
    assert.equal(afterStale.snapshot, undefined, 'NO debe capturarse snapshot');
    assert.equal(afterStale.version, 0, 'la versión NO debe avanzar');

    const ok = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`, {
      expectedVersion: 0,
    });
    assert.equal(ok.status, 200, 'con la versión vigente la ronda debe abrirse');
    assert.equal(ok.body.round.status, 'open');
    assert.equal((await getRound(round.id)).version, 1);
  });

  // ==========================================================================
  // C-09: POST /:id/close
  // ==========================================================================

  it('C-09: POST /api/rounds/:id/close con versión vigente cierra la ronda; con versión obsoleta responde 409 sin cerrarla', async () => {
    const id = 'rnd-conc-09';
    await createRound(id);
    await openAndScore(id);
    const versionBefore = await roundVersion(id);

    const stale = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {
      expectedVersion: versionBefore - 1,
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'round_version_conflict');
    assert.equal(stale.body.conflict.scope, 'round_version');
    assert.equal(stale.body.conflict.currentVersion, versionBefore);

    const afterStale = await getRound(id);
    assert.equal(afterStale.status, 'scoring', 'la ronda NO debe cerrarse');
    assert.equal(afterStale.closedAt, undefined, 'NO debe fijarse closedAt');
    assert.equal(afterStale.version, versionBefore, 'la versión NO debe avanzar');

    const ok = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {
      expectedVersion: versionBefore,
    });
    assert.equal(ok.status, 200, 'con la versión vigente la ronda debe cerrarse');
    assert.equal(ok.body.round.status, 'closed');
    assert.ok(ok.body.round.closedAt);
    assert.equal((await getRound(id)).version, versionBefore + 1);
  });

  // ==========================================================================
  // C-10: POST /:id/finalize
  // ==========================================================================

  it('C-10: POST /api/rounds/:id/finalize con versión obsoleta sobre una ronda YA PUBLICADA responde 409 (la versión se comprueba antes de la vía idempotente)', async () => {
    const id = 'rnd-conc-10';
    await createRound(id);
    await openAndScore(id);
    const versionAtClose = await roundVersion(id);
    const closed = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {
      expectedVersion: versionAtClose,
    });
    assert.equal(closed.status, 200);
    const versionAtPublish = await roundVersion(id);

    const published = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {
      expectedVersion: versionAtPublish,
    });
    assert.equal(published.status, 200, 'con la versión vigente la ronda debe publicarse');
    assert.equal(published.body.round.status, 'published');
    const publishedVersion = await roundVersion(id);

    /*
     * La vía idempotente ("finalizar de nuevo una ronda ya publicada" → 200) está
     * POR DEBAJO del control de versión: un token obsoleto debe rechazarse igual,
     * porque aceptarlo "porque no cambia nada" sería un lost update silencioso.
     */
    const stale = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {
      expectedVersion: versionAtPublish - 1,
    });
    assert.equal(stale.status, 409, 'el token obsoleto debe rechazarse aunque la ronda ya esté publicada');
    assert.equal(stale.body.code, 'round_version_conflict');
    assert.equal(stale.body.conflict.scope, 'round_version');
    assert.equal(stale.body.conflict.currentVersion, publishedVersion);

    const after = await getRound(id);
    assert.equal(after.status, 'published');
    assert.equal(after.version, publishedVersion, 'la versión NO debe avanzar');
  });

  // ==========================================================================
  // C-11: POST /:id/reopen
  // ==========================================================================

  it('C-11: POST /api/rounds/:id/reopen con versión vigente reabre; con versión obsoleta responde 409 sin reabrir', async () => {
    const id = 'rnd-conc-11';
    await createRound(id);
    await openAndScore(id);
    const versionAtClose = await roundVersion(id);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {
      expectedVersion: versionAtClose,
    });
    const versionAtPublish = await roundVersion(id);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {
      expectedVersion: versionAtPublish,
    });
    const publishedVersion = await roundVersion(id);

    const reason = 'Motivo formal de reapertura con longitud suficiente';
    const stale = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason,
      expectedVersion: publishedVersion - 1,
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'round_version_conflict');
    assert.equal(stale.body.conflict.scope, 'round_version');
    assert.equal(stale.body.conflict.currentVersion, publishedVersion);

    const afterStale = await getRound(id);
    assert.equal(afterStale.status, 'published', 'la ronda NO debe reabrirse');
    assert.equal(
      (afterStale.publicationHistory || []).length,
      0,
      'NO debe añadirse entrada al historial de publicaciones'
    );
    assert.equal(afterStale.version, publishedVersion, 'la versión NO debe avanzar');

    const ok = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason,
      expectedVersion: publishedVersion,
    });
    assert.equal(ok.status, 200, 'con la versión vigente la ronda debe reabrirse');
    assert.equal(ok.body.round.status, 'scoring');
    assert.equal(ok.body.round.publicationHistory.length, 1);
  });

  // ==========================================================================
  // C-12: POST /:id/emergency-quorum-override
  // ==========================================================================

  it('C-12: POST /api/rounds/:id/emergency-quorum-override con versión vigente cierra bajo dispensa; con versión obsoleta responde 409 sin cerrar', async () => {
    const id = 'rnd-conc-12';
    await createRound(id);
    const opened = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/open`, {});
    assert.equal(opened.status, 200);
    const versionBefore = await roundVersion(id);

    const stale = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/emergency-quorum-override`, {
      reason: 'Motivo formal de dispensa con longitud suficiente',
      expectedVersion: versionBefore - 1,
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'round_version_conflict');
    assert.equal(stale.body.conflict.scope, 'round_version');
    assert.equal(stale.body.conflict.currentVersion, versionBefore);

    const afterStale = await getRound(id);
    assert.equal(afterStale.status, 'open', 'la ronda NO debe cerrarse');
    assert.equal(afterStale.quorumOverridden, undefined, 'NO debe aplicarse la dispensa');
    assert.equal(afterStale.version, versionBefore, 'la versión NO debe avanzar');

    const ok = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/emergency-quorum-override`, {
      reason: 'Motivo formal de dispensa con longitud suficiente',
      expectedVersion: versionBefore,
    });
    assert.equal(ok.status, 200, 'con la versión vigente la dispensa debe aplicarse');
    assert.equal(ok.body.round.status, 'closed');
    assert.equal(ok.body.round.quorumOverridden, true);
    assert.equal((await getRound(id)).version, versionBefore + 1);
  });

  // ==========================================================================
  // C-13: DELETE /:id
  // ==========================================================================

  it('C-13: DELETE /api/rounds/:id con versión vigente elimina la ronda; con versión obsoleta responde 409 y la ronda SIGUE existiendo', async () => {
    const okId = 'rnd-conc-13-ok';
    const created = await createRound(okId);
    const deleted = await api(h.baseUrl, adminCookie, 'DELETE', `/api/rounds/${okId}`, {
      expectedVersion: created.version,
    });
    assert.equal(deleted.status, 200, 'con la versión vigente la ronda debe eliminarse');
    assert.equal(deleted.body.deleted, okId);
    const gone = await api(h.baseUrl, adminCookie, 'GET', `/api/rounds/${okId}`);
    assert.equal(gone.status, 404, 'la ronda eliminada no debe existir');

    const staleId = 'rnd-conc-13-stale';
    const staleRound = await createRound(staleId);
    const rejected = await api(h.baseUrl, adminCookie, 'DELETE', `/api/rounds/${staleId}`, {
      expectedVersion: staleRound.version + 3,
    });
    assert.equal(rejected.status, 409);
    assert.equal(rejected.body.code, 'round_version_conflict');
    assert.equal(rejected.body.conflict.scope, 'round_version');
    assert.equal(rejected.body.conflict.currentVersion, staleRound.version);

    const survivor = await api(h.baseUrl, adminCookie, 'GET', `/api/rounds/${staleId}`);
    assert.equal(survivor.status, 200, 'la ronda NO debe eliminarse con un token obsoleto');
  });

  // ==========================================================================
  // C-14: PUT /:id/quorum
  // ==========================================================================

  it('C-14: PUT /api/rounds/:id/quorum aplica el token de versión ANTES de cualquier otra comprobación', async () => {
    const round = await createRound('rnd-conc-14');

    /*
     * Con un token OBSOLETA el servidor responde 409 `round_version_conflict`
     * (el control de versión se evalúa antes de validar el quórum), y el quórum
     * de la ronda no se modifica.
     */
    const stale = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}/quorum`, {
      quorum: { mode: 'minimum_count', minJudgeCount: 1 },
      expectedVersion: 9,
    });
    assert.equal(stale.status, 409, 'el token obsoleto debe rechazarse con 409');
    assert.equal(stale.body.code, 'round_version_conflict');
    assert.equal(stale.body.conflict.scope, 'round_version');
    assert.equal(stale.body.conflict.currentVersion, 0);

    const after = await getRound(round.id);
    assert.equal(
      after.judgePanel.quorum.minJudgeCount,
      2,
      'el quórum NO debe cambiar tras un conflicto de versión'
    );
    assert.equal(after.version, 0, 'la versión NO debe avanzar');
  });

  it('C-14b: el motor de quórum acepta el token, incrementa la versión y rechaza el obsoleto', async () => {
    const state = createCleanTestState();
    const actor = { userId: 'usr-admin', userName: 'Admin User', userRole: 'admin' as const };
    const round = {
      id: 'rnd-mot-quorum',
      modalityId: 'mod-on1',
      name: 'Ronda motor',
      type: 'final' as const,
      sequenceOrder: 1,
      status: 'draft' as const,
      rulesetVersionId: 'ruleset-mundial-v1',
      version: 0,
      judgePanel: {
        roundId: 'rnd-mot-quorum',
        assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
        quorum: { mode: 'minimum_count' as const, minJudgeCount: 2 },
      },
    };
    state.rounds = [round as any];

    const quorum = updateQuorumRequirement(
      'rnd-mot-quorum',
      { quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
      state,
      actor,
      { expectedVersion: 0 }
    );
    assert.equal(
      (quorum as { minJudgeCount?: number }).minJudgeCount,
      1,
      'con la versión vigente el quórum debe aplicarse'
    );
    assert.equal(round.version, 1, 'la versión de la ronda debe incrementarse');

    assert.throws(
      () =>
        updateQuorumRequirement(
          'rnd-mot-quorum',
          { quorum: { mode: 'minimum_count', minJudgeCount: 2 } },
          state,
          actor,
          { expectedVersion: 0 }
        ),
      (err: unknown) => {
        assert.ok(err instanceof RoundVersionConflictError, 'debe fallar con RoundVersionConflictError');
        const conflict = (err as RoundVersionConflictError).conflict;
        assert.equal(conflict.scope, 'round_version');
        assert.equal(conflict.expectedVersion, 0);
        assert.equal(conflict.currentVersion, 1);
        return true;
      },
      'un token obsoleto debe rechazarse con RoundVersionConflictError'
    );
    assert.equal(round.version, 1, 'la versión NO debe avanzar tras el conflicto');
    assert.equal(
      round.judgePanel.quorum.minJudgeCount,
      1,
      'el quórum NO debe cambiar tras el conflicto'
    );
  });

  // ==========================================================================
  // C-15: dos mutaciones con la misma versión esperada
  // ==========================================================================

  it('C-15: dos mutaciones con la MISMA versión esperada: la segunda recibe 409 (no hay lost update silencioso)', async () => {
    const round = await createRound('rnd-conc-15');
    const expected = round.version as number;

    const first = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Escritura A',
      expectedVersion: expected,
    });
    assert.equal(first.status, 200, 'la primera escritura debe aceptarse');

    const second = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Escritura B',
      expectedVersion: expected,
    });
    assert.equal(second.status, 409, 'la segunda escritura con la misma versión debe rechazarse');
    assert.equal(second.body.code, 'round_version_conflict');
    assert.equal(second.body.conflict.scope, 'round_version');
    assert.equal(second.body.conflict.expectedVersion, expected);
    assert.equal(second.body.conflict.currentVersion, expected + 1);

    const after = await getRound(round.id);
    assert.equal(after.name, 'Escritura A', 'la escritura perdedora NO debe pisar la ganadora');
    assert.equal(after.version, expected + 1);
  });
});
