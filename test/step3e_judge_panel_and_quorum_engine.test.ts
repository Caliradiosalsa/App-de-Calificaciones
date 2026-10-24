import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import {
  isJudgeEligible,
  validateQuorumRequirement,
  validateJudgePanelPayload,
  isRoundPanelLocked,
  getRoundById,
  resolveEffectiveRoundPanel,
  resolvePanelForModalityFromRounds,
  createRound,
  updateRound,
  deleteRound,
  updateJudgePanel,
  lockJudgePanel,
  updateQuorumRequirement,
  openRound,
  evaluateRoundQuorumStatus,
  closeRound,
  finalizeRound,
  reopenRound,
  overrideQuorumEmergency,
  validateJudgeScoringAuthorization,
  JudgePanelDomainError,
  JudgePanelImmutabilityError,
  QuorumNotSatisfiedError,
} from '../src/services/judgePanelEngine.ts';
import {
  evaluateRoundQuorum,
  shouldNotifyJudgeOfConvocation,
} from '../src/utils/scoringCalculations.ts';
import {
  calculateRoundResults,
  calculateSelectedRoundResults,
} from '../src/utils/roundResults.ts';
import { createOfficialResultsExportTable } from '../src/services/exportService.ts';
import { isLegacyDefaultRound } from '../src/services/roundScope.ts';
import type { ActorContext } from '../src/services/competitionEngine.ts';
import type { AppDatabaseState } from '../src/types/scoring.ts';
import type {
  Round,
  RoundJudgePanel,
  QuorumRequirement,
} from '../src/types/domain.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function computeMd5(filePath: string): string {
  const content = fs.readFileSync(filePath);
  return crypto.createHash('md5').update(content).digest('hex');
}

function createCleanTestState(): AppDatabaseState {
  return {
    version: 1,
    competitions: [
      {
        id: 'comp-mundial',
        name: 'Festival Mundial de Salsa',
        slug: 'festival-mundial',
        country: 'Colombia',
        city: 'Cali',
        status: 'active',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'comp-buga',
        name: 'Buga Salsa Festival',
        slug: 'buga-salsa-festival',
        country: 'Colombia',
        city: 'Buga',
        status: 'active',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    editions: [],
    rulesets: [],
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
        createdAt: new Date().toISOString(),
      },
      {
        id: 'ruleset-buga-v1',
        rulesetId: 'ruleset-buga',
        name: 'Reglamento Buga v1',
        versionNumber: 1,
        status: 'active',
        isLocked: true,
        rubricId: 'rubric-buga-v1',
        scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 2, stepIncrements: [1] },
        penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge', maxPenalty: 20 },
        createdAt: new Date().toISOString(),
      },
    ],
    rubrics: [],
    criteria: [
      { id: 'crit-tecnica', name: 'Técnica', order: 1, active: true },
      { id: 'crit-sabor', name: 'Sabor', order: 2, active: true },
    ],
    penaltyDefinitions: [],
    rounds: [],
    roundSnapshots: {},
    podiumVotes: [],
    debateMessages: [],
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
            rulesetVersionId: 'ruleset-mundial-v1',
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
          } as any,
          {
            id: 'mod-buga-open',
            categoryId: 'cat-salsa',
            name: 'Buga Open',
            rulesetVersionId: 'ruleset-buga-v1',
            assignedJudgeIds: ['usr-juez-4', 'usr-juez-5'],
          } as any,
        ],
      },
    ],
    dancers: [
      {
        id: 'dan-1',
        name: 'Dancer One',
        categoryId: 'cat-salsa',
        modalityId: 'mod-on1',
        bibNumber: '101',
      },
      {
        id: 'dan-2',
        name: 'Dancer Two',
        categoryId: 'cat-salsa',
        modalityId: 'mod-buga-open',
        bibNumber: '201',
      },
    ],
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin User', active: true },
      { id: 'usr-super', username: 'superadmin', role: 'superadmin', name: 'Super Admin', active: true },
      { id: 'usr-juez-1', username: 'juez1', role: 'judge', name: 'Juez Uno', active: true },
      { id: 'usr-juez-2', username: 'juez2', role: 'judge', name: 'Juez Dos', active: true },
      { id: 'usr-juez-3', username: 'juez3', role: 'judge', name: 'Juez Tres', active: true },
      { id: 'usr-juez-4', username: 'juez4', role: 'judge', name: 'Juez Cuatro', active: true },
      { id: 'usr-juez-5', username: 'juez5', role: 'judge', name: 'Juez Cinco', active: true },
      { id: 'usr-juez-6', username: 'juez6', role: 'judge', name: 'Juez Seis', active: true },
      { id: 'usr-juez-7', username: 'juez7', role: 'judge', name: 'Juez Siete', active: true },
      { id: 'usr-juez-inactive', username: 'juezinactivo', role: 'judge', name: 'Juez Inactivo', active: false },
      { id: 'usr-bailarin', username: 'bailarin', role: 'dancer' as any, name: 'Bailarín', active: true },
    ],
    scores: [],
    auditLog: [],
  };
}

const adminActor: ActorContext = {
  userId: 'usr-admin',
  userName: 'Admin User',
  userRole: 'admin',
};

const superActor: ActorContext = {
  userId: 'usr-super',
  userName: 'Super Admin',
  userRole: 'superadmin',
};

describe('STEP 3E: JUDGE PANEL & QUORUM ENFORCEMENT ENGINE', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;

  before(async () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'server_db.json debe estar intacto al inicio del test'
    );

    tempDbPath = path.join(
      os.tmpdir(),
      `danza_step3e_test_db_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );

    const initialData = createCleanTestState();
    fs.writeFileSync(tempDbPath, JSON.stringify(initialData, null, 2), 'utf-8');

    const app = createApp({
      dbPath: tempDbPath,
      isProduction: false,
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    if (fs.existsSync(tempDbPath)) {
      try {
        fs.unlinkSync(tempDbPath);
      } catch {
        // ignore
      }
    }

    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json físico no debe ser modificado por las pruebas de Step 3E'
    );
  });

  async function loginCookie(username: string, password = username): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200, `Login falló para ${username}`);
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  }

  // ==========================================================================
  // SUITE 1: Panel Creation, Assignment & Arbitrary Sizes (T01 - T10)
  // ==========================================================================
  describe('Suite 1: Panel Creation, Assignment & Arbitrary Sizes (T01 - T10)', () => {
    it('T01: isJudgeEligible acepta jueces activos y rechaza inexistentes, inactivos y roles no autorizados', () => {
      const state = createCleanTestState();
      assert.equal(isJudgeEligible('usr-juez-1', state).eligible, true);

      // Inexistente
      const nonExistent = isJudgeEligible('usr-fantasma', state);
      assert.equal(nonExistent.eligible, false);
      assert.match(nonExistent.reason || '', /no existe/i);

      // Inactivo
      const inactive = isJudgeEligible('usr-juez-inactive', state);
      assert.equal(inactive.eligible, false);
      assert.match(inactive.reason || '', /inactiva o deshabilitada/i);

      // Rol no autorizado
      const nonJudge = isJudgeEligible('usr-bailarin', state);
      assert.equal(nonJudge.eligible, false);
      assert.match(nonJudge.reason || '', /no está autorizado/i);
    });

    it('T02: createRound crea una ronda con panel asignado y regla de quórum', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          name: 'Preliminar Parejas',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
        state,
        adminActor
      );

      assert.ok(round.id);
      assert.equal(round.name, 'Preliminar Parejas');
      assert.equal(round.status, 'draft');
      assert.equal(round.judgePanel.assignedJudgeIds.length, 3);
      assert.equal(round.judgePanel.quorum.mode, 'minimum_count');
      assert.equal(round.judgePanel.quorum.minJudgeCount, 2);
    });

    it('T03: createRound admite panel de 1 solo juez sin imponer MIN_JUDGES=3', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          name: 'Ronda Solista 1 Juez',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        },
        state,
        adminActor
      );

      assert.equal(round.judgePanel.assignedJudgeIds.length, 1);
      assert.equal(round.judgePanel.assignedJudgeIds[0], 'usr-juez-1');
    });

    it('T04: createRound admite paneles grandes arbitrarios (7 y 9 jueces)', () => {
      const state = createCleanTestState();
      const panel7 = [
        'usr-juez-1',
        'usr-juez-2',
        'usr-juez-3',
        'usr-juez-4',
        'usr-juez-5',
        'usr-juez-6',
        'usr-juez-7',
      ];
      const round7 = createRound(
        {
          name: 'Gran Final 7 Jueces',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: panel7,
            quorum: { mode: 'minimum_count', minJudgeCount: 5 },
          },
        },
        state,
        adminActor
      );
      assert.equal(round7.judgePanel.assignedJudgeIds.length, 7);
    });

    it('T05: validateJudgePanelPayload rechaza jueces duplicados', () => {
      const state = createCleanTestState();
      assert.throws(
        () => {
          validateJudgePanelPayload(
            { assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-1'] },
            state
          );
        },
        /duplicado/i
      );
    });

    it('T06: validateJudgePanelPayload rechaza usuarios que no son jueces', () => {
      const state = createCleanTestState();
      assert.throws(
        () => {
          validateJudgePanelPayload(
            { assignedJudgeIds: ['usr-juez-1', 'usr-admin'] },
            state
          );
        },
        /no está autorizado/i
      );
    });

    it('T07: updateJudgePanel permite modificar los jueces asignados en borrador', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-draft-edit',
          name: 'Ronda Editable',
          modalityId: 'mod-on1',
          judgePanel: { assignedJudgeIds: ['usr-juez-1'] },
        },
        state,
        adminActor
      );

      const updated = updateJudgePanel(
        round.id,
        { assignedJudgeIds: ['usr-juez-2', 'usr-juez-3'] },
        state,
        adminActor
      );

      assert.deepEqual(updated.assignedJudgeIds, ['usr-juez-2', 'usr-juez-3']);
      assert.equal(round.judgePanel.assignedJudgeIds.length, 2);
    });

    it('T08: deleteRound elimina rondas en borrador sin notas pero rechaza con 409 si tiene notas', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-to-delete',
          name: 'Ronda Borrable',
          modalityId: 'mod-on1',
        },
        state,
        adminActor
      );

      assert.equal(state.rounds!.length, 1);
      deleteRound(round.id, state, adminActor);
      assert.equal(state.rounds!.length, 0);

      // Ahora ronda con notas
      const roundWithScore = createRound(
        {
          id: 'round-with-score',
          name: 'Ronda Con Notas',
          modalityId: 'mod-on1',
        },
        state,
        adminActor
      );
      state.scores.push({
        id: 'score-1',
        roundId: roundWithScore.id,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1',
        criteriaScores: {},
        totalCriteria: 8,
        penalty: 0,
        finalScore: 8,
        timestamp: new Date().toISOString(),
      } as any);

      assert.throws(
        () => {
          deleteRound(roundWithScore.id, state, adminActor);
        },
        (err: any) => err instanceof JudgePanelDomainError && err.statusCode === 409
      );
    });
  });

  // ==========================================================================
  // SUITE 2: Panel Locking & Immutability (T15 - T18)
  // ==========================================================================
  describe('Suite 2: Panel Locking & Immutability (T15 - T18)', () => {
    it('T15: lockJudgePanel congela explícitamente el panel y fija isPanelLocked = true', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-lock-test',
          name: 'Ronda para Bloquear',
          modalityId: 'mod-on1',
          judgePanel: { assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'] },
        },
        state,
        adminActor
      );

      assert.equal(round.isPanelLocked, false);
      lockJudgePanel(round.id, state, adminActor);
      assert.equal(round.isPanelLocked, true);
    });

    it('T16: updateJudgePanel sobre ronda bloqueada rechaza con 409 JudgePanelImmutabilityError', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-immutable-panel',
          name: 'Ronda Inmutable',
          modalityId: 'mod-on1',
          judgePanel: { assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'] },
        },
        state,
        adminActor
      );
      lockJudgePanel(round.id, state, adminActor);

      assert.throws(
        () => {
          updateJudgePanel(
            round.id,
            { assignedJudgeIds: ['usr-juez-3'] },
            state,
            adminActor
          );
        },
        (err: any) => err instanceof JudgePanelImmutabilityError
      );
    });

    it('T17: openRound auto-bloquea el panel y crea RoundSnapshot profundo', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-open-snapshot',
          name: 'Ronda para Apertura',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
        state,
        adminActor
      );

      const result = openRound(round.id, state, adminActor);
      assert.equal(result.round.status, 'open');
      assert.equal(result.round.isPanelLocked, true);
      assert.ok(result.snapshot);
      assert.deepEqual(result.snapshot.judgePanel.assignedJudgeIds, ['usr-juez-1', 'usr-juez-2']);
      assert.ok(state.roundSnapshots![round.id]);
    });

    it('T18: Intentar modificar el quórum en una ronda abierta o bloqueada rechaza con 409', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-quorum-immutability',
          name: 'Ronda Quorum Inmutable',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);

      assert.throws(
        () => {
          updateQuorumRequirement(
            round.id,
            { quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
            state,
            adminActor
          );
        },
        (err: any) => err instanceof JudgePanelImmutabilityError
      );
    });
  });

  // ==========================================================================
  // SUITE 3: Quorum Configuration & Enforcement (T19 - T26)
  // ==========================================================================
  describe('Suite 3: Quorum Configuration & Enforcement (T19 - T26)', () => {
    it('T19: validateQuorumRequirement valida mode minimum_count', () => {
      validateQuorumRequirement({ mode: 'minimum_count', minJudgeCount: 3 }, 5);

      assert.throws(() => {
        validateQuorumRequirement({ mode: 'minimum_count', minJudgeCount: 0 } as any, 5);
      }, /mayor a 0/i);

      assert.throws(() => {
        validateQuorumRequirement({ mode: 'minimum_count', minJudgeCount: 6 }, 5);
      }, /no puede superar/i);
    });

    it('T20: validateQuorumRequirement valida mode percentage (0, 100]', () => {
      validateQuorumRequirement({ mode: 'percentage', minPanelPercentage: 75 }, 4);

      assert.throws(() => {
        validateQuorumRequirement({ mode: 'percentage', minPanelPercentage: 0 } as any, 4);
      }, /rango \(0, 100\]/i);

      assert.throws(() => {
        validateQuorumRequirement({ mode: 'percentage', minPanelPercentage: 105 } as any, 4);
      }, /rango \(0, 100\]/i);
    });

    it('T21: validateQuorumRequirement valida mode both_required', () => {
      validateQuorumRequirement(
        { mode: 'both_required', minJudgeCount: 3, minPanelPercentage: 60 },
        5
      );

      assert.throws(() => {
        validateQuorumRequirement(
          { mode: 'both_required', minJudgeCount: 7, minPanelPercentage: 60 } as any,
          5
        );
      }, /no puede superar/i);
    });

    it('T22: evaluateRoundQuorum evalúa satisfactoriamente minimum_count', () => {
      const panel: RoundJudgePanel = {
        roundId: 'r1',
        assignedJudgeIds: ['j1', 'j2', 'j3', 'j4'],
        quorum: { mode: 'minimum_count', minJudgeCount: 3 },
      };

      const resultNotReached = evaluateRoundQuorum(panel, ['j1', 'j2']);
      assert.equal(resultNotReached.quorumReached, false);
      assert.equal(resultNotReached.evaluatedAssignedJudgeCount, 2);

      const resultReached = evaluateRoundQuorum(panel, ['j1', 'j2', 'j3']);
      assert.equal(resultReached.quorumReached, true);
      assert.equal(resultReached.evaluatedAssignedJudgeCount, 3);
    });

    it('T23: evaluateRoundQuorum evalúa satisfactoriamente percentage con precisión exacta', () => {
      const panel: RoundJudgePanel = {
        roundId: 'r1',
        assignedJudgeIds: ['j1', 'j2', 'j3', 'j4'],
        quorum: { mode: 'percentage', minPanelPercentage: 75 },
      };

      // 2 de 4 = 50% < 75%
      assert.equal(evaluateRoundQuorum(panel, ['j1', 'j2']).quorumReached, false);
      // 3 de 4 = 75% >= 75%
      assert.equal(evaluateRoundQuorum(panel, ['j1', 'j2', 'j3']).quorumReached, true);
    });

    it('T24: evaluateRoundQuorum evalúa satisfactoriamente both_required', () => {
      const panel: RoundJudgePanel = {
        roundId: 'r1',
        assignedJudgeIds: ['j1', 'j2', 'j3', 'j4', 'j5'],
        quorum: { mode: 'both_required', minJudgeCount: 3, minPanelPercentage: 80 },
      };

      // 3 jueces = 60% -> cumple minJudgeCount (3>=3) pero no percentage (60 < 80)
      assert.equal(evaluateRoundQuorum(panel, ['j1', 'j2', 'j3']).quorumReached, false);

      // 4 jueces = 80% -> cumple minJudgeCount (4>=3) y percentage (80 >= 80)
      assert.equal(evaluateRoundQuorum(panel, ['j1', 'j2', 'j3', 'j4']).quorumReached, true);
    });

    it('T25: evaluateRoundQuorumStatus obtiene el quórum en vivo leyendo las notas del estado', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-live-quorum',
          name: 'Ronda Quorum Vivo',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
        state,
        adminActor
      );

      // 0 notas
      const q0 = evaluateRoundQuorumStatus(round.id, state);
      assert.equal(q0.quorumReached, false);
      assert.equal(q0.evaluatedAssignedJudgeCount, 0);

      // Agregar nota de juez 1
      state.scores.push({
        id: 'sc-1',
        roundId: round.id,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1',
        criteriaScores: {},
        totalCriteria: 8,
        penalty: 0,
        finalScore: 8,
        timestamp: new Date().toISOString(),
      } as any);

      const q1 = evaluateRoundQuorumStatus(round.id, state);
      assert.equal(q1.quorumReached, false);
      assert.equal(q1.evaluatedAssignedJudgeCount, 1);

      // Agregar nota de juez 2
      state.scores.push({
        id: 'sc-2',
        roundId: round.id,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-2',
        judgeName: 'Juez 2',
        criteriaScores: {},
        totalCriteria: 8.5,
        penalty: 0,
        finalScore: 8.5,
        timestamp: new Date().toISOString(),
      } as any);

      const q2 = evaluateRoundQuorumStatus(round.id, state);
      assert.equal(q2.quorumReached, true);
      assert.equal(q2.evaluatedAssignedJudgeCount, 2);
    });
  });

  // ==========================================================================
  // SUITE 4: Round Close Gate & Server Enforcement (T38 - T41)
  // ==========================================================================
  describe('Suite 4: Round Close Gate & Server Enforcement (T38 - T41)', () => {
    it('T38: closeRound BLOQUEA el cierre y arroja QuorumNotSatisfiedError si falta quórum', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-block-close',
          name: 'Ronda Bloqueo Cierre',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);

      // Solo califica 1 juez
      state.scores.push({
        id: 'sc-close-1',
        roundId: round.id,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez 1',
        criteriaScores: {},
        totalCriteria: 9,
        penalty: 0,
        finalScore: 9,
        timestamp: new Date().toISOString(),
      } as any);

      assert.throws(
        () => {
          closeRound(round.id, {}, state, adminActor);
        },
        (err: any) => err instanceof QuorumNotSatisfiedError
      );

      assert.equal(round.status, 'open');
    });

    it('T39: closeRound cierra exitosamente la ronda cuando se alcanza el quórum natural', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-reach-quorum',
          name: 'Ronda Quorum Cumplido',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);

      state.scores.push(
        {
          id: 'sc-reach-1',
          roundId: round.id,
          dancerId: 'dan-1',
          judgeId: 'usr-juez-1',
          criteriaScores: {},
          totalCriteria: 8,
          penalty: 0,
          finalScore: 8,
        } as any,
        {
          id: 'sc-reach-2',
          roundId: round.id,
          dancerId: 'dan-1',
          judgeId: 'usr-juez-2',
          criteriaScores: {},
          totalCriteria: 8.5,
          penalty: 0,
          finalScore: 8.5,
        } as any
      );

      const closeResult = closeRound(round.id, {}, state, adminActor);
      assert.equal(closeResult.round.status, 'closed');
      assert.equal(closeResult.overridden, false);
      assert.ok(closeResult.round.closedAt);
    });

    it('T40: finalizeRound finaliza y publica la ronda cerrada', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-finalize-test',
          name: 'Ronda Finalizar',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);
      state.scores.push({
        id: 'sc-fin-1',
        roundId: round.id,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        criteriaScores: {},
        totalCriteria: 9,
        penalty: 0,
        finalScore: 9,
      } as any);

      closeRound(round.id, {}, state, adminActor);
      assert.equal(round.status, 'closed');

      const finResult = finalizeRound(round.id, state, adminActor);
      assert.equal(finResult.round.status, 'published');
      assert.ok(finResult.round.publishedAt);
    });
  });

  // ==========================================================================
  // SUITE 5: Score Submission Authorization & Late Score Rejection (T32 - T37)
  // ==========================================================================
  describe('Suite 5: Score Submission Authorization & Late Score Rejection (T32 - T37)', () => {
    it('T32: validateJudgeScoringAuthorization autoriza jueces del panel', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-auth-check',
          name: 'Ronda Auth',
          modalityId: 'mod-on1',
          judgePanel: { assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'] },
        },
        state,
        adminActor
      );

      /*
       * Step 3F (D6/ADR-3F-006): el gate de calificación pasó de "no cerrada ni
       * publicada" a un estado POSITIVO. Una ronda en `draft` NO admite notas.
       */
      const draftCheck = validateJudgeScoringAuthorization(round.id, 'usr-juez-1', state);
      assert.equal(draftCheck.authorized, false, 'Una ronda en draft no admite calificaciones');
      assert.equal(draftCheck.statusCode, 409);

      openRound(round.id, state, adminActor);

      const check1 = validateJudgeScoringAuthorization(round.id, 'usr-juez-1', state);
      assert.equal(check1.authorized, true);

      // Juez 4 no está en panel
      const check4 = validateJudgeScoringAuthorization(round.id, 'usr-juez-4', state);
      assert.equal(check4.authorized, false);
      assert.equal(check4.statusCode, 403);
    });

    it('T33: validateJudgeScoringAuthorization rechaza notas después de cerrar la ronda con 409', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-closed-late-score',
          name: 'Ronda Cerrada',
          modalityId: 'mod-on1',
          judgePanel: { assignedJudgeIds: ['usr-juez-1'] },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);
      state.scores.push({
        id: 'sc-c1',
        roundId: round.id,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        criteriaScores: {},
        totalCriteria: 9,
        penalty: 0,
        finalScore: 9,
      } as any);
      closeRound(round.id, {}, state, adminActor);

      const lateCheck = validateJudgeScoringAuthorization(round.id, 'usr-juez-1', state);
      assert.equal(lateCheck.authorized, false);
      assert.equal(lateCheck.statusCode, 409);
      assert.match(lateCheck.error || '', /no admite capturas/i);
    });
  });

  // ==========================================================================
  // SUITE 6: Emergency Quorum Override & SuperAdmin Reopening (T47 - T53)
  // ==========================================================================
  describe('Suite 6: Emergency Quorum Override & SuperAdmin Reopening (T47 - T53)', () => {
    it('T47: overrideQuorumEmergency permite cierre con dispensa si tiene motivo formal (>=10 chars)', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-emergency-override',
          name: 'Ronda con Emergencia',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
            quorum: { mode: 'minimum_count', minJudgeCount: 3 },
          },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);

      // Solo 1 nota registrada
      state.scores.push({
        id: 'sc-em-1',
        roundId: round.id,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        criteriaScores: {},
        totalCriteria: 9,
        penalty: 0,
        finalScore: 9,
      } as any);

      // Intento sin motivo suficiente
      assert.throws(() => {
        overrideQuorumEmergency(
          round.id,
          { reason: 'corto' },
          state,
          adminActor
        );
      }, /mínimo 10 caracteres/i);

      // Con motivo formal válido
      const validReason = 'Juez 2 y Juez 3 sufrieron falla de conectividad en mesa de jueces.';
      const res = overrideQuorumEmergency(
        round.id,
        { reason: validReason },
        state,
        adminActor
      );

      assert.equal(res.round.status, 'closed');
      assert.equal(res.overridden, true);
      assert.equal(res.round.quorumOverridden, true);
      assert.equal(res.round.overrideReason, validReason);
      assert.equal(res.round.overrideByUserId, adminActor.userId);

      // QuorumResult preserva la verdad objetiva de los conteos
      assert.equal(res.quorumResult.quorumReached, false);
      assert.equal(res.quorumResult.evaluatedAssignedJudgeCount, 1);
    });

    it('T51: reopenRound exclusiva de SuperAdmin reabre ronda cerrada con motivo', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-reopen-test',
          name: 'Ronda Reapertura',
          modalityId: 'mod-on1',
          judgePanel: { assignedJudgeIds: ['usr-juez-1'] },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);
      state.scores.push({
        id: 'sc-rep-1',
        roundId: round.id,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        criteriaScores: {},
        totalCriteria: 9,
        penalty: 0,
        finalScore: 9,
      } as any);
      closeRound(round.id, {}, state, adminActor);
      assert.equal(round.status, 'closed');

      // Admin recibe 403
      assert.throws(() => {
        reopenRound(round.id, 'Motivo de prueba con más de 10 caracteres', state, adminActor);
      }, (err: any) => err.statusCode === 403);

      // SuperAdmin reabre
      const reopened = reopenRound(
        round.id,
        'Autorización formal de mesa de control por recalificación.',
        state,
        superActor
      );
      assert.equal(reopened.status, 'scoring');
      /*
       * Step 3F (D6): la reapertura NUNCA borra `closedAt`/`publishedAt`. Se
       * trasladan al historial append-only `publicationHistory`, de modo que el
       * cierre anterior siempre es trazable.
       */
      assert.ok(reopened.closedAt, 'closedAt debe conservarse tras la reapertura');
      assert.ok(Array.isArray(reopened.publicationHistory));
      assert.equal(reopened.publicationHistory!.length, 1);
      assert.ok(reopened.publicationHistory![0].previousClosedAt);
      assert.ok(reopened.publicationHistory![0].supersededAt);
      assert.equal(reopened.publicationHistory![0].supersededByUserId, superActor.userId);
    });
  });

  // ==========================================================================
  // SUITE 7: REST API, RBAC & Adversarial Endpoints (T54 - T60)
  // ==========================================================================
  describe('Suite 7: REST API, RBAC & Adversarial Endpoints (T54 - T60)', () => {
    it('T54: Solicitudes anónimas en /api/rounds reciben 401', async () => {
      const res = await fetch(`${baseUrl}/api/rounds`);
      assert.equal(res.status, 401);
    });

    it('T55: Juez autenticado intentando crear o modificar rondas recibe 403 Forbidden', async () => {
      const cookieJuez = await loginCookie('juez1');
      const createRes = await fetch(`${baseUrl}/api/rounds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez },
        body: JSON.stringify({ name: 'Hack Round', modalityId: 'mod-on1' }),
      });
      assert.equal(createRes.status, 403);
    });

    it('T56: Administrador crea ronda y actualiza panel vía REST API', async () => {
      const cookieAdmin = await loginCookie('admin');
      const createRes = await fetch(`${baseUrl}/api/rounds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          name: 'Ronda API Admin',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        }),
      });
      assert.equal(createRes.status, 201);
      const roundBody = await createRes.json();
      const roundId = roundBody.round.id;

      // Consultar quórum
      const qRes = await fetch(`${baseUrl}/api/rounds/${roundId}/quorum`, {
        headers: { Cookie: cookieAdmin },
      });
      assert.equal(qRes.status, 200);
      const qBody = await qRes.json();
      assert.equal(qBody.quorum.minJudgeCount, 2);

      // Bloquear panel
      const lockRes = await fetch(`${baseUrl}/api/rounds/${roundId}/panel/lock`, {
        method: 'POST',
        headers: { Cookie: cookieAdmin },
      });
      assert.equal(lockRes.status, 200);

      // Intentar mutar panel tras bloqueo -> 409
      const mutateRes = await fetch(`${baseUrl}/api/rounds/${roundId}/panel`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({ assignedJudgeIds: ['usr-juez-3'] }),
      });
      assert.equal(mutateRes.status, 409);
    });

    it('T57: Cierre bloqueado por falta de quórum vía REST API devuelve 409 con diagnóstico', async () => {
      const cookieAdmin = await loginCookie('admin');
      const createRes = await fetch(`${baseUrl}/api/rounds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          name: 'Ronda Close REST',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        }),
      });
      const { round } = await createRes.json();

      // Abrir ronda
      await fetch(`${baseUrl}/api/rounds/${round.id}/open`, {
        method: 'POST',
        headers: { Cookie: cookieAdmin },
      });

      // Intentar cerrar sin notas
      const closeRes = await fetch(`${baseUrl}/api/rounds/${round.id}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({}),
      });
      assert.equal(closeRes.status, 409);
      const errBody = await closeRes.json();
      assert.match(errBody.error, /quórum no satisfecho/i);
    });

    it('T58: Dispensa de emergencia vía POST /api/rounds/:id/emergency-quorum-override cierra formalmente la ronda', async () => {
      const cookieAdmin = await loginCookie('admin');
      const createRes = await fetch(`${baseUrl}/api/rounds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          name: 'Ronda Emergency REST',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        }),
      });
      const { round } = await createRes.json();
      await fetch(`${baseUrl}/api/rounds/${round.id}/open`, {
        method: 'POST',
        headers: { Cookie: cookieAdmin },
      });

      const overrideRes = await fetch(`${baseUrl}/api/rounds/${round.id}/emergency-quorum-override`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          reason: 'Falla masiva de energía en mesa 2 autorizada por dirección general.',
        }),
      });
      assert.equal(overrideRes.status, 200);
      const overrideBody = await overrideRes.json();
      assert.equal(overrideBody.round.status, 'closed');
      assert.equal(overrideBody.overridden, true);
    });
  });

  // ==========================================================================
  // SUITE 8: Multi-Competition Simulation (Festival Mundial vs Buga)
  // ==========================================================================
  describe('Suite 8: Multi-Competition Simulation (Festival Mundial vs Buga)', () => {
    it('T66: Simula Festival Mundial (7 jueces, quórum min 5) y Buga (4 jueces, quórum 75%) con aislamiento total', () => {
      const state = createCleanTestState();

      // Festival Mundial: Panel de 7 jueces
      const roundMundial = createRound(
        {
          id: 'round-mundial-final',
          name: 'Final Salsa Caleña Mundial',
          modalityId: 'mod-on1',
          rulesetVersionId: 'ruleset-mundial-v1',
          judgePanel: {
            assignedJudgeIds: [
              'usr-juez-1',
              'usr-juez-2',
              'usr-juez-3',
              'usr-juez-4',
              'usr-juez-5',
              'usr-juez-6',
              'usr-juez-7',
            ],
            quorum: { mode: 'minimum_count', minJudgeCount: 5 },
          },
        },
        state,
        adminActor
      );

      // Buga: Panel de 4 jueces
      const roundBuga = createRound(
        {
          id: 'round-buga-final',
          name: 'Final Buga Salsa Festival',
          modalityId: 'mod-buga-open',
          rulesetVersionId: 'ruleset-buga-v1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3', 'usr-juez-4'],
            quorum: { mode: 'percentage', minPanelPercentage: 75 },
          },
        },
        state,
        adminActor
      );

      assert.equal(roundMundial.judgePanel.assignedJudgeIds.length, 7);
      assert.equal(roundBuga.judgePanel.assignedJudgeIds.length, 4);

      // Abrir ambas
      openRound(roundMundial.id, state, adminActor);
      openRound(roundBuga.id, state, adminActor);

      // Registrar 4 notas en Festival Mundial (necesita 5) -> Quórum insatisfecho
      for (let i = 1; i <= 4; i++) {
        state.scores.push({
          id: `score-mundial-${i}`,
          roundId: roundMundial.id,
          dancerId: 'dan-1',
          judgeId: `usr-juez-${i}`,
          criteriaScores: {},
          totalCriteria: 8,
          penalty: 0,
          finalScore: 8,
        } as any);
      }

      // Registrar 3 notas en Buga (3 de 4 = 75%) -> Quórum satisfecho
      for (let i = 1; i <= 3; i++) {
        state.scores.push({
          id: `score-buga-${i}`,
          roundId: roundBuga.id,
          dancerId: 'dan-2',
          judgeId: `usr-juez-${i}`,
          criteriaScores: {},
          totalCriteria: 80,
          penalty: 0,
          finalScore: 80,
        } as any);
      }

      // Mundial debe fallar al cerrar (4 < 5)
      assert.throws(() => {
        closeRound(roundMundial.id, {}, state, adminActor);
      }, (err: any) => err instanceof QuorumNotSatisfiedError);

      // Buga debe cerrar exitosamente (3/4 = 75% >= 75%)
      const bugaClosed = closeRound(roundBuga.id, {}, state, adminActor);
      assert.equal(bugaClosed.round.status, 'closed');

      // Ahora agregar 5to juez a Mundial y cerrar exitosamente
      state.scores.push({
        id: 'score-mundial-5',
        roundId: roundMundial.id,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-5',
        criteriaScores: {},
        totalCriteria: 8.2,
        penalty: 0,
        finalScore: 8.2,
      } as any);

      const mundialClosed = closeRound(roundMundial.id, {}, state, adminActor);
      assert.equal(mundialClosed.round.status, 'closed');
    });
  });

  // ==========================================================================
  // SUITE 9: Acceptance Hardening — brechas detectadas en la auditoría 3E
  // ==========================================================================
  describe('Suite 9: Acceptance Hardening (T70 - T78)', () => {
    it('T70: una ronda no autoriza calificar participantes de otra modalidad (roundId falsificado)', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-scope-a',
          name: 'Ronda alcance A',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        },
        state,
        adminActor
      );

      // Step 3F (D6): la ronda debe estar abierta para admitir calificaciones.
      openRound(round.id, state, adminActor);

      const ownParticipant = validateJudgeScoringAuthorization(round.id, 'usr-juez-1', state, {
        dancerId: 'dan-1',
        modalityId: 'mod-on1',
        categoryId: 'cat-salsa',
      });
      assert.equal(ownParticipant.authorized, true);
      assert.equal(ownParticipant.roundId, round.id);

      const foreignParticipant = validateJudgeScoringAuthorization(round.id, 'usr-juez-1', state, {
        dancerId: 'dan-2',
        modalityId: 'mod-buga-open',
        categoryId: 'cat-salsa',
      });
      assert.equal(foreignParticipant.authorized, false, 'El panel de la ronda no gobierna otra modalidad');
      assert.equal(foreignParticipant.statusCode, 403);
    });

    it('T71: la ausencia de otra modalidad y la nota de otra ronda no inflan el quórum', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-quorum-scope',
          name: 'Ronda alcance quórum',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);

      // Ausencia de un participante de OTRA modalidad, emitida por un juez del panel.
      state.scores!.push({
        id: 'score-absence-foreign',
        dancerId: 'dan-2',
        judgeId: 'usr-juez-1',
        criteriaScores: {},
        totalCriteria: 0,
        penalty: 0,
        finalScore: 0,
        timestamp: new Date().toISOString(),
        confirmed: true,
        didNotShow: true,
      } as any);

      // Nota de un participante de la misma modalidad pero declarada en OTRA ronda.
      state.scores!.push({
        id: 'score-other-round',
        dancerId: 'dan-1',
        judgeId: 'usr-juez-2',
        roundId: 'round-otra',
        criteriaScores: { 'crit-tecnica': 9 },
        totalCriteria: 9,
        penalty: 0,
        finalScore: 9,
        timestamp: new Date().toISOString(),
        confirmed: true,
      } as any);

      const status = evaluateRoundQuorumStatus(round.id, state);
      assert.equal(status.evaluatedAssignedJudgeCount, 0);
      assert.equal(status.quorumReached, false);
      assert.throws(() => closeRound(round.id, {}, state, adminActor), QuorumNotSatisfiedError);
      assert.equal(round.status, 'open', 'Un cierre rechazado no debe cambiar el estado');
    });

    it('T72: finalize no publica una ronda que nunca fue cerrada', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-finalize-gate',
          name: 'Ronda gate de publicación',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        },
        state,
        adminActor
      );
      state.scores!.push({
        id: 'score-finalize-gate',
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        roundId: round.id,
        criteriaScores: { 'crit-tecnica': 8 },
        totalCriteria: 8,
        penalty: 0,
        finalScore: 8,
        timestamp: new Date().toISOString(),
        confirmed: true,
      } as any);

      assert.throws(
        () => finalizeRound(round.id, state, adminActor),
        (err: any) => err instanceof JudgePanelImmutabilityError && err.statusCode === 409
      );
      assert.equal(round.status, 'draft');
      assert.equal(state.auditLog!.some((a) => a.action === 'round_published'), false);
    });

    it('T73: reabrir limpia la dispensa de quórum y vuelve a exigir quórum real', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-reopen-override',
          name: 'Ronda reapertura con dispensa',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);
      state.scores!.push({
        id: 'score-reopen-override',
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        roundId: round.id,
        criteriaScores: { 'crit-tecnica': 8 },
        totalCriteria: 8,
        penalty: 0,
        finalScore: 8,
        timestamp: new Date().toISOString(),
        confirmed: true,
      } as any);

      const forced = closeRound(
        round.id,
        { forceClose: true, overrideReason: 'El segundo juez no pudo asistir por fuerza mayor' },
        state,
        adminActor
      );
      assert.equal(forced.overridden, true);
      assert.equal(round.quorumOverridden, true);

      reopenRound(round.id, 'Se reprogramó la ronda con el panel completo', state, superActor);
      assert.equal(round.status, 'scoring');
      assert.equal(round.quorumOverridden, false, 'La dispensa no debe sobrevivir a la reapertura');
      assert.equal(round.overrideReason, undefined);
      assert.throws(() => closeRound(round.id, {}, state, adminActor), QuorumNotSatisfiedError);
      assert.equal(
        state.auditLog!.some((a) => a.action === 'round_reopened' && a.roundId === round.id),
        true
      );
    });

    it('T74: reducir el panel sin ajustar el quórum se rechaza sin dejar el estado a medio mutar', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-panel-shrink',
          name: 'Ronda reducción de panel',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
            quorum: { mode: 'minimum_count', minJudgeCount: 3 },
          },
        },
        state,
        adminActor
      );

      assert.throws(
        () => updateJudgePanel(round.id, { assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'] }, state, adminActor),
        JudgePanelDomainError
      );
      assert.deepEqual(round.judgePanel.assignedJudgeIds, ['usr-juez-1', 'usr-juez-2', 'usr-juez-3']);
      assert.equal((round.judgePanel.quorum as any).minJudgeCount, 3);
    });

    it('T75: el snapshot congelado manda sobre mutaciones posteriores del panel', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-snapshot-authority',
          name: 'Ronda autoridad histórica',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);

      // Mutación directa del estado (la API ya la bloquea): el snapshot debe prevalecer.
      round.judgePanel.assignedJudgeIds = ['usr-juez-5'];
      const resolved = resolveEffectiveRoundPanel(round.id, state);
      assert.equal(resolved.source, 'round_snapshot');
      assert.deepEqual(resolved.panel.assignedJudgeIds, ['usr-juez-1', 'usr-juez-2']);
      assert.equal(resolved.isLocked, true);

      // El snapshot es una copia profunda: mutarlo no toca el panel vivo de la ronda.
      round.snapshot!.judgePanel.assignedJudgeIds.push('usr-juez-6');
      assert.deepEqual(
        round.judgePanel.assignedJudgeIds,
        ['usr-juez-5'],
        'El snapshot y el panel vivo no deben compartir referencias'
      );
    });

    it('T76: se rechazan identificadores de ronda peligrosos o malformados', () => {
      const state = createCleanTestState();
      for (const badId of ['__proto__', 'constructor', 'prototype', 'con espacio', 'guion/barra']) {
        assert.throws(
          () =>
            createRound(
              {
                id: badId,
                name: 'Ronda inválida',
                modalityId: 'mod-on1',
                judgePanel: {
                  assignedJudgeIds: ['usr-juez-1'],
                  quorum: { mode: 'minimum_count', minJudgeCount: 1 },
                },
              },
              state,
              adminActor
            ),
          JudgePanelDomainError,
          `El id "${badId}" debe rechazarse`
        );
      }
      assert.equal(state.rounds!.length, 0);
    });

    it('T77: POST /api/scores rechaza un roundId que no gobierna al participante (HTTP real)', async () => {
      const cookieAdmin = await loginCookie('admin');
      const createRes = await fetch(`${baseUrl}/api/rounds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          name: 'Ronda alcance HTTP',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        }),
      });
      assert.equal(createRes.status, 201);
      const { round } = await createRes.json();

      /*
       * Step 3F (D6/ADR-3F-006): el gate de calificación es POSITIVO. La ronda
       * debe abrirse antes de aceptar notas; en `draft` el servidor responde 409.
       */
      const draftScore = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: await loginCookie('juez1') },
        body: JSON.stringify({
          roundId: round.id,
          dancerId: 'dan-1',
          criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 9 },
        }),
      });
      assert.equal(draftScore.status, 409, 'Una ronda en draft no admite calificaciones');

      const openRes = await fetch(`${baseUrl}/api/rounds/${round.id}/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({}),
      });
      assert.equal(openRes.status, 200, await openRes.text());

      const cookieJuez = await loginCookie('juez1');

      const forged = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez },
        body: JSON.stringify({
          roundId: round.id,
          dancerId: 'dan-2', // modalidad mod-buga-open
          criteriaScores: { 'crit-tecnica': 8 },
        }),
      });
      assert.equal(forged.status, 403);
      const forgedBody = await forged.json();
      assert.match(forgedBody.error, /otra modalidad/i);

      const legit = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez },
        body: JSON.stringify({
          roundId: round.id,
          dancerId: 'dan-1', // modalidad mod-on1
          criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 9 },
        }),
      });
      const legitBody = await legit.json();
      assert.equal(legit.status, 200, JSON.stringify(legitBody));
      assert.equal(legitBody.score.roundId, round.id, 'La nota debe quedar atribuida a la ronda');
    });

    it('T78: los resultados usan el panel congelado y no cambian si se edita la modalidad', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-results-snapshot',
          name: 'Ronda resultados históricos',
          modalityId: 'mod-on1',
          judgePanel: {
            // usr-juez-4 NO pertenece al panel legacy de la modalidad.
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-4'],
            quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          },
        },
        state,
        adminActor
      );
      openRound(round.id, state, adminActor);

      for (const judgeId of ['usr-juez-1', 'usr-juez-4']) {
        state.scores!.push({
          id: `score-results-${judgeId}`,
          dancerId: 'dan-1',
          judgeId,
          roundId: round.id,
          criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
          totalCriteria: 9,
          penalty: 0,
          finalScore: 9,
          timestamp: new Date().toISOString(),
          confirmed: true,
        } as any);
      }

      const category = state.categories![0];
      const modality = category.modalities.find((m) => m.id === 'mod-on1')!;
      const frozenPanel = resolveEffectiveRoundPanel(round.id, state).panel.assignedJudgeIds;
      assert.deepEqual(frozenPanel, ['usr-juez-1', 'usr-juez-4']);

      const before = calculateRoundResults({
        category,
        modality,
        dancers: state.dancers!,
        scores: state.scores!,
        competition: null,
        judgePanel: frozenPanel,
      });
      assert.equal(before.rankedResults[0].judgeCount, 2, 'Ambos jueces del panel de ronda cuentan');

      // Edición administrativa posterior del panel legacy de la modalidad.
      modality.assignedJudgeIds = ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'];

      const after = calculateRoundResults({
        category,
        modality,
        dancers: state.dancers!,
        scores: state.scores!,
        competition: null,
        judgePanel: resolveEffectiveRoundPanel(round.id, state).panel.assignedJudgeIds,
      });
      assert.equal(
        after.rankedResults[0].judgeCount,
        2,
        'El resultado histórico conserva el panel congelado, no el panel vivo de la modalidad'
      );

      // Sin el panel histórico, el motor caería al panel de modalidad y perdería a usr-juez-4.
      const legacyView = calculateRoundResults({
        category,
        modality,
        dancers: state.dancers!,
        scores: state.scores!,
        competition: null,
      });
      assert.equal(legacyView.rankedResults[0].judgeCount, 1);
    });

    it('T79: una nota con roundId de otra ronda no bloquea el panel de una ronda nueva', () => {
      const state = createCleanTestState();
      const roundA = createRound(
        {
          id: 'round-lock-a',
          name: 'Ronda A',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        },
        state,
        adminActor
      );
      state.scores!.push({
        id: 'score-lock-a',
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        roundId: roundA.id,
        criteriaScores: { 'crit-tecnica': 8 },
        totalCriteria: 8,
        penalty: 0,
        finalScore: 8,
        timestamp: new Date().toISOString(),
        confirmed: true,
      } as any);

      const roundB = createRound(
        {
          id: 'round-lock-b',
          name: 'Ronda B',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-2'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        },
        state,
        adminActor
      );

      assert.doesNotThrow(() =>
        updateJudgePanel(roundB.id, { assignedJudgeIds: ['usr-juez-2', 'usr-juez-3'] }, state, adminActor)
      );
      assert.doesNotThrow(() => openRound(roundB.id, state, adminActor));
    });

    it('T81: no se puede cerrar ni publicar una ronda que nunca fue abierta', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-close-unopened',
          name: 'Ronda sin apertura',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        },
        state,
        adminActor
      );

      assert.throws(
        () => closeRound(round.id, {}, state, adminActor),
        (err: any) => err instanceof JudgePanelImmutabilityError && err.statusCode === 409
      );
      assert.equal(round.status, 'draft');
      assert.equal(round.snapshot, undefined, 'Sin apertura no hay snapshot que publicar');
    });

    it('T82: createRound rechaza una categoría que no contiene la modalidad', () => {
      const state = createCleanTestState();
      assert.throws(
        () =>
          createRound(
            {
              id: 'round-bad-category',
              name: 'Ronda categoría incoherente',
              categoryId: 'cat-inexistente',
              modalityId: 'mod-on1',
              judgePanel: {
                assignedJudgeIds: ['usr-juez-1'],
                quorum: { mode: 'minimum_count', minJudgeCount: 1 },
              },
            },
            state,
            adminActor
          ),
        JudgePanelDomainError
      );
      assert.equal(state.rounds!.length, 0);
    });

    it('T80: abrir dos veces la misma ronda no recaptura ni reemplaza su snapshot', () => {
      const state = createCleanTestState();
      const round = createRound(
        {
          id: 'round-double-open',
          name: 'Ronda apertura doble',
          modalityId: 'mod-on1',
          judgePanel: {
            assignedJudgeIds: ['usr-juez-1'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
        },
        state,
        adminActor
      );
      const first = openRound(round.id, state, adminActor);
      const capturedAt = first.snapshot.capturedAt;

      assert.throws(
        () => openRound(round.id, state, adminActor),
        (err: any) => err instanceof JudgePanelImmutabilityError && err.statusCode === 409
      );
      assert.equal(round.snapshot!.capturedAt, capturedAt);
      assert.equal(state.roundSnapshots![round.id].capturedAt, capturedAt);
    });

    it('T83: los resultados canónicos excluyen notas de otras rondas y el export las identifica', () => {
      const state = createCleanTestState();
      const roundDefinitions = [
        { id: 'round-prelim-result', name: 'Preliminary', type: 'preliminary' as const },
        { id: 'round-semi-result', name: 'Semifinal', type: 'semifinal' as const },
        { id: 'round-final-result', name: 'Final', type: 'final' as const },
      ];
      const roundScores = [6, 8, 9];
      const roundIds = roundDefinitions.map((definition) =>
        createRound(
          {
            ...definition,
            modalityId: 'mod-on1',
            categoryId: 'cat-salsa',
            judgePanel: {
              assignedJudgeIds: ['usr-juez-1'],
              quorum: { mode: 'minimum_count', minJudgeCount: 1 },
            },
          },
          state,
          adminActor
        ).id
      );
      assert.ok(
        state.rounds!.filter((round) => roundIds.includes(round.id)).every((round) => !round.legacyRoundKey),
        'Las rondas modernas no deben recibir la identidad reservada a migración legacy'
      );

      state.scores = roundIds.map((roundId, index) => ({
        id: `score-${roundId}`,
        roundId,
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez Uno',
        criteriaScores: { 'crit-tecnica': roundScores[index], 'crit-sabor': roundScores[index] },
        totalCriteria: roundScores[index],
        penalty: 0,
        finalScore: roundScores[index],
        timestamp: new Date().toISOString(),
        confirmed: true,
      }));
      state.scores.push({
        id: 'score-unscoped-legacy-result',
        dancerId: 'dan-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez Uno',
        criteriaScores: { 'crit-tecnica': 10, 'crit-sabor': 10 },
        totalCriteria: 10,
        penalty: 0,
        finalScore: 10,
        timestamp: new Date().toISOString(),
        confirmed: true,
      } as any);

      const category = state.categories![0];
      const modality = category.modalities.find((item) => item.id === 'mod-on1')!;
      const resultRounds = state.rounds!.filter((round) => roundIds.includes(round.id));
      assert.equal(
        isLegacyDefaultRound(resultRounds[0], [resultRounds[0]]),
        false,
        'Una ronda moderna única tampoco debe heredar notas sin identidad de ronda'
      );
      assert.deepEqual(
        resultRounds.map((round) => isLegacyDefaultRound(round, state.rounds)),
        [false, false, false],
        'Una clave legacy compartida no convierte todas las rondas modernas en rondas legacy'
      );
      const summaries = roundIds.map((roundId) =>
        calculateRoundResults({
          category,
          modality,
          dancers: state.dancers!,
          scores: state.scores!,
          roundId,
          judgePanel: ['usr-juez-1'],
          options: {
            includeLegacyUnscopedScores: isLegacyDefaultRound(
              state.rounds!.find((round) => round.id === roundId),
              state.rounds
            ),
          },
        })
      );
      assert.deepEqual(
        summaries.map((summary) => summary.rankedResults[0].finalNetScore),
        roundScores,
        'Cada cálculo debe usar únicamente la nota de su ronda'
      );
      assert.deepEqual(
        summaries.map((summary) => summary.rankedResults[0].judgeCount),
        [1, 1, 1]
      );

      const table = createOfficialResultsExportTable(
        summaries[1],
        {
          generatedAt: new Date().toISOString(),
          categoryName: category.name,
          modalityName: modality.name,
          roundId: roundIds[1],
          roundName: 'Semifinal',
          usesBibNumber: false,
          minScore: 5,
          maxScore: 10,
          decimals: 2,
        }
      );
      assert.equal(table.rows[0].roundId, roundIds[1]);
      assert.equal(table.rows[0].roundName, 'Semifinal');
      assert.ok(table.columns.some((column) => column.id === 'round'));
    });

    it('T84: Preliminary, Semifinal y Final conservan identidad, quórum y cambios independientes por ronda', async () => {
      const cookieAdmin = await loginCookie('admin');
      const cookieSuperadmin = await loginCookie('superadmin', 'super');
      const cookieJudge = await loginCookie('juez1');
      const cookieOtherJudge = await loginCookie('juez2');

      const addedDancer = await fetch(`${baseUrl}/api/dancers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          id: 'dan-round-target',
          name: 'Dancer Round Target',
          categoryId: 'cat-salsa',
          modalityId: 'mod-on1',
          bibNumber: '103',
        }),
      });
      assert.equal(addedDancer.status, 200);

      const definitions = [
        { name: 'Preliminary', type: 'preliminary' },
        { name: 'Semifinal', type: 'semifinal' },
        { name: 'Final', type: 'final' },
      ];
      const rounds: Array<{ id: string; name: string }> = [];
      for (const [index, definition] of definitions.entries()) {
        const created = await fetch(`${baseUrl}/api/rounds`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
          body: JSON.stringify({
            ...definition,
            categoryId: 'cat-salsa',
            modalityId: 'mod-on1',
            sequenceOrder: index + 1,
            judgePanel: {
              assignedJudgeIds: ['usr-juez-1'],
              quorum: { mode: 'minimum_count', minJudgeCount: 1 },
            },
          }),
        });
        assert.equal(created.status, 201);
        const { round } = await created.json();
        rounds.push({ id: round.id, name: round.name });

        const opened = await fetch(`${baseUrl}/api/rounds/${round.id}/open`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
          body: JSON.stringify({}),
        });
        assert.equal(opened.status, 200);
      }

      const submit = async (
        roundId: string,
        dancerId: string,
        score: number,
        expectedRevision?: number
      ) => {
        const response = await fetch(`${baseUrl}/api/scores`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookieJudge },
          body: JSON.stringify({
            roundId,
            dancerId,
            criteriaScores: {
              'crit-tecnica': score,
              'crit-sabor': score,
            },
            expectedRevision,
          }),
        });
        return { response, body: await response.json() };
      };

      const preliminary = await submit(rounds[0].id, 'dan-1', 6);
      const semifinal = await submit(rounds[1].id, 'dan-1', 8);
      const final = await submit(rounds[2].id, 'dan-1', 9);
      const semifinalTarget = await submit(rounds[1].id, 'dan-round-target', 7);
      for (const saved of [preliminary, semifinal, final, semifinalTarget]) {
        assert.equal(saved.response.status, 200, JSON.stringify(saved.body));
      }
      assert.notEqual(preliminary.body.score.id, semifinal.body.score.id);
      assert.notEqual(semifinal.body.score.id, final.body.score.id);

      const unauthorized = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieOtherJudge },
        body: JSON.stringify({
          roundId: rounds[2].id,
          dancerId: 'dan-1',
          criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
        }),
      });
      assert.equal(unauthorized.status, 403, 'Un juez fuera del panel de Final no debe escribir');

      const updatedPreliminary = await submit(rounds[0].id, 'dan-1', 7, 1);
      assert.equal(updatedPreliminary.response.status, 200, JSON.stringify(updatedPreliminary.body));
      assert.equal(updatedPreliminary.body.score.id, preliminary.body.score.id);
      assert.equal(updatedPreliminary.body.score.roundId, rounds[0].id);

      const correctedSemifinal = await fetch(`${baseUrl}/api/scores/administrative-correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          roundId: rounds[1].id,
          dancerId: 'dan-1',
          judgeId: 'usr-juez-1',
          criteriaScores: { 'crit-tecnica': 10, 'crit-sabor': 10 },
          reason: 'Corrección de verificación por ronda',
        }),
      });
      assert.equal(correctedSemifinal.status, 200);

      const absentFinal = await fetch(`${baseUrl}/api/scores/absent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJudge },
        body: JSON.stringify({
          roundId: rounds[2].id,
          dancerId: 'dan-1',
          criteriaIds: ['crit-tecnica', 'crit-sabor'],
          expectedRevision: 1,
        }),
      });
      assert.equal(absentFinal.status, 200);

      const transfer = await fetch(`${baseUrl}/api/scores/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          scoreId: updatedPreliminary.body.score.id,
          targetDancerId: 'dan-round-target',
          reason: 'Verificar identidad de ronda en traslado',
        }),
      });
      assert.equal(transfer.status, 200);
      const transferredBody = await transfer.json();
      assert.equal(transferredBody.score.roundId, rounds[0].id);
      assert.equal(transferredBody.score.transferredFrom.dancerId, 'dan-1');

      const deleteSemifinalTarget = await fetch(
        `${baseUrl}/api/scores/${semifinalTarget.body.score.id}`,
        { method: 'DELETE', headers: { Cookie: cookieSuperadmin } }
      );
      assert.equal(deleteSemifinalTarget.status, 200);

      const closedPreliminary = await fetch(`${baseUrl}/api/rounds/${rounds[0].id}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({}),
      });
      assert.equal(closedPreliminary.status, 200);
      const lateWrite = await submit(rounds[0].id, 'dan-round-target', 8, 1);
      assert.equal(lateWrite.response.status, 409);

      for (const round of rounds) {
        const response = await fetch(
          `${baseUrl}/api/rounds/${round.id}/quorum/status`,
          { headers: { Cookie: cookieAdmin } }
        );
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.quorumStatus.evaluatedJudgeCount, 1, `${round.name} debe tener su propio quorum`);
      }

      const readState = async (url: string, cookie: string) => {
        const response = await fetch(`${url}/api/state`, { headers: { Cookie: cookie } });
        assert.equal(response.status, 200);
        return response.json();
      };
      const beforeRestart = await readState(baseUrl, cookieAdmin);
      const testedRoundScores = beforeRestart.scores.filter((score: any) =>
        rounds.some((round) => round.id === score.roundId)
      );
      assert.equal(testedRoundScores.length, 3);
      assert.equal(testedRoundScores.find((s: any) => s.roundId === rounds[0].id)?.dancerId, 'dan-round-target');
      assert.equal(testedRoundScores.find((s: any) => s.roundId === rounds[1].id)?.isAdministrativeCorrection, true);
      assert.equal(testedRoundScores.find((s: any) => s.roundId === rounds[2].id)?.didNotShow, true);

      const restartedApp = createApp({ dbPath: tempDbPath, isProduction: false });
      const restartedServer = http.createServer(restartedApp);
      await new Promise<void>((resolve) => {
        restartedServer.listen(0, '127.0.0.1', resolve);
      });
      try {
        const address = restartedServer.address() as any;
        const restartedUrl = `http://127.0.0.1:${address.port}`;
        const restartedAdminRes = await fetch(`${restartedUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'admin' }),
        });
        assert.equal(restartedAdminRes.status, 200);
        const restartedCookie = restartedAdminRes.headers.get('set-cookie')?.split(';')[0] || '';
        const afterRestart = await readState(restartedUrl, restartedCookie);
        assert.deepEqual(
          afterRestart.scores
            .filter((score: any) => rounds.some((round) => round.id === score.roundId))
            .map((score: any) => score.roundId)
            .sort(),
          [rounds[0].id, rounds[1].id, rounds[2].id].sort(),
          'La identidad de ronda debe sobrevivir al reinicio de persistencia'
        );
      } finally {
        await new Promise<void>((resolve) => restartedServer.close(() => resolve()));
      }
    });

    it('T85: los resultados y avisos de empate usan el tipo de la ronda seleccionada', () => {
      const state = createCleanTestState();
      const category = state.categories![0];
      const modality = category.modalities.find((item) => item.id === 'mod-on1')!;
      modality.roundType = 'semifinal';

      const createTypedRound = (id: string, name: string, type: 'final' | 'semifinal') =>
        createRound(
          {
            id,
            name,
            type,
            modalityId: modality.id,
            categoryId: category.id,
            judgePanel: {
              assignedJudgeIds: ['usr-juez-1'],
              quorum: { mode: 'minimum_count', minJudgeCount: 1 },
            },
          },
          state,
          adminActor
        );

      const finalRound = createTypedRound('round-type-final', 'Final', 'final');
      const semifinalRound = createTypedRound('round-type-semifinal', 'Semifinal', 'semifinal');
      const firstDancer = state.dancers!.find(
        (dancer) => dancer.categoryId === category.id && dancer.modalityId === modality.id
      )!;
      const secondDancer = {
        ...firstDancer,
        id: 'dan-round-type-tie',
        name: 'Participante empatado',
      };
      const dancers = [firstDancer, secondDancer];
      const scores = [
        { roundId: finalRound.id, dancerId: firstDancer.id, finalScore: 9, totalCriteria: 9 },
        { roundId: finalRound.id, dancerId: secondDancer.id, finalScore: 9, totalCriteria: 9 },
        { roundId: semifinalRound.id, dancerId: firstDancer.id, finalScore: 8, totalCriteria: 8 },
        { roundId: semifinalRound.id, dancerId: secondDancer.id, finalScore: 8, totalCriteria: 8 },
      ].map((score, index) => ({
        id: `round-type-score-${index}`,
        judgeId: 'usr-juez-1',
        judgeName: 'Juez Uno',
        criteriaScores: {},
        penalty: 0,
        timestamp: new Date().toISOString(),
        confirmed: true,
        ...score,
      }));

      const calculateFor = (round: typeof finalRound | typeof semifinalRound) =>
        calculateSelectedRoundResults({
          category,
          modality,
          dancers,
          scores,
          round,
          judgePanel: ['usr-juez-1'],
        });

      const finalSummary = calculateFor(finalRound);
      const semifinalSummary = calculateFor(semifinalRound);

      assert.equal(finalSummary.roundType, 'final');
      assert.equal(finalSummary.tieDetectionResult.hasDebateTies, true);
      assert.equal(semifinalSummary.roundType, 'semifinal');
      assert.equal(semifinalSummary.tieDetectionResult.hasDebateTies, false);
    });

    it('B4-FIX3: panel legacy migrado vacío usa el panel vivo, pero un snapshot vacío sigue siendo autoridad', () => {
      const state = createCleanTestState();
      const category = state.categories![0];
      const modality = category.modalities.find((item) => item.id === 'mod-on1')!;
      modality.assignedJudgeIds = ['usr-juez-2'];
      const legacyRoundId = `round-${category.id}-${modality.id}`;
      const legacyRound: Round = {
        id: legacyRoundId,
        categoryId: category.id,
        modalityId: modality.id,
        name: 'Legacy migrated round',
        type: 'final',
        sequenceOrder: 1,
        status: 'draft',
        rulesetVersionId: 'ruleset-legacy-v1',
        legacyRoundKey: `${category.id}_${modality.id}`,
        isPanelLocked: false,
        judgePanel: {
          roundId: legacyRoundId,
          assignedJudgeIds: [],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
      };
      state.rounds!.push(legacyRound);

      const legacyPanel = resolveEffectiveRoundPanel(legacyRound.id, state);
      assert.equal(legacyPanel.source, 'modality_fallback');
      assert.deepEqual(legacyPanel.panel.assignedJudgeIds, ['usr-juez-2']);
      assert.equal(
        resolvePanelForModalityFromRounds(modality.id, [legacyRound]),
        undefined,
        'Podio y exportación deben poder aplicar el fallback de modalidad legacy'
      );
      assert.equal(
        validateJudgeScoringAuthorization(legacyRound.id, 'usr-juez-2', state, {
          dancerId: 'dan-1',
          modalityId: modality.id,
          categoryId: category.id,
        }).authorized,
        true
      );

      const modernRound: Round = {
        ...legacyRound,
        id: 'modern-empty-snapshot',
        name: 'Modern empty snapshot',
        legacyRoundKey: undefined,
        snapshot: { judgePanel: { ...legacyRound.judgePanel, roundId: 'modern-empty-snapshot' } } as any,
      };
      state.rounds!.push(modernRound);
      state.roundSnapshots![modernRound.id] = modernRound.snapshot!;

      const modernPanel = resolveEffectiveRoundPanel(modernRound.id, state);
      assert.equal(modernPanel.source, 'round_snapshot');
      assert.deepEqual(modernPanel.panel.assignedJudgeIds, []);
      assert.deepEqual(
        resolvePanelForModalityFromRounds(modality.id, [modernRound], modernRound.id, {
          [modernRound.id]: modernRound.snapshot!,
        }),
        [],
        'Un snapshot moderno vacío sigue siendo autoridad para podio y exportación'
      );
      const summary = calculateRoundResults({
        category,
        modality,
        dancers: state.dancers!,
        scores: [],
        judgePanel: [],
        roundId: modernRound.id,
        roundType: modernRound.type,
      });
      assert.deepEqual(summary.assignedJudgeIds, []);
      assert.equal(summary.hasAssignedPanel, false);
      const modernEmptyAliasRound: Round = {
        ...modernRound,
        id: 'modern-empty-alias-round',
        legacyRoundKey: undefined,
        snapshot: undefined,
      };
      state.rounds = [modernEmptyAliasRound];
      const aliasPanel = resolveEffectiveRoundPanel(modality.id, state);
      assert.equal(aliasPanel.source, 'round_panel');
      assert.deepEqual(aliasPanel.panel.assignedJudgeIds, []);
    });

    it('B4-T01–T10: las operaciones modernas mantienen la autoridad histórica al mutar el panel y aislan A/B', async () => {
      const cookieAdmin = await loginCookie('admin');
      const cookieJ1 = await loginCookie('juez1');
      const cookieJ4 = await loginCookie('juez4');
      const categoryId = 'cat-salsa';
      const modalityId = 'mod-on1';
      const roundKey = `${categoryId}_${modalityId}`;

      const createRoundHttp = async (id: string, judgeId: string) => {
        const response = await fetch(`${baseUrl}/api/rounds`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
          body: JSON.stringify({
            id,
            name: id,
            type: 'final',
            modalityId,
            judgePanel: {
              assignedJudgeIds: [judgeId],
              quorum: { mode: 'minimum_count', minJudgeCount: 1 },
            },
          }),
        });
        assert.equal(response.status, 201);
        return (await response.json()).round;
      };
      const roundA = await createRoundHttp('b4-round-a', 'usr-juez-1');
      const roundB = await createRoundHttp('b4-round-b', 'usr-juez-4');

      for (const round of [roundA, roundB]) {
        const opened = await fetch(`${baseUrl}/api/rounds/${round.id}/open`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
          body: JSON.stringify({}),
        });
        assert.equal(opened.status, 200);
      }

      const newDancers = [
        { id: 'b4-transfer-target', name: 'Transfer Target' },
        { id: 'b4-tie-one', name: 'Tie One' },
        { id: 'b4-tie-two', name: 'Tie Two' },
        { id: 'b4-absence', name: 'Absence Participant' },
      ];
      for (const dancer of newDancers) {
        const created = await fetch(`${baseUrl}/api/dancers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
          body: JSON.stringify({ ...dancer, categoryId, modalityId }),
        });
        assert.equal(created.status, 200);
      }

      const categoriesResponse = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: cookieAdmin },
      });
      const state = await categoriesResponse.json();
      const changedCategories = state.categories.map((category: any) =>
        category.id !== categoryId
          ? category
          : {
              ...category,
              modalities: category.modalities.map((modality: any) =>
                modality.id === modalityId
                  ? { ...modality, assignedJudgeIds: ['usr-juez-4', 'usr-juez-5', 'usr-juez-6'] }
                  : modality
              ),
            }
      );
      const panelChanged = await fetch(`${baseUrl}/api/categories`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({ categories: changedCategories }),
      });
      assert.equal(panelChanged.status, 200);

      const presenceA = await fetch(`${baseUrl}/api/judge/presence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ1 },
        body: JSON.stringify({
          roundId: roundA.id,
          dancerId: 'dan-1',
          categoryId,
          modalityId,
        }),
      });
      assert.equal(presenceA.status, 200);
      const presenceB = await fetch(`${baseUrl}/api/judge/presence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({
          roundId: roundB.id,
          dancerId: 'dan-1',
          categoryId,
          modalityId,
        }),
      });
      assert.equal(presenceB.status, 200);
      const unscopedPresence = await fetch(`${baseUrl}/api/judge/presence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({ dancerId: 'dan-1', categoryId, modalityId }),
      });
      assert.equal(unscopedPresence.status, 400);
      const retroactivePresence = await fetch(`${baseUrl}/api/judge/presence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({
          roundId: roundA.id,
          dancerId: 'dan-1',
          categoryId,
          modalityId,
        }),
      });
      assert.equal(retroactivePresence.status, 403);
      const monitoringResponse = await fetch(`${baseUrl}/api/monitoring/judges`, {
        headers: { Cookie: cookieAdmin },
      });
      assert.equal(monitoringResponse.status, 200);
      const monitoring = await monitoringResponse.json();
      assert.deepEqual(
        monitoring.rounds.map((group: any) => group.roundId).sort(),
        [roundA.id, roundB.id].sort()
      );

      const submitScore = async (roundId: string, dancerId: string, cookie: string, score: number) =>
        fetch(`${baseUrl}/api/scores`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            roundId,
            dancerId,
            criteriaScores: { 'crit-tecnica': score, 'crit-sabor': score },
          }),
        });
      const scoreA = await submitScore(roundA.id, 'dan-1', cookieJ1, 8);
      const scoreABody = await scoreA.json();
      assert.equal(scoreA.status, 200, JSON.stringify(scoreABody));
      assert.equal(scoreABody.score.roundId, roundA.id);

      const scoreB = await submitScore(roundB.id, 'dan-1', cookieJ4, 7);
      assert.equal(scoreB.status, 200);
      const tieOne = await submitScore(roundA.id, 'b4-tie-one', cookieJ1, 9);
      const tieTwo = await submitScore(roundA.id, 'b4-tie-two', cookieJ1, 9);
      assert.equal(tieOne.status, 200);
      assert.equal(tieTwo.status, 200);

      const absence = await fetch(`${baseUrl}/api/scores/absent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ1 },
        body: JSON.stringify({ roundId: roundA.id, dancerId: 'b4-absence', criteriaIds: [] }),
      });
      assert.equal(absence.status, 200);
      const absenceFromNewJudge = await fetch(`${baseUrl}/api/scores/absent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({ roundId: roundA.id, dancerId: 'b4-absence', criteriaIds: [] }),
      });
      assert.equal(absenceFromNewJudge.status, 403);

      const correction = await fetch(`${baseUrl}/api/scores/administrative-correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          roundId: roundA.id,
          dancerId: 'dan-1',
          judgeId: 'usr-juez-1',
          criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
          reason: 'B4 historical correction',
        }),
      });
      assert.equal(correction.status, 200);
      const retroactiveCorrection = await fetch(`${baseUrl}/api/scores/administrative-correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          roundId: roundA.id,
          dancerId: 'dan-1',
          judgeId: 'usr-juez-4',
          criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
          reason: 'Judge added after Round A opened',
        }),
      });
      assert.equal(retroactiveCorrection.status, 403);

      const transfer = await fetch(`${baseUrl}/api/scores/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          scoreId: scoreABody.score.id,
          targetDancerId: 'b4-transfer-target',
          reason: 'Correct participant attribution',
        }),
      });
      const transferBody = await transfer.json();
      assert.equal(transfer.status, 200, JSON.stringify(transferBody));
      assert.equal(transferBody.score.roundId, roundA.id);

      const voteA = await fetch(`${baseUrl}/api/podium/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ1 },
        body: JSON.stringify({ roundId: roundA.id, roundKey, approved: true }),
      });
      assert.equal(voteA.status, 200);
      const voteB = await fetch(`${baseUrl}/api/podium/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({ roundId: roundB.id, roundKey, approved: true }),
      });
      assert.equal(voteB.status, 200);
      const voteFromNewJudge = await fetch(`${baseUrl}/api/podium/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({ roundId: roundA.id, roundKey, approved: true }),
      });
      assert.equal(voteFromNewJudge.status, 403);
      const unscopedVote = await fetch(`${baseUrl}/api/podium/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({ roundKey, approved: true }),
      });
      assert.equal(unscopedVote.status, 400);
      const forgedRoundVote = await fetch(`${baseUrl}/api/podium/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ1 },
        body: JSON.stringify({ roundId: 'b4-forged-round', roundKey, approved: true }),
      });
      assert.equal(forgedRoundVote.status, 404);
      const mismatchedRoundKeyVote = await fetch(`${baseUrl}/api/podium/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ1 },
        body: JSON.stringify({
          roundId: roundA.id,
          roundKey: `${categoryId}_mod-buga-open`,
          approved: true,
        }),
      });
      assert.equal(mismatchedRoundKeyVote.status, 403);

      const messageA = await fetch(`${baseUrl}/api/debate/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ1 },
        body: JSON.stringify({ roundId: roundA.id, roundKey, message: 'Round A discussion' }),
      });
      assert.equal(messageA.status, 200);
      const messageB = await fetch(`${baseUrl}/api/debate/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({ roundId: roundB.id, roundKey, message: 'Round B discussion' }),
      });
      assert.equal(messageB.status, 200);
      const messageFromNewJudge = await fetch(`${baseUrl}/api/debate/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({ roundId: roundA.id, roundKey, message: 'Unauthorized Round A discussion' }),
      });
      assert.equal(messageFromNewJudge.status, 403);
      const unscopedMessage = await fetch(`${baseUrl}/api/debate/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ4 },
        body: JSON.stringify({ roundKey, message: 'Missing round identity' }),
      });
      assert.equal(unscopedMessage.status, 400);

      const tieResolution = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ1 },
        body: JSON.stringify({
          roundId: roundA.id,
          roundKey,
          resolution: {
            method: 'jury_deliberation',
            participatingJudgeIds: ['usr-juez-1'],
            resolvedRanking: [
              // Q3: los dos empataron en los puestos 1-2; una resolución humana válida
              // debe ser una permutación EXACTA de esos puestos (sin duplicados). El
              // `1` en ambos no resuelve nada y la validación estricta lo rechaza (400).
              { participantId: 'b4-tie-one', assignedRank: 1 },
              { participantId: 'b4-tie-two', assignedRank: 2 },
            ],
            justificationNotes: 'Human panel decision',
          },
        }),
      });
      const tieResolutionBody = await tieResolution.json();
      assert.equal(tieResolution.status, 200, JSON.stringify(tieResolutionBody));

      // T11 / Q3: la permutación estricta NO se debilita. Reutiliza un resolvedRanking
      // inválido (mismo puesto para ambos) y debe seguir rechazándose con 400.
      const duplicateRankRes = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ1 },
        body: JSON.stringify({
          roundId: roundA.id,
          roundKey,
          resolution: {
            method: 'jury_deliberation',
            participatingJudgeIds: ['usr-juez-1'],
            resolvedRanking: [
              { participantId: 'b4-tie-one', assignedRank: 1 },
              { participantId: 'b4-tie-two', assignedRank: 1 },
            ],
            justificationNotes: 'Ranks duplicados: debe rechazarse',
          },
        }),
      });
      assert.equal(duplicateRankRes.status, 400, JSON.stringify(await duplicateRankRes.clone().json().catch(() => null)));
      const duplicateRankBody = await duplicateRankRes.json();
      assert.match(duplicateRankBody.error, /permutación exacta/i);

      const unscopedTieResolution = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJ1 },
        body: JSON.stringify({ roundKey, resolution: {} }),
      });
      assert.equal(unscopedTieResolution.status, 400);

      const finalStateResponse = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: cookieAdmin },
      });
      const finalState = await finalStateResponse.json();
      assert.deepEqual(
        finalState.podiumVotes.filter((vote: any) => vote.roundId === roundA.id).map((vote: any) => vote.judgeId),
        ['usr-juez-1']
      );
      assert.deepEqual(
        finalState.podiumVotes.filter((vote: any) => vote.roundId === roundB.id).map((vote: any) => vote.judgeId),
        ['usr-juez-4']
      );
      assert.equal(finalState.debateMessages.filter((message: any) => message.roundId === roundA.id).length, 1);
      assert.equal(finalState.debateMessages.filter((message: any) => message.roundId === roundB.id).length, 1);
      assert.equal(finalState.tieResolutions[roundA.id].roundId, roundA.id);
      assert.deepEqual(finalState.roundSnapshots[roundA.id].judgePanel.assignedJudgeIds, ['usr-juez-1']);
      assert.deepEqual(finalState.roundSnapshots[roundB.id].judgePanel.assignedJudgeIds, ['usr-juez-4']);
      assert.equal(finalState.judgeActiveDancers['usr-juez-1'].roundId, roundA.id);
      assert.equal(finalState.judgeActiveDancers['usr-juez-4'].roundId, roundB.id);
      const roundsWithMapOnlySnapshot = finalState.rounds.map((round: any) =>
        round.id === roundA.id ? { ...round, snapshot: undefined } : round
      );
      assert.deepEqual(
        resolvePanelForModalityFromRounds(
          modalityId,
          roundsWithMapOnlySnapshot,
          roundA.id,
          finalState.roundSnapshots
        ),
        ['usr-juez-1']
      );
      const historicalConvocation = {
        id: 'b4-convocation-a',
        roundId: roundA.id,
        roundKey,
        userId: 'usr-juez-7',
        message: '🚨 Convocatoria formal de debate',
        timestamp: new Date().toISOString(),
        isConvocation: true,
      };
      assert.equal(
        shouldNotifyJudgeOfConvocation(
          historicalConvocation,
          { id: 'usr-juez-1', role: 'judge' },
          finalState.categories,
          { rounds: roundsWithMapOnlySnapshot, roundSnapshots: finalState.roundSnapshots }
        ),
        true
      );
      assert.equal(
        shouldNotifyJudgeOfConvocation(
          historicalConvocation,
          { id: 'usr-juez-4', role: 'judge' },
          finalState.categories,
          { rounds: roundsWithMapOnlySnapshot, roundSnapshots: finalState.roundSnapshots }
        ),
        false
      );
    });

    it('B4-FIX3: preserva políticas legacy por endpoint y califica sin roundId tras configurar el panel', async () => {
      const legacyState = createCleanTestState();
      const legacyModality = legacyState.categories![0].modalities.find(
        (item) => item.id === 'mod-buga-open'
      )!;
      legacyModality.assignedJudgeIds = [];
      legacyModality.roundType = 'final';
      legacyState.podiumVotes!.push({
        id: 'legacy-unscoped-admin-vote',
        roundKey: 'cat-salsa_mod-buga-open',
        judgeId: 'usr-admin',
        judgeName: 'Admin User',
        approved: false,
        timestamp: new Date().toISOString(),
      });

      const isolatedDbPath = path.join(
        os.tmpdir(),
        `danza_step3e_legacy_panel_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
      );
      fs.writeFileSync(isolatedDbPath, JSON.stringify(legacyState, null, 2), 'utf-8');
      const isolatedServer = http.createServer(
        createApp({ dbPath: isolatedDbPath, isProduction: false })
      );
      let isolatedBaseUrl = '';

      try {
        await new Promise<void>((resolve) => {
          isolatedServer.listen(0, '127.0.0.1', () => {
            const address = isolatedServer.address() as any;
            isolatedBaseUrl = `http://127.0.0.1:${address.port}`;
            resolve();
          });
        });

        const login = async (username: string): Promise<string> => {
          const response = await fetch(`${isolatedBaseUrl}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password: username }),
          });
          assert.equal(response.status, 200);
          return response.headers.get('set-cookie')?.split(';')[0] || '';
        };
        const adminCookie = await login('admin');
        const judgeCookie = await login('juez4');
        const legacyRoundId = `round-cat-salsa-mod-buga-open`;
        const roundKey = 'cat-salsa_mod-buga-open';

        const initialStateResponse = await fetch(`${isolatedBaseUrl}/api/state`, {
          headers: { Cookie: adminCookie },
        });
        const initialState = await initialStateResponse.json();
        const migratedRound = initialState.rounds.find((round: Round) => round.id === legacyRoundId);
        assert.ok(migratedRound);
        assert.deepEqual(migratedRound.judgePanel.assignedJudgeIds, []);
        assert.equal(initialState.roundSnapshots[legacyRoundId], undefined);

        const presence = await fetch(`${isolatedBaseUrl}/api/judge/presence`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
          body: JSON.stringify({
            dancerId: 'dan-2',
            categoryId: 'cat-salsa',
            modalityId: 'mod-buga-open',
          }),
        });
        assert.equal(presence.status, 403);

        const vote = await fetch(`${isolatedBaseUrl}/api/podium/vote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
          body: JSON.stringify({ roundKey, approved: true }),
        });
        assert.equal(vote.status, 200);
        const voteBody = await vote.json();
        assert.equal(voteBody.vote.roundId, legacyRoundId);
        assert.equal(voteBody.vote.approved, true);
        const firstVoteStateResponse = await fetch(`${isolatedBaseUrl}/api/state`, {
          headers: { Cookie: adminCookie },
        });
        const firstVoteState = await firstVoteStateResponse.json();
        assert.equal(
          firstVoteState.podiumVotes.filter(
            (item: any) => item.judgeId === 'usr-admin' && item.roundKey === roundKey
          ).length,
          1,
          'El voto legacy sin roundId debe ser reemplazado, no conservarse como duplicado'
        );

        const explicitVote = await fetch(`${isolatedBaseUrl}/api/podium/vote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
          body: JSON.stringify({ roundId: legacyRoundId, roundKey, approved: false }),
        });
        assert.equal(explicitVote.status, 200);
        const voteStateResponse = await fetch(`${isolatedBaseUrl}/api/state`, {
          headers: { Cookie: adminCookie },
        });
        const voteState = await voteStateResponse.json();
        assert.equal(
          voteState.podiumVotes.filter((item: any) => item.roundId === legacyRoundId).length,
          1
        );

        const message = await fetch(`${isolatedBaseUrl}/api/debate/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
          body: JSON.stringify({ roundKey, message: 'Legacy administrative discussion' }),
        });
        assert.equal(message.status, 200);
        const messageBody = await message.json();
        assert.equal(messageBody.message.roundId, legacyRoundId);

        const emptyPanelTieResolution = await fetch(`${isolatedBaseUrl}/api/podium/tie-resolution`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
          body: JSON.stringify({
            roundKey,
            resolution: {
              method: 'jury_deliberation',
              participatingJudgeIds: ['usr-juez-4'],
              resolvedRanking: [{ participantId: 'dan-2', assignedRank: 1 }],
              justificationNotes: 'No panel configured',
            },
          }),
        });
        assert.equal(emptyPanelTieResolution.status, 400);

        const mismatch = await fetch(`${isolatedBaseUrl}/api/podium/vote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
          body: JSON.stringify({
            roundKey,
            categoryId: 'cat-other',
            approved: true,
          }),
        });
        assert.equal(mismatch.status, 403);

        const mismatchedModality = await fetch(`${isolatedBaseUrl}/api/podium/vote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
          body: JSON.stringify({
            roundKey,
            modalityId: 'mod-on1',
            approved: true,
          }),
        });
        assert.equal(mismatchedModality.status, 403);

        const changedCategories = initialState.categories.map((category: any) =>
          category.id !== 'cat-salsa'
            ? category
            : {
                ...category,
                modalities: category.modalities.map((modality: any) =>
                  modality.id === 'mod-buga-open'
                    ? { ...modality, assignedJudgeIds: ['usr-juez-4'] }
                    : modality
                ),
              }
        );
        const updatePanel = await fetch(`${isolatedBaseUrl}/api/categories`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
          body: JSON.stringify({ categories: changedCategories }),
        });
        assert.equal(updatePanel.status, 200);

        const legacyScore = await fetch(`${isolatedBaseUrl}/api/scores`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
          body: JSON.stringify({
            dancerId: 'dan-2',
            criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
          }),
        });
        const legacyScoreBody = await legacyScore.json();
        assert.equal(legacyScore.status, 200, JSON.stringify(legacyScoreBody));
        assert.equal(legacyScoreBody.score.roundId, legacyRoundId);
      } finally {
        await new Promise<void>((resolve) => isolatedServer.close(() => resolve()));
        if (fs.existsSync(isolatedDbPath)) fs.unlinkSync(isolatedDbPath);
      }
    });
  });

  // ==========================================================================
  // SUITE 10: Physical Database Integrity (T67 - T70)
  // ==========================================================================
  describe('Suite 10: Physical Database Integrity (T67 - T70)', () => {
    it('T67: server_db.json físico no ha sido modificado y conserva exactamente su MD5 oficial', () => {
      const currentMd5 = computeMd5(OFFICIAL_DB_PATH);
      assert.equal(
        currentMd5,
        EXPECTED_OFFICIAL_MD5,
        'CRÍTICO: server_db.json ha sido alterado. Esperado: ' +
          EXPECTED_OFFICIAL_MD5 +
          ', Actual: ' +
          currentMd5
      );
    });
  });
});
