/**
 * STEP 3F — CUALIFICACIÓN: reproducibilidad histórica (D2 §7.10)
 *
 * Invariante: misma entrada (notas + snapshot + cupos + regla) ⇒ misma salida.
 * El registro congelado conserva `resultVersionRef` y `sourceSnapshotRef`, y la
 * configuración CONGELADA manda sobre la configuración viva: aunque la ronda
 * cambie después, la clasificación se reproduce igual.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRoundSnapshot } from '../src/types/scoring.ts';
import {
  computeRoundCanonicalResults,
  deriveRoundQualification,
  freezeRoundQualification,
} from '../src/services/judgePanelEngine.ts';
import { buildQualificationRecord } from '../src/services/qualificationEngine.ts';
import type { AppDatabaseState, Dancer, ScoreSubmission } from '../src/types/scoring.ts';
import type { Round } from '../src/types/domain.ts';

const ROUND_ID = 'round-test-reproducibility';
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
    name: 'Ronda reproducible',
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

const PARTICIPANTS: ParticipantSpec[] = [
  { id: 'dan-1', name: 'Participante 1', score: 9.5 },
  { id: 'dan-2', name: 'Participante 2', score: 8.75 },
  { id: 'dan-3', name: 'Participante 3', score: 8.0 },
  { id: 'dan-4', name: 'Participante 4', score: 7.0 },
];

const adminActor = { userId: 'usr-admin', userName: 'Admin', userRole: 'admin' as const };

/** Congela la configuración de la ronda (como hace `openRound`). */
function attachSnapshot(round: Round, state: AppDatabaseState) {
  const snapshot = createRoundSnapshot(round, state);
  round.snapshot = snapshot;
  state.roundSnapshots = { ...(state.roundSnapshots ?? {}), [round.id]: snapshot };
  return snapshot;
}

describe('STEP 3F — CUALIFICACIÓN: reproducibilidad (D2)', () => {
  test('misma entrada (notas + snapshot + cupos + regla) produce exactamente la misma salida', () => {
    const a = buildFixture(PARTICIPANTS, 2);
    const b = buildFixture(PARTICIPANTS, 2);

    const derivationA = deriveRoundQualification(a.round, a.state);
    const derivationB = deriveRoundQualification(b.round, b.state);

    assert.ok(derivationA);
    assert.ok(derivationB);
    assert.deepEqual(derivationA, derivationB);
    assert.equal(JSON.stringify(derivationA), JSON.stringify(derivationB));

    // Y también los resultados canónicos que la consumen.
    const resultsA = computeRoundCanonicalResults(a.round, a.state);
    const resultsB = computeRoundCanonicalResults(b.round, b.state);
    assert.ok(resultsA);
    assert.ok(resultsB);
    assert.deepEqual(
      resultsA.rankedResults.map((r) => [r.dancer.id, r.rank, r.finalNetScore]),
      resultsB.rankedResults.map((r) => [r.dancer.id, r.rank, r.finalNetScore])
    );
  });

  test('la configuración congelada en el snapshot manda sobre la configuración viva de la ronda', () => {
    const { state, round } = buildFixture(PARTICIPANTS, 2);

    // Se congela la ronda con 2 cupos.
    const snapshot = attachSnapshot(round, state);
    assert.equal(snapshot.qualifyingSlots, 2);
    assert.equal(snapshot.qualificationRule?.maxQualifiers, 2);

    const before = deriveRoundQualification(round, state);
    assert.ok(before);
    assert.equal(before.qualifyingSlots, 2);
    assert.equal(before.qualifiedCount, 2);

    // La configuración viva de la ronda cambia (cupos y regla): el congelado no.
    round.qualifyingSlots = 5;

    const after = deriveRoundQualification(round, state);
    assert.ok(after);
    assert.equal(after.qualifyingSlots, 2, 'El cutoff congelado manda.');
    assert.equal(after.qualifiedCount, 2);
    assert.deepEqual(
      after.assignments.filter((a) => a.isQualified).map((a) => a.dancerId),
      before.assignments.filter((a) => a.isQualified).map((a) => a.dancerId)
    );
    assert.deepEqual(after, before);
  });

  test('el registro congelado conserva la referencia de versión y de snapshot', () => {
    const { state, round } = buildFixture(PARTICIPANTS, 2);

    const snapshot = attachSnapshot(round, state);
    state.version = 7;

    const record = freezeRoundQualification(round.id, state, adminActor);

    assert.ok(record);
    assert.equal(record.roundId, round.id);
    assert.equal(record.resultVersionRef, 7);
    assert.equal(record.sourceSnapshotRef, `${ROUND_ID}@${snapshot.capturedAt}`);
    assert.equal(record.sourceSnapshotCapturedAt, snapshot.capturedAt);
    assert.equal(record.qualifyingSlotsAplicado, 2);
    assert.equal(record.qualifiedCount, 2);
    assert.equal(record.computedByUserId, 'usr-admin');
    assert.equal(record.rule.mode, 'cut_line_tie_expansion');
    assert.equal(record.rule.cutLineTie, 'all_tied_qualify');
  });

  test('recongelar sobre el mismo estado produce el mismo contenido y referencia el anterior', () => {
    const { state, round } = buildFixture(PARTICIPANTS, 2);

    attachSnapshot(round, state);

    const first = freezeRoundQualification(round.id, state, adminActor);
    assert.ok(first);

    const second = freezeRoundQualification(round.id, state, adminActor);
    assert.ok(second);

    assert.deepEqual(second.assignments, first.assignments);
    assert.equal(second.qualifiedCount, first.qualifiedCount);
    assert.equal(second.qualifyingSlotsAplicado, first.qualifyingSlotsAplicado);
    assert.equal(second.tieAtCut, first.tieAtCut);
    assert.deepEqual(second.rule, first.rule);

    assert.ok(second.supersedes, 'El segundo congelado referencia al anterior.');
    assert.equal(second.supersedes?.computedAt, first.computedAt);
    assert.equal(second.supersedes?.qualifiedCount, first.qualifiedCount);
    assert.equal(second.supersedes?.sourceSnapshotRef, first.sourceSnapshotRef);

    // Y el estado guarda el último registro en `qualifications[roundId]`.
    assert.equal(state.qualifications?.[round.id]?.computedAt, second.computedAt);
  });

  test('buildQualificationRecord es determinista: dos registros con la misma entrada solo difieren en computedAt', () => {
    const { state, round } = buildFixture(PARTICIPANTS, 2);
    const computation = deriveRoundQualification(round, state);
    assert.ok(computation);

    const a = buildQualificationRecord({
      round,
      computation,
      computedByUserId: 'usr-admin',
      resultVersionRef: 3,
    });
    const b = buildQualificationRecord({
      round,
      computation,
      computedByUserId: 'usr-admin',
      resultVersionRef: 3,
    });

    assert.deepEqual(
      { ...a, computedAt: 'X' },
      { ...b, computedAt: 'X' },
      'Salvo la marca de tiempo, el registro congelado es idéntico.'
    );
    assert.equal(a.resultVersionRef, 3);
    assert.equal(b.resultVersionRef, 3);
  });

  test('un empate en la frontera también se reproduce idéntico entre dos entradas equivalentes', () => {
    const tied: ParticipantSpec[] = [
      { id: 'dan-1', name: 'Participante 1', score: 9.5 },
      { id: 'dan-2', name: 'Participante 2', score: 8.75 },
      { id: 'dan-3', name: 'Participante 3', score: 8.75 },
      { id: 'dan-4', name: 'Participante 4', score: 7.0 },
    ];

    const a = buildFixture(tied, 2);
    const b = buildFixture(tied, 2);

    const derivationA = deriveRoundQualification(a.round, a.state);
    const derivationB = deriveRoundQualification(b.round, b.state);

    assert.ok(derivationA);
    assert.ok(derivationB);
    assert.equal(derivationA.tieAtCut, true);
    assert.equal(derivationA.qualifiedCount, 3);
    assert.deepEqual(derivationA, derivationB);
  });
});
