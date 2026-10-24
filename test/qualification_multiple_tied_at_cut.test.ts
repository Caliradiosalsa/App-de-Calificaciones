/**
 * STEP 3F — CUALIFICACIÓN: varios empates y determinismo del corte (D3)
 *
 * Invariante: el motor de corte opera sobre UN SOLO grupo —el que ocupa la
 * posición de corte—. Los empates interiores no habilitan expansiones y el
 * corte nunca promueve a nadie por encima de la frontera. El resultado es
 * determinista: misma entrada ⇒ misma salida.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRoundQualification } from '../src/services/judgePanelEngine.ts';
import type { AppDatabaseState, Dancer, ScoreSubmission } from '../src/types/scoring.ts';
import type { Round } from '../src/types/domain.ts';

const ROUND_ID = 'round-test-multiple-ties';
const JUDGE_IDS = ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'];

interface ParticipantSpec {
  id: string;
  name: string;
  score: number;
}

function buildFixture(specs: ParticipantSpec[], qualifyingSlots: number) {
  const dancers: Dancer[] = [];
  const scores: ScoreSubmission[] = [];

  for (const spec of specs) {
    dancers.push({
      id: spec.id,
      name: spec.name,
      categoryId: 'cat-salsa',
      modalityId: 'mod-on1',
      bibNumber: spec.id,
    });

    for (const judgeId of JUDGE_IDS) {
      scores.push({
        id: `${spec.id}-${judgeId}`,
        dancerId: spec.id,
        roundId: ROUND_ID,
        judgeId,
        judgeName: judgeId,
        criteriaScores: { 'crit-tecnica': spec.score, 'crit-sabor': spec.score },
        penalty: 0,
        totalCriteria: spec.score,
        finalScore: spec.score,
        timestamp: '2026-01-01T00:00:00.000Z',
        confirmed: true,
      });
    }
  }

  const round: Round = {
    id: ROUND_ID,
    categoryId: 'cat-salsa',
    modalityId: 'mod-on1',
    name: 'Ronda con varios empates',
    type: 'preliminary',
    sequenceOrder: 1,
    status: 'scoring',
    rulesetVersionId: 'ruleset-mundial-v1',
    judgePanel: {
      roundId: ROUND_ID,
      assignedJudgeIds: [...JUDGE_IDS],
      quorum: { mode: 'minimum_count', minJudgeCount: JUDGE_IDS.length },
    },
    qualifyingSlots,
    version: 1,
  };

  const state: AppDatabaseState = {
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
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    rubrics: [],
    criteria: [
      { id: 'crit-tecnica', name: 'Técnica', order: 1, active: true },
      { id: 'crit-sabor', name: 'Sabor', order: 2, active: true },
    ],
    penaltyDefinitions: [],
    rounds: [round],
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
            order: 1,
            assignedJudgeIds: [...JUDGE_IDS],
          },
        ],
      },
    ],
    dancers,
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin', active: true },
      { id: 'usr-juez-1', username: 'juez1', role: 'judge', name: 'Juez Uno', active: true },
      { id: 'usr-juez-2', username: 'juez2', role: 'judge', name: 'Juez Dos', active: true },
      { id: 'usr-juez-3', username: 'juez3', role: 'judge', name: 'Juez Tres', active: true },
    ],
    scores,
    auditLog: [],
    competition: { minScore: 5, maxScore: 10 },
    podiumVotes: [],
    debateMessages: [],
  };

  return { state, round };
}

/** Puestos canónicos esperados: 1, 2,2, 4,4, 6,6, 8. */
const TWO_TIE_GROUPS = [
  { id: 'dan-1', name: 'Participante 1', score: 10 },
  { id: 'dan-2', name: 'Participante 2', score: 9 },
  { id: 'dan-3', name: 'Participante 3', score: 9 },
  { id: 'dan-4', name: 'Participante 4', score: 8 },
  { id: 'dan-5', name: 'Participante 5', score: 8 },
  { id: 'dan-6', name: 'Participante 6', score: 7 },
  { id: 'dan-7', name: 'Participante 7', score: 7 },
  { id: 'dan-8', name: 'Participante 8', score: 6 },
];

describe('STEP 3F — CUALIFICACIÓN: varios empates en el corte (D3)', () => {
  test('solo el grupo que ocupa la frontera expande; los empates interiores no', () => {
    const { state, round } = buildFixture(TWO_TIE_GROUPS, 6);

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);

    // Grupos de empate: rank 2 (interior) y rank 6 (frontera).
    const interior = computation.assignments.filter((a) => a.rank === 2);
    const atCut = computation.assignments.filter((a) => a.rank === 6);
    assert.equal(interior.length, 2);
    assert.equal(atCut.length, 2);

    assert.equal(computation.tieAtCut, true);
    assert.equal(computation.qualifiedCount, 7, 'Solo expande el grupo de la frontera: 6 cupos + 1 de expansión.');

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(
      qualified.slice().sort(),
      ['dan-1', 'dan-2', 'dan-3', 'dan-4', 'dan-5', 'dan-6', 'dan-7']
    );

    // El segundo grupo de empate (rank 8 / nota 6) NO es promovido.
    const excluded = computation.assignments.filter((a) => !a.isQualified);
    assert.equal(excluded.length, 1);
    assert.equal(excluded[0].dancerId, 'dan-8');
    assert.equal(excluded[0].rank, 8);
  });

  test('un grupo de tres empatados en la frontera expande a los tres', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 10 },
        { id: 'dan-2', name: 'Participante 2', score: 9 },
        { id: 'dan-3', name: 'Participante 3', score: 8 },
        { id: 'dan-4', name: 'Participante 4', score: 8 },
        { id: 'dan-5', name: 'Participante 5', score: 8 },
        { id: 'dan-6', name: 'Participante 6', score: 7 },
      ],
      3
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);

    assert.equal(computation.tieAtCut, true);
    assert.equal(computation.qualifiedCount, 5, '3 cupos + 2 de expansión por el trío empatado.');

    const tied = computation.assignments.filter((a) => a.rank === 3);
    assert.equal(tied.length, 3);
    assert.ok(tied.every((a) => a.isQualified));

    const excluded = computation.assignments.filter((a) => !a.isQualified);
    assert.equal(excluded.length, 1);
    assert.equal(excluded[0].dancerId, 'dan-6');
  });

  test('cuando la frontera cae en el primer grupo de empate, los demás grupos no se expanden', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 10 },
        { id: 'dan-2', name: 'Participante 2', score: 9 },
        { id: 'dan-3', name: 'Participante 3', score: 9 },
        { id: 'dan-4', name: 'Participante 4', score: 8 },
        { id: 'dan-5', name: 'Participante 5', score: 8 },
      ],
      2
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);

    assert.equal(computation.tieAtCut, true);
    assert.equal(computation.qualifiedCount, 3);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(qualified.slice().sort(), ['dan-1', 'dan-2', 'dan-3']);

    const excluded = computation.assignments.filter((a) => !a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(excluded.slice().sort(), ['dan-4', 'dan-5']);
  });

  test('el resultado es determinista: dos derivaciones de la misma entrada son idénticas', () => {
    const first = buildFixture(TWO_TIE_GROUPS, 6);
    const second = buildFixture(TWO_TIE_GROUPS, 6);

    const a = deriveRoundQualification(first.round, first.state);
    const b = deriveRoundQualification(second.round, second.state);

    assert.ok(a);
    assert.ok(b);
    assert.deepEqual(a, b);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
  });

  test('el resultado es determinista ante el orden de registro de los participantes', () => {
    const reversed = [...TWO_TIE_GROUPS].reverse();

    const normal = buildFixture(TWO_TIE_GROUPS, 6);
    const swapped = buildFixture(reversed, 6);

    const a = deriveRoundQualification(normal.round, normal.state);
    const b = deriveRoundQualification(swapped.round, swapped.state);

    assert.ok(a);
    assert.ok(b);

    const qualifiedA = a.assignments.filter((x) => x.isQualified).map((x) => x.dancerId).sort();
    const qualifiedB = b.assignments.filter((x) => x.isQualified).map((x) => x.dancerId).sort();
    assert.deepEqual(qualifiedB, qualifiedA);
    assert.equal(b.qualifiedCount, a.qualifiedCount);
    assert.equal(b.tieAtCut, a.tieAtCut);

    // Y el detalle por participante es idéntico.
    const byIdA = Object.fromEntries(a.assignments.map((x) => [x.dancerId, x]));
    const byIdB = Object.fromEntries(b.assignments.map((x) => [x.dancerId, x]));
    assert.deepEqual(byIdB, byIdA);
  });
});
