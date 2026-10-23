import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import {
  buildCsvContent,
  escapeCsv,
  sanitizeCsvCell,
  sanitizeFilename,
  formatExportScore,
  getExportPositionLabel,
  escapeHtml,
  sanitizeCellForXlsx,
} from '../src/utils/exportFormatter.ts';
import {
  createOfficialResultsExportTable,
  createOfficialJsonExport,
  exportTableToCsv,
  generateOfficialPrintHtml,
} from '../src/services/exportService.ts';
import { roundToPrecision } from '../src/utils/scoringCalculations.ts';
import { isBibNumberEnabled } from '../src/types/scoring.ts';
import type {
  Category,
  Modality,
  Dancer,
  ScoreSubmission,
  CompetitionSettings,
  TieResolutionRecord,
} from '../src/types/scoring.ts';
import type { ExportContext } from '../src/types/exportContracts.ts';
import { loadXLSX } from '../src/utils/importer.ts';

test('UX-006: Results Export Center — Especificación Canónica y Batería Integral', async (t) => {
  // Deterministic Fixture A: Salsa (usesBibNumber: false)
  const competitionSalsa: CompetitionSettings = {
    id: 'comp-salsa-2026',
    name: 'Festival Mundial de Salsa Cali 2026',
    minScore: 5.0,
    maxScore: 10.0,
    maxPenalty: 3.0,
    competitionRules: {
      usesBibNumber: false,
    },
  };

  // Deterministic Fixture B: DanceSport (usesBibNumber: true)
  const competitionDanceSport: CompetitionSettings = {
    id: 'comp-dancesport-2026',
    name: 'Campeonato Mundial Baile Deportivo 2026',
    minScore: 5.0,
    maxScore: 10.0,
    maxPenalty: 3.0,
    competitionRules: {
      usesBibNumber: true,
    },
  };

  const categorySalsa: Category = {
    id: 'cat-salsa-pro',
    name: 'Salsa Élite Profesional',
    order: 1,
    modalities: [],
  };

  const modalitySalsa: Modality = {
    id: 'mod-salsa-on1',
    categoryId: 'cat-salsa-pro',
    name: 'Salsa On 1 Parejas',
    order: 1,
    roundType: 'final',
    additionalMedalists: 1, // Podio (1-3) + 1 Medallista adicional (4to puesto = Reconocimiento)
    assignedJudgeIds: ['juez-1', 'juez-2'],
  };

  const categoryDanceSport: Category = {
    id: 'cat-ds-latino',
    name: 'Danza Deportiva Latino',
    order: 1,
    modalities: [],
  };

  const modalityDanceSport: Modality = {
    id: 'mod-ds-chacha',
    categoryId: 'cat-ds-latino',
    name: 'Cha Cha Chá Open',
    order: 1,
    roundType: 'final',
    additionalMedalists: 0, // Solo top 3
    assignedJudgeIds: ['juez-1', 'juez-2'],
  };

  // ==========================================================================
  // BLOQUE 1: CANONICAL RESULT PARITY (CSV, XLSX, JSON, HTML)
  // ==========================================================================
  await t.test('1. Paridad Canónica: CSV == XLSX == JSON == HTML representan el mismo resultado', async () => {
    const dancers: Dancer[] = [
      { id: 'd-1', name: 'Bailarín Primero (Ángel)', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
      { id: 'd-2', name: 'Bailarina Segunda (Bárbara)', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
      { id: 'd-3', name: 'Bailarín Tercero (Camilo)', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
      { id: 'd-4', name: 'Bailarina Cuarta (Diana)', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
      { id: 'd-ns', name: 'Bailarín Ausente', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1', didNotShow: true },
    ];

    const scores: ScoreSubmission[] = [
      { id: 's-1a', dancerId: 'd-1', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.6, penalty: 0, finalScore: 9.6, confirmed: true, timestamp: '' },
      { id: 's-1b', dancerId: 'd-1', judgeId: 'juez-2', judgeName: 'J2', criteriaScores: {}, totalCriteria: 9.4, penalty: 0, finalScore: 9.4, confirmed: true, timestamp: '' },
      { id: 's-2a', dancerId: 'd-2', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.0, penalty: 0, finalScore: 9.0, confirmed: true, timestamp: '' },
      { id: 's-2b', dancerId: 'd-2', judgeId: 'juez-2', judgeName: 'J2', criteriaScores: {}, totalCriteria: 9.0, penalty: 0, finalScore: 9.0, confirmed: true, timestamp: '' },
      { id: 's-3a', dancerId: 'd-3', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 8.5, penalty: 0, finalScore: 8.5, confirmed: true, timestamp: '' },
      { id: 's-3b', dancerId: 'd-3', judgeId: 'juez-2', judgeName: 'J2', criteriaScores: {}, totalCriteria: 8.5, penalty: 0, finalScore: 8.5, confirmed: true, timestamp: '' },
      { id: 's-4a', dancerId: 'd-4', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 8.0, penalty: 0, finalScore: 8.0, confirmed: true, timestamp: '' },
      { id: 's-4b', dancerId: 'd-4', judgeId: 'juez-2', judgeName: 'J2', criteriaScores: {}, totalCriteria: 8.0, penalty: 0, finalScore: 8.0, confirmed: true, timestamp: '' },
    ];

    const summary = calculateRoundResults({
      category: categorySalsa,
      modality: modalitySalsa,
      dancers,
      scores,
      competition: competitionSalsa,
    });

    const ctx: ExportContext = {
      generatedAt: '2026-10-19T10:00:00.000Z',
      competitionName: competitionSalsa.name,
      categoryName: categorySalsa.name,
      modalityName: modalitySalsa.name,
      roundType: modalitySalsa.roundType,
      usesBibNumber: false,
      minScore: 5.0,
      maxScore: 10.0,
      decimals: 2,
    };

    // 1. Tabla canónica
    const table = createOfficialResultsExportTable(summary, ctx);
    assert.equal(table.rows.length, 5);

    // 2. CSV
    const csvContent = exportTableToCsv(table);
    assert.ok(csvContent.startsWith('\uFEFF'), 'CSV debe incluir UTF-8 BOM');
    assert.ok(csvContent.includes('1° Lugar (Oro - Podio)'));
    assert.ok(csvContent.includes('Bailarín Primero (Ángel)'));
    assert.ok(csvContent.includes('9.50'));
    assert.ok(csvContent.includes('4° Lugar (Reconocimiento de Honor)'));
    assert.ok(csvContent.includes('Artista o Grupo no se presentó'));

    // 3. JSON
    const jsonEnvelope = createOfficialJsonExport(summary, ctx);
    assert.equal(jsonEnvelope.results.length, 5);
    assert.equal(jsonEnvelope.results[0].rank, 1);
    assert.equal(jsonEnvelope.results[0].scores.finalNetScore, 9.5);
    assert.equal(jsonEnvelope.results[0].participant.id, 'd-1');
    assert.equal(jsonEnvelope.results[3].rank, 4);
    assert.equal(jsonEnvelope.results[3].status.isRecognition, true);
    assert.equal(jsonEnvelope.results[4].status.didNotShow, true);
    assert.equal(jsonEnvelope.results[4].rank, 0);

    // 4. XLSX (verificando celdas generadas con aoa)
    const activeCols = table.columns.filter((c) => !c.include || c.include(ctx));
    const xlsxRows = table.rows.map((row) => activeCols.map((c) => sanitizeCellForXlsx(c.value(row, ctx))));
    assert.equal(xlsxRows.length, 5);
    assert.equal(xlsxRows[0][0], '1° Lugar (Oro - Podio)');
    assert.equal(xlsxRows[0][1], 'Bailarín Primero (Ángel)');
    const finalScoreColumnIndex = activeCols.findIndex((column) => column.id === 'finalNetScore');
    assert.notEqual(finalScoreColumnIndex, -1, 'La tabla XLSX debe incluir la columna de puntaje neto final');
    assert.equal(xlsxRows[0][finalScoreColumnIndex], 9.5); // Puntaje neto final como número puro para Excel

    // 5. HTML / Print
    const htmlContent = generateOfficialPrintHtml(summary, ctx);
    assert.ok(htmlContent.includes('Bailar&iacute;n Primero (&Aacute;ngel)') || htmlContent.includes('Bailarín Primero (Ángel)'));
    assert.ok(htmlContent.includes('9.50'));
    assert.ok(htmlContent.includes('1° Lugar (Oro - Podio)'));
  });

  // ==========================================================================
  // BLOQUE 2: RANKING, MEDALLAS, EMPATES Y RESOLUCIÓN HUMANA
  // ==========================================================================
  await t.test('2. Rank 0: Participantes sin calificar o ausentes nunca reciben podio ni reconocimiento', () => {
    const dancers: Dancer[] = [
      { id: 'd-unscored-1', name: 'Sin Nota Uno', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
      { id: 'd-unscored-2', name: 'Sin Nota Dos', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
      { id: 'd-unscored-3', name: 'Sin Nota Tres', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
    ];

    const summary = calculateRoundResults({
      category: categorySalsa,
      modality: modalitySalsa,
      dancers,
      scores: [], // Cero calificaciones
      competition: competitionSalsa,
    });

    for (const r of summary.rankedResults) {
      assert.equal(r.rank, 0, 'Participante sin calificar debe tener rank: 0');
      assert.equal(r.isPodium, false, 'No debe ser podio');
      assert.equal(r.isRecognition, false, 'No debe ser reconocimiento');
      assert.equal(r.isTied, false, 'No debe empatar artificialmente en 0.00');
      const label = getExportPositionLabel(r);
      assert.equal(label, 'Pendiente / Sin calificar');
      assert.doesNotMatch(label, /1°|2°|3°|Oro|Plata|Bronce|Podio|Empate/i);
    }
  });

  await t.test('3. Empate Matemático en Ronda Final refleja etiqueta de empate y activa aviso de debate', () => {
    const dancers: Dancer[] = [
      { id: 'd-tie-1', name: 'Empate Uno', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
      { id: 'd-tie-2', name: 'Empate Dos', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
    ];

    const scores: ScoreSubmission[] = [
      { id: 'st-1', dancerId: 'd-tie-1', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.0, penalty: 0, finalScore: 9.0, confirmed: true, timestamp: '' },
      { id: 'st-2', dancerId: 'd-tie-2', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.0, penalty: 0, finalScore: 9.0, confirmed: true, timestamp: '' },
    ];

    const summary = calculateRoundResults({
      category: categorySalsa,
      modality: modalitySalsa,
      dancers,
      scores,
      competition: competitionSalsa,
    });

    assert.equal(summary.tieDetectionResult.hasDebateTies, true);
    assert.equal(summary.rankedResults[0].rank, 1);
    assert.equal(summary.rankedResults[0].isTied, true);
    assert.equal(summary.rankedResults[1].rank, 1);
    assert.equal(summary.rankedResults[1].isTied, true);

    const label1 = getExportPositionLabel(summary.rankedResults[0]);
    assert.equal(label1, '1° Lugar (Empate) (Podio)');
  });

  await t.test('4. Resolución Humana de Empate: El exportador refleja el orden del jurado y retira marca de empate', () => {
    const dancers: Dancer[] = [
      { id: 'd-tie-1', name: 'Candidato 1', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
      { id: 'd-tie-2', name: 'Candidato 2', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
    ];

    const scores: ScoreSubmission[] = [
      { id: 'st-1', dancerId: 'd-tie-1', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.2, penalty: 0, finalScore: 9.2, confirmed: true, timestamp: '' },
      { id: 'st-2', dancerId: 'd-tie-2', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.2, penalty: 0, finalScore: 9.2, confirmed: true, timestamp: '' },
    ];

    // Deliberación humana otorga puesto 1 a Candidato 2 y puesto 2 a Candidato 1
    const tieResolution: TieResolutionRecord = {
      method: 'jury_deliberation',
      participatingJudgeIds: ['juez-1', 'juez-2'],
      resolvedRanking: [
        { participantId: 'd-tie-2', assignedRank: 1 },
        { participantId: 'd-tie-1', assignedRank: 2 },
      ],
      justificationNotes: 'Mayor coordinación en giros según panel.',
      resolvedAt: '2026-10-19T10:05:00Z',
      recordedByUserId: 'juez-1',
    };

    const summary = calculateRoundResults({
      category: categorySalsa,
      modality: modalitySalsa,
      dancers,
      scores,
      competition: competitionSalsa,
      tieResolution,
      options: { applyTieResolution: true },
    });

    assert.equal(summary.tieResolutionApplied, true);
    assert.equal(summary.rankedResults[0].dancer.id, 'd-tie-2');
    assert.equal(summary.rankedResults[0].rank, 1);
    assert.equal(summary.rankedResults[0].isTied, false, 'Empate resuelto no debe tener bandera isTied');
    assert.equal(getExportPositionLabel(summary.rankedResults[0]), '1° Lugar (Oro - Podio)');

    assert.equal(summary.rankedResults[1].dancer.id, 'd-tie-1');
    assert.equal(summary.rankedResults[1].rank, 2);
    assert.equal(summary.rankedResults[1].isTied, false);
    assert.equal(getExportPositionLabel(summary.rankedResults[1]), '2° Lugar (Plata - Podio)');
  });

  await t.test('5. additionalMedalists = 0: Puestos mayores a 3 reciben "Puesto X" y nunca Reconocimiento', () => {
    const dancers: Dancer[] = [
      { id: 'd-1', name: 'Primero', categoryId: 'cat-ds-latino', modalityId: 'mod-ds-chacha' },
      { id: 'd-2', name: 'Segundo', categoryId: 'cat-ds-latino', modalityId: 'mod-ds-chacha' },
      { id: 'd-3', name: 'Tercero', categoryId: 'cat-ds-latino', modalityId: 'mod-ds-chacha' },
      { id: 'd-4', name: 'Cuarto', categoryId: 'cat-ds-latino', modalityId: 'mod-ds-chacha' },
    ];

    const scores: ScoreSubmission[] = [
      { id: 's-1', dancerId: 'd-1', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.5, penalty: 0, finalScore: 9.5, confirmed: true, timestamp: '' },
      { id: 's-2', dancerId: 'd-2', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 9.0, penalty: 0, finalScore: 9.0, confirmed: true, timestamp: '' },
      { id: 's-3', dancerId: 'd-3', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 8.5, penalty: 0, finalScore: 8.5, confirmed: true, timestamp: '' },
      { id: 's-4', dancerId: 'd-4', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 8.0, penalty: 0, finalScore: 8.0, confirmed: true, timestamp: '' },
    ];

    const summary = calculateRoundResults({
      category: categoryDanceSport,
      modality: modalityDanceSport, // additionalMedalists: 0
      dancers,
      scores,
      competition: competitionDanceSport,
    });

    const fourth = summary.rankedResults[3];
    assert.equal(fourth.rank, 4);
    assert.equal(fourth.isPodium, false);
    assert.equal(fourth.isRecognition, false);
    assert.equal(getExportPositionLabel(fourth), 'Puesto 4');
  });

  // ==========================================================================
  // BLOQUE 3: AUSENCIA Y DIDNOTSHOW
  // ==========================================================================
  await t.test('6. didNotShow y Ausencia Oficial: Nota forzada a 0.00 y ordenados al final', () => {
    const dancers: Dancer[] = [
      { id: 'd-active', name: 'Bailarín Activo', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
      { id: 'd-abs-official', name: 'Ausente Oficial', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1', officialAbsence: { confirmed: true, confirmedAt: '', confirmedByUserId: 'admin', confirmedByUserName: 'Admin', reason: 'Médica' } },
      { id: 'd-dns', name: 'Did Not Show', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1', didNotShow: true },
    ];

    const scores: ScoreSubmission[] = [
      { id: 's-act', dancerId: 'd-active', judgeId: 'juez-1', judgeName: 'J1', criteriaScores: {}, totalCriteria: 7.5, penalty: 0, finalScore: 7.5, confirmed: true, timestamp: '' },
    ];

    const summary = calculateRoundResults({
      category: categorySalsa,
      modality: modalitySalsa,
      dancers,
      scores,
      competition: competitionSalsa,
    });

    assert.equal(summary.rankedResults[0].dancer.id, 'd-active');
    assert.equal(summary.rankedResults[0].rank, 1);

    const abs1 = summary.rankedResults[1];
    const abs2 = summary.rankedResults[2];
    assert.equal(abs1.didNotShow, true);
    assert.equal(abs1.rank, 0);
    assert.equal(abs1.finalNetScore, 0.0);
    assert.equal(getExportPositionLabel(abs1), 'Artista o Grupo no se presentó');

    assert.equal(abs2.didNotShow, true);
    assert.equal(abs2.rank, 0);
    assert.equal(abs2.finalNetScore, 0.0);
    assert.equal(getExportPositionLabel(abs2), 'Artista o Grupo no se presentó');
  });

  // ==========================================================================
  // BLOQUE 4: REGLA DE DORSALES (USESBIBNUMBER)
  // ==========================================================================
  await t.test('7. usesBibNumber=false (Modo Salsa): Omite columna de dorsal y NO fabrica dorsales', () => {
    const usesBib = isBibNumberEnabled(competitionSalsa, categorySalsa, modalitySalsa);
    assert.equal(usesBib, false, 'Modo Salsa debe tener usesBibNumber: false');

    const dancers: Dancer[] = [
      { id: 'd-1', name: 'Salsa Dancer 1', categoryId: 'cat-salsa-pro', modalityId: 'mod-salsa-on1' },
    ];

    const summary = calculateRoundResults({
      category: categorySalsa,
      modality: modalitySalsa,
      dancers,
      scores: [],
      competition: competitionSalsa,
    });

    const ctx: ExportContext = {
      generatedAt: '2026-10-19T10:00:00Z',
      usesBibNumber: false,
      minScore: 5.0,
      maxScore: 10.0,
      decimals: 2,
    };

    const table = createOfficialResultsExportTable(summary, ctx);
    const activeCols = table.columns.filter((c) => !c.include || c.include(ctx));
    const headerNames = activeCols.map((c) => c.header);

    assert.equal(headerNames.includes('Dorsal'), false, 'Columna Dorsal no debe estar presente');

    const csv = exportTableToCsv(table);
    assert.doesNotMatch(csv, /;Dorsal;/i);
  });

  await t.test('8. usesBibNumber=true (Danza Deportiva): Columna dorsal presente con valores reales', () => {
    const usesBib = isBibNumberEnabled(competitionDanceSport, categoryDanceSport, modalityDanceSport);
    assert.equal(usesBib, true, 'Danza Deportiva debe tener usesBibNumber: true');

    const dancers: Dancer[] = [
      { id: 'd-ds-1', bibNumber: '405', name: 'DanceSport Couple', categoryId: 'cat-ds-latino', modalityId: 'mod-ds-chacha' },
    ];

    const summary = calculateRoundResults({
      category: categoryDanceSport,
      modality: modalityDanceSport,
      dancers,
      scores: [],
      competition: competitionDanceSport,
    });

    const ctx: ExportContext = {
      generatedAt: '2026-10-19T10:00:00Z',
      usesBibNumber: true,
      minScore: 5.0,
      maxScore: 10.0,
      decimals: 2,
    };

    const table = createOfficialResultsExportTable(summary, ctx);
    const activeCols = table.columns.filter((c) => !c.include || c.include(ctx));
    const headerNames = activeCols.map((c) => c.header);

    assert.ok(headerNames.includes('Dorsal'), 'Columna Dorsal debe estar presente');

    const csv = exportTableToCsv(table);
    assert.ok(csv.includes('405'), 'El número dorsal real debe estar en el CSV');
  });

  // ==========================================================================
  // BLOQUE 5: REDONDEO DETERMINISTA Y FORMATSCORE
  // ==========================================================================
  await t.test('9. Redondeo Half-Up determinista y formato numérico', () => {
    // 8.25 + 8.26 = 16.51 / 2 = 8.255 -> 8.26
    assert.equal(roundToPrecision(8.255, 2), 8.26);
    assert.equal(roundToPrecision(7.335, 2), 7.34);
    assert.equal(roundToPrecision(8.005, 2), 8.01);
    assert.equal(roundToPrecision(8.254, 2), 8.25);

    assert.equal(formatExportScore(8.255, 2), '8.26');
    assert.equal(formatExportScore(7.335, 2), '7.34');
    assert.equal(formatExportScore(8.005, 2), '8.01');
    assert.equal(formatExportScore(null), '0.00');
    assert.equal(formatExportScore(undefined), '0.00');
    assert.equal(formatExportScore(NaN), '0.00');
    assert.equal(formatExportScore(Infinity), '0.00');
  });

  // ==========================================================================
  // BLOQUE 6: SEGURIDAD CSV (CWE-1236) Y SANITIZACIÓN DE ARCHIVO
  // ==========================================================================
  await t.test('10. Inyección de Fórmulas CSV (CWE-1236): Disparadores neutralizados con apóstrofe', () => {
    // Disparadores que inician comandos en Excel/Calc
    assert.equal(sanitizeCsvCell('=SUM(A1:A10)'), "'=SUM(A1:A10)");
    assert.equal(sanitizeCsvCell('+cmd|...'), "'+cmd|...");
    assert.equal(sanitizeCsvCell('-cmd'), "'-cmd");
    assert.equal(sanitizeCsvCell('@HYPERLINK("http://malicious.site")'), "'@HYPERLINK(\"http://malicious.site\")");
    assert.equal(sanitizeCsvCell('\t=calc'), "'\t=calc");
    assert.equal(sanitizeCsvCell('\r\n=cmd'), "'\r\n=cmd");
    assert.equal(sanitizeCsvCell('   =SUM(1,2)'), "'   =SUM(1,2)");
    assert.equal(sanitizeCsvCell('\"=SUM(A1)\"'), "'\"=SUM(A1)\"");

    // Números puros no deben alterarse
    assert.equal(sanitizeCsvCell('-0.50'), '-0.50');
    assert.equal(sanitizeCsvCell('+8.50'), '+8.50');
    assert.equal(sanitizeCsvCell('9.25'), '9.25');
  });

  await t.test('11. Escapado RFC 4180: Comas, punto y coma, saltos y comillas dobles', () => {
    assert.equal(escapeCsv('Texto Normal'), 'Texto Normal');
    assert.equal(escapeCsv('Texto;Con;PuntoYComa', ';'), '"Texto;Con;PuntoYComa"');
    assert.equal(escapeCsv('Texto "Con Comillas"', ';'), '"Texto ""Con Comillas"""');
    assert.equal(escapeCsv('Línea 1\nLínea 2', ';'), '"Línea 1\nLínea 2"');
  });

  await t.test('12. Sanitización de Nombres de Archivo: Path traversal, caracteres inválidos y longitud', () => {
    // Path traversal
    assert.equal(sanitizeFilename('../../etc/passwd.csv'), '____etc_passwd.csv');
    assert.doesNotMatch(sanitizeFilename('../report.csv'), /\.\./);

    // Caracteres prohibidos en Windows/POSIX
    assert.equal(sanitizeFilename('Reporte:Final*Salsa?2026.xlsx'), 'Reporte_Final_Salsa_2026.xlsx');
    assert.equal(sanitizeFilename('Ronda / Modalidad <Élite>.csv'), 'Ronda___Modalidad__Élite_.csv');

    // Unicode y acentos preservados en el nombre
    assert.ok(sanitizeFilename('Resultados_Bogotá_Élite_2026.xlsx').includes('Bogotá_Élite'));

    // Longitud máxima de 120 caracteres
    const longName = 'A'.repeat(200) + '.xlsx';
    const sanitizedLong = sanitizeFilename(longName);
    assert.ok(sanitizedLong.length <= 120);
    assert.ok(sanitizedLong.endsWith('.xlsx'));

    // Fallback en vacío
    assert.equal(sanitizeFilename(''), 'export');
    assert.equal(sanitizeFilename('    '), 'export');
  });

  // ==========================================================================
  // BLOQUE 7: SEGURIDAD HTML / PRINT (XSS MITIGATION)
  // ==========================================================================
  await t.test('13. escapeHtml neutraliza XSS en nombres o descripciones maliciosas', () => {
    assert.equal(escapeHtml('<script>alert("xss")</script>'), '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
    assert.equal(escapeHtml('Normal & Safe'), 'Normal &amp; Safe');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
  });

  // ==========================================================================
  // BLOQUE 8: CASOS LÍMITE Y DE ERROR
  // ==========================================================================
  await t.test('14. Resultados vacíos (0 participantes): Manejo limpio sin excepciones', () => {
    const summary = calculateRoundResults({
      category: categorySalsa,
      modality: modalitySalsa,
      dancers: [],
      scores: [],
      competition: competitionSalsa,
    });

    assert.equal(summary.rankedResults.length, 0);

    const ctx: ExportContext = {
      generatedAt: '2026-10-19T10:00:00Z',
      usesBibNumber: false,
      minScore: 5.0,
      maxScore: 10.0,
      decimals: 2,
    };

    const table = createOfficialResultsExportTable(summary, ctx);
    assert.equal(table.rows.length, 0);

    const csv = exportTableToCsv(table);
    assert.ok(csv.startsWith('\uFEFF'));
    assert.ok(csv.includes('Posición / Puesto Oficial'));

    const json = createOfficialJsonExport(summary, ctx);
    assert.equal(json.results.length, 0);
    assert.equal(json.summary.totalParticipants, 0);
  });

  // ==========================================================================
  // BLOQUE 9: CARGA DINÁMICA DE XLSX Y AISLAMIENTO PWA
  // ==========================================================================
  await t.test('15. loadXLSX(): Carga bajo demanda y disponibilidad de SheetJS', async () => {
    const XLSX = await loadXLSX();
    assert.ok(XLSX, 'Módulo XLSX debe resolverse exitosamente');
    assert.ok(typeof XLSX.utils.book_new === 'function', 'book_new debe existir');
    assert.ok(typeof XLSX.utils.aoa_to_sheet === 'function', 'aoa_to_sheet debe existir');
  });

  // ==========================================================================
  // BLOQUE 10: AUDIT REFINEMENTS (MAXPENALTY, HTML PRINT FALLBACK, MULTI-TABLE BOM)
  // ==========================================================================
  await t.test('16. JSON envelope respeta maxPenalty configurable heredado de ctx', () => {
    const summary = calculateRoundResults({
      category: categorySalsa,
      modality: modalitySalsa,
      dancers: [],
      scores: [],
      competition: competitionSalsa,
    });

    const ctxCustom: ExportContext = {
      generatedAt: '2026-10-19T10:00:00Z',
      usesBibNumber: false,
      minScore: 5.0,
      maxScore: 10.0,
      maxPenalty: 5.5,
      decimals: 2,
    };
    const jsonCustom = createOfficialJsonExport(summary, ctxCustom);
    assert.equal(jsonCustom.competition.maxPenalty, 5.5, 'Debe heredar maxPenalty de ctx');

    const ctxDefault: ExportContext = {
      generatedAt: '2026-10-19T10:00:00Z',
      usesBibNumber: false,
      minScore: 5.0,
      maxScore: 10.0,
      decimals: 2,
    };
    const jsonDefault = createOfficialJsonExport(summary, ctxDefault);
    assert.equal(jsonDefault.competition.maxPenalty, 3.0, 'Debe usar 3.0 por defecto si no está definido en ctx');
  });

  await t.test('17. HTML / Print usa fallback Ronda Regular cuando roundType no está especificado', () => {
    const summary = calculateRoundResults({
      category: categorySalsa,
      modality: { ...modalitySalsa, roundType: undefined },
      dancers: [],
      scores: [],
      competition: competitionSalsa,
    });

    const ctx: ExportContext = {
      generatedAt: '2026-10-19T10:00:00Z',
      usesBibNumber: false,
      minScore: 5.0,
      maxScore: 10.0,
      decimals: 2,
    };

    const html = generateOfficialPrintHtml(summary, ctx);
    assert.ok(html.includes('Ronda Regular'), 'Debe usar Ronda Regular como fallback');
    assert.doesNotMatch(html, /Ronda Preliminar/);
  });

  await t.test('18. Concatenación multi-tabla de CSV conserva exactamente un BOM al inicio', () => {
    const summary1 = calculateRoundResults({
      category: categorySalsa,
      modality: modalitySalsa,
      dancers: [],
      scores: [],
      competition: competitionSalsa,
    });
    const summary2 = calculateRoundResults({
      category: categoryDanceSport,
      modality: modalityDanceSport,
      dancers: [],
      scores: [],
      competition: competitionDanceSport,
    });

    const ctx1: ExportContext = {
      generatedAt: '2026-10-19T10:00:00Z',
      usesBibNumber: false,
      minScore: 5.0,
      maxScore: 10.0,
      decimals: 2,
    };
    const ctx2: ExportContext = {
      generatedAt: '2026-10-19T10:00:00Z',
      usesBibNumber: true,
      minScore: 5.0,
      maxScore: 10.0,
      decimals: 2,
    };

    const table1 = createOfficialResultsExportTable(summary1, ctx1);
    const table2 = createOfficialResultsExportTable(summary2, ctx2);

    const tables = [table1, table2];
    const csvBlocks = tables.map((t, idx) => {
      const content = exportTableToCsv(t, ';');
      return idx === 0 ? content : content.replace(/^\uFEFF/, '');
    });
    const fullCsv = csvBlocks.join('\r\n\r\n');

    assert.ok(fullCsv.startsWith('\uFEFF'), 'Debe empezar con UTF-8 BOM');
    // Contar cuántos BOMs hay en todo el string
    const bomCount = (fullCsv.match(/\uFEFF/g) || []).length;
    assert.equal(bomCount, 1, 'Debe haber exactamente un solo BOM al inicio');
  });
});
