/**
 * STEP 3F — CUALIFICACIÓN: corte exacto (D2)
 *
 * Invariante: cuando `qualifyingSlots` coincide con el número de candidatos,
 * TODOS califican y el corte NO se considera un empate en la frontera
 * (`tieAtCut = false`): no se excluye a nadie, luego no hay nada que expandir.
 *
 * Un empate situado dentro del corte tampoco es "empate en la frontera": el
 * grupo empatado queda íntegramente dentro de los cupos.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRoundQualification } from '../src/services/judgePanelEngine.ts';
import type { AppDatabaseState, Dancer, ScoreSubmission } from '../src/types/scoring.ts';
import type { Round } from '../src/types/domain.ts';

const ROUND_ID = 'round-test-exact-cut';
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
    name: 'Ronda de corte exacto',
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

describe('STEP 3F — CUALIFICACIÓN: corte exacto (D2)', () => {
  test('con cupos iguales al número de candidatos califican todos y tieAtCut=false', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 9.5 },
        { id: 'dan-2', name: 'Participante 2', score: 8.75 },
        { id: 'dan-3', name: 'Participante 3', score: 8.0 },
        { id: 'dan-4', name: 'Participante 4', score: 7.25 },
      ],
      4
    );

    const computation = deriveRoundQualification(round, state);

    assert.ok(computation);
    assert.equal(computation.configured, true);
    assert.equal(computation.qualifyingSlots, 4);
    assert.equal(computation.qualifiedCount, 4);
    assert.equal(computation.tieAtCut, false);
    assert.equal(
      computation.assignments.filter((a) => a.isQualified).length,
      4,
      'Con corte exacto nadie queda fuera.'
    );
    assert.equal(computation.assignments.filter((a) => !a.isQualified).length, 0);
  });

  test('con cupos exactos y un empate entre los candidatos tampoco hay empate en la frontera', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 9.5 },
        { id: 'dan-2', name: 'Participante 2', score: 8.5 },
        { id: 'dan-3', name: 'Participante 3', score: 7.5 },
        { id: 'dan-4', name: 'Participante 4', score: 7.5 },
      ],
      4
    );

    const computation = deriveRoundQualification(round, state);

    assert.ok(computation);
    assert.equal(computation.qualifiedCount, 4);
    assert.equal(
      computation.tieAtCut,
      false,
      'El empate queda dentro del corte: no hay expansión y no es empate en la frontera.'
    );

    const tied = computation.assignments.filter((a) => a.rank === 3);
    assert.equal(tied.length, 2);
    assert.ok(tied.every((a) => a.isQualified));
  });

  test('con un cupo menos que candidatos se excluye exactamente al último del ranking', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 9.5 },
        { id: 'dan-2', name: 'Participante 2', score: 8.75 },
        { id: 'dan-3', name: 'Participante 3', score: 8.0 },
        { id: 'dan-4', name: 'Participante 4', score: 7.25 },
        { id: 'dan-5', name: 'Participante 5', score: 6.5 },
      ],
      4
    );

    const computation = deriveRoundQualification(round, state);

    assert.ok(computation);
    assert.equal(computation.qualifiedCount, 4);
    assert.equal(computation.tieAtCut, false);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(qualified.slice().sort(), ['dan-1', 'dan-2', 'dan-3', 'dan-4']);

    const excluded = computation.assignments.find((a) => !a.isQualified);
    assert.ok(excluded);
    assert.equal(excluded.dancerId, 'dan-5');
    assert.equal(excluded.rank, 5);
  });

  test('un empate situado dentro del corte no habilita la expansión: los empatados caen juntos', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 9.5 },
        { id: 'dan-2', name: 'Participante 2', score: 8.75 },
        { id: 'dan-3', name: 'Participante 3', score: 8.0 },
        { id: 'dan-4', name: 'Participante 4', score: 8.0 },
        { id: 'dan-5', name: 'Participante 5', score: 7.0 },
      ],
      4
    );

    const computation = deriveRoundQualification(round, state);

    assert.ok(computation);
    // El grupo empatado (rank 3) queda dentro de los 4 cupos: nadie se expande.
    assert.equal(computation.qualifiedCount, 4);
    assert.equal(computation.tieAtCut, false);

    const tied = computation.assignments.filter((a) => a.rank === 3);
    assert.equal(tied.length, 2);
    assert.ok(tied.every((a) => a.isQualified));

    const excluded = computation.assignments.find((a) => !a.isQualified);
    assert.ok(excluded);
    assert.equal(excluded.dancerId, 'dan-5');
  });
});
