/**
 * STEP 3F — CUALIFICACIÓN: derivación Top-N (D2)
 *
 * Invariante: con `qualifyingSlots = N`, solo califican los N primeros del
 * RANKING CANÓNICO (`calculateRoundResults`), nunca un subconjunto elegido por
 * el cliente ni un criterio paralelo.
 *
 * El ranking canónico es la única autoridad: `deriveRoundQualification()`
 * consume `calculateRoundResults()` con el panel congelado y la nota neta
 * promedio por juez.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRoundQualification } from '../src/services/judgePanelEngine.ts';
import type { AppDatabaseState, Dancer, ScoreSubmission } from '../src/types/scoring.ts';
import type { Round } from '../src/types/domain.ts';

const ROUND_ID = 'round-test-top-n';
const JUDGE_IDS = ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'];

interface ParticipantSpec {
  id: string;
  name: string;
  /** Nota bruta idéntica para cada juez del panel. */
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
    name: 'Ronda Top-N de prueba',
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

describe('STEP 3F — CUALIFICACIÓN: derivación Top-N (D2)', () => {
  test('con 4 participantes y 2 cupos solo califican los 2 primeros del ranking canónico', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 9.5 },
        { id: 'dan-2', name: 'Participante 2', score: 8.25 },
        { id: 'dan-3', name: 'Participante 3', score: 7.5 },
        { id: 'dan-4', name: 'Participante 4', score: 6.75 },
      ],
      2
    );

    const computation = deriveRoundQualification(round, state);

    assert.ok(computation, 'La derivación de cualificación debe existir para una ronda resoluble.');
    assert.equal(computation.configured, true);
    assert.equal(computation.qualifyingSlots, 2);
    assert.equal(computation.qualifiedCount, 2);
    assert.equal(computation.tieAtCut, false);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(qualified.slice().sort(), ['dan-1', 'dan-2']);

    // Los NO clasificados también quedan explícitos y con su posición canónica.
    const notQualified = computation.assignments.filter((a) => !a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(notQualified.slice().sort(), ['dan-3', 'dan-4']);

    // La clasificación es un subconjunto del ranking canónico: los puestos
    // canónicos no se reescriben por el corte.
    const ranks = Object.fromEntries(
      computation.assignments.map((a) => [a.dancerId, a.rank])
    );
    assert.equal(ranks['dan-1'], 1);
    assert.equal(ranks['dan-2'], 2);
    assert.equal(ranks['dan-3'], 3);
    assert.equal(ranks['dan-4'], 4);
  });

  test('el corte Top-N respeta la nota neta promedio del panel, no el orden de inscripción', () => {
    const { state, round } = buildFixture(
      [
        // Registrado primero, pero peor nota: NO debe clasificar.
        { id: 'dan-1', name: 'Primero en la lista', score: 6.0 },
        { id: 'dan-2', name: 'Segundo en la lista', score: 9.9 },
        { id: 'dan-3', name: 'Tercero en la lista', score: 8.8 },
      ],
      2
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(qualified.slice().sort(), ['dan-2', 'dan-3']);
    assert.equal(computation.qualifiedCount, 2);
  });

  test('con 1 solo cupo clasifica exactamente al participante con mayor nota neta', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 7.0 },
        { id: 'dan-2', name: 'Participante 2', score: 10.0 },
        { id: 'dan-3', name: 'Participante 3', score: 9.0 },
      ],
      1
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);
    assert.equal(computation.qualifyingSlots, 1);
    assert.equal(computation.qualifiedCount, 1);

    const qualified = computation.assignments.filter((a) => a.isQualified);
    assert.equal(qualified.length, 1);
    assert.equal(qualified[0].dancerId, 'dan-2');
    assert.equal(qualified[0].rank, 1);
    assert.equal(qualified[0].finalNetScore, 10);
    assert.equal(qualified[0].judgeCount, JUDGE_IDS.length);
  });
});
