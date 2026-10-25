/**
 * STEP 3I — TIE RESOLUTION INVALIDATION & RESULT INTEGRITY
 *
 * Contrato: `docs/PHASE 3 — STEP 3I — ARCHITECTURE CONTRACT.md`
 *
 * Cobertura (§29 / AC-3I-01..20):
 *  01/02   firma material determinista e insensible a lo no material          (tests 01, 02)
 *  03/04/05 nota, penalización y participantes alteran la identidad          (test 03/04/05)
 *  06      el corte de clasificación es material                             (test 06)
 *  07/08   tie set distinto no es el mismo sujeto; desajuste se rechaza      (07, 10, 25)
 *  09/13/14 resolución válida autoriza; stale no; no se aplica el ranking    (08, 09, 10, 14, 24)
 *  10      ciclo resolver → cerrar → publicar y versión obsoleta             (23)
 *  11/12   reapertura supersede, no resucita y preserva historial            (15, 16, 17)
 *  15/16   frontera de rol (juez vs admin/superadmin)                        (18, 21, 24)
 *  17/18   export con ámbito congelado y reset finality                      (19, 20)
 *  19/20   cliente no aplica resoluciones revocadas; rechazo no muta estado  (14, 22, 24)
 *  21..29  escritura (binding/historial), ronda publicada, legacy, motivos   (21–29)
 *
 * Base temporal. `server_db.json` NO se usa: ni se lee, ni se escribe, ni se hashea.
 */

import { test, describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.ts';
import { hashPassword } from '../src/server/auth.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';
import {
  computeRoundMaterialProjection,
  reopenRound,
  evaluateRoundDeliberationRequirement,
  evaluateRoundTieResolutionValidity,
} from '../src/services/judgePanelEngine.ts';
import {
  computeResultSignature,
  normalizeTieResolutionRecord,
  evaluateTieResolutionValidity,
  buildMaterialProjection,
  isResolutionApplicableToTieGroups,
} from '../src/services/tieResolutionIntegrity.ts';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import { resolveRoundAdditionalMedalists } from '../src/utils/roundMedalScope.ts';

const ROUND_ID = 'round-3i-final';
const CATEGORY_ID = 'cat-3i';
const MODALITY_ID = 'mod-3i';
const JUDGE_ID = 'usr-juez-1';

type Score = {
  id: string;
  dancerId: string;
  roundId: string;
  judgeId: string;
  judgeName: string;
  criteriaScores: Record<string, number>;
  penalty: number;
  totalCriteria: number;
  finalScore: number;
  timestamp: string;
  confirmed: boolean;
  revision: number;
};

function makeScore(dancerId: string, value: number, idSuffix: string, roundId = ROUND_ID): Score {
  const criteriaScores = Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, value]));
  return {
    id: `s-${idSuffix}`,
    dancerId,
    roundId,
    judgeId: JUDGE_ID,
    judgeName: 'Juez 1',
    criteriaScores,
    penalty: 0,
    totalCriteria: value,
    finalScore: value,
    timestamp: '2026-11-01T10:00:00.000Z',
    confirmed: true,
    revision: 1,
  };
}

/**
 * Fixture canónica: ronda FINAL cerrada, empate A/B en los puestos 1–2,
 * `additionalMedalists` congelado 0 (último premio = 3) y 4 cupos de avance
 * para que el corte de clasificación sea material por sí mismo.
 */
function makeState(): any {
  return {
    schemaVersion: 3,
    version: 10,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      {
        id: 'usr-manager',
        username: 'manager3i',
        name: 'Admin',
        role: 'admin',
        passwordHash: hashPassword('AdminFuerte1x'),
      },
      {
        id: 'usr-owner',
        username: 'owner3i',
        name: 'Owner',
        role: 'superadmin',
        passwordHash: hashPassword('SuperFuerte1x'),
      },
      {
        id: JUDGE_ID,
        username: 'juez3i',
        name: 'Juez 1',
        role: 'judge',
        judgeIndex: 1,
        passwordHash: hashPassword('JuezFuerte1x'),
      },
      {
        id: 'usr-juez-2',
        username: 'juez3i-b',
        name: 'Juez 2',
        role: 'judge',
        judgeIndex: 2,
        passwordHash: hashPassword('JuezFuerte2x'),
      },
    ],
    categories: [
      {
        id: CATEGORY_ID,
        name: 'Categoría 3I',
        order: 1,
        modalities: [
          {
            id: MODALITY_ID,
            categoryId: CATEGORY_ID,
            name: 'Modalidad 3I',
            order: 1,
            roundType: 'final',
            additionalMedalists: 5, // config VIVA distinta del snapshot congelado (0)
            assignedJudgeIds: [JUDGE_ID],
          },
        ],
      },
    ],
    criteria: INITIAL_CRITERIA,
    dancers: [
      { id: 'd-a', name: 'Alpha', categoryId: CATEGORY_ID, modalityId: MODALITY_ID },
      { id: 'd-b', name: 'Beta', categoryId: CATEGORY_ID, modalityId: MODALITY_ID },
      { id: 'd-c', name: 'Gamma', categoryId: CATEGORY_ID, modalityId: MODALITY_ID },
      { id: 'd-d', name: 'Delta', categoryId: CATEGORY_ID, modalityId: MODALITY_ID },
      { id: 'd-e', name: 'Epsilon', categoryId: CATEGORY_ID, modalityId: MODALITY_ID },
    ],
    scores: [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.5, 'b'),
      makeScore('d-c', 9.0, 'c'),
      makeScore('d-d', 8.5, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
    scoreReviewRequests: [],
    competitions: [],
    editions: [],
    rulesets: [],
    rulesetVersions: [],
    rubrics: [],
    penaltyDefinitions: [],
    rounds: [
      {
        id: ROUND_ID,
        categoryId: CATEGORY_ID,
        modalityId: MODALITY_ID,
        name: 'Final 3I',
        type: 'final',
        sequenceOrder: 1,
        status: 'closed',
        version: 7,
        rulesetVersionId: 'ruleset-legacy-v1',
        judgePanel: {
          roundId: ROUND_ID,
          assignedJudgeIds: [JUDGE_ID],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
        snapshot: {
          roundId: ROUND_ID,
          capturedAt: '2026-11-01T09:00:00.000Z',
          rulesetVersionId: 'ruleset-legacy-v1',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
          penaltyDefinitions: [],
          rubric: {
            id: 'rubric-3i',
            name: 'Rúbrica 3I',
            criteria: [],
            criteriaAggregation: 'arithmetic_mean',
            judgePanelAggregation: 'arithmetic_mean',
            scorePrecisionDecimals: 2,
            penaltyDeductionMethod: 'per_judge',
          },
          judgePanel: {
            roundId: ROUND_ID,
            assignedJudgeIds: [JUDGE_ID],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
          additionalMedalists: 0,
          qualifyingSlots: 4,
          qualificationRule: {
            mode: 'cut_line_tie_expansion',
            configured: true,
            maxQualifiers: 4,
            cutLineTie: 'all_tied_qualify',
            absentPolicy: 'excluded_from_candidates',
            version: 1,
          },
          roundType: 'final',
          roundName: 'Final 3I',
          metadata: { mesa: 'privado' },
        },
        closedAt: '2026-11-01T10:00:00.000Z',
        closedByUserId: 'usr-manager',
        isPanelLocked: true,
      },
    ],
    roundSnapshots: {},
    qualifications: {},
    qualificationHistory: {},
  };
}

/** Proyección+firma material sobre el estado dado (puro, sin servidor). */
function signatureOf(state: any, roundId = ROUND_ID): string {
  const round = (state.rounds || []).find((r: any) => r.id === roundId);
  const projection = computeRoundMaterialProjection(round, state);
  assert.ok(projection, 'la proyección material debe existir');
  return computeResultSignature(projection);
}

/** Inyecta una resolución ACTIVA con el binding indicado (por defecto, el vigente). */
function withActiveResolution(state: any, signature?: string, resolvedAt = '2026-11-01T10:05:00.000Z') {
  const round = state.rounds.find((r: any) => r.id === ROUND_ID);
  const projection = computeRoundMaterialProjection(round, state);
  const sig = signature ?? computeResultSignature(projection!);
  state.tieResolutions[ROUND_ID] = {
    roundId: ROUND_ID,
    method: 'jury_deliberation',
    participatingJudgeIds: [JUDGE_ID],
    resolvedRanking: [
      { participantId: 'd-b', assignedRank: 1, notes: 'Beta' },
      { participantId: 'd-a', assignedRank: 2, notes: 'Alpha' },
    ],
    justificationNotes: 'Decisión del jurado en tarima.',
    resolvedAt,
    recordedByUserId: JUDGE_ID,
    status: 'active',
    resultBinding: {
      resultSignature: sig,
      roundVersion: round.version,
      snapshotRef: projection?.snapshotRef ?? null,
      tieSet: projection?.debateTieGroups ?? [],
      projection,
    },
  };
  return state;
}

function withRoundStatus(state: any, status: string) {
  state.rounds[0].status = status;
  return state;
}

describe('STEP 3I — firma material y validez (unidad)', () => {
  it('01. La firma material es determinista y reproducible', () => {
    const state = makeState();
    const first = signatureOf(state);
    const second = signatureOf(makeState());
    assert.equal(first, second, 'estados equivalentes ⇒ misma firma');
    assert.match(first, /^round=round-3i-final\|/);
    assert.match(first, /\|type=final\|/);
  });

  it('02. Los campos volátiles NO cambian la firma', () => {
    const base = makeState();
    const signature = signatureOf(base);

    const withVolatile = makeState();
    withVolatile.version = 999;
    withVolatile.rounds[0].version = 1234;
    withVolatile.auditLog.push({ id: 'x', action: 'tie_resolved', details: 'ruido' });
    withVolatile.scoreReviewRequests.push({ id: 'rev', judgeId: JUDGE_ID, status: 'pending' });
    withVolatile.debateMessages.push({ id: 'm1', message: 'hola', timestamp: '2026-11-01T10:00:00Z' });
    withVolatile.dismissedDebateVoteIds.push('vote-1');
    withVolatile.rounds[0].snapshot.metadata = { mesa: 'otro valor' };
    // Cambiar SOLO el valor de las notas manteniendo el mismo empate y los mismos puestos.
    withVolatile.scores = [
      makeScore('d-a', 9.75, 'a'),
      makeScore('d-b', 9.75, 'b'),
      makeScore('d-c', 9.0, 'c'),
      makeScore('d-d', 8.5, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ];

    assert.equal(signatureOf(withVolatile), signature, 'metadatos y timestamps no firman');
  });

  it('03/04/05. Cambios materiales (nota, penalización, participante) alteran la firma', () => {
    const base = signatureOf(makeState());

    const scoreChanged = makeState();
    scoreChanged.scores = [
      makeScore('d-a', 9.8, 'a'),
      makeScore('d-b', 9.5, 'b'),
      makeScore('d-c', 9.0, 'c'),
      makeScore('d-d', 8.5, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ];
    assert.notEqual(signatureOf(scoreChanged), base, 'corrección de nota altera la identidad');

    const penaltyChanged = makeState();
    penaltyChanged.scores[0] = { ...penaltyChanged.scores[0], penalty: 0.3, finalScore: 9.2 };
    assert.notEqual(signatureOf(penaltyChanged), base, 'penalización altera la identidad');

    const participantChanged = makeState();
    participantChanged.scores = participantChanged.scores.filter(
      (score: any) => score.dancerId !== 'd-c'
    );
    assert.notEqual(signatureOf(participantChanged), base, 'participante sin notas altera la identidad');
  });

  it('06. Un cambio SOLO del corte de clasificación altera la firma (qualificationCut)', () => {
    const base = signatureOf(makeState());

    const qualificationChanged = makeState();
    // Intercambia 4.º y 5.º: los puestos 1–3 y el empate A/B quedan intactos.
    qualificationChanged.scores = [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.5, 'b'),
      makeScore('d-c', 9.0, 'c'),
      makeScore('d-d', 8.2, 'd'),
      makeScore('d-e', 8.9, 'e'),
    ];
    const signature = signatureOf(qualificationChanged);
    assert.notEqual(signature, base, 'el corte de clasificación es material (B-2)');

    const projection = computeRoundMaterialProjection(qualificationChanged.rounds[0], qualificationChanged)!;
    assert.deepEqual(projection.qualificationCut.qualifiedParticipantIds, ['d-a', 'd-b', 'd-c', 'd-e']);
  });

  it('07. Un tie set distinto no se considera el mismo sujeto deliberado', () => {
    const state = makeState();
    const projection = computeRoundMaterialProjection(state.rounds[0], state)!;
    assert.equal(projection.debateTieGroups.length, 1);
    assert.deepEqual(projection.debateTieGroups[0].participantIds, ['d-a', 'd-b']);
    assert.deepEqual(projection.debateTieGroups[0].ranks, [1, 2]);

    const validity = evaluateTieResolutionValidity({
      record: {
        method: 'jury_deliberation',
        participatingJudgeIds: [JUDGE_ID],
        resolvedRanking: [
          { participantId: 'd-a', assignedRank: 1 },
          { participantId: 'd-c', assignedRank: 2 },
        ],
        justificationNotes: 'otro empate',
        resolvedAt: '2026-11-01T10:00:00.000Z',
        recordedByUserId: JUDGE_ID,
      },
      projection,
    });
    assert.equal(validity.valid, false);
    assert.equal(validity.mode, 'legacy');
    assert.equal(validity.reason, 'legacy_mismatch');
  });

  it('08. Una resolución ACTIVA vinculada al resultado vigente es válida', () => {
    const state = withActiveResolution(makeState());
    const round = state.rounds[0];
    const { validity } = evaluateRoundTieResolutionValidity(round, state);
    assert.equal(validity.recorded, true);
    assert.equal(validity.valid, true);
    assert.equal(validity.mode, 'bound');

    const requirement = evaluateRoundDeliberationRequirement(round, state);
    assert.equal(requirement.required, false, 'deliberación satisfecha');
    assert.equal(requirement.resolutionValid, true);
  });

  it('09. Una firma distinta deja la resolución sin autoridad y explica el motivo', () => {
    const state = makeState();
    const staleSignature = signatureOf(state);
    // Cambia el resultado material: A deja de empatar con B y empata con C.
    state.scores = [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.4, 'b'),
      makeScore('d-c', 9.5, 'c'),
      makeScore('d-d', 8.5, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ];
    withActiveResolution(state, staleSignature);

    const { validity } = evaluateRoundTieResolutionValidity(state.rounds[0], state);
    assert.equal(validity.valid, false);
    assert.equal(validity.status, 'active');
    assert.ok(['result_changed', 'score_corrected'].includes(String(validity.reason)), `motivo: ${validity.reason}`);
  });

  it('10. resolvedRanking no se aplica cuando el empate vigente es otro (AC-3I-07)', () => {
    const state = makeState();
    state.scores = [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.4, 'b'),
      makeScore('d-c', 9.5, 'c'),
      makeScore('d-d', 8.5, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ];
    const staleRecord = {
      roundId: ROUND_ID,
      method: 'jury_deliberation' as const,
      participatingJudgeIds: [JUDGE_ID],
      resolvedRanking: [
        { participantId: 'd-b', assignedRank: 1 },
        { participantId: 'd-a', assignedRank: 2 },
      ],
      justificationNotes: 'resolución vieja',
      resolvedAt: '2026-11-01T10:05:00.000Z',
      recordedByUserId: JUDGE_ID,
      status: 'active' as const,
    };

    const summary = calculateRoundResults({
      category: state.categories[0],
      modality: state.categories[0].modalities[0],
      dancers: state.dancers,
      scores: state.scores,
      competition: state.competition,
      judgePanel: [JUDGE_ID],
      roundId: ROUND_ID,
      roundType: 'final',
      tieResolution: staleRecord,
      additionalMedalists: 0,
      options: { applyTieResolution: true },
    });

    assert.equal(summary.tieResolutionApplied, false, 'no se aplica una resolución que no cubre el empate');
    const rankOfB = summary.rankedResults.find((r) => r.dancer.id === 'd-b')!.rank;
    assert.notEqual(rankOfB, 1, 'el rango viejo no puede sobrescribir el actual');
    const tieGroup = summary.tieDetectionResult.ties.find((t) => t.requiresDebateNotification);
    assert.ok(tieGroup, 'el empate vigente A/C sigue detectado');
    assert.deepEqual([...tieGroup!.participantIds].sort(), ['d-a', 'd-c']);
  });

  it('11. normalización fail-closed de registros malformados', () => {
    assert.equal(normalizeTieResolutionRecord(null), undefined);
    assert.equal(normalizeTieResolutionRecord('texto'), undefined);
    assert.equal(normalizeTieResolutionRecord([]), undefined);

    const clean = normalizeTieResolutionRecord({ resolvedRanking: 'no-array', status: 'raro', history: 'x' })!;
    assert.deepEqual(clean.resolvedRanking, []);
    assert.equal((clean as any).status, undefined, 'status desconocido se descarta');
    assert.equal((clean as any).history, undefined, 'history no-array se descarta');
    assert.equal((clean as any).resultBinding, undefined);

    const withBinding = normalizeTieResolutionRecord({
      resolvedRanking: [{ participantId: 'd-a', assignedRank: 1 }],
      status: 'active',
      resultBinding: { resultSignature: 'sig', roundVersion: 3, snapshotRef: null, tieSet: [] },
      history: [
        { resolvedRanking: [{ participantId: 'd-a', assignedRank: 1 }], history: [{ malformed: true }] },
      ],
    })!;
    assert.equal((withBinding as any).status, 'active');
    assert.equal((withBinding as any).history.length, 1);
    assert.equal((withBinding as any).history[0].history, undefined, 'el historial no se anida');
  });

  it('12. buildMaterialProjection normaliza arrays y no depende del orden de entrada', () => {    const a = buildMaterialProjection({
      roundId: 'r',
      snapshotRef: null,
      results: {
        roundType: 'final',
        lastAwardedRank: 3,
        rankedResults: [
          { dancer: { id: 'x' }, rank: 2, isTied: true, didNotShow: false, finalNetScore: 9 },
          { dancer: { id: 'y' }, rank: 1, isTied: true, didNotShow: false, finalNetScore: 9 },
        ],
        tieDetectionResult: {
          ties: [
            {
              participantIds: ['x', 'y'],
              ranks: [2, 1],
              scope: 'podium',
              tiedScore: 9,
              requiresDebateNotification: true,
            },
          ],
        },
      },
      qualification: { slots: null, qualifiedParticipantIds: [], tieAtCut: false, assignmentRanks: [] },
    } as any);

    assert.deepEqual(a.awarded.map((entry) => entry.participantId), ['y', 'x']);
    assert.deepEqual(a.debateTieGroups[0].participantIds, ['x', 'y']);
    assert.deepEqual(a.debateTieGroups[0].ranks, [1, 2]);
  });

  it('12b. Dos empates de debate: la resolución se aplica a AMBOS grupos', () => {
    const state = makeState();
    state.rounds[0].snapshot.additionalMedalists = 1; // último premio = 4
    state.scores = [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.5, 'b'),
      makeScore('d-c', 9.2, 'c'),
      makeScore('d-d', 9.0, 'd'),
      makeScore('d-e', 9.0, 'e'),
    ];
    const resolution = {
      roundId: ROUND_ID,
      method: 'jury_deliberation' as const,
      participatingJudgeIds: [JUDGE_ID],
      resolvedRanking: [
        { participantId: 'd-b', assignedRank: 1 },
        { participantId: 'd-a', assignedRank: 2 },
        { participantId: 'd-e', assignedRank: 4 },
        { participantId: 'd-d', assignedRank: 5 },
      ],
      justificationNotes: 'Dos empates resueltos por el jurado.',
      resolvedAt: '2026-11-01T10:05:00.000Z',
      recordedByUserId: JUDGE_ID,
    };

    const summary = calculateRoundResults({
      category: state.categories[0],
      modality: state.categories[0].modalities[0],
      dancers: state.dancers,
      scores: state.scores,
      competition: state.competition,
      judgePanel: [JUDGE_ID],
      roundId: ROUND_ID,
      roundType: 'final',
      additionalMedalists: 1,
      tieResolution: resolution,
      options: { applyTieResolution: true },
    });

    assert.equal(summary.tieResolutionApplied, true);
    assert.equal(summary.tieDetectionResult.ties.filter((t) => t.requiresDebateNotification).length, 2);
    const rankOf = (id: string) => summary.rankedResults.find((r) => r.dancer.id === id)!.rank;
    assert.equal(rankOf('d-b'), 1);
    assert.equal(rankOf('d-a'), 2);
    assert.equal(rankOf('d-e'), 4);
    assert.equal(rankOf('d-d'), 5);
  });

  it('12c. Registro legacy sin binding: autoriza por tie set y rechaza si cambia', () => {
    const state = makeState();
    const projection = computeRoundMaterialProjection(state.rounds[0], state)!;
    const legacyRecord = {
      roundId: ROUND_ID,
      method: 'jury_deliberation' as const,
      participatingJudgeIds: [JUDGE_ID],
      resolvedRanking: [
        { participantId: 'd-b', assignedRank: 1 },
        { participantId: 'd-a', assignedRank: 2 },
      ],
      justificationNotes: 'Acta previa a Step 3I.',
      resolvedAt: '2026-11-01T10:05:00.000Z',
      recordedByUserId: JUDGE_ID,
    };

    const valid = evaluateTieResolutionValidity({ record: legacyRecord, projection, publicationHistory: undefined });
    assert.equal(valid.valid, true, 'coincide el tie set ⇒ autoriza');
    assert.equal(valid.mode, 'legacy');

    const changed = makeState();
    changed.scores = [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.4, 'b'),
      makeScore('d-c', 9.5, 'c'),
      makeScore('d-d', 8.5, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ];
    const changedProjection = computeRoundMaterialProjection(changed.rounds[0], changed)!;
    const invalid = evaluateTieResolutionValidity({ record: legacyRecord, projection: changedProjection });
    assert.equal(invalid.valid, false);
    assert.equal(invalid.reason, 'legacy_mismatch');

    const reopened = evaluateTieResolutionValidity({
      record: legacyRecord,
      projection,
      publicationHistory: [{ supersededAt: '2026-11-02T10:00:00.000Z' }],
    });
    assert.equal(reopened.valid, false);
    assert.equal(reopened.reason, 'round_reopened');
  });
});

describe('STEP 3I — integración HTTP (finalize / reopen / reset / frontera de rol)', () => {
  let tempDbPath = '';
  let server: http.Server | null = null;
  let baseUrl = '';

  const start = async (state: any) => {
    fs.writeFileSync(tempDbPath, JSON.stringify(state, null, 2), 'utf-8');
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

  const getState = async (cookie: string) =>
    (await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } })).json()) as any;

  const post = async (cookie: string, url: string, body: any = {}) => {
    const res = await fetch(`${baseUrl}${url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  before(() => {
    tempDbPath = path.join(
      os.tmpdir(),
      `step3i_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
  });

  after(async () => {
    await stop();
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
    } catch {}
  });

  beforeEach(async () => {
    await stop();
  });

  it('13. Una resolución ACTIVA válida autoriza la publicación (AC-3I-05)', async () => {
    await start(withActiveResolution(makeState()));
    const manager = await login('manager3i', 'AdminFuerte1x');
    const result = await post(manager, `/api/rounds/${ROUND_ID}/finalize`);
    assert.equal(result.status, 200, JSON.stringify(result.body));

    const state = await getState(manager);
    const round = state.rounds.find((r: any) => r.id === ROUND_ID);
    assert.equal(round.status, 'published');
    assert.ok(state.qualifications[ROUND_ID], 'la cualificación se congela');
    assert.equal(state.tieResolutions[ROUND_ID].status, 'active');
  });

  it('14. Una resolución obsoleta no autoriza publicar y NO muta el resultado (AC-3I-01/06/20)', async () => {
    const state = makeState();
    const staleSignature = signatureOf(state);
    // Corrección administrativa: A/C empatan ahora en 1–2 (B baja).
    state.scores = [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.4, 'b'),
      makeScore('d-c', 9.5, 'c'),
      makeScore('d-d', 8.5, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ];
    withActiveResolution(state, staleSignature);

    await start(state);
    const manager = await login('manager3i', 'AdminFuerte1x');
    const result = await post(manager, `/api/rounds/${ROUND_ID}/finalize`);

    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.equal(result.body.code, 'round_deliberation_required');
    assert.ok(result.body.reason, 'el rechazo explica el motivo material');

    const after = await getState(manager);
    const round = after.rounds.find((r: any) => r.id === ROUND_ID);
    assert.equal(round.status, 'closed', 'no se publicó');
    assert.equal(after.qualifications[ROUND_ID], undefined, 'no se congeló ninguna cualificación');
    assert.equal(after.tieResolutions[ROUND_ID].status, 'invalidated', 'el registro queda invalidado');
    const auditEntries = await (await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: manager } })).json();
    const auditList = Array.isArray(auditEntries) ? auditEntries : auditEntries.entries || auditEntries.auditLog || [];
    assert.ok(
      auditList.some((entry: any) => entry.action === 'tie_resolution_invalidated'),
      'el rechazo queda auditado'
    );

    // La auditoría sobrevive al reinicio (persistencia del rechazo).
    await stop();
    await start(JSON.parse(fs.readFileSync(tempDbPath, 'utf-8')));
    const manager2 = await login('manager3i', 'AdminFuerte1x');
    const reloaded = await getState(manager2);
    assert.equal(reloaded.tieResolutions[ROUND_ID].status, 'invalidated');
    const reloadedAudit = await (
      await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: manager2 } })
    ).json();
    const reloadedEntries = Array.isArray(reloadedAudit)
      ? reloadedAudit
      : reloadedAudit.entries || reloadedAudit.auditLog || [];
    assert.ok(
      reloadedEntries.some((entry: any) => entry.action === 'tie_resolution_invalidated'),
      'la auditoría del rechazo sobrevive al reinicio'
    );
  });

  it('15. Reabrir supersede la resolución y no restaura la autorización (AC-3I-08/09)', async () => {
    const state = withActiveResolution(withRoundStatus(makeState(), 'published'));
    await start(state);
    const owner = await login('owner3i', 'SuperFuerte1x');

    const reopened = await post(owner, `/api/rounds/${ROUND_ID}/reopen`, {
      reason: 'Corrección de acta solicitada por la organización',
    });
    assert.equal(reopened.status, 200, JSON.stringify(reopened.body));

    const afterReopen = await getState(owner);
    const record = afterReopen.tieResolutions[ROUND_ID];
    assert.equal(record.status, 'superseded');
    assert.equal(record.invalidatedReason, 'round_reopened');
    assert.equal(afterReopen.rounds.find((r: any) => r.id === ROUND_ID).publicationHistory.length, 1);

    // Cerrar tras la reapertura exige deliberación (el empate sigue vigente).
    const close = await post(owner, `/api/rounds/${ROUND_ID}/close`);
    assert.equal(close.status, 409);
    assert.equal(close.body.code, 'round_deliberation_required');

    // Aunque el resultado no cambie, la autorización no revive.
    const forced = await post(owner, `/api/rounds/${ROUND_ID}/close`, {
      forceClose: true,
      overrideReason: 'Cierre administrativo sin nueva deliberación (prueba)',
    });
    assert.equal(forced.status, 200, JSON.stringify(forced.body));

    const finalize = await post(owner, `/api/rounds/${ROUND_ID}/finalize`);
    assert.equal(finalize.status, 409, JSON.stringify(finalize.body));
    assert.equal(finalize.body.resolutionStatus, 'superseded');
  });

  it('16. Un resultado idéntico tras reabrir tampoco restaura la autorización (AC-3I-09)', async () => {
    const state = withActiveResolution(makeState());
    const projection = computeRoundMaterialProjection(state.rounds[0], state)!;
    const signature = computeResultSignature(projection);

    const reopenedState = withRoundStatus(JSON.parse(JSON.stringify(state)), 'scoring');
    reopenedState.rounds[0].publicationHistory = [
      {
        supersededAt: '2026-11-02T10:00:00.000Z',
        supersededByUserId: 'usr-owner',
        reason: 'reapertura de prueba',
      },
    ];
    // El binding sigue firmando exactamente el mismo resultado material…
    assert.equal(signatureOf(reopenedState), signature);

    // …pero el estado persistido del registro es terminal y no autoriza.
    reopenedState.tieResolutions[ROUND_ID].status = 'superseded';
    reopenedState.tieResolutions[ROUND_ID].invalidatedReason = 'round_reopened';
    const { validity } = evaluateRoundTieResolutionValidity(reopenedState.rounds[0], reopenedState);
    assert.equal(validity.valid, false);
    assert.equal(validity.status, 'superseded');
    assert.equal(validity.reason, 'superseded');
    // La transición real (`reopenRound`) está cubierta por el test 15.
    assert.equal(typeof reopenRound, 'function');
  });

  it('17. Reapertura de ronda legacy sin snapshot NO hereda el indulto (F-09, AC-3I-10)', async () => {
    const legacy = makeState();
    const round = legacy.rounds[0];
    round.id = `round-${CATEGORY_ID}-${MODALITY_ID}`;
    round.legacyRoundKey = `${CATEGORY_ID}_${MODALITY_ID}`;
    round.rulesetVersionId = 'ruleset-legacy-v1';
    round.snapshot = undefined;
    round.status = 'scoring';
    round.closedAt = undefined;
    legacy.roundSnapshots = {};
    for (const score of legacy.scores) score.roundId = round.id;

    // Ronda heredada nunca abierta ni reabierta: indulto vigente.
    const inherited = evaluateRoundDeliberationRequirement(round, legacy);
    assert.equal(inherited.grandfathered, true);
    assert.equal(inherited.required, false);

    // Con historial de publicaciones (reabierta), el indulto desaparece.
    round.publicationHistory = [
      { supersededAt: '2026-11-03T10:00:00.000Z', supersededByUserId: 'usr-owner', reason: 'reapertura' },
    ];
    const reopened = evaluateRoundDeliberationRequirement(round, legacy);
    assert.equal(reopened.grandfathered, false);
    assert.equal(reopened.required, true, 'un empate nuevo en ronda legacy reabierta exige deliberación');
  });

  it('18. El juez no recibe internals de la resolución; admin y superadmin sí (AC-3I-11/12)', async () => {
    await start(withActiveResolution(makeState()));
    const judge = await getState(await login('juez3i', 'JuezFuerte1x'));
    const manager = await getState(await login('manager3i', 'AdminFuerte1x'));
    const owner = await getState(await login('owner3i', 'SuperFuerte1x'));

    const judgeRecord = judge.tieResolutions[ROUND_ID];
    assert.ok(judgeRecord, 'el juez conserva el acta');
    assert.equal(judgeRecord.status, 'active');
    assert.equal(judgeRecord.resultBinding, undefined);
    const serializedJudge = JSON.stringify(judgeRecord);
    assert.ok(!serializedJudge.includes('resultSignature'));
    assert.ok(!serializedJudge.includes('snapshotRef'));
    assert.ok(!serializedJudge.includes('qualifiedParticipantIds'));
    assert.ok(!serializedJudge.includes('projection'));

    assert.ok(manager.tieResolutions[ROUND_ID].resultBinding.resultSignature);
    assert.ok(owner.tieResolutions[ROUND_ID].resultBinding.resultSignature);
  });

  it('25. Una permutación cruzada entre dos empates se rechaza al registrarla', () => {
    const groups = [
      { participantIds: ['d-a', 'd-b'], ranks: [1, 2], scope: 'podium' },
      { participantIds: ['d-d', 'd-e'], ranks: [4, 5], scope: 'additional_medalists' },
    ];
    // Cruzada: d-b (grupo 1) recibe el puesto 5 (grupo 2).
    const crossed = [
      { participantId: 'd-b', assignedRank: 5 },
      { participantId: 'd-a', assignedRank: 2 },
      { participantId: 'd-d', assignedRank: 1 },
      { participantId: 'd-e', assignedRank: 4 },
    ];
    assert.equal(isResolutionApplicableToTieGroups(crossed, groups), false);

    // Cobertura parcial del segundo grupo.
    const partial = [
      { participantId: 'd-b', assignedRank: 1 },
      { participantId: 'd-a', assignedRank: 2 },
      { participantId: 'd-e', assignedRank: 4 },
    ];
    assert.equal(isResolutionApplicableToTieGroups(partial, groups), false);

    // Correcta: cada grupo completo con sus puestos.
    const valid = [
      { participantId: 'd-b', assignedRank: 1 },
      { participantId: 'd-a', assignedRank: 2 },
      { participantId: 'd-d', assignedRank: 5 },
      { participantId: 'd-e', assignedRank: 4 },
    ];
    assert.equal(isResolutionApplicableToTieGroups(valid, groups), true);
  });

  it('26. Motivo determinista del rechazo: ámbito, clasificación y puestos', () => {
    const base = makeState();
    const reference = computeRoundMaterialProjection(base.rounds[0], base)!;

    const medalScope = makeState();
    medalScope.rounds[0].snapshot.additionalMedalists = 1;
    const medalProjection = computeRoundMaterialProjection(medalScope.rounds[0], medalScope)!;
    const recorded = {
      roundId: ROUND_ID,
      method: 'jury_deliberation' as const,
      participatingJudgeIds: [JUDGE_ID],
      resolvedRanking: [
        { participantId: 'd-b', assignedRank: 1 },
        { participantId: 'd-a', assignedRank: 2 },
      ],
      justificationNotes: 'acta',
      resolvedAt: '2026-11-01T10:05:00.000Z',
      recordedByUserId: JUDGE_ID,
      status: 'active' as const,
      resultBinding: {
        resultSignature: computeResultSignature(reference),
        roundVersion: 7,
        snapshotRef: reference.snapshotRef,
        tieSet: reference.debateTieGroups,
        projection: reference as unknown as Record<string, unknown>,
      },
    };
    const medalReason = evaluateTieResolutionValidity({ record: recorded, projection: medalProjection }).reason;
    assert.equal(medalReason, 'medal_scope_changed');

    const qualification = makeState();
    qualification.scores = [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.5, 'b'),
      makeScore('d-c', 9.0, 'c'),
      makeScore('d-d', 8.2, 'd'),
      makeScore('d-e', 8.9, 'e'),
    ];
    const qualificationProjection = computeRoundMaterialProjection(qualification.rounds[0], qualification)!;
    const qualificationReason = evaluateTieResolutionValidity({
      record: recorded,
      projection: qualificationProjection,
    }).reason;
    assert.equal(qualificationReason, 'qualification_changed');

    const ranks = makeState();
    ranks.scores = [
      makeScore('d-a', 9.7, 'a'),
      makeScore('d-b', 9.5, 'b'),
      makeScore('d-c', 9.4, 'c'),
      makeScore('d-d', 9.4, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ];
    const ranksProjection = computeRoundMaterialProjection(ranks.rounds[0], ranks)!;
    const ranksReason = evaluateTieResolutionValidity({ record: recorded, projection: ranksProjection }).reason;
    /*
     * El orden fijo de §18 evalúa `qualificationCut` antes que los puestos premiados, y
     * ese corte cubre hasta `max(lastAwardedRank, slots)`. Por eso un cambio de puestos
     * dentro del ámbito premiado se reporta como `qualification_changed` (más
     * informativo) y `score_corrected` queda efectivamente sombreado. Se documenta como
     * taxonomía observada, no se altera el orden del contrato.
     */
    assert.equal(ranksReason, 'qualification_changed');
  });

  it('19. El export/preview usa el ámbito premiado CONGELADO (F-02, AC-3I-13/16)', async () => {
    const state = makeState();
    const round = state.rounds[0];
    const frozen = resolveRoundAdditionalMedalists(round, state.categories, state.roundSnapshots);
    assert.equal(frozen, 0, 'manda el snapshot (0), no la config viva (5)');

    const summary = calculateRoundResults({
      category: state.categories[0],
      modality: state.categories[0].modalities[0],
      dancers: state.dancers,
      scores: state.scores,
      competition: state.competition,
      judgePanel: [JUDGE_ID],
      roundId: round.id,
      roundType: 'final',
      additionalMedalists: frozen,
      options: { applyTieResolution: false },
    });
    assert.equal(summary.lastAwardedRank, 3, 'sin medallistas adicionales congelados');

    // Sin snapshot el fallback declarado es la config viva.
    const withoutSnapshot = { ...round, snapshot: undefined };
    assert.equal(resolveRoundAdditionalMedalists(withoutSnapshot, state.categories, {}), 5);
  });

  it('21. POST /api/podium/tie-resolution: binding, historial y respuesta saneada para el juez', async () => {
    const state = withRoundStatus(makeState(), 'scoring');
    await start(state);
    const judge = await login('juez3i', 'JuezFuerte1x');
    const manager = await login('manager3i', 'AdminFuerte1x');

    const body = {
      roundId: ROUND_ID,
      resolution: {
        method: 'jury_deliberation',
        participatingJudgeIds: [JUDGE_ID],
        resolvedRanking: [
          { participantId: 'd-b', assignedRank: 1 },
          { participantId: 'd-a', assignedRank: 2 },
        ],
        justificationNotes: 'Deliberación registrada en tarima.',
      },
    };

    const first = await post(judge, '/api/podium/tie-resolution', body);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.ok(first.body.resolution, 'la respuesta incluye el acta');
    const serialized = JSON.stringify(first.body);
    assert.ok(!serialized.includes('resultBinding'), 'el juez no recibe el binding');
    assert.ok(!serialized.includes('qualifiedParticipantIds'), 'ni el corte de clasificación');
    assert.ok(!serialized.includes('resultSignature'));

    const asAdmin = await getState(manager);
    const stored = asAdmin.tieResolutions[ROUND_ID];
    assert.equal(stored.status, 'active');
    assert.ok(stored.resultBinding.resultSignature.startsWith('round='));
    assert.equal(stored.resultBinding.tieSet.length, 1);

    // Reemplazo explícito: exige el token y conserva el historial plano.
    const noToken = await post(judge, '/api/podium/tie-resolution', body);
    assert.equal(noToken.status, 409);

    const replacement = await post(judge, '/api/podium/tie-resolution', {
      ...body,
      resolution: {
        ...body.resolution,
        participatingJudgeIds: [JUDGE_ID],
        resolvedRanking: [
          { participantId: 'd-a', assignedRank: 1 },
          { participantId: 'd-b', assignedRank: 2 },
        ],
        expectedResolvedAt: first.body.resolution.resolvedAt,
      },
    });
    assert.equal(replacement.status, 200, JSON.stringify(replacement.body));

    const afterReplace = await getState(manager);
    const updated = afterReplace.tieResolutions[ROUND_ID];
    assert.equal(updated.status, 'active');
    assert.equal(updated.history.length, 1);
    assert.equal(updated.history[0].status, 'superseded');
    assert.equal(updated.history[0].history, undefined, 'el historial no se anida');
    assert.ok(
      updated.history[0].resultBinding?.resultSignature,
      'el historial conserva el binding íntegro para la mesa'
    );
  });

  it('22. Una ronda publicada no acepta resoluciones nuevas sin reapertura (ADR-3I-005)', async () => {
    const state = withRoundStatus(makeState(), 'published');
    await start(state);
    const judge = await login('juez3i', 'JuezFuerte1x');

    const result = await post(judge, '/api/podium/tie-resolution', {
      roundId: ROUND_ID,
      resolution: {
        method: 'jury_deliberation',
        participatingJudgeIds: [JUDGE_ID],
        resolvedRanking: [
          { participantId: 'd-b', assignedRank: 1 },
          { participantId: 'd-a', assignedRank: 2 },
        ],
        justificationNotes: 'Intento sobre resultado ya publicado.',
      },
    });

    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.equal(result.body.code, 'round_not_mutable');
  });

  it('23. Flujo normal: resolver → cerrar → publicar (200) y versión obsoleta (409)', async () => {
    const state = withRoundStatus(makeState(), 'scoring');
    await start(state);
    const judge = await login('juez3i', 'JuezFuerte1x');
    const manager = await login('manager3i', 'AdminFuerte1x');

    const recorded = await post(judge, '/api/podium/tie-resolution', {
      roundId: ROUND_ID,
      resolution: {
        method: 'jury_deliberation',
        participatingJudgeIds: [JUDGE_ID],
        resolvedRanking: [
          { participantId: 'd-b', assignedRank: 1 },
          { participantId: 'd-a', assignedRank: 2 },
        ],
        justificationNotes: 'Decisión del jurado.',
      },
    });
    assert.equal(recorded.status, 200, JSON.stringify(recorded.body));

    const staleClose = await post(manager, `/api/rounds/${ROUND_ID}/close`, { expectedVersion: 999 });
    assert.equal(staleClose.status, 409, JSON.stringify(staleClose.body));
    assert.equal(staleClose.body.code, 'round_version_conflict');

    const closed = await post(manager, `/api/rounds/${ROUND_ID}/close`);
    assert.equal(closed.status, 200, JSON.stringify(closed.body));

    const published = await post(manager, `/api/rounds/${ROUND_ID}/finalize`);
    assert.equal(published.status, 200, JSON.stringify(published.body));

    const finalState = await getState(manager);
    const round = finalState.rounds.find((r: any) => r.id === ROUND_ID);
    assert.equal(round.status, 'published');
    assert.equal(round.deliberation.resolutionValid, true);
  });

  it('24. Estado derivado: una resolución stale se reporta no válida sin exponer la firma (AC-3I-19)', async () => {
    const state = makeState();
    const staleSignature = signatureOf(state);
    state.scores = [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.4, 'b'),
      makeScore('d-c', 9.5, 'c'),
      makeScore('d-d', 8.5, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ];
    withActiveResolution(state, staleSignature);
    await start(state);

    const judge = await getState(await login('juez3i', 'JuezFuerte1x'));
    const round = judge.rounds.find((r: any) => r.id === ROUND_ID);
    assert.equal(round.deliberation.resolutionRecorded, true);
    assert.equal(round.deliberation.resolutionValid, false, 'la UI recibe la invalidez derivada');
    assert.equal(round.deliberation.required, true);
    assert.ok(!JSON.stringify(round).includes('resultSignature'));
    assert.ok(!JSON.stringify(round).includes('qualifiedParticipantIds'));
  });

  it('20. reset finality: 409, motivo obligatorio y artifacts preservados (F-04, AC-3I-14/17/18)', async () => {
    const state = withActiveResolution(withRoundStatus(makeState(), 'published'));
    state.qualifications[ROUND_ID] = {
      roundId: ROUND_ID,
      computedAt: '2026-11-01T10:10:00.000Z',
      resultVersionRef: 10,
      qualifyingSlotsAplicado: 4,
      qualifiedCount: 4,
      tieAtCut: false,
      rule: {
        mode: 'cut_line_tie_expansion',
        configured: true,
        maxQualifiers: 4,
        cutLineTie: 'all_tied_qualify',
        absentPolicy: 'excluded_from_candidates',
        version: 1,
      },
      assignments: [],
    };
    await start(state);
    const owner = await login('owner3i', 'SuperFuerte1x');

    const rejected = await post(owner, '/api/admin/reset', { keepConfig: true });
    assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
    assert.equal(rejected.body.code, 'reset_finality');
    assert.equal(rejected.body.conflict.affectedRounds.length, 1);

    const shortReason = await post(owner, '/api/admin/reset', {
      keepConfig: true,
      forceReset: true,
      reason: 'corto',
    });
    assert.equal(shortReason.status, 400);
    assert.equal(shortReason.body.code, 'reset_reason_required');

    const forced = await post(owner, '/api/admin/reset', {
      keepConfig: true,
      forceReset: true,
      reason: 'Reinicio de torneo solicitado por la organización',
    });
    assert.equal(forced.status, 200, JSON.stringify(forced.body));
    assert.equal(forced.body.forced, true);

    const after = await getState(owner);
    assert.equal(after.scores.length, 0, 'las notas se eliminaron');
    assert.ok(after.rounds.some((r: any) => r.id === ROUND_ID), 'las rondas se preservan');
    assert.ok(after.qualifications[ROUND_ID], 'las cualificaciones se preservan');
    assert.ok(after.tieResolutions[ROUND_ID], 'las resoluciones se preservan');

    const audit = await (await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: owner } })).json();
    const entries = Array.isArray(audit) ? audit : audit.entries || audit.auditLog || [];
    assert.ok(
      entries.some((entry: any) => entry.action === 'admin_reset'),
      'el reset queda auditado'
    );
  });

  it('27. Un registro legacy que ya no coincide se invalida al publicar (AC-3I-09)', async () => {
    const state = makeState();
    state.tieResolutions[ROUND_ID] = {
      roundId: ROUND_ID,
      method: 'jury_deliberation',
      participatingJudgeIds: [JUDGE_ID],
      resolvedRanking: [
        { participantId: 'd-b', assignedRank: 1 },
        { participantId: 'd-a', assignedRank: 2 },
      ],
      justificationNotes: 'Acta anterior a Step 3I, sin binding.',
      resolvedAt: '2026-11-01T10:05:00.000Z',
      recordedByUserId: JUDGE_ID,
    };
    // El empate vigente ya no es A/B sino A/C.
    state.scores = [
      makeScore('d-a', 9.5, 'a'),
      makeScore('d-b', 9.4, 'b'),
      makeScore('d-c', 9.5, 'c'),
      makeScore('d-d', 8.5, 'd'),
      makeScore('d-e', 8.0, 'e'),
    ];

    await start(state);
    const manager = await login('manager3i', 'AdminFuerte1x');
    const result = await post(manager, `/api/rounds/${ROUND_ID}/finalize`);

    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.equal(result.body.reason, 'legacy_mismatch');

    const after = await getState(manager);
    assert.equal(after.tieResolutions[ROUND_ID].status, 'invalidated');
    assert.equal(after.tieResolutions[ROUND_ID].invalidatedReason, 'legacy_mismatch');
  });

  it('28. Una ronda sin empates no se bloquea por una resolución histórica', async () => {
    const state = makeState();
    state.scores = [
      makeScore('d-a', 9.8, 'a'),
      makeScore('d-b', 9.5, 'b'),
      makeScore('d-c', 9.2, 'c'),
      makeScore('d-d', 8.9, 'd'),
      makeScore('d-e', 8.6, 'e'),
    ];
    state.tieResolutions[ROUND_ID] = {
      roundId: ROUND_ID,
      method: 'jury_deliberation',
      participatingJudgeIds: [JUDGE_ID],
      resolvedRanking: [
        { participantId: 'd-b', assignedRank: 1 },
        { participantId: 'd-a', assignedRank: 2 },
      ],
      justificationNotes: 'Acta de un empate que ya no existe.',
      resolvedAt: '2026-11-01T10:05:00.000Z',
      recordedByUserId: JUDGE_ID,
    };

    await start(state);
    const manager = await login('manager3i', 'AdminFuerte1x');
    const result = await post(manager, `/api/rounds/${ROUND_ID}/finalize`);
    assert.equal(result.status, 200, JSON.stringify(result.body));

    const after = await getState(manager);
    assert.equal(after.rounds.find((r: any) => r.id === ROUND_ID).status, 'published');
  });

  it('29. Dos reemplazos sucesivos dejan un historial plano de dos entradas', async () => {
    const state = withRoundStatus(makeState(), 'scoring');
    await start(state);
    const judge = await login('juez3i', 'JuezFuerte1x');
    const manager = await login('manager3i', 'AdminFuerte1x');

    const payload = (swapped: boolean) => ({
      roundId: ROUND_ID,
      resolution: {
        method: 'jury_deliberation',
        participatingJudgeIds: [JUDGE_ID],
        resolvedRanking: swapped
          ? [
              { participantId: 'd-a', assignedRank: 1 },
              { participantId: 'd-b', assignedRank: 2 },
            ]
          : [
              { participantId: 'd-b', assignedRank: 1 },
              { participantId: 'd-a', assignedRank: 2 },
            ],
        justificationNotes: `Acta ${swapped ? 'segunda' : 'primera'}.`,
      },
    });

    const first = await post(judge, '/api/podium/tie-resolution', payload(false));
    assert.equal(first.status, 200, JSON.stringify(first.body));

    const second = await post(judge, '/api/podium/tie-resolution', {
      ...payload(true),
      resolution: { ...payload(true).resolution, expectedResolvedAt: first.body.resolution.resolvedAt },
    });
    assert.equal(second.status, 200, JSON.stringify(second.body));

    const third = await post(judge, '/api/podium/tie-resolution', {
      ...payload(false),
      resolution: { ...payload(false).resolution, expectedResolvedAt: second.body.resolution.resolvedAt },
    });
    assert.equal(third.status, 200, JSON.stringify(third.body));

    const after = await getState(manager);
    const record = after.tieResolutions[ROUND_ID];
    assert.equal(record.status, 'active');
    assert.equal(record.history.length, 2, 'historial plano con dos registros superados');
    assert.ok(record.history.every((entry: any) => entry.status === 'superseded'));
    assert.ok(record.history.every((entry: any) => entry.history === undefined));
    assert.equal(new Set(record.history.map((entry: any) => entry.resolvedAt)).size, 2);
  });
});
