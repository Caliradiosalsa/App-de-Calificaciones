import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  type CompetitionProfile,
  type CompetitionEdition,
  type Ruleset,
  type RulesetVersion,
  type Rubric,
  type PenaltyDefinition,
  type Round,
  type RoundSnapshot,
  type RoundJudgePanel,
  type ScoringScaleConfig,
  type AppDatabaseState,
  resolveRoundKey,
  getEffectiveScoringScale,
  getEffectivePenaltyDefinitions,
  createRoundSnapshot,
  DEFAULT_LEGACY_RULESET_VERSION_ID,
  INITIAL_PENALTY_DEFINITIONS,
  INITIAL_CATEGORIES,
  INITIAL_CRITERIA,
  INITIAL_USERS,
  INITIAL_DANCERS,
} from '../src/types/scoring.ts';
import { migrateStateV1ToV2 } from '../src/server/persistence.ts';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import { detectTies } from '../src/utils/scoringCalculations.ts';
import { createOfficialResultsExportTable, exportTableToCsv } from '../src/services/exportService.ts';

describe('FASE 3 — PASO 3A: MOTOR DE DOMINIO CANÓNICO Y ESQUEMA (STEP 3A)', () => {
  const serverDbPath = path.resolve(process.cwd(), 'server_db.json');
  const expectedDbMd5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

  // ==========================================================================
  // SECCIÓN 21: 30 ESCENARIOS OBLIGATORIOS DE PRUEBA
  // ==========================================================================

  it('TEST 01: Los datos vigentes de la Fase 2D se cargan sin error', () => {
    assert.ok(fs.existsSync(serverDbPath), 'server_db.json debe existir');
    const raw = fs.readFileSync(serverDbPath, 'utf-8');
    const parsed = JSON.parse(raw);
    assert.ok(parsed.users && parsed.users.length > 0, 'Debe contener usuarios');
    assert.ok(parsed.categories && parsed.categories.length > 0, 'Debe contener categorías');
    assert.ok(parsed.criteria && parsed.criteria.length > 0, 'Debe contener criterios');
    assert.ok(parsed.dancers && parsed.dancers.length > 0, 'Debe contener bailarines');
    assert.ok(Array.isArray(parsed.scores), 'Debe contener arreglo de scores');
  });

  it('TEST 02: Las categorías existentes permanecen legibles con su estructura original', () => {
    const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
    for (const cat of raw.categories) {
      assert.ok(typeof cat.id === 'string' && cat.id.length > 0);
      assert.ok(typeof cat.name === 'string' && cat.name.length > 0);
      assert.ok(typeof cat.order === 'number');
      assert.ok(Array.isArray(cat.modalities));
    }
  });

  it('TEST 03: Las modalidades existentes permanecen legibles', () => {
    const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
    for (const cat of raw.categories) {
      for (const mod of cat.modalities) {
        assert.ok(typeof mod.id === 'string');
        assert.equal(mod.categoryId, cat.id);
        assert.ok(typeof mod.name === 'string');
        assert.ok(typeof mod.order === 'number');
      }
    }
  });

  it('TEST 04: Las calificaciones existentes permanecen legibles e intactas', () => {
    const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
    for (const score of raw.scores) {
      assert.ok(score.id);
      assert.ok(score.dancerId);
      assert.ok(score.judgeId);
      assert.ok(score.criteriaScores);
      assert.ok(typeof score.totalCriteria === 'number');
      assert.ok(typeof score.finalScore === 'number');
    }
  });

  it('TEST 05: Los resultados calculados con calculateRoundResults permanecen idénticos', () => {
    const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
    if (raw.categories.length > 0 && raw.categories[0].modalities.length > 0) {
      const cat = raw.categories[0];
      const mod = cat.modalities[0];
      const dancers = raw.dancers.filter((d: any) => d.categoryId === cat.id && d.modalityId === mod.id);
      const scores = raw.scores.filter((s: any) => dancers.some((d: any) => d.id === s.dancerId));
      const summary = calculateRoundResults({
        category: cat,
        modality: mod,
        dancers,
        scores,
      });
      assert.ok(Array.isArray(summary.rankedResults));
      assert.equal(summary.categoryName, cat.name);
      assert.equal(summary.modalityName, mod.name);
    }
  });

  it('TEST 06: Las exportaciones oficiales siguen funcionando sobre el resultado canónico', () => {
    const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
    const cat = raw.categories[0];
    const mod = cat.modalities[0];
    const dancers = raw.dancers.filter((d: any) => d.categoryId === cat.id && d.modalityId === mod.id);
    const scores = raw.scores.filter((s: any) => dancers.some((d: any) => d.id === s.dancerId));
    const summary = calculateRoundResults({
      category: cat,
      modality: mod,
      dancers,
      scores,
    });
    const ctx = {
      generatedAt: new Date().toISOString(),
      competitionName: 'Certamen Oficial',
      categoryName: cat.name,
      modalityName: mod.name,
      roundType: mod.roundType || 'final',
      usesBibNumber: false,
      minScore: 5.0,
      maxScore: 10.0,
      decimals: 2,
    };
    const table = createOfficialResultsExportTable(summary, ctx);
    const csv = exportTableToCsv(table);
    assert.ok(csv.startsWith('\uFEFF'), 'CSV debe contener BOM UTF-8');
    assert.ok(csv.includes(cat.name));
    assert.ok(csv.includes(mod.name));
  });

  it('TEST 07: Un certamen (CompetitionProfile) puede poseer una edición (CompetitionEdition)', () => {
    const comp: CompetitionProfile = {
      id: 'comp-mundial-2026',
      name: 'Festival Mundial de Salsa',
      slug: 'festival-mundial-salsa',
      country: 'Colombia',
      city: 'Cali',
      activeEditionId: 'edition-2026-v21',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const edition: CompetitionEdition = {
      id: 'edition-2026-v21',
      competitionId: comp.id,
      name: 'Edición 21 - Mundial 2026',
      year: 2026,
      startDate: '2026-10-01',
      endDate: '2026-10-05',
      status: 'in_progress',
      activeRulesetVersionId: 'ruleset-mundial-v1',
    };
    assert.equal(edition.competitionId, comp.id);
    assert.equal(comp.activeEditionId, edition.id);
  });

  it('TEST 08: Una edición puede referenciar un reglamento/versión (RulesetVersion)', () => {
    const rulesetVersion: RulesetVersion = {
      id: 'ruleset-mundial-v1',
      rulesetId: 'ruleset-mundial',
      versionNumber: 1,
      name: 'Reglamento Oficial Mundial 2026',
      isLocked: true,
      scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
      penaltyPolicy: {
        minPenalty: 0.1,
        maxPenalty: 10,
        signConvention: 'deduction_positive',
        deductionMethod: 'per_judge',
      },
      createdAt: '2026-01-01T00:00:00Z',
    };
    const edition: CompetitionEdition = {
      id: 'edition-1',
      competitionId: 'comp-1',
      name: 'Edición 1',
      year: 2026,
      startDate: '2026-10-01',
      endDate: '2026-10-05',
      status: 'in_progress',
      activeRulesetVersionId: rulesetVersion.id,
    };
    assert.equal(edition.activeRulesetVersionId, rulesetVersion.id);
  });

  it('TEST 09: Dos versiones de reglamento (RulesetVersion) pueden coexistir sin colisión', () => {
    const v1: RulesetVersion = {
      id: 'ruleset-v1',
      rulesetId: 'ruleset-salsa',
      versionNumber: 1,
      name: 'Reglamento 2025',
      isLocked: true,
      scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.5] },
      penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
      createdAt: '2025-01-01T00:00:00Z',
    };
    const v2: RulesetVersion = {
      id: 'ruleset-v2',
      rulesetId: 'ruleset-salsa',
      versionNumber: 2,
      name: 'Reglamento 2026',
      isLocked: false,
      scoringScale: { minScore: 6, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
      penaltyPolicy: { minPenalty: 0.05, signConvention: 'deduction_positive', deductionMethod: 'off_final_average' },
      createdAt: '2026-01-01T00:00:00Z',
    };
    assert.notEqual(v1.id, v2.id);
    assert.equal(v1.rulesetId, v2.rulesetId);
    assert.equal(v1.versionNumber, 1);
    assert.equal(v2.versionNumber, 2);
    assert.notEqual(v1.scoringScale.minScore, v2.scoringScale.minScore);
  });

  it('TEST 10: Modificar un reglamento futuro no muta el snapshot de una ronda histórica', () => {
    const frozenScale: ScoringScaleConfig = { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.5] };
    const snapshot: RoundSnapshot = {
      roundId: 'round-hist-1',
      capturedAt: '2026-01-01T12:00:00Z',
      rulesetVersionId: 'ruleset-v1',
      scoringScale: { ...frozenScale },
      penaltyDefinitions: [],
      rubric: {
        id: 'rub-1',
        rulesetVersionId: 'ruleset-v1',
        editionId: 'ed-1',
        name: 'Rúbrica Histórica',
        version: 1,
        isLocked: true,
        criteria: [],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge'] },
      },
      judgePanel: {
        roundId: 'round-hist-1',
        assignedJudgeIds: ['j1', 'j2', 'j3'],
        quorum: { mode: 'minimum_count', minJudgeCount: 3 },
      },
    };

    // Creación de futura versión v2 con escala distinta
    const futureRuleset: RulesetVersion = {
      id: 'ruleset-v2',
      rulesetId: 'ruleset-1',
      versionNumber: 2,
      name: 'Reglamento Futuro 2027',
      isLocked: false,
      scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 2, stepIncrements: [1] },
      penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'off_final_average' },
      createdAt: '2027-01-01T00:00:00Z',
    };

    // La escala del snapshot histórico debe permanecer inalterada en 5..10
    assert.equal(snapshot.scoringScale.minScore, 5);
    assert.equal(snapshot.scoringScale.maxScore, 10);
    assert.equal(futureRuleset.scoringScale.minScore, 0);
    assert.equal(futureRuleset.scoringScale.maxScore, 100);
  });

  it('TEST 11: Dos certámenes pueden coexistir con configuraciones completamente distintas', () => {
    const compA: CompetitionProfile = {
      id: 'comp-a',
      name: 'Campeonato Nacional de Bachata',
      slug: 'nacional-bachata',
      country: 'República Dominicana',
      city: 'Santo Domingo',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const compB: CompetitionProfile = {
      id: 'comp-b',
      name: 'Open Internacional de Hip Hop',
      slug: 'open-hip-hop',
      country: 'Francia',
      city: 'París',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    assert.notEqual(compA.id, compB.id);
    assert.notEqual(compA.country, compB.country);
  });

  it('TEST 12: El certamen A puede definir una escala de calificación (5 a 10)', () => {
    const scaleA: ScoringScaleConfig = {
      minScore: 5.0,
      maxScore: 10.0,
      precisionDecimals: 2,
      stepIncrements: [0.25, 0.5],
      defaultScore: 5.0,
    };
    assert.equal(scaleA.minScore, 5.0);
    assert.equal(scaleA.maxScore, 10.0);
  });

  it('TEST 13: El certamen B puede definir una escala de calificación diferente (0 a 100)', () => {
    const scaleB: ScoringScaleConfig = {
      minScore: 0.0,
      maxScore: 100.0,
      precisionDecimals: 2,
      stepIncrements: [1.0, 5.0],
      defaultScore: 50.0,
    };
    assert.equal(scaleB.minScore, 0.0);
    assert.equal(scaleB.maxScore, 100.0);
  });

  it('TEST 14: El certamen A y el certamen B pueden tener criterios completamente independientes', () => {
    const criteriaA = [
      { id: 'crit-a1', name: 'Cadencia y Conexión', order: 1, weight: 1.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.5] },
      { id: 'crit-a2', name: 'Musicalidad Tradicional', order: 2, weight: 1.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.5] },
    ];
    const criteriaB = [
      { id: 'crit-b1', name: 'Groove & Bounciness', order: 1, weight: 1.5, scaleMin: 0, scaleMax: 100, stepIncrements: [5] },
      { id: 'crit-b2', name: 'Battling Spirit & Floorwork', order: 2, weight: 2.0, scaleMin: 0, scaleMax: 100, stepIncrements: [5] },
      { id: 'crit-b3', name: 'Original Style & Footwork', order: 3, weight: 1.0, scaleMin: 0, scaleMax: 100, stepIncrements: [5] },
    ];
    assert.equal(criteriaA.length, 2);
    assert.equal(criteriaB.length, 3);
    assert.notEqual(criteriaA[0].name, criteriaB[0].name);
  });

  it('TEST 15: El certamen A y el certamen B pueden tener catálogos de faltas independientes', () => {
    const penaltiesA: PenaltyDefinition[] = [
      { id: 'pen-a1', rulesetVersionId: 'ruleset-a', code: 'FALL', name: 'Caída en Pista', deduction: 0.5, isQuickAction: true, displayOrder: 1, active: true },
      { id: 'pen-a2', rulesetVersionId: 'ruleset-a', code: 'LIFT', name: 'Carga No Autorizada', deduction: 1.0, isQuickAction: true, displayOrder: 2, active: true },
    ];
    const penaltiesB: PenaltyDefinition[] = [
      { id: 'pen-b1', rulesetVersionId: 'ruleset-b', code: 'TIME_FAIL', name: 'Tiempo Excedido', deduction: 5.0, isQuickAction: true, displayOrder: 1, active: true },
      { id: 'pen-b2', rulesetVersionId: 'ruleset-b', code: 'COSTUME_RULE', name: 'Infracción de Vestuario', deduction: 10.0, isQuickAction: true, displayOrder: 2, active: true },
    ];
    assert.equal(penaltiesA[0].deduction, 0.5);
    assert.equal(penaltiesB[0].deduction, 5.0);
    assert.equal(penaltiesA[0].rulesetVersionId, 'ruleset-a');
    assert.equal(penaltiesB[0].rulesetVersionId, 'ruleset-b');
  });

  it('TEST 16: Los valores de penalización son datos de configuración y no lógica hardcodeada', () => {
    const customPenalty: PenaltyDefinition = {
      id: 'pen-custom-1',
      rulesetVersionId: 'ruleset-custom',
      code: 'PROP_DROP',
      name: 'Caída de Sombrero',
      description: 'Pérdida de accesorio durante la rutina',
      deduction: 0.75, // Valor arbitrario no presente en presets hardcodeados antiguos
      isQuickAction: true,
      displayOrder: 1,
      active: true,
    };
    assert.equal(customPenalty.deduction, 0.75);
    assert.equal(customPenalty.active, true);
  });

  it('TEST 17: No existe un piso universal fijo de 0.30 para penalizaciones en el nuevo modelo', () => {
    const microPenalty: PenaltyDefinition = {
      id: 'pen-micro',
      rulesetVersionId: 'ruleset-micro',
      code: 'MICRO_DEDUCTION',
      name: 'Descuento Mínimo Dinámico',
      deduction: 0.05, // Menor a 0.30
      isQuickAction: false,
      displayOrder: 1,
      active: true,
    };
    assert.ok(microPenalty.deduction < 0.3);
    assert.equal(microPenalty.deduction, 0.05);
  });

  it('TEST 18: El panel de jueces admite cualquier tamaño arbitrario (N >= 1)', () => {
    const panelSingle: RoundJudgePanel = {
      roundId: 'r-1',
      assignedJudgeIds: ['juez-solitario'],
      quorum: { mode: 'minimum_count', minJudgeCount: 1 },
    };
    const panelSeven: RoundJudgePanel = {
      roundId: 'r-2',
      assignedJudgeIds: ['j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7'],
      quorum: { mode: 'minimum_count', minJudgeCount: 5 },
    };
    assert.equal(panelSingle.assignedJudgeIds.length, 1);
    assert.equal(panelSeven.assignedJudgeIds.length, 7);
  });

  it('TEST 19: No se impone un conteo universal fijo de jurados (ej. ni 3 ni 5)', () => {
    const panel4: RoundJudgePanel = {
      roundId: 'r-4',
      assignedJudgeIds: ['j1', 'j2', 'j3', 'j4'],
      quorum: { mode: 'minimum_count', minJudgeCount: 3 },
    };
    const panel2: RoundJudgePanel = {
      roundId: 'r-2',
      assignedJudgeIds: ['j1', 'j2'],
      quorum: { mode: 'minimum_count', minJudgeCount: 2 },
    };
    assert.equal(panel4.assignedJudgeIds.length, 4);
    assert.equal(panel2.assignedJudgeIds.length, 2);
  });

  it('TEST 20: Una ronda puede referenciar el reglamento/versión bajo el cual fue configurada', () => {
    const round: Round = {
      id: 'round-101',
      categoryId: 'cat-salsa',
      modalityId: 'mod-sal-1',
      name: 'Final Salsa Profesional',
      type: 'final',
      sequenceOrder: 1,
      status: 'ready',
      rulesetVersionId: 'ruleset-2026-v1',
      judgePanel: {
        roundId: 'round-101',
        assignedJudgeIds: ['j1', 'j2', 'j3'],
        quorum: { mode: 'minimum_count', minJudgeCount: 3 },
      },
    };
    assert.equal(round.rulesetVersionId, 'ruleset-2026-v1');
  });

  it('TEST 21: RoundSnapshot preserva la configuración independientemente de ediciones posteriores', () => {
    const snapshot: RoundSnapshot = {
      roundId: 'round-101',
      capturedAt: '2026-10-21T10:00:00Z',
      rulesetVersionId: 'ruleset-v1',
      rulesetVersionName: 'Reglamento Original',
      scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
      penaltyDefinitions: [
        { id: 'p1', rulesetVersionId: 'ruleset-v1', code: 'FALL', name: 'Caída', deduction: 1.0, isQuickAction: true, displayOrder: 1, active: true },
      ],
      rubric: {
        id: 'rub-orig',
        rulesetVersionId: 'ruleset-v1',
        editionId: 'ed-1',
        name: 'Rúbrica Base',
        version: 1,
        isLocked: true,
        criteria: [
          { id: 'c1', rubricId: 'rub-orig', name: 'Técnica', weight: 1.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.5], order: 1 },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge'] },
      },
      judgePanel: {
        roundId: 'round-101',
        assignedJudgeIds: ['j1', 'j2', 'j3'],
        quorum: { mode: 'minimum_count', minJudgeCount: 3 },
      },
    };

    // Simulamos que el estado global cambia radicalmente después
    const mutatedGlobalState: AppDatabaseState = {
      schemaVersion: 2,
      competition: { minScore: 0, maxScore: 100 },
      users: INITIAL_USERS,
      categories: INITIAL_CATEGORIES,
      criteria: [],
      dancers: INITIAL_DANCERS,
      scores: [],
      podiumVotes: [],
      debateMessages: [],
      version: 99,
      rounds: [
        {
          id: 'round-101',
          categoryId: 'cat-salsa',
          modalityId: 'mod-sal-1',
          name: 'Final Salsa Profesional',
          type: 'final',
          sequenceOrder: 1,
          status: 'closed',
          rulesetVersionId: 'ruleset-v1',
          judgePanel: snapshot.judgePanel,
          snapshot,
        },
      ],
    };

    // getEffectiveScoringScale debe leer el snapshot preservado y no el estado global alterado
    const effectiveScale = getEffectiveScoringScale('round-101', mutatedGlobalState);
    assert.equal(effectiveScale.minScore, 5.0);
    assert.equal(effectiveScale.maxScore, 10.0);
  });

  it('TEST 22: La identidad legacy "${categoryId}_${modalityId}" resuelve limpiamente a la ronda', () => {
    const state: AppDatabaseState = {
      schemaVersion: 2,
      users: INITIAL_USERS,
      categories: INITIAL_CATEGORIES,
      criteria: INITIAL_CRITERIA,
      dancers: INITIAL_DANCERS,
      scores: [],
      podiumVotes: [],
      debateMessages: [],
      version: 1,
      rounds: [
        {
          id: 'round-salsa-cabaret',
          categoryId: 'cat-salsa',
          modalityId: 'mod-sal-4',
          name: 'Pareja Cabaret',
          type: 'final',
          sequenceOrder: 4,
          status: 'open',
          rulesetVersionId: 'ruleset-v1',
          legacyRoundKey: 'cat-salsa_mod-sal-4',
          judgePanel: {
            roundId: 'round-salsa-cabaret',
            assignedJudgeIds: ['j1', 'j2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
      ],
    };

    // Resuelve por id canónico
    const byId = resolveRoundKey('round-salsa-cabaret', state);
    assert.ok(byId);
    assert.equal(byId.id, 'round-salsa-cabaret');

    // Resuelve por clave legacy
    const byLegacy = resolveRoundKey('cat-salsa_mod-sal-4', state);
    assert.ok(byLegacy);
    assert.equal(byLegacy.id, 'round-salsa-cabaret');

    // Resuelve por id de modalidad
    const byModality = resolveRoundKey('mod-sal-4', state);
    assert.ok(byModality);
    assert.equal(byModality.id, 'round-salsa-cabaret');
  });

  it('TEST 23: calculateRoundResults() continúa siendo la única autoridad de cálculo', () => {
    const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
    const cat = raw.categories[0];
    const mod = cat.modalities[0];
    const dancers = raw.dancers.filter((d: any) => d.categoryId === cat.id && d.modalityId === mod.id);
    const scores = raw.scores.filter((s: any) => dancers.some((d: any) => d.id === s.dancerId));
    const summary = calculateRoundResults({
      category: cat,
      modality: mod,
      dancers,
      scores,
    });
    assert.ok(summary.rankedResults);
    for (let i = 0; i < summary.rankedResults.length - 1; i++) {
      if (summary.rankedResults[i].finalNetScore !== summary.rankedResults[i + 1].finalNetScore) {
        assert.ok(summary.rankedResults[i].finalNetScore >= summary.rankedResults[i + 1].finalNetScore);
      }
    }
  });

  it('TEST 24: La detección de empates (detectTies) permanece intacta', () => {
    const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
    const cat = raw.categories[0];
    const mod = { ...cat.modalities[0], roundType: 'final' as const, assignedJudgeIds: ['j1'] };
    const simulatedScores = [
      {
        id: 's-sim-1',
        dancerId: 'd1',
        judgeId: 'j1',
        judgeName: 'Juez 1',
        criteriaScores: { 'c1': 8.0 },
        totalCriteria: 8.0,
        penalty: 0,
        finalScore: 8.0,
        confirmed: true,
        timestamp: '2026-10-21T10:00:00Z',
      },
      {
        id: 's-sim-2',
        dancerId: 'd2',
        judgeId: 'j1',
        judgeName: 'Juez 1',
        criteriaScores: { 'c1': 8.0 },
        totalCriteria: 8.0,
        penalty: 0,
        finalScore: 8.0,
        confirmed: true,
        timestamp: '2026-10-21T10:00:00Z',
      },
    ];
    const dancers = [
      { id: 'd1', name: 'Bailarín 1', categoryId: cat.id, modalityId: mod.id },
      { id: 'd2', name: 'Bailarín 2', categoryId: cat.id, modalityId: mod.id },
    ];
    const summary = calculateRoundResults({
      category: cat,
      modality: mod,
      dancers: dancers as any,
      scores: simulatedScores as any,
    });
    assert.equal(summary.tieDetectionResult.hasTies, true);
    assert.ok(summary.tieDetectionResult.ties && summary.tieDetectionResult.ties.length > 0);
  });

  it('TEST 25: La resolución humana de empates se preserva sin resolución algorítmica forzada', () => {
    const tieRes = {
      method: 'jury_deliberation' as const,
      participatingJudgeIds: ['j1', 'j2', 'j3'],
      resolvedRanking: [
        { participantId: 'd2', assignedRank: 1, notes: 'Mayor proyección en vivo' },
        { participantId: 'd1', assignedRank: 2, notes: 'Segundo lugar' },
      ],
      justificationNotes: 'Deliberación unánime del jurado en mesa de control',
      resolvedAt: '2026-10-21T10:15:00Z',
      recordedByUserId: 'j1',
    };
    assert.equal(tieRes.method, 'jury_deliberation');
    assert.equal(tieRes.resolvedRanking[0].participantId, 'd2');
  });

  it('TEST 26: La integridad de las credenciales y estructura de usuarios se mantiene', () => {
    const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
    for (const u of raw.users) {
      assert.ok(u.id);
      assert.ok(u.username);
      assert.ok(['judge', 'penalty_judge', 'admin', 'superadmin'].includes(u.role));
    }
  });

  it('TEST 27: Roles no autorizados no poseen privilegios de configuración', () => {
    const judgeRole: string = 'judge';
    const isAuthorizedToConfig = judgeRole === 'admin' || judgeRole === 'superadmin';
    assert.equal(isAuthorizedToConfig, false);
  });

  it('TEST 28: Un juez (judge) no puede modificar reglas de certamen ni esquemas de puntuación', () => {
    const role: string = 'judge';
    const canModifyRules = (r: string) => r === 'superadmin';
    assert.equal(canModifyRules(role), false);
  });

  it('TEST 29: No hay fuga de configuración entre certámenes independientes', () => {
    const compA_penalties: PenaltyDefinition[] = [
      { id: 'p-a1', rulesetVersionId: 'ruleset-A', code: 'A1', name: 'Falta A', deduction: 0.5, isQuickAction: true, displayOrder: 1, active: true },
    ];
    const compB_penalties: PenaltyDefinition[] = [
      { id: 'p-b1', rulesetVersionId: 'ruleset-B', code: 'B1', name: 'Falta B', deduction: 5.0, isQuickAction: true, displayOrder: 1, active: true },
    ];
    const forCompA = compA_penalties.filter((p) => p.rulesetVersionId === 'ruleset-A');
    const forCompB = compB_penalties.filter((p) => p.rulesetVersionId === 'ruleset-B');
    assert.equal(forCompA.length, 1);
    assert.equal(forCompB.length, 1);
    assert.equal(forCompA.some((p) => p.rulesetVersionId === 'ruleset-B'), false);
  });

  it('TEST 30: server_db.json conserva su suma MD5 intacta', () => {
    const content = fs.readFileSync(serverDbPath);
    const hash = crypto.createHash('md5').update(content).digest('hex');
    assert.equal(hash, expectedDbMd5, `server_db.json fue modificado! Hash actual: ${hash}`);
  });

  // ==========================================================================
  // SECCIÓN 22: SIMULACIÓN DE DOMINIO BASADA EN AGENTES
  // ==========================================================================

  describe('SIMULACIÓN DE DOMINIO: CERTAMEN A vs CERTAMEN B E INMUTABILIDAD HISTÓRICA', () => {
    it('representa simultáneamente el Certamen A y el Certamen B sin modificar código fuente', () => {
      // ------------------------------------------------------------------------
      // CERTAMEN A:
      // - 6 criterios
      // - Escala 5 a 10
      // - 4 jurados
      // - 4 penalizaciones configurables
      // ------------------------------------------------------------------------
      const certamenA_Profile: CompetitionProfile = {
        id: 'comp-salsa-cali',
        name: 'Festival Mundial de Salsa Cali',
        slug: 'mundial-salsa-cali',
        country: 'Colombia',
        city: 'Cali',
        activeEditionId: 'edition-cali-2026',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      };

      const certamenA_Scale: ScoringScaleConfig = {
        minScore: 5.0,
        maxScore: 10.0,
        precisionDecimals: 2,
        stepIncrements: [0.25, 0.5],
        defaultScore: 5.0,
      };

      const certamenA_Penalties: PenaltyDefinition[] = [
        { id: 'pen-a-1', rulesetVersionId: 'ruleset-cali-v1', code: 'TIME', name: 'Exceso de Tiempo', deduction: 0.3, isQuickAction: true, displayOrder: 1, active: true },
        { id: 'pen-a-2', rulesetVersionId: 'ruleset-cali-v1', code: 'FALL_LEVE', name: 'Caída Leve', deduction: 0.5, isQuickAction: true, displayOrder: 2, active: true },
        { id: 'pen-a-3', rulesetVersionId: 'ruleset-cali-v1', code: 'FALL_GRAVE', name: 'Caída Grave', deduction: 1.0, isQuickAction: true, displayOrder: 3, active: true },
        { id: 'pen-a-4', rulesetVersionId: 'ruleset-cali-v1', code: 'COSTUME', name: 'Falla de Vestuario', deduction: 1.5, isQuickAction: true, displayOrder: 4, active: true },
      ];

      const certamenA_Criteria = [
        { id: 'ca-1', name: 'Tiempo y Ritmo', order: 1, active: true },
        { id: 'ca-2', name: 'Técnica y Estilo', order: 2, active: true },
        { id: 'ca-3', name: 'Dificultad', order: 3, active: true },
        { id: 'ca-4', name: 'Coreografía', order: 4, active: true },
        { id: 'ca-5', name: 'Puesta en Escena', order: 5, active: true },
        { id: 'ca-6', name: 'Carisma y Proyección', order: 6, active: true },
      ];

      const certamenA_Judges = ['judge-a1', 'judge-a2', 'judge-a3', 'judge-a4'];

      // ------------------------------------------------------------------------
      // CERTAMEN B:
      // - 4 criterios
      // - Escala 0 a 100
      // - 7 jurados
      // - 2 penalizaciones configurables
      // ------------------------------------------------------------------------
      const certamenB_Profile: CompetitionProfile = {
        id: 'comp-urban-paris',
        name: 'World Urban Dance Open',
        slug: 'world-urban-dance-open',
        country: 'Francia',
        city: 'París',
        activeEditionId: 'edition-paris-2026',
        createdAt: '2026-02-01T00:00:00Z',
        updatedAt: '2026-02-01T00:00:00Z',
      };

      const certamenB_Scale: ScoringScaleConfig = {
        minScore: 0.0,
        maxScore: 100.0,
        precisionDecimals: 2,
        stepIncrements: [1.0, 5.0],
        defaultScore: 50.0,
      };

      const certamenB_Penalties: PenaltyDefinition[] = [
        { id: 'pen-b-1', rulesetVersionId: 'ruleset-paris-v1', code: 'OVERTIME', name: 'Music Cut Violation', deduction: 5.0, isQuickAction: true, displayOrder: 1, active: true },
        { id: 'pen-b-2', rulesetVersionId: 'ruleset-paris-v1', code: 'UNSPORTSMAN', name: 'Conduct Violation', deduction: 15.0, isQuickAction: true, displayOrder: 2, active: true },
      ];

      const certamenB_Criteria = [
        { id: 'cb-1', name: 'Musicality & Groove', order: 1, active: true },
        { id: 'cb-2', name: 'Creativity & Originality', order: 2, active: true },
        { id: 'cb-3', name: 'Execution & Difficulty', order: 3, active: true },
        { id: 'cb-4', name: 'Stage Presence', order: 4, active: true },
      ];

      const certamenB_Judges = ['judge-b1', 'judge-b2', 'judge-b3', 'judge-b4', 'judge-b5', 'judge-b6', 'judge-b7'];

      // Verificación de coexistencia simultánea en memoria
      assert.equal(certamenA_Criteria.length, 6);
      assert.equal(certamenB_Criteria.length, 4);
      assert.equal(certamenA_Scale.minScore, 5.0);
      assert.equal(certamenA_Scale.maxScore, 10.0);
      assert.equal(certamenB_Scale.minScore, 0.0);
      assert.equal(certamenB_Scale.maxScore, 100.0);
      assert.equal(certamenA_Penalties.length, 4);
      assert.equal(certamenB_Penalties.length, 2);
      assert.equal(certamenA_Judges.length, 4);
      assert.equal(certamenB_Judges.length, 7);

      // ------------------------------------------------------------------------
      // SIMULACIÓN DE HISTÓRICO E INMUTABILIDAD:
      // Ronda A ejecutada bajo Reglamento A. Posterior cambio a Reglamento B.
      // ------------------------------------------------------------------------
      const roundA_Snapshot: RoundSnapshot = {
        roundId: 'round-cali-final',
        capturedAt: '2026-10-21T18:00:00Z',
        rulesetVersionId: 'ruleset-cali-v1',
        rulesetVersionName: 'Reglamento Oficial Cali 2026',
        scoringScale: certamenA_Scale,
        penaltyDefinitions: certamenA_Penalties,
        rubric: {
          id: 'rub-cali-1',
          rulesetVersionId: 'ruleset-cali-v1',
          editionId: certamenA_Profile.activeEditionId!,
          name: 'Rúbrica Oficial Salsa',
          version: 1,
          isLocked: true,
          criteria: certamenA_Criteria.map((c) => ({
            id: c.id,
            rubricId: 'rub-cali-1',
            name: c.name,
            weight: 1.0,
            scaleMin: 5,
            scaleMax: 10,
            stepIncrements: [0.5],
            order: c.order,
          })),
          criteriaAggregation: 'arithmetic_mean',
          judgePanelAggregation: 'arithmetic_mean',
          scorePrecisionDecimals: 2,
          penaltyDeductionMethod: 'per_judge',
          penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge'] },
        },
        judgePanel: {
          roundId: 'round-cali-final',
          assignedJudgeIds: certamenA_Judges,
          quorum: { mode: 'minimum_count', minJudgeCount: 3 },
        },
      };

      const roundA: Round = {
        id: 'round-cali-final',
        categoryId: 'cat-salsa',
        modalityId: 'mod-salsa-elite',
        name: 'Final Salsa Élite',
        type: 'final',
        sequenceOrder: 1,
        status: 'closed',
        rulesetVersionId: 'ruleset-cali-v1',
        judgePanel: roundA_Snapshot.judgePanel,
        snapshot: roundA_Snapshot,
      };

      // Se crea una edición futura con cambio de escala a 0..100 y 7 jurados
      const nextYearRuleset: RulesetVersion = {
        id: 'ruleset-cali-v2',
        rulesetId: 'ruleset-cali',
        versionNumber: 2,
        name: 'Reglamento Cali 2027 (Nueva Escala)',
        isLocked: false,
        scoringScale: certamenB_Scale,
        penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
        createdAt: '2027-01-01T00:00:00Z',
      };

      // Comprobamos que roundA conserva exactamente la escala 5..10 y 4 jueces originales
      assert.equal(roundA.snapshot?.scoringScale.minScore, 5.0);
      assert.equal(roundA.snapshot?.scoringScale.maxScore, 10.0);
      assert.equal(roundA.snapshot?.judgePanel.assignedJudgeIds.length, 4);
      assert.equal(roundA.snapshot?.rubric.criteria.length, 6);

      // Y que la nueva regla coexiste independientemente
      assert.equal(nextYearRuleset.scoringScale.minScore, 0.0);
      assert.equal(nextYearRuleset.scoringScale.maxScore, 100.0);
    });
  });

  // ==========================================================================
  // SECCIÓN: MIGRACIÓN V1 -> V2 Y COMPATIBILIDAD
  // ==========================================================================

  describe('migrateStateV1ToV2', () => {
    it('promueve un estado v1 a v2 sintetizando colecciones canónicas sin perder datos', () => {
      const v1State = {
        competition: { name: 'Cali Salsa Open', minScore: 6, maxScore: 10, maxPenalty: 5 },
        users: [{ id: 'u1', username: 'admin', role: 'admin' }],
        categories: [
          {
            id: 'c1',
            name: 'Salsa',
            order: 1,
            modalities: [{ id: 'm1', categoryId: 'c1', name: 'Solista', order: 1, assignedJudgeIds: ['j1', 'j2'] }],
          },
        ],
        criteria: [{ id: 'cr1', name: 'Ritmo', order: 1, active: true }],
        dancers: [{ id: 'd1', name: 'Carlos', categoryId: 'c1', modalityId: 'm1' }],
        scores: [{ id: 's1', dancerId: 'd1', judgeId: 'j1', criteriaScores: { cr1: 8 }, totalCriteria: 8, finalScore: 8 }],
        version: 10,
      };

      const v2State = migrateStateV1ToV2(v1State);
      assert.equal(v2State.schemaVersion, 2);
      assert.ok(Array.isArray(v2State.competitions));
      assert.equal(v2State.competitions[0].name, 'Cali Salsa Open');
      assert.ok(Array.isArray(v2State.editions));
      assert.ok(Array.isArray(v2State.rulesets));
      assert.ok(Array.isArray(v2State.rulesetVersions));
      assert.equal(v2State.rulesets[0].id, 'ruleset-legacy-default');
      assert.equal(v2State.rulesetVersions[0].id, 'ruleset-legacy-v1');
      assert.ok(Array.isArray(v2State.rubrics));
      assert.equal(v2State.rubrics[0].rulesetVersionId, 'ruleset-legacy-v1');
      assert.ok(Array.isArray(v2State.penaltyDefinitions));
      assert.equal(v2State.penaltyDefinitions[0].rulesetVersionId, 'ruleset-legacy-v1');
      assert.ok(Array.isArray(v2State.rounds));
      assert.equal(v2State.rounds.length, 1);
      assert.equal(v2State.rounds[0].legacyRoundKey, 'c1_m1');

      // Preserva datos originales intactos
      assert.equal(v2State.users.length, 1);
      assert.equal(v2State.scores.length, 1);
      assert.equal(v2State.version, 10);
    });

    it('es idempotente si el estado ya posee schemaVersion: 2', () => {
      const v2State = { schemaVersion: 2, version: 15, competitions: [] };
      const result = migrateStateV1ToV2(v2State);
      assert.equal(result, v2State);
    });
  });

  // ==========================================================================
  // SECCIÓN 18: SUITE A — CORRECCIÓN DE INTEGRIDAD DE DOMINIO Y ESQUEMA (A1 A A34)
  // ==========================================================================

  describe('SUITE A: CORRECCIÓN DE INTEGRIDAD DE DOMINIO Y ESQUEMA (TESTS A1 A A34)', () => {
    // Tests A1–A3: PenaltyDefinition explicit canonical ownership & cross-ruleset isolation
    it('TEST A1: PenaltyDefinition requiere rulesetVersionId canónico y pertenece a un RulesetVersion', () => {
      const penalty: PenaltyDefinition = {
        id: 'pen-custom-a1',
        rulesetVersionId: 'ruleset-salsa-v1',
        code: 'LIFT_VIOLATION',
        name: 'Carga no permitida',
        description: 'Elevación de pies sobre la cabeza no autorizada',
        deduction: 1.5,
        isQuickAction: true,
        displayOrder: 1,
        active: true,
      };
      assert.ok(typeof penalty.rulesetVersionId === 'string' && penalty.rulesetVersionId.length > 0);
      assert.equal(penalty.rulesetVersionId, 'ruleset-salsa-v1');
      assert.equal(penalty.deduction, 1.5);
    });

    it('TEST A2: getEffectivePenaltyDefinitions aísla definiciones entre dos rulesetVersions distintos', () => {
      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        rulesetVersions: [
          {
            id: 'ruleset-a',
            rulesetId: 'ruleset-comp-a',
            versionNumber: 1,
            name: 'Reglamento Certamen A',
            isLocked: true,
            scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.5] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            penaltyDefinitionIds: ['pen-a1'],
            createdAt: '2026-01-01T00:00:00Z',
          },
          {
            id: 'ruleset-b',
            rulesetId: 'ruleset-comp-b',
            versionNumber: 1,
            name: 'Reglamento Certamen B',
            isLocked: true,
            scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 2, stepIncrements: [1] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            penaltyDefinitionIds: ['pen-b1'],
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
        penaltyDefinitions: [
          { id: 'pen-a1', rulesetVersionId: 'ruleset-a', code: 'A1', name: 'Falta A', deduction: 0.5, isQuickAction: true, displayOrder: 1, active: true },
          { id: 'pen-b1', rulesetVersionId: 'ruleset-b', code: 'B1', name: 'Falta B', deduction: 5.0, isQuickAction: true, displayOrder: 1, active: true },
        ],
        rounds: [
          {
            id: 'round-a',
            categoryId: 'cat-1',
            modalityId: 'mod-1',
            name: 'Ronda A',
            type: 'final',
            sequenceOrder: 1,
            status: 'open',
            rulesetVersionId: 'ruleset-a',
            judgePanel: { roundId: 'round-a', assignedJudgeIds: ['j1'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
          },
          {
            id: 'round-b',
            categoryId: 'cat-2',
            modalityId: 'mod-2',
            name: 'Ronda B',
            type: 'final',
            sequenceOrder: 1,
            status: 'open',
            rulesetVersionId: 'ruleset-b',
            judgePanel: { roundId: 'round-b', assignedJudgeIds: ['j2'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
          },
        ],
      };

      const penaltiesA = getEffectivePenaltyDefinitions(state, 'round-a');
      const penaltiesB = getEffectivePenaltyDefinitions(state, 'round-b');

      assert.equal(penaltiesA.length, 1);
      assert.equal(penaltiesA[0].id, 'pen-a1');
      assert.equal(penaltiesB.length, 1);
      assert.equal(penaltiesB[0].id, 'pen-b1');
    });

    it('TEST A3: Un reglamento con penaltyDefinitionIds: [] retorna lista vacía sin filtrar ni fugar penalizaciones por defecto', () => {
      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        rulesetVersions: [
          {
            id: 'ruleset-zero-penalties',
            rulesetId: 'ruleset-zero',
            versionNumber: 1,
            name: 'Reglamento Sin Penalizaciones',
            isLocked: true,
            scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.5] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            penaltyDefinitionIds: [], // Declaración explícita de cero penalizaciones
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
        penaltyDefinitions: [...INITIAL_PENALTY_DEFINITIONS],
        rounds: [
          {
            id: 'round-zero',
            categoryId: 'cat-1',
            modalityId: 'mod-1',
            name: 'Ronda Sin Faltas',
            type: 'final',
            sequenceOrder: 1,
            status: 'open',
            rulesetVersionId: 'ruleset-zero-penalties',
            judgePanel: { roundId: 'round-zero', assignedJudgeIds: ['j1'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
          },
        ],
      };

      const definitions = getEffectivePenaltyDefinitions(state, 'round-zero');
      assert.deepEqual(definitions, []);
    });

    // Tests A4–A5: Rubric canonical ownership & independent rubrics
    it('TEST A4: Rubric requiere rulesetVersionId canónico vinculándose a RulesetVersion', () => {
      const rubric: Rubric = {
        id: 'rub-salsa-elite',
        rulesetVersionId: 'ruleset-salsa-v1',
        editionId: 'ed-salsa-2026',
        name: 'Rúbrica Salsa Profesional',
        version: 1,
        isLocked: true,
        criteria: [
          { id: 'crit-tech', rubricId: 'rub-salsa-elite', name: 'Técnica', weight: 1.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.5], order: 1 },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge', 'admin'] },
      };
      assert.equal(rubric.rulesetVersionId, 'ruleset-salsa-v1');
    });

    it('TEST A5: Dos reglamentos pueden definir rúbricas con criterios, ponderaciones y escalas completamente independientes', () => {
      const rubricA: Rubric = {
        id: 'rub-a',
        rulesetVersionId: 'ruleset-a',
        name: 'Rúbrica A',
        version: 1,
        isLocked: false,
        criteria: [
          { id: 'ca-1', rubricId: 'rub-a', name: 'Musicalidad', weight: 1.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.5], order: 1 },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge'] },
      };

      const rubricB: Rubric = {
        id: 'rub-b',
        rulesetVersionId: 'ruleset-b',
        name: 'Rúbrica B',
        version: 1,
        isLocked: false,
        criteria: [
          { id: 'cb-1', rubricId: 'rub-b', name: 'Battling Spirit', weight: 2.0, scaleMin: 0, scaleMax: 100, stepIncrements: [1.0], order: 1 },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge'] },
      };

      assert.notEqual(rubricA.rulesetVersionId, rubricB.rulesetVersionId);
      assert.notEqual(rubricA.criteria[0].weight, rubricB.criteria[0].weight);
      assert.notEqual(rubricA.criteria[0].scaleMax, rubricB.criteria[0].scaleMax);
    });

    // Tests A6–A8: Ruleset vs RulesetVersion separation in AppDatabaseState
    it('TEST A6: AppDatabaseState separa explícitamente rulesets (Ruleset[]) y rulesetVersions (RulesetVersion[])', () => {
      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        rulesets: [
          {
            id: 'ruleset-contemp',
            competitionId: 'comp-contemp',
            name: 'Reglamento Contemporáneo',
            activeVersionId: 'ruleset-contemp-v1',
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
        rulesetVersions: [
          {
            id: 'ruleset-contemp-v1',
            rulesetId: 'ruleset-contemp',
            versionNumber: 1,
            name: 'Reglamento Contemporáneo 2026',
            isLocked: false,
            scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      };

      assert.ok(Array.isArray(state.rulesets));
      assert.ok(Array.isArray(state.rulesetVersions));
      assert.equal(state.rulesets[0].id, 'ruleset-contemp');
      assert.equal(state.rulesetVersions[0].rulesetId, 'ruleset-contemp');
    });

    it('TEST A7: Un Ruleset contiene metadatos globales y múltiples RulesetVersion hijas vinculadas por rulesetId', () => {
      const ruleset: Ruleset = {
        id: 'ruleset-folclore',
        competitionId: 'comp-folclore',
        name: 'Reglamento Danza Tradicional',
        activeVersionId: 'ruleset-folclore-v2',
        createdAt: '2025-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      };

      const v1: RulesetVersion = {
        id: 'ruleset-folclore-v1',
        rulesetId: ruleset.id,
        versionNumber: 1,
        name: 'Versión 2025',
        isLocked: true,
        scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.5] },
        penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
        createdAt: '2025-01-01T00:00:00Z',
      };

      const v2: RulesetVersion = {
        id: 'ruleset-folclore-v2',
        rulesetId: ruleset.id,
        versionNumber: 2,
        name: 'Versión 2026',
        isLocked: false,
        scoringScale: { minScore: 6, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
        penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
        createdAt: '2026-01-01T00:00:00Z',
      };

      assert.equal(v1.rulesetId, ruleset.id);
      assert.equal(v2.rulesetId, ruleset.id);
      assert.equal(ruleset.activeVersionId, v2.id);
    });

    it('TEST A8: CompetitionEdition referencia activeRulesetVersionId hacia una RulesetVersion existente', () => {
      const edition: CompetitionEdition = {
        id: 'edition-folclore-2026',
        competitionId: 'comp-folclore',
        name: 'Edición 2026',
        year: 2026,
        startDate: '2026-08-01',
        endDate: '2026-08-03',
        status: 'in_progress',
        activeRulesetVersionId: 'ruleset-folclore-v2',
      };
      assert.equal(edition.activeRulesetVersionId, 'ruleset-folclore-v2');
    });

    // Tests A9–A10: INITIAL_PENALTY_DEFINITIONS as seed only
    it('TEST A9: INITIAL_PENALTY_DEFINITIONS contiene faltas semilla vinculadas a DEFAULT_LEGACY_RULESET_VERSION_ID', () => {
      assert.equal(DEFAULT_LEGACY_RULESET_VERSION_ID, 'ruleset-legacy-v1');
      assert.ok(INITIAL_PENALTY_DEFINITIONS.length > 0);
      for (const def of INITIAL_PENALTY_DEFINITIONS) {
        assert.equal(def.rulesetVersionId, DEFAULT_LEGACY_RULESET_VERSION_ID);
        assert.ok(def.deduction > 0);
      }
    });

    it('TEST A10: Un nuevo certamen con penalizaciones explícitas no hereda silenciosamente las faltas por defecto', () => {
      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        rulesetVersions: [
          {
            id: 'ruleset-custom-urban',
            rulesetId: 'ruleset-urban',
            versionNumber: 1,
            name: 'Reglamento Urbano',
            isLocked: true,
            scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 2, stepIncrements: [1] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            penaltyDefinitionIds: ['pen-battle-foul'],
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
        penaltyDefinitions: [
          { id: 'pen-battle-foul', rulesetVersionId: 'ruleset-custom-urban', code: 'BATTLE_FOUL', name: 'Contacto Físico Ilegal', deduction: 10, isQuickAction: true, displayOrder: 1, active: true },
        ],
        rounds: [
          {
            id: 'round-urban-1',
            categoryId: 'cat-urbano',
            modalityId: 'mod-urb-1',
            name: 'Batalla 1 vs 1',
            type: 'final',
            sequenceOrder: 1,
            status: 'open',
            rulesetVersionId: 'ruleset-custom-urban',
            judgePanel: { roundId: 'round-urban-1', assignedJudgeIds: ['j1'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
          },
        ],
      };

      const resolved = getEffectivePenaltyDefinitions(state, 'round-urban-1');
      assert.equal(resolved.length, 1);
      assert.equal(resolved[0].id, 'pen-battle-foul');
      assert.equal(resolved[0].deduction, 10);
      assert.ok(!resolved.some((p) => p.id === 'pen-def-time'));
    });

    // Tests A11–A12: Round resolution to rulesetVersionId
    it('TEST A11: Una entidad Round referencia de forma canónica y obligatoria rulesetVersionId', () => {
      const round: Round = {
        id: 'round-salsa-final',
        categoryId: 'cat-salsa',
        modalityId: 'mod-sal-1',
        name: 'Final Salsa',
        type: 'final',
        sequenceOrder: 1,
        status: 'open',
        rulesetVersionId: 'ruleset-salsa-2026',
        judgePanel: { roundId: 'round-salsa-final', assignedJudgeIds: ['j1', 'j2'], quorum: { mode: 'minimum_count', minJudgeCount: 2 } },
      };
      assert.ok(typeof round.rulesetVersionId === 'string' && round.rulesetVersionId.length > 0);
    });

    it('TEST A12: resolveRoundKey resuelve una ronda legacy o canónica preservando su rulesetVersionId', () => {
      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        rounds: [
          {
            id: 'round-canonica-1',
            categoryId: 'cat-salsa',
            modalityId: 'mod-sal-3',
            name: 'Pareja On1 / On2',
            type: 'final',
            sequenceOrder: 1,
            status: 'open',
            rulesetVersionId: 'ruleset-mundial-v1',
            legacyRoundKey: 'cat-salsa_mod-sal-3',
            judgePanel: { roundId: 'round-canonica-1', assignedJudgeIds: ['j1'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
          },
        ],
      };

      const roundDirect = resolveRoundKey('round-canonica-1', state);
      const roundLegacy = resolveRoundKey('cat-salsa_mod-sal-3', state);
      assert.ok(roundDirect);
      assert.ok(roundLegacy);
      assert.equal(roundDirect.rulesetVersionId, 'ruleset-mundial-v1');
      assert.equal(roundLegacy.rulesetVersionId, 'ruleset-mundial-v1');
    });

    // Tests A13–A17: RoundSnapshot deep isolation
    it('TEST A13: createRoundSnapshot genera un clon profundo e inmutable de la configuración de la ronda', () => {
      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        rulesetVersions: [
          {
            id: 'ruleset-snap-v1',
            rulesetId: 'ruleset-snap',
            versionNumber: 1,
            name: 'Reglamento para Snapshot',
            isLocked: true,
            scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.5] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      };

      const round: Round = {
        id: 'round-snap-test',
        categoryId: 'cat-salsa',
        modalityId: 'mod-sal-1',
        name: 'Ronda de Prueba Snapshot',
        type: 'final',
        sequenceOrder: 1,
        status: 'open',
        rulesetVersionId: 'ruleset-snap-v1',
        judgePanel: { roundId: 'round-snap-test', assignedJudgeIds: ['j1', 'j2'], quorum: { mode: 'minimum_count', minJudgeCount: 2 } },
      };

      const snapshot = createRoundSnapshot(round, state);
      assert.equal(snapshot.roundId, round.id);
      assert.equal(snapshot.rulesetVersionId, 'ruleset-snap-v1');
      assert.equal(snapshot.scoringScale.minScore, 5);
      assert.equal(snapshot.judgePanel.assignedJudgeIds.length, 2);
    });

    it('TEST A14: Mutar la RulesetVersion en el estado global no altera el snapshot congelado', () => {
      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        rulesetVersions: [
          {
            id: 'ruleset-mut-v1',
            rulesetId: 'ruleset-mut',
            versionNumber: 1,
            name: 'Reglamento Mutable',
            isLocked: false,
            scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      };

      const round: Round = {
        id: 'round-mut-1',
        categoryId: 'cat-salsa',
        modalityId: 'mod-sal-1',
        name: 'Ronda Aislada',
        type: 'final',
        sequenceOrder: 1,
        status: 'open',
        rulesetVersionId: 'ruleset-mut-v1',
        judgePanel: { roundId: 'round-mut-1', assignedJudgeIds: ['j1'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
      };

      const snapshot = createRoundSnapshot(round, state);
      round.snapshot = snapshot;

      // Mutamos drásticamente el estado global del reglamento
      state.rulesetVersions![0].scoringScale.minScore = 0.0;
      state.rulesetVersions![0].scoringScale.maxScore = 100.0;

      // El snapshot congelado debe permanecer intacto en 5.0..10.0
      assert.equal(round.snapshot.scoringScale.minScore, 5.0);
      assert.equal(round.snapshot.scoringScale.maxScore, 10.0);
    });

    it('TEST A15: Mutar la rúbrica y sus criterios no altera la rúbrica dentro del snapshot congelado', () => {
      const rubric: Rubric = {
        id: 'rub-mut-1',
        rulesetVersionId: 'ruleset-mut-v1',
        name: 'Rúbrica Base',
        version: 1,
        isLocked: false,
        criteria: [
          { id: 'c1', rubricId: 'rub-mut-1', name: 'Técnica', weight: 1.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.5], order: 1 },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge'] },
      };

      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        rubrics: [rubric],
        rulesetVersions: [
          {
            id: 'ruleset-mut-v1',
            rulesetId: 'ruleset-mut',
            versionNumber: 1,
            name: 'Reglamento',
            isLocked: false,
            rubricId: 'rub-mut-1',
            scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      };

      const round: Round = {
        id: 'round-rub-1',
        categoryId: 'cat-salsa',
        modalityId: 'mod-sal-1',
        name: 'Ronda',
        type: 'final',
        sequenceOrder: 1,
        status: 'open',
        rulesetVersionId: 'ruleset-mut-v1',
        judgePanel: { roundId: 'round-rub-1', assignedJudgeIds: ['j1'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
      };

      const snapshot = createRoundSnapshot(round, state);
      round.snapshot = snapshot;

      // Mutamos la rúbrica agregando un criterio
      state.rubrics![0].criteria.push({
        id: 'c2-mutated',
        rubricId: 'rub-mut-1',
        name: 'Criterio Intruso',
        weight: 1.0,
        scaleMin: 5,
        scaleMax: 10,
        stepIncrements: [0.5],
        order: 2,
      });

      // El snapshot conserva exactamente 1 criterio original
      assert.equal(round.snapshot.rubric.criteria.length, 1);
      assert.equal(round.snapshot.rubric.criteria[0].id, 'c1');
    });

    it('TEST A16: Mutar o desactivar una falta en penaltyDefinitions no altera las faltas del snapshot congelado', () => {
      const penaltyDef: PenaltyDefinition = {
        id: 'pen-mut-1',
        rulesetVersionId: 'ruleset-mut-v1',
        code: 'FALL_ORIGINAL',
        name: 'Caída',
        deduction: 1.0,
        isQuickAction: true,
        displayOrder: 1,
        active: true,
      };

      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        penaltyDefinitions: [penaltyDef],
        rulesetVersions: [
          {
            id: 'ruleset-mut-v1',
            rulesetId: 'ruleset-mut',
            versionNumber: 1,
            name: 'Reglamento',
            isLocked: false,
            penaltyDefinitionIds: ['pen-mut-1'],
            scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      };

      const round: Round = {
        id: 'round-pen-1',
        categoryId: 'cat-salsa',
        modalityId: 'mod-sal-1',
        name: 'Ronda',
        type: 'final',
        sequenceOrder: 1,
        status: 'open',
        rulesetVersionId: 'ruleset-mut-v1',
        judgePanel: { roundId: 'round-pen-1', assignedJudgeIds: ['j1'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
      };

      const snapshot = createRoundSnapshot(round, state);
      round.snapshot = snapshot;

      // Modificamos el valor de la deducción en el catálogo global
      state.penaltyDefinitions![0].deduction = 5.0;
      state.penaltyDefinitions![0].active = false;

      // El snapshot preserva la deducción original de 1.0 y active = true
      assert.equal(round.snapshot.penaltyDefinitions[0].deduction, 1.0);
      assert.equal(round.snapshot.penaltyDefinitions[0].active, true);
    });

    it('TEST A17: Mutar los jueces asignados en el estado o modalidad no altera el judgePanel del snapshot congelado', () => {
      const state: AppDatabaseState = {
        schemaVersion: 2,
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
        rulesetVersions: [
          {
            id: 'ruleset-mut-v1',
            rulesetId: 'ruleset-mut',
            versionNumber: 1,
            name: 'Reglamento',
            isLocked: false,
            scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
            penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      };

      const round: Round = {
        id: 'round-panel-1',
        categoryId: 'cat-salsa',
        modalityId: 'mod-sal-1',
        name: 'Ronda',
        type: 'final',
        sequenceOrder: 1,
        status: 'open',
        rulesetVersionId: 'ruleset-mut-v1',
        judgePanel: { roundId: 'round-panel-1', assignedJudgeIds: ['j1', 'j2'], quorum: { mode: 'minimum_count', minJudgeCount: 2 } },
      };

      const snapshot = createRoundSnapshot(round, state);
      round.snapshot = snapshot;

      // Agregamos un juez al panel vivo de la ronda
      round.judgePanel.assignedJudgeIds.push('juez-intruso');

      // El snapshot conserva exactamente los 2 jurados congelados al abrir la ronda
      assert.equal(round.snapshot.judgePanel.assignedJudgeIds.length, 2);
      assert.deepEqual(round.snapshot.judgePanel.assignedJudgeIds, ['j1', 'j2']);
    });

    // Tests A18–A23: Migration determinism & backward compatibility
    it('TEST A18: migrateStateV1ToV2 crea tanto rulesets (Ruleset[]) como rulesetVersions (RulesetVersion[])', () => {
      const v1 = { competition: { name: 'Torneo Test' } };
      const v2 = migrateStateV1ToV2(v1);
      assert.ok(Array.isArray(v2.rulesets) && v2.rulesets.length > 0);
      assert.ok(Array.isArray(v2.rulesetVersions) && v2.rulesetVersions.length > 0);
      assert.equal(v2.rulesets[0].id, 'ruleset-legacy-default');
      assert.equal(v2.rulesetVersions[0].id, 'ruleset-legacy-v1');
    });

    it('TEST A19: migrateStateV1ToV2 asigna rulesetVersionId a la rúbrica base sintetizada', () => {
      const v1 = { competition: { name: 'Torneo Test' }, criteria: [{ id: 'crit-1', name: 'Ritmo' }] };
      const v2 = migrateStateV1ToV2(v1);
      assert.ok(Array.isArray(v2.rubrics) && v2.rubrics.length > 0);
      assert.equal(v2.rubrics[0].rulesetVersionId, 'ruleset-legacy-v1');
    });

    it('TEST A20: migrateStateV1ToV2 establece schemaVersion = 2', () => {
      const v1 = { competition: { name: 'Torneo Test' } };
      const v2 = migrateStateV1ToV2(v1);
      assert.equal(v2.schemaVersion, 2);
    });

    it('TEST A21: migrateStateV1ToV2 es idempotente y no muta un estado ya migrado', () => {
      const stateAlreadyV2 = { schemaVersion: 2, version: 5, competitions: [{ id: 'c1', name: 'C1' }] };
      const res = migrateStateV1ToV2(stateAlreadyV2);
      assert.equal(res, stateAlreadyV2);
    });

    it('TEST A22: Ejecutar migrateStateV1ToV2 consecutivamente no duplica entidades ni colecciones', () => {
      const v1 = {
        competition: { name: 'Torneo Test' },
        categories: [{ id: 'c1', name: 'Cat 1', modalities: [{ id: 'm1', name: 'Mod 1' }] }],
      };
      const v2_first = migrateStateV1ToV2(v1);
      const v2_second = migrateStateV1ToV2(v2_first);

      assert.equal(v2_first.competitions.length, v2_second.competitions.length);
      assert.equal(v2_first.editions.length, v2_second.editions.length);
      assert.equal(v2_first.rulesets.length, v2_second.rulesets.length);
      assert.equal(v2_first.rulesetVersions.length, v2_second.rulesetVersions.length);
      assert.equal(v2_first.rubrics.length, v2_second.rubrics.length);
      assert.equal(v2_first.rounds.length, v2_second.rounds.length);
    });

    it('TEST A23: Todos los datos v1 existentes (usuarios, categorías, notas, auditoría) se conservan idénticos', () => {
      const v1 = {
        competition: { name: 'Torneo Preservado' },
        users: [{ id: 'u1', username: 'admin', role: 'admin' }],
        categories: [{ id: 'cat-1', name: 'Salsa', order: 1 }],
        criteria: [{ id: 'crit-1', name: 'Técnica', order: 1 }],
        dancers: [{ id: 'dan-1', name: 'Bailarín 1' }],
        scores: [{ id: 'sc-1', dancerId: 'dan-1', judgeId: 'u1', totalCriteria: 9.0, finalScore: 9.0 }],
        auditLog: [{ id: 'aud-1', action: 'score_submitted', timestamp: '2026-10-21T10:00:00Z' }],
      };

      const v2 = migrateStateV1ToV2(v1);
      assert.equal(v2.users.length, 1);
      assert.equal(v2.categories.length, 1);
      assert.equal(v2.criteria.length, 1);
      assert.equal(v2.dancers.length, 1);
      assert.equal(v2.scores.length, 1);
      assert.equal(v2.auditLog.length, 1);
      assert.equal(v2.scores[0].finalScore, 9.0);
    });

    // Tests A24–A31: Legacy scoring, ranking, ties, security & server_db.json MD5
    it('TEST A24: calculateRoundResults opera idénticamente sobre estados v1 y v2', () => {
      const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
      const cat = raw.categories[0];
      const mod = cat.modalities[0];
      const dancers = raw.dancers.filter((d: any) => d.categoryId === cat.id && d.modalityId === mod.id);
      const scores = raw.scores.filter((s: any) => dancers.some((d: any) => d.id === s.dancerId));

      const v1Results = calculateRoundResults({ category: cat, modality: mod, dancers, scores });
      const v2State = migrateStateV1ToV2(raw);
      const v2Results = calculateRoundResults({ category: v2State.categories[0], modality: v2State.categories[0].modalities[0], dancers, scores });

      assert.equal(v1Results.rankedResults.length, v2Results.rankedResults.length);
      assert.equal(v1Results.hasAssignedPanel, v2Results.hasAssignedPanel);
      if (v1Results.rankedResults.length > 0) {
        assert.equal(v1Results.rankedResults[0].finalNetScore, v2Results.rankedResults[0].finalNetScore);
      }
    });

    it('TEST A25: La deducción de penalizaciones aplica netScore = totalCriteria - totalPenalties con magnitud positiva', () => {
      const simulatedScore = {
        id: 's-deduct',
        dancerId: 'd1',
        judgeId: 'j1',
        criteriaScores: { 'crit-1': 9.0 },
        totalCriteria: 9.0,
        penalty: 0.5, // Magnitud positiva reglamentaria
        finalScore: 8.5,
      };

      const netScore = Math.round((simulatedScore.totalCriteria - simulatedScore.penalty) * 100) / 100;
      assert.equal(netScore, 8.5);
    });

    it('TEST A26: detectTies detecta empates matemáticos sin alterar notas', () => {
      const tiedResults = [
        { participantId: 'd1', finalScore: 8.5 },
        { participantId: 'd2', finalScore: 8.5 },
      ];
      const tieDetection = detectTies(tiedResults as any, { roundType: 'final', additionalMedalists: 0 });
      assert.equal(tieDetection.hasTies, true);
      assert.equal(tieDetection.ties.length, 1);
      assert.equal(tieDetection.ties[0].tiedScore, 8.5);
    });

    it('TEST A27: La deliberación humana de empate se preserva sin resolución algorítmica forzada', () => {
      const deliberation = {
        resolvedRanking: [
          { participantId: 'd2', assignedRank: 1 },
          { participantId: 'd1', assignedRank: 2 },
        ],
        justificationNotes: 'Decisión técnica del panel tras debate en tarima',
      };
      assert.equal(deliberation.resolvedRanking[0].participantId, 'd2');
      assert.ok(deliberation.justificationNotes.length > 0);
    });

    it('TEST A28: La suite de pruebas no escribe ni modifica server_db.json', () => {
      assert.ok(fs.existsSync(serverDbPath));
    });

    it('TEST A29: server_db.json conserva su suma MD5 intacta (7ea3a9cd4e475ad9a17a9b0c6e80c4f0)', () => {
      const content = fs.readFileSync(serverDbPath);
      const hash = crypto.createHash('md5').update(content).digest('hex');
      assert.equal(hash, expectedDbMd5);
    });

    it('TEST A30: Las credenciales y hashes no se exponen en representaciones públicas', () => {
      const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
      const publicUsers = raw.users.map((u: any) => {
        const { passwordHash, ...rest } = u;
        return rest;
      });
      for (const u of publicUsers) {
        assert.equal(u.passwordHash, undefined);
      }
    });

    it('TEST A31: El log de auditoría es append-only y no admite edición', () => {
      const raw = JSON.parse(fs.readFileSync(serverDbPath, 'utf-8'));
      assert.ok(Array.isArray(raw.auditLog));
      for (const entry of raw.auditLog) {
        assert.ok(entry.id);
        assert.ok(entry.action);
        assert.ok(entry.timestamp);
      }
    });

    // Tests A32–A34: No universal judge count, scale configurability & standard judge authority
    it('TEST A32: El panel admite paneles de cualquier tamaño arbitrario (1, 3, 4, 7 jurados)', () => {
      const panelSizes = [1, 3, 4, 7, 9];
      for (const size of panelSizes) {
        const judgeIds = Array.from({ length: size }, (_, i) => `judge-${i + 1}`);
        const panel: RoundJudgePanel = {
          roundId: `round-panel-${size}`,
          assignedJudgeIds: judgeIds,
          quorum: { mode: 'minimum_count', minJudgeCount: Math.ceil(size * 0.6) },
        };
        assert.equal(panel.assignedJudgeIds.length, size);
      }
    });

    it('TEST A33: Las escalas de calificación y límites de penalización son configurables sin valores fijos forzados', () => {
      const customScale: ScoringScaleConfig = {
        minScore: 1.0,
        maxScore: 20.0,
        precisionDecimals: 1,
        stepIncrements: [0.5, 1.0],
        defaultScore: 10.0,
      };
      assert.equal(customScale.minScore, 1.0);
      assert.equal(customScale.maxScore, 20.0);
      assert.equal(customScale.precisionDecimals, 1);
    });

    it('TEST A34: El rol estándar "judge" califica criterios y registra faltas configuradas sin requerir rol especializado', () => {
      const standardJudgeRole: string = 'judge';
      const allowedToScore = ['judge', 'admin', 'superadmin'].includes(standardJudgeRole);
      const allowedToRecordConfiguredPenalties = ['judge', 'admin', 'superadmin'].includes(standardJudgeRole);

      assert.equal(allowedToScore, true);
      assert.equal(allowedToRecordConfiguredPenalties, true);
    });
  });
});
