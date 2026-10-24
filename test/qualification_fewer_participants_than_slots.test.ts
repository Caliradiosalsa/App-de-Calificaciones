/**
 * STEP 3F — CUALIFICACIÓN: menos participantes que cupos (D2 §7.4)
 *
 * Invariante: `qualifyingSlots` es el MÁXIMO de avances, no un cupo que deba
 * llenarse. Si hay menos participantes que cupos, avanzan todos los que hay y
 * la cualificación sigue declarada como configurada.
 *
 * Además: una ronda que NO declara `qualifyingSlots` no tiene cualificación
 * (`configured: false`) y nadie avanza — no se inventa un avance.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRoundQualification } from '../src/services/judgePanelEngine.ts';
import type { AppDatabaseState, Dancer, ScoreSubmission } from '../src/types/scoring.ts';
import type { Round } from '../src/types/domain.ts';

const ROUND_ID = 'round-test-fewer-slots';
const JUDGE_IDS = ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'];

interface ParticipantSpec {
  id: string;
  name: string;
  /** Nota bruta idéntica para cada juez del panel. */
  score?: number;
  /** Todos los jueces reportan que el participante no se presentó. */
  didNotShow?: boolean;
  /** Ausencia oficial confirmada por mesa de control. */
  officialAbsence?: boolean;
  /** Participante sin ninguna nota registrada (rank canónico 0). */
  unscored?: boolean;
}

function buildFixture(specs: ParticipantSpec[], qualifyingSlots: number | undefined) {
  const dancers: Dancer[] = [];
  const scores: ScoreSubmission[] = [];

  for (const spec of specs) {
    dancers.push({
      id: spec.id,
      name: spec.name,
      categoryId: 'cat-salsa',
      modalityId: 'mod-on1',
      bibNumber: spec.id,
      ...(spec.officialAbsence
        ? {
            officialAbsence: {
              confirmed: true,
              confirmedByUserId: 'usr-admin',
              confirmedByUserName: 'Admin',
              confirmedAt: '2026-01-01T00:00:00.000Z',
              reason: 'Ausencia confirmada para prueba',
            },
          }
        : {}),
    });

    if (spec.unscored) continue;

    const value = spec.score ?? 0;
    for (const judgeId of JUDGE_IDS) {
      scores.push({
        id: `${spec.id}-${judgeId}`,
        dancerId: spec.id,
        roundId: ROUND_ID,
        judgeId,
        judgeName: judgeId,
        criteriaScores: { 'crit-tecnica': value, 'crit-sabor': value },
        penalty: 0,
        totalCriteria: value,
        finalScore: value,
        timestamp: '2026-01-01T00:00:00.000Z',
        confirmed: true,
        ...(spec.didNotShow ? { didNotShow: true } : {}),
      });
    }
  }

  const round: Round = {
    id: ROUND_ID,
    categoryId: 'cat-salsa',
    modalityId: 'mod-on1',
    name: 'Ronda con cupos de sobra',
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

describe('STEP 3F — CUALIFICACIÓN: menos participantes que cupos (D2)', () => {
  test('con 2 participantes y 5 cupos avanzan ambos, con configured=true y qualifiedCount=2', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 9.0 },
        { id: 'dan-2', name: 'Participante 2', score: 7.25 },
      ],
      5
    );

    const computation = deriveRoundQualification(round, state);

    assert.ok(computation);
    assert.equal(computation.configured, true);
    assert.equal(computation.qualifyingSlots, 5, 'Los cupos declarados se conservan aunque falten participantes.');
    assert.equal(computation.qualifiedCount, 2);
    assert.equal(computation.tieAtCut, false);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(qualified.slice().sort(), ['dan-1', 'dan-2']);
  });

  test('con 3 participantes y 5 cupos clasifican los 3 sin llenar cupos ficticios', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 9.0 },
        { id: 'dan-2', name: 'Participante 2', score: 8.0 },
        { id: 'dan-3', name: 'Participante 3', score: 7.0 },
      ],
      5
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);
    assert.equal(computation.qualifiedCount, 3);
    assert.equal(
      computation.assignments.filter((a) => a.isQualified).length,
      3
    );
    assert.equal(computation.assignments.filter((a) => !a.isQualified).length, 0);
  });

  test('una ronda sin cupos declarados no tiene cualificación y nadie avanza', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Participante 1', score: 9.0 },
        { id: 'dan-2', name: 'Participante 2', score: 8.0 },
      ],
      undefined
    );

    const computation = deriveRoundQualification(round, state);

    assert.ok(computation);
    assert.equal(computation.configured, false);
    assert.equal(computation.qualifyingSlots, 0);
    assert.equal(computation.qualifiedCount, 0);
    assert.equal(computation.tieAtCut, false);
    assert.equal(
      computation.assignments.filter((a) => a.isQualified).length,
      0,
      'Sin cupos declarados nadie avanza: no se inventa un avance.'
    );
    assert.equal(computation.rule.configured, false);
    assert.equal(computation.rule.maxQualifiers, 0);
  });

  test('una ronda sin participantes ni cupos no clasifica a nadie', () => {
    const { state, round } = buildFixture([], 5);

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);
    assert.equal(computation.configured, true);
    assert.equal(computation.qualifiedCount, 0);
    assert.equal(computation.tieAtCut, false);
    assert.equal(computation.assignments.length, 0);
  });

  test('GATE-B: un ausente (todos los jueces reportan didNotShow) nunca califica y no consume cupo', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Presente 1', score: 9.0 },
        { id: 'dan-2', name: 'Presente 2', score: 8.0 },
        { id: 'dan-3', name: 'Ausente por reporte del panel', didNotShow: true },
      ],
      2
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);

    // Si el ausente consumiera un cupo, solo habría un clasificado.
    assert.equal(computation.qualifiedCount, 2);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(qualified.slice().sort(), ['dan-1', 'dan-2']);

    const absent = computation.assignments.find((a) => a.dancerId === 'dan-3');
    assert.ok(absent);
    assert.equal(absent.isQualified, false);
    assert.equal(absent.didNotShow, true);
    assert.equal(absent.rank, 0);
  });

  test('GATE-B: un ausente con ausencia oficial confirmada tampoco califica ni consume cupo', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Presente 1', score: 9.5 },
        { id: 'dan-2', name: 'Presente 2', score: 8.5 },
        { id: 'dan-3', name: 'Presente 3', score: 7.5 },
        { id: 'dan-4', name: 'Ausencia oficial', officialAbsence: true },
      ],
      2
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);
    assert.equal(computation.qualifiedCount, 2);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(qualified.slice().sort(), ['dan-1', 'dan-2']);

    const absent = computation.assignments.find((a) => a.dancerId === 'dan-4');
    assert.ok(absent);
    assert.equal(absent.isQualified, false);
    assert.equal(absent.didNotShow, true);
  });

  test('un participante sin notas (rank canónico 0) nunca califica', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Presente 1', score: 9.0 },
        { id: 'dan-2', name: 'Presente 2', score: 8.0 },
        { id: 'dan-3', name: 'Sin calificar', unscored: true },
      ],
      2
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);
    assert.equal(computation.qualifiedCount, 2);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(qualified.slice().sort(), ['dan-1', 'dan-2']);

    const unscored = computation.assignments.find((a) => a.dancerId === 'dan-3');
    assert.ok(unscored);
    assert.equal(unscored.isQualified, false);
    assert.equal(unscored.rank, 0);
    assert.equal(unscored.judgeCount, 0);
  });

  test('un ausente ni un sin calificar pueden ser promovidos por la expansión del corte', () => {
    const { state, round } = buildFixture(
      [
        { id: 'dan-1', name: 'Presente 1', score: 9.0 },
        { id: 'dan-2', name: 'Presente 2', score: 8.0 },
        { id: 'dan-3', name: 'Presente 3', score: 7.0 },
        { id: 'dan-4', name: 'Ausente', didNotShow: true },
        { id: 'dan-5', name: 'Sin calificar', unscored: true },
      ],
      2
    );

    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);
    assert.equal(computation.qualifiedCount, 2);

    const qualified = computation.assignments.filter((a) => a.isQualified).map((a) => a.dancerId);
    assert.deepEqual(qualified.slice().sort(), ['dan-1', 'dan-2']);

    for (const notQualified of computation.assignments.filter((a) => !a.isQualified)) {
      assert.ok(
        notQualified.rank === 0 || notQualified.rank > 2,
        `El participante ${notQualified.dancerId} no debe ser promovido: rank canónico ${notQualified.rank}.`
      );
    }
  });
});
