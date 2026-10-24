/**
 * STEP 3F — Compatibilidad de lectura de snapshots históricos (D5 / §9)
 *
 * Un snapshot capturado ANTES de Step 3F no tiene `qualifyingSlots` ni
 * `qualificationRule`. Esa ausencia es un HECHO sobre el momento de captura, nunca un
 * error: todo consumidor lee `snapshot.X ?? round.X ?? (modalidad|categoría).X`.
 *
 * Invariantes cubiertos:
 *  - I-01 un snapshot legacy se lee sin error y la cualificación cae en el valor vivo
 *        de la ronda (`configured` según el valor de la ronda).
 *  - I-02 el empate en la frontera se sigue resolviendo con D3 (avanzan ambos) sobre
 *        un snapshot legacy.
 *  - I-03 una ronda legacy sin cupos ni en el snapshot ni en la ronda queda
 *        `configured: false` y nadie avanza (la cualificación no se rompe).
 *  - I-04 los medallistas adicionales caen al valor vivo de la modalidad cuando el
 *        snapshot legacy no los trae.
 *  - I-05 el snapshot legacy NO se reescribe: la ausencia permanece (fallback permanente,
 *        no parche transitorio).
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { computeRoundCanonicalResults } from '../src/services/judgePanelEngine.ts';
import type { AppDatabaseState } from '../src/types/scoring.ts';
import type { Round, RoundSnapshot } from '../src/types/domain.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

// ============================================================================
// SNAPSHOT LEGACY (capturado antes de Step 3F)
// ============================================================================

/**
 * Snapshot con la FORMA de Step 3E: panel, rúbrica, escala y penalizaciones.
 * NO tiene `qualifyingSlots`, `additionalMedalists`, `metadata`, `roundType`,
 * `roundName` ni `qualificationRule` (esos campos no existían antes de Step 3F).
 */
function createLegacySnapshot(roundId: string): RoundSnapshot {
  return {
    roundId,
    capturedAt: '2026-01-15T10:00:00.000Z',
    rulesetVersionId: 'ruleset-mundial-v1',
    rulesetVersionName: 'Reglamento Mundial v1',
    scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.1, 0.5] },
    penaltyDefinitions: [],
    rubric: {
      id: 'rubric-mundial-v1',
      rulesetVersionId: 'ruleset-mundial-v1',
      name: 'Rúbrica Mundial',
      version: 1,
      isLocked: true,
      criteria: [
        {
          id: 'crit-tecnica',
          rubricId: 'rubric-mundial-v1',
          name: 'Técnica',
          description: 'Técnica',
          weight: 1.0,
          scaleMin: 5,
          scaleMax: 10,
          stepIncrements: [0.1, 0.5],
          order: 1,
          active: true,
        },
        {
          id: 'crit-sabor',
          rubricId: 'rubric-mundial-v1',
          name: 'Sabor',
          description: 'Sabor',
          weight: 1.0,
          scaleMin: 5,
          scaleMax: 10,
          stepIncrements: [0.1, 0.5],
          order: 2,
          active: true,
        },
      ],
      criteriaAggregation: 'arithmetic_mean',
      judgePanelAggregation: 'arithmetic_mean',
      scorePrecisionDecimals: 2,
      penaltyDeductionMethod: 'per_judge',
      penaltyAuthorization: {
        policy: 'judge_and_admin',
        authorizedRoles: ['judge', 'admin', 'superadmin'],
      },
    },
    judgePanel: {
      roundId,
      assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
      quorum: { mode: 'minimum_count', minJudgeCount: 2 },
    },
  };
}

/**
 * Estado con dos rondas históricas:
 *  - `round-legacy`: cerrada, con snapshot legacy y `qualifyingSlots: 2` en la ronda.
 *  - `round-legacy-sin-cupos`: cerrada, con snapshot legacy y SIN cupos en ningún sitio.
 */
function createLegacyState(): AppDatabaseState {
  const panel = (roundId: string) => ({
    roundId,
    assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
    quorum: { mode: 'minimum_count' as const, minJudgeCount: 2 },
  });

  const baseRound = {
    categoryId: 'cat-salsa',
    modalityId: 'mod-on1',
    type: 'final' as const,
    sequenceOrder: 1,
    status: 'closed' as const,
    rulesetVersionId: 'ruleset-mundial-v1',
    isPanelLocked: true,
    closedAt: '2026-01-15T12:00:00.000Z',
    closedByUserId: 'usr-admin',
  };

  const roundLegacy: Round = {
    ...baseRound,
    id: 'round-legacy',
    name: 'Ronda Final heredada',
    judgePanel: panel('round-legacy'),
    snapshot: createLegacySnapshot('round-legacy'),
    qualifyingSlots: 2,
    version: 3,
  };

  const roundLegacyNoSlots: Round = {
    ...baseRound,
    id: 'round-legacy-sin-cupos',
    name: 'Ronda heredada sin cupos',
    sequenceOrder: 2,
    judgePanel: panel('round-legacy-sin-cupos'),
    snapshot: createLegacySnapshot('round-legacy-sin-cupos'),
    version: 3,
  };

  const score = (
    id: string,
    roundId: string,
    dancerId: string,
    judgeId: string,
    judgeName: string,
    totalCriteria: number
  ) => ({
    id,
    roundId,
    dancerId,
    judgeId,
    judgeName,
    criteriaScores: { 'crit-tecnica': totalCriteria, 'crit-sabor': totalCriteria },
    totalCriteria,
    penalty: 0,
    finalScore: totalCriteria,
    timestamp: '2026-01-15T11:00:00.000Z',
    confirmed: true,
  });

  return {
    schemaVersion: 3,
    version: 12,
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
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    rubrics: [],
    criteria: [
      { id: 'crit-tecnica', name: 'Técnica', order: 1, active: true },
      { id: 'crit-sabor', name: 'Sabor', order: 2, active: true },
    ],
    penaltyDefinitions: [],
    rounds: [roundLegacy, roundLegacyNoSlots],
    roundSnapshots: {
      'round-legacy': createLegacySnapshot('round-legacy'),
      'round-legacy-sin-cupos': createLegacySnapshot('round-legacy-sin-cupos'),
    },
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
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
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
    /*
     * dan-1 = 9.00 · dan-2 = 8.50 · dan-3 = 8.50 → el corte (2 cupos) cae dentro del
     * empate entre dan-2 y dan-3: ambos deben avanzar (D3).
     */
    scores: [
      score('sc-1', 'round-legacy', 'dan-1', 'usr-juez-1', 'Juez Uno', 9),
      score('sc-2', 'round-legacy', 'dan-1', 'usr-juez-2', 'Juez Dos', 9),
      score('sc-3', 'round-legacy', 'dan-2', 'usr-juez-1', 'Juez Uno', 8.5),
      score('sc-4', 'round-legacy', 'dan-2', 'usr-juez-2', 'Juez Dos', 8.5),
      score('sc-5', 'round-legacy', 'dan-3', 'usr-juez-1', 'Juez Uno', 8.5),
      score('sc-6', 'round-legacy', 'dan-3', 'usr-juez-2', 'Juez Dos', 8.5),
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
// HARNESS
// ============================================================================

interface Harness {
  baseUrl: string;
  dbPath: string;
  close: () => Promise<void>;
}

function makeTempDbPath(label: string): string {
  return path.join(
    os.tmpdir(),
    `danza_3f_legacy_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
  );
}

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

async function startHarness(dbPath: string): Promise<Harness> {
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

describe('STEP 3F: COMPATIBILIDAD DE LECTURA DE SNAPSHOTS LEGACY', () => {
  let h: Harness;
  let adminCookie: string;
  const dbPath = makeTempDbPath('main');

  before(async () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'server_db.json debe estar intacto al inicio del test'
    );

    fs.writeFileSync(dbPath, JSON.stringify(createLegacyState(), null, 2), 'utf-8');
    h = await startHarness(dbPath);
    adminCookie = await loginCookie(h.baseUrl, 'admin');
  });

  after(async () => {
    await h.close();
    cleanupTempDb(dbPath);
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json no debe ser modificado por estas pruebas'
    );
  });

  it('I-01: un snapshot legacy SIN qualifyingSlots/qualificationRule se lee sin error usando el valor vivo de la ronda', async () => {
    const res = await api(h.baseUrl, adminCookie, 'GET', '/api/rounds/round-legacy/qualification');
    assert.equal(res.status, 200, 'leer un snapshot legacy no debe producir error');

    assert.equal(res.body.roundId, 'round-legacy');
    assert.equal(res.body.roundStatus, 'closed');
    assert.equal(res.body.frozen, false, 'la ronda no está publicada: no hay registro congelado');

    const derived = res.body.derived;
    assert.ok(derived, 'debe derivarse la cualificación con el fallback de lectura');
    assert.equal(derived.configured, true, 'la ronda declara cupos: la cualificación aplica');
    assert.equal(derived.qualifyingSlots, 2, 'los cupos provienen del valor vivo de la ronda');
    assert.equal(derived.rule.mode, 'cut_line_tie_expansion');
    assert.equal(derived.rule.configured, true);
    assert.equal(derived.rule.maxQualifiers, 2);
    assert.equal(res.body.sourceSnapshotRef, 'round-legacy', 'el snapshot legacy sigue siendo la fuente');
  });

  it('I-02: el empate en la frontera se resuelve con D3 sobre un snapshot legacy', async () => {
    const res = await api(h.baseUrl, adminCookie, 'GET', '/api/rounds/round-legacy/qualification');
    assert.equal(res.status, 200);

    const derived = res.body.derived;
    assert.equal(derived.tieAtCut, true, 'el corte cayó dentro de un empate');
    assert.equal(derived.qualifiedCount, 3, 'avanzan los tres: el empate expande la frontera');
    assert.equal(derived.qualifyingSlots, 2, 'los cupos son el máximo, la excepción del empate es la regla D3');

    const byId = new Map<string, any>(
      derived.assignments.map((a: any) => [a.dancerId, a])
    );
    assert.equal(byId.get('dan-1').rank, 1);
    assert.equal(byId.get('dan-1').isQualified, true);

    // dan-2 y dan-3 comparten el puesto 2 (empate en la frontera): ambos avanzan.
    assert.equal(byId.get('dan-2').rank, 2);
    assert.equal(byId.get('dan-3').rank, 2);
    assert.equal(byId.get('dan-2').isQualified, true, 'el empatado que cae en el corte avanza');
    assert.equal(byId.get('dan-3').isQualified, true, 'el empatado que cae en el corte avanza');
  });

  it('I-03: una ronda legacy sin cupos ni en el snapshot ni en la ronda queda configured:false y nadie avanza', async () => {
    const res = await api(
      h.baseUrl,
      adminCookie,
      'GET',
      '/api/rounds/round-legacy-sin-cupos/qualification'
    );
    assert.equal(res.status, 200, 'la ausencia de cupos no es un error');

    const derived = res.body.derived;
    assert.ok(derived);
    assert.equal(derived.configured, false, 'sin cupos declarados no hay cualificación');
    assert.equal(derived.qualifyingSlots, 0);
    assert.equal(derived.qualifiedCount, 0);
    assert.equal(derived.tieAtCut, false);
    assert.equal(derived.rule.configured, false);
    assert.equal(derived.rule.mode, 'cut_line_tie_expansion', 'la regla congelada se reconstruye igual');
    assert.equal(derived.rule.maxQualifiers, 0);
    assert.ok(
      derived.assignments.every((a: any) => a.isQualified === false),
      'nadie avanza si la ronda no declara cupos'
    );
  });

  it('I-04: los medallistas adicionales caen al valor vivo de la modalidad cuando el snapshot legacy no los trae', async () => {
    const raw = JSON.parse(fs.readFileSync(dbPath, 'utf-8')) as AppDatabaseState;
    const round = (raw.rounds || []).find((r) => r.id === 'round-legacy') as Round;
    assert.ok(round);

    const summary = computeRoundCanonicalResults(round, raw);
    assert.ok(summary, 'los resultados canónicos deben poder calcularse con un snapshot legacy');
    assert.equal(summary.additionalMedalists, 1, 'el valor vivo de la modalidad se usa como fallback');
    assert.equal(summary.lastAwardedRank, 4, 'el podio ampliado se deriva del fallback');
    assert.deepEqual(summary.assignedJudgeIds, ['usr-juez-1', 'usr-juez-2'], 'manda el panel congelado');
  });

  it('I-05: el snapshot legacy NO se reescribe (la ausencia es permanente, no un parche transitorio)', async () => {
    const res = await api(h.baseUrl, adminCookie, 'GET', '/api/rounds/round-legacy');
    assert.equal(res.status, 200);

    const snapshot = res.body.round.snapshot as RoundSnapshot;
    assert.equal(snapshot.qualifyingSlots, undefined, 'el snapshot legacy no gana cupos por arte del servidor');
    assert.equal(snapshot.qualificationRule, undefined, 'el snapshot legacy no gana regla de corte');
    assert.equal(snapshot.additionalMedalists, undefined);
    assert.equal(snapshot.roundType, undefined);
    assert.equal(snapshot.roundName, undefined);
    assert.deepEqual(snapshot.metadata, undefined);
    assert.equal(snapshot.capturedAt, '2026-01-15T10:00:00.000Z', 'la captura original se conserva');
    assert.deepEqual(
      snapshot.judgePanel.assignedJudgeIds,
      ['usr-juez-1', 'usr-juez-2'],
      'el panel congelado histórico se conserva intacto'
    );
  });
});
