import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp, ServerDatabaseState } from '../server.ts';
import { migrateStateV1ToV2 } from '../src/server/persistence.ts';
import { hashPassword } from '../src/server/auth.ts';
import { calculateRoundResults } from '../src/utils/roundResults.ts';
import {
  validateScoringScaleConfig,
  validatePenaltyPolicyConfig,
  validateCompetitionPayload,
  validateEditionPayload,
  validateRulesetPayload,
  validateRulesetVersionPayload,
  canDeleteCompetition,
  canDeleteEdition,
  canDeleteRuleset,
  canDeleteRulesetVersion,
  isRulesetVersionLocked,
  createCompetition,
  updateCompetition,
  deactivateCompetition,
  safeDeleteCompetition,
  createEdition,
  updateEdition,
  activateEdition,
  deactivateEdition,
  archiveEdition,
  safeDeleteEdition,
  createRuleset,
  updateRuleset,
  archiveRuleset,
  safeDeleteRuleset,
  createRulesetVersion,
  updateRulesetVersion,
  activateRulesetVersion,
  lockRulesetVersion,
  cloneRulesetVersion,
  archiveRulesetVersion,
  safeDeleteRulesetVersion,
  resolveCompetitionConfiguration,
  ActorContext,
} from '../src/services/competitionEngine.ts';
import type {
  CompetitionProfile,
  CompetitionEdition,
  Ruleset,
  RulesetVersion,
  Rubric,
  RubricCriterion,
  Round,
  RoundSnapshot,
  PenaltyDefinition,
} from '../src/types/domain.ts';
import { INITIAL_PENALTY_DEFINITIONS } from '../src/types/scoring.ts';

const OFFICIAL_DB_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

describe('STEP 3B: COMPETITION / EDITION / RULESET CONFIGURATION ENGINE', () => {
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
      ],
      categories: [
        {
          id: 'cat-salsa',
          name: 'Salsa On1',
          order: 1,
          editionId: 'ed-mundial-2026',
          modalities: [
            { id: 'mod-pro', categoryId: 'cat-salsa', name: 'Parejas Pro', order: 1, assignedJudgeIds: ['usr-judge-1'], roundType: 'final' as const },
          ],
        },
      ],
      criteria: [
        { id: 'crit-ritmo', name: 'Ritmo y Tempo', order: 1, active: true },
        { id: 'crit-tecnica', name: 'Técnica', order: 2, active: true },
      ],
      dancers: [
        { id: 'dan-101', name: 'Carlos y Sofia', categoryId: 'cat-salsa', modalityId: 'mod-pro', editionId: 'ed-mundial-2026' } as any,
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
      penaltyDefinitions: [...INITIAL_PENALTY_DEFINITIONS],
      rounds: [],
      roundSnapshots: {},
    };
  }

  const startHttpServer = async (initialState: ServerDatabaseState) => {
    if (server) await stopHttpServer();
    fs.writeFileSync(tempDbPath, JSON.stringify(initialState, null, 2), 'utf-8');
    const app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  };

  const stopHttpServer = async () => {
    if (!server) return;
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  };

  const loginAs = async (username: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: username }),
    });
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const httpGet = async (cookie: string | null, pathUrl: string) => {
    const headers: Record<string, string> = {};
    if (cookie) headers['Cookie'] = cookie;
    const res = await fetch(`${baseUrl}${pathUrl}`, { method: 'GET', headers });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const httpPost = async (cookie: string | null, pathUrl: string, body: unknown) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cookie) headers['Cookie'] = cookie;
    const res = await fetch(`${baseUrl}${pathUrl}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const httpPut = async (cookie: string | null, pathUrl: string, body: unknown) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cookie) headers['Cookie'] = cookie;
    const res = await fetch(`${baseUrl}${pathUrl}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const httpDelete = async (cookie: string | null, pathUrl: string) => {
    const headers: Record<string, string> = {};
    if (cookie) headers['Cookie'] = cookie;
    const res = await fetch(`${baseUrl}${pathUrl}`, { method: 'DELETE', headers });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  before(() => {
    tempDbPath = path.join(os.tmpdir(), `danzajuez-test-step3b-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`);
    const currentMd5 = computeMd5(officialDbPath);
    assert.equal(currentMd5, OFFICIAL_DB_MD5, 'server_db.json debe estar intacto al inicio del test');
  });

  after(async () => {
    await stopHttpServer();
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
    } catch {}
    const finalMd5 = computeMd5(officialDbPath);
    assert.equal(finalMd5, OFFICIAL_DB_MD5, 'server_db.json DEBE PERMANECER INTACTO al finalizar el test');
  });

  // ============================================================================
  // SUITE 1: DOMAIN OPERATIONS & VALIDATIONS (T01 - T38)
  // ============================================================================
  describe('Suite 1: Validaciones Canónicas y Operaciones de Dominio (T01 - T38)', () => {
    let state: ServerDatabaseState;

    beforeEach(() => {
      state = createFreshBaseState();
    });

    // --- COMPETITIONS ---
    it('T01: createCompetition crea un perfil válido con slug e id inmutables', () => {
      const comp = createCompetition(
        state,
        {
          name: 'Festival Mundial de Salsa',
          slug: 'festival-mundial-de-salsa',
          country: 'Colombia',
          city: 'Cali',
          description: 'Certamen Oficial de Salsa',
        },
        superAdminActor
      );

      assert.ok(comp.id.startsWith('comp-'));
      assert.equal(comp.name, 'Festival Mundial de Salsa');
      assert.equal(comp.slug, 'festival-mundial-de-salsa');
      assert.equal(comp.status, 'active');
      assert.equal(state.competitions!.length, 1);
    });

    it('T02: createCompetition rechaza slug duplicado', () => {
      createCompetition(
        state,
        { name: 'Festival A', slug: 'festival-salsa', country: 'Colombia', city: 'Cali' },
        superAdminActor
      );

      assert.throws(
        () =>
          createCompetition(
            state,
            { name: 'Festival B', slug: 'festival-salsa', country: 'Colombia', city: 'Medellín' },
            superAdminActor
          ),
        /ya está registrado/
      );
    });

    it('T03: updateCompetition actualiza metadatos sin mutar el id', () => {
      const comp = createCompetition(
        state,
        { name: 'Festival Original', slug: 'festival-orig', country: 'Colombia', city: 'Cali' },
        adminActor
      );

      const { updated } = updateCompetition(
        state,
        comp.id,
        { name: 'Festival Renombrado', city: 'Bogotá' },
        adminActor
      );

      assert.equal(updated.id, comp.id);
      assert.equal(updated.name, 'Festival Renombrado');
      assert.equal(updated.city, 'Bogotá');
    });

    it('T04: deactivateCompetition cambia el estado a inactive sin destruir la entidad', () => {
      const comp = createCompetition(
        state,
        { name: 'Torneo Desactivable', slug: 'torneo-desact', country: 'Colombia', city: 'Cali' },
        adminActor
      );

      const { updated } = deactivateCompetition(state, comp.id, adminActor);
      assert.equal(updated.status, 'inactive');
      assert.equal(state.competitions!.find((c) => c.id === comp.id)?.status, 'inactive');
    });

    it('T05: safeDeleteCompetition rechaza eliminación si existen rondas históricas o ediciones', () => {
      const comp = createCompetition(
        state,
        { name: 'Festival con Historia', slug: 'fest-historia', country: 'Colombia', city: 'Cali' },
        superAdminActor
      );

      // Crear edición completada dependiente
      state.editions!.push({
        id: 'ed-hist-1',
        competitionId: comp.id,
        name: 'Edición 2025',
        year: 2025,
        startDate: '2025-08-01',
        endDate: '2025-08-05',
        status: 'completed',
      });

      assert.throws(
        () => safeDeleteCompetition(state, comp.id, superAdminActor),
        /no puede eliminarse/
      );

      // Si se crea una sin dependencias, sí se elimina
      const compLibre = createCompetition(
        state,
        { name: 'Festival Vacio', slug: 'fest-vacio', country: 'Colombia', city: 'Cali' },
        superAdminActor
      );
      const deleted = safeDeleteCompetition(state, compLibre.id, superAdminActor);
      assert.equal(deleted.id, compLibre.id);
    });

    // --- EDITIONS ---
    it('T06: createEdition asocia la edición correctamente a la competencia', () => {
      const comp = createCompetition(
        state,
        { name: 'Mundial Salsa', slug: 'mundial-salsa', country: 'Colombia', city: 'Cali' },
        adminActor
      );

      const edition = createEdition(
        state,
        comp.id,
        {
          name: 'Edición XXI 2026',
          year: 2026,
          startDate: '2026-10-01',
          endDate: '2026-10-05',
          status: 'in_progress',
          usesBibNumber: false,
        },
        adminActor
      );

      assert.equal(edition.competitionId, comp.id);
      assert.equal(edition.year, 2026);
      assert.equal(edition.status, 'in_progress');
      assert.equal(comp.activeEditionId, edition.id, 'Debe promoverse a activeEditionId');
    });

    it('T07: createEdition rechaza creación si la competencia padre no existe', () => {
      assert.throws(
        () =>
          createEdition(
            state,
            'comp-fantasma-999',
            { name: 'Edición Huerfana', year: 2026, startDate: '2026-01-01', endDate: '2026-01-02' },
            adminActor
          ),
        /no existe|no encontrada/
      );
    });

    it('T08: updateEdition actualiza parámetros sin alterar el identificador', () => {
      const comp = createCompetition(
        state,
        { name: 'Torneo Ed', slug: 'torneo-ed', country: 'Colombia', city: 'Cali' },
        adminActor
      );
      const ed = createEdition(
        state,
        comp.id,
        { name: 'Edicion Base', year: 2026, startDate: '2026-05-01', endDate: '2026-05-03' },
        adminActor
      );

      const { updated } = updateEdition(state, ed.id, { name: 'Edicion Actualizada', year: 2027 }, adminActor);
      assert.equal(updated.name, 'Edicion Actualizada');
      assert.equal(updated.year, 2027);
    });

    it('T09: activateEdition activa la edición y desactiva cualquier otra edición activa anterior', () => {
      const comp = createCompetition(
        state,
        { name: 'Cali Open', slug: 'cali-open', country: 'Colombia', city: 'Cali' },
        adminActor
      );
      const ed1 = createEdition(
        state,
        comp.id,
        { name: 'Cali Open 2025', year: 2025, startDate: '2025-06-01', endDate: '2025-06-03', status: 'in_progress' },
        adminActor
      );
      const ed2 = createEdition(
        state,
        comp.id,
        { name: 'Cali Open 2026', year: 2026, startDate: '2026-06-01', endDate: '2026-06-03', status: 'draft' },
        adminActor
      );

      assert.equal(ed1.status, 'in_progress');
      assert.equal(comp.activeEditionId, ed1.id);

      activateEdition(state, ed2.id, adminActor);

      assert.equal(ed2.status, 'in_progress');
      assert.equal(ed1.status, 'completed');
      assert.equal(comp.activeEditionId, ed2.id);
    });

    it('T10: safeDeleteEdition rechaza eliminación si la edición tiene participantes registrados', () => {
      const comp = createCompetition(
        state,
        { name: 'Festival con Dancers', slug: 'fest-dancers', country: 'Colombia', city: 'Cali' },
        superAdminActor
      );
      const ed = createEdition(
        state,
        comp.id,
        { name: 'Edición con Parejas', year: 2026, startDate: '2026-09-01', endDate: '2026-09-02' },
        superAdminActor
      );

      state.dancers.push({
        id: 'dan-dependiente',
        name: 'Pareja Registrada',
        categoryId: 'cat-x',
        modalityId: 'mod-x',
        editionId: ed.id,
      } as any);

      assert.throws(
        () => safeDeleteEdition(state, ed.id, superAdminActor),
        /participantes registrados/
      );
    });

    // --- RULESETS ---
    it('T11: createRuleset asocia correctamente el reglamento a su competencia', () => {
      const comp = createCompetition(
        state,
        { name: 'Festival Mundial', slug: 'fest-mundial-rules', country: 'Colombia', city: 'Cali' },
        adminActor
      );

      const ruleset = createRuleset(
        state,
        comp.id,
        {
          name: 'Reglamento Oficial Mundial',
          description: 'Criterios de evaluación técnica y estilística',
        },
        adminActor
      );

      assert.equal(ruleset.competitionId, comp.id);
      assert.equal(ruleset.status, 'active');
      assert.equal(state.rulesets!.length, 1);
    });

    it('T12: createRuleset rechaza creación si la competencia padre no existe', () => {
      assert.throws(
        () =>
          createRuleset(
            state,
            'comp-inexistente-888',
            { name: 'Reglamento Huerfano' },
            adminActor
          ),
        /no existe|no encontrada/
      );
    });

    it('T13: updateRuleset permite renombrar y describir el reglamento', () => {
      const comp = createCompetition(
        state,
        { name: 'Festival R', slug: 'fest-r', country: 'Colombia', city: 'Cali' },
        adminActor
      );
      const rs = createRuleset(state, comp.id, { name: 'Reglamento V1' }, adminActor);

      const { updated } = updateRuleset(state, rs.id, { name: 'Reglamento General 2026' }, adminActor);
      assert.equal(updated.name, 'Reglamento General 2026');
    });

    it('T14: archiveRuleset cambia el estado a archived', () => {
      const comp = createCompetition(
        state,
        { name: 'Festival Arch', slug: 'fest-arch', country: 'Colombia', city: 'Cali' },
        adminActor
      );
      const rs = createRuleset(state, comp.id, { name: 'Reglamento a Archivar' }, adminActor);

      const archived = archiveRuleset(state, rs.id, adminActor);
      assert.equal(archived.status, 'archived');
    });

    // --- RULESET VERSIONS & IMMUTABILITY ---
    it('T15: createRulesetVersion crea una versión borrador (draft) con incremento de número de versión', () => {
      const comp = createCompetition(state, { name: 'Comp V', slug: 'comp-v', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento V' }, adminActor);

      const v1 = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'Versión Borrador Inicial',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
        },
        adminActor
      );

      assert.equal(v1.versionNumber, 1);
      assert.equal(v1.status, 'draft');
      assert.equal(v1.isLocked, false);

      const v2 = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'Segunda Versión Borrador',
          scoringScale: { minScore: 1, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.5] },
        },
        adminActor
      );

      assert.equal(v2.versionNumber, 2);
    });

    it('T16: updateRulesetVersion permite editar una versión mientras esté en draft o activa no bloqueada', () => {
      const comp = createCompetition(state, { name: 'Comp Edit', slug: 'comp-edit', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Edit' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'Borrador Modificable',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
        },
        adminActor
      );

      const { updated } = updateRulesetVersion(
        state,
        v.id,
        {
          name: 'Borrador Renombrado',
          scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 2, stepIncrements: [1.0] },
        },
        adminActor
      );

      assert.equal(updated.name, 'Borrador Renombrado');
      assert.equal(updated.scoringScale.maxScore, 100);
    });

    it('T17: activateRulesetVersion valida escala, rúbrica y activa la versión en el reglamento', () => {
      const comp = createCompetition(state, { name: 'Comp Act', slug: 'comp-act', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Act' }, adminActor);

      // Crear rúbrica con criterios
      const rubric: Rubric = {
        id: 'rub-act-1',
        rulesetVersionId: 'rv-pending',
        name: 'Rúbrica Válida',
        version: 1,
        isLocked: false,
        criteria: [
          { id: 'cr-1', rubricId: 'rub-act-1', name: 'Ritmo', description: 'Ritmo', weight: 1, scaleMin: 5, scaleMax: 10, stepIncrements: [0.25], order: 1, active: true },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: {
          policy: 'judge_and_admin',
          authorizedRoles: ['judge', 'admin', 'superadmin'],
        },
      };
      state.rubrics!.push(rubric);

      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'Versión Completa',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
          rubricId: rubric.id,
        },
        adminActor
      );

      const { ruleset, version: activatedVersion } = activateRulesetVersion(state, v.id, adminActor);
      assert.equal(ruleset.activeVersionId, v.id);
      assert.equal(activatedVersion.status, 'active');
    });

    it('T18: creación y activación rechazan versión si la rúbrica asociada no existe', () => {
      const comp = createCompetition(state, { name: 'Comp NoRub', slug: 'comp-norub', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento NoRub' }, adminActor);

      // 1. Rechazado en creación
      assert.throws(
        () =>
          createRulesetVersion(
            state,
            rs.id,
            {
              name: 'Versión con Rubrica Fantasma',
              scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
              rubricId: 'rub-fantasma-404',
            },
            adminActor
          ),
        /no existe/
      );

      // 2. Rechazado en activateRulesetVersion si la rúbrica no se encuentra
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'Versión Sin Rúbrica Inicial',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
        },
        adminActor
      );
      v.rubricId = 'rub-eliminada-404';
      assert.throws(
        () => activateRulesetVersion(state, v.id, adminActor),
        /no existe|no encontrada/
      );
    });

    it('T19: creación y activación rechazan versión si la escala de puntuación es inválida', () => {
      const comp = createCompetition(state, { name: 'Comp BadScale', slug: 'comp-badscale', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento BadScale' }, adminActor);

      // 1. Rechazado en creación
      assert.throws(
        () =>
          createRulesetVersion(
            state,
            rs.id,
            {
              name: 'Versión Escala Incoherente',
              scoringScale: { minScore: 10, maxScore: 5, precisionDecimals: 2, stepIncrements: [0.25] },
            },
            adminActor
          ),
        /minScore debe ser menor estricto que maxScore/
      );

      // 2. Rechazado en activateRulesetVersion si la escala estuviese alterada
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'Versión Válida Inicial',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
        },
        adminActor
      );
      (v.scoringScale as any).minScore = 20;
      assert.throws(
        () => activateRulesetVersion(state, v.id, adminActor),
        /minScore debe ser menor estricto que maxScore/
      );
    });

    it('T20: lockRulesetVersion congela la versión fijando isLocked = true y status = locked', () => {
      const comp = createCompetition(state, { name: 'Comp Lock', slug: 'comp-lock', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Lock' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'Versión Bloqueable',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
        },
        adminActor
      );

      const locked = lockRulesetVersion(state, v.id, adminActor);
      assert.equal(locked.isLocked, true);
      assert.equal(locked.status, 'locked');
      assert.equal(isRulesetVersionLocked(v.id, state), true);
    });

    it('T21: updateRulesetVersion RECHAZA rotundamente cualquier mutación sobre una versión bloqueada', () => {
      const comp = createCompetition(state, { name: 'Comp Inm', slug: 'comp-inm', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Inm' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'Versión Inmutable',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
        },
        adminActor
      );
      lockRulesetVersion(state, v.id, adminActor);

      // Intento de modificar nombre, escala o faltas
      assert.throws(
        () =>
          updateRulesetVersion(
            state,
            v.id,
            { name: 'Intento de Mutación Histórica' },
            adminActor
          ),
        /inmutable/
      );

      assert.throws(
        () =>
          updateRulesetVersion(
            state,
            v.id,
            { scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 2, stepIncrements: [1] } },
            superAdminActor
          ),
        /inmutable/
      );
    });

    // --- SCORING SCALE ---
    it('T22: validateScoringScaleConfig acepta escala estándar 5 a 10', () => {
      const res = validateScoringScaleConfig({ minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25, 0.5] });
      assert.equal(res.valid, true);
      assert.equal(res.data?.minScore, 5.0);
      assert.equal(res.data?.maxScore, 10.0);
    });

    it('T23: validateScoringScaleConfig acepta escala amplia 0 a 100 (sin restricción universal de 10)', () => {
      const res = validateScoringScaleConfig({ minScore: 0, maxScore: 100, precisionDecimals: 1, stepIncrements: [0.5, 1.0, 5.0] });
      assert.equal(res.valid, true);
      assert.equal(res.data?.minScore, 0);
      assert.equal(res.data?.maxScore, 100);
    });

    it('T24: validateScoringScaleConfig acepta escala 1 a 10', () => {
      const res = validateScoringScaleConfig({ minScore: 1.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.1, 0.5] });
      assert.equal(res.valid, true);
      assert.equal(res.data?.minScore, 1.0);
    });

    it('T25: validateScoringScaleConfig rechaza escalas donde minScore >= maxScore', () => {
      const res1 = validateScoringScaleConfig({ minScore: 10, maxScore: 10 });
      assert.equal(res1.valid, false);

      const res2 = validateScoringScaleConfig({ minScore: 15, maxScore: 10 });
      assert.equal(res2.valid, false);
    });

    it('T26: validateScoringScaleConfig rechaza stepIncrements vacíos o con números negativos', () => {
      const res1 = validateScoringScaleConfig({ minScore: 5, maxScore: 10, stepIncrements: [] });
      assert.equal(res1.valid, false);

      const res2 = validateScoringScaleConfig({ minScore: 5, maxScore: 10, stepIncrements: [-0.5, 0.5] });
      assert.equal(res2.valid, false);
    });

    it('T27: resolveCompetitionConfiguration extrae la escala correcta desde la versión activa', () => {
      const comp = createCompetition(state, { name: 'Festival 100', slug: 'fest-100', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento 100' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'V-100',
          scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 2, stepIncrements: [1] },
        },
        adminActor
      );
      activateRulesetVersion(state, v.id, adminActor);

      const resolved = resolveCompetitionConfiguration(state, { competitionId: comp.id, rulesetId: rs.id });
      assert.equal(resolved.scoringScale.minScore, 0);
      assert.equal(resolved.scoringScale.maxScore, 100);
    });

    // --- PENALTY POLICY ---
    it('T28: validatePenaltyPolicyConfig acepta signConvention deduction_positive', () => {
      const res = validatePenaltyPolicyConfig({
        signConvention: 'deduction_positive',
        deductionMethod: 'per_judge',
        minPenalty: 0.25,
        maxPenalty: 15.0,
      });
      assert.equal(res.valid, true);
      assert.equal(res.data?.signConvention, 'deduction_positive');
    });

    it('T29: validatePenaltyPolicyConfig rechaza convención de signo deduction_negative', () => {
      const res = validatePenaltyPolicyConfig({
        signConvention: 'deduction_negative' as any,
      });
      assert.equal(res.valid, false);
      assert.match(res.error || '', /deduction_positive/);
    });

    it('T30: validatePenaltyPolicyConfig acepta métodos per_judge y off_final_average', () => {
      const res1 = validatePenaltyPolicyConfig({ deductionMethod: 'per_judge' });
      assert.equal(res1.valid, true);
      assert.equal(res1.data?.deductionMethod, 'per_judge');

      const res2 = validatePenaltyPolicyConfig({ deductionMethod: 'off_final_average' });
      assert.equal(res2.valid, true);
      assert.equal(res2.data?.deductionMethod, 'off_final_average');
    });

    it('T31: resolveCompetitionConfiguration extrae la política de penalización de la versión', () => {
      const comp = createCompetition(state, { name: 'Comp Pen', slug: 'comp-pen', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Pen' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'V-Pen',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.5] },
          penaltyPolicy: {
            signConvention: 'deduction_positive',
            deductionMethod: 'off_final_average',
            minPenalty: 0.5,
            maxPenalty: 20.0,
          },
        },
        adminActor
      );
      activateRulesetVersion(state, v.id, adminActor);

      const resolved = resolveCompetitionConfiguration(state, { competitionId: comp.id, rulesetId: rs.id });
      assert.equal(resolved.penaltyPolicy.deductionMethod, 'off_final_average');
      assert.equal(resolved.penaltyPolicy.maxPenalty, 20.0);
    });

    // --- RUBRICS ---
    it('T32: Rúbrica asociada con RulesetVersion es resuelta determinísticamente', () => {
      const rubric: Rubric = {
        id: 'rub-custom-1',
        rulesetVersionId: 'rv-custom',
        name: 'Rúbrica Específica',
        version: 1,
        isLocked: false,
        criteria: [
          { id: 'cr-a', rubricId: 'rub-custom-1', name: 'Creatividad', description: 'desc', weight: 1.5, scaleMin: 5, scaleMax: 10, stepIncrements: [0.25], order: 1, active: true },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: {
          policy: 'judge_and_admin',
          authorizedRoles: ['judge', 'admin', 'superadmin'],
        },
      };
      state.rubrics!.push(rubric);

      const comp = createCompetition(state, { name: 'Comp Rub', slug: 'comp-rub', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Rub' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'V-Rub',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
          rubricId: rubric.id,
        },
        adminActor
      );

      const resolved = resolveCompetitionConfiguration(state, { competitionId: comp.id, rulesetVersionId: v.id });
      assert.equal(resolved.rubric?.id, rubric.id);
      assert.equal(resolved.rubric?.criteria[0].name, 'Creatividad');
    });

    it('T33: activateRulesetVersion rechaza versión si la rúbrica asociada no posee criterios de evaluación', () => {
      const emptyRubric: Rubric = {
        id: 'rub-empty-crit',
        rulesetVersionId: 'rv-empty',
        name: 'Rúbrica Vacía',
        version: 1,
        isLocked: false,
        criteria: [],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: {
          policy: 'judge_and_admin',
          authorizedRoles: ['judge', 'admin', 'superadmin'],
        },
      };
      state.rubrics!.push(emptyRubric);

      const comp = createCompetition(state, { name: 'Comp EmptyRub', slug: 'comp-empty-rub', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento EmptyRub' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'V-EmptyRub',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
          rubricId: emptyRubric.id,
        },
        adminActor
      );

      assert.throws(
        () => activateRulesetVersion(state, v.id, adminActor),
        /Rúbrica sin criterios|no contiene criterios/
      );
    });

    it('T34: Las ponderaciones (weights) y método de agregación de la rúbrica se preservan intactos', () => {
      const rubric: Rubric = {
        id: 'rub-weighted',
        rulesetVersionId: 'rv-weighted',
        name: 'Rúbrica Ponderada',
        version: 1,
        isLocked: false,
        criteria: [
          { id: 'cw-1', rubricId: 'rub-weighted', name: 'Técnica', description: 'Técnica', weight: 2.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.25], order: 1, active: true },
          { id: 'cw-2', rubricId: 'rub-weighted', name: 'Ritmo', description: 'Ritmo', weight: 1.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.25], order: 2, active: true },
        ],
        criteriaAggregation: 'weighted_average',
        judgePanelAggregation: 'trimmed_olympic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: {
          policy: 'judge_and_admin',
          authorizedRoles: ['judge', 'admin', 'superadmin'],
        },
      };
      state.rubrics!.push(rubric);

      const comp = createCompetition(state, { name: 'Comp Ponderada', slug: 'comp-pond', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Pond' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'V-Pond',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
          rubricId: rubric.id,
        },
        adminActor
      );

      const resolved = resolveCompetitionConfiguration(state, { competitionId: comp.id, rulesetVersionId: v.id });
      assert.equal(resolved.rubric?.criteriaAggregation, 'weighted_average');
      assert.equal(resolved.rubric?.judgePanelAggregation, 'trimmed_olympic_mean');
      assert.equal(resolved.rubric?.criteria[0].weight, 2.0);
    });

    // --- PENALTIES ---
    it('T35: ruleset version con penaltyDefinitionIds explícitos resuelve únicamente esas faltas', () => {
      const pen1: PenaltyDefinition = { id: 'pen-custom-1', rulesetVersionId: 'rv-pen', code: 'P01', name: 'Caída de Vestuario', deduction: 1.0, isQuickAction: false, displayOrder: 1, active: true };
      const pen2: PenaltyDefinition = { id: 'pen-custom-2', rulesetVersionId: 'rv-pen', code: 'P02', name: 'Pérdida de Ritmo', deduction: 0.5, isQuickAction: false, displayOrder: 2, active: true };
      const pen3: PenaltyDefinition = { id: 'pen-custom-3', rulesetVersionId: 'rv-pen', code: 'P03', name: 'Acróbacia Prohibida', deduction: 2.0, isQuickAction: false, displayOrder: 3, active: true };
      state.penaltyDefinitions!.push(pen1, pen2, pen3);

      const comp = createCompetition(state, { name: 'Comp Penalties', slug: 'comp-penalties', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Penalties' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'V-Con-2-Penalties',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
          penaltyDefinitionIds: ['pen-custom-1', 'pen-custom-3'],
        },
        adminActor
      );

      const resolved = resolveCompetitionConfiguration(state, { competitionId: comp.id, rulesetVersionId: v.id });
      assert.equal(resolved.penaltyCatalog.length, 2);
      assert.deepEqual(resolved.penaltyCatalog.map((p) => p.id).sort(), ['pen-custom-1', 'pen-custom-3'].sort());
    });

    it('T36: penaltyDefinitionIds = [] resuelve catálogo estrictamente vacío (NUNCA filtra faltas globales por defecto)', () => {
      const comp = createCompetition(state, { name: 'Comp Sin Penalties', slug: 'comp-sin-pen', country: 'Colombia', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Limpio' }, adminActor);
      const v = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'V-Cero-Penalties',
          scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
          penaltyDefinitionIds: [],
        },
        adminActor
      );

      const resolved = resolveCompetitionConfiguration(state, { competitionId: comp.id, rulesetVersionId: v.id });
      assert.equal(resolved.penaltyCatalog.length, 0, 'No deben filtrarse ni sembrarse penalizaciones si la lista es vacía');
    });

    it('T37: Versiones diferentes en reglamentos diferentes tienen catálogos de faltas 100% aislados', () => {
      const penA: PenaltyDefinition = { id: 'pen-fest-a', rulesetVersionId: 'va', code: 'PA', name: 'Falta Festival A', deduction: 0.5, isQuickAction: false, displayOrder: 1, active: true };
      const penB: PenaltyDefinition = { id: 'pen-fest-b', rulesetVersionId: 'vb', code: 'PB', name: 'Falta Festival B', deduction: 3.0, isQuickAction: false, displayOrder: 1, active: true };
      state.penaltyDefinitions!.push(penA, penB);

      const compA = createCompetition(state, { name: 'Festival Alpha', slug: 'fest-alpha', country: 'Colombia', city: 'Cali' }, adminActor);
      const rsA = createRuleset(state, compA.id, { name: 'Reglamento Alpha' }, adminActor);
      const vA = createRulesetVersion(state, rsA.id, { name: 'VA', scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.5] }, penaltyDefinitionIds: ['pen-fest-a'] }, adminActor);

      const compB = createCompetition(state, { name: 'Festival Beta', slug: 'fest-beta', country: 'Colombia', city: 'Medellín' }, adminActor);
      const rsB = createRuleset(state, compB.id, { name: 'Reglamento Beta' }, adminActor);
      const vB = createRulesetVersion(state, rsB.id, { name: 'VB', scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 1, stepIncrements: [1] }, penaltyDefinitionIds: ['pen-fest-b'] }, adminActor);

      const resolvedA = resolveCompetitionConfiguration(state, { competitionId: compA.id, rulesetVersionId: vA.id });
      const resolvedB = resolveCompetitionConfiguration(state, { competitionId: compB.id, rulesetVersionId: vB.id });

      assert.equal(resolvedA.penaltyCatalog.length, 1);
      assert.equal(resolvedA.penaltyCatalog[0].id, 'pen-fest-a');

      assert.equal(resolvedB.penaltyCatalog.length, 1);
      assert.equal(resolvedB.penaltyCatalog[0].id, 'pen-fest-b');
    });

    it('T38: Versión sintetizada legacy resuelve catálogo inicial por compatibilidad retroactiva', () => {
      const migrated = migrateStateV1ToV2({
        competition: { minScore: 5.0, maxScore: 10.0 },
        categories: [],
        criteria: [],
        dancers: [],
        scores: [],
      });

      const resolved = resolveCompetitionConfiguration(migrated, {
        competitionId: 'comp-legacy-default',
        rulesetVersionId: 'ruleset-legacy-v1',
      });

      assert.ok(resolved.penaltyCatalog.length >= INITIAL_PENALTY_DEFINITIONS.length);
    });
  });

  // ============================================================================
  // SUITE 2: API ENDPOINTS, RBAC, SECURITY & AUDIT (T39 - T50 & SECTION 28)
  // ============================================================================
  describe('Suite 2: Endpoints REST, RBAC, Seguridad y Auditoría (T39 - T50 & Sección 28)', () => {
    let superCookie = '';
    let adminCookie = '';
    let judgeCookie = '';

    beforeEach(async () => {
      const state = createFreshBaseState();
      await startHttpServer(state);
      superCookie = await loginAs('superadmin');
      adminCookie = await loginAs('admin');
      judgeCookie = await loginAs('juez1');
    });

    afterEach(async () => {
      await stopHttpServer();
    });

    it('T39 & T40: Superadmin y Admin pueden realizar operaciones de configuración completas', async () => {
      // POST /api/competitions con Superadmin
      const resComp = await httpPost(superCookie, '/api/competitions', {
        name: 'Copa Colombia Salsa',
        slug: 'copa-colombia-salsa',
        country: 'Colombia',
        city: 'Bogota',
      });
      assert.equal(resComp.status, 201);
      const compId = resComp.data.competition.id;

      // POST /api/competitions/:id/editions con Admin
      const resEd = await httpPost(adminCookie, `/api/competitions/${compId}/editions`, {
        name: 'Edición 2026',
        year: 2026,
        startDate: '2026-11-01',
        endDate: '2026-11-03',
        status: 'draft',
      });
      assert.equal(resEd.status, 201);
      const edId = resEd.data.edition.id;

      // PUT /api/editions/:id con Admin
      const resEdPut = await httpPut(adminCookie, `/api/editions/${edId}`, {
        name: 'Edición 2026 Renombrada',
      });
      assert.equal(resEdPut.status, 200);
      assert.equal(resEdPut.data.edition.name, 'Edición 2026 Renombrada');

      // POST /api/competitions/:id/rulesets con Admin
      const resRs = await httpPost(adminCookie, `/api/competitions/${compId}/rulesets`, {
        name: 'Reglamento Copa',
        description: 'Reglas oficiales',
      });
      assert.equal(resRs.status, 201);
      const rsId = resRs.data.ruleset.id;

      // POST /api/rulesets/:id/versions con Superadmin
      const resVer = await httpPost(superCookie, `/api/rulesets/${rsId}/versions`, {
        name: 'Versión Borrador 1',
        scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.25] },
      });
      assert.equal(resVer.status, 201);
    });

    it('T41, T42 & T43: Un juez recibe HTTP 403 Forbidden y un usuario anónimo recibe 401 Unauthorized', async () => {
      // 1. Intento de crear competencia por un juez -> 403
      const resJudgeCreate = await httpPost(judgeCookie, '/api/competitions', {
        name: 'Intento de Juez',
        slug: 'intento-juez',
        country: 'Colombia',
        city: 'Cali',
      });
      assert.equal(resJudgeCreate.status, 403);

      // 2. Intento anónimo sin cookie -> 401
      const resAnon = await httpPost(null, '/api/competitions', {
        name: 'Intento Anonimo',
        slug: 'intento-anon',
        country: 'Colombia',
        city: 'Cali',
      });
      assert.equal(resAnon.status, 401);

      // 3. Crear competencia legítima para probar mutaciones del juez
      const resComp = await httpPost(superCookie, '/api/competitions', {
        name: 'Certamen Oficial',
        slug: 'certamen-oficial',
        country: 'Colombia',
        city: 'Cali',
      });
      const compId = resComp.data.competition.id;

      // Juez intenta editar competencia -> 403
      const resJudgePut = await httpPut(judgeCookie, `/api/competitions/${compId}`, { name: 'Hacked' });
      assert.equal(resJudgePut.status, 403);

      // Juez intenta desactivar competencia -> 403
      const resJudgeDeact = await httpPost(judgeCookie, `/api/competitions/${compId}/deactivate`, {});
      assert.equal(resJudgeDeact.status, 403);

      // Juez intenta eliminar competencia -> 403
      const resJudgeDel = await httpDelete(judgeCookie, `/api/competitions/${compId}`);
      assert.equal(resJudgeDel.status, 403);
    });

    it('SECCIÓN 28: Pruebas adversariales de seguridad (403, 401, 409 y cross-competition)', async () => {
      // 1. Crear competencia A y competencia B
      const compA = (await httpPost(superCookie, '/api/competitions', { name: 'Certamen A', slug: 'cert-a', country: 'Col', city: 'Cali' })).data.competition;
      const compB = (await httpPost(superCookie, '/api/competitions', { name: 'Certamen B', slug: 'cert-b', country: 'Col', city: 'Buga' })).data.competition;

      // 2. Crear reglamento en B
      const rsB = (await httpPost(superCookie, `/api/competitions/${compB.id}/rulesets`, { name: 'Reglas B' })).data.ruleset;

      // 3. Crear edición en A que intente activar versión de reglamento que pertenece a B (cross-competition)
      const vB = (await httpPost(superCookie, `/api/rulesets/${rsB.id}/versions`, {
        name: 'VB',
        scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 1, stepIncrements: [1] },
      })).data.rulesetVersion;

      // Intentar crear edición en A apuntando a versión de B -> 409 o 400
      const resCrossEd = await httpPost(superCookie, `/api/competitions/${compA.id}/editions`, {
        name: 'Edicion A Hacked',
        year: 2026,
        startDate: '2026-01-01',
        endDate: '2026-01-02',
        activeRulesetVersionId: vB.id,
      });
      assert.ok([400, 409].includes(resCrossEd.status), `Cross-competition debe responder 400 o 409 (recibido: ${resCrossEd.status})`);

      // 4. Bloquear vB y verificar que PUT /api/ruleset-versions/:id responde 409 Conflict
      await httpPost(superCookie, `/api/ruleset-versions/${vB.id}/lock`, {});
      const resMutateLocked = await httpPut(superCookie, `/api/ruleset-versions/${vB.id}`, {
        name: 'Intento de Mutar Locked',
      });
      assert.equal(resMutateLocked.status, 409, 'Mutación de versión bloqueada debe responder 409 Conflict');

      // 5. Intentar eliminar versión bloqueada -> 409
      const resDelLocked = await httpDelete(superCookie, `/api/ruleset-versions/${vB.id}`);
      assert.equal(resDelLocked.status, 409, 'Eliminación de versión bloqueada debe responder 409 Conflict');
    });

    it('T44 - T49: Asientos de auditoría en todas las operaciones con actor y monotonia de versión (T50)', async () => {
      // Crear competencia
      const resComp = await httpPost(superCookie, '/api/competitions', {
        name: 'Certamen Audit',
        slug: 'cert-audit',
        country: 'Colombia',
        city: 'Cali',
      });
      assert.equal(resComp.status, 201);
      const vFirst = resComp.data.version;
      assert.ok(vFirst >= 2);

      // Consultar auditoría con superadmin
      const resAudit = await httpGet(superCookie, '/api/audit?action=competition_created');
      assert.equal(resAudit.status, 200);
      assert.ok(resAudit.data.entries.length >= 1);
      const entry = resAudit.data.entries[0];
      assert.equal(entry.action, 'competition_created');
      assert.equal(entry.userId, 'usr-super');
      assert.equal(entry.userName, 'Super Admin');
      assert.equal(entry.userRole, 'superadmin');

      // Actualizar competencia -> debe incrementar la versión monótonamente
      const resPut = await httpPut(adminCookie, `/api/competitions/${resComp.data.competition.id}`, {
        name: 'Certamen Audit Renombrado',
      });
      assert.equal(resPut.status, 200);
      assert.ok(resPut.data.version > vFirst, 'Version must increment monotonically');

      // Consultar auditoría de actualización
      const resAuditPut = await httpGet(adminCookie, '/api/audit?action=competition_updated');
      assert.ok(resAuditPut.data.entries.some((e: any) => e.userId === 'usr-admin' && e.action === 'competition_updated'));
    });
  });

  // ============================================================================
  // SUITE 3: HISTORICAL INTEGRITY & RESOLUTION (T51 - T53)
  // ============================================================================
  describe('Suite 3: Integridad Histórica y Resolución de Instantáneas (T51 - T53)', () => {
    let state: ServerDatabaseState;

    beforeEach(() => {
      state = createFreshBaseState();
    });

    it('T51 & T52: Clonar versión bloqueada genera nueva versión borrador v+1 sin alterar la versión histórica', () => {
      const comp = createCompetition(state, { name: 'Mundial Clones', slug: 'mundial-clones', country: 'Col', city: 'Cali' }, adminActor);
      const rs = createRuleset(state, comp.id, { name: 'Reglamento Clones' }, adminActor);
      const v1 = createRulesetVersion(
        state,
        rs.id,
        {
          name: 'Reglamento v1 Oficial',
          scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25] },
          penaltyDefinitionIds: ['pen-def-time'],
        },
        adminActor
      );
      lockRulesetVersion(state, v1.id, adminActor);

      // Clonar v1
      const v2 = cloneRulesetVersion(state, v1.id, adminActor, 'Reglamento v2 Borrador Evolucionado');

      assert.equal(v2.versionNumber, 2);
      assert.equal(v2.status, 'draft');
      assert.equal(v2.isLocked, false);
      assert.equal(v2.name, 'Reglamento v2 Borrador Evolucionado');

      // Modificar v2
      updateRulesetVersion(
        state,
        v2.id,
        {
          scoringScale: { minScore: 1.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
        },
        adminActor
      );

      // Verificar que v1 permanece 100% congelada
      const reloadedV1 = state.rulesetVersions!.find((v) => v.id === v1.id)!;
      assert.equal(reloadedV1.isLocked, true);
      assert.equal(reloadedV1.scoringScale.minScore, 5.0);
      assert.equal(reloadedV1.versionNumber, 1);
    });

    it('T53: resolveCompetitionConfiguration con RoundSnapshot congelado respeta la configuración histórica de la ronda', () => {
      const rubricHist: Rubric = {
        id: 'rub-historica',
        rulesetVersionId: 'rv-historico-2024',
        name: 'Rúbrica 2024',
        version: 1,
        isLocked: true,
        criteria: [
          { id: 'crit-hist', rubricId: 'rub-historica', name: 'Compás Histórico', description: 'desc', weight: 1, scaleMin: 5, scaleMax: 10, stepIncrements: [0.25], order: 1, active: true },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: {
          policy: 'judge_and_admin',
          authorizedRoles: ['judge', 'admin', 'superadmin'],
        },
      };

      const snapshot: RoundSnapshot = {
        roundId: 'round-congelada-2024',
        capturedAt: '2024-10-15T18:00:00.000Z',
        rulesetVersionId: 'rv-historico-2024',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
        rubric: rubricHist,
        penaltyDefinitions: [
          { id: 'pen-hist-1', rulesetVersionId: 'rv-historico-2024', code: 'H01', name: 'Infracción Histórica', deduction: 0.5, isQuickAction: false, displayOrder: 1, active: true },
        ],
        judgePanel: {
          roundId: 'round-congelada-2024',
          assignedJudgeIds: ['usr-judge-1'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
      };

      state.roundSnapshots!['round-congelada-2024'] = snapshot;

      // Resolver con roundId congelado
      const resolved = resolveCompetitionConfiguration(state, {
        competitionId: 'comp-x',
        roundId: 'round-congelada-2024',
      });

      assert.equal(resolved.scoringScale.minScore, 5.0);
      assert.equal(resolved.scoringScale.maxScore, 10.0);
      assert.equal(resolved.rubric?.name, 'Rúbrica 2024');
      assert.equal(resolved.rubric?.criteria[0].name, 'Compás Histórico');
      assert.equal(resolved.penaltyCatalog[0].code, 'H01');
    });
  });

  // ============================================================================
  // SUITE 4: REGRESSION & COMPATIBILITY CHECKS (T54 - T58)
  // ============================================================================
  describe('Suite 4: Regresión y Compatibilidad Retroactiva (T54 - T58)', () => {
    it('T54: migrateStateV1ToV2 sintetiza de forma idempotente las colecciones canónicas', () => {
      const v1State = {
        competition: { name: 'Cali Open Antiguo', minScore: 5.0, maxScore: 10.0 },
        categories: [
          {
            id: 'c1',
            name: 'Salsa',
            modalities: [{ id: 'm1', name: 'Parejas', roundType: 'final' as const, assignedJudgeIds: ['j1'] }],
          },
        ],
        criteria: [{ id: 'cr1', name: 'Ritmo' }],
        dancers: [],
        scores: [],
      };

      const v2 = migrateStateV1ToV2(v1State);
      assert.equal(v2.schemaVersion, 2);
      assert.ok(v2.competitions.length >= 1);
      assert.ok(v2.editions.length >= 1);
      assert.ok(v2.rulesets.length >= 1);
      assert.ok(v2.rulesetVersions.length >= 1);
      assert.ok(v2.rubrics.length >= 1);
      assert.ok(v2.rounds.length >= 1);
    });

    it('T55 & T56: calculateRoundResults opera de forma idéntica y precisa con escala no-10 (ej. 0 a 100)', () => {
      const cat = { id: 'cat-100', name: 'Cali Libre 100', order: 1, modalities: [] };
      const mod = {
        id: 'mod-100',
        categoryId: 'cat-100',
        name: 'Open 100',
        order: 1,
        assignedJudgeIds: ['usr-j1'],
        roundType: 'final' as const,
        minScore: 0,
        maxScore: 100,
      };
      const dancers = [{ id: 'dan-1', name: 'Artista 100 Puntos', categoryId: 'cat-100', modalityId: 'mod-100' }];
      const scores = [
        {
          id: 'sc-1',
          dancerId: 'dan-1',
          judgeId: 'usr-j1',
          judgeName: 'Juez Uno',
          criteriaScores: { 'crit-1': 85.5, 'crit-2': 90.0 },
          penalties: [{ penaltyId: 'pen-1', deduction: 2.0 }],
          penalty: 2.0,
          totalCriteria: 87.75,
          finalScore: 85.75,
          total: 85.75,
          timestamp: new Date().toISOString(),
        },
      ];

      const res = calculateRoundResults({
        category: cat,
        modality: mod,
        dancers: dancers as any,
        scores: scores as any,
      });

      assert.equal(res.rankedResults.length, 1);
      assert.equal(res.rankedResults[0].rank, 1);
      assert.equal(res.rankedResults[0].finalNetScore, 85.75);
    });

    it('T57: server_db.json físico conserva exactamente su suma de verificación original', () => {
      const currentMd5 = computeMd5(officialDbPath);
      assert.equal(currentMd5, OFFICIAL_DB_MD5, 'server_db.json MD5 debe ser exactamente 7ea3a9cd4e475ad9a17a9b0c6e80c4f0');
    });

    it('T58: El estado público exportado preserva colecciones de multicompetencia', async () => {
      const state = createFreshBaseState();
      await startHttpServer(state);
      const cookie = await loginAs('superadmin');

      // Crear competencia y consultar /api/state
      await httpPost(cookie, '/api/competitions', {
        name: 'Certamen Public State',
        slug: 'cert-pub',
        country: 'Colombia',
        city: 'Cali',
      });

      const resPublic = await httpGet(cookie, '/api/state');
      assert.equal(resPublic.status, 200);
      assert.ok(Array.isArray(resPublic.data.competitions));
      assert.ok(resPublic.data.competitions.some((c: any) => c.slug === 'cert-pub'));

      await stopHttpServer();
    });
  });

  // ============================================================================
  // SUITE 5: SECTION 27 MULTI-COMPETITION END-TO-END SCENARIO
  // ============================================================================
  describe('Suite 5: Sección 27 — Simulación Integral de Dos Festivales Coexistentes', () => {
    let state: ServerDatabaseState;

    beforeEach(() => {
      state = createFreshBaseState();
    });

    it('Simula FESTIVAL A (5 a 10, 4 faltas) y FESTIVAL B (0 a 100, 2 faltas) con aislamiento total y evolución v1 -> v2', () => {
      // 1. Configurar faltas específicas en el catálogo
      const penA1: PenaltyDefinition = { id: 'pen-a-vestuario', rulesetVersionId: 'v-mundial-1', code: 'A01', name: 'Caída de Vestuario', deduction: 0.5, isQuickAction: true, displayOrder: 1, active: true };
      const penA2: PenaltyDefinition = { id: 'pen-a-tiempo', rulesetVersionId: 'v-mundial-1', code: 'A02', name: 'Fuera de Tiempo', deduction: 1.0, isQuickAction: false, displayOrder: 2, active: true };
      const penA3: PenaltyDefinition = { id: 'pen-a-acro', rulesetVersionId: 'v-mundial-1', code: 'A03', name: 'Acrobacia No Permitida', deduction: 1.5, isQuickAction: false, displayOrder: 3, active: true };
      const penA4: PenaltyDefinition = { id: 'pen-a-contacto', rulesetVersionId: 'v-mundial-1', code: 'A04', name: 'Pérdida de Contacto', deduction: 0.25, isQuickAction: true, displayOrder: 4, active: true };

      const penB1: PenaltyDefinition = { id: 'pen-b-invasion', rulesetVersionId: 'v-buga-1', code: 'B01', name: 'Invasión de Pista', deduction: 5.0, isQuickAction: false, displayOrder: 1, active: true };
      const penB2: PenaltyDefinition = { id: 'pen-b-musica', rulesetVersionId: 'v-buga-1', code: 'B02', name: 'Edición Musical Fallida', deduction: 10.0, isQuickAction: false, displayOrder: 2, active: true };

      state.penaltyDefinitions!.push(penA1, penA2, penA3, penA4, penB1, penB2);

      // 2. CONFIGURAR FESTIVAL A: "Festival Mundial de Salsa"
      const compA = createCompetition(state, {
        name: 'Festival Mundial de Salsa',
        slug: 'festival-mundial-de-salsa',
        country: 'Colombia',
        city: 'Cali',
      }, superAdminActor);

      const edA = createEdition(state, compA.id, {
        name: 'Mundial 2026',
        year: 2026,
        startDate: '2026-09-10',
        endDate: '2026-09-15',
        status: 'in_progress',
        defaultScaleMin: 5.0,
        defaultScaleMax: 10.0,
      }, adminActor);

      const rsA = createRuleset(state, compA.id, {
        name: 'Reglamento Oficial Mundial',
      }, adminActor);

      const rubricA: Rubric = {
        id: 'rub-mundial-v1',
        rulesetVersionId: 'v-mundial-1',
        name: 'Rúbrica Mundial 5-10',
        version: 1,
        isLocked: false,
        criteria: [
          { id: 'ca-1', rubricId: 'rub-mundial-v1', name: 'Tempo y Ritmo', description: 'desc', weight: 1.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.25], order: 1, active: true },
          { id: 'ca-2', rubricId: 'rub-mundial-v1', name: 'Técnica y Dificultad', description: 'desc', weight: 1.0, scaleMin: 5, scaleMax: 10, stepIncrements: [0.25], order: 2, active: true },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: {
          policy: 'judge_and_admin',
          authorizedRoles: ['judge', 'admin', 'superadmin'],
        },
      };
      state.rubrics!.push(rubricA);

      const vA1 = createRulesetVersion(state, rsA.id, {
        name: 'Mundial Ruleset v1 Oficial',
        scoringScale: { minScore: 5.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.25, 0.5] },
        rubricId: rubricA.id,
        penaltyDefinitionIds: ['pen-a-vestuario', 'pen-a-tiempo', 'pen-a-acro', 'pen-a-contacto'],
      }, adminActor);

      activateRulesetVersion(state, vA1.id, adminActor, edA.id);

      // 3. CONFIGURAR FESTIVAL B: "Buga Salsa Festival"
      const compB = createCompetition(state, {
        name: 'Buga Salsa Festival',
        slug: 'buga-salsa-festival',
        country: 'Colombia',
        city: 'Buga',
      }, superAdminActor);

      const edB = createEdition(state, compB.id, {
        name: 'Buga Fest 2026',
        year: 2026,
        startDate: '2026-11-20',
        endDate: '2026-11-22',
        status: 'in_progress',
        defaultScaleMin: 0,
        defaultScaleMax: 100,
      }, adminActor);

      const rsB = createRuleset(state, compB.id, {
        name: 'Reglamento Buga Salsa 100 Puntos',
      }, adminActor);

      const rubricB: Rubric = {
        id: 'rub-buga-v1',
        rulesetVersionId: 'v-buga-1',
        name: 'Rúbrica Buga 0-100',
        version: 1,
        isLocked: false,
        criteria: [
          { id: 'cb-1', rubricId: 'rub-buga-v1', name: 'Coreografía', description: 'desc', weight: 1.0, scaleMin: 0, scaleMax: 100, stepIncrements: [1.0], order: 1, active: true },
          { id: 'cb-2', rubricId: 'rub-buga-v1', name: 'Expresión Artística', description: 'desc', weight: 1.0, scaleMin: 0, scaleMax: 100, stepIncrements: [1.0], order: 2, active: true },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 1,
        penaltyDeductionMethod: 'off_final_average',
        penaltyAuthorization: {
          policy: 'judge_and_admin',
          authorizedRoles: ['judge', 'admin', 'superadmin'],
        },
      };
      state.rubrics!.push(rubricB);

      const vB1 = createRulesetVersion(state, rsB.id, {
        name: 'Buga Ruleset v1 Oficial',
        scoringScale: { minScore: 0, maxScore: 100, precisionDecimals: 1, stepIncrements: [1.0] },
        rubricId: rubricB.id,
        penaltyDefinitionIds: ['pen-b-invasion', 'pen-b-musica'],
      }, adminActor);

      activateRulesetVersion(state, vB1.id, adminActor, edB.id);

      // 4. VERIFICAR AISLAMIENTO TOTAL ENTRE FESTIVAL A Y FESTIVAL B
      const resA = resolveCompetitionConfiguration(state, { competitionId: compA.id, editionId: edA.id });
      const resB = resolveCompetitionConfiguration(state, { competitionId: compB.id, editionId: edB.id });

      assert.equal(resA.scoringScale.minScore, 5.0);
      assert.equal(resA.scoringScale.maxScore, 10.0);
      assert.equal(resA.penaltyCatalog.length, 4);
      assert.deepEqual(resA.penaltyCatalog.map((p) => p.id).sort(), ['pen-a-vestuario', 'pen-a-tiempo', 'pen-a-acro', 'pen-a-contacto'].sort());

      assert.equal(resB.scoringScale.minScore, 0);
      assert.equal(resB.scoringScale.maxScore, 100);
      assert.equal(resB.penaltyCatalog.length, 2);
      assert.deepEqual(resB.penaltyCatalog.map((p) => p.id).sort(), ['pen-b-invasion', 'pen-b-musica'].sort());

      // 5. CONGELAR FESTIVAL A V1 Y EJECUTAR RONDA HISTÓRICA
      lockRulesetVersion(state, vA1.id, superAdminActor);
      assert.equal(vA1.isLocked, true);

      // Crear instantánea de ronda congelada en vA1
      const roundAId = 'round-mundial-final-2026';
      state.roundSnapshots![roundAId] = {
        roundId: roundAId,
        capturedAt: new Date().toISOString(),
        rulesetVersionId: vA1.id,
        scoringScale: vA1.scoringScale,
        rubric: rubricA,
        penaltyDefinitions: resA.penaltyCatalog,
        judgePanel: {
          roundId: roundAId,
          assignedJudgeIds: ['usr-judge-1'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
      };

      // 6. EVOLUCIONAR FESTIVAL A HACIA V2 (clonar sin mutar histórico)
      const vA2 = cloneRulesetVersion(state, vA1.id, adminActor, 'Mundial Ruleset v2 — Escala 1 a 10 con 1 Falta');
      updateRulesetVersion(state, vA2.id, {
        scoringScale: { minScore: 1.0, maxScore: 10.0, precisionDecimals: 2, stepIncrements: [0.5] },
        penaltyDefinitionIds: ['pen-a-tiempo'],
      }, adminActor);

      activateRulesetVersion(state, vA2.id, adminActor, edA.id);

      // 7. VERIFICAR QUE LA RONDA HISTÓRICA CONTINÚA RESOLVIENDO V1 (5 a 10 con 4 faltas)
      // MIENTRAS QUE LA NUEVA CONFIGURACIÓN DE FESTIVAL A RESUELVE V2 (1 a 10 con 1 falta)
      // Y FESTIVAL B SIGUE INTACTO (0 a 100 con 2 faltas)
      const resRoundHistorical = resolveCompetitionConfiguration(state, { competitionId: compA.id, roundId: roundAId });
      assert.equal(resRoundHistorical.scoringScale.minScore, 5.0, 'La ronda histórica debe conservar minScore 5.0');
      assert.equal(resRoundHistorical.penaltyCatalog.length, 4, 'La ronda histórica debe conservar sus 4 faltas');

      const resCurrentA = resolveCompetitionConfiguration(state, { competitionId: compA.id, editionId: edA.id });
      assert.equal(resCurrentA.scoringScale.minScore, 1.0, 'La nueva versión activa debe resolver minScore 1.0');
      assert.equal(resCurrentA.penaltyCatalog.length, 1, 'La nueva versión debe resolver únicamente 1 falta');

      const resCurrentB = resolveCompetitionConfiguration(state, { competitionId: compB.id, editionId: edB.id });
      assert.equal(resCurrentB.scoringScale.minScore, 0, 'Festival B no debió sufrir mutación alguna');
      assert.equal(resCurrentB.scoringScale.maxScore, 100);
      assert.equal(resCurrentB.penaltyCatalog.length, 2);
    });
  });
});
