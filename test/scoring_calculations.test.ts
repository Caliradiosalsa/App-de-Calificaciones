import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  roundToPrecision,
  aggregateJudgeCriteria,
  aggregateJudgePanelScores,
  evaluateRoundQuorum,
  detectTies,
  ConfigurationError,
  CalculationError,
} from '../src/utils/scoringCalculations.ts';
import type {
  RoundJudgePanel,
  RubricCriterion,
} from '../src/types/domain.ts';

describe('Módulo Puro de Cálculos de Calificación y Quórum', () => {
  // ==========================================================================
  // 1. Redondeo Matemático Consistente
  // ==========================================================================
  describe('roundToPrecision', () => {
    it('aplica redondeo simétrico a 2 decimales (Round Half Up)', () => {
      assert.equal(roundToPrecision(8.255, 2), 8.26);
      assert.equal(roundToPrecision(8.254, 2), 8.25);
      assert.equal(roundToPrecision(9.999, 2), 10.0);
      assert.equal(roundToPrecision(5.001, 2), 5.0);
      assert.equal(roundToPrecision(-8.255, 2), -8.26);
    });

    it('rechaza valores no finitos o decimales inválidos (máximo 2 decimales)', () => {
      assert.throws(() => roundToPrecision(NaN, 2), CalculationError);
      assert.throws(() => roundToPrecision(Infinity, 2), CalculationError);
      assert.throws(() => roundToPrecision(8.5, -1), ConfigurationError);
      assert.throws(() => roundToPrecision(8.5, 1.5), ConfigurationError);
      assert.throws(() => roundToPrecision(8.5, 3), ConfigurationError); // Límite estricto a 2 decimales
    });
  });

  // ==========================================================================
  // 2. Agregación de Criterios (Un Solo Juez)
  // ==========================================================================
  describe('aggregateJudgeCriteria', () => {
    const sampleCriteria: RubricCriterion[] = [
      {
        id: 'crit-tech',
        rubricId: 'rub-1',
        name: 'Técnica',
        weight: 1.0,
        scaleMin: 5.0,
        scaleMax: 10.0,
        stepIncrements: [0.25, 0.5],
        order: 1,
      },
      {
        id: 'crit-mus',
        rubricId: 'rub-1',
        name: 'Musicalidad',
        weight: 2.0,
        scaleMin: 5.0,
        scaleMax: 10.0,
        stepIncrements: [0.25, 0.5],
        order: 2,
      },
      {
        id: 'crit-coreo',
        rubricId: 'rub-1',
        name: 'Coreografía',
        weight: 1.0,
        scaleMin: 5.0,
        scaleMax: 10.0,
        stepIncrements: [0.25, 0.5],
        order: 3,
      },
    ];

    it('agrega criterios mediante sumatoria simple (sum)', () => {
      const scores = {
        'crit-tech': 8.5,
        'crit-mus': 9.25,
        'crit-coreo': 7.75,
      };
      const result = aggregateJudgeCriteria(scores, sampleCriteria, 'sum');
      // 8.5 + 9.25 + 7.75 = 25.50
      assert.equal(result, 25.5);
    });

    it('agrega criterios mediante media aritmética simple (arithmetic_mean)', () => {
      const scores = {
        'crit-tech': 8.0,
        'crit-mus': 9.0,
        'crit-coreo': 7.0,
      };
      const result = aggregateJudgeCriteria(scores, sampleCriteria, 'arithmetic_mean');
      // (8 + 9 + 7) / 3 = 8.00
      assert.equal(result, 8.0);
    });

    it('agrega criterios mediante media ponderada (weighted_average)', () => {
      const scores = {
        'crit-tech': 8.0,   // peso 1 -> 8.0
        'crit-mus': 9.0,    // peso 2 -> 18.0
        'crit-coreo': 7.0,  // peso 1 -> 7.0
      };
      // (8 + 18 + 7) / (1 + 2 + 1) = 33 / 4 = 8.25
      const result = aggregateJudgeCriteria(scores, sampleCriteria, 'weighted_average');
      assert.equal(result, 8.25);
    });

    it('rechaza si falta calificar un criterio obligatorio de la ronda', () => {
      const incompleteScores = {
        'crit-tech': 8.0,
        'crit-mus': 9.0,
        // Falta crit-coreo
      };
      assert.throws(
        () => aggregateJudgeCriteria(incompleteScores, sampleCriteria, 'sum'),
        (err: any) => err instanceof CalculationError && /Falta la calificación para el criterio requerido/.test(err.message)
      );
    });

    it('rechaza calificaciones fuera del rango de escala permitido', () => {
      const outOfBoundsLow = {
        'crit-tech': 4.9, // Menor a scaleMin (5.0)
        'crit-mus': 8.0,
        'crit-coreo': 7.0,
      };
      assert.throws(
        () => aggregateJudgeCriteria(outOfBoundsLow, sampleCriteria, 'sum'),
        (err: any) => err instanceof CalculationError && /fuera del rango permitido/.test(err.message)
      );

      const outOfBoundsHigh = {
        'crit-tech': 8.0,
        'crit-mus': 10.25, // Mayor a scaleMax (10.0)
        'crit-coreo': 7.0,
      };
      assert.throws(
        () => aggregateJudgeCriteria(outOfBoundsHigh, sampleCriteria, 'sum'),
        (err: any) => err instanceof CalculationError && /fuera del rango permitido/.test(err.message)
      );
    });

    it('rechaza rúbricas sin criterios o con pesos negativos', () => {
      assert.throws(() => aggregateJudgeCriteria({}, [], 'sum'), ConfigurationError);

      const invalidWeightCriteria: RubricCriterion[] = [
        { ...sampleCriteria[0], weight: -1.0 },
      ];
      const scores = { 'crit-tech': 8.0 };
      assert.throws(
        () => aggregateJudgeCriteria(scores, invalidWeightCriteria, 'weighted_average'),
        ConfigurationError
      );
    });
  });

  // ==========================================================================
  // 3. Agregación de Notas del Panel de Jueces
  // ==========================================================================
  describe('aggregateJudgePanelScores', () => {
    it('calcula la media aritmética del panel (arithmetic_mean)', () => {
      const scores = [8.5, 9.0, 7.5, 8.0];
      // Sum = 33.0 / 4 = 8.25
      assert.equal(aggregateJudgePanelScores(scores, 'arithmetic_mean'), 8.25);
    });

    it('calcula la sumatoria total de puntos del panel (total_sum)', () => {
      const scores = [8.5, 9.0, 7.5];
      assert.equal(aggregateJudgePanelScores(scores, 'total_sum'), 25.0);
    });

    it('calcula descarte olímpico descartando una nota máxima y una mínima (trimmed_olympic_mean)', () => {
      // 5 jueces: [7.0, 8.5, 9.0, 9.5, 10.0]
      // Descarta 7.0 (mínimo) y 10.0 (máximo) -> restan [8.5, 9.0, 9.5] -> promedio = 9.00
      const scores = [10.0, 7.0, 9.0, 8.5, 9.5];
      assert.equal(aggregateJudgePanelScores(scores, 'trimmed_olympic_mean'), 9.0);
    });

    it('rechaza descarte olímpico si hay menos de 3 calificaciones', () => {
      assert.throws(
        () => aggregateJudgePanelScores([8.0, 9.0], 'trimmed_olympic_mean'),
        (err: any) => err instanceof CalculationError && /mínimo de 3 calificaciones/.test(err.message)
      );
    });

    it('calcula la mediana del panel con cantidad impar y par de jueces (median)', () => {
      // Impar (3 jueces): [7.5, 8.5, 9.0] -> mediana = 8.5
      assert.equal(aggregateJudgePanelScores([9.0, 7.5, 8.5], 'median'), 8.5);

      // Par (4 jueces): [7.0, 8.0, 9.0, 10.0] -> mediana = (8.0 + 9.0) / 2 = 8.5
      assert.equal(aggregateJudgePanelScores([10.0, 7.0, 9.0, 8.0], 'median'), 8.5);
    });

    it('rechaza listas vacías o valores no finitos', () => {
      assert.throws(() => aggregateJudgePanelScores([], 'arithmetic_mean'), CalculationError);
      assert.throws(() => aggregateJudgePanelScores([8.5, NaN], 'arithmetic_mean'), CalculationError);
    });
  });

  // ==========================================================================
  // 4. Evaluación de Quórum contra el Panel Asignado
  // ==========================================================================
  describe('evaluateRoundQuorum', () => {
    it('evalúa quórum en modo minimum_count considerando solo jueces asignados', () => {
      const panel: RoundJudgePanel = {
        roundId: 'rnd-1',
        assignedJudgeIds: ['juez-1', 'juez-2', 'juez-3', 'juez-4', 'juez-5'],
        quorum: {
          mode: 'minimum_count',
          minJudgeCount: 3,
        },
      };

      // 2 jueces evaluaron -> quórum NO alcanzado
      const res1 = evaluateRoundQuorum(panel, ['juez-1', 'juez-2']);
      assert.equal(res1.quorumReached, false);
      assert.equal(res1.evaluatedAssignedJudgeCount, 2);
      assert.equal(res1.coveragePercentage, 40.0);

      // 3 jueces evaluaron -> quórum alcanzado
      const res2 = evaluateRoundQuorum(panel, ['juez-1', 'juez-2', 'juez-3']);
      assert.equal(res2.quorumReached, true);
      assert.equal(res2.evaluatedAssignedJudgeCount, 3);
      assert.equal(res2.coveragePercentage, 60.0);
    });

    it('ignora jurados no asignados para el cómputo del quórum', () => {
      const panel: RoundJudgePanel = {
        roundId: 'rnd-1',
        assignedJudgeIds: ['juez-1', 'juez-2', 'juez-3'],
        quorum: {
          mode: 'minimum_count',
          minJudgeCount: 2,
        },
      };

      // 1 asignado ('juez-1') y 2 no asignados ('juez-ext-1', 'juez-ext-2')
      const res = evaluateRoundQuorum(panel, ['juez-1', 'juez-ext-1', 'juez-ext-2']);
      assert.equal(res.quorumReached, false);
      assert.equal(res.evaluatedAssignedJudgeCount, 1);
      assert.deepEqual(res.unassignedEvaluators, ['juez-ext-1', 'juez-ext-2']);
    });

    it('evalúa quórum en modo percentage', () => {
      const panel: RoundJudgePanel = {
        roundId: 'rnd-2',
        assignedJudgeIds: ['j1', 'j2', 'j3', 'j4', 'j5'],
        quorum: {
          mode: 'percentage',
          minPanelPercentage: 80.0, // Requiere al menos el 80% (4 de 5)
        },
      };

      // 3 evaluaron (60%) -> false
      assert.equal(evaluateRoundQuorum(panel, ['j1', 'j2', 'j3']).quorumReached, false);

      // 4 evaluaron (80%) -> true
      assert.equal(evaluateRoundQuorum(panel, ['j1', 'j2', 'j3', 'j4']).quorumReached, true);
    });

    it('compara la proporción real sin redondear para evitar falsos positivos por redondeo del porcentaje visual', () => {
      // 3 jueces asignados, quórum exige 66.67%
      const panel: RoundJudgePanel = {
        roundId: 'rnd-real-ratio',
        assignedJudgeIds: ['j1', 'j2', 'j3'],
        quorum: {
          mode: 'percentage',
          minPanelPercentage: 66.67,
        },
      };

      // 2 jueces evaluaron: 2/3 = 0.666666...
      // El porcentaje mostrado redondeado a 2 decimales es 66.67%,
      // pero la proporción real (0.666666...) es menor a 0.6667 (66.67%).
      const res = evaluateRoundQuorum(panel, ['j1', 'j2']);
      assert.equal(res.coveragePercentage, 66.67);
      assert.equal(res.quorumReached, false); // Quórum no alcanzado en la proporción real

      // Si el requerimiento es 66.66%, 2/3 (0.666666...) >= 0.6666 -> true
      const panelSlightlyLower: RoundJudgePanel = {
        ...panel,
        quorum: { mode: 'percentage', minPanelPercentage: 66.66 },
      };
      const resPass = evaluateRoundQuorum(panelSlightlyLower, ['j1', 'j2']);
      assert.equal(resPass.quorumReached, true);
    });

    it('evalúa quórum en modo both_required exigiendo cantidad mínima Y porcentaje', () => {
      const panel: RoundJudgePanel = {
        roundId: 'rnd-3',
        assignedJudgeIds: ['j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7', 'j8', 'j9', 'j10'],
        quorum: {
          mode: 'both_required',
          minJudgeCount: 5,        // Requiere al menos 5 jueces
          minPanelPercentage: 70.0, // Y al menos 70% (7 jueces)
        },
      };

      // 5 jueces: cumple minJudgeCount (5 >= 5) pero no porcentaje (50% < 70%) -> false
      const res1 = evaluateRoundQuorum(panel, ['j1', 'j2', 'j3', 'j4', 'j5']);
      assert.equal(res1.quorumReached, false);

      // 7 jueces: cumple ambos (7 >= 5 y 70% >= 70%) -> true
      const res2 = evaluateRoundQuorum(panel, ['j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7']);
      assert.equal(res2.quorumReached, true);
    });

    it('rechaza configuraciones incompatibles de quórum', () => {
      const incompatiblePanel: RoundJudgePanel = {
        roundId: 'rnd-err',
        assignedJudgeIds: ['j1', 'j2'],
        quorum: {
          mode: 'minimum_count',
          minJudgeCount: 5, // Exige 5 cuando solo hay 2 asignados
        },
      };
      assert.throws(
        () => evaluateRoundQuorum(incompatiblePanel, ['j1', 'j2']),
        (err: any) => err instanceof ConfigurationError && /supera los jueces asignados/.test(err.message)
      );
    });
  });

  // ==========================================================================
  // 5. Detección de Empates (Podio y Medallas Adicionales en Ronda Final)
  // ==========================================================================
  describe('detectTies', () => {
    it('detecta empate en el 1.º puesto del podio (ronda final) y genera aviso de debate sin decidir ganador', () => {
      const participants = [
        { participantId: 'pareja-a', finalScore: 9.75 },
        { participantId: 'pareja-b', finalScore: 9.75 },
        { participantId: 'pareja-c', finalScore: 9.10 },
        { participantId: 'pareja-d', finalScore: 8.50 },
      ];

      const result = detectTies(participants, { roundType: 'final' });

      assert.equal(result.hasTies, true);
      assert.equal(result.hasDebateTies, true);
      assert.equal(result.podiumLimit, 3);
      assert.equal(result.additionalMedalists, 0);
      assert.equal(result.lastAwardedRank, 3);
      assert.equal(result.isFinalRound, true);
      assert.equal(result.ties.length, 1);

      const tie = result.ties[0];
      assert.equal(tie.tiedScore, 9.75);
      assert.deepEqual(tie.participantIds, ['pareja-a', 'pareja-b']);
      assert.deepEqual(tie.ranks, [1, 2]);
      assert.equal(tie.isPodiumTie, true);
      assert.equal(tie.isAdditionalMedalistTie, false);
      assert.equal(tie.isLastMedalBoundaryTie, false);
      assert.equal(tie.requiresDebateNotification, true);
      assert.equal(tie.scope, 'podium');

      // REGLA INVIOLABLE: Ningún participante es declarado ganador automáticamente.
      // Ambos conservan idéntico rango y bandera isTied.
      const rankedA = result.rankedParticipants.find((p) => p.participantId === 'pareja-a');
      const rankedB = result.rankedParticipants.find((p) => p.participantId === 'pareja-b');
      assert.equal(rankedA?.rank, 1);
      assert.equal(rankedB?.rank, 1);
      assert.equal(rankedA?.isTied, true);
      assert.equal(rankedB?.isTied, true);
    });

    it('detecta empate entre medallistas adicionales configurados (puestos 4 a lastAwardedRank)', () => {
      // 2 medallistas adicionales -> puestos premiados del 1 al 5
      const participants = [
        { participantId: 'p-1', finalScore: 9.80 }, // 1.º (podio)
        { participantId: 'p-2', finalScore: 9.50 }, // 2.º (podio)
        { participantId: 'p-3', finalScore: 9.20 }, // 3.º (podio)
        { participantId: 'p-4', finalScore: 8.90 }, // 4.º (medallista adicional empatado)
        { participantId: 'p-5', finalScore: 8.90 }, // 5.º (medallista adicional empatado)
        { participantId: 'p-6', finalScore: 8.10 }, // 6.º (fuera de premiación)
      ];

      const result = detectTies(participants, { roundType: 'final', additionalMedalists: 2 });
      assert.equal(result.hasDebateTies, true);
      assert.equal(result.lastAwardedRank, 5);
      assert.equal(result.ties.length, 1);

      const tie = result.ties[0];
      assert.equal(tie.tiedScore, 8.90);
      assert.deepEqual(tie.participantIds, ['p-4', 'p-5']);
      assert.deepEqual(tie.ranks, [4, 5]);
      assert.equal(tie.isPodiumTie, false);
      assert.equal(tie.isAdditionalMedalistTie, true);
      assert.equal(tie.isLastMedalBoundaryTie, false);
      assert.equal(tie.requiresDebateNotification, true);
      assert.equal(tie.scope, 'additional_medalists');
    });

    it('detecta empate que cruza la frontera del podio (entre 3.° y 4.° puesto sin adicionales)', () => {
      // additionalMedalists = 0 -> frontera en puesto 3
      const participants = [
        { participantId: 'd-1', finalScore: 9.50 },
        { participantId: 'd-2', finalScore: 9.20 },
        { participantId: 'd-3', finalScore: 8.80 },
        { participantId: 'd-4', finalScore: 8.80 }, // Cruza la frontera de la última medalla (3 y 4)
        { participantId: 'd-5', finalScore: 7.50 },
      ];

      const result = detectTies(participants, { roundType: 'final', additionalMedalists: 0 });
      assert.equal(result.hasDebateTies, true);

      const tie = result.ties[0];
      assert.equal(tie.tiedScore, 8.80);
      assert.deepEqual(tie.participantIds, ['d-3', 'd-4']);
      assert.deepEqual(tie.ranks, [3, 4]);
      assert.equal(tie.isPodiumTie, true);
      assert.equal(tie.isLastMedalBoundaryTie, true);
      assert.equal(tie.requiresDebateNotification, true);
      assert.equal(tie.scope, 'last_medal_boundary');
    });

    it('detecta empate que cruza la frontera de la última medalla con medallistas adicionales', () => {
      // 2 medallistas adicionales -> última medalla en puesto 5.
      // Empate en puestos 5 y 6 cruza la frontera (uno entra a medalla y otro queda fuera).
      const participants = [
        { participantId: 'p-1', finalScore: 9.80 },
        { participantId: 'p-2', finalScore: 9.50 },
        { participantId: 'p-3', finalScore: 9.20 },
        { participantId: 'p-4', finalScore: 9.00 },
        { participantId: 'p-5', finalScore: 8.50 },
        { participantId: 'p-6', finalScore: 8.50 }, // Empatado con p-5 en frontera [5, 6]
        { participantId: 'p-7', finalScore: 7.00 },
      ];

      const result = detectTies(participants, { roundType: 'final', additionalMedalists: 2 });
      assert.equal(result.hasDebateTies, true);

      const tie = result.ties[0];
      assert.deepEqual(tie.ranks, [5, 6]);
      assert.equal(tie.isPodiumTie, false);
      assert.equal(tie.isAdditionalMedalistTie, true);
      assert.equal(tie.isLastMedalBoundaryTie, true);
      assert.equal(tie.requiresDebateNotification, true);
      assert.equal(tie.scope, 'last_medal_boundary');
    });

    it('identifica empate completamente posterior al límite premiado como outside_awarded sin aviso de debate', () => {
      // Con 0 adicionales, la última medalla es el puesto 3.
      // Empate en puestos 4 y 5 queda completamente fuera de medallas.
      const participants = [
        { participantId: 'p-1', finalScore: 9.50 },
        { participantId: 'p-2', finalScore: 9.00 },
        { participantId: 'p-3', finalScore: 8.50 },
        { participantId: 'p-4', finalScore: 7.00 },
        { participantId: 'p-5', finalScore: 7.00 }, // Empate en puestos 4 y 5
      ];

      const result = detectTies(participants, { roundType: 'final', additionalMedalists: 0 });
      assert.equal(result.hasTies, true);
      assert.equal(result.hasDebateTies, false); // NO genera aviso de debate
      assert.equal(result.ties.length, 1);

      const tie = result.ties[0];
      assert.equal(tie.scope, 'outside_awarded');
      assert.equal(tie.isPodiumTie, false);
      assert.equal(tie.isAdditionalMedalistTie, false);
      assert.equal(tie.isLastMedalBoundaryTie, false);
      assert.equal(tie.requiresDebateNotification, false);
    });

    it('en rondas no finales no genera avisos de debate aunque el empate ocurra en los primeros puestos', () => {
      const participants = [
        { participantId: 'p-1', finalScore: 9.50 },
        { participantId: 'p-2', finalScore: 9.50 },
        { participantId: 'p-3', finalScore: 9.00 },
      ];

      // En ronda preliminar
      const resPrelim = detectTies(participants, { roundType: 'preliminary' });
      assert.equal(resPrelim.hasTies, true);
      assert.equal(resPrelim.hasDebateTies, false);
      assert.equal(resPrelim.isFinalRound, false);
      assert.equal(resPrelim.ties[0].scope, 'non_final_round');
      assert.equal(resPrelim.ties[0].requiresDebateNotification, false);

      // En semifinal
      const resSemi = detectTies(participants, { roundType: 'semifinal' });
      assert.equal(resSemi.hasDebateTies, false);
      assert.equal(resSemi.ties[0].scope, 'non_final_round');
      assert.equal(resSemi.ties[0].requiresDebateNotification, false);
    });

    it('regresión: detectTies sin tipo de ronda no asume ronda final y NO genera avisos de debate', () => {
      const participants = [
        { participantId: 'p-1', finalScore: 9.75 },
        { participantId: 'p-2', finalScore: 9.75 }, // Empate en notas de 1.º lugar
        { participantId: 'p-3', finalScore: 9.10 },
      ];

      // Llamada sin opciones (options omitido por completo)
      const resWithoutOptions = detectTies(participants);
      assert.equal(resWithoutOptions.hasTies, true);
      assert.equal(resWithoutOptions.isFinalRound, false);
      assert.equal(resWithoutOptions.hasDebateTies, false);
      assert.equal(resWithoutOptions.ties[0].requiresDebateNotification, false);
      assert.equal(resWithoutOptions.ties[0].scope, 'non_final_round');

      // Llamada con options vacío o sin roundType
      const resEmptyOptions = detectTies(participants, { additionalMedalists: 2 });
      assert.equal(resEmptyOptions.isFinalRound, false);
      assert.equal(resEmptyOptions.hasDebateTies, false);
      assert.equal(resEmptyOptions.ties[0].requiresDebateNotification, false);
      assert.equal(resEmptyOptions.ties[0].scope, 'non_final_round');

      // Comprobar invariancia: ningún participante fue elegido ganador automáticamente
      const ranked1 = resWithoutOptions.rankedParticipants.find((p) => p.participantId === 'p-1');
      const ranked2 = resWithoutOptions.rankedParticipants.find((p) => p.participantId === 'p-2');
      assert.equal(ranked1?.rank, 1);
      assert.equal(ranked2?.rank, 1);
      assert.equal(ranked1?.isTied, true);
      assert.equal(ranked2?.isTied, true);
    });

    it('rechaza valores inválidos para additionalMedalists (más de 10, negativos o no enteros)', () => {
      const participants = [{ participantId: 'p-1', finalScore: 9.0 }];

      assert.throws(
        () => detectTies(participants, { additionalMedalists: 11 }),
        (err: any) => err instanceof ConfigurationError && /entre 0 y 10/.test(err.message)
      );

      assert.throws(
        () => detectTies(participants, { additionalMedalists: -1 }),
        (err: any) => err instanceof ConfigurationError && /entre 0 y 10/.test(err.message)
      );

      assert.throws(
        () => detectTies(participants, { additionalMedalists: 3.5 }),
        (err: any) => err instanceof ConfigurationError && /entre 0 y 10/.test(err.message)
      );
    });

    it('rechaza precisión decimal mayor a 2 o no entera', () => {
      const participants = [{ participantId: 'p-1', finalScore: 9.0 }];
      assert.throws(
        () => detectTies(participants, { decimals: 3 }),
        (err: any) => err instanceof ConfigurationError && /entre 0 y 2/.test(err.message)
      );
    });

    it('maneja listas vacías y participantes con notas no finitas', () => {
      const emptyResult = detectTies([]);
      assert.equal(emptyResult.hasTies, false);
      assert.equal(emptyResult.hasDebateTies, false);
      assert.equal(emptyResult.podiumLimit, 3);
      assert.equal(emptyResult.ties.length, 0);

      assert.throws(
        () => detectTies([{ participantId: 'p-1', finalScore: NaN }]),
        CalculationError
      );

      assert.throws(
        () => detectTies([{ participantId: '', finalScore: 8.0 }]),
        CalculationError
      );
    });
  });
});
