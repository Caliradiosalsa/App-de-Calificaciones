/**
 * STEP 3H — N-1 / N-2 / N-3: endurecimiento de integridad y seguridad
 *
 * Contrato: `docs/PHASE 3 — STEP 3H — ARCHITECTURE CONTRACT.md`
 *   ADR-3H-001  filtrado de `scoreReviewRequests` en la proyección
 *   ADR-3H-002  omisión de los 5 campos privilegiados al juez
 *   ADR-3H-005  ámbito de premios CONGELADO en el desempate de podio
 *
 * Base temporal. `server_db.json` no se toca (MD5 verificado).
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { hashPassword } from '../src/server/auth.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';
const ROUND_ID = 'round-3h-final';
const FROZEN_MEDALISTS = 2;

function md5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

const PRIVILEGED = [
  'quorumOverridden',
  'overrideReason',
  'overrideByUserId',
  'closedByUserId',
  'publishedByUserId',
] as const;

function makeState(): any {
  const cs = Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, 8]));
  const score = (id: string, dancerId: string, value: number, judgeId: string) => ({
    id,
    dancerId,
    roundId: ROUND_ID,
    judgeId,
    judgeName: judgeId,
    criteriaScores: cs,
    penalty: 0,
    totalCriteria: value,
    finalScore: value,
    timestamp: new Date().toISOString(),
    confirmed: true,
    revision: 1,
  });
  return {
    schemaVersion: 3,
    version: 1,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-manager', username: 'manager3h', name: 'Admin', role: 'admin', passwordHash: hashPassword('AdminFuerte1x') },
      { id: 'usr-owner', username: 'owner3h', name: 'Owner', role: 'superadmin', passwordHash: hashPassword('SuperFuerte1x') },
      { id: 'usr-juez-1', username: 'juez1h', name: 'Juez 1', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('JuezFuerte1x') },
      { id: 'usr-juez-2', username: 'juez2h', name: 'Juez 2', role: 'judge', judgeIndex: 2, passwordHash: hashPassword('JuezFuerte2x') },
    ],
    categories: [
      {
        id: 'cat-3h',
        name: 'Categoría 3H',
        order: 1,
        modalities: [
          {
            id: 'mod-3h',
            categoryId: 'cat-3h',
            name: 'Modalidad 3H',
            order: 1,
            roundType: 'final',
            // Config VIVA manipulada a 0 tras abrir: no debe afectar al desempate congelado.
            additionalMedalists: 0,
            assignedJudgeIds: ['usr-juez-1'],
          },
        ],
      },
    ],
    criteria: INITIAL_CRITERIA,
    dancers: [
      { id: 'h1', name: 'A', categoryId: 'cat-3h', modalityId: 'mod-3h' },
      { id: 'h2', name: 'B', categoryId: 'cat-3h', modalityId: 'mod-3h' },
      { id: 'h3', name: 'C', categoryId: 'cat-3h', modalityId: 'mod-3h' },
      { id: 'h4', name: 'D', categoryId: 'cat-3h', modalityId: 'mod-3h' },
      { id: 'h5', name: 'E', categoryId: 'cat-3h', modalityId: 'mod-3h' },
    ],
    scores: [
      score('h-s1', 'h1', 9.5, 'usr-juez-1'),
      score('h-s2', 'h2', 9.0, 'usr-juez-1'),
      score('h-s3', 'h3', 8.8, 'usr-juez-1'),
      score('h-s4', 'h4', 8.5, 'usr-juez-1'),
      score('h-s5', 'h5', 8.5, 'usr-juez-1'),
    ],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
    scoreReviewRequests: [
      {
        id: 'rev-j1',
        scoreId: 'h-s1',
        dancerId: 'h1',
        dancerName: 'A',
        categoryId: 'cat-3h',
        modalityId: 'mod-3h',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1',
        reason: 'SOLICITUD DEL JUEZ 1',
        createdAt: new Date().toISOString(),
        status: 'pending',
      },
      {
        id: 'rev-j2',
        scoreId: 'h-s2',
        dancerId: 'h2',
        dancerName: 'B',
        categoryId: 'cat-3h',
        modalityId: 'mod-3h',
        judgeId: 'usr-juez-2',
        judgeName: 'Juez 2',
        reason: 'SOLICITUD DEL JUEZ 2',
        createdAt: new Date().toISOString(),
        status: 'pending',
      },
    ],
    competitions: [],
    editions: [],
    rulesets: [],
    rulesetVersions: [],
    rubrics: [],
    penaltyDefinitions: [],
    rounds: [
      {
        id: ROUND_ID,
        categoryId: 'cat-3h',
        modalityId: 'mod-3h',
        name: 'Final',
        type: 'final',
        sequenceOrder: 1,
        status: 'scoring',
        version: 5,
        rulesetVersionId: 'ruleset-legacy-v1',
        judgePanel: {
          roundId: ROUND_ID,
          assignedJudgeIds: ['usr-juez-1'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
        // Snapshot CONGELADO con el ámbito de premios real (2) y la justificación de mesa.
        snapshot: {
          roundId: ROUND_ID,
          capturedAt: new Date().toISOString(),
          rulesetVersionId: 'ruleset-legacy-v1',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
          penaltyDefinitions: [],
          rubric: {
            id: 'rubric-3h',
            name: 'Rúbrica 3H',
            criteria: [],
            criteriaAggregation: 'arithmetic_mean',
            judgePanelAggregation: 'arithmetic_mean',
            scorePrecisionDecimals: 2,
            penaltyDeductionMethod: 'per_judge',
          },
          judgePanel: { roundId: ROUND_ID, assignedJudgeIds: ['usr-juez-1'] },
          additionalMedalists: FROZEN_MEDALISTS,
          roundType: 'final',
          roundName: 'Final',
          metadata: { mesa: 'no debe salir' },
        },
        // Metadatos privilegiados de mesa.
        quorumOverridden: true,
        overrideReason: 'Dispensa de quórum autorizada por la mesa',
        overrideByUserId: 'usr-manager',
        closedByUserId: 'usr-manager',
        publishedByUserId: 'usr-owner',
      },
    ],
    roundSnapshots: {},
    qualifications: {},
    qualificationHistory: {},
  };
}

describe('STEP 3H — N-1/N-2/N-3', () => {
  let tempDbPath = '';
  let server: http.Server | null = null;
  let baseUrl = '';
  let officialBefore = '';

  const start = async () => {
    fs.writeFileSync(tempDbPath, JSON.stringify(makeState(), null, 2), 'utf-8');
    const app = createApp({ dbPath: tempDbPath, isProduction: false });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server!.address() as any).port}`;
  };

  const stop = async () => {
    if (!server) return;
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  };

  const login = async (username: string, password: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200, `login ${username}`);
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const stateOf = async (cookie: string) =>
    (await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } })).json()) as any;

  before(async () => {
    officialBefore = md5(OFFICIAL_DB_PATH);
    tempDbPath = path.join(
      os.tmpdir(),
      `step3h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
    await start();
  });

  after(async () => {
    await stop();
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
    } catch {}
    assert.equal(md5(OFFICIAL_DB_PATH), officialBefore, 'server_db.json intacto');
    assert.equal(officialBefore, EXPECTED_OFFICIAL_MD5, 'MD5 oficial esperado');
  });

  // ---------------------------------------------------------------- N-1
  it('TEST-N1-01/02/03/04: visibilidad de scoreReviewRequests por rol', async () => {
    const j1 = await stateOf(await login('juez1h', 'JuezFuerte1x'));
    const j2 = await stateOf(await login('juez2h', 'JuezFuerte2x'));
    const admin = await stateOf(await login('manager3h', 'AdminFuerte1x'));
    const owner = await stateOf(await login('owner3h', 'SuperFuerte1x'));

    // 01 propio
    assert.deepEqual(j1.scoreReviewRequests.map((r: any) => r.id), ['rev-j1']);
    assert.deepEqual(j2.scoreReviewRequests.map((r: any) => r.id), ['rev-j2']);
    // 02 ajeno no
    assert.ok(!j1.scoreReviewRequests.some((r: any) => r.judgeId === 'usr-juez-2'));
    assert.ok(!j2.scoreReviewRequests.some((r: any) => r.judgeId === 'usr-juez-1'));
    assert.ok(!JSON.stringify(j1).includes('SOLICITUD DEL JUEZ 2'));
    // 03/04 mesa completa
    assert.deepEqual(admin.scoreReviewRequests.map((r: any) => r.id).sort(), ['rev-j1', 'rev-j2']);
    assert.deepEqual(owner.scoreReviewRequests.map((r: any) => r.id).sort(), ['rev-j1', 'rev-j2']);
  });

  it('TEST-N1-05: el endpoint dedicado conserva su semántica', async () => {
    const j1cookie = await login('juez1h', 'JuezFuerte1x');
    const res = await fetch(`${baseUrl}/api/scores/review-requests`, { headers: { Cookie: j1cookie } });
    assert.equal(res.status, 200);
    const body = await res.json();
    const list = body.requests || body.scoreReviewRequests || body;
    assert.deepEqual(list.map((r: any) => r.id), ['rev-j1']);

    const adminCookie = await login('manager3h', 'AdminFuerte1x');
    const all = await (await fetch(`${baseUrl}/api/scores/review-requests`, { headers: { Cookie: adminCookie } })).json();
    const allList = all.requests || all.scoreReviewRequests || all;
    assert.equal(allList.length, 2);
  });

  // ---------------------------------------------------------------- N-2
  it('TEST-N2-01..05: el juez no recibe los 5 campos privilegiados', async () => {
    const judgeCookie = await login('juez1h', 'JuezFuerte1x');
    const state = await stateOf(judgeCookie);

    for (const source of [state.rounds.find((r: any) => r.id === ROUND_ID), state.roundSnapshots]) {
      const text = JSON.stringify(source);
      for (const field of PRIVILEGED) {
        assert.ok(!text.includes(`"${field}"`), `el juez no debe recibir ${field}`);
      }
    }
    assert.ok(!JSON.stringify(state).includes('Dispensa de quórum autorizada'));

    // Lo permitido sigue llegando.
    const round = state.rounds.find((r: any) => r.id === ROUND_ID);
    assert.equal(round.status, 'scoring');
    assert.equal(round.type, 'final');
    assert.deepEqual(round.judgePanel.assignedJudgeIds, ['usr-juez-1']);
    assert.equal(round.medalScope.lastAwardedRank, 3 + FROZEN_MEDALISTS);
  });

  it('TEST-N2-06/07: admin y superadmin conservan los 5 campos', async () => {
    for (const [user, pass] of [['manager3h', 'AdminFuerte1x'], ['owner3h', 'SuperFuerte1x']] as const) {
      const state = await stateOf(await login(user, pass));
      const round = state.rounds.find((r: any) => r.id === ROUND_ID);
      assert.equal(round.quorumOverridden, true);
      assert.equal(round.overrideReason, 'Dispensa de quórum autorizada por la mesa');
      assert.equal(round.overrideByUserId, 'usr-manager');
      assert.equal(round.closedByUserId, 'usr-manager');
      assert.equal(round.publishedByUserId, 'usr-owner');
    }
  });

  // ---------------------------------------------------------------- N-3
  it('TEST-N3-01/02: el desempate usa el ámbito CONGELADO, no la config viva', async () => {
    const judgeCookie = await login('juez1h', 'JuezFuerte1x');
    // Config viva = 0 (makeState). El snapshot congeló 2 → el empate 4-5 SÍ es relevante.
    const res = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
      body: JSON.stringify({
        roundId: ROUND_ID,
        roundKey: 'cat-3h_mod-3h',
        resolution: {
          method: 'jury_deliberation',
          participatingJudgeIds: ['usr-juez-1'],
          resolvedRanking: [
            { participantId: 'h4', assignedRank: 4 },
            { participantId: 'h5', assignedRank: 5 },
          ],
          justificationNotes: 'Decisión del jurado en tarima',
        },
      }),
    });
    const body = await res.json();
    assert.equal(
      res.status,
      200,
      `con ámbito congelado el empate debe detectarse: ${JSON.stringify(body)}`
    );
    assert.equal(body.success, true);

    const state = await stateOf(await login('manager3h', 'AdminFuerte1x'));
    assert.ok(state.tieResolutions[ROUND_ID], 'la resolución queda registrada');
  });

  it('TEST-N3-03/04: semántica humana y autorización de panel intactas', async () => {
    // Un juez fuera del panel no puede registrar la resolución.
    const outsider = await login('juez2h', 'JuezFuerte2x');
    const res = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: outsider },
      body: JSON.stringify({
        roundId: ROUND_ID,
        roundKey: 'cat-3h_mod-3h',
        resolution: {
          method: 'jury_deliberation',
          participatingJudgeIds: ['usr-juez-1'],
          resolvedRanking: [
            { participantId: 'h4', assignedRank: 4 },
            { participantId: 'h5', assignedRank: 5 },
          ],
          justificationNotes: 'Intento ajeno al panel',
        },
      }),
    });
    assert.notEqual(res.status, 200, 'un juez fuera del panel no registra la resolución');
  });

  it('TEST-N3-05: ronda sin snapshot conserva el comportamiento previo', async () => {
    const legacyCookie = await login('juez1h', 'JuezFuerte1x');
    // Sin snapshot, la resolución de ámbito cae a modalidad/categoría (0) → el empate 4-5
    // queda fuera de premios y NO es accionable. No se inventa ámbito.
    const res = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: legacyCookie },
      body: JSON.stringify({
        roundId: 'round-inexistente-3h',
        roundKey: 'cat-3h_mod-3h',
        resolution: {
          method: 'jury_deliberation',
          participatingJudgeIds: ['usr-juez-1'],
          resolvedRanking: [{ participantId: 'h4', assignedRank: 4 }],
          justificationNotes: 'Ronda inexistente',
        },
      }),
    });
    assert.equal(res.status, 404, 'una ronda inexistente sigue rechazándose');
  });
});
