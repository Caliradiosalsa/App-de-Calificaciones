import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import {
  buildCsvContent,
  getExportPositionLabel,
  formatExportScore,
  sanitizeCsvCell,
  sanitizeFilename,
} from '../src/utils/exportFormatter.ts';
import type {
  Category,
  Modality,
  Dancer,
  ScoreSubmission,
  CompetitionSettings,
  TieResolutionRecord,
} from '../src/types/scoring.ts';
import { isBibNumberEnabled } from '../src/types/scoring.ts';

test('FOUNDATION-001: Paridad de Exportación Oficial y Contratos de Resultados Canónicos', async (t) => {
  const competitionSalsa: CompetitionSettings = {
    id: 'comp-salsa-2026',
    name: 'Festival de Salsa',
    minScore: 5.0,
    maxScore: 10.0,
    maxPenalty: 3.0,
    competitionRules: {
      usesBibNumber: false, // MODO SALSA: no bib
    },
  };

  const competitionDanceSport: CompetitionSettings = {
    id: 'comp-dancesport-2026',
    name: 'Campeonato Mundial Baile Deportivo',
    minScore: 5.0,
    maxScore: 10.0,
    maxPenalty: 3.0,
    competitionRules: {
      usesBibNumber: true, // Con Dorsal
    },
  };

  const category: Category = {
    id: 'cat-pro',
    name: 'Profesional',
    order: 1,
    modalities: [],
  };

  const modality: Modality = {
    id: 'mod-solo',
    categoryId: 'cat-pro',
    name: 'Solista',
    order: 1,
    roundType: 'final',
    additionalMedalists: 0,
    assignedJudgeIds: ['judge-1', 'judge-2'],
  };

  await t.test('1. FIX-1 & FIX-3: Exportación oficial refleja resolución humana almacenada (tieResolution)', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-alpha', name: 'Alpha Dancer', categoryId: 'cat-pro', modalityId: 'mod-solo' },
      { id: 'dancer-beta', name: 'Beta Dancer', categoryId: 'cat-pro', modalityId: 'mod-solo' },
    ];

    // Empate matemático exacto
    const scores: ScoreSubmission[] = [
      { id: 'sc-1', dancerId: 'dancer-alpha', judgeId: 'judge-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.0, penalty: 0, finalScore: 9.0, confirmed: true, timestamp: '' },
      { id: 'sc-2', dancerId: 'dancer-beta', judgeId: 'judge-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.0, penalty: 0, finalScore: 9.0, confirmed: true, timestamp: '' },
    ];

    // Resolución humana otorga 1° lugar a Beta y 2° lugar a Alpha
    const tieResolution: TieResolutionRecord = {
      method: 'jury_deliberation',
      participatingJudgeIds: ['judge-1', 'judge-2'],
      resolvedRanking: [
        { participantId: 'dancer-beta', assignedRank: 1 },
        { participantId: 'dancer-alpha', assignedRank: 2 },
      ],
      justificationNotes: 'Mayor limpieza técnica en giros.',
      resolvedAt: '2026-10-19T10:00:00Z',
      recordedByUserId: 'judge-1',
    };

    const summary = calculateRoundResults({
      category,
      modality,
      dancers,
      scores,
      competition: competitionSalsa,
      tieResolution,
      options: { applyTieResolution: true },
    });

    // Validar orden canónico del motor
    assert.equal(summary.rankedResults[0].dancer.id, 'dancer-beta');
    assert.equal(summary.rankedResults[0].rank, 1);
    assert.equal(summary.rankedResults[1].dancer.id, 'dancer-alpha');
    assert.equal(summary.rankedResults[1].rank, 2);

    // Mapear filas de exportación idéntico a SuperAdminPanel
    const rows = summary.rankedResults.map((r) => [
      getExportPositionLabel(r),
      r.dancer.name,
      formatExportScore(r.finalNetScore),
    ]);

    assert.equal(rows[0][0], '1° Lugar (Oro - Podio)');
    assert.equal(rows[0][1], 'Beta Dancer');
    assert.equal(rows[1][0], '2° Lugar (Plata - Podio)');
    assert.equal(rows[1][1], 'Alpha Dancer');
  });

  await t.test('2. FIX-2: Participante didNotShow no recibe podio, medalla ni puesto en exportación', () => {
    const dancers: Dancer[] = [
      { id: 'dancer-ns', name: 'No Show Person', categoryId: 'cat-pro', modalityId: 'mod-solo' },
    ];

    const scores: ScoreSubmission[] = [
      { id: 'sc-ns', dancerId: 'dancer-ns', judgeId: 'judge-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 0, penalty: 0, finalScore: 0, confirmed: true, timestamp: '', didNotShow: true },
    ];

    const summary = calculateRoundResults({
      category,
      modality,
      dancers,
      scores,
      competition: competitionSalsa,
    });

    const result = summary.rankedResults[0];
    const posLabel = getExportPositionLabel(result);

    assert.equal(result.didNotShow, true);
    assert.equal(result.rank, 0);
    assert.equal(result.isPodium, false);
    assert.equal(posLabel, 'Artista o Grupo no se presentó');
    assert.doesNotMatch(posLabel, /1°|2°|3°|Oro|Plata|Bronce|Podio/);
  });

  await t.test('3. FIX-5: Modo salsa sin bib vs Danza deportiva con bib en exportación CSV', () => {
    const hasBibSalsa = isBibNumberEnabled(competitionSalsa, category, modality);
    assert.equal(hasBibSalsa, false, 'Modo Salsa no debe tener dorsales habilitados');

    const hasBibDanceSport = isBibNumberEnabled(competitionDanceSport, category, modality);
    assert.equal(hasBibDanceSport, true, 'Danza deportiva debe tener dorsales habilitados');

    // Construcción de encabezados y filas
    const salsaHeaders = ['Posición', ...(hasBibSalsa ? ['Dorsal'] : []), 'Artista'];
    assert.deepEqual(salsaHeaders, ['Posición', 'Artista'], 'En Modo Salsa la columna Dorsal no existe en exportación');

    const danceSportHeaders = ['Posición', ...(hasBibDanceSport ? ['Dorsal'] : []), 'Artista'];
    assert.deepEqual(danceSportHeaders, ['Posición', 'Dorsal', 'Artista'], 'En Danza deportiva la columna Dorsal sí existe');
  });

  await t.test('4. Seguridad y Sanitización: Inyección de fórmulas CSV (CWE-1236) y nombres de archivo', () => {
    // Caracteres que inician comandos en hojas de cálculo
    assert.equal(sanitizeCsvCell('=SUM(A1:A10)'), "'=SUM(A1:A10)");
    assert.equal(sanitizeCsvCell('+cmd|...'), "'+cmd|...");
    assert.equal(sanitizeCsvCell('-12.50'), '-12.50', 'Números negativos puros no se alteran');
    assert.equal(sanitizeCsvCell('-@shell'), "'-@shell");
    assert.equal(sanitizeCsvCell('@SUM'), "'@SUM");

    // Sanitización de archivo
    assert.equal(sanitizeFilename('Reporte/Final:Ronda*1.csv'), 'Reporte_Final_Ronda_1.csv');
  });
});
