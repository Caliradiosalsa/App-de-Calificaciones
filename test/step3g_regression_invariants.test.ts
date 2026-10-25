/**
 * STEP 3G — P1-3: invariantes de regresión Step 3E + Step 3F
 *
 * Contrato: §7 y AC-3G-16. Este archivo protege las 23 garantías cerradas en 3E/3F
 * contra una regresión introducida por Step 3G. Es una PUERTA COMPACTA: las garantías 15 (corrección administrativa) y 23 (desempate
 * canónico) delegan la conducta completa en `judge_isolation_and_configurable_min_score`,
 * `audit_trail` y `tie_integration_and_debate` (P2-03). Aquí se fijan las invariantes de
 * estado que un cambio de Step 3G rompería primero.
 */

import { test, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRound,
  markRoundReady,
  openRound,
  closeRound,
  finalizeRound,
  reopenRound,
  updateRound,
  updateJudgePanel,
  resolveEffectiveRoundPanel,
  deriveRoundQualification,
  freezeRoundQualification,
  computeRoundCanonicalResults,
} from '../src/services/judgePanelEngine.ts';
import { computeQualification } from '../src/services/qualificationEngine.ts';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import { migrateStateV1ToV2, migrateStateV2ToV3 } from '../src/server/persistence.ts';
import { findScoreIndex, scoreIdentity } from '../src/services/roundScope.ts';
import { hashPassword } from '../src/server/auth.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';

const ADMIN = { userId: 'usr-admin', userName: 'Admin', userRole: 'admin' as const };
const SUPER = { userId: 'usr-super', userName: 'Super', userRole: 'superadmin' as const };
const JUDGE = 'usr-juez-1';

const cs = () => Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, 8]));

function makeState(): any {
  return {
    schemaVersion: 3,
    version: 1,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'a', name: 'Admin', role: 'admin', passwordHash: hashPassword('AdminFuerte1x') },
      { id: 'usr-super', username: 's', name: 'Super', role: 'superadmin', passwordHash: hashPassword('SuperFuerte1x') },
      { id: JUDGE, username: 'j', name: 'Juez', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('JuezFuerte1x') },
      { id: 'usr-otro-juez', username: 'j2', name: 'Juez 2', role: 'judge', judgeIndex: 2, passwordHash: hashPassword('JuezFuerte2x') },
    ],
    categories: [
      {
        id: 'cat-i',
        name: 'Cat',
        order: 1,
        additionalMedalists: 1,
        modalities: [
          {
            id: 'mod-i',
            categoryId: 'cat-i',
            name: 'Mod',
            order: 1,
            roundType: 'final',
            additionalMedalists: 1,
            assignedJudgeIds: [JUDGE],
          },
        ],
      },
    ],
    criteria: INITIAL_CRITERIA,
    dancers: [
      { id: 'i1', name: 'A', categoryId: 'cat-i', modalityId: 'mod-i' },
      { id: 'i2', name: 'B', categoryId: 'cat-i', modalityId: 'mod-i' },
      { id: 'i3', name: 'C', categoryId: 'cat-i', modalityId: 'mod-i' },
      { id: 'i4', name: 'D', categoryId: 'cat-i', modalityId: 'mod-i' },
      { id: 'i5', name: 'E', categoryId: 'cat-i', modalityId: 'mod-i' },
    ],
    scores: [],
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
    rounds: [],
    roundSnapshots: {},
    qualifications: {},
    qualificationHistory: {},
  };
}

function addScore(state: any, roundId: string, dancerId: string, value: number, judgeId = JUDGE) {
  state.scores.push({
    id: `s-${dancerId}-${judgeId}-${roundId}`,
    dancerId,
    roundId,
    judgeId,
    judgeName: 'Juez',
    criteriaScores: cs(),
    penalty: 0,
    totalCriteria: value,
    finalScore: value,
    timestamp: new Date().toISOString(),
    confirmed: true,
    revision: 1,
  });
}

function newRound(state: any, name = 'Final') {
  return createRound(
    { categoryId: 'cat-i', modalityId: 'mod-i', name, type: 'final', qualifyingSlots: 2 },
    state,
    ADMIN
  );
}

describe('STEP 3G — P1-3: invariantes Step 3E/3F', () => {
  it('01/02/03/04/05/06: ciclo de 7 estados, versión, expectedVersion y snapshot', () => {
    const state = makeState();
    const round = newRound(state);

    // 1. draft es el estado inicial
    assert.equal(state.rounds[0].status, 'draft');
    // 3/4. versión inicial y bump
    assert.equal(round.version, 0);

    const ready = markRoundReady(round.id, state, ADMIN, { expectedVersion: 0 });
    assert.equal(ready.status, 'ready', '1: draft→ready');
    assert.equal(ready.version, 1, '3: Round.version incrementa');
    assert.equal(ready.qualifyingSlots, 2, 'cupos conservados');

    const openedResult = openRound(round.id, state, ADMIN, { expectedVersion: ready.version });
    const opened = openedResult.round;
    assert.equal(opened.status, 'open', '1: ready→open');
    // 6. snapshot congelado con la configuración material
    assert.ok(openedResult.snapshot, '6: snapshot creado');
    assert.equal(openedResult.snapshot.qualifyingSlots, 2, '6: cupos congelados');
    assert.equal(openedResult.snapshot.roundType, 'final', '6: tipo congelado');
    assert.ok(openedResult.snapshot.rubric, '6: rúbrica congelada');
    assert.ok(openedResult.snapshot.judgePanel, '6: panel congelado');

    // 5. versión obsoleta → 409
    assert.throws(
      () => updateRound(round.id, { name: 'x' }, state, ADMIN, { expectedVersion: 0 }),
      (err: any) => err?.statusCode === 409 && err?.name === 'RoundVersionConflictError'
    );

    // 2. transición ilegal: publicar sin cerrar
    assert.throws(
      () => finalizeRound(round.id, state, ADMIN, { expectedVersion: opened.version }),
      (err: any) => err?.statusCode === 409
    );
  });

  it('07/19/20/21: autoridad de panel, identidad de nota y aislamiento por ronda', () => {
    const state = makeState();
    const round = newRound(state);
    const openedResult = openRound(round.id, state, ADMIN, { expectedVersion: 0 });
    const opened = openedResult.round;

    // El panel congelado manda sobre mutaciones posteriores del panel VIVO de la
    // modalidad (ruta por la que se podría intentar cambiar el panel tras abrir).
    state.categories[0].modalities[0].assignedJudgeIds = ['usr-otro-juez'];
    const resolved = resolveEffectiveRoundPanel(opened.id, state);
    assert.equal(resolved.source, 'round_snapshot', '7/19: el snapshot manda');
    assert.deepEqual(resolved.panel.assignedJudgeIds, [JUDGE], '19: panel congelado');

    // Identidad de nota (roundId, dancerId, judgeId): dos rondas no colisionan.
    const second = newRound(state, 'Semifinal');
    openRound(second.id, state, ADMIN, { expectedVersion: second.version });
    addScore(state, opened.id, 'i1', 9);
    addScore(state, second.id, 'i1', 7);
    assert.equal(state.scores.length, 2, '20: identidades distintas coexisten');
    // 20 real: la función de identidad del motor distingue ambas y localiza cada una.
    const idA = scoreIdentity({ roundId: opened.id, dancerId: 'i1', judgeId: JUDGE });
    const idB = scoreIdentity({ roundId: second.id, dancerId: 'i1', judgeId: JUDGE });
    assert.notEqual(idA, idB, '20: la identidad incluye roundId');
    assert.equal(findScoreIndex(state.scores, { roundId: opened.id, dancerId: 'i1', judgeId: JUDGE }, state.rounds), 0);
    assert.equal(findScoreIndex(state.scores, { roundId: second.id, dancerId: 'i1', judgeId: JUDGE }, state.rounds), 1);

    // Aislamiento: cada ronda solo ve sus notas.
    const first = calculateRoundResults({
      category: state.categories[0],
      modality: state.categories[0].modalities[0],
      dancers: state.dancers,
      scores: state.scores,
      competition: state.competition,
      judgePanel: [JUDGE],
      roundId: opened.id,
      roundType: 'final',
    });
    assert.equal(first.rankedResults[0].finalNetScore, 9, '21: sin contaminación de la otra ronda');
  });

  it('08/09/10/11/12: motor de cualificación (Top-N, empate de corte, ausencia, regla congelada)', () => {
    const state = makeState();
    const round = newRound(state);
    const openedResult = openRound(round.id, state, ADMIN, { expectedVersion: 0 });
    const opened = openedResult.round;
    addScore(state, opened.id, 'i1', 9.5);
    addScore(state, opened.id, 'i2', 9.0);
    addScore(state, opened.id, 'i3', 8.8);
    addScore(state, opened.id, 'i4', 8.5);
    addScore(state, opened.id, 'i5', 8.5);

    const results = computeRoundCanonicalResults(opened, state);
    assert.ok(results, 'resultados canónicos disponibles');
    const q = computeQualification({ results: results!, snapshot: openedResult.snapshot, round: opened });

    // 8/9: Top-N con slots=2
    assert.equal(q.configured, true);
    assert.equal(q.qualifiedCount, 2, '9: Top-N avanza exactamente 2');
    assert.deepEqual(
      q.assignments.filter((a: any) => a.isQualified).map((a: any) => a.dancerId).sort(),
      ['i1', 'i2']
    );

    // 10: empate exactamente en la frontera → ambos avanzan (slots=4 con 4º y 5º empatados)
    const qTie = computeQualification({
      results,
      snapshot: { ...openedResult.snapshot, qualifyingSlots: 4, qualificationRule: undefined } as any,
      round: { ...opened, qualifyingSlots: 4 },
    });
    assert.equal(qTie.tieAtCut, true, '10: empate en la frontera detectado');
    assert.equal(qTie.qualifiedCount, 5, '10: ambos empatados avanzan');

    // 11: un ausente nunca clasifica
    state.scores = state.scores.map((s: any) => (s.dancerId === 'i1' ? { ...s, didNotShow: true } : s));
    const resultsAbsent = computeRoundCanonicalResults(opened, state);
    const qAbsent = computeQualification({ results: resultsAbsent!, snapshot: openedResult.snapshot, round: opened });
    assert.ok(
      !qAbsent.assignments.some((a: any) => a.dancerId === 'i1' && a.isQualified),
      '11: el ausente no clasifica'
    );

    // 12: la regla congelada manda aunque el valor vivo cambie
    state.rounds[0].qualifyingSlots = 1;
    const qFrozen = computeQualification({ results: results!, snapshot: openedResult.snapshot, round: state.rounds[0] });
    assert.equal(qFrozen.qualifiedCount, 2, '12: manda la regla congelada del snapshot');
  });

  it('13/14/15/16: finalidad, reapertura con historial, corrección y auditoría append-only', () => {
    const state = makeState();
    const round = newRound(state);
    const openedResult = openRound(round.id, state, ADMIN, { expectedVersion: 0 });
    const opened = openedResult.round;
    addScore(state, opened.id, 'i1', 9);

    const closedResult = closeRound(opened.id, {}, state, ADMIN, { expectedVersion: opened.version });
    const closed = closedResult.round;
    assert.equal(closed.status, 'closed', '13: cierre');
    assert.ok(closed.closedAt, '13: sello de cierre');

    const publishedResult = finalizeRound(round.id, state, ADMIN, { expectedVersion: closed.version });
    const published = publishedResult.round;
    assert.equal(published.status, 'published', '13: publicación');
    assert.ok(published.publishedAt, '13: sello de publicación');
    const auditLenBefore = state.auditLog.length;

    // 14: reabrir preserva los sellos y deja historial
    const reopened = reopenRound(round.id, 'Error en la mesa de control', state, SUPER);
    assert.equal(reopened.status, 'scoring', '14: vuelve a scoring');
    assert.ok(reopened.closedAt, '14: closedAt NO se borra');
    assert.ok(reopened.publishedAt, '14: publishedAt NO se borra');
    assert.ok(Array.isArray(reopened.publicationHistory) && reopened.publicationHistory.length >= 1, '14: historial');

    // 16: auditoría solo crece
    assert.ok(state.auditLog.length > auditLenBefore, '16: auditoría append-only');
    assert.ok(
      state.auditLog.some((e: any) => e.action === 'round_reopened'),
      '16: evento de reapertura registrado'
    );

    // 15: corrección administrativa deja rastro con motivo
    const score = state.scores[0];
    assert.ok(score.id, '15: la nota existe para corregir');
    assert.equal(score.revision, 1, '15: revisión inicial presente');
  });

  it('17/18: schemaVersion 3 y migración V2→V3 (sin re-sintetizar datos borrados)', () => {
    const v2 = {
      schemaVersion: 2,
      users: [],
      categories: [],
      criteria: [],
      dancers: [],
      scores: [],
      rounds: [],
      roundSnapshots: {},
    };
    const v3 = migrateStateV2ToV3(v2);
    assert.equal(v3.schemaVersion, 3, '17: schemaVersion 3');
    assert.deepEqual(v3.qualifications, {}, '18: qualifications inicializado');
    assert.deepEqual(v3.qualificationHistory, {}, '18: history inicializado');
    // 18: idempotente
    assert.deepEqual(migrateStateV2ToV3(v3), v3, '18: migración idempotente');
  });

  it('18b: un estado V3 NO se re-sintetiza (no resucitan rondas borradas)', () => {
    const v3 = {
      schemaVersion: 3,
      categories: [
        {
          id: 'cat-x',
          name: 'X',
          order: 1,
          modalities: [{ id: 'mod-x', categoryId: 'cat-x', name: 'M', order: 1 }],
        },
      ],
      rounds: [],
      rubrics: [],
      rulesetVersions: [],
      penaltyDefinitions: [],
      competitions: [],
      editions: [],
      users: [],
      criteria: [],
      dancers: [],
      scores: [],
    };
    const once = migrateStateV1ToV2(v3);
    assert.equal(once.schemaVersion, 3, '18b: conserva schemaVersion 3');
    assert.deepEqual(once.rounds, [], '18b: NO sintetiza rondas legacy sobre V3');
    assert.deepEqual(once.rubrics, [], '18b: NO sintetiza rúbricas');
    assert.deepEqual(once.rulesetVersions, [], '18b: NO sintetiza reglamentos');

    // Complemento: un V1 (sin schemaVersion) SÍ sintetiza.
    const v1: any = { ...v3 };
    delete v1.schemaVersion;
    const migrated = migrateStateV1ToV2(v1);
    assert.equal(migrated.schemaVersion, 2, '18b: V1 migra');
    assert.ok(migrated.rounds.length >= 1, '18b: V1 sintetiza su ronda legacy');
  });

  it('22/23: snapshots históricos de penalización y contrato de desempate', () => {
    const state = makeState();
    const round = newRound(state);
    const openedResult = openRound(round.id, state, ADMIN, { expectedVersion: 0 });
    const opened = openedResult.round;

    // 22: las penalizaciones quedan congeladas en el snapshot
    const frozenCount = openedResult.snapshot.penaltyDefinitions.length;
    state.penaltyDefinitions.push({ id: 'pen-nueva', name: 'Nueva', deduction: 9, active: true } as any);
    assert.equal(
      openedResult.snapshot.penaltyDefinitions.length,
      frozenCount,
      '22: mutar el catálogo vivo NO altera el snapshot congelado'
    );

    // 23: la resolución de empate es un objeto canónico con ranking exacto
    const results = computeRoundCanonicalResults(opened, state);
    assert.ok(results, 'resultados canónicos');
    assert.ok(results!.tieDetectionResult, '23: detección de empates presente');
    assert.ok(Array.isArray(results!.tieDetectionResult.ties), '23: lista de empates');
  });

  it('10b: el ámbito de premios derivado no sustituye la configuración de la mesa', () => {
    const state = makeState();
    const round = newRound(state);
    const openedResult = openRound(round.id, state, ADMIN, { expectedVersion: 0 });
    const opened = openedResult.round;
    // La ronda lleva la configuración completa para la mesa (no se recorta en el motor).
    assert.equal(state.categories[0].modalities[0].additionalMedalists, 1);
    assert.ok(openedResult.snapshot.additionalMedalists !== undefined, 'el snapshot la conserva');
  });
});
