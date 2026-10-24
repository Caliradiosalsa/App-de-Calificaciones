/**
 * STEP 3F — CORRECCIÓN ADMINISTRATIVA Y SU FILA DE AUDITORÍA (D8 / §10.3)
 *
 * La corrección administrativa es el MECANISMO PREFERIDO frente al borrado
 * destructivo: nunca borra la nota, conserva motivo, revisión, actor y
 * timestamp, y deja una fila de auditoría `score_override` con el valor
 * anterior y el nuevo.
 *
 * Invariantes cubiertos:
 *  - A-01 PUT /api/scores/:id con motivo → 200: la revisión se incrementa (+1),
 *    se conserva la autoría del juez, se registra actor y timestamp de la
 *    corrección y la nota queda marcada como corrección administrativa.
 *  - A-02 la corrección deja una fila de auditoría `score_override` con
 *    `previousValue` (antes) y `newValue` (después).
 *  - A-03 sin motivo → 400: la nota NO se muta y NO se añade fila de auditoría.
 *  - A-04 la corrección NO borra la nota: sigue existiendo y conserva su autoría.
 *  - A-05 la auditoría es append-only: una segunda corrección no altera la fila
 *    de la primera.
 *  - A-06 correcciones encadenadas: cada una incrementa la revisión en +1 y
 *    conserva el rastro completo (antes/después) de cada paso.
 *  - A-07 el motivo se acepta en la clave `administrativeCorrectionReason` que la
 *    propia ruta documenta. El recorte de campos reservados (`stripReservedScoreFields`)
 *    se aplica a lo que se PERSISTE, no a lo que la ruta necesita LEER: el motivo
 *    se toma del cuerpo crudo. (Regresión detectada y corregida en Step 3F: leer el
 *    motivo del cuerpo ya recortado devolvía 400 en cualquier corrección.)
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
      { id: 'dan-4', name: 'Dancer Four', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '104' },
      { id: 'dan-5', name: 'Dancer Five', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '105' },
      { id: 'dan-6', name: 'Dancer Six', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '106' },
      { id: 'dan-7', name: 'Dancer Seven', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '107' },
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
    `danza_3f_correction_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

describe('STEP 3F: CORRECCIÓN ADMINISTRATIVA CON FILA DE AUDITORÍA', () => {
  let h: Harness;
  let adminCookie: string;
  let superCookie: string;
  let judge1Cookie: string;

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

  /** Crea una ronda abierta con una nota del juez 1 y devuelve el id de la nota. */
  async function createScoredRound(id: string, dancerId = 'dan-1'): Promise<string> {
    await createRound(id);
    const opened = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/open`, {});
    assert.equal(opened.status, 200, 'la ronda debe abrirse');
    const scored = await api(h.baseUrl, judge1Cookie, 'POST', '/api/scores', {
      roundId: id,
      dancerId,
      criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
    });
    assert.equal(scored.status, 200, 'la nota del juez debe aceptarse');
    return scored.body.score.id as string;
  }

  async function stateScores(): Promise<any[]> {
    const res = await api(h.baseUrl, adminCookie, 'GET', '/api/state');
    assert.equal(res.status, 200);
    return res.body.scores as any[];
  }

  async function overrideAudit(): Promise<any[]> {
    const res = await api(h.baseUrl, adminCookie, 'GET', '/api/audit?action=score_override&limit=1000');
    assert.equal(res.status, 200);
    return Array.isArray(res.body?.entries) ? res.body.entries : [];
  }

  // ==========================================================================
  // A-01 … A-02: la corrección con motivo
  // ==========================================================================

  it('A-01: la corrección administrativa con motivo incrementa la revisión y conserva autor y timestamp', async () => {
    const scoreId = await createScoredRound('rnd-corr-01');
    const before = (await stateScores()).find((s) => s.id === scoreId);
    assert.equal(before.revision, 1, 'la nota del juez arranca en revisión 1');
    assert.equal(before.isAdministrativeCorrection, undefined);

    const res = await api(h.baseUrl, adminCookie, 'PUT', `/api/scores/${scoreId}`, {
      criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
      reason: 'Correccion administrativa verificada en mesa de control',
    });
    assert.equal(res.status, 200, 'la corrección con motivo debe aceptarse');
    const score = res.body.score;
    assert.equal(score.revision, 2, 'la revisión debe incrementarse en +1');
    assert.equal(score.judgeId, 'usr-juez-1', 'la autoría del juez se conserva');
    assert.equal(score.judgeName, 'Juez Uno');
    assert.equal(score.isAdministrativeCorrection, true, 'la nota queda marcada como corrección');
    assert.equal(
      score.administrativeCorrectionByUserId,
      'usr-admin',
      'se registra el actor de la corrección'
    );
    assert.ok(score.administrativeCorrectionAt, 'se registra el timestamp de la corrección');
    assert.equal(
      score.administrativeCorrectionReason,
      'Correccion administrativa verificada en mesa de control',
      'el motivo queda registrado en la nota'
    );

    const persisted = (await stateScores()).find((s) => s.id === scoreId);
    assert.equal(persisted.revision, 2, 'la revisión corregida debe estar persistida');
    assert.equal(persisted.finalScore, 9, 'el valor corregido debe estar persistido');
  });

  it('A-02: la corrección deja una fila de auditoría `score_override` con el valor anterior y el nuevo', async () => {
    const scoreId = await createScoredRound('rnd-corr-02', 'dan-2');

    const res = await api(h.baseUrl, adminCookie, 'PUT', `/api/scores/${scoreId}`, {
      criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
      reason: 'Correccion administrativa verificada en mesa de control',
    });
    assert.equal(res.status, 200);

    const entries = await overrideAudit();
    const mine = entries.find((e) => e.participantId === 'dan-2');
    assert.ok(mine, 'debe existir una fila score_override para la corrección');
    assert.equal(mine.action, 'score_override');
    assert.equal(mine.userId, 'usr-admin', 'la fila identifica al actor de la corrección');
    assert.equal(mine.userRole, 'admin');
    assert.ok(mine.timestamp, 'la fila lleva timestamp');

    assert.deepEqual(
      mine.previousValue,
      {
        revision: 1,
        criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
        penalty: 0,
        finalScore: 8,
      },
      'la fila conserva el valor ANTERIOR'
    );
    assert.deepEqual(
      mine.newValue,
      {
        revision: 2,
        criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
        penalty: 0,
        finalScore: 9,
        reason: 'Correccion administrativa verificada en mesa de control',
        originalJudgeId: 'usr-juez-1',
      },
      'la fila conserva el valor NUEVO y la autoría original'
    );
  });

  // ==========================================================================
  // A-03: el motivo es obligatorio
  // ==========================================================================

  it('A-03: la corrección SIN motivo responde 400, no muta la nota y no audita', async () => {
    const scoreId = await createScoredRound('rnd-corr-03', 'dan-3');
    const before = (await stateScores()).find((s) => s.id === scoreId);
    const auditBefore = (await overrideAudit()).length;

    const res = await api(h.baseUrl, adminCookie, 'PUT', `/api/scores/${scoreId}`, {
      criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
    });
    assert.equal(res.status, 400, 'sin motivo la corrección debe rechazarse');
    assert.match(String(res.body.error), /motivo/i);

    const after = (await stateScores()).find((s) => s.id === scoreId);
    assert.equal(after.revision, before.revision, 'la revisión NO debe cambiar');
    assert.deepEqual(
      after.criteriaScores,
      before.criteriaScores,
      'los criterios NO deben cambiar'
    );
    assert.equal(after.finalScore, before.finalScore, 'la nota final NO debe cambiar');
    assert.equal(after.isAdministrativeCorrection, undefined, 'NO debe marcarse como corrección');

    const auditAfter = (await overrideAudit()).length;
    assert.equal(auditAfter, auditBefore, 'NO debe añadirse fila de auditoría sin motivo');
  });

  // ==========================================================================
  // A-04: la corrección no borra la nota
  // ==========================================================================

  it('A-04: la corrección NO borra la nota: sigue existiendo y conserva su autoría', async () => {
    const scoreId = await createScoredRound('rnd-corr-04', 'dan-4');

    const res = await api(h.baseUrl, adminCookie, 'PUT', `/api/scores/${scoreId}`, {
      criteriaScores: { 'crit-tecnica': 7, 'crit-sabor': 7 },
      reason: 'Reasignacion tecnica verificada por la mesa de control',
    });
    assert.equal(res.status, 200);

    const scores = await stateScores();
    const survivor = scores.find((s) => s.id === scoreId);
    assert.ok(survivor, 'la nota debe sobrevivir a la corrección');
    assert.equal(survivor.judgeId, 'usr-juez-1', 'la autoría del juez se conserva');
    assert.equal(survivor.roundId, 'rnd-corr-04', 'la nota sigue vinculada a su ronda');
    assert.equal(survivor.finalScore, 7);
  });

  // ==========================================================================
  // A-05 … A-06: auditoría append-only y correcciones encadenadas
  // ==========================================================================

  it('A-05: la auditoría es append-only: una segunda corrección no altera la fila de la primera', async () => {
    const scoreId = await createScoredRound('rnd-corr-05', 'dan-5');

    const first = await api(h.baseUrl, adminCookie, 'PUT', `/api/scores/${scoreId}`, {
      criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
      reason: 'Primera correccion administrativa verificada en mesa de control',
    });
    assert.equal(first.status, 200);
    const entriesAfterFirst = await overrideAudit();
    const firstEntry = entriesAfterFirst.find((e) => e.participantId === 'dan-5');
    assert.ok(firstEntry);
    const firstEntrySnapshot = JSON.parse(JSON.stringify(firstEntry));

    const second = await api(h.baseUrl, superCookie, 'PUT', `/api/scores/${scoreId}`, {
      criteriaScores: { 'crit-tecnica': 6, 'crit-sabor': 6 },
      reason: 'Segunda correccion administrativa verificada en mesa de control',
    });
    assert.equal(second.status, 200);

    const entriesAfterSecond = await overrideAudit();
    const forThisDancer = entriesAfterSecond.filter((e) => e.participantId === 'dan-5');
    assert.equal(
      forThisDancer.length,
      2,
      'la segunda corrección debe AÑADIR una fila, no reemplazar la anterior'
    );
    const stillThere = forThisDancer.find((e) => e.id === firstEntrySnapshot.id);
    assert.ok(stillThere, 'la fila de la primera corrección debe seguir existiendo');
    assert.deepEqual(
      stillThere,
      firstEntrySnapshot,
      'la fila de la primera corrección NO debe alterarse'
    );

    const newEntry = forThisDancer.find((e) => e.id !== firstEntrySnapshot.id);
    assert.ok(newEntry, 'debe existir la fila de la segunda corrección');
    assert.equal(newEntry.userId, 'usr-super', 'la segunda fila identifica a otro actor');
    assert.equal(newEntry.previousValue.revision, 2, 'el antes de la segunda corrección es la revisión 2');
    assert.equal(newEntry.newValue.revision, 3, 'el después de la segunda corrección es la revisión 3');
  });

  it('A-06: correcciones encadenadas: cada una incrementa la revisión en +1 y conserva el rastro completo', async () => {
    const scoreId = await createScoredRound('rnd-corr-06', 'dan-6');

    const revisions: number[] = [];
    for (const [tecnica, motivo] of [
      [9, 'Primera correccion administrativa verificada en mesa de control'],
      [8, 'Segunda correccion administrativa verificada en mesa de control'],
      [7, 'Tercera correccion administrativa verificada en mesa de control'],
    ] as Array<[number, string]>) {
      const res = await api(h.baseUrl, adminCookie, 'PUT', `/api/scores/${scoreId}`, {
        criteriaScores: { 'crit-tecnica': tecnica, 'crit-sabor': tecnica },
        reason: motivo,
      });
      assert.equal(res.status, 200, `la corrección con "${motivo}" debe aceptarse`);
      revisions.push(res.body.score.revision);
    }

    assert.deepEqual(revisions, [2, 3, 4], 'cada corrección debe incrementar la revisión en +1');

    const entries = await overrideAudit();
    const forThisDancer = entries.filter((e) => e.participantId === 'dan-6');
    assert.equal(forThisDancer.length, 3, 'debe haber una fila de auditoría por corrección');
    // La lista viene de más reciente a más antigua.
    assert.deepEqual(
      forThisDancer.map((e) => [e.previousValue.revision, e.newValue.revision]),
      [
        [3, 4],
        [2, 3],
        [1, 2],
      ],
      'cada fila encadena el antes y el después de su corrección'
    );
  });

  /*
   * REGRESIÓN CORREGIDA (Step 3F). `PUT /api/scores/:id` documenta y lee el motivo
   * en `administrativeCorrectionReason`, pero el recorte de campos reservados se
   * aplicaba ANTES de leerlo: la clave documentada quedaba inalcanzable y la ruta
   * respondía 400 a cualquier corrección, rompiendo además 18 pruebas preexistentes
   * de la suite (audit_trail, optimistic_concurrency_revision,
   * conflict_discard_local_state, judge_isolation_and_configurable_min_score,
   * code_review_regressions).
   *
   * Ahora el motivo se toma del cuerpo CRUDO y el recorte se aplica solo a lo que
   * se persiste (la clasificación nunca vive dentro de la nota: D2/ADR-3F-002).
   */
  it('A-07: el motivo se acepta en la clave `administrativeCorrectionReason` que la propia ruta lee', async () => {
    const scoreId = await createScoredRound('rnd-corr-07', 'dan-7');

    const res = await api(h.baseUrl, adminCookie, 'PUT', `/api/scores/${scoreId}`, {
      criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
      administrativeCorrectionReason: 'Correccion administrativa con la clave documentada',
    });

    assert.equal(
      res.status,
      200,
      'la ruta debe leer el motivo en `administrativeCorrectionReason` (cuerpo crudo) ' +
        'antes de recortar los campos reservados'
    );
    assert.equal(res.body.score.revision, 2);
    assert.equal(
      res.body.score.administrativeCorrectionReason,
      'Correccion administrativa con la clave documentada'
    );
  });
});
