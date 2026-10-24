/**
 * STEP 3F — Matriz de transiciones inválidas (D6/D10, ADR-3F-006)
 *
 * Demuestra que las transiciones prohibidas se rechazan con el código correcto y
 * que un rechazo NO muta la ronda. Cubre el ciclo de vida (cerrar sin abrir, publicar
 * sin cerrar, reabrir sin autoridad/motivo/estado válido), la matriz de mutabilidad
 * por estado (cupos, orden de exposición, bloqueo del panel) y el borrado de rondas
 * con snapshot o con notas.
 *
 * Invariantes cubiertos:
 *  - I-01 cerrar una ronda que no fue abierta → 409.
 *  - I-02 publicar una ronda que no fue cerrada → 409.
 *  - I-03 reabrir sin rol superadmin → 403.
 *  - I-04 reabrir con motivo < 10 caracteres → 400.
 *  - I-05 reabrir una ronda que no está cerrada/publicada → 409.
 *  - I-06 modificar `qualifyingSlots` con la ronda abierta → 409 y el valor no cambia.
 *  - I-07 modificar `sequenceOrder` con la ronda abierta → 409 y el valor no cambia.
 *  - I-08 `lockJudgePanel` con la ronda abierta → 409.
 *  - I-09 borrar una ronda con snapshot → 409 y la ronda sobrevive.
 *  - I-10 borrar una ronda con notas → 409 (guard de dominio).
 *  - I-11 abrir dos veces la misma ronda → 409 (anti-recaptura de snapshot).
 *  - I-12 marcar READY/DRAFT fuera de su estado de origen → 409.
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { createRound, deleteRound, JudgePanelDomainError } from '../src/services/judgePanelEngine.ts';
import type { ActorContext } from '../src/services/judgePanelEngine.ts';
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
    ],
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin User', active: true },
      { id: 'usr-super', username: 'superadmin', role: 'superadmin', name: 'Super Admin', active: true },
      { id: 'usr-juez-1', username: 'juez1', role: 'judge', name: 'Juez Uno', active: true },
      { id: 'usr-juez-2', username: 'juez2', role: 'judge', name: 'Juez Dos', active: true },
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

const adminActor: ActorContext = {
  userId: 'usr-admin',
  userName: 'Admin User',
  userRole: 'admin',
};

// ============================================================================
// HARNESS HTTP
// ============================================================================

/**
 * Elimina la base temporal y sus respaldos (los backups se crean junto al archivo
 * objetivo, con el mismo prefijo).
 */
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
  baseUrl: string;
  dbPath: string;
  close: () => Promise<void>;
}

async function startHarness(state: AppDatabaseState, label: string): Promise<Harness> {
  const dbPath = path.join(
    os.tmpdir(),
    `danza_3f_matrix_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
  );
  fs.writeFileSync(dbPath, JSON.stringify(state, null, 2), 'utf-8');

  const app = createApp({ dbPath, isProduction: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as any;

  return {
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
// SUITES
// ============================================================================

describe('STEP 3F: MATRIZ DE TRANSICIONES INVÁLIDAS', () => {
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

  async function createHttpRound(id: string, overrides: Record<string, unknown> = {}): Promise<any> {
    const res = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds', {
      id,
      name: `Ronda ${id}`,
      modalityId: 'mod-on1',
      type: 'final',
      rulesetVersionId: 'ruleset-mundial-v1',
      qualifyingSlots: 2,
      sequenceOrder: 1,
      judgePanel: {
        assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
        quorum: { mode: 'minimum_count', minJudgeCount: 2 },
      },
      ...overrides,
    });
    assert.equal(res.status, 201, `No se pudo crear la ronda ${id}`);
    return res.body.round;
  }

  async function getRound(id: string): Promise<any> {
    const res = await api(h.baseUrl, adminCookie, 'GET', `/api/rounds/${id}`);
    assert.equal(res.status, 200);
    return res.body.round;
  }

  /** Abre la ronda y registra notas de los dos jueces del panel (quórum satisfecho). */
  async function openAndScore(id: string): Promise<void> {
    const open = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/open`);
    assert.equal(open.status, 200, 'no se pudo abrir la ronda');
    for (const cookie of [judge1Cookie, judge2Cookie]) {
      const score = await api(h.baseUrl, cookie, 'POST', '/api/scores', {
        roundId: id,
        dancerId: 'dan-1',
        criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
      });
      assert.equal(score.status, 200, 'no se pudo registrar la nota');
    }
  }

  // ==========================================================================
  // Ciclo de vida: transiciones prohibidas
  // ==========================================================================

  it('I-01: cerrar una ronda que no fue abierta se rechaza con 409', async () => {
    const draft = await createHttpRound('round-matrix-01-draft');
    const closeDraft = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${draft.id}/close`);
    assert.equal(closeDraft.status, 409, 'no se puede cerrar una ronda en draft');
    assert.match(closeDraft.body.error, /no fue abierta/i);

    const ready = await createHttpRound('round-matrix-01-ready');
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${ready.id}/ready`);
    const closeReady = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${ready.id}/close`);
    assert.equal(closeReady.status, 409, 'no se puede cerrar una ronda en ready');

    assert.equal((await getRound(draft.id)).status, 'draft', 'la ronda draft no debe mutar');
    assert.equal((await getRound(ready.id)).status, 'ready', 'la ronda ready no debe mutar');
  });

  it('I-02: publicar una ronda que no fue cerrada se rechaza con 409', async () => {
    const round = await createHttpRound('round-matrix-02');
    await openAndScore(round.id);

    const finalize = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/finalize`);
    assert.equal(finalize.status, 409, 'no se puede publicar una ronda abierta');
    assert.match(finalize.body.error, /cerrarse formalmente/i);

    const after = await getRound(round.id);
    assert.equal(after.status, 'scoring', 'la ronda no debe cambiar de estado');
    assert.equal(after.publishedAt, undefined, 'no debe fijarse publishedAt');
  });

  it('I-03: reabrir una ronda sin rol superadmin se rechaza con 403', async () => {
    const round = await createHttpRound('round-matrix-03');
    await openAndScore(round.id);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);

    const reopen = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/reopen`, {
      reason: 'Motivo formal y suficiente para reabrir la ronda',
    });
    assert.equal(reopen.status, 403, 'solo el superadmin puede reabrir');
    assert.match(reopen.body.error, /superadmin/i);

    assert.equal((await getRound(round.id)).status, 'closed', 'la ronda no debe reabrirse');
  });

  it('I-04: reabrir con motivo de menos de 10 caracteres se rechaza con 400', async () => {
    const round = await createHttpRound('round-matrix-04');
    await openAndScore(round.id);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);

    const reopen = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${round.id}/reopen`, {
      reason: 'corto',
    });
    assert.equal(reopen.status, 400, 'el motivo de reapertura es obligatorio y mínimo 10');
    assert.match(reopen.body.error, /motivo formal/i);

    assert.equal((await getRound(round.id)).status, 'closed', 'la ronda no debe reabrirse');
    assert.equal((await getRound(round.id)).publicationHistory, undefined, 'no debe crearse historial');
  });

  it('I-05: reabrir una ronda que no está cerrada ni publicada se rechaza con 409', async () => {
    const round = await createHttpRound('round-matrix-05');
    await openAndScore(round.id);

    const reopen = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${round.id}/reopen`, {
      reason: 'Motivo formal y suficiente para reabrir la ronda',
    });
    assert.equal(reopen.status, 409, 'solo se reabren rondas cerradas o publicadas');
    assert.match(reopen.body.error, /cerrada o publicada/i);

    assert.equal((await getRound(round.id)).status, 'scoring', 'la ronda no debe reabrirse');
  });

  // ==========================================================================
  // Matriz de mutabilidad por estado
  // ==========================================================================

  it('I-06: modificar qualifyingSlots con la ronda abierta se rechaza con 409 y no cambia el valor', async () => {
    const round = await createHttpRound('round-matrix-06', { qualifyingSlots: 2 });
    await openAndScore(round.id);

    const update = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      qualifyingSlots: 9,
    });
    assert.equal(update.status, 409, 'los cupos se congelan al abrir la ronda');
    assert.match(update.body.error, /cupos de clasificaci/i);

    const after = await getRound(round.id);
    assert.equal(after.qualifyingSlots, 2, 'el valor vivo no debe cambiar');
    assert.equal(after.snapshot.qualifyingSlots, 2, 'el snapshot conserva el valor congelado');
  });

  it('I-07: modificar sequenceOrder con la ronda abierta se rechaza con 409 y no cambia el valor', async () => {
    const round = await createHttpRound('round-matrix-07', { sequenceOrder: 3 });
    await openAndScore(round.id);

    const update = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      sequenceOrder: 7,
    });
    assert.equal(update.status, 409, 'el orden de exposición se congela al abrir la ronda');
    assert.match(update.body.error, /orden de la ronda/i);

    const after = await getRound(round.id);
    assert.equal(after.sequenceOrder, 3, 'el valor vivo no debe cambiar');
  });

  it('I-08: lockJudgePanel con la ronda abierta se rechaza con 409', async () => {
    const round = await createHttpRound('round-matrix-08');
    await openAndScore(round.id);

    const before = await getRound(round.id);
    const lock = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/panel/lock`);
    assert.equal(lock.status, 409, 'el panel ya se congela automáticamente al abrir');
    assert.match(lock.body.error, /panel de jurados/i);

    // El rechazo NO puede mutar la ronda: ni el panel, ni la versión, ni la auditoría.
    const after = await getRound(round.id);
    assert.equal(after.isPanelLocked, before.isPanelLocked, 'el rechazo no cambia el bloqueo del panel');
    assert.equal(after.version, before.version, 'el rechazo no incrementa la versión');
    const auditRes = await api(h.baseUrl, adminCookie, 'GET', '/api/audit?action=judge_panel_locked&limit=1000');
    assert.equal(auditRes.status, 200);
    const audits = Array.isArray(auditRes.body?.entries) ? auditRes.body.entries : [];
    assert.equal(
      audits.filter((e: any) => e.roundId === round.id).length,
      1,
      'solo existe el bloqueo de la apertura: el rechazo no añade otro'
    );
  });

  // ==========================================================================
  // Borrado de rondas
  // ==========================================================================

  it('I-09: borrar una ronda con snapshot se rechaza con 409 y la ronda sobrevive', async () => {
    const round = await createHttpRound('round-matrix-09');
    await openAndScore(round.id);

    const del = await api(h.baseUrl, adminCookie, 'DELETE', `/api/rounds/${round.id}`);
    assert.equal(del.status, 409, 'una ronda con snapshot no se puede borrar');
    assert.match(del.body.error, /estado "scoring"|snapshot/i);

    const after = await getRound(round.id);
    assert.equal(after.id, round.id, 'la ronda debe sobrevivir al intento de borrado');
    assert.ok(after.snapshot, 'el snapshot debe seguir presente');
  });

  it('I-10: borrar una ronda con notas registradas se rechaza con 409 (guard de dominio)', () => {
    /*
     * El guard de notas se comprueba a nivel de dominio: una ronda en `draft` con
     * calificaciones registradas no puede borrarse, aunque su estado lo permitiera.
     */
    const state = createCleanTestState();
    const round = createRound(
      {
        id: 'round-matrix-10',
        name: 'Ronda con notas',
        modalityId: 'mod-on1',
        rulesetVersionId: 'ruleset-mundial-v1',
        judgePanel: {
          assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
          quorum: { mode: 'minimum_count', minJudgeCount: 2 },
        },
      },
      state,
      adminActor
    );
    assert.equal(round.status, 'draft');

    state.scores.push({
      id: 'score-matrix-10',
      roundId: round.id,
      dancerId: 'dan-1',
      judgeId: 'usr-juez-1',
      judgeName: 'Juez Uno',
      criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
      totalCriteria: 8,
      penalty: 0,
      finalScore: 8,
      timestamp: new Date().toISOString(),
      confirmed: true,
    } as any);

    assert.throws(
      () => deleteRound(round.id, state, adminActor),
      (err: any) => err instanceof JudgePanelDomainError && err.statusCode === 409
    );
    assert.equal(state.rounds!.length, 1, 'la ronda con notas debe sobrevivir');

    // Control: una ronda en draft sin notas ni snapshot sí se puede borrar.
    const clean = createRound(
      {
        id: 'round-matrix-10-clean',
        name: 'Ronda limpia',
        modalityId: 'mod-on1',
        rulesetVersionId: 'ruleset-mundial-v1',
        judgePanel: {
          assignedJudgeIds: ['usr-juez-1'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
      },
      state,
      adminActor
    );
    deleteRound(clean.id, state, adminActor);
    assert.equal(state.rounds!.length, 1, 'la ronda limpia debe eliminarse');
  });

  // ==========================================================================
  // Otras transiciones inválidas del ciclo
  // ==========================================================================

  it('I-11: abrir dos veces la misma ronda se rechaza con 409 (anti-recaptura de snapshot)', async () => {
    const round = await createHttpRound('round-matrix-11');

    const first = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    assert.equal(first.status, 200, 'la primera apertura debe prosperar');
    assert.ok(first.body.snapshot, 'la primera apertura captura el snapshot');

    const before = await getRound(round.id);
    const second = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    assert.equal(second.status, 409, 'el snapshot histórico no puede recapturarse');
    assert.match(second.body.error, /snapshot/i);

    // El rechazo NO puede recapturar el snapshot ni mover la versión.
    const after = await getRound(round.id);
    assert.equal(after.version, before.version, 'el rechazo no incrementa la versión');
    assert.equal(
      after.snapshot?.capturedAt,
      before.snapshot?.capturedAt,
      'el snapshot histórico no puede recapturarse'
    );
  });

  it('I-12: marcar READY o DRAFT fuera de su estado de origen se rechaza con 409', async () => {
    const draft = await createHttpRound('round-matrix-12-draft');
    const markDraft = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${draft.id}/draft`);
    assert.equal(markDraft.status, 409, 'una ronda en draft no puede volver a draft');
    assert.match(markDraft.body.error, /volver a "draft"/i);

    const open = await createHttpRound('round-matrix-12-open');
    await openAndScore(open.id);
    const markReady = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${open.id}/ready`);
    assert.equal(markReady.status, 409, 'una ronda abierta no puede marcarse como ready');
    assert.match(markReady.body.error, /estado actual: "scoring"/i);

    assert.equal((await getRound(draft.id)).status, 'draft');
    assert.equal((await getRound(open.id)).status, 'scoring');
  });
});
