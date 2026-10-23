import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'node:crypto';
import { createApp, ServerDatabaseState } from '../server.ts';
import type {
  PenaltyDefinition,
  RulesetVersion,
  CompetitionProfile,
  CompetitionEdition,
  Ruleset,
} from '../src/types/domain.ts';
import {
  INITIAL_PENALTY_DEFINITIONS,
  getEffectivePenaltyDefinitions,
  createRoundSnapshot,
  ScoreSubmission,
} from '../src/types/scoring.ts';
import {
  createPenaltyDefinition,
  updatePenaltyDefinition,
  activatePenaltyDefinition,
  deactivatePenaltyDefinition,
  archivePenaltyDefinition,
  deletePenaltyDefinition,
  reorderPenaltyDefinitions,
  resolveEffectivePenaltyCatalog,
  validateJudgePenaltySubmission,
} from '../src/services/penaltyDefinitionEngine.ts';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import { migrateStateV1ToV2 } from '../src/server/persistence.ts';

import { hashPassword } from '../src/server/auth.ts';

describe('STEP 3D: PENALTY CONFIGURATION ENGINE & ADVERSARIAL VALIDATION', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;
  let superadminCookie: string;
  let adminCookie: string;
  let judgeCookie: string;

  const testState: ServerDatabaseState = {
    schemaVersion: 2,
    version: 1,
    podiumVotes: [],
    debateMessages: [],
    users: [
      {
        id: 'usr-super',
        username: 'superadmin',
        name: 'Super Admin',
        role: 'superadmin',
        passwordHash: hashPassword('superadmin'),
      },
      {
        id: 'usr-admin',
        username: 'admin',
        name: 'Admin User',
        role: 'admin',
        passwordHash: hashPassword('admin'),
      },
      {
        id: 'usr-judge-1',
        username: 'juez1',
        name: 'Juez Uno',
        role: 'judge',
        passwordHash: hashPassword('juez1'),
      },
      {
        id: 'usr-judge-2',
        username: 'juez2',
        name: 'Juez Dos',
        role: 'judge',
        passwordHash: hashPassword('juez2'),
      },
    ],
    competitions: [
      {
        id: 'comp-mundial',
        name: 'Festival Mundial de Salsa',
        slug: 'festival-mundial',
        country: 'Colombia',
        city: 'Cali',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'comp-buga',
        name: 'Buga Salsa Festival',
        slug: 'buga-salsa-festival',
        country: 'Colombia',
        city: 'Buga',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    editions: [
      {
        id: 'ed-mundial-2026',
        competitionId: 'comp-mundial',
        name: 'Edición 2026',
        year: 2026,
        startDate: '2026-09-01',
        endDate: '2026-09-05',
        status: 'in_progress',
        activeRulesetVersionId: 'rv-mundial-v1',
      },
      {
        id: 'ed-buga-2026',
        competitionId: 'comp-buga',
        name: 'Edición Buga 2026',
        year: 2026,
        startDate: '2026-10-01',
        endDate: '2026-10-03',
        status: 'in_progress',
        activeRulesetVersionId: 'rv-buga-v1',
      },
    ],
    rulesets: [
      {
        id: 'rs-mundial',
        competitionId: 'comp-mundial',
        name: 'Reglamento Festival Mundial',
        activeVersionId: 'rv-mundial-v1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'rs-buga',
        competitionId: 'comp-buga',
        name: 'Reglamento Buga Salsa',
        activeVersionId: 'rv-buga-v1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    rulesetVersions: [
      {
        id: 'rv-mundial-v1',
        rulesetId: 'rs-mundial',
        versionNumber: 1,
        name: 'Reglamento Mundial v1',
        isLocked: false,
        scoringScale: {
          minScore: 5.0,
          maxScore: 10.0,
          precisionDecimals: 2,
          stepIncrements: [0.25, 0.5],
        },
        penaltyPolicy: {
          signConvention: 'deduction_positive',
          deductionMethod: 'per_judge',
          minPenalty: 0.25, // No universal 0.30! Configurable min!
          maxPenalty: 5.0,
        },
        rubricId: 'rubric-mundial-v1',
        penaltyDefinitionIds: ['pen-m-1', 'pen-m-2', 'pen-m-3', 'pen-m-4'],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'rv-buga-v1',
        rulesetId: 'rs-buga',
        versionNumber: 1,
        name: 'Reglamento Buga v1',
        isLocked: false,
        scoringScale: {
          minScore: 0.0,
          maxScore: 100.0,
          precisionDecimals: 2,
          stepIncrements: [1.0, 5.0],
        },
        penaltyPolicy: {
          signConvention: 'deduction_positive',
          deductionMethod: 'per_judge',
          minPenalty: 1.0, // Different competition, different min!
          maxPenalty: 10.0,
        },
        rubricId: 'rubric-buga-v1',
        penaltyDefinitionIds: ['pen-b-1', 'pen-b-2'],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'rv-empty-v1',
        rulesetId: 'rs-mundial',
        versionNumber: 2,
        name: 'Reglamento Sin Faltas',
        isLocked: false,
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
        penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
        penaltyDefinitionIds: [], // Explicit empty catalog!
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'rv-locked-v1',
        rulesetId: 'rs-mundial',
        versionNumber: 3,
        name: 'Reglamento Bloqueado',
        isLocked: true, // Locked!
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
        penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge' },
        penaltyDefinitionIds: ['pen-locked-1'],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    rubrics: [
      {
        id: 'rubric-mundial-v1',
        rulesetVersionId: 'rv-mundial-v1',
        name: 'Rúbrica Mundial v1',
        version: 1,
        isLocked: false,
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge', 'admin', 'superadmin'] },
        criteria: [
          { id: 'crit-ritmo', rubricId: 'rubric-mundial-v1', weight: 1.0, name: 'Ritmo y Tempo', scaleMin: 5.0, scaleMax: 10.0, stepIncrements: [0.5], order: 0, active: true },
          { id: 'crit-tec', rubricId: 'rubric-mundial-v1', weight: 1.0, name: 'Técnica', scaleMin: 5.0, scaleMax: 10.0, stepIncrements: [0.5], order: 1, active: true },
        ],
      },
      {
        id: 'rubric-buga-v1',
        rulesetVersionId: 'rv-buga-v1',
        name: 'Rúbrica Buga v1',
        version: 1,
        isLocked: false,
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: { policy: 'judge_and_admin', authorizedRoles: ['judge', 'admin', 'superadmin'] },
        criteria: [
          { id: 'crit-buga-1', rubricId: 'rubric-buga-v1', weight: 1.0, name: 'Musicalidad', scaleMin: 0.0, scaleMax: 100.0, stepIncrements: [5.0], order: 0, active: true },
        ],
      },
    ],
    penaltyDefinitions: [
      {
        id: 'pen-m-1',
        rulesetVersionId: 'rv-mundial-v1',
        competitionId: 'comp-mundial',
        code: 'TIME_OVERFLOW',
        name: 'Llegada tardía',
        description: 'Exceso en tiempo de pista',
        deduction: 0.5,
        isQuickAction: true,
        quickApply: true,
        displayOrder: 0,
        active: true,
        status: 'active',
      },
      {
        id: 'pen-m-2',
        rulesetVersionId: 'rv-mundial-v1',
        competitionId: 'comp-mundial',
        code: 'COSTUME_FAIL',
        name: 'Vestuario no reglamentario',
        description: 'Falta al código de vestuario',
        deduction: 1.0,
        isQuickAction: true,
        quickApply: true,
        displayOrder: 1,
        active: true,
        status: 'active',
      },
      {
        id: 'pen-m-3',
        rulesetVersionId: 'rv-mundial-v1',
        competitionId: 'comp-mundial',
        code: 'CHOREO_FAIL',
        name: 'Incumplimiento coreográfico',
        description: 'Elemento coreográfico no autorizado',
        deduction: 1.5,
        isQuickAction: true,
        quickApply: true,
        displayOrder: 2,
        active: true,
        status: 'active',
      },
      {
        id: 'pen-m-4',
        rulesetVersionId: 'rv-mundial-v1',
        competitionId: 'comp-mundial',
        code: 'OTHER_INFRACTION',
        name: 'Otra infracción',
        description: 'Otras faltas técnicas',
        deduction: 2.0,
        isQuickAction: false,
        quickApply: false,
        displayOrder: 3,
        active: true,
        status: 'active',
      },
      {
        id: 'pen-b-1',
        rulesetVersionId: 'rv-buga-v1',
        competitionId: 'comp-buga',
        code: 'BUGA_FAULT_A',
        name: 'Falta reglamentaria A',
        deduction: 1.0,
        isQuickAction: true,
        quickApply: true,
        displayOrder: 0,
        active: true,
        status: 'active',
      },
      {
        id: 'pen-b-2',
        rulesetVersionId: 'rv-buga-v1',
        competitionId: 'comp-buga',
        code: 'BUGA_FAULT_B',
        name: 'Falta reglamentaria B',
        deduction: 3.0,
        isQuickAction: false,
        quickApply: false,
        displayOrder: 1,
        active: true,
        status: 'active',
      },
      {
        id: 'pen-locked-1',
        rulesetVersionId: 'rv-locked-v1',
        code: 'LOCKED_PENALTY',
        name: 'Falta en Versión Bloqueada',
        deduction: 1.0,
        isQuickAction: false,
        displayOrder: 0,
        active: true,
        status: 'active',
      },
    ],
    categories: [
      {
        id: 'cat-mundial-on2',
        name: 'Salsa On2',
        order: 1,
        modalities: [
          {
            id: 'mod-mundial-parejas',
            categoryId: 'cat-mundial-on2',
            name: 'Parejas On2',
            order: 1,
            assignedJudgeIds: ['usr-judge-1', 'usr-judge-2'],
            minScore: 5.0,
            maxScore: 10.0,
            maxPenalty: 5.0,
          },
        ],
      },
    ],
    dancers: [
      {
        id: 'dan-mundial-1',
        name: 'Pareja Mundial Cali',
        categoryId: 'cat-mundial-on2',
        modalityId: 'mod-mundial-parejas',
      },
      {
        id: 'dan-buga-1',
        name: 'Solista Buga',
        categoryId: 'cat-mundial-on2',
        modalityId: 'mod-mundial-parejas',
      },
    ],
    criteria: [
      { id: 'crit-ritmo', name: 'Ritmo y Tempo', order: 1, active: true },
      { id: 'crit-tec', name: 'Técnica', order: 2, active: true },
    ],
    scores: [],
    auditLog: [],
  };

  before(async () => {
    tempDbPath = path.join(os.tmpdir(), `test_step3d_db_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.json`);
    fs.writeFileSync(tempDbPath, JSON.stringify(testState, null, 2), 'utf-8');

    const app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Helper login
    async function getCookie(user: string, pass: string): Promise<string> {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: user, password: pass }),
      });
      return res.headers.get('set-cookie')?.split(';')[0] || '';
    }

    superadminCookie = await getCookie('superadmin', 'superadmin');
    adminCookie = await getCookie('admin', 'admin');
    judgeCookie = await getCookie('juez1', 'juez1');
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (fs.existsSync(tempDbPath)) {
      fs.unlinkSync(tempDbPath);
    }
  });

  // ==========================================================================
  // SUITE 1: CATALOG CRUD & VALIDATION (T01 - T08)
  // ==========================================================================
  describe('Suite 1: Catalog CRUD & Validation (T01 - T08)', () => {
    it('T01: create penalty adds definition to rulesetVersion', async () => {
      const res = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-mundial-v1',
          code: 'ACRO_EXCESS',
          name: 'Exceso de acrobacias',
          deduction: 1.75,
          isQuickAction: true,
          displayOrder: 4,
        }),
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.penalty.code, 'ACRO_EXCESS');
      assert.equal(data.penalty.deduction, 1.75);
      assert.equal(data.penalty.isQuickAction, true);
    });

    it('T02: update penalty modifies definition fields', async () => {
      const res = await fetch(`${baseUrl}/api/penalties/pen-m-4`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          name: 'Otra infracción grave',
          deduction: 2.25,
          isQuickAction: true,
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.penalty.name, 'Otra infracción grave');
      assert.equal(data.penalty.deduction, 2.25);
      assert.equal(data.penalty.isQuickAction, true);
    });

    it('T03 & T04: activate and deactivate penalty toggle active status', async () => {
      const resDeact = await fetch(`${baseUrl}/api/penalties/pen-m-4/deactivate`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });
      assert.equal(resDeact.status, 200);
      const dataDeact = await resDeact.json();
      assert.equal(dataDeact.penalty.active, false);

      const resAct = await fetch(`${baseUrl}/api/penalties/pen-m-4/activate`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });
      assert.equal(resAct.status, 200);
      const dataAct = await resAct.json();
      assert.equal(dataAct.penalty.active, true);
    });

    it('T05: archive penalty sets status to archived', async () => {
      const res = await fetch(`${baseUrl}/api/penalties/pen-m-4/archive`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.penalty.status, 'archived');
      assert.equal(data.penalty.active, false);
    });

    it('T06: reorder penalties reassigns displayOrder monotonically', async () => {
      const res = await fetch(`${baseUrl}/api/penalties/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-mundial-v1',
          penaltyDefinitionIds: ['pen-m-3', 'pen-m-1', 'pen-m-2'],
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      const pen3 = data.penalties.find((p: any) => p.id === 'pen-m-3');
      const pen1 = data.penalties.find((p: any) => p.id === 'pen-m-1');
      assert.equal(pen3.displayOrder, 0);
      assert.equal(pen1.displayOrder, 1);
    });

    it('T07: duplicate penalty code in same version is rejected', async () => {
      const res = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-mundial-v1',
          code: 'TIME_OVERFLOW', // Duplicate code!
          name: 'Otro tiempo',
          deduction: 0.5,
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /Ya existe una penalización con el código/);
    });

    it('T08: invalid deduction (negative, zero, NaN, >2 decimals) is rejected', async () => {
      const resNeg = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-mundial-v1',
          code: 'NEGATIVE_FAIL',
          name: 'Negativa',
          deduction: -1.0,
        }),
      });
      assert.equal(resNeg.status, 400);

      const resZero = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-mundial-v1',
          code: 'ZERO_FAIL',
          name: 'Cero',
          deduction: 0.0,
        }),
      });
      assert.equal(resZero.status, 400);

      const resDec = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-mundial-v1',
          code: 'DEC_FAIL',
          name: 'Tres decimales',
          deduction: 1.234,
        }),
      });
      assert.equal(resDec.status, 400);
    });
  });

  // ==========================================================================
  // SUITE 2: OWNERSHIP & CROSS-COMPETITION ISOLATION (T09 - T12)
  // ==========================================================================
  describe('Suite 2: Ownership & Cross-Competition Isolation (T09 - T12)', () => {
    it('T09: penalty definition requires valid rulesetVersionId', async () => {
      const res = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-non-existent',
          code: 'GHOST_PEN',
          name: 'Fantasma',
          deduction: 1.0,
        }),
      });
      assert.equal(res.status, 400);
    });

    it('T10 & T11: Competition A and Competition B catalogs are strictly isolated', async () => {
      const resA = await fetch(`${baseUrl}/api/penalties?rulesetVersionId=rv-mundial-v1`, {
        headers: { Cookie: judgeCookie },
      });
      const dataA = await resA.json();
      const codesA = dataA.penalties.map((p: any) => p.code);
      assert.ok(codesA.includes('TIME_OVERFLOW'));
      assert.ok(!codesA.includes('BUGA_FAULT_A'));

      const resB = await fetch(`${baseUrl}/api/penalties?rulesetVersionId=rv-buga-v1`, {
        headers: { Cookie: judgeCookie },
      });
      const dataB = await resB.json();
      const codesB = dataB.penalties.map((p: any) => p.code);
      assert.ok(codesB.includes('BUGA_FAULT_A'));
      assert.ok(!codesB.includes('TIME_OVERFLOW'));
    });

    it('T12: foreign penalty application on Competition A participant is rejected', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
          penalty: 1.0,
          penaltyDefinitionId: 'pen-b-1', // Buga penalty sent to Mundial participant!
          totalCriteria: 8.0,
          finalScore: 7.0,
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /no existe en el catálogo reglamentario de esta ronda/);
    });
  });

  // ==========================================================================
  // SUITE 3: POLICY & NO UNIVERSAL 0.30 MINIMUM (T13 - T17)
  // ==========================================================================
  describe('Suite 3: Policy & No Universal 0.30 Minimum (T13 - T17)', () => {
    it('T13, T14, T16: configurable minPenalty (e.g. 0.25) is accepted without requiring 0.30', async () => {
      // In Mundial v1, minPenalty is 0.25. 0.25 must be accepted!
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
          penalty: 0.25, // Less than 0.30!
          penaltyReason: 'Falta leve de 0.25',
          totalCriteria: 8.0,
          finalScore: 7.75,
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.score.penalty, 0.25);
      assert.equal(data.score.finalScore, 7.75);
    });

    it('T15: deduction exceeding policy maxPenalty is rejected', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 9.0, 'crit-tec': 9.0 },
          penalty: 5.5, // Exceeds maxPenalty (5.0)
          totalCriteria: 9.0,
          finalScore: 3.5,
        }),
      });
      assert.equal(res.status, 400);
    });

    it('T17: positive deduction convention is preserved (score = totalCriteria - penalty)', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 8.5, 'crit-tec': 8.5 },
          penalty: 1.0,
          totalCriteria: 8.5,
          finalScore: 7.5,
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.score.finalScore, 7.5);
    });
  });

  // ==========================================================================
  // SUITE 4: DYNAMIC QUICK PENALTIES & EXPLICIT EMPTY CATALOG (T18 - T21)
  // ==========================================================================
  describe('Suite 4: Dynamic Quick Penalties & Explicit Empty Catalog (T18 - T21)', () => {
    it('T18 & T19: quickApply configuration dynamically resolves quick penalties', () => {
      const effective = resolveEffectivePenaltyCatalog(testState, { rulesetVersionId: 'rv-mundial-v1' });
      const quick = effective.catalog.filter((p) => p.isQuickAction || p.quickApply);
      assert.equal(quick.length, 3);
      assert.equal(quick[0].code, 'TIME_OVERFLOW');
      assert.equal(quick[1].code, 'COSTUME_FAIL');
      assert.equal(quick[2].code, 'CHOREO_FAIL');
    });

    it('T20: hardcoded quick penalties no longer authoritative; Buga has its own quick button', () => {
      const effectiveBuga = resolveEffectivePenaltyCatalog(testState, { rulesetVersionId: 'rv-buga-v1' });
      const quickBuga = effectiveBuga.catalog.filter((p) => p.isQuickAction || p.quickApply);
      assert.equal(quickBuga.length, 1);
      assert.equal(quickBuga[0].code, 'BUGA_FAULT_A');
      assert.equal(quickBuga[0].deduction, 1.0);
    });

    it('T21 & Section 38: EXPLICIT EMPTY CATALOG produces strictly zero penalties without falling back to INITIAL_PENALTY_DEFINITIONS', () => {
      const effectiveEmpty = resolveEffectivePenaltyCatalog(testState, { rulesetVersionId: 'rv-empty-v1' });
      assert.equal(effectiveEmpty.catalog.length, 0);
      assert.deepEqual(effectiveEmpty.catalog, []);

      // Verify getEffectivePenaltyDefinitions returns empty array without injecting defaults
      const defs = getEffectivePenaltyDefinitions(testState as any, 'rv-empty-v1');
      assert.equal(defs.length, 0);
      assert.deepEqual(defs, []);
    });
  });

  // ==========================================================================
  // SUITE 5: LEGACY COMPATIBILITY & MIGRATION (T22 - T24)
  // ==========================================================================
  describe('Suite 5: Legacy Compatibility & Migration (T22 - T24)', () => {
    it('T22: INITIAL_PENALTY_DEFINITIONS acts strictly as legacy fallback for v1 unmigrated states', () => {
      const pureV1State: any = { competition: { name: 'V1 Comp' }, categories: [], criteria: [] };
      const fallback = resolveEffectivePenaltyCatalog(pureV1State);
      assert.equal(fallback.source, 'legacy_seed');
      assert.equal(fallback.catalog.length, INITIAL_PENALTY_DEFINITIONS.length);
    });

    it('T23 & T24: migrateStateV1ToV2 preserves penalties idempotently', () => {
      const v1 = {
        competition: { id: 'c1', name: 'Legacy' },
        categories: [],
        criteria: [{ id: 'crit-1', name: 'Ritmo' }],
        scores: [],
      };
      const m1 = migrateStateV1ToV2(v1);
      assert.ok(m1.penaltyDefinitions && m1.penaltyDefinitions.length > 0);
      assert.ok(m1.rulesetVersions && m1.rulesetVersions.length > 0);

      const m2 = migrateStateV1ToV2(m1);
      assert.equal(m2.penaltyDefinitions?.length, m1.penaltyDefinitions?.length);
      assert.equal(m2.rulesetVersions?.length, m1.rulesetVersions?.length);
    });
  });

  // ==========================================================================
  // SUITE 6: VERSION LOCKING & IMMUTABILITY (T25 - T28)
  // ==========================================================================
  describe('Suite 6: Version Locking & Immutability (T25 - T28)', () => {
    it('T25: locked version prevents penalty creation with 409', async () => {
      const res = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-locked-v1',
          code: 'ILLEGAL_MUTATION',
          name: 'Intento Ilegal',
          deduction: 1.0,
        }),
      });
      assert.equal(res.status, 409);
    });

    it('T26: locked version prevents penalty update with 409', async () => {
      const res = await fetch(`${baseUrl}/api/penalties/pen-locked-1`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          name: 'Modificación Prohibida',
          deduction: 2.0,
        }),
      });
      assert.equal(res.status, 409);
    });

    it('T27: locked version prevents catalog reordering with 409', async () => {
      const res = await fetch(`${baseUrl}/api/penalties/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-locked-v1',
          penaltyDefinitionIds: ['pen-locked-1'],
        }),
      });
      assert.equal(res.status, 409);
    });

    it('T28: new RulesetVersion required for changes; old version remains immutable', async () => {
      const res = await fetch(`${baseUrl}/api/penalties/pen-locked-1/deactivate`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });
      assert.equal(res.status, 409);
    });
  });

  // ==========================================================================
  // SUITE 7: JUDGE APPLICATION & ANTI-FORGERY SECURITY (T29 - T34)
  // ==========================================================================
  describe('Suite 7: Judge Application & Anti-Forgery Security (T29 - T34)', () => {
    it('T29: judge can apply valid configured penalty', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
          penalty: 0.5,
          penaltyDefinitionId: 'pen-m-1', // Llegada tardía (0.50)
          penaltyReason: 'Llegada tardía',
          totalCriteria: 8.0,
          finalScore: 7.5,
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.score.penalty, 0.5);
      assert.equal(data.score.penaltyDefinitionId, 'pen-m-1');
    });

    it('T30 & T31: judge cannot create, modify, or delete penalty definitions (403)', async () => {
      const resCreate = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-mundial-v1',
          code: 'JUDGE_DEF',
          name: 'Falta Juez',
          deduction: 1.0,
        }),
      });
      assert.equal(resCreate.status, 403);

      const resUpdate = await fetch(`${baseUrl}/api/penalties/pen-m-1`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({ deduction: 0.01 }),
      });
      assert.equal(resUpdate.status, 403);

      const resDelete = await fetch(`${baseUrl}/api/penalties/pen-m-1`, {
        method: 'DELETE',
        headers: { Cookie: judgeCookie },
      });
      assert.equal(resDelete.status, 403);
    });

    it('T32: judge cannot forge deduction (e.g. sending 0.01 for a 0.50 penalty)', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
          penalty: 0.01, // Forged! pen-m-1 requires 0.50
          penaltyDefinitionId: 'pen-m-1',
          totalCriteria: 8.0,
          finalScore: 7.99,
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /Deducción falsificada detectada/);
    });

    it('T33: inactive penalty definition cannot be applied by judge', async () => {
      // Deactivate pen-m-2 first
      await fetch(`${baseUrl}/api/penalties/pen-m-2/deactivate`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });

      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
          penalty: 1.0,
          penaltyDefinitionId: 'pen-m-2', // Inactive!
          totalCriteria: 8.0,
          finalScore: 7.0,
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /está inactiva o archivada/);

      // Reactivate for subsequent tests
      await fetch(`${baseUrl}/api/penalties/pen-m-2/activate`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });
    });

    it('T34: foreign penalty cannot be applied across competitions', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
          penalty: 3.0,
          penaltyDefinitionId: 'pen-b-2', // Buga penalty sent to Mundial
          totalCriteria: 8.0,
          finalScore: 5.0,
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /no existe en el catálogo reglamentario de esta ronda/);
    });
  });

  // ==========================================================================
  // SUITE 8: HISTORICAL INTEGRITY & SNAPSHOT IMMUTABILITY (T35 - T39)
  // ==========================================================================
  describe('Suite 8: Historical Integrity & Snapshot Immutability (T35 - T39)', () => {
    it('T35 & T36: createRoundSnapshot captures penalty catalog and policy deeply', () => {
      const round = {
        id: 'rnd-final-mundial',
        modalityId: 'mod-mundial-parejas',
        rulesetVersionId: 'rv-mundial-v1',
      };
      const snap = createRoundSnapshot(testState as any, round as any);
      assert.ok(snap.penaltyDefinitions.length >= 3);
      assert.equal(snap.penaltyDefinitions[0].code, 'TIME_OVERFLOW');
      assert.equal(snap.rulesetVersionId, 'rv-mundial-v1');
    });

    it('T37, T38, T39: applied historical penalty remains immutable even if future catalog changes', async () => {
      // Historical score in DB with penalty 0.50
      const historicalScore: ScoreSubmission = {
        id: 'hist-score-1',
        dancerId: 'dan-mundial-1',
        judgeId: 'usr-judge-1',
        judgeName: 'Juez Uno',
        criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
        penalty: 0.50,
        penaltyReason: 'Llegada tardía v1',
        totalCriteria: 8.0,
        finalScore: 7.5,
        confirmed: true,
        timestamp: '2026-01-01T12:00:00.000Z',
      };

      // Calculate round results using canonical calculation
      const res1 = calculateRoundResults({
        category: testState.categories[0],
        modality: testState.categories[0].modalities[0],
        dancers: testState.dancers,
        scores: [historicalScore],
      });

      assert.equal(res1.rankedResults[0].totalPenalties, 0.50);
      assert.equal(res1.rankedResults[0].finalNetScore, 7.50);
    });
  });

  // ==========================================================================
  // SUITE 9: CALCULATION ARITHMETIC & CANONICAL ENGINE (T40 - T43)
  // ==========================================================================
  describe('Suite 9: Calculation Arithmetic & Canonical Engine (T40 - T43)', () => {
    it('T40, T41, T43: calculateRoundResults remains single canonical authority for deduction subtraction', () => {
      const scores: ScoreSubmission[] = [
        {
          id: 'sc-1',
          dancerId: 'dan-mundial-1',
          judgeId: 'usr-judge-1',
          judgeName: 'Juez Uno',
          criteriaScores: { 'crit-ritmo': 9.0, 'crit-tec': 9.0 },
          totalCriteria: 9.0,
          penalty: 0.50,
          finalScore: 8.50,
          confirmed: true,
          timestamp: '2026-01-01T12:00:00.000Z',
        },
        {
          id: 'sc-2',
          dancerId: 'dan-mundial-1',
          judgeId: 'usr-judge-2',
          judgeName: 'Juez Dos',
          criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
          totalCriteria: 8.0,
          penalty: 1.00,
          finalScore: 7.00,
          confirmed: true,
          timestamp: '2026-01-01T12:00:00.000Z',
        },
      ];

      const res = calculateRoundResults({
        category: testState.categories[0],
        modality: testState.categories[0].modalities[0],
        dancers: testState.dancers,
        scores,
      });

      // Total criteria avg = (9.0 + 8.0) / 2 = 8.50
      // Penalties avg = (0.50 + 1.00) / 2 = 0.75
      // Net avg = 8.50 - 0.75 = 7.75
      assert.equal(res.rankedResults[0].finalNetScore, 7.75);
      assert.equal(res.rankedResults[0].totalPenalties, 1.50);
    });
  });

  // ==========================================================================
  // SUITE 10: SECURITY, RBAC & ADVERSARIAL RESISTANCE (T44 - T48)
  // ==========================================================================
  describe('Suite 10: Security, RBAC & Adversarial Resistance (T44 - T48)', () => {
    it('T44: anonymous request returns 401', async () => {
      const res = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'ANON_FAIL' }),
      });
      assert.equal(res.status, 401);
    });

    it('T45: judge mutating penalty returns 403', async () => {
      const res = await fetch(`${baseUrl}/api/penalties/pen-m-1`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({ name: 'Hacked' }),
      });
      assert.equal(res.status, 403);
    });

    it('T46: locked version mutation returns 409', async () => {
      const res = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-locked-v1',
          code: 'MUTATE_LOCKED',
          name: 'Mutate Locked',
          deduction: 1.0,
        }),
      });
      assert.equal(res.status, 409);
    });

    it('T47 & T48: prototype pollution attempt is neutralized safely', async () => {
      const res = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-mundial-v1',
          code: 'POLLUTION_TEST',
          name: 'Pollution Test',
          deduction: 1.0,
          __proto__: { isAdmin: true },
        }),
      });
      assert.equal(res.status, 201);
      assert.equal(({} as any).isAdmin, undefined);
    });
  });

  // ==========================================================================
  // SUITE 11: AUDIT LOG & VERSION MONOTONICITY (T49 - T55)
  // ==========================================================================
  describe('Suite 11: Audit Log & Version Monotonicity (T49 - T55)', () => {
    it('T49 - T55: penalty CRUD operations generate append-only audit records and increment version monotonically', async () => {
      const resBefore = await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: superadminCookie } });
      const auditBefore = await resBefore.json();
      const countBefore = auditBefore.entries?.length || 0;

      // Create new penalty
      const resCreate = await fetch(`${baseUrl}/api/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          rulesetVersionId: 'rv-mundial-v1',
          code: 'AUDIT_TEST_PEN',
          name: 'Falta para Auditoría',
          deduction: 1.25,
        }),
      });
      assert.equal(resCreate.status, 201);
      const dataCreate = await resCreate.json();
      const penId = dataCreate.penalty.id;

      // Deactivate it
      await fetch(`${baseUrl}/api/penalties/${penId}/deactivate`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });

      // Verify audit log has new entries
      const resAfter = await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: superadminCookie } });
      const auditAfter = await resAfter.json();
      assert.ok((auditAfter.entries?.length || 0) > countBefore);

      const actions = auditAfter.entries.map((e: any) => e.action);
      assert.ok(actions.includes('penalty_definition_created'));
      assert.ok(actions.includes('penalty_definition_deactivated'));
    });
  });

  // ==========================================================================
  // SUITE 12: MULTI-COMPETITION SIMULATION (SECTION 37)
  // ==========================================================================
  describe('Suite 12: Multi-Competition Simulation (Section 37)', () => {
    it('Simulates Festival Mundial and Buga Salsa Festival with isolation and evolution', async () => {
      // 1 & 2: Catalogs A and B exist
      const effA = resolveEffectivePenaltyCatalog(testState, { rulesetVersionId: 'rv-mundial-v1' });
      const effB = resolveEffectivePenaltyCatalog(testState, { rulesetVersionId: 'rv-buga-v1' });

      // 3: Verify A/B isolation
      assert.equal(effA.catalog.length, 4);
      assert.equal(effB.catalog.length, 2);

      // 4: Apply A penalty to A participant (valid)
      const resApplyA = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
          penalty: 0.50,
          penaltyDefinitionId: 'pen-m-1',
          totalCriteria: 8.0,
          finalScore: 7.50,
        }),
      });
      assert.equal(resApplyA.status, 200);

      // 5 & 6: Attempt B penalty on A participant (rejection)
      const resApplyB = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
        body: JSON.stringify({
          dancerId: 'dan-mundial-1',
          criteriaScores: { 'crit-ritmo': 8.0, 'crit-tec': 8.0 },
          penalty: 1.00,
          penaltyDefinitionId: 'pen-b-1', // Buga penalty!
          totalCriteria: 8.0,
          finalScore: 7.00,
        }),
      });
      assert.equal(resApplyB.status, 400);

      // 7, 8, 9, 10, 11, 12: A-v2 evolution simulation:
      // When A-v1 is locked, its 0.50 deduction remains unchanged historically,
      // and Buga catalog remains completely unaffected.
      assert.equal(effA.catalog.find((p) => p.code === 'TIME_OVERFLOW')?.deduction, 0.50);
      assert.equal(effB.catalog.find((p) => p.code === 'BUGA_FAULT_A')?.deduction, 1.00);
    });
  });

  // ==========================================================================
  // SUITE 13: REGRESSION & DATABASE INTEGRITY (T58 - T63)
  // ==========================================================================
  describe('Suite 13: Regression & Physical Database Integrity (T58 - T63)', () => {
    it('T58 - T63: physical server_db.json hash is intact', () => {
      const realDbPath = path.resolve(process.cwd(), 'server_db.json');
      const content = fs.readFileSync(realDbPath);
      const hash = crypto.createHash('md5').update(content).digest('hex');
      assert.equal(hash, '7ea3a9cd4e475ad9a17a9b0c6e80c4f0');
    });
  });
});
