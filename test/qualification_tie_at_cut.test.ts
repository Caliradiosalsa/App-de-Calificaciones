/**
 * STEP 3F — CUALIFICACIÓN: empate en la frontera (D3)
 *
 * Invariante: cuando el grupo que ocupa la posición de corte está empatado,
 * avanzan TODOS los empatados (D3). El empate NO se resuelve con un criterio
 * secundario inventado (ni técnica, ni presencia, ni antigüedad, ni orden de
 * inscripción ni dorsal): el resultado queda empatado y se expresa en
 * `tieAtCut = true` con el número real de clasificados en `qualifiedCount`.
 *
 * Escenario del contrato §8: cupos = 5, posiciones canónicas 1,2,3,4,5,5,7.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRoundQualification } from '../src/services/judgePanelEngine.ts';
import type { AppDatabaseState, Dancer, ScoreSubmission } from '../src/types/scoring.ts';
import type { Round } from '../src/types/domain.ts';

const ROUND_ID = 'round-test-tie-at-cut';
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
    name: 'Ronda con empate en la frontera',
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

/** Posiciones canónicas 1,2,3,4,5,5,7: los puestos 5 y 6 están empatados. */
const RANKING_WITH_TIE_AT_FIVE = [
  { id: 'dan-1', name: 'Participante 1', score: 10 },
  { id: 'dan-2', name: 'Participante 2', score: 9.5 },
  { id: 'dan-3', name: 'Participante 3', score: 9 },
  { id: 'dan-4', name: 'Participante 4', score: 8.5 },
  { id: 'dan-5', name: 'Participante 5', score: 8 },
  { id: 'dan-6', name: 'Participante 6', score: 8 },
  { id: 'dan-7', name: 'Participante 7', score: 7 },
];

describe('STEP 3F — CUALIFICACIÓN: empate en la frontera (D3)', () => {
  test('con empate en la frontera califican LOS DOS empatados: qualifiedCount=6 y tieAtCut=true', () => {
    const { state, round } = buildFixture(RANKING_WITH_TIE_AT_FIVE, 5);

    const computation = deriveRoundQualification(round, state);

    assert.ok(computation);
    assert.equal(computation.configured, true);
    assert.equal(computation.qualifyingSlots, 5);
    assert.equal(computation.qualifiedCount, 6, 'Los cupos son un máximo, pero el empate en la frontera expande (D3).');
    assert.equal(computation.tieAtCut, true);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(
      qualified.slice().sort(),
      ['dan-1', 'dan-2', 'dan-3', 'dan-4', 'dan-5', 'dan-6'],
      'Los dos empatados en la frontera avanzan ambos.'
    );

    // El participante por debajo de la frontera NO es promovido.
    const excluded = computation.assignments.find((a) => !a.isQualified);
    assert.ok(excluded);
    assert.equal(excluded.dancerId, 'dan-7');
    assert.equal(excluded.rank, 7);
  });

  test('el empate en la frontera conserva el mismo puesto canónico a los dos empatados', () => {
    const { state, round } = buildFixture(RANKING_WITH_TIE_AT_FIVE, 5);

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);

    const tied = computation.assignments.filter((a) => a.rank === 5);
    assert.equal(tied.length, 2, 'El ranking canónico asigna el MISMO puesto a los empatados.');
    assert.deepEqual(tied.map((a) => a.dancerId).sort(), ['dan-5', 'dan-6']);
    assert.ok(
      tied.every((a) => a.isQualified),
      'Ambos empatados de la frontera califican.'
    );
    assert.ok(
      tied.every((a) => a.finalNetScore === 8),
      'La nota neta es idéntica: no se rompió el empate con la nota.'
    );
    assert.ok(
      tied.every((a) => a.judgeCount === JUDGE_IDS.length),
      'Ambos recibieron la misma cantidad de evaluaciones.'
    );
    assert.ok(
      tied.every((a) => a.didNotShow !== true),
      'La presencia no se usa como criterio secundario.'
    );
  });

  test('NO se inventa criterio secundario: el resultado es simétrico ante el orden de inscripción', () => {
    // Mismo conjunto de notas, pero con los dos empatados en la frontera
    // registrados en orden inverso. Si el motor usara un criterio secundario
    // (orden de inscripción, dorsal, nombre, etc.) el conjunto de clasificados
    // cambiaría.
    const reversed = [
      RANKING_WITH_TIE_AT_FIVE[0],
      RANKING_WITH_TIE_AT_FIVE[1],
      RANKING_WITH_TIE_AT_FIVE[2],
      RANKING_WITH_TIE_AT_FIVE[3],
      RANKING_WITH_TIE_AT_FIVE[6],
      RANKING_WITH_TIE_AT_FIVE[5],
      RANKING_WITH_TIE_AT_FIVE[4],
    ];

    const normalFixture = buildFixture(RANKING_WITH_TIE_AT_FIVE, 5);
    const swappedFixture = buildFixture(reversed, 5);

    const normal = deriveRoundQualification(normalFixture.round, normalFixture.state);
    const swapped = deriveRoundQualification(swappedFixture.round, swappedFixture.state);

    assert.ok(normal);
    assert.ok(swapped);

    const normalQualified = normal.assignments
      .filter((a) => a.isQualified)
      .map((a) => a.dancerId)
      .sort();
    const swappedQualified = swapped.assignments
      .filter((a) => a.isQualified)
      .map((a) => a.dancerId)
      .sort();

    assert.deepEqual(swappedQualified, normalQualified);
    assert.equal(swapped.qualifiedCount, 6);
    assert.equal(swapped.tieAtCut, true);
  });

  test('con 6 participantes y cupos=5 el empate de la frontera deja 6 clasificados', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 10 },
        { id: 'dan-2', name: 'Participante 2', score: 9.5 },
        { id: 'dan-3', name: 'Participante 3', score: 9 },
        { id: 'dan-4', name: 'Participante 4', score: 8.5 },
        { id: 'dan-5', name: 'Participante 5', score: 8 },
        { id: 'dan-6', name: 'Participante 6', score: 8 },
      ],
      5
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);
    assert.equal(computation.qualifiedCount, 6);
    assert.equal(computation.tieAtCut, true);
    assert.equal(computation.assignments.filter((a) => !a.isQualified).length, 0);
  });

  test('la regla congelada declara la expansión del empate y la exclusión del ausente', () => {
    const { state, round } = buildFixture(RANKING_WITH_TIE_AT_FIVE, 5);

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);

    assert.equal(computation.rule.mode, 'cut_line_tie_expansion');
    assert.equal(computation.rule.configured, true);
    assert.equal(computation.rule.maxQualifiers, 5);
    assert.equal(computation.rule.cutLineTie, 'all_tied_qualify');
    assert.equal(computation.rule.absentPolicy, 'excluded_from_candidates');
    assert.equal(computation.rule.version, 1);
  });
});
