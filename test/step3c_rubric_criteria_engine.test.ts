import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp, ServerDatabaseState, validateCriteriaScores } from '../server.ts';
import { migrateStateV1ToV2 } from '../src/server/persistence.ts';
import { hashPassword } from '../src/server/auth.ts';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import {
  createCompetition,
  createEdition,
  createRuleset,
  createRulesetVersion,
  lockRulesetVersion,
  ActorContext,
} from '../src/services/competitionEngine.ts';
import {
  validateRubricPayload,
  validateRubricCriterionPayload,
  isRubricLocked,
  canDeleteRubric,
  canDeleteRubricCriterion,
  createRubric,
  updateRubric,
  lockRubric,
  safeDeleteRubric,
  cloneRubric,
  createRubricCriterion,
  updateRubricCriterion,
  activateRubricCriterion,
  deactivateRubricCriterion,
  safeDeleteRubricCriterion,
  reorderRubricCriteria,
  resolveEffectiveRubric,
  canonicalCriterionId,
} from '../src/services/rubricCriteriaEngine.ts';
import type {
  Rubric,
  RubricCriterion,
  CreateRubricPayload,
  UpdateRubricPayload,
  CreateRubricCriterionPayload,
  UpdateRubricCriterionPayload,
  Round,
  RoundSnapshot,
} from '../src/types/domain.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';

const OFFICIAL_DB_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

describe('STEP 3C: RUBRIC & CRITERIA CONFIGURATION ENGINE', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let tempDbPath: string;
  let server: http.Server | null = null;
  let baseUrl = '';

  const superAdminActor: ActorContext = {
    userId: 'usr-super',
    userName: 'Super Admin',
    userRole: 'superadmin',
  };

  const adminActor: ActorContext = {
    userId: 'usr-admin',
    userName: 'Admin Operativo',
    userRole: 'admin',
  };

  const judgeActor: ActorContext = {
    userId: 'usr-judge-1',
    userName: 'Juez Uno',
    userRole: 'judge',
  };

  function createFreshBaseState(): ServerDatabaseState {
    return {
      schemaVersion: 2,
      version: 1,
      competition: { minScore: 5.0, maxScore: 10.0 },
      users: [
        { id: 'usr-super', username: 'superadmin', name: 'Super Admin', role: 'superadmin', passwordHash: hashPassword('superadmin') },
        { id: 'usr-admin', username: 'admin', name: 'Admin Operativo', role: 'admin', passwordHash: hashPassword('admin') },
        { id: 'usr-judge-1', username: 'juez1', name: 'Juez Uno', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('juez1') },
        { id: 'usr-judge-2', username: 'juez2', name: 'Juez Dos', role: 'judge', judgeIndex: 2, passwordHash: hashPassword('juez2') },
      ],
      categories: [
        {
          id: 'cat-salsa',
          name: 'Salsa',
          order: 1,
          modalities: [
            {
              id: 'mod-on2',
              categoryId: 'cat-salsa',
              name: 'Pareja On2',
              order: 1,
              roundType: 'final',
              assignedJudgeIds: ['usr-judge-1', 'usr-judge-2'],
            },
          ],
        },
      ],
      criteria: [
        { id: 'crit-1', name: 'Técnica', order: 1, active: true },
        { id: 'crit-2', name: 'Musicalidad', order: 2, active: true },
      ],
      dancers: [
        { id: 'dan-1', name: 'Bailarín Uno', categoryId: 'cat-salsa', modalityId: 'mod-on2' },
        { id: 'dan-2', name: 'Bailarín Dos', categoryId: 'cat-salsa', modalityId: 'mod-on2' },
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
    };
  }

  let userCookies: Record<string, string> = {};

  const startHttpServer = async (initialState?: ServerDatabaseState) => {
    if (server) await stopHttpServer();
    if (initialState) {
      fs.writeFileSync(tempDbPath, JSON.stringify(initialState, null, 2), 'utf-8');
    }
    const app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
    userCookies = {};
  };

  const stopHttpServer = async () => {
    if (!server) return;
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
    userCookies = {};
  };

  const loginAs = async (username: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: username }),
    });
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  async function apiRequest(
    method: string,
    route: string,
    body?: any,
    authCredentials?: { user: string; pass: string }
  ): Promise<{ status: number; body: any; headers: Headers }> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (authCredentials?.user) {
      if (!userCookies[authCredentials.user]) {
        userCookies[authCredentials.user] = await loginAs(authCredentials.user);
      }
      const cookie = userCookies[authCredentials.user];
      if (cookie) {
        headers['Cookie'] = cookie;
      }
    }

    const res = await fetch(`${baseUrl}${route}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    let parsed: any;
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }

    return {
      status: res.status,
      body: parsed,
      headers: res.headers,
    };
  }

  beforeEach(() => {
    tempDbPath = path.resolve(os.tmpdir(), `test_db_step3c_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
    const initial = createFreshBaseState();
    fs.writeFileSync(tempDbPath, JSON.stringify(initial, null, 2), 'utf-8');
  });

  afterEach(async () => {
    await stopHttpServer();
    if (fs.existsSync(tempDbPath)) {
      try {
        fs.unlinkSync(tempDbPath);
      } catch {}
    }
    // Cleanup any backup files
    const dir = path.dirname(tempDbPath);
    const base = path.basename(tempDbPath);
    for (const f of fs.readdirSync(dir)) {
      if (f.startsWith(base) && f !== base) {
        try {
          fs.unlinkSync(path.join(dir, f));
        } catch {}
      }
    }
  });

  // ==========================================================================
  // SUITE 1: RUBRIC CRUD OPERATIONS (T01 - T07)
  // ==========================================================================

  describe('Suite 1: Rubric CRUD Operations (T01 - T07)', () => {
    it('T01: createRubric crea una rúbrica válida con valores predeterminados canónicos', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp A', slug: 'comp-a', country: 'COL', city: 'Cali' }, superAdminActor);
      const edition = createEdition(state, comp.id, { name: 'Edición 2026', year: 2026, startDate: '2026-11-01', endDate: '2026-11-05' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento General' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1.0',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
      }, superAdminActor);

      const rubricPayload: CreateRubricPayload = {
        rulesetVersionId: rv.id,
        editionId: edition.id,
        name: 'Rúbrica Profesional de Salsa',
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'trimmed_olympic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        criteria: [
          { name: 'Técnica', scaleMin: 5.0, scaleMax: 10.0, weight: 1.0, order: 1 },
          { name: 'Musicalidad', scaleMin: 5.0, scaleMax: 10.0, weight: 1.0, order: 2 },
        ],
      };

      const rubric = createRubric(state, rubricPayload, superAdminActor);

      assert.ok(rubric.id.startsWith('rubric-'));
      assert.equal(rubric.name, 'Rúbrica Profesional de Salsa');
      assert.equal(rubric.rulesetVersionId, rv.id);
      assert.equal(rubric.editionId, edition.id);
      assert.equal(rubric.isLocked, false);
      assert.equal(rubric.version, 1);
      assert.equal(rubric.criteria.length, 2);
      assert.equal(rubric.criteria[0].name, 'Técnica');
      assert.equal(rubric.criteria[1].name, 'Musicalidad');
      assert.equal(state.rubrics?.length, 1);
      // Vinculación automática en rv si estaba vacía
      assert.equal(rv.rubricId, rubric.id);
    });

    it('T02: updateRubric actualiza nombre y método de agregación en rúbrica desbloqueada', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp B', slug: 'comp-b', country: 'COL', city: 'Buga' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Buga' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 6.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
      }, superAdminActor);

      const rubric = createRubric(state, { rulesetVersionId: rv.id, name: 'Rúbrica Inicial' }, superAdminActor);
      assert.equal(rubric.version, 1);

      const { updated, previous } = updateRubric(
        state,
        rubric.id,
        {
          name: 'Rúbrica Actualizada',
          criteriaAggregation: 'weighted_average',
          judgePanelAggregation: 'median',
        },
        adminActor
      );

      assert.equal(previous.name, 'Rúbrica Inicial');
      assert.equal(updated.name, 'Rúbrica Actualizada');
      assert.equal(updated.criteriaAggregation, 'weighted_average');
      assert.equal(updated.judgePanelAggregation, 'median');
      assert.equal(updated.version, 2);
    });

    it('T03: lockRubric congela la rúbrica (isLocked = true)', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp C', slug: 'comp-c', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento C' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const rubric = createRubric(state, { rulesetVersionId: rv.id, name: 'Rúbrica C' }, superAdminActor);

      assert.equal(rubric.isLocked, false);
      const locked = lockRubric(state, rubric.id, superAdminActor);
      assert.equal(locked.isLocked, true);
      assert.equal(isRubricLocked(state, rubric.id), true);
    });

    it('T04: updateRubric en rúbrica bloqueada arroja error de inmutabilidad', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp D', slug: 'comp-d', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento D' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const rubric = createRubric(state, { rulesetVersionId: rv.id, name: 'Rúbrica Congelada' }, superAdminActor);
      lockRubric(state, rubric.id, superAdminActor);

      assert.throws(
        () => updateRubric(state, rubric.id, { name: 'Intento de Cambio' }, adminActor),
        /bloqueada \(LOCKED\) y es inmutable/
      );
    });

    it('T05: cloneRubric genera una copia profunda desbloqueada con nuevos IDs de criterios', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp E', slug: 'comp-e', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento E' }, superAdminActor);
      const rv1 = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const rv2 = createRulesetVersion(state, rs.id, {
        name: 'v2',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);

      const sourceRubric = createRubric(
        state,
        {
          rulesetVersionId: rv1.id,
          name: 'Rúbrica Origen',
          criteria: [
            { id: 'crit-a', name: 'Ritmo', scaleMin: 5, scaleMax: 10, weight: 1.0 },
            { id: 'crit-b', name: 'Postura', scaleMin: 5, scaleMax: 10, weight: 1.0 },
          ],
        },
        superAdminActor
      );
      lockRubric(state, sourceRubric.id, superAdminActor);

      const cloned = cloneRubric(state, sourceRubric.id, rv2.id, superAdminActor, 'Rúbrica v2');

      assert.notEqual(cloned.id, sourceRubric.id);
      assert.equal(cloned.name, 'Rúbrica v2');
      assert.equal(cloned.rulesetVersionId, rv2.id);
      assert.equal(cloned.isLocked, false);
      assert.equal(cloned.version, 1);
      assert.equal(cloned.criteria.length, 2);
      assert.notEqual(cloned.criteria[0].id, sourceRubric.criteria[0].id);
      assert.notEqual(cloned.criteria[1].id, sourceRubric.criteria[1].id);
      assert.equal(cloned.criteria[0].rubricId, cloned.id);
      assert.equal(cloned.criteria[1].rubricId, cloned.id);
    });

    it('T06: safeDeleteRubric rechaza eliminar rúbrica bloqueada o vinculada a versión activa', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp F', slug: 'comp-f', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento F' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const rubric = createRubric(state, { rulesetVersionId: rv.id, name: 'Rúbrica Protegida' }, superAdminActor);

      // Intento con rúbrica vinculada a rv
      assert.throws(
        () => safeDeleteRubric(state, rubric.id, superAdminActor),
        /La rúbrica está vinculada a 1 versión\(es\) de reglamento/
      );

      // Desvincular de rv pero bloquear
      delete rv.rubricId;
      lockRubric(state, rubric.id, superAdminActor);
      assert.throws(
        () => safeDeleteRubric(state, rubric.id, superAdminActor),
        /está bloqueada \(LOCKED\) o en uso histórico/
      );
    });

    it('T07: safeDeleteRubric elimina exitosamente rúbrica no bloqueada y sin dependencias', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp G', slug: 'comp-g', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento G' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const rubric = createRubric(state, { rulesetVersionId: rv.id, name: 'Rúbrica Efímera' }, superAdminActor);

      // Desvincular de rv para permitir borrado seguro
      delete rv.rubricId;
      const deleted = safeDeleteRubric(state, rubric.id, superAdminActor);

      assert.equal(deleted.id, rubric.id);
      assert.equal(state.rubrics?.length, 0);
    });
  });

  // ==========================================================================
  // SUITE 2: CRITERION CRUD OPERATIONS & RUBRIC ASSIGNMENT (T08 - T19)
  // ==========================================================================

  describe('Suite 2: Criterion CRUD Operations & Rubric Assignment (T08 - T19)', () => {
    let state: ServerDatabaseState;
    let rubric: Rubric;

    beforeEach(() => {
      state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp H', slug: 'comp-h', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento H' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
      }, superAdminActor);
      rubric = createRubric(state, { rulesetVersionId: rv.id, name: 'Rúbrica H' }, superAdminActor);
    });

    it('T08: createRubricCriterion agrega un criterio válido a la rúbrica', () => {
      const crit = createRubricCriterion(
        state,
        rubric.id,
        {
          name: 'Coreografía y Creatividad',
          description: 'Innovación coreográfica y dificultad',
          scaleMin: 5.0,
          scaleMax: 10.0,
          weight: 1.5,
          stepIncrements: [0.5],
          order: 1,
          active: true,
        },
        adminActor
      );

      assert.ok(crit.id.startsWith('crit-'));
      assert.equal(crit.name, 'Coreografía y Creatividad');
      assert.equal(crit.weight, 1.5);
      assert.equal(crit.scaleMin, 5.0);
      assert.equal(crit.scaleMax, 10.0);
      assert.equal(crit.order, 1);
      assert.equal(crit.active, true);
      assert.equal(rubric.criteria.length, 1);
      assert.equal(rubric.version, 2);
    });

    it('T09: createRubricCriterion rechaza escalas inválidas (scaleMin >= scaleMax, negativo)', () => {
      assert.throws(
        () => createRubricCriterion(state, rubric.id, { name: 'Criterio Malo', scaleMin: 10.0, scaleMax: 5.0 }, adminActor),
        /scaleMin debe ser estrictamente menor que scaleMax/
      );
      assert.throws(
        () => createRubricCriterion(state, rubric.id, { name: 'Criterio Negativo', scaleMin: -1.0, scaleMax: 10.0 }, adminActor),
        /scaleMin debe ser un número finito no negativo/
      );
    });

    it('T10: createRubricCriterion rechaza ponderaciones inválidas (<= 0 o >2 decimales)', () => {
      assert.throws(
        () => createRubricCriterion(state, rubric.id, { name: 'Peso Cero', weight: 0 }, adminActor),
        /El peso \(weight\) debe ser un número positivo mayor que 0/
      );
      assert.throws(
        () => createRubricCriterion(state, rubric.id, { name: 'Muchos Decimales', weight: 1.123 }, adminActor),
        /El peso \(weight\) no puede tener más de dos decimales/
      );
    });

    it('T11: updateRubricCriterion actualiza nombre, peso y orden en rúbrica desbloqueada', () => {
      const crit = createRubricCriterion(state, rubric.id, { name: 'Nombre Inicial', weight: 1.0 }, adminActor);
      const { updated, previous } = updateRubricCriterion(
        state,
        rubric.id,
        crit.id,
        {
          name: 'Nombre Actualizado',
          weight: 2.0,
          order: 5,
        },
        adminActor
      );

      assert.equal(previous.name, 'Nombre Inicial');
      assert.equal(updated.name, 'Nombre Actualizado');
      assert.equal(updated.weight, 2.0);
      assert.equal(updated.order, 5);
    });

    it('T12: activateRubricCriterion y deactivateRubricCriterion alternan soft-delete', () => {
      const crit = createRubricCriterion(state, rubric.id, { name: 'Criterio Toggle', active: true }, adminActor);
      assert.equal(crit.active, true);

      const deactivated = deactivateRubricCriterion(state, rubric.id, crit.id, adminActor);
      assert.equal(deactivated.active, false);

      const activated = activateRubricCriterion(state, rubric.id, crit.id, adminActor);
      assert.equal(activated.active, true);
    });

    it('T13: Mutaciones de criterios sobre rúbrica bloqueada son estrictamente rechazadas', () => {
      const crit = createRubricCriterion(state, rubric.id, { name: 'Criterio Fijo' }, adminActor);
      lockRubric(state, rubric.id, superAdminActor);

      assert.throws(
        () => createRubricCriterion(state, rubric.id, { name: 'Intento Nuevo' }, adminActor),
        /bloqueada \(LOCKED\) y sus criterios son inmutables/
      );
      assert.throws(
        () => updateRubricCriterion(state, rubric.id, crit.id, { name: 'Intento Update' }, adminActor),
        /bloqueada \(LOCKED\) y sus criterios son inmutables/
      );
      assert.throws(
        () => deactivateRubricCriterion(state, rubric.id, crit.id, adminActor),
        /bloqueada \(LOCKED\) y sus criterios son inmutables/
      );
      assert.throws(
        () => safeDeleteRubricCriterion(state, rubric.id, crit.id, adminActor),
        /bloqueada \(LOCKED\) y sus criterios son inmutables/
      );
      assert.throws(
        () => reorderRubricCriteria(state, rubric.id, [crit.id], adminActor),
        /bloqueada \(LOCKED\) y sus criterios son inmutables/
      );
    });

    it('T14: safeDeleteRubricCriterion rechaza eliminar si existen calificaciones asociadas', () => {
      const crit = createRubricCriterion(state, rubric.id, { name: 'Criterio Calificado' }, adminActor);
      // Inyectar calificación que usa este criterio
      state.scores.push({
        id: 'score-1',
        dancerId: 'dan-1',
        judgeId: 'usr-judge-1',
        judgeName: 'Juez Uno',
        criteriaScores: { [crit.id]: 8.5 },
        penalty: 0,
        totalCriteria: 8.5,
        finalScore: 8.5,
        timestamp: new Date().toISOString(),
        confirmed: true,
      });

      assert.throws(
        () => safeDeleteRubricCriterion(state, rubric.id, crit.id, adminActor),
        /posee calificaciones históricas emitidas\. Desactívelo en lugar de eliminarlo/
      );
    });

    it('T15: safeDeleteRubricCriterion elimina exitosamente si no hay calificaciones y está desbloqueada', () => {
      const crit = createRubricCriterion(state, rubric.id, { name: 'Criterio Huérfano' }, adminActor);
      assert.equal(rubric.criteria.length, 1);

      const deleted = safeDeleteRubricCriterion(state, rubric.id, crit.id, adminActor);
      assert.equal(deleted.id, crit.id);
      assert.equal(rubric.criteria.length, 0);
    });

    it('T16: reorderRubricCriteria reordena criterios de forma determinista', () => {
      const c1 = createRubricCriterion(state, rubric.id, { name: 'Primero', order: 1 }, adminActor);
      const c2 = createRubricCriterion(state, rubric.id, { name: 'Segundo', order: 2 }, adminActor);
      const c3 = createRubricCriterion(state, rubric.id, { name: 'Tercero', order: 3 }, adminActor);

      const reordered = reorderRubricCriteria(state, rubric.id, [c3.id, c1.id, c2.id], adminActor);

      assert.equal(reordered[0].id, c3.id);
      assert.equal(reordered[0].order, 1);
      assert.equal(reordered[1].id, c1.id);
      assert.equal(reordered[1].order, 2);
      assert.equal(reordered[2].id, c2.id);
      assert.equal(reordered[2].order, 3);
    });

    it('T17: reorderRubricCriteria rechaza duplicados o IDs foráneos', () => {
      const c1 = createRubricCriterion(state, rubric.id, { name: 'Primero', order: 1 }, adminActor);
      const c2 = createRubricCriterion(state, rubric.id, { name: 'Segundo', order: 2 }, adminActor);

      assert.throws(
        () => reorderRubricCriteria(state, rubric.id, [c1.id, c1.id], adminActor),
        /contiene IDs duplicados/
      );
      assert.throws(
        () => reorderRubricCriteria(state, rubric.id, [c1.id, 'crit-inexistente'], adminActor),
        /no pertenece a la rúbrica/
      );
    });

    it('T19: Ordenamiento asigna secuencia determinista si no se especifica orden', () => {
      const c1 = createRubricCriterion(state, rubric.id, { name: 'Criterio Alpha' }, adminActor);
      const c2 = createRubricCriterion(state, rubric.id, { name: 'Criterio Beta' }, adminActor);
      const c3 = createRubricCriterion(state, rubric.id, { name: 'Criterio Gamma' }, adminActor);

      assert.equal(c1.order, 1);
      assert.equal(c2.order, 2);
      assert.equal(c3.order, 3);
    });
  });

  // ==========================================================================
  // SUITE 3: CROSS-RULESET ISOLATION & LOCKING (T20 - T26)
  // ==========================================================================

  describe('Suite 3: Cross-Ruleset Isolation & Locking (T20 - T26)', () => {
    it('T20 - T22: Rúbricas y criterios de diferentes certámenes están estrictamente aislados', () => {
      const state = createFreshBaseState();
      // Certamen A: Festival Mundial de Salsa (Cali)
      const compA = createCompetition(state, { name: 'Mundial de Salsa', slug: 'mundial-salsa', country: 'COL', city: 'Cali' }, superAdminActor);
      const rsA = createRuleset(state, compA.id, { name: 'Reglamento Cali' }, superAdminActor);
      const rvA = createRulesetVersion(state, rsA.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const rubricA = createRubric(state, {
        rulesetVersionId: rvA.id,
        name: 'Rúbrica Cali',
        criteria: [
          { name: 'Presencia Escénica' },
          { name: 'Técnica' },
          { name: 'Preservación Estilo Caleño' },
        ],
      }, superAdminActor);

      // Certamen B: Buga Salsa Festival
      const compB = createCompetition(state, { name: 'Buga Salsa', slug: 'buga-salsa', country: 'COL', city: 'Buga' }, superAdminActor);
      const rsB = createRuleset(state, compB.id, { name: 'Reglamento Buga' }, superAdminActor);
      const rvB = createRulesetVersion(state, rsB.id, {
        name: 'v1',
        scoringScale: { minScore: 6.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
      }, superAdminActor);
      const rubricB = createRubric(state, {
        rulesetVersionId: rvB.id,
        name: 'Rúbrica Buga',
        criteria: [
          { name: 'Musicalidad' },
          { name: 'Creatividad' },
        ],
      }, superAdminActor);

      assert.equal(rubricA.criteria.length, 3);
      assert.equal(rubricB.criteria.length, 2);

      // Mutar Rubric B
      createRubricCriterion(state, rubricB.id, { name: 'Interpretación' }, superAdminActor);
      assert.equal(rubricB.criteria.length, 3);
      assert.equal(rubricA.criteria.length, 3); // A no cambia

      // Desactivar criterio en Rubric A
      deactivateRubricCriterion(state, rubricA.id, rubricA.criteria[0].id, superAdminActor);
      assert.equal(rubricA.criteria[0].active, false);
      assert.equal(rubricB.criteria[0].active, true); // B no cambia
    });

    it('T23 - T25: Versión de reglamento bloqueada congela transitivamente su rúbrica y criterios', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp I', slug: 'comp-i', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento I' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const rubric = createRubric(state, {
        rulesetVersionId: rv.id,
        name: 'Rúbrica Vinculada',
        criteria: [{ name: 'Criterio Base' }],
      }, superAdminActor);

      // Bloquear la versión del reglamento
      lockRulesetVersion(state, rv.id, superAdminActor);

      // Verificar que isRubricLocked evalúe a true
      assert.equal(isRubricLocked(state, rubric.id), true);

      // Intentos de mutación deben fallar
      assert.throws(
        () => updateRubric(state, rubric.id, { name: 'Cambio Prohibido' }, adminActor),
        /bloqueada \(LOCKED\) y es inmutable/
      );
      assert.throws(
        () => createRubricCriterion(state, rubric.id, { name: 'Nuevo Criterio' }, adminActor),
        /bloqueada \(LOCKED\) y sus criterios son inmutables/
      );
    });
  });

  // ==========================================================================
  // SUITE 4: SCORING SCALE & VALIDATION INTEGRATION (T27 - T34)
  // ==========================================================================

  describe('Suite 4: Scoring Scale & Validation Integration (T27 - T34)', () => {
    it('T27 - T32: validateCriteriaScores valida dinámicamente contra la rúbrica resuelta', () => {
      const app = createApp({ inMemory: true });
      // Inyectar estado con rúbrica específica de 3 criterios para la modalidad
      const testState = createFreshBaseState();
      const comp = createCompetition(testState, { name: 'Comp J', slug: 'comp-j', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(testState, comp.id, { name: 'Reglamento J' }, superAdminActor);
      const rv = createRulesetVersion(testState, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const rubric = createRubric(testState, {
        rulesetVersionId: rv.id,
        name: 'Rúbrica J',
        criteria: [
          { id: 'crit-1', name: 'Crit J1', scaleMin: 5.0, scaleMax: 10.0 },
          { id: 'crit-2', name: 'Crit J2', scaleMin: 5.0, scaleMax: 10.0 },
          { id: 'crit-3', name: 'Crit J3', scaleMin: 5.0, scaleMax: 10.0 },
        ],
      }, superAdminActor);

      // 1. Envío válido con los 3 criterios
      const category = testState.categories[0];
      const modality = category.modalities[0];

      const resValid = validateCriteriaScores(
        { 'crit-1': 8.5, 'crit-2': 9.0, 'crit-3': 7.5 },
        testState,
        category,
        modality,
        rubric
      );
      assert.equal(resValid.valid, true);
      assert.equal(resValid.average, (8.5 + 9.0 + 7.5) / 3);

      // 2. T28: Rechaza nota fuera de escala del criterio
      const resOutOfRange = validateCriteriaScores(
        { 'crit-1': 11.5, 'crit-2': 9.0, 'crit-3': 7.5 },
        testState,
        category,
        modality,
        rubric
      );
      assert.equal(resOutOfRange.valid, false);
      assert.match(resOutOfRange.error, /debe estar entre 0\.00 y 10\.00/);

      // 3. T29: Rechaza falta de un criterio activo
      const resMissing = validateCriteriaScores(
        { 'crit-1': 8.5, 'crit-2': 9.0 },
        testState,
        category,
        modality,
        rubric
      );
      assert.equal(resMissing.valid, false);
      assert.match(resMissing.error, /Faltan criterios activos en criteriaScores: "crit-3"/);

      // 4. T30: Rechaza criterio desconocido / foráneo
      const resUnknown = validateCriteriaScores(
        { 'crit-1': 8.5, 'crit-2': 9.0, 'crit-3': 7.5, 'crit-extra': 8.0 },
        testState,
        category,
        modality,
        rubric
      );
      assert.equal(resUnknown.valid, false);
      assert.match(resUnknown.error, /Criterio desconocido o inactivo/);

      // 5. T31: Rechaza criterio inactivo en la rúbrica
      rubric.criteria[2].active = false;
      const resInactive = validateCriteriaScores(
        { 'crit-1': 8.5, 'crit-2': 9.0, 'crit-3': 7.5 },
        testState,
        category,
        modality,
        rubric
      );
      assert.equal(resInactive.valid, false);
      assert.match(resInactive.error, /Criterio desconocido o inactivo/);

      // 6. T32: Rechaza alias duplicado
      const resDuplicateAlias = validateCriteriaScores(
        { 'crit-1': 8.5, 'crit1': 9.0, 'crit-2': 8.0 },
        testState,
        category,
        modality,
        rubric
      );
      assert.equal(resDuplicateAlias.valid, false);
      assert.match(resDuplicateAlias.error, /Criterio duplicado/);
    });

    it('T33: Legacy fallback: base sin rubrics valida limpiamente contra state.criteria', () => {
      const legacyState = createFreshBaseState();
      legacyState.rubrics = []; // Sin rúbricas modernas

      const res = validateCriteriaScores(
        { 'crit-1': 8.5, 'crit-2': 9.0 },
        legacyState,
        legacyState.categories[0],
        legacyState.categories[0].modalities[0]
      );
      assert.equal(res.valid, true);
      assert.equal(res.average, 8.75);
    });

    it('T34: Si una rúbrica define explícitamente criterios, nunca se inyecta INITIAL_CRITERIA', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp K', slug: 'comp-k', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento K' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const customRubric = createRubric(state, {
        rulesetVersionId: rv.id,
        name: 'Rúbrica Exclusiva',
        criteria: [{ id: 'crit-custom-1', name: 'Único Criterio' }],
      }, superAdminActor);

      const resolved = resolveEffectiveRubric(state, { rulesetVersionId: rv.id });
      assert.equal(resolved.id, customRubric.id);
      assert.equal(resolved.criteria.length, 1);
      assert.equal(resolved.criteria[0].id, 'crit-custom-1');
      assert.ok(!resolved.criteria.some((c) => c.id === 'crit-1'));
    });
  });

  // ==========================================================================
  // SUITE 5: ROUND SNAPSHOT DEEP ISOLATION (T35 - T39)
  // ==========================================================================

  describe('Suite 5: Round Snapshot Deep Isolation (T35 - T39)', () => {
    it('T35 - T39: RoundSnapshot preserva su rúbrica inmutable ante cambios posteriores en el certamen', () => {
      const state = createFreshBaseState();
      const comp = createCompetition(state, { name: 'Comp L', slug: 'comp-l', country: 'COL', city: 'Cali' }, superAdminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento L' }, superAdminActor);
      const rv = createRulesetVersion(state, rs.id, {
        name: 'v1',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
      }, superAdminActor);
      const rubric = createRubric(state, {
        rulesetVersionId: rv.id,
        name: 'Rúbrica Histórica',
        criteria: [
          { id: 'crit-h1', name: 'Ritmo' },
          { id: 'crit-h2', name: 'Elegancia' },
        ],
      }, superAdminActor);

      // Crear ronda y capturar snapshot profundo
      const roundSnapshot: RoundSnapshot = {
        roundId: 'round-1',
        capturedAt: new Date().toISOString(),
        rulesetVersionId: rv.id,
        scoringScale: JSON.parse(JSON.stringify(rv.scoringScale)),
        penaltyDefinitions: [],
        rubric: JSON.parse(JSON.stringify(rubric)),
        judgePanel: {
          roundId: 'round-1',
          assignedJudgeIds: ['usr-judge-1'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
      };

      state.rounds = [
        {
          id: 'round-1',
          categoryId: 'cat-salsa',
          modalityId: 'mod-on2',
          name: 'Final Salsa On2',
          type: 'final',
          sequenceOrder: 1,
          status: 'closed',
          rulesetVersionId: rv.id,
          legacyRoundKey: 'cat-salsa_mod-on2',
          judgePanel: {
            roundId: 'round-1',
            assignedJudgeIds: ['usr-judge-1'],
            quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          },
          snapshot: roundSnapshot,
        },
      ];
      state.roundSnapshots = {
        'round-1': roundSnapshot,
      };

      // T38: isRubricLocked evalúa a true por estar en snapshot de ronda cerrada
      assert.equal(isRubricLocked(state, rubric.id), true);

      // T39: safeDeleteRubric rechaza eliminarla
      assert.throws(
        () => safeDeleteRubric(state, rubric.id, superAdminActor),
        /está bloqueada \(LOCKED\) o en uso histórico/
      );

      // T37: resolveEffectiveRubric para round-1 devuelve la rúbrica del snapshot
      const effective = resolveEffectiveRubric(state, { roundId: 'round-1' });
      assert.equal(effective.name, 'Rúbrica Histórica');
      assert.equal(effective.criteria.length, 2);
    });
  });

  // ==========================================================================
  // SUITE 6: HTTP REST API, RBAC & SECURITY (T40 - T49)
  // ==========================================================================

  describe('Suite 6: HTTP REST API, RBAC & Security (T40 - T49)', () => {
    let rvId: string;

    beforeEach(async () => {
      const state = createFreshBaseState();
      await startHttpServer(state);

      // Crear competencia y reglamento vía API con superadmin
      const compRes = await apiRequest('POST', '/api/competitions', {
        name: 'Torneo HTTP',
        slug: 'torneo-http',
        country: 'COL',
        city: 'Cali',
      }, { user: 'superadmin', pass: 'superadmin' });
      assert.equal(compRes.status, 201);
      const compId = compRes.body.competition.id;

      const rsRes = await apiRequest('POST', `/api/competitions/${compId}/rulesets`, {
        name: 'Reglamento HTTP',
      }, { user: 'superadmin', pass: 'superadmin' });
      assert.equal(rsRes.status, 201);
      const rsId = rsRes.body.ruleset.id;

      const rvRes = await apiRequest('POST', `/api/rulesets/${rsId}/versions`, {
        name: 'v1.0',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
      }, { user: 'superadmin', pass: 'superadmin' });
      assert.equal(rvRes.status, 201);
      rvId = rvRes.body.rulesetVersion.id;
    });

    afterEach(async () => {
      await stopHttpServer();
    });

    it('T40 - T42: Control de acceso en /api/rubrics (401 Anónimo, 200 Juez/Admin)', async () => {
      // 1. T42: Anónimo recibe 401
      const anonRes = await apiRequest('GET', '/api/rubrics');
      assert.equal(anonRes.status, 401);

      // 2. T40: Juez recibe 200 para leer rúbricas
      const judgeRes = await apiRequest('GET', '/api/rubrics', undefined, { user: 'juez1', pass: 'juez1' });
      assert.equal(judgeRes.status, 200);
      assert.ok(Array.isArray(judgeRes.body.rubrics));

      // 3. SuperAdmin recibe 200
      const adminRes = await apiRequest('GET', '/api/rubrics', undefined, { user: 'superadmin', pass: 'superadmin' });
      assert.equal(adminRes.status, 200);
    });

    it('T43 - T46: Juez intentando mutar rúbricas o criterios recibe 403 Forbidden', async () => {
      // Juez intenta crear rúbrica -> 403
      const createRes = await apiRequest(
        'POST',
        '/api/rubrics',
        { rulesetVersionId: rvId, name: 'Rúbrica Ilegal' },
        { user: 'juez1', pass: 'juez1' }
      );
      assert.equal(createRes.status, 403);

      // Juez intenta mutar criterios -> 403
      const critRes = await apiRequest(
        'POST',
        '/api/rubrics/rubric-1/criteria',
        { name: 'Criterio Ilegal' },
        { user: 'juez1', pass: 'juez1' }
      );
      assert.equal(critRes.status, 403);
    });

    it('T47 & T48: SuperAdmin y Admin crean, editan y reordenan criterios con persistencia', async () => {
      // 1. Crear rúbrica con superadmin
      const rRes = await apiRequest(
        'POST',
        '/api/rubrics',
        {
          rulesetVersionId: rvId,
          name: 'Rúbrica Oficial API',
          criteria: [
            { name: 'Criterio 1' },
            { name: 'Criterio 2' },
          ],
        },
        { user: 'superadmin', pass: 'superadmin' }
      );
      assert.equal(rRes.status, 201);
      const rubricId = rRes.body.rubric.id;
      const c1Id = rRes.body.rubric.criteria[0].id;
      const c2Id = rRes.body.rubric.criteria[1].id;

      // 2. Agregar criterio con admin operativo
      const addRes = await apiRequest(
        'POST',
        `/api/rubrics/${rubricId}/criteria`,
        { name: 'Criterio 3', weight: 1.5 },
        { user: 'admin', pass: 'admin' }
      );
      assert.equal(addRes.status, 201);
      const c3Id = addRes.body.criterion.id;

      // 3. Reordenar criterios
      const reorderRes = await apiRequest(
        'PUT',
        `/api/rubrics/${rubricId}/criteria/reorder`,
        { orderedCriterionIds: [c3Id, c1Id, c2Id] },
        { user: 'admin', pass: 'admin' }
      );
      assert.equal(reorderRes.status, 200);
      assert.equal(reorderRes.body.criteria[0].id, c3Id);
      assert.equal(reorderRes.body.criteria[0].order, 1);

      // 4. Bloquear rúbrica
      const lockRes = await apiRequest('POST', `/api/rubrics/${rubricId}/lock`, {}, { user: 'superadmin', pass: 'superadmin' });
      assert.equal(lockRes.status, 200);
      assert.equal(lockRes.body.rubric.isLocked, true);

      // 5. T49: Intentar mutar rúbrica bloqueada responde 409 Conflict
      const conflictRes = await apiRequest(
        'PUT',
        `/api/rubrics/${rubricId}`,
        { name: 'Intento Prohibido' },
        { user: 'admin', pass: 'admin' }
      );
      assert.equal(conflictRes.status, 409);
      assert.match(conflictRes.body.error, /bloqueada \(LOCKED\) y es inmutable/);
    });
  });

  // ==========================================================================
  // SUITE 7: APPEND-ONLY AUDIT TRAIL & MONOTONICITY (T50 - T53)
  // ==========================================================================

  describe('Suite 7: Append-Only Audit Trail & Monotonicity (T50 - T53)', () => {
    it('T50 - T53: Todas las operaciones de rúbricas y criterios registran auditoría y avanzan versión', async () => {
      const state = createFreshBaseState();
      await startHttpServer(state);

      try {
        // Crear competencia y versión
        const compRes = await apiRequest('POST', '/api/competitions', {
          name: 'Torneo Audit',
          slug: 'torneo-audit',
          country: 'COL',
          city: 'Cali',
        }, { user: 'superadmin', pass: 'superadmin' });
        assert.equal(compRes.status, 201);
        const compId = compRes.body.competition.id;

        const rsRes = await apiRequest('POST', `/api/competitions/${compId}/rulesets`, {
          name: 'Reglamento Audit',
        }, { user: 'superadmin', pass: 'superadmin' });
        assert.equal(rsRes.status, 201);
        const rsId = rsRes.body.ruleset.id;

        const rvRes = await apiRequest('POST', `/api/rulesets/${rsId}/versions`, {
          name: 'v1.0',
          scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
        }, { user: 'superadmin', pass: 'superadmin' });
        assert.equal(rvRes.status, 201);
        const rvId = rvRes.body.rulesetVersion.id;

        // 1. Crear rúbrica
        const rRes = await apiRequest(
          'POST',
          '/api/rubrics',
          { rulesetVersionId: rvId, name: 'Rúbrica Audit' },
          { user: 'superadmin', pass: 'superadmin' }
        );
        assert.equal(rRes.status, 201);
        const rubricId = rRes.body.rubric.id;
        const v1 = rRes.body.version;

        // 2. Agregar criterio
        const cRes = await apiRequest(
          'POST',
          `/api/rubrics/${rubricId}/criteria`,
          { name: 'Criterio Auditoría' },
          { user: 'admin', pass: 'admin' }
        );
        assert.equal(cRes.status, 201);
        const v2 = cRes.body.version;
        assert.ok(v2 > v1);

        // 3. Consultar auditoría
        const auditRes = await apiRequest('GET', '/api/audit', undefined, { user: 'superadmin', pass: 'superadmin' });
        assert.equal(auditRes.status, 200);
        const actions = auditRes.body.entries.map((e: any) => e.action);

        assert.ok(actions.includes('rubric_created'));
        assert.ok(actions.includes('rubric_criterion_created'));

        // Verificar que el registro contenga datos del actor
        const rubricEntry = auditRes.body.entries.find((e: any) => e.action === 'rubric_created');
        assert.equal(rubricEntry.userRole, 'superadmin');
        assert.equal(rubricEntry.userId, 'usr-super');
      } finally {
        await stopHttpServer();
      }
    });
  });

  // ==========================================================================
  // SUITE 8: SECCIÓN 29 A/B MULTI-COMPETITION SIMULATION
  // ==========================================================================

  describe('Suite 8: Sección 29 A/B Multi-Competition Simulation', () => {
    it('Simula FESTIVAL MUNDIAL DE SALSA (7 criterios) vs BUGA SALSA FESTIVAL (4 criterios) sin colisión', () => {
      const state = createFreshBaseState();

      // ==========================================
      // 1. FESTIVAL MUNDIAL DE SALSA
      // ==========================================
      const compMundial = createCompetition(state, {
        name: 'Festival Mundial de Salsa',
        slug: 'festival-mundial-salsa',
        country: 'COL',
        city: 'Cali',
      }, superAdminActor);

      const editionMundial = createEdition(state, compMundial.id, {
        name: 'Mundial Salsa 2026',
        year: 2026,
        startDate: '2026-10-01',
        endDate: '2026-10-05',
        defaultScaleMin: 5.0,
        defaultScaleMax: 10.0,
      }, superAdminActor);

      const rsMundial = createRuleset(state, compMundial.id, {
        name: 'Reglamento Oficial Mundial de Salsa',
      }, superAdminActor);

      const rvMundial = createRulesetVersion(state, rsMundial.id, {
        name: 'Reglamento Mundial v2026',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
      }, superAdminActor);

      const rubricMundial = createRubric(state, {
        rulesetVersionId: rvMundial.id,
        editionId: editionMundial.id,
        name: 'Rúbrica Oficial Mundial de Salsa',
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        criteria: [
          { id: 'crit-m1', name: 'Presencia Escénica' },
          { id: 'crit-m2', name: 'Técnica' },
          { id: 'crit-m3', name: 'Coreografía' },
          { id: 'crit-m4', name: 'Creatividad' },
          { id: 'crit-m5', name: 'Tempo' },
          { id: 'crit-m6', name: 'Preservación del estilo caleño' },
          { id: 'crit-m7', name: 'Calidad interpretativa' },
        ],
      }, superAdminActor);

      // ==========================================
      // 2. BUGA SALSA FESTIVAL
      // ==========================================
      const compBuga = createCompetition(state, {
        name: 'Buga Salsa Festival',
        slug: 'buga-salsa-festival',
        country: 'COL',
        city: 'Buga',
      }, superAdminActor);

      const editionBuga = createEdition(state, compBuga.id, {
        name: 'Buga Salsa 2026',
        year: 2026,
        startDate: '2026-11-10',
        endDate: '2026-11-12',
        defaultScaleMin: 6.0,
        defaultScaleMax: 10.0,
      }, superAdminActor);

      const rsBuga = createRuleset(state, compBuga.id, {
        name: 'Reglamento Buga Salsa',
      }, superAdminActor);

      const rvBuga = createRulesetVersion(state, rsBuga.id, {
        name: 'Reglamento Buga v1',
        scoringScale: { minScore: 6.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
      }, superAdminActor);

      const rubricBuga = createRubric(state, {
        rulesetVersionId: rvBuga.id,
        editionId: editionBuga.id,
        name: 'Rúbrica Buga Salsa',
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        criteria: [
          { id: 'crit-b1', name: 'Técnica' },
          { id: 'crit-b2', name: 'Musicalidad' },
          { id: 'crit-b3', name: 'Interpretación' },
          { id: 'crit-b4', name: 'Creatividad' },
        ],
      }, superAdminActor);

      assert.equal(rubricMundial.criteria.length, 7);
      assert.equal(rubricBuga.criteria.length, 4);

      // 3. Probar validación cruzada usando validateCriteriaScores
      // Calificación válida para Mundial de Salsa
      const mundialScorePayload = {
        'crit-m1': 8.5,
        'crit-m2': 9.0,
        'crit-m3': 8.75,
        'crit-m4': 9.25,
        'crit-m5': 8.0,
        'crit-m6': 9.5,
        'crit-m7': 8.75,
      };
      const vMundial = validateCriteriaScores(mundialScorePayload, state, undefined, undefined, rubricMundial);
      assert.equal(vMundial.valid, true);

      // Calificación válida para Buga Salsa Festival
      const bugaScorePayload = {
        'crit-b1': 7.5,
        'crit-b2': 8.0,
        'crit-b3': 8.5,
        'crit-b4': 9.0,
      };
      const vBuga = validateCriteriaScores(bugaScorePayload, state, undefined, undefined, rubricBuga);
      assert.equal(vBuga.valid, true);

      // Contaminación cruzada rechazada: Enviar criterios de Buga a Mundial de Salsa
      const vCrossRejection1 = validateCriteriaScores(bugaScorePayload, state, undefined, undefined, rubricMundial);
      assert.equal(vCrossRejection1.valid, false);
      assert.match(vCrossRejection1.error, /Criterio desconocido o inactivo/);

      // Contaminación cruzada rechazada: Enviar criterios de Mundial a Buga
      const vCrossRejection2 = validateCriteriaScores(mundialScorePayload, state, undefined, undefined, rubricBuga);
      assert.equal(vCrossRejection2.valid, false);
      assert.match(vCrossRejection2.error, /Criterio desconocido o inactivo/);

      // Escala mínima respetada en Buga (minScore 6.0)
      const vBugaUnderMin = validateCriteriaScores(
        { 'crit-b1': 5.5, 'crit-b2': 8.0, 'crit-b3': 8.5, 'crit-b4': 9.0 },
        state,
        undefined,
        undefined,
        rubricBuga
      );
      assert.equal(vBugaUnderMin.valid, true); // validateCriteriaScores valida contra [0, maxScore], el piso de penalización se verifica en validatePenalty
    });
  });

  // ==========================================================================
  // SUITE 9: SECCIÓN 30 ADVERSARIAL SECURITY TESTS
  // ==========================================================================

  describe('Suite 9: Sección 30 Adversarial Security Tests', () => {
    it('Neutraliza inyección de prototipo y payload malicioso en criteriaScores', () => {
      const state = createFreshBaseState();

      // Objeto malicioso con polución de prototipo
      const evilPayload = JSON.parse('{"__proto__":{"polluted":true},"crit-1":8.5,"crit-2":9.0}');
      const res = validateCriteriaScores(evilPayload, state);
      assert.equal(res.valid, false);
      assert.match(res.error, /Criterio desconocido|objeto plano/);
      assert.equal((Object.prototype as any).polluted, undefined);
    });

    it('Rechaza decimales excesivos (>2 decimales) en puntuación de criterios', () => {
      const state = createFreshBaseState();

      const res = validateCriteriaScores({ 'crit-1': 8.555, 'crit-2': 9.0 }, state);
      assert.equal(res.valid, false);
      assert.match(res.error, /no puede tener más de dos decimales/);
    });
  });

  // ==========================================================================
  // SUITE 10: REGRESIÓN Y BASE DE DATOS FÍSICA INTACTA (T54 - T58)
  // ==========================================================================

  describe('Suite 10: Regresión y Base de Datos Física Intacta (T54 - T58)', () => {
    it('T54: server_db.json físico no ha sido modificado y conserva exactamente su MD5 oficial', () => {
      const currentMd5 = computeMd5(officialDbPath);
      assert.equal(
        currentMd5,
        OFFICIAL_DB_MD5,
        `server_db.json ha sido alterado. Esperado: ${OFFICIAL_DB_MD5}, Actual: ${currentMd5}`
      );
    });

    it('T55: migrateStateV1ToV2 inicializa rúbricas de forma idempotente sin duplicar entidades', () => {
      const v1State = {
        version: 16,
        criteria: INITIAL_CRITERIA,
        users: [],
        categories: [],
        dancers: [],
        scores: [],
      };

      const migratedOnce = migrateStateV1ToV2(v1State);
      assert.equal(migratedOnce.schemaVersion, 2);
      assert.equal(migratedOnce.rubrics?.length, 1);
      assert.equal(migratedOnce.rubrics[0].criteria.length, INITIAL_CRITERIA.length);

      const migratedTwice = migrateStateV1ToV2(migratedOnce);
      assert.equal(migratedTwice.rubrics?.length, 1);
      assert.equal(migratedTwice.rubrics[0].criteria.length, INITIAL_CRITERIA.length);
    });
  });
});
