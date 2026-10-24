/**
 * STEP 3F — IDENTIFICABILIDAD DE LA CUALIFICACIÓN SUPERADA (D2 / D6 / ADR-3F-002)
 *
 * La republicación NO borra en silencio la decisión de clasificación anterior:
 * el registro congelado nuevo la referencia en `supersedes` y el historial de
 * publicaciones la referencia en `qualificationRef`. Con ambos, la cadena
 * completa de registros de cualificación es reconstruible.
 *
 * Invariantes cubiertos:
 *  - S-01 el registro congelado nuevo lleva `supersedes` con el
 *    computedAt/computedByUserId/qualifiedCount/sourceSnapshotRef del anterior.
 *  - S-02 `publicationHistory[].qualificationRef` apunta al MISMO registro
 *    superado que declara `supersedes`.
 *  - S-03 el registro vigente NO es el anterior: la republicación produce un
 *    congelado distinto y el estado expone la cadena de referencias.
 *  - S-04 con varias reaperturas, la cadena COMPLETA de registros es
 *    reconstruible: el vigente + `supersedes` + los `qualificationRef` del
 *    historial identifican cada publicación superada.
 *  - S-05 el número de clasificados de la publicación superada es recuperable
 *    desde el historial (el resultado histórico no se pierde).
 *  - S-06 la referencia del snapshot no se desvía: el registro superado y el
 *    vigente apuntan al mismo snapshot de origen.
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
    `danza_3f_superseded_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

describe('STEP 3F: IDENTIFICABILIDAD DE LA CUALIFICACIÓN SUPERADA', () => {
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

  async function getQualification(id: string): Promise<any> {
    const res = await api(h.baseUrl, adminCookie, 'GET', `/api/rounds/${id}/qualification`);
    assert.equal(res.status, 200, `La cualificación de ${id} debe ser consultable`);
    return res.body;
  }

  async function storedQualification(id: string): Promise<any> {
    const res = await api(h.baseUrl, adminCookie, 'GET', '/api/state');
    assert.equal(res.status, 200);
    const record = res.body.qualifications?.[id];
    assert.ok(record, 'el registro de cualificación debe estar persistido en el estado');
    return record;
  }

  /** Abre, califica, cierra y publica la ronda. */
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

  async function reopenRound(id: string, reason = REOPEN_REASON): Promise<any> {
    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, { reason });
    assert.equal(res.status, 200, 'la reapertura debe aceptarse');
    return res.body.round;
  }

  // ==========================================================================
  // S-01 … S-03: la referencia al registro superado
  // ==========================================================================

  it('S-01: el registro congelado nuevo declara en `supersedes` la identidad del registro anterior', async () => {
    const id = 'rnd-superseded-01';
    await publishRound(id);
    const before = (await getQualification(id)).qualification;
    assert.ok(before);
    assert.equal(before.supersedes, undefined, 'la primera publicación no supera nada');

    await reopenRound(id);
    await postScore(id, 'dan-1', judge1Cookie, 6, 6);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});

    const after = (await getQualification(id)).qualification;
    assert.ok(after.supersedes, 'el registro nuevo debe declarar qué supera');
    assert.equal(after.supersedes.computedAt, before.computedAt);
    assert.equal(after.supersedes.computedByUserId, before.computedByUserId);
    assert.equal(after.supersedes.qualifiedCount, before.qualifiedCount);
    assert.equal(after.supersedes.sourceSnapshotRef, before.sourceSnapshotRef);
  });

  it('S-02: `publicationHistory[].qualificationRef` apunta al MISMO registro superado que declara `supersedes`', async () => {
    const id = 'rnd-superseded-02';
    await publishRound(id);
    const before = (await getQualification(id)).qualification;

    await reopenRound(id);
    await postScore(id, 'dan-1', judge1Cookie, 6, 6);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});

    const after = (await getQualification(id)).qualification;
    const entry = (await getRound(id)).publicationHistory[0];
    assert.ok(entry.qualificationRef, 'el historial debe referenciar el registro superado');
    assert.equal(entry.qualificationRef.computedAt, after.supersedes.computedAt);
    assert.equal(entry.qualificationRef.computedAt, before.computedAt);
    assert.equal(entry.qualificationRef.qualifiedCount, after.supersedes.qualifiedCount);
    assert.equal(entry.qualificationRef.sourceSnapshotRef, after.supersedes.sourceSnapshotRef);
  });

  it('S-03: la republicación produce un registro DISTINTO y el estado expone la referencia al anterior', async () => {
    const id = 'rnd-superseded-03';
    await publishRound(id);
    const before = (await getQualification(id)).qualification;

    await reopenRound(id);
    await postScore(id, 'dan-1', judge1Cookie, 6, 6);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});

    const stored = await storedQualification(id);
    assert.notEqual(stored.computedAt, before.computedAt, 'el registro vigente es un congelado nuevo');
    assert.equal(stored.roundId, id);
    assert.equal(stored.supersedes.computedAt, before.computedAt, 'el anterior sigue referenciado');
    assert.ok(Array.isArray(stored.assignments), 'el registro vigente expone su clasificación');
    assert.ok(
      stored.assignments.every((a: any) => typeof a.isQualified === 'boolean'),
      'cada participante tiene un `isQualified` del servidor'
    );
  });

  // ==========================================================================
  // S-04 … S-06: reconstruibilidad de la cadena
  // ==========================================================================

  it('S-04: con varias reaperturas la cadena COMPLETA de registros es reconstruible', async () => {
    const id = 'rnd-superseded-04';

    // Publicación 1.
    await publishRound(id);
    const q1 = (await getQualification(id)).qualification;
    assert.ok(q1);

    // Reapertura 1 + publicación 2.
    await reopenRound(id);
    await postScore(id, 'dan-1', judge1Cookie, 6, 6);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    const q2 = (await getQualification(id)).qualification;
    assert.ok(q2);
    assert.equal(q2.supersedes.computedAt, q1.computedAt);

    // Reapertura 2 + publicación 3.
    await reopenRound(id, 'Segunda reapertura formal con longitud suficiente');
    await postScore(id, 'dan-1', judge1Cookie, 7, 7);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    const q3 = (await getQualification(id)).qualification;
    assert.ok(q3);
    assert.equal(q3.supersedes.computedAt, q2.computedAt, 'el vigente supera al inmediatamente anterior');

    const round = await getRound(id);
    assert.equal(round.publicationHistory.length, 2, 'debe haber una entrada por reapertura');

    /*
     * La cadena completa es reconstruible: la publicación superada más antigua
     * (Q1) sigue identificada por la PRIMERA entrada del historial, y la
     * intermedia (Q2) por la segunda entrada y por `supersedes` del vigente.
     */
    const firstRef = round.publicationHistory[0].qualificationRef;
    const secondRef = round.publicationHistory[1].qualificationRef;
    assert.ok(firstRef, 'la primera publicación superada sigue identificada');
    assert.ok(secondRef, 'la segunda publicación superada sigue identificada');

    assert.equal(firstRef.computedAt, q1.computedAt, 'la entrada 1 identifica el registro Q1');
    assert.equal(secondRef.computedAt, q2.computedAt, 'la entrada 2 identifica el registro Q2');
    assert.equal(q3.supersedes.computedAt, q2.computedAt, 'el vigente identifica Q2');

    const identified = new Set<string>([
      q3.computedAt,
      q3.supersedes.computedAt,
      firstRef.computedAt,
      secondRef.computedAt,
    ]);
    assert.equal(identified.size, 3, 'los tres registros de la cadena son distinguibles');
  });

  it('S-05: el número de clasificados de la publicación superada es recuperable desde el historial', async () => {
    const id = 'rnd-superseded-05';
    await publishRound(id);
    const before = (await getQualification(id)).qualification;

    await reopenRound(id);
    // Se corrige la nota para cambiar el resultado antes de republicar.
    const state = (await api(h.baseUrl, adminCookie, 'GET', '/api/state')).body;
    const score = state.scores.find((s: any) => s.dancerId === 'dan-1');
    const correction = await api(h.baseUrl, adminCookie, 'PUT', `/api/scores/${score.id}`, {
      criteriaScores: { 'crit-tecnica': 6, 'crit-sabor': 6 },
      reason: 'Recalificacion administrativa posterior a la reapertura',
    });
    assert.equal(correction.status, 200);

    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    const after = (await getQualification(id)).qualification;

    const entry = (await getRound(id)).publicationHistory[0];
    assert.equal(
      entry.qualificationRef.qualifiedCount,
      before.qualifiedCount,
      'el historial conserva cuántos clasificados tenía la publicación superada'
    );
    assert.equal(
      entry.qualificationRef.qualifiedCount,
      after.supersedes.qualifiedCount,
      'el historial y `supersedes` concuerdan'
    );
  });

  it('S-06: el snapshot de origen no se desvía entre el registro superado y el vigente', async () => {
    const id = 'rnd-superseded-06';
    await publishRound(id);
    const before = (await getQualification(id)).qualification;
    const snapshotBefore = (await getRound(id)).snapshot;

    await reopenRound(id);
    await postScore(id, 'dan-1', judge1Cookie, 6, 6);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    const after = (await getQualification(id)).qualification;

    assert.equal(
      after.supersedes.sourceSnapshotRef,
      before.sourceSnapshotRef,
      'el registro superado y el vigente apuntan al mismo snapshot'
    );
    assert.equal(
      after.sourceSnapshotCapturedAt,
      snapshotBefore.capturedAt,
      'el vigente referencia el instante de captura original'
    );
    assert.equal(
      after.qualifyingSlotsAplicado,
      snapshotBefore.qualifyingSlots,
      'los cupos aplicados provienen del snapshot congelado'
    );
  });
});
