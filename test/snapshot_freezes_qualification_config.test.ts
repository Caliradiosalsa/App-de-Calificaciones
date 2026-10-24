/**
 * STEP 3F — Congelado del snapshot (D5 / ADR-3F-005)
 *
 * Demuestra que al abrir la ronda se congela TODO lo que afecta materialmente los
 * resultados oficiales (identidad, tipo, cupos de avance, medallistas adicionales,
 * metadatos y la regla de corte) y que ese congelado es un hecho puntual: ni la
 * edición posterior de la configuración viva lo altera, ni una reapertura lo
 * recaptura.
 *
 * Invariantes cubiertos:
 *  - I-01 al abrir, el snapshot contiene `qualifyingSlots`, `additionalMedalists`,
 *        `metadata`, `roundType`, `roundName` y `qualificationRule` con
 *        `mode:'cut_line_tie_expansion'`.
 *  - I-02 modificar la configuración viva DESPUÉS de abrir no altera el snapshot.
 *  - I-03 el snapshot NO se recaptura al reabrir (anti-recaptura).
 *  - I-04 con snapshot presente, el valor congelado de cupos manda sobre el valor vivo.
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { resolveQualifyingSlots } from '../src/services/qualificationEngine.ts';
import type { AppDatabaseState } from '../src/types/scoring.ts';
import type { Round, RoundSnapshot } from '../src/types/domain.ts';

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
        additionalMedalists: 0,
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
    `danza_3f_snapshot_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

describe('STEP 3F: CONGELADO DEL SNAPSHOT (D5)', () => {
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

  const ORIGINAL_NAME = 'Final Mundial Parejas';
  const ORIGINAL_METADATA = { pista: 'Pista 1', orden: 'A-01' };

  async function createRoundWithConfig(id: string): Promise<any> {
    const res = await api(h.baseUrl, adminCookie, 'POST', '/api/rounds', {
      id,
      name: ORIGINAL_NAME,
      modalityId: 'mod-on1',
      type: 'final',
      rulesetVersionId: 'ruleset-mundial-v1',
      qualifyingSlots: 2,
      metadata: { ...ORIGINAL_METADATA },
      judgePanel: {
        assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
        quorum: { mode: 'minimum_count', minJudgeCount: 2 },
      },
    });
    assert.equal(res.status, 201, `No se pudo crear la ronda ${id}`);
    return res.body.round;
  }

  async function getRound(id: string): Promise<any> {
    const res = await api(h.baseUrl, adminCookie, 'GET', `/api/rounds/${id}`);
    assert.equal(res.status, 200);
    return res.body.round;
  }

  // ==========================================================================

  it('I-01: al abrir, el snapshot congela cupos, medallistas, metadatos, tipo, nombre y la regla de corte', async () => {
    const round = await createRoundWithConfig('round-snapshot-01');

    const open = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    assert.equal(open.status, 200, 'la apertura debe prosperar');

    const snapshot = open.body.snapshot as RoundSnapshot;
    assert.ok(snapshot, 'la apertura debe capturar el snapshot');

    // Identidad congelada.
    assert.equal(snapshot.roundId, round.id);
    assert.equal(snapshot.roundName, ORIGINAL_NAME);
    assert.equal(snapshot.roundType, 'final');
    assert.ok(snapshot.capturedAt, 'el snapshot debe llevar su marca temporal de captura');

    // Configuración de resultados congelada.
    assert.equal(snapshot.qualifyingSlots, 2, 'los cupos de avance deben quedar congelados');
    assert.equal(snapshot.additionalMedalists, 1, 'los medallistas adicionales deben quedar congelados');
    assert.deepEqual(snapshot.metadata, ORIGINAL_METADATA, 'los metadatos deben quedar congelados');

    // Regla de corte congelada (D2/D3).
    assert.ok(snapshot.qualificationRule, 'debe congelarse la regla de cualificación');
    assert.equal(snapshot.qualificationRule.mode, 'cut_line_tie_expansion');
    assert.equal(snapshot.qualificationRule.configured, true);
    assert.equal(snapshot.qualificationRule.maxQualifiers, 2);
    assert.equal(snapshot.qualificationRule.cutLineTie, 'all_tied_qualify');
    assert.equal(snapshot.qualificationRule.absentPolicy, 'excluded_from_candidates');
    assert.equal(snapshot.qualificationRule.version, 1);

    // El panel y la rúbrica congelados se conservan (invariante Step 3E).
    assert.deepEqual(snapshot.judgePanel.assignedJudgeIds, ['usr-juez-1', 'usr-juez-2']);
  });

  it('I-02: modificar la configuración viva DESPUÉS de abrir NO altera el snapshot', async () => {
    const round = await createRoundWithConfig('round-snapshot-02');
    const open = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    assert.equal(open.status, 200);
    const frozen = open.body.snapshot as RoundSnapshot;

    // El nombre sigue siendo editable hasta el cierre: el snapshot conserva el original.
    const rename = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      name: 'Final Mundial Parejas (corregida)',
    });
    assert.equal(rename.status, 200, 'el nombre es editable mientras la ronda no está cerrada');

    // La configuración que afecta resultados ya está congelada: se rechaza con 409.
    const slots = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      qualifyingSlots: 9,
    });
    assert.equal(slots.status, 409, 'los cupos no se editan con la ronda abierta');

    const metadata = await api(h.baseUrl, adminCookie, 'PUT', `/api/rounds/${round.id}`, {
      metadata: { pista: 'Pista 9' },
    });
    assert.equal(metadata.status, 409, 'los metadatos no se editan con la ronda abierta');

    const after = await getRound(round.id);
    assert.equal(after.name, 'Final Mundial Parejas (corregida)', 'el nombre vivo sí cambió');
    assert.equal(after.qualifyingSlots, 2, 'los cupos vivos no cambiaron');
    assert.deepEqual(after.metadata, ORIGINAL_METADATA, 'los metadatos vivos no cambiaron');

    // El snapshot conserva la captura puntual.
    assert.equal(after.snapshot.roundName, ORIGINAL_NAME, 'el snapshot conserva el nombre original');
    assert.equal(after.snapshot.qualifyingSlots, 2);
    assert.deepEqual(after.snapshot.metadata, ORIGINAL_METADATA);
    assert.equal(after.snapshot.capturedAt, frozen.capturedAt);
  });

  it('I-03: el snapshot NO se recaptura al reabrir (anti-recaptura)', async () => {
    const round = await createRoundWithConfig('round-snapshot-03');
    const open = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);
    assert.equal(open.status, 200);
    const frozen = open.body.snapshot as RoundSnapshot;

    for (const cookie of [judge1Cookie, judge2Cookie]) {
      const score = await api(h.baseUrl, cookie, 'POST', '/api/scores', {
        roundId: round.id,
        dancerId: 'dan-1',
        criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
      });
      assert.equal(score.status, 200);
    }

    const close = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/close`);
    assert.equal(close.status, 200, 'el cierre debe prosperar con quórum satisfecho');

    const finalize = await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/finalize`);
    assert.equal(finalize.status, 200);

    const reopen = await api(h.baseUrl, superCookie, 'POST', `/api/rounds/${round.id}/reopen`, {
      reason: 'Corrección administrativa autorizada para verificar el congelado del snapshot',
    });
    assert.equal(reopen.status, 200, 'la reapertura debe prosperar');
    assert.equal(reopen.body.round.status, 'scoring');

    const after = await getRound(round.id);
    assert.equal(after.snapshot.capturedAt, frozen.capturedAt, 'el snapshot no se recaptura');
    assert.equal(after.snapshot.roundId, frozen.roundId);
    assert.equal(after.snapshot.qualifyingSlots, frozen.qualifyingSlots);
    assert.equal(after.snapshot.additionalMedalists, frozen.additionalMedalists);
    assert.equal(after.snapshot.roundName, frozen.roundName);
    assert.deepEqual(after.snapshot.metadata, frozen.metadata);
    assert.deepEqual(after.snapshot.qualificationRule, frozen.qualificationRule);
    assert.deepEqual(after.snapshot.judgePanel, frozen.judgePanel);
  });

  it('I-04: con snapshot presente, el valor congelado de cupos manda sobre el valor vivo', async () => {
    const round = await createRoundWithConfig('round-snapshot-04');
    await api(h.baseUrl, adminCookie, 'POST', `/api/rounds/${round.id}/open`);

    const after = await getRound(round.id);
    const snapshot = after.snapshot as RoundSnapshot;

    // Se simula una configuración viva divergente (por ejemplo, una restauración antigua).
    const liveDivergent = { ...after, qualifyingSlots: 99 } as unknown as Round;

    assert.equal(
      resolveQualifyingSlots(liveDivergent, snapshot),
      2,
      'con snapshot, el valor congelado de cupos es el que manda'
    );
    assert.equal(
      resolveQualifyingSlots(liveDivergent, undefined),
      99,
      'sin snapshot, se usa el valor vivo de la ronda (fallback de lectura)'
    );
  });
});
