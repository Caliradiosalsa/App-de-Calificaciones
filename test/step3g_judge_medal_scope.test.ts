/**
 * STEP 3G — AC-3G-23 / ADR-3G-016: ámbito premiado DERIVADO para el juez
 *
 * Contrato: §8.2 (oculta `additionalMedalists`), §8.6 y AC-3G-23 (la UI de empate del
 * juez no puede degradarse). Decisión del operador (opción "c"): el servidor oculta la
 * configuración y entrega `medalScope.lastAwardedRank`; el cliente lo consume.
 *
 * Este test demuestra la equivalencia funcional: con el valor derivado, el cálculo del
 * juez produce el MISMO ámbito de empate que el del administrador (que sí ve la config),
 * y sin él el empate se degradaría a "fuera de premios".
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
import { calculateRoundResults } from '../src/utils/roundResults.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function md5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

const ADDITIONAL_MEDALISTS = 2;
const ROUND_ID = 'round-3gm-final';

function makeState(): any {
  const criteriaScores = Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, 8]));
  return {
    schemaVersion: 3,
    version: 1,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'admin3gm', name: 'Admin', role: 'admin', passwordHash: hashPassword('AdminFuerte1x') },
      { id: 'usr-juez-1', username: 'juez3gm', name: 'Juez', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('JuezFuerte1x') },
    ],
    categories: [
      {
        id: 'cat-3gm',
        name: 'Cat 3GM',
        order: 1,
        modalities: [
          {
            id: 'mod-3gm',
            categoryId: 'cat-3gm',
            name: 'Mod 3GM',
            order: 1,
            roundType: 'final',
            additionalMedalists: ADDITIONAL_MEDALISTS,
            assignedJudgeIds: ['usr-juez-1'],
          },
          {
            // Modalidad SIN ronda: el juez debe seguir recibiendo el ámbito derivado.
            id: 'mod-3gm-sin-ronda',
            categoryId: 'cat-3gm',
            name: 'Mod sin ronda',
            order: 2,
            additionalMedalists: 4,
            assignedJudgeIds: ['usr-juez-1'],
          },
        ],
      },
    ],
    criteria: INITIAL_CRITERIA,
    dancers: [
      { id: 'd1', name: 'A', categoryId: 'cat-3gm', modalityId: 'mod-3gm' },
      { id: 'd2', name: 'B', categoryId: 'cat-3gm', modalityId: 'mod-3gm' },
      { id: 'd3', name: 'C', categoryId: 'cat-3gm', modalityId: 'mod-3gm' },
      { id: 'd4', name: 'D', categoryId: 'cat-3gm', modalityId: 'mod-3gm' },
      { id: 'd5', name: 'E', categoryId: 'cat-3gm', modalityId: 'mod-3gm' },
    ],
    // Empate en los puestos 4-5: con additionalMedalists=2 el último puesto premiado es 5,
    // así que es un empate en la frontera de medalla (relevante para el desempate).
    scores: [
      { id: 's1', dancerId: 'd1', roundId: ROUND_ID, judgeId: 'usr-juez-1', judgeName: 'Juez', criteriaScores, penalty: 0, totalCriteria: 9.5, finalScore: 9.5, timestamp: new Date().toISOString(), confirmed: true, revision: 1 },
      { id: 's2', dancerId: 'd2', roundId: ROUND_ID, judgeId: 'usr-juez-1', judgeName: 'Juez', criteriaScores, penalty: 0, totalCriteria: 9.0, finalScore: 9.0, timestamp: new Date().toISOString(), confirmed: true, revision: 1 },
      { id: 's3', dancerId: 'd3', roundId: ROUND_ID, judgeId: 'usr-juez-1', judgeName: 'Juez', criteriaScores, penalty: 0, totalCriteria: 8.8, finalScore: 8.8, timestamp: new Date().toISOString(), confirmed: true, revision: 1 },
      { id: 's4', dancerId: 'd4', roundId: ROUND_ID, judgeId: 'usr-juez-1', judgeName: 'Juez', criteriaScores, penalty: 0, totalCriteria: 8.5, finalScore: 8.5, timestamp: new Date().toISOString(), confirmed: true, revision: 1 },
      { id: 's5', dancerId: 'd5', roundId: ROUND_ID, judgeId: 'usr-juez-1', judgeName: 'Juez', criteriaScores, penalty: 0, totalCriteria: 8.5, finalScore: 8.5, timestamp: new Date().toISOString(), confirmed: true, revision: 1 },
    ],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
    scoreReviewRequests: [],
    competitions: [{ id: 'comp-3gm', name: 'Comp 3GM', activeEditionId: 'ed-3gm' }],
    editions: [
      {
        id: 'ed-3gm',
        competitionId: 'comp-3gm',
        name: 'Edición 3GM',
        activeRulesetVersionId: 'ruleset-legacy-v1',
        additionalMedalists: 3,
        metadata: { canario: 'EDITION_META' },
      },
    ],
    rulesets: [],
    rulesetVersions: [],
    rubrics: [],
    penaltyDefinitions: [],
    rounds: [
      {
        id: ROUND_ID,
        categoryId: 'cat-3gm',
        modalityId: 'mod-3gm',
        name: 'Final',
        type: 'final',
        sequenceOrder: 1,
        status: 'published',
        version: 3,
        rulesetVersionId: 'ruleset-legacy-v1',
        judgePanel: { roundId: ROUND_ID, assignedJudgeIds: ['usr-juez-1'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
        qualifyingSlots: 3,
        metadata: { mesa: 'secreto' },
        closedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString(),
      },
    ],
    roundSnapshots: {},
    qualifications: {},
    qualificationHistory: {},
  };
}

describe('STEP 3G — AC-3G-23: medalScope derivado', () => {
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
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  before(async () => {
    officialBefore = md5(OFFICIAL_DB_PATH);
    tempDbPath = path.join(
      os.tmpdir(),
      `step3g_medal_scope_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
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

  it('M-01: el juez recibe medalScope y NO la configuración', async () => {
    const judge = await login('juez3gm', 'JuezFuerte1x');
    const state = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judge } })).json();
    const round = state.rounds.find((r: any) => r.id === ROUND_ID);
    assert.ok(round, 'la ronda debe llegar al juez');
    assert.equal(round.medalScope.lastAwardedRank, 3 + ADDITIONAL_MEDALISTS);
    assert.equal(round.additionalMedalists, undefined, 'configuración oculta');
    assert.equal(round.qualifyingSlots, undefined, 'cupos ocultos');
    assert.equal(round.metadata, undefined, 'metadatos ocultos');
    assert.equal(round.version, undefined, 'token de concurrencia oculto');
    assert.equal(
      state.categories[0].modalities[0].additionalMedalists,
      undefined,
      'config de modalidad oculta'
    );
    // La membresía SÍ se conserva (ADR-3G-015).
    assert.deepEqual(round.judgePanel.assignedJudgeIds, ['usr-juez-1']);
  });

  it('M-02: el admin conserva la configuración y no necesita medalScope', async () => {
    const admin = await login('admin3gm', 'AdminFuerte1x');
    const state = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: admin } })).json();
    assert.equal(state.categories[0].modalities[0].additionalMedalists, ADDITIONAL_MEDALISTS);
    const round = state.rounds.find((r: any) => r.id === ROUND_ID);
    assert.equal(round.additionalMedalists, undefined, 'la ronda no tiene el campo: vive en la modalidad');
    assert.equal(round.medalScope, undefined, 'medalScope es exclusivo del perfil de juez');
  });

  it('M-04: modalidad SIN ronda también recibe el ámbito derivado (y no la config)', async () => {
    const judge = await login('juez3gm', 'JuezFuerte1x');
    const state = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judge } })).json();
    const modality = state.categories[0].modalities.find((m: any) => m.id === 'mod-3gm-sin-ronda');
    assert.ok(modality, 'la modalidad sin ronda debe existir');
    assert.equal(modality.additionalMedalists, undefined, 'config de modalidad oculta');
    assert.equal(modality.medalScope.lastAwardedRank, 3 + 4, 'ámbito derivado presente');
    assert.equal(state.categories[0].medalScope, undefined, 'la categoría no declara medallettas aquí');
  });

  it('M-07: un medalScope inyectado por el cliente NO llega al juez (server-authoritative)', async () => {
    const admin = await login('admin3gm', 'AdminFuerte1x');
    const state = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: admin } })).json();

    // El admin intenta persistir un medalScope arbitrario en categoría y modalidad.
    const categories = state.categories.map((c: any) => ({
      ...c,
      medalScope: { lastAwardedRank: 99 },
      modalities: c.modalities.map((m: any) => ({ ...m, medalScope: { lastAwardedRank: 98 } })),
    }));
    const put = await fetch(`${baseUrl}/api/categories`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ categories }),
    });
    assert.equal(put.status, 200, JSON.stringify(await put.clone().json().catch(() => null)));

    const judge = await login('juez3gm', 'JuezFuerte1x');
    const judgeState = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judge } })).json();
    const cat = judgeState.categories[0];
    const mod = cat.modalities.find((m: any) => m.id === 'mod-3gm-sin-ronda');

    // El valor debe ser el DERIVADO de la configuración real (4 → 7), no el inyectado (98/99).
    assert.equal(mod.medalScope.lastAwardedRank, 3 + 4, 'modalidad: derivado, no inyectado');
    assert.notEqual(cat.medalScope?.lastAwardedRank, 99, 'categoría: nunca el valor inyectado');
  });

  it('M-06: la lista de competiciones no expone campos restringidos (P2-01)', async () => {
    const judge = await login('juez3gm', 'JuezFuerte1x');
    const res = await fetch(`${baseUrl}/api/competitions`, { headers: { Cookie: judge } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.competitions) && body.competitions.length >= 1);
    for (const competition of body.competitions) {
      // `CompetitionProfile` no declara campos de mesa; se verifica que no aparezcan.
      assert.equal(competition.additionalMedalists, undefined, 'sin additionalMedalists');
      assert.equal(competition.metadata, undefined, 'sin metadata');
      assert.equal(competition.qualifyingSlots, undefined, 'sin qualifyingSlots');
    }
  });

  it('M-05: /resolve-config no filtra la configuración de la edición al juez', async () => {
    const judge = await login('juez3gm', 'JuezFuerte1x');
    const res = await fetch(
      `${baseUrl}/api/competitions/comp-3gm/resolve-config?editionId=ed-3gm`,
      { headers: { Cookie: judge } }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.resolved?.edition, 'la resolución debe traer la edición');
    assert.equal(body.resolved.edition.additionalMedalists, undefined, 'additionalMedalists oculto');
    assert.equal(body.resolved.edition.metadata, undefined, 'metadata oculta');

    const admin = await login('admin3gm', 'AdminFuerte1x');
    const adminRes = await fetch(
      `${baseUrl}/api/competitions/comp-3gm/resolve-config?editionId=ed-3gm`,
      { headers: { Cookie: admin } }
    );
    const adminBody = await adminRes.json();
    assert.equal(adminBody.resolved.edition.additionalMedalists, 3, 'el admin sí ve la config');
  });

  it('M-03: el valor derivado reproduce el ámbito del admin (no degrada a "fuera de premios")', async () => {
    const judge = await login('juez3gm', 'JuezFuerte1x');
    const state = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judge } })).json();
    const round = state.rounds.find((r: any) => r.id === ROUND_ID);
    const modality = state.categories[0].modalities[0];

    const base = {
      category: state.categories[0],
      modality,
      dancers: state.dancers,
      scores: state.scores,
      competition: state.competition,
      judgePanel: round.judgePanel.assignedJudgeIds,
      roundId: ROUND_ID,
      roundType: 'final' as const,
    };

    // Con el valor derivado que recibe el juez:
    const judgeView = calculateRoundResults({
      ...base,
      additionalMedalists: Math.max(0, round.medalScope.lastAwardedRank - 3),
    });
    // Sin él (el estado degradado que provocaba la regresión):
    const degraded = calculateRoundResults({ ...base, additionalMedalists: 0 });

    const judgeTie = judgeView.tieDetectionResult.ties.find((t: any) =>
      t.participantIds.includes('d4') && t.participantIds.includes('d5')
    );
    assert.ok(judgeTie, 'debe detectarse el empate 4-5');
    assert.equal(judgeTie!.requiresDebateNotification, true, 'el juez debe poder resolver el empate');

    const degradedTie = degraded.tieDetectionResult.ties.find((t: any) =>
      t.participantIds.includes('d4') && t.participantIds.includes('d5')
    );
    assert.equal(
      degradedTie!.requiresDebateNotification,
      false,
      'sin el ámbito derivado el empate se degradaba (regresión AC-3G-23)'
    );
  });
});
