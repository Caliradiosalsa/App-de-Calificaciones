/**
 * STEP 3F — Transición a DELIBERATING (D10 / ADR-3F-010 (iv))
 *
 * Demuestra que una ronda con un empate que exige debate NO se cierra: el cierre
 * responde 409 con `requiresDeliberation`, la ronda queda en `deliberating`, y solo
 * sale de ahí cuando un juez del panel registra la resolución humana. Comprueba
 * también la salida de emergencia por dispensa administrativa (`forceClose`).
 *
 * Invariantes cubiertos:
 *  - I-01 un empate en el podio de una ronda `final` produce `hasDebateTies`.
 *  - I-02 cerrar una ronda empatada responde 409 `round_deliberation_required` y la
 *        ronda queda en `deliberating` (auditado con `round_deliberation_entered`).
 *  - I-03 en `deliberating` el envío de notas se rechaza (409) pero el estado sigue
 *        siendo recuperable por la mesa de control.
 *  - I-04 registrar la resolución humana (POST /api/podium/tie-resolution) saca la
 *        ronda de `deliberating` a `scoring` (auditado con `round_deliberation_exited`)
 *        y entonces la ronda sí cierra.
 *  - I-05 `forceClose` + motivo >= 10 cierra la ronda aun con el empate sin resolver y
 *        audita `round_deliberation_overridden`.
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
  baseUrl: string;
  dbPath: string;
  close: () => Promise<void>;
}

async function startHarness(state: AppDatabaseState, label: string): Promise<Harness> {
  const dbPath = path.join(
    os.tmpdir(),
    `danza_3f_deliberating_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

async function auditEntries(baseUrl: string, cookie: string, action: string): Promise<any[]> {
  const res = await api(baseUrl, cookie, 'GET', `/api/audit?action=${action}&limit=1000`);
  assert.equal(res.status, 200);
  return Array.isArray(res.body?.entries) ? res.body.entries : [];
}

// ============================================================================
// SUITES
// ============================================================================

describe('STEP 3F: TRANSICIÓN A DELIBERATING', () => {
  let h: Harness;
  let adminCookie: string;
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
   * Crea una ronda `final` con dos participantes empatados en el podio.
   *
   * Los dos jueces del panel otorgan EXACTAMENTE la misma nota a `dan-1` y a `dan-2`
   * (`8.00`): el motor canónico les asigna el mismo puesto 1 y el empate cae dentro
   * del podio, que es el supuesto de `detectTies` que exige deliberación.
   */
  async function createTiedFinalRound(id: string): Promise<any> {
    const created = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds', {
      id,
      name: `Final empatada ${id}`,
      modalityId: 'mod-on1',
      type: 'final',
      rulesetVersionId: 'ruleset-mundial-v1',
      qualifyingSlots: 2,
      judgePanel: {
        assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
        quorum: { mode: 'minimum_count', minJudgeCount: 2 },
      },
    });
    assert.equal(created.status, 201, `No se pudo crear la ronda ${id}`);
    const round = created.body.round;

    const ready = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/ready`);
    assert.equal(ready.status, 200);

    const open = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    assert.equal(open.status, 200);

    for (const cookie of [judge1Cookie, judge2Cookie]) {
      const s1 = await api(h.baseUrl, cookie, 'POST', '/api/scores', {
        roundId: round.id,
        dancerId: 'dan-1',
        criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
      });
      assert.equal(s1.status, 200, 'la nota empatada de dan-1 debe aceptarse');
      const s2 = await api(h.baseUrl, cookie, 'POST', '/api/scores', {
        roundId: round.id,
        dancerId: 'dan-2',
        criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
      });
      assert.equal(s2.status, 200, 'la nota empatada de dan-2 debe aceptarse');
    }

    return round;
  }

  async function getRoundStatus(id: string): Promise<string> {
    const res = await api(h.baseUrl, adminCookie, 'GET', `/api/rounds/${id}`);
    assert.equal(res.status, 200);
    return res.body.round.status;
  }

  // ==========================================================================

  it('I-01: una ronda final con dos participantes empatados en el podio NO se puede cerrar (409) y queda en deliberating', async () => {
    const round = await createTiedFinalRound('round-deliberating-01');

    assert.equal(await getRoundStatus(round.id), 'scoring', 'la ronda está capturando notas');

    const close = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);
    assert.equal(close.status, 409, 'un empate sin resolver debe bloquear el cierre');
    assert.equal(close.body.code, 'round_deliberation_required');
    assert.equal(close.body.requiresDeliberation, true);
    assert.equal(close.body.roundId, round.id);

    assert.equal(
      await getRoundStatus(round.id),
      'deliberating',
      'la ronda debe quedar en deliberating tras el cierre bloqueado'
    );

    const entered = await auditEntries(h.baseUrl, adminCookie, 'round_deliberation_entered');
    assert.ok(
      entered.some((e) => e.roundId === round.id),
      'debe auditarse round_deliberation_entered'
    );

    const statusChanged = await auditEntries(h.baseUrl, adminCookie, 'round_status_changed');
    const entry = statusChanged.find((e) => e.roundId === round.id);
    assert.ok(entry, 'debe auditarse round_status_changed');
    assert.deepEqual(entry.newValue, { status: 'deliberating' });
  });

  it('I-02: en deliberating el envío de notas se rechaza (409) sin perder la deliberación', async () => {
    const round = await createTiedFinalRound('round-deliberating-02');
    const close = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);
    assert.equal(close.status, 409);
    assert.equal(await getRoundStatus(round.id), 'deliberating');

    const score = await api(h.baseUrl, judge1Cookie, 'POST', '/api/scores', {
      roundId: round.id,
      dancerId: 'dan-3',
      criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
    });
    assert.equal(score.status, 409, 'en deliberating no se admiten nuevas capturas');
    assert.equal(
      await getRoundStatus(round.id),
      'deliberating',
      'el rechazo de la nota no debe alterar el estado de la ronda'
    );

    // La nota rechazada NO debe haberse persistido: un 409 que deja escritura
    // fantasma cambiaría el ranking y el quórum de la ronda.
    const stateRes = await fetch(`${h.baseUrl}/api/state`, { headers: { Cookie: adminCookie } });
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json()) as { scores: { roundId?: string; dancerId: string }[] };
    const persistedForDan3 = state.scores.filter(
      (sc) => sc.roundId === round.id && sc.dancerId === 'dan-3'
    );
    assert.equal(
      persistedForDan3.length,
      0,
      'la nota rechazada en deliberating no debe existir en el estado'
    );
  });

  it('I-03: la resolución humana del jurado saca la ronda de deliberating a scoring y entonces sí cierra', async () => {
    const round = await createTiedFinalRound('round-deliberating-03');

    const blocked = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);
    assert.equal(blocked.status, 409);
    assert.equal(await getRoundStatus(round.id), 'deliberating');

    /*
     * La deliberación es autoritativa y la registra un juez del panel
     * (ruta real verificada en server.ts: POST /api/podium/tie-resolution).
     */
    const resolution = await api(h.baseUrl, judge1Cookie, 'POST', '/api/podium/tie-resolution', {
      roundId: round.id,
      resolution: {
        method: 'jury_deliberation',
        participatingJudgeIds: ['usr-juez-1', 'usr-juez-2'],
        resolvedRanking: [
          { participantId: 'dan-1', assignedRank: 1 },
          { participantId: 'dan-2', assignedRank: 2 },
        ],
        justificationNotes:
          'Deliberación del jurado: tras revisar las notas de ambos parejas se asigna el primer puesto a dan-1.',
      },
    });
    assert.equal(resolution.status, 200, 'la resolución del jurado debe registrarse');
    assert.equal(resolution.body.success, true);

    assert.equal(
      await getRoundStatus(round.id),
      'scoring',
      'con la resolución registrada la ronda sale de deliberating a scoring'
    );

    const exited = await auditEntries(h.baseUrl, adminCookie, 'round_deliberation_exited');
    assert.ok(
      exited.some((e) => e.roundId === round.id),
      'debe auditarse round_deliberation_exited'
    );

    const tieResolved = await auditEntries(h.baseUrl, adminCookie, 'tie_resolved');
    assert.ok(
      tieResolved.some((e) => e.roundId === round.id),
      'debe auditarse tie_resolved'
    );

    // Con la deliberación resuelta, el cierre sí procede.
    const close = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);
    assert.equal(close.status, 200, 'con la resolución registrada la ronda debe cerrar');
    assert.equal(close.body.round.status, 'closed');

    const closed = await auditEntries(h.baseUrl, adminCookie, 'round_closed');
    assert.ok(closed.some((e) => e.roundId === round.id), 'debe auditarse round_closed');
  });

  it('I-04: forceClose con motivo >= 10 cierra la ronda aun con el empate sin resolver y audita round_deliberation_overridden', async () => {
    const round = await createTiedFinalRound('round-deliberating-04');

    const blocked = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);
    assert.equal(blocked.status, 409, 'sin dispensa el cierre debe quedar bloqueado');
    assert.equal(await getRoundStatus(round.id), 'deliberating');

    const forced = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`, {
      forceClose: true,
      overrideReason: 'Cierre por dispensa administrativa: el jurado no alcanzó quórum para deliberar',
    });
    assert.equal(forced.status, 200, 'la dispensa administrativa justificada debe cerrar la ronda');
    assert.equal(forced.body.round.status, 'closed');

    const overridden = await auditEntries(h.baseUrl, adminCookie, 'round_deliberation_overridden');
    const entry = overridden.find((e) => e.roundId === round.id);
    assert.ok(entry, 'debe auditarse round_deliberation_overridden');
    assert.match(entry.details, /dispensa administrativa/i);

    const closed = await auditEntries(h.baseUrl, adminCookie, 'round_closed');
    assert.ok(closed.some((e) => e.roundId === round.id), 'debe auditarse round_closed');
  });

  it('I-05: forceClose sin motivo suficiente se rechaza (400) y la ronda sigue en deliberating', async () => {
    const round = await createTiedFinalRound('round-deliberating-05');

    const blocked = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);
    assert.equal(blocked.status, 409);

    const forced = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`, {
      forceClose: true,
      overrideReason: 'corto',
    });
    assert.equal(forced.status, 400, 'la dispensa exige un motivo de al menos 10 caracteres');
    assert.equal(
      await getRoundStatus(round.id),
      'deliberating',
      'una dispensa inválida no debe cerrar la ronda'
    );
  });
});
