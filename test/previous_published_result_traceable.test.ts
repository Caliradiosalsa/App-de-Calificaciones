/**
 * STEP 3F — TRAZABILIDAD DEL RESULTADO PUBLICADO ANTERIOR (D6 / R4 / §10.2)
 *
 * Tras una reapertura y una republicación, el resultado publicado ANTERIOR debe
 * seguir siendo trazable: la publicación superada queda en `publicationHistory`
 * y el registro de cualificación congelado nuevo la referencia en `supersedes`.
 *
 * Invariantes cubiertos:
 *  - P-01 tras reabrir, la publicación anterior es reconstruible: la entrada de
 *    `publicationHistory` conserva `previousPublishedAt`/`previousPublishedByUserId`/
 *    `previousClosedAt`/`previousClosedByUserId`.
 *  - P-02 tras reabrir y republicar, la publicación anterior NO se borra del
 *    historial y convive con la nueva publicación.
 *  - P-03 el registro de cualificación PUBLICADO ANTERIOR sigue siendo
 *    identificable: el registro nuevo congelado lleva `supersedes` con el
 *    `computedAt`/`qualifiedCount` del anterior y `publicationHistory[].qualificationRef`
 *    apunta al registro superado.
 *  - P-04 republicar NO cambia el resultado histórico por editar la configuración
 *    viva: el snapshot congelado manda (el `qualifyingSlots` vivo no puede
 *    desviarse porque la configuración que afecta resultados está bloqueada
 *    desde OPEN) y el registro congelado no se recalcula en silencio.
 *  - P-05 la reapertura NO recaptura el snapshot: `capturedAt` es inmutable.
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
    `danza_3f_traceable_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

describe('STEP 3F: TRAZABILIDAD DEL RESULTADO PUBLICADO ANTERIOR', () => {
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

  async function reopenRound(id: string): Promise<any> {
    const res = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${id}/reopen`, {
      reason: REOPEN_REASON,
    });
    assert.equal(res.status, 200, 'la reapertura debe aceptarse');
    return res.body.round;
  }

  // ==========================================================================
  // P-01: la publicación anterior es reconstruible
  // ==========================================================================

  it('P-01: tras reabrir, la publicación anterior es reconstruible desde publicationHistory', async () => {
    const id = 'rnd-trace-01';
    const published = await publishRound(id);

    await reopenRound(id);
    const after = await getRound(id);

    assert.equal(after.publicationHistory.length, 1, 'debe quedar una entrada de historial');
    const entry = after.publicationHistory[0];
    assert.equal(entry.previousPublishedAt, published.publishedAt, 'la publicación superada es reconstruible');
    assert.equal(entry.previousPublishedByUserId, published.publishedByUserId);
    assert.equal(entry.previousClosedAt, published.closedAt);
    assert.equal(entry.previousClosedByUserId, published.closedByUserId);
    assert.ok(entry.supersededAt, 'la entrada registra el instante de la superación');
    assert.equal(entry.supersededByUserId, 'usr-super');
    assert.equal(entry.reason, REOPEN_REASON);
  });

  // ==========================================================================
  // P-02: el historial no se borra al republicar
  // ==========================================================================

  it('P-02: tras reabrir y republicar, la publicación anterior sigue en el historial y no se borra', async () => {
    const id = 'rnd-trace-02';
    const firstPublication = await publishRound(id);

    await reopenRound(id);
    await postScore(id, 'dan-1', judge1Cookie, 9, 9);
    const closed = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    assert.equal(closed.status, 200, 'la ronda debe cerrarse de nuevo');
    const republished = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    assert.equal(republished.status, 200, 'la ronda debe republicarse');

    const after = await getRound(id);
    assert.equal(after.status, 'published');
    assert.equal(after.publicationHistory.length, 1, 'el historial no debe perderse al republicar');
    assert.equal(
      after.publicationHistory[0].previousPublishedAt,
      firstPublication.publishedAt,
      'el historial sigue apuntando a la publicación superada'
    );
    assert.equal(
      after.publishedAt,
      republished.body.round.publishedAt,
      'la ronda registra la publicación vigente'
    );
    assert.notEqual(
      after.publishedAt,
      firstPublication.publishedAt,
      'la publicación vigente es distinta de la superada'
    );
  });

  // ==========================================================================
  // P-03: el registro de cualificación anterior sigue siendo identificable
  // ==========================================================================

  it('P-03: el registro de cualificación congelado nuevo referencia al anterior en `supersedes` y en `qualificationRef`', async () => {
    const id = 'rnd-trace-03';
    await publishRound(id);
    const before = await getQualification(id);
    assert.ok(before.qualification, 'la publicación debe haber congelado la cualificación');
    assert.equal(before.frozen, true);

    await reopenRound(id);
    await postScore(id, 'dan-1', judge1Cookie, 6, 6);
    const closed = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    assert.equal(closed.status, 200);
    const republished = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    assert.equal(republished.status, 200);

    const after = await getQualification(id);
    const frozen = after.qualification;
    assert.ok(frozen, 'la republicación debe volver a congelar la cualificación');
    assert.ok(frozen.supersedes, 'el registro nuevo debe referenciar al registro superado');
    assert.equal(
      frozen.supersedes.computedAt,
      before.qualification.computedAt,
      'el registro anterior sigue siendo identificable por su computedAt'
    );
    assert.equal(
      frozen.supersedes.qualifiedCount,
      before.qualification.qualifiedCount,
      'el registro anterior sigue siendo identificable por su qualifiedCount'
    );
    assert.equal(
      frozen.supersedes.sourceSnapshotRef,
      before.qualification.sourceSnapshotRef,
      'el registro anterior referencia el mismo snapshot de origen'
    );
    assert.notEqual(
      frozen.computedAt,
      before.qualification.computedAt,
      'el registro nuevo es un congelado distinto'
    );

    const entry = (await getRound(id)).publicationHistory[0];
    assert.ok(entry.qualificationRef, 'el historial debe apuntar al registro de cualificación superado');
    assert.equal(
      entry.qualificationRef.computedAt,
      frozen.supersedes.computedAt,
      'el historial y el registro nuevo apuntan al MISMO registro superado'
    );
    assert.equal(entry.qualificationRef.qualifiedCount, frozen.supersedes.qualifiedCount);
    assert.equal(entry.qualificationRef.sourceSnapshotRef, frozen.supersedes.sourceSnapshotRef);
  });

  // ==========================================================================
  // P-04: la configuración viva no puede cambiar el resultado histórico
  // ==========================================================================

  it('P-04: republicar NO recalcula el resultado histórico: manda el snapshot congelado', async () => {
    const id = 'rnd-trace-04';
    await publishRound(id);
    const before = await getQualification(id);
    const snapshotBefore = (await getRound(id)).snapshot;
    assert.ok(snapshotBefore, 'la ronda abierta debe tener snapshot');
    assert.equal(snapshotBefore.qualifyingSlots, 2, 'el snapshot congela los cupos de avance');

    await reopenRound(id);

    /*
     * La configuración viva que afecta los resultados está CONGELADA desde OPEN:
     * no puede desviarse del snapshot, así que no hay forma de "recalcular" la
     * clasificación histórico con otros cupos.
     */
    const drift = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${id}`, {
      qualifyingSlots: 5,
    });
    assert.equal(drift.status, 409, 'los cupos de avance no son editables con la ronda reabierta');

    // Lo que sí es editable (el nombre) no altera el registro congelado.
    const rename = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${id}`, {
      name: 'Ronda renombrada tras la reapertura',
    });
    assert.equal(rename.status, 200, 'el nombre sigue siendo editable');

    const afterReopen = await getQualification(id);
    assert.equal(afterReopen.frozen, true, 'sigue existiendo el registro congelado');
    assert.equal(
      afterReopen.qualification.computedAt,
      before.qualification.computedAt,
      'la reapertura NO recalcula la cualificación en silencio'
    );
    assert.deepEqual(
      afterReopen.qualification.assignments,
      before.qualification.assignments,
      'la clasificación congelada no cambia'
    );
    assert.equal(
      afterReopen.qualification.qualifyingSlotsAplicado,
      snapshotBefore.qualifyingSlots,
      'los cupos aplicados provienen del snapshot congelado'
    );
    assert.equal(afterReopen.derived, null, 'con registro congelado no se expone un cálculo en vivo');

    // Republicar vuelve a congelar, pero tomando el snapshot ORIGINAL.
    await postScore(id, 'dan-1', judge1Cookie, 9, 9);
    const closed = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    assert.equal(closed.status, 200);
    const republished = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    assert.equal(republished.status, 200);

    const afterRepublish = await getQualification(id);
    assert.equal(
      afterRepublish.qualification.qualifyingSlotsAplicado,
      snapshotBefore.qualifyingSlots,
      'la republicación sigue aplicando los cupos del snapshot, no los vivos'
    );
    assert.equal(
      afterRepublish.qualification.sourceSnapshotRef,
      before.qualification.sourceSnapshotRef,
      'la republicación referencia el MISMO snapshot original'
    );
  });

  // ==========================================================================
  // P-05: el snapshot no se recaptura
  // ==========================================================================

  it('P-05: la reapertura NO recaptura el snapshot: el histórico sigue siendo el mismo', async () => {
    const id = 'rnd-trace-05';
    await publishRound(id);
    const snapshotBefore = (await getRound(id)).snapshot;
    assert.ok(snapshotBefore?.capturedAt);

    await reopenRound(id);
    const afterReopen = await getRound(id);
    assert.equal(
      afterReopen.snapshot.capturedAt,
      snapshotBefore.capturedAt,
      'el snapshot conserva su instante de captura'
    );
    assert.deepEqual(
      afterReopen.snapshot.qualifyingSlots,
      snapshotBefore.qualifyingSlots,
      'la configuración congelada no se altera'
    );

    await postScore(id, 'dan-1', judge1Cookie, 9, 9);
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/close`, {});
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${id}/finalize`, {});
    const afterRepublish = await getRound(id);
    assert.equal(
      afterRepublish.snapshot.capturedAt,
      snapshotBefore.capturedAt,
      'la republicación tampoco recaptura el snapshot'
    );
  });
});
