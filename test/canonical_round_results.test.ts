import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import { roundToPrecision } from '../src/utils/scoringCalculations.ts';
import { getExportPositionLabel, formatExportScore } from '../src/utils/exportFormatter.ts';
import type {
  Category,
  Modality,
  Dancer,
  ScoreSubmission,
  CompetitionSettings,
  TieResolutionRecord,
} from '../src/types/scoring.ts';

function makeScore(
  overrides: Partial<ScoreSubmission> & {
    dancerId: string;
    judgeId: string;
    totalCriteria: number;
    penalty: number;
    finalScore: number;
  }
): ScoreSubmission {
  return {
    id: overrides.id || `sc-${overrides.dancerId}-${overrides.judgeId}`,
    judgeName: overrides.judgeName || `Juez ${overrides.judgeId}`,
    criteriaScores: overrides.criteriaScores || { 'crit-1': overrides.totalCriteria },
    confirmed: true,
    timestamp: overrides.timestamp || '2026-10-19T10:00:00Z',
    ...overrides,
  };
}

test('FOUNDATION-001: Motor Canónico de Resultados de Ronda (Canonical Round Results)', async (t) => {
  const baseCategory: Category = {
    id: 'cat-salsa-elite',
    name: 'Salsa Élite Profesional',
    order: 1,
    modalities: [],
  };

  const baseModality: Modality = {
    id: 'mod-solista-fem',
    categoryId: 'cat-salsa-elite',
    name: 'Solista Femenino',
    order: 1,
    roundType: 'final',
    additionalMedalists: 1, // Podio (3) + 1 medallista adicional = 4 premiados
    assignedJudgeIds: ['judge-1', 'judge-2', 'judge-3'],
  };

  const competition: CompetitionSettings = {
    id: 'comp-mundial-2026',
    name: 'Mundial de Salsa 2026',
    minScore: 5.0,
    maxScore: 10.0,
    maxPenalty: 3.0,
  };

  await t.test('1. Calificación estándar con panel de 3 jueces asignados', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-1', name: 'Laura Solista', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '101' },
      { id: 'dancer-2', name: 'Sofía Solista', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '102' },
    ];

    const scores: ScoreSubmission[] = [
      // Laura: 8.67, 8.33 (con 0.5 penalización), 9.00 -> total criteria = 26.00, penalties = 0.50, net = 25.50 / 3 = 8.50
      makeScore({ id: 'sc-1', dancerId: 'dancer-1', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 8.67, penalty: 0, finalScore: 8.67, timestamp: '2026-10-19T10:00:00Z' }),
      makeScore({ id: 'sc-2', dancerId: 'dancer-1', judgeId: 'judge-2', judgeName: 'Juez 2', totalCriteria: 8.33, penalty: 0.5, penaltyReason: 'Salida de pista', finalScore: 7.83, timestamp: '2026-10-19T10:01:00Z' }),
      makeScore({ id: 'sc-3', dancerId: 'dancer-1', judgeId: 'judge-3', judgeName: 'Juez 3', totalCriteria: 9.00, penalty: 0, finalScore: 9.00, timestamp: '2026-10-19T10:02:00Z' }),

      // Sofía: 9.50, 9.50, 9.50 -> net = 9.50
      makeScore({ id: 'sc-4', dancerId: 'dancer-2', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 9.50, penalty: 0, finalScore: 9.50, timestamp: '2026-10-19T10:05:00Z' }),
      makeScore({ id: 'sc-5', dancerId: 'dancer-2', judgeId: 'judge-2', judgeName: 'Juez 2', totalCriteria: 9.50, penalty: 0, finalScore: 9.50, timestamp: '2026-10-19T10:06:00Z' }),
      makeScore({ id: 'sc-6', dancerId: 'dancer-2', judgeId: 'judge-3', judgeName: 'Juez 3', totalCriteria: 9.50, penalty: 0, finalScore: 9.50, timestamp: '2026-10-19T10:07:00Z' }),
    ];

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: baseModality,
      dancers,
      scores,
      competition,
    });

    assert.equal(summary.hasAssignedPanel, true);
    assert.equal(summary.rankedResults.length, 2);

    // 1st place: Sofía (9.50)
    const first = summary.rankedResults[0];
    assert.equal(first.dancer.id, 'dancer-2');
    assert.equal(first.finalNetScore, 9.50);
    assert.equal(first.rank, 1);
    assert.equal(first.isPodium, true);
    assert.equal(first.isTied, false);

    // 2nd place: Laura (8.50)
    const second = summary.rankedResults[1];
    assert.equal(second.dancer.id, 'dancer-1');
    assert.equal(second.finalNetScore, 8.50);
    assert.equal(second.rank, 2);
    assert.equal(second.isPodium, true);
    assert.equal(second.isTied, false);
  });

  await t.test('2. Filtro estricto de jueces asignados (ignora calificaciones de jueces fuera del panel)', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-1', name: 'Laura Solista', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '101' },
    ];

    const scores: ScoreSubmission[] = [
      makeScore({ id: 'sc-1', dancerId: 'dancer-1', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 9.00, penalty: 0, finalScore: 9.00, timestamp: '2026-10-19T10:00:00Z' }),
      // Juez 99 NO pertenece a assignedJudgeIds: ['judge-1', 'judge-2', 'judge-3']
      makeScore({ id: 'sc-fake', dancerId: 'dancer-1', judgeId: 'judge-99', judgeName: 'Juez Ilegal', totalCriteria: 5.00, penalty: 0, finalScore: 5.00, timestamp: '2026-10-19T10:01:00Z' }),
    ];

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: baseModality,
      dancers,
      scores,
      competition,
    });

    assert.equal(summary.rankedResults.length, 1);
    const result = summary.rankedResults[0];
    assert.equal(result.judgeCount, 1, 'Debe haber contado únicamente al juez asignado');
    assert.equal(result.finalNetScore, 9.00, 'La nota no debe ser afectada por el juez no asignado');
  });

  await t.test('3. Modalidad sin panel asignado no inventa calificaciones ni empates', () => {
    const modalityNoPanel: Modality = {
      ...baseModality,
      assignedJudgeIds: [],
    };

    const dancers: Dancer[] = [
      { id: 'dancer-1', name: 'Laura Solista', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '101' },
    ];

    const scores: ScoreSubmission[] = [
      makeScore({ id: 'sc-1', dancerId: 'dancer-1', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 9.00, penalty: 0, finalScore: 9.00, timestamp: '2026-10-19T10:00:00Z' }),
    ];

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: modalityNoPanel,
      dancers,
      scores,
      competition,
    });

    assert.equal(summary.hasAssignedPanel, false);
    assert.equal(summary.rankedResults[0].judgeCount, 0);
    assert.equal(summary.rankedResults[0].finalNetScore, 0);
    assert.equal(summary.tieDetectionResult.hasTies, false);
    assert.equal(summary.tieDetectionResult.hasDebateTies, false);
  });

  await t.test('4. Ausencia oficial confirmada coloca al participante al fondo con nota 0.00 y no empata', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-1', name: 'Laura Solista', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '101' },
      {
        id: 'dancer-absent',
        name: 'Carlos Ausente',
        categoryId: 'cat-salsa-elite',
        modalityId: 'mod-solista-fem',
        bibNumber: '102',
        officialAbsence: {
          confirmed: true,
          confirmedByUserId: 'admin-1',
          confirmedByUserName: 'Admin',
          confirmedAt: '2026-10-19T09:00:00Z',
          reason: 'Lesión en calentamiento',
        },
      },
    ];

    const scores: ScoreSubmission[] = [
      makeScore({ id: 'sc-1', dancerId: 'dancer-1', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 8.00, penalty: 0, finalScore: 8.00, timestamp: '2026-10-19T10:00:00Z' }),
    ];

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: baseModality,
      dancers,
      scores,
      competition,
    });

    assert.equal(summary.absentCount, 1);
    const absentResult = summary.rankedResults.find((r) => r.dancer.id === 'dancer-absent');
    assert.ok(absentResult);
    assert.equal(absentResult.finalNetScore, 0);
    assert.equal(absentResult.rank, 0);
    assert.equal(absentResult.didNotShow, true);
    assert.equal(absentResult.isPodium, false);
    assert.equal(absentResult.isTied, false);
  });

  await t.test('5. Detección de empates, ranking estándar (1224) y alerta de debate en ronda final', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-1', name: 'Laura', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '101' },
      { id: 'dancer-2', name: 'Sofía', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '102' },
      { id: 'dancer-3', name: 'Elena', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '103' },
    ];

    // Laura y Sofía empatadas con 9.50 para el 1er lugar
    const scores: ScoreSubmission[] = [
      makeScore({ id: 'sc-1', dancerId: 'dancer-1', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 9.50, penalty: 0, finalScore: 9.50, timestamp: '2026-10-19T10:00:00Z' }),
      makeScore({ id: 'sc-2', dancerId: 'dancer-2', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 9.50, penalty: 0, finalScore: 9.50, timestamp: '2026-10-19T10:01:00Z' }),
      makeScore({ id: 'sc-3', dancerId: 'dancer-3', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 8.80, penalty: 0, finalScore: 8.80, timestamp: '2026-10-19T10:02:00Z' }),
    ];

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: baseModality,
      dancers,
      scores,
      competition,
    });

    assert.equal(summary.tieDetectionResult.hasTies, true);
    assert.equal(summary.tieDetectionResult.hasDebateTies, true);

    const r1 = summary.rankedResults.find((r) => r.dancer.id === 'dancer-1');
    const r2 = summary.rankedResults.find((r) => r.dancer.id === 'dancer-2');
    const r3 = summary.rankedResults.find((r) => r.dancer.id === 'dancer-3');

    assert.equal(r1?.rank, 1);
    assert.equal(r1?.isTied, true);
    assert.equal(r2?.rank, 1);
    assert.equal(r2?.isTied, true);

    // Sistema estándar de desempate (1224 ranking): el siguiente clasificado recibe puesto 3, NO puesto 2
    assert.equal(r3?.rank, 3);
    assert.equal(r3?.isTied, false);
  });

  await t.test('6. Escala configurable de 100 puntos sin normalización implícita /10', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-1', name: 'Laura', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '101' },
    ];

    // REG-01: antes el motor dividía entre 10 cualquier nota > 10, de modo que una
    // competencia de 100 puntos se publicaba como si fuera de 10 (85 → 8.50).
    const competition100: CompetitionSettings = {
      ...competition,
      minScore: 0,
      maxScore: 100,
    };

    const scores: ScoreSubmission[] = [
      makeScore({ id: 'sc-1', dancerId: 'dancer-1', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 85.0, penalty: 0, finalScore: 85.0, timestamp: '2026-10-19T10:00:00Z' }),
    ];

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: baseModality,
      dancers,
      scores,
      competition: competition100,
    });

    const res = summary.rankedResults[0];
    assert.equal(res.judgeScores[0].criteriaTotal, 85.0, 'El desglose del juez conserva la escala configurada');
    assert.equal(res.totalAccumulated, 85.0, 'El acumulado conserva la escala configurada');
    assert.equal(res.finalNetScore, 85.0, 'La nota neta debe ser 85.00 en una escala de 100');
  });

  await t.test('7. Aplicación de resolución humana de empates (TieResolutionRecord)', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-1', name: 'Laura', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '101' },
      { id: 'dancer-2', name: 'Sofía', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '102' },
    ];

    const scores: ScoreSubmission[] = [
      makeScore({ id: 'sc-1', dancerId: 'dancer-1', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 9.50, penalty: 0, finalScore: 9.50, timestamp: '2026-10-19T10:00:00Z' }),
      makeScore({ id: 'sc-2', dancerId: 'dancer-2', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 9.50, penalty: 0, finalScore: 9.50, timestamp: '2026-10-19T10:01:00Z' }),
    ];

    const tieResolution: TieResolutionRecord = {
      method: 'jury_deliberation',
      participatingJudgeIds: ['judge-1', 'judge-2', 'judge-3'],
      resolvedRanking: [
        { participantId: 'dancer-2', assignedRank: 1 },
        { participantId: 'dancer-1', assignedRank: 2 },
      ],
      justificationNotes: 'Mayor dificultad técnica y sincronización en la ronda final.',
      resolvedAt: '2026-10-19T10:30:00Z',
      recordedByUserId: 'judge-1',
    };

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: baseModality,
      dancers,
      scores,
      competition,
      tieResolution,
      options: { applyTieResolution: true },
    });

    assert.equal(summary.tieResolutionApplied, true);
    // Index 0 DEBE ser dancer-2 (resolución oficial le otorgó 1er lugar)
    assert.equal(summary.rankedResults[0].dancer.id, 'dancer-2');
    assert.equal(summary.rankedResults[0].rank, 1);
    assert.equal(summary.rankedResults[0].isTied, false, 'Tras la resolución oficial, no debe continuar marcado como empatado');

    // Index 1 DEBE ser dancer-1 (resolución oficial le otorgó 2do lugar)
    assert.equal(summary.rankedResults[1].dancer.id, 'dancer-1');
    assert.equal(summary.rankedResults[1].rank, 2);
    assert.equal(summary.rankedResults[1].isTied, false);
  });

  await t.test('8. Participantes pendientes de calificar tienen rank: 0 y no empatan artificialmente en 0.00', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-1', name: 'Laura', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '101' },
      { id: 'dancer-unscored-1', name: 'Beatriz', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '102' },
      { id: 'dancer-unscored-2', name: 'Camila', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem', bibNumber: '103' },
    ];

    // Solo Laura tiene calificaciones
    const scores: ScoreSubmission[] = [
      makeScore({ id: 'sc-1', dancerId: 'dancer-1', judgeId: 'judge-1', judgeName: 'Juez 1', totalCriteria: 9.00, penalty: 0, finalScore: 9.00, timestamp: '2026-10-19T10:00:00Z' }),
    ];

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: baseModality,
      dancers,
      scores,
      competition,
    });

    assert.equal(summary.unscoredCount, 2);
    assert.equal(summary.tieDetectionResult.hasTies, false, 'No debe generar alertas de empate ficticias entre participantes sin notas');

    const u1 = summary.rankedResults.find((r) => r.dancer.id === 'dancer-unscored-1');
    const u2 = summary.rankedResults.find((r) => r.dancer.id === 'dancer-unscored-2');

    assert.equal(u1?.rank, 0);
    assert.equal(u1?.isTied, false);
    assert.equal(u2?.rank, 0);
    assert.equal(u2?.isTied, false);
  });

  await t.test('9. FIX-1 & FIX-2: Tres participantes sin calificar quedan en rank 0; participante didNotShow queda en rank 0 al fondo sin podio ni medalla', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-active', name: 'Laura Activa', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem' },
      { id: 'dancer-unscored-1', name: 'Unscored 1', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem' },
      { id: 'dancer-unscored-2', name: 'Unscored 2', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem' },
      { id: 'dancer-unscored-3', name: 'Unscored 3', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem' },
      { id: 'dancer-noshow', name: 'No Show Person', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem' },
    ];

    const scores: ScoreSubmission[] = [
      makeScore({ id: 'sc-1', dancerId: 'dancer-active', judgeId: 'judge-1', totalCriteria: 8.50, penalty: 0, finalScore: 8.50 }),
      // Evaluación individual de inasistencia (didNotShow) emitida por juez
      makeScore({ id: 'sc-ns', dancerId: 'dancer-noshow', judgeId: 'judge-1', totalCriteria: 0, penalty: 0, finalScore: 0, didNotShow: true }),
    ];

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: baseModality,
      dancers,
      scores,
      competition,
    });

    assert.equal(summary.unscoredCount, 3, 'Debe haber 3 participantes sin calificar');
    assert.equal(summary.absentCount, 1, 'Debe haber 1 participante con didNotShow');

    // Participante activo: rank 1, podio
    const active = summary.rankedResults.find((r) => r.dancer.id === 'dancer-active')!;
    assert.equal(active.rank, 1);
    assert.equal(active.isPodium, true);

    // Los 3 participantes sin calificar: rank 0, sin podio, sin medalla
    const unscored = summary.rankedResults.filter((r) => r.judgeCount === 0 && !r.didNotShow);
    assert.equal(unscored.length, 3);
    for (const u of unscored) {
      assert.equal(u.rank, 0);
      assert.equal(u.isPodium, false);
      assert.equal(u.isRecognition, false);
    }

    // Participante didNotShow: rank 0, sin podio, al fondo de la lista
    const noshow = summary.rankedResults.find((r) => r.dancer.id === 'dancer-noshow')!;
    assert.equal(noshow.rank, 0);
    assert.equal(noshow.isPodium, false);
    assert.equal(noshow.isRecognition, false);
    assert.equal(noshow.didNotShow, true);

    // El último elemento de rankedResults debe ser el participante no presentado
    const lastResult = summary.rankedResults[summary.rankedResults.length - 1];
    assert.equal(lastResult.dancer.id, 'dancer-noshow');
  });

  await t.test('10. FIX-4: Consistencia de redondeo half-up con IEEE-754 y caso (8.25 + 8.26) / 2 = 8.26', () => {
    // Verificación directa de la función unificada roundToPrecision
    assert.equal(roundToPrecision((8.25 + 8.26) / 2, 2), 8.26, '(8.25 + 8.26) / 2 debe redondear a 8.26 (half-up)');
    assert.equal(roundToPrecision(8.255, 2), 8.26, '8.255 exacto redondea a 8.26');
    assert.equal(roundToPrecision(7.335, 2), 7.34, '7.335 redondea a 7.34');
    assert.equal(roundToPrecision(8.005, 2), 8.01, '8.005 redondea a 8.01');
    assert.equal(roundToPrecision(8.254, 2), 8.25, '8.254 redondea hacia abajo a 8.25');

    // Verificación en el motor calculateRoundResults
    const modalityTwoJudges: Modality = {
      ...baseModality,
      assignedJudgeIds: ['judge-1', 'judge-2'],
    };

    const dancers: Dancer[] = [
      { id: 'dancer-border', name: 'Borde Decimal', categoryId: 'cat-salsa-elite', modalityId: 'mod-solista-fem' },
    ];

    const scores: ScoreSubmission[] = [
      makeScore({ id: 'sc-1', dancerId: 'dancer-border', judgeId: 'judge-1', totalCriteria: 8.25, penalty: 0, finalScore: 8.25 }),
      makeScore({ id: 'sc-2', dancerId: 'dancer-border', judgeId: 'judge-2', totalCriteria: 8.26, penalty: 0, finalScore: 8.26 }),
    ];

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: modalityTwoJudges,
      dancers,
      scores,
      competition,
    });

    const res = summary.rankedResults[0];
    assert.equal(res.finalNetScore, 8.26, 'El motor canónico debe calcular 8.26 de manera unificada');
  });

  await t.test('11. FIX-5: additionalMedalists = 0 y participantes rank 4+: isRecognition === false, no reciben mención', () => {
    const modalityNoExtra: Modality = {
      ...baseModality,
      additionalMedalists: 0, // Solo podio (Top 3), ningún medallista adicional
      assignedJudgeIds: ['judge-1'],
    };

    // Crear 12 participantes con notas escalonadas
    const dancers: Dancer[] = Array.from({ length: 12 }, (_, i) => ({
      id: `dancer-${i + 1}`,
      name: `Participante ${i + 1}`,
      categoryId: 'cat-salsa-elite',
      modalityId: 'mod-solista-fem',
    }));

    const scores: ScoreSubmission[] = dancers.map((d, i) =>
      makeScore({
        id: `sc-${d.id}`,
        dancerId: d.id,
        judgeId: 'judge-1',
        totalCriteria: 10 - i * 0.2, // 10.0, 9.8, 9.6, ..., 7.8
        penalty: 0,
        finalScore: 10 - i * 0.2,
      })
    );

    const summary = calculateRoundResults({
      category: baseCategory,
      modality: modalityNoExtra,
      dancers,
      scores,
      competition,
    });

    assert.equal(summary.podiumLimit, 3);
    assert.equal(summary.additionalMedalists, 0);
    assert.equal(summary.lastAwardedRank, 3);

    // Los primeros 3 tienen podio
    for (let i = 0; i < 3; i++) {
      assert.equal(summary.rankedResults[i].isPodium, true);
      assert.equal(summary.rankedResults[i].isRecognition, false);
    }

    // Los participantes del 4 al 12 NO deben tener reconocimiento cuando additionalMedalists = 0
    for (let i = 3; i < 12; i++) {
      const item = summary.rankedResults[i];
      assert.equal(item.isPodium, false);
      assert.equal(item.isRecognition, false, `El participante #${item.rank} no debe tener isRecognition cuando additionalMedalists = 0`);
      const label = getExportPositionLabel(item);
      assert.equal(label, `Puesto ${item.rank}`, 'El formato de exportación no debe etiquetarlo como Reconocimiento');
    }
  });

  await t.test('12. FIX-1, FIX-2 & FIX-5: Paridad canónica de etiquetas de exportación con getExportPositionLabel', () => {
    // 1. Participante no presentado
    assert.equal(
      getExportPositionLabel({ rank: 0, isPodium: false, isRecognition: false, didNotShow: true, judgeCount: 1 }),
      'Artista o Grupo no se presentó'
    );

    // 2. Participante pendiente / sin calificar
    assert.equal(
      getExportPositionLabel({ rank: 0, isPodium: false, isRecognition: false, didNotShow: false, judgeCount: 0 }),
      'Pendiente / Sin calificar'
    );

    // 3. Podio 1° Lugar Oro
    assert.equal(
      getExportPositionLabel({ rank: 1, isPodium: true, isRecognition: false, isTied: false, didNotShow: false, judgeCount: 3 }),
      '1° Lugar (Oro - Podio)'
    );

    // 4. Podio 2° Lugar Plata con empate
    assert.equal(
      getExportPositionLabel({ rank: 2, isPodium: true, isRecognition: false, isTied: true, didNotShow: false, judgeCount: 3 }),
      '2° Lugar (Empate) (Podio)'
    );

    // 5. Podio 3° Lugar Bronce
    assert.equal(
      getExportPositionLabel({ rank: 3, isPodium: true, isRecognition: false, isTied: false, didNotShow: false, judgeCount: 3 }),
      '3° Lugar (Bronce - Podio)'
    );

    // 6. Reconocimiento de Honor (puesto 4 a lastAwardedRank cuando está activo)
    assert.equal(
      getExportPositionLabel({ rank: 4, isPodium: false, isRecognition: true, isTied: false, didNotShow: false, judgeCount: 3 }),
      '4° Lugar (Reconocimiento de Honor)'
    );

    // 7. Puesto normal (sin podio ni reconocimiento)
    assert.equal(
      getExportPositionLabel({ rank: 11, isPodium: false, isRecognition: false, isTied: false, didNotShow: false, judgeCount: 3 }),
      'Puesto 11'
    );

    // 8. Formato numérico de exportación con consistencia half-up
    assert.equal(formatExportScore((8.25 + 8.26) / 2), '8.26');
    assert.equal(formatExportScore(null), '0.00');
    assert.equal(formatExportScore(undefined), '0.00');
  });
});
