/**
 * STEP 3F — El snapshot sobrevive al reinicio (D5 / §16)
 *
 * Demuestra que el snapshot congelado (y la cualificación congelada) sobreviven a un
 * reinicio completo del servidor: la base temporal en `os.tmpdir()` se persiste, el
 * proceso se vuelve a levantar sobre el MISMO archivo y el snapshot recargado es
 * idéntico al congelado. También comprueba que la anti-recaptura sigue vigente
 * después del reinicio.
 *
 * Invariantes cubiertos:
 *  - I-01 tras reiniciar el servidor, la ronda conserva su snapshot idéntico.
 *  - I-02 el archivo persistido contiene el snapshot en `rounds[].snapshot` y en
 *        `roundSnapshots[roundId]` (la whitelist no lo descarta).
 *  - I-03 la colección `qualifications` (cualificación congelada al publicar) también
 *        sobrevive al reinicio.
 *  - I-04 tras el reinicio, reintentar abrir la ronda se sigue rechazando (409).
 *  - I-05 round-trip directo del `JsonStateStore`: persistir y recargar conserva el
 *        snapshot.
 */

import { test, describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import type { ServerDatabaseState } from '../server.ts';
import { JsonStateStore } from '../src/server/stateStore.ts';
import type { AppDatabaseState } from '../src/types/scoring.ts';
import type { RoundSnapshot } from '../src/types/domain.ts';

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
            additionalMedalists: 1,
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

interface Harness {
  baseUrl: string;
  close: () => Promise<void>;
}

/** Levanta el servidor sobre un archivo de base ya existente (no escribe nada). */
async function startHarnessOnPath(dbPath: string): Promise<Harness> {
  const app = createApp({ dbPath, isProduction: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as any;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function makeTempDbPath(label: string): string {
  return path.join(
    os.tmpdir(),
    `danza_3f_restart_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
  );
}

/** Elimina la base temporal y sus respaldos (los backups viven junto al archivo). */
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

describe('STEP 3F: EL SNAPSHOT SOBREVIVE AL REINICIO', () => {
  after(() => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json no debe ser modificado por estas pruebas'
    );
  });

  /**
   * Escenario completo: crear → abrir (congelar) → calificar → cerrar → publicar.
   * Devuelve la base temporal usada y el snapshot congelado.
   */
  async function buildScenario(label: string): Promise<{
    dbPath: string;
    roundId: string;
    snapshot: RoundSnapshot;
    closedAt?: string;
    publishedAt?: string;
  }> {
    const dbPath = makeTempDbPath(label);
    fs.writeFileSync(dbPath, JSON.stringify(createCleanTestState(), null, 2), 'utf-8');

    const h = await startHarnessOnPath(dbPath);
    try {
      const adminCookie = await loginCookie(h.baseUrl, 'admin');
      const judge1Cookie = await loginCookie(h.baseUrl, 'juez1');
      const judge2Cookie = await loginCookie(h.baseUrl, 'juez2');

      const created = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds', {
        id: 'round-restart',
        name: 'Ronda Final Reiniciable',
        modalityId: 'mod-on1',
        type: 'final',
        rulesetVersionId: 'ruleset-mundial-v1',
        qualifyingSlots: 2,
        metadata: { pista: 'Pista 3' },
        judgePanel: {
          assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
          quorum: { mode: 'minimum_count', minJudgeCount: 2 },
        },
      });
      assert.equal(created.status, 201);

      const ready = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds/round-restart/ready');
      assert.equal(ready.status, 200);

      const open = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds/round-restart/open');
      assert.equal(open.status, 200);
      const snapshot = open.body.snapshot as RoundSnapshot;

      for (const cookie of [judge1Cookie, judge2Cookie]) {
        const score = await api(h.baseUrl, cookie, 'POST', '/api/scores', {
          roundId: 'round-restart',
          dancerId: 'dan-1',
          criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
        });
        assert.equal(score.status, 200);
      }

      const close = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds/round-restart/close');
      assert.equal(close.status, 200, 'el cierre debe prosperar con quórum satisfecho');

      const finalize = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds/round-restart/finalize');
      assert.equal(finalize.status, 200, 'la publicación debe prosperar');

      return {
        dbPath,
        roundId: 'round-restart',
        snapshot,
        closedAt: finalize.body.round.closedAt,
        publishedAt: finalize.body.round.publishedAt,
      };
    } finally {
      await h.close();
    }
  }

  it('I-01: tras reiniciar el servidor, la ronda conserva un snapshot idéntico', async () => {
    const scenario = await buildScenario('i01');
    try {
      const h2 = await startHarnessOnPath(scenario.dbPath);
      try {
        const adminCookie = await loginCookie(h2.baseUrl, 'admin');
        const res = await api(h2.baseUrl, adminCookie, 'GET', `/api/rounds/${scenario.roundId}`);
        assert.equal(res.status, 200);

        const round = res.body.round;
        assert.equal(round.status, 'published', 'el estado de la ronda sobrevive al reinicio');
        assert.equal(round.closedAt, scenario.closedAt, 'closedAt sobrevive al reinicio');
        assert.equal(round.publishedAt, scenario.publishedAt, 'publishedAt sobrevive al reinicio');

        assert.ok(round.snapshot, 'el snapshot debe seguir presente tras el reinicio');
        assert.deepEqual(
          round.snapshot,
          scenario.snapshot,
          'el snapshot recargado debe ser idéntico al congelado'
        );
        assert.equal(round.snapshot.capturedAt, scenario.snapshot.capturedAt);
        assert.equal(round.snapshot.qualifyingSlots, 2);
        assert.deepEqual(round.snapshot.metadata, { pista: 'Pista 3' });
        assert.equal(round.snapshot.qualificationRule.mode, 'cut_line_tie_expansion');
        assert.deepEqual(round.snapshot.judgePanel.assignedJudgeIds, ['usr-juez-1', 'usr-juez-2']);
      } finally {
        await h2.close();
      }
    } finally {
      cleanupTempDb(scenario.dbPath);
    }
  });

  it('I-02: el archivo persistido contiene el snapshot en la ronda y en roundSnapshots', async () => {
    const scenario = await buildScenario('i02');
    try {
      const raw = JSON.parse(fs.readFileSync(scenario.dbPath, 'utf-8'));

      const persistedRound = (raw.rounds || []).find((r: any) => r.id === scenario.roundId);
      assert.ok(persistedRound, 'la ronda debe estar persistida');
      assert.ok(persistedRound.snapshot, 'la ronda persistida debe llevar su snapshot');
      assert.deepEqual(persistedRound.snapshot, scenario.snapshot);

      assert.ok(raw.roundSnapshots, 'debe existir la colección roundSnapshots');
      assert.ok(
        raw.roundSnapshots[scenario.roundId],
        'el snapshot debe estar indexado por id de ronda'
      );
      assert.deepEqual(raw.roundSnapshots[scenario.roundId], scenario.snapshot);
    } finally {
      cleanupTempDb(scenario.dbPath);
    }
  });

  it('I-03: la cualificación congelada al publicar también sobrevive al reinicio', async () => {
    const scenario = await buildScenario('i03');
    try {
      const raw = JSON.parse(fs.readFileSync(scenario.dbPath, 'utf-8'));
      assert.ok(raw.qualifications, 'la colección qualifications debe persistirse');
      assert.ok(
        raw.qualifications[scenario.roundId],
        'la cualificación congelada de la ronda debe persistirse'
      );
      assert.equal(raw.qualifications[scenario.roundId].qualifyingSlotsAplicado, 2);
      assert.equal(raw.qualifications[scenario.roundId].rule.mode, 'cut_line_tie_expansion');

      const h2 = await startHarnessOnPath(scenario.dbPath);
      try {
        const adminCookie = await loginCookie(h2.baseUrl, 'admin');
        const res = await api(h2.baseUrl, adminCookie, 'GET', `/api/rounds/${scenario.roundId}/qualification`);
        assert.equal(res.status, 200, 'la cualificación debe seguir consultable tras el reinicio');
        assert.equal(res.body.roundStatus, 'published');
        assert.equal(res.body.frozen, true);
        assert.ok(res.body.qualification, 'la cualificación congelada debe estar disponible');
        assert.equal(res.body.qualification.qualifyingSlotsAplicado, 2);
        assert.equal(res.body.derived, null, 'una ronda publicada no recalcula en silencio');
      } finally {
        await h2.close();
      }
    } finally {
      cleanupTempDb(scenario.dbPath);
    }
  });

  it('I-04: tras el reinicio, reintentar abrir la ronda se sigue rechazando con 409', async () => {
    const scenario = await buildScenario('i04');
    try {
      const h2 = await startHarnessOnPath(scenario.dbPath);
      try {
        const adminCookie = await loginCookie(h2.baseUrl, 'admin');
        const reopen = await api(h2.baseUrl, adminCookie, 'POST', `/api/rounds/${scenario.roundId}/open`);
        assert.equal(reopen.status, 409, 'el snapshot persistido impide la recaptura');
        assert.match(reopen.body.error, /estado "published"/i);
      } finally {
        await h2.close();
      }
    } finally {
      cleanupTempDb(scenario.dbPath);
    }
  });

  it('I-05: round-trip del JsonStateStore: persistir y recargar conserva el snapshot', () => {
    const dbPath = makeTempDbPath('i05');
    try {
      const state = createCleanTestState();
      const snapshot: RoundSnapshot = {
        roundId: 'round-store',
        capturedAt: '2026-01-01T00:00:00.000Z',
        rulesetVersionId: 'ruleset-mundial-v1',
        rulesetVersionName: 'Reglamento Mundial v1',
        scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.1, 0.5] },
        penaltyDefinitions: [],
        rubric: { id: 'rubric-x', rulesetVersionId: 'ruleset-mundial-v1', name: 'R', version: 1, isLocked: true, criteria: [], criteriaAggregation: 'arithmetic_mean', judgePanelAggregation: 'arithmetic_mean', scorePrecisionDecimals: 2, penaltyDeductionMethod: 'per_judge', penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge', 'admin', 'superadmin'] } },
        judgePanel: {
          roundId: 'round-store',
          assignedJudgeIds: ['usr-juez-1'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
        qualifyingSlots: 3,
        additionalMedalists: 2,
        metadata: { pista: 'Pista 7' },
        roundType: 'final',
        roundName: 'Ronda de prueba',
        qualificationRule: {
          mode: 'cut_line_tie_expansion',
          configured: true,
          maxQualifiers: 3,
          cutLineTie: 'all_tied_qualify',
          absentPolicy: 'excluded_from_candidates',
          version: 1,
        },
      };

      const store = new JsonStateStore({ filePath: dbPath, isProduction: false, skipDemoSeed: true });
      store.setState({
        ...state,
        schemaVersion: 3,
        rounds: [
          {
            id: 'round-store',
            modalityId: 'mod-on1',
            name: 'Ronda de prueba',
            type: 'final',
            sequenceOrder: 1,
            status: 'open',
            rulesetVersionId: 'ruleset-mundial-v1',
            judgePanel: snapshot.judgePanel,
            snapshot,
            version: 1,
          } as any,
        ],
        roundSnapshots: { 'round-store': snapshot },
      } as unknown as ServerDatabaseState);
      store.persist();

      const reloaded = new JsonStateStore({ filePath: dbPath, isProduction: false, skipDemoSeed: true });
      const state2 = reloaded.getState();
      const round2 = (state2.rounds || []).find((r) => r.id === 'round-store');
      assert.ok(round2, 'la ronda debe recargarse');
      assert.deepEqual(round2!.snapshot, snapshot, 'el snapshot recargado debe ser idéntico');
      assert.deepEqual(
        state2.roundSnapshots?.['round-store'],
        snapshot,
        'la colección roundSnapshots también debe recargarse'
      );
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});
