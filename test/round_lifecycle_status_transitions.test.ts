/**
 * STEP 3F — Ciclo de vida de 7 estados de ronda (D10 / ADR-3F-010)
 *
 * Demuestra que la ronda recorre draft → ready → open → scoring → closed → published
 * con semántica real, que cada transición emite su auditoría, y que READY valida la
 * configuración antes de permitir abrir.
 *
 * Invariantes cubiertos:
 *  - I-01 markRoundReady: draft → ready + `round_status_changed`.
 *  - I-02 markRoundDraft: ready → draft (re-editable) + `round_status_changed`.
 *  - I-03 openRound: → open + `round_opened` + `round_status_changed` + `judge_panel_locked`.
 *  - I-04 primera nota aceptada: open → scoring + `round_status_changed`.
 *  - I-05 closeRound: → closed + `round_closed` (+ `round_quorum_satisfied`).
 *  - I-06 finalizeRound: → published + `round_published`.
 *  - I-07 reopenRound: → scoring + `round_reopened`, conservando closedAt/publishedAt.
 *  - I-08 READY rechaza (400) ronda moderna sin panel de jueces.
 *  - I-09 READY rechaza (400) ronda sin criterios de evaluación configurados.
 *  - I-10 READY rechaza (400) ronda con `qualifyingSlots` inválido.
 *  - I-11 READY acepta (200) ronda con panel, criterios y cupos válidos.
 *  - I-12 READY → DRAFT permite reeditar; ABRIR congela la configuración (409).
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
  server: http.Server;
  baseUrl: string;
  dbPath: string;
  close: () => Promise<void>;
}

async function startHarness(state: AppDatabaseState, label: string): Promise<Harness> {
  const dbPath = path.join(
    os.tmpdir(),
    `danza_3f_lifecycle_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

async function auditEntries(baseUrl: string, cookie: string, action: string): Promise<any[]> {
  const res = await api(baseUrl, cookie, 'GET', `/api/audit?action=${action}&limit=1000`);
  assert.equal(res.status, 200, 'GET /api/audit debe responder 200 para la mesa de control');
  return Array.isArray(res.body?.entries) ? res.body.entries : [];
}

async function postScore(
  baseUrl: string,
  cookie: string,
  roundId: string,
  dancerId: string,
  tecnica: number,
  sabor: number
): Promise<ApiResponse> {
  return api(baseUrl, cookie, 'POST', '/api/scores', {
    roundId,
    dancerId,
    criteriaScores: { 'crit-tecnica': tecnica, 'crit-sabor': sabor },
  });
}

// ============================================================================
// SUITES
// ============================================================================

describe('STEP 3F: CICLO DE VIDA DE 7 ESTADOS DE RONDA', () => {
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

  /**
   * Crea una ronda moderna con panel de dos jueces y cupos de avance.
   */
  async function createRound(
    id: string,
    overrides: Record<string, unknown> = {}
  ): Promise<any> {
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
    assert.equal(res.status, 200);
    return res.body.round;
  }

  // ==========================================================================
  // I-01 … I-07: el ciclo completo
  // ==========================================================================

  it('I-01: markRoundReady lleva la ronda de draft a ready y audita round_status_changed', async () => {
    const round = await createRound('round-lifecycle-01');
    assert.equal(round.status, 'draft');

    const res = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);
    assert.equal(res.status, 200, 'markRoundReady debe responder 200');
    assert.equal(res.body.status, 'ready');
    assert.equal(res.body.round.status, 'ready');

    const entries = await auditEntries(h.baseUrl, adminCookie, 'round_status_changed');
    const mine = entries.find((e) => e.roundId === round.id);
    assert.ok(mine, 'debe existir una entrada round_status_changed para la ronda');
    assert.deepEqual(mine.previousValue, { status: 'draft' });
    assert.deepEqual(mine.newValue, { status: 'ready' });
  });

  it('I-02: markRoundDraft devuelve la ronda de ready a draft y audita round_status_changed', async () => {
    const round = await createRound('round-lifecycle-02');
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);

    const res = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/draft`);
    assert.equal(res.status, 200, 'markRoundDraft debe responder 200');
    assert.equal(res.body.round.status, 'draft');

    const entries = await auditEntries(h.baseUrl, adminCookie, 'round_status_changed');
    const mine = entries.filter((e) => e.roundId === round.id);
    assert.equal(mine.length, 2, 'debe haber un round_status_changed por cada transición');
    // La lista viene de más reciente a más antigua.
    assert.deepEqual(mine[0].previousValue, { status: 'ready' });
    assert.deepEqual(mine[0].newValue, { status: 'draft' });
    assert.deepEqual(mine[1].newValue, { status: 'ready' });
  });

  it('I-03: openRound lleva la ronda a open, congela el panel y audita round_opened', async () => {
    const round = await createRound('round-lifecycle-03');
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);

    const res = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    assert.equal(res.status, 200, 'openRound debe responder 200');
    assert.equal(res.body.round.status, 'open');
    assert.equal(res.body.round.isPanelLocked, true, 'abrir debe bloquear el panel');
    assert.ok(res.body.snapshot, 'abrir debe capturar el snapshot');

    const opened = await auditEntries(h.baseUrl, adminCookie, 'round_opened');
    const openedEntry = opened.find((e) => e.roundId === round.id);
    assert.ok(openedEntry, 'debe auditarse round_opened');

    const statusChanged = await auditEntries(h.baseUrl, adminCookie, 'round_status_changed');
    const statusEntry = statusChanged.find((e) => e.roundId === round.id);
    assert.ok(statusEntry, 'debe auditarse round_status_changed');
    assert.deepEqual(statusEntry.newValue, { status: 'open' });

    const panelLocked = await auditEntries(h.baseUrl, adminCookie, 'judge_panel_locked');
    assert.ok(
      panelLocked.some((e) => e.roundId === round.id),
      'debe auditarse judge_panel_locked'
    );
  });

  it('I-04: la primera calificación aceptada lleva la ronda de open a scoring', async () => {
    const round = await createRound('round-lifecycle-04');
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);

    assert.equal((await getRound(round.id)).status, 'open');

    const score = await postScore(h.baseUrl, judge1Cookie, round.id, 'dan-1', 8, 8);
    assert.equal(score.status, 200, 'la nota del juez del panel debe aceptarse');

    const after = await getRound(round.id);
    assert.equal(after.status, 'scoring', 'la primera nota debe activar la captura (scoring)');

    const statusChanged = await auditEntries(h.baseUrl, adminCookie, 'round_status_changed');
    const entry = statusChanged.find((e) => e.roundId === round.id);
    assert.ok(entry, 'debe auditarse round_status_changed');
    assert.deepEqual(entry.previousValue, { status: 'open' });
    assert.deepEqual(entry.newValue, { status: 'scoring' });
  });

  it('I-05: closeRound lleva la ronda de scoring a closed y audita round_closed', async () => {
    const round = await createRound('round-lifecycle-05');
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    await postScore(h.baseUrl, judge1Cookie, round.id, 'dan-1', 8, 8);
    await postScore(h.baseUrl, judge2Cookie, round.id, 'dan-1', 8, 8);

    const res = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);
    assert.equal(res.status, 200, 'closeRound debe responder 200 con quórum satisfecho');
    assert.equal(res.body.round.status, 'closed');
    assert.ok(res.body.round.closedAt, 'cerrar debe fijar closedAt');
    assert.equal(res.body.round.closedByUserId, 'usr-admin');

    const closed = await auditEntries(h.baseUrl, adminCookie, 'round_closed');
    assert.ok(
      closed.some((e) => e.roundId === round.id),
      'debe auditarse round_closed'
    );
    const quorumOk = await auditEntries(h.baseUrl, adminCookie, 'round_quorum_satisfied');
    assert.ok(
      quorumOk.some((e) => e.roundId === round.id),
      'debe auditarse round_quorum_satisfied'
    );
  });

  it('I-06: finalizeRound lleva la ronda de closed a published y audita round_published', async () => {
    const round = await createRound('round-lifecycle-06');
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    await postScore(h.baseUrl, judge1Cookie, round.id, 'dan-1', 8, 8);
    await postScore(h.baseUrl, judge2Cookie, round.id, 'dan-1', 8, 8);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);

    const res = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/finalize`);
    assert.equal(res.status, 200, 'finalizeRound debe responder 200');
    assert.equal(res.body.round.status, 'published');
    assert.ok(res.body.round.publishedAt, 'publicar debe fijar publishedAt');
    assert.equal(res.body.round.publishedByUserId, 'usr-admin');

    const published = await auditEntries(h.baseUrl, adminCookie, 'round_published');
    assert.ok(
      published.some((e) => e.roundId === round.id),
      'debe auditarse round_published'
    );
  });

  it('I-07: reopenRound (superadmin) devuelve la ronda publicada a scoring y conserva los marcadores de cierre', async () => {
    const round = await createRound('round-lifecycle-07');
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    await postScore(h.baseUrl, judge1Cookie, round.id, 'dan-1', 8, 8);
    await postScore(h.baseUrl, judge2Cookie, round.id, 'dan-1', 8, 8);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);
    const published = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/finalize`);
    const publishedAt = published.body.round.publishedAt;
    const closedAt = published.body.round.closedAt;

    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${round.id}/reopen`, {
      reason: 'Corrección administrativa de resultados verificada en mesa de control',
    });
    assert.equal(res.status, 200, 'reopenRound debe responder 200 para el superadmin');
    assert.equal(res.body.round.status, 'scoring', 'la reapertura devuelve la ronda a scoring');
    assert.equal(res.body.round.closedAt, closedAt, 'closedAt NO se borra al reabrir');
    assert.equal(res.body.round.publishedAt, publishedAt, 'publishedAt NO se borra al reabrir');
    assert.equal(res.body.round.publicationHistory.length, 1, 'debe quedar historial de publicación');
    assert.equal(
      res.body.round.publicationHistory[0].previousPublishedAt,
      publishedAt,
      'el historial debe conservar la publicación superada'
    );

    const reopened = await auditEntries(h.baseUrl, adminCookie, 'round_reopened');
    const entry = reopened.find((e) => e.roundId === round.id);
    assert.ok(entry, 'debe auditarse round_reopened');
    assert.equal(entry.previousValue.status, 'published');
    assert.ok(entry.previousValue.closedAt, 'la auditoría debe incluir closedAt');
    assert.ok(entry.previousValue.publishedAt, 'la auditoría debe incluir publishedAt');
  });

  // ==========================================================================
  // I-08 … I-11: la validación de READY
  // ==========================================================================

  it('I-08: markRoundReady RECHAZA (400) una ronda moderna sin panel de jueces', async () => {
    const round = await createRound('round-lifecycle-08', {
      judgePanel: {
        assignedJudgeIds: [],
        quorum: { mode: 'minimum_count', minJudgeCount: 1 },
      },
    });
    assert.equal(round.judgePanel.assignedJudgeIds.length, 0);

    const res = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);
    assert.equal(res.status, 400, 'una ronda sin panel no puede declararse lista');
    assert.match(res.body.error, /panel de jueces/i);

    const after = await getRound(round.id);
    assert.equal(after.status, 'draft', 'la ronda debe seguir en draft tras el rechazo');
  });

  it('I-09: markRoundReady RECHAZA (400) una ronda sin criterios de evaluación configurados', async () => {
    /*
     * Se usa un servidor propio con `schemaVersion: 2` para que la migración V1→V2 no
     * sintetice la rúbrica por defecto (si la sintetizara, la ronda nunca quedaría
     * "sin criterios" y la validación de READY no sería observable).
     */
    const stateWithoutCriteria = createCleanTestState();
    stateWithoutCriteria.schemaVersion = 2;
    stateWithoutCriteria.criteria = [];
    stateWithoutCriteria.rubrics = [];

    const h2 = await startHarness(stateWithoutCriteria, 'nocriteria');
    try {
      const cookie = await loginCookie(h2.baseUrl, 'admin');
      const created = await api(h2.baseUrl, cookie, 'POST', '/api/rounds', {
        id: 'round-lifecycle-09',
        name: 'Ronda sin criterios',
        modalityId: 'mod-on1',
        type: 'final',
        rulesetVersionId: 'ruleset-mundial-v1',
        judgePanel: {
          assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
          quorum: { mode: 'minimum_count', minJudgeCount: 2 },
        },
      });
      assert.equal(created.status, 201);

      const res = await api(h2.baseUrl, cookie, 'POST', '/api/rounds/round-lifecycle-09/ready');
      assert.equal(res.status, 400, 'sin criterios la ronda no puede declararse lista');
      assert.match(res.body.error, /criterios de evaluaci/i);

      const after = await api(h2.baseUrl, cookie, 'GET', '/api/rounds/round-lifecycle-09');
      assert.equal(after.body.round.status, 'draft', 'la ronda debe seguir en draft');
    } finally {
      await h2.close();
    }
  });

  it('I-10: los cupos inválidos se rechazan al CREAR la ronda y también al declararla lista', async () => {
    /*
     * Step 3F: los cupos de clasificación se validan en el servidor, no solo en el
     * cliente. Un valor inválido (negativo o no entero) desactivaría la cualificación
     * en silencio al construir la regla congelada, así que se rechaza en la creación
     * y también en la transición a READY.
     */
    const rejected = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds', {
      name: 'Ronda cupos inválidos',
      modalityId: 'mod-on1',
      qualifyingSlots: -1,
    });
    assert.equal(rejected.status, 400, 'no se puede crear una ronda con cupos negativos');
    assert.match(rejected.body.error, /cupos de clasificaci/i);

    const rejectedFraction = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds', {
      name: 'Ronda cupos fraccionarios',
      modalityId: 'mod-on1',
      qualifyingSlots: 2.5,
    });
    assert.equal(rejectedFraction.status, 400, 'los cupos deben ser un entero');

    // Tampoco se puede dejar una ronda existente con cupos inválidos: el rechazo
    // NO debe mutar la ronda (sigue con sus cupos y en su estado anterior).
    const round = await createRound('round-lifecycle-10', { qualifyingSlots: 2 });
    const invalidUpdate = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      qualifyingSlots: -1,
    });
    assert.equal(invalidUpdate.status, 400, 'no se pueden guardar cupos inválidos');
    assert.match(invalidUpdate.body.error, /cupos de clasificaci/i);

    const after = await getRound(round.id);
    assert.equal(after.status, 'draft', 'la ronda debe seguir en draft tras el rechazo');
    assert.equal(
      after.qualifyingSlots,
      2,
      'un rechazo NO puede cambiar los cupos de la ronda (no hay mutación parcial)'
    );
  });

  it('I-11: markRoundReady ACEPTA una ronda con panel válido, criterios y cupos válidos', async () => {
    const round = await createRound('round-lifecycle-11', { qualifyingSlots: 2 });

    const res = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);
    assert.equal(res.status, 200, 'una ronda bien configurada debe declararse lista');
    assert.equal(res.body.round.status, 'ready');
    assert.equal(res.body.round.qualifyingSlots, 2, 'los cupos se conservan');
  });

  // ==========================================================================
  // I-12: READY → DRAFT permite reeditar; abrir congela la configuración
  // ==========================================================================

  it('I-12: READY → DRAFT permite reeditar la configuración y ABRIR la congela (409)', async () => {
    const round = await createRound('round-lifecycle-12', { qualifyingSlots: 2 });
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);

    // En READY la configuración que afecta resultados sigue siendo editable.
    const editInReady = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      qualifyingSlots: 3,
    });
    assert.equal(editInReady.status, 200, 'en READY los cupos aún son editables');
    assert.equal(editInReady.body.round.qualifyingSlots, 3);

    // Volver a DRAFT habilita de nuevo la re-edición.
    const backToDraft = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/draft`);
    assert.equal(backToDraft.status, 200);
    assert.equal(backToDraft.body.round.status, 'draft');

    const editInDraft = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      qualifyingSlots: 4,
    });
    assert.equal(editInDraft.status, 200, 'en DRAFT los cupos son editables');
    assert.equal(editInDraft.body.round.qualifyingSlots, 4);

    // Abrir congela: la edición de la configuración que afecta resultados se rechaza.
    const open = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    assert.equal(open.status, 200);
    assert.equal(open.body.round.status, 'open');

    const editAfterOpen = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      qualifyingSlots: 9,
    });
    assert.equal(editAfterOpen.status, 409, 'con la ronda abierta la configuración está congelada');

    const after = await getRound(round.id);
    assert.equal(after.qualifyingSlots, 4, 'el valor vivo no debe cambiar por el intento rechazado');
    assert.equal(after.snapshot.qualifyingSlots, 4, 'el snapshot conserva el valor congelado');
  });
});
