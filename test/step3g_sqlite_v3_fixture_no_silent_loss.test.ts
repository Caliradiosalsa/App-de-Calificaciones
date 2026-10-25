/**
 * STEP 3G — WS-B/WS-C: EL FIXTURE V3 NO PIERDE ESTADO EN SILENCIO
 *
 * Contrato: §10 (WS-B), §11 (WS-C) y §24 (AC-3G-05..09) de
 * `docs/PHASE 3 — STEP 3G — ARCHITECTURE CONTRACT.md`.
 *
 * Invariantes que demuestra este archivo:
 *
 * 1. El round-trip JSON→SQLite→JSON preserva el estado V3 COMPLETO con
 *    igualdad profunda (no conteos), incluidas las 26 claves del contrato.
 * 2. La fidelidad se verifica leyendo las TABLAS relacionales, sin el blob.
 * 3. Snapshots de ronda y cualificaciones (con `supersedes` y `assignments`)
 *    sobreviven sin canonizarse fuera.
 * 4. `SqliteStateStore` no altera esos datos al abrir ni al persistir.
 * 5. Migrar dos veces a destinos nuevos produce el mismo estado; migrar sobre
 *    una base existente falla cerrado y NO la destruye (idempotencia segura).
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  migrateJsonToSqlite,
  exportSqliteToJson,
  verifySqliteDatabase,
  isSqliteSupported,
} from '../src/server/sqlitePersistence.ts';
import { SqliteStateStore } from '../src/server/sqliteStateStore.ts';
import { SUPPORTED_STATE_KEYS, SqliteTargetNotMigratableError } from '../src/server/sqliteSchema.ts';
import { hashPassword } from '../src/server/auth.ts';

const ROUND_ID = 'round-3g-v3';
const SNAPSHOT_CAPTURED_AT = '2026-02-01T09:00:00.000Z';

function buildV3Fixture(): any {
  return {
    version: 12,
    schemaVersion: 3,
    competition: { minScore: 5, maxScore: 10, stepIncrements: [0.1], usesBibNumber: true },
    users: [
      {
        id: 'usr-admin',
        username: 'admin',
        name: 'Admin',
        role: 'admin',
        passwordHash: hashPassword('admin'),
        active: true,
      },
      {
        id: 'usr-juez-1',
        username: 'juez1',
        name: 'Juez Uno',
        role: 'judge',
        judgeIndex: 1,
        passwordHash: hashPassword('juez1'),
        active: true,
      },
    ],
    categories: [
      {
        id: 'cat-salsa',
        name: 'Salsa',
        order: 1,
        editionId: 'edition-3g',
        additionalMedalists: 1,
        modalities: [
          {
            id: 'mod-on1',
            categoryId: 'cat-salsa',
            name: 'Pareja On1',
            order: 1,
            rulesetVersionId: 'ruleset-mundial-v1',
            assignedJudgeIds: ['usr-juez-1'],
            roundType: 'final',
            additionalMedalists: 1,
          },
        ],
      },
    ],
    criteria: [
      { id: 'crit-tecnica', name: 'Técnica', order: 1, active: true },
      { id: 'crit-sabor', name: 'Sabor', order: 2, active: true },
    ],
    dancers: [
      { id: 'dan-1', name: 'Participante 1', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '101' },
      { id: 'dan-2', name: 'Participante 2', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '102' },
    ],
    scores: [
      {
        id: 'score-3g-v3-1',
        dancerId: 'dan-1',
        roundId: ROUND_ID,
        judgeId: 'usr-juez-1',
        judgeName: 'Juez Uno',
        criteriaScores: { 'crit-tecnica': 8.5, 'crit-sabor': 9 },
        penalty: 0.5,
        totalCriteria: 8.75,
        finalScore: 8.25,
        timestamp: '2026-02-01T09:10:00.000Z',
        confirmed: true,
        revision: 2,
        notes: 'Nota moderna con metadatos extra',
      },
      {
        id: 'score-3g-v3-2',
        dancerId: 'dan-2',
        roundId: ROUND_ID,
        judgeId: 'usr-juez-1',
        judgeName: 'Juez Uno',
        criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
        penalty: 0,
        totalCriteria: 9,
        finalScore: 9,
        timestamp: '2026-02-01T09:11:00.000Z',
        confirmed: true,
        revision: 0,
      },
    ],
    podiumVotes: [
      { id: 'pv-1', roundKey: ROUND_ID, judgeId: 'usr-juez-1', dancerId: 'dan-1', approved: true, timestamp: '2026-02-01T09:20:00.000Z' },
    ],
    debateMessages: [
      {
        id: 'msg-1',
        roundId: ROUND_ID,
        userId: 'usr-juez-1',
        userName: 'Juez Uno',
        message: 'Revisemos la penalización.',
        timestamp: '2026-02-01T09:21:00.000Z',
      },
    ],
    judgeActiveDancers: {
      'usr-juez-1': { judgeId: 'usr-juez-1', dancerId: 'dan-1', updatedAt: '2026-02-01T09:22:00.000Z' },
    },
    dismissedDebateVoteIds: ['vote-dismissed-1'],
    tieResolutions: {
      [`${ROUND_ID}`]: {
        roundId: ROUND_ID,
        method: 'judge_vote',
        resolvedBy: 'usr-admin',
        resolvedAt: '2026-02-01T09:25:00.000Z',
        winnerDancerId: 'dan-1',
      },
    },
    processedOperations: {
      'op-3g-1': {
        idempotencyKey: 'op-3g-1',
        operationType: 'submit_score',
        userId: 'usr-juez-1',
        statusCode: 200,
        responseBody: { ok: true },
        createdAt: '2026-02-01T09:12:00.000Z',
      },
    },
    auditLog: [
      {
        id: 'audit-3g-1',
        timestamp: '2026-02-01T09:30:00.000Z',
        action: 'round_published',
        userId: 'usr-admin',
        userName: 'Admin',
        userRole: 'admin',
        details: 'Ronda publicada',
        participantId: null,
        roundId: ROUND_ID,
        competitionId: 'comp-3g',
        editionId: 'edition-3g',
      },
    ],
    scoreReviewRequests: [
      {
        id: 'review-1',
        roundId: ROUND_ID,
        dancerId: 'dan-1',
        requestedByUserId: 'usr-juez-1',
        status: 'open',
        createdAt: '2026-02-01T09:15:00.000Z',
      },
    ],
    competitions: [
      {
        id: 'comp-3g',
        name: 'Certamen 3G',
        slug: 'certamen-3g',
        country: 'Colombia',
        city: 'Cali',
        activeEditionId: 'edition-3g',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    editions: [
      {
        id: 'edition-3g',
        competitionId: 'comp-3g',
        name: 'Edición 3G',
        year: 2026,
        startDate: '2026-02-01',
        endDate: '2026-02-02',
        status: 'in_progress',
        activeRulesetVersionId: 'ruleset-mundial-v1',
        defaultScaleMin: 5,
        defaultScaleMax: 10,
        defaultIncrementSteps: [0.1],
        usesBibNumber: true,
        additionalMedalists: 1,
      },
    ],
    rulesets: [
      {
        id: 'ruleset-mundial',
        competitionId: 'comp-3g',
        name: 'Reglamento Mundial',
        activeVersionId: 'ruleset-mundial-v1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    rulesetVersions: [
      {
        id: 'ruleset-mundial-v1',
        rulesetId: 'ruleset-mundial',
        name: 'Reglamento Mundial v1',
        versionNumber: 1,
        status: 'active',
        isLocked: true,
        rubricId: 'rubric-mundial-v1',
        scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.1] },
        penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge', maxPenalty: 5 },
        createdAt: '2026-02-01T08:00:00.000Z',
      },
    ],
    rubrics: [
      {
        id: 'rubric-mundial-v1',
        rulesetVersionId: 'ruleset-mundial-v1',
        editionId: 'edition-3g',
        name: 'Rúbrica Mundial',
        version: 1,
        isLocked: true,
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        criteria: [
          { id: 'crit-tecnica', rubricId: 'rubric-mundial-v1', name: 'Técnica', weight: 1, order: 1 },
          { id: 'crit-sabor', rubricId: 'rubric-mundial-v1', name: 'Sabor', weight: 1, order: 2 },
        ],
      },
    ],
    penaltyDefinitions: [
      {
        id: 'pen-1',
        code: 'late',
        name: 'Retraso',
        defaultDeduction: 0.5,
        maxDeduction: 2,
        requiresReason: true,
        active: true,
      },
    ],
    rounds: [
      {
        id: ROUND_ID,
        categoryId: 'cat-salsa',
        modalityId: 'mod-on1',
        name: 'Final 3G',
        type: 'final',
        sequenceOrder: 1,
        status: 'published',
        rulesetVersionId: 'ruleset-mundial-v1',
        qualifyingSlots: 1,
        metadata: { mesa: 'Control 1' },
        version: 4,
        isPanelLocked: true,
        judgePanel: {
          roundId: ROUND_ID,
          assignedJudgeIds: ['usr-juez-1'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          headJudgeId: 'usr-juez-1',
          authorizedPenaltyJudgeIds: ['usr-juez-1'],
        },
        publicationHistory: [
          {
            previousClosedAt: '2026-02-01T09:00:00.000Z',
            previousClosedByUserId: 'usr-admin',
            previousPublishedAt: '2026-02-01T09:30:00.000Z',
            previousPublishedByUserId: 'usr-admin',
            supersededAt: '2026-02-01T09:45:00.000Z',
            supersededByUserId: 'usr-admin',
            reason: 'Corrección',
          },
        ],
        closedAt: '2026-02-01T09:29:00.000Z',
        publishedAt: '2026-02-01T09:30:00.000Z',
        quorumOverridden: false,
        closedByUserId: 'usr-admin',
        publishedByUserId: 'usr-admin',
      },
    ],
    roundSnapshots: {
      [ROUND_ID]: {
        roundId: ROUND_ID,
        capturedAt: SNAPSHOT_CAPTURED_AT,
        rulesetVersionId: 'ruleset-mundial-v1',
        rulesetVersionName: 'Reglamento Mundial v1',
        roundType: 'final',
        roundName: 'Final 3G',
        scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.1] },
        penaltyDefinitions: [{ id: 'pen-1', code: 'late', defaultDeduction: 0.5, maxDeduction: 2 }],
        rubric: {
          id: 'rubric-mundial-v1',
          criteria: [
            { id: 'crit-tecnica', name: 'Técnica', weight: 1, order: 1 },
            { id: 'crit-sabor', name: 'Sabor', weight: 1, order: 2 },
          ],
        },
        judgePanel: {
          roundId: ROUND_ID,
          assignedJudgeIds: ['usr-juez-1'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          headJudgeId: 'usr-juez-1',
          authorizedPenaltyJudgeIds: ['usr-juez-1'],
        },
        qualifyingSlots: 1,
        additionalMedalists: 1,
        metadata: { mesa: 'Control 1' },
        qualificationRule: {
          mode: 'cut_line_tie_expansion',
          configured: true,
          maxQualifiers: 1,
          cutLineTie: 'all_tied_qualify',
          absentPolicy: 'excluded_from_candidates',
          version: 1,
        },
        rubricSource: 'ruleset',
      },
    },
    qualifications: {
      [ROUND_ID]: {
        roundId: ROUND_ID,
        computedAt: '2026-02-01T09:30:00.000Z',
        computedByUserId: 'usr-admin',
        resultVersionRef: 12,
        qualifyingSlotsAplicado: 1,
        qualifiedCount: 1,
        tieAtCut: false,
        rule: {
          mode: 'cut_line_tie_expansion',
          configured: true,
          maxQualifiers: 1,
          cutLineTie: 'all_tied_qualify',
          absentPolicy: 'excluded_from_candidates',
          version: 1,
        },
        assignments: [
          { dancerId: 'dan-2', participantName: 'Participante 2', rank: 1, isQualified: true, finalNetScore: 9, judgeCount: 1 },
          { dancerId: 'dan-1', participantName: 'Participante 1', rank: 2, isQualified: false, finalNetScore: 8.25, judgeCount: 1 },
        ],
      },
    },
    qualificationHistory: {
      [ROUND_ID]: [
        {
          roundId: ROUND_ID,
          computedAt: '2026-02-01T08:50:00.000Z',
          computedByUserId: 'usr-admin',
          qualifiedCount: 1,
          tieAtCut: false,
          rule: { mode: 'top_n', configured: true, maxQualifiers: 1, version: 1 },
          assignments: [
            { dancerId: 'dan-1', participantName: 'Participante 1', rank: 1, isQualified: true, finalNetScore: 8.5, judgeCount: 1 },
          ],
          supersedes: 'qual-3g-anterior',
        },
      ],
    },
  };
}

describe('STEP 3G — WS-B/C: round-trip V3 sin pérdida silenciosa', { skip: !isSqliteSupported() }, () => {
  let dir: string;
  let jsonPath: string;
  let sqlitePath: string;
  let sourceState: any;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'danza-3g-v3-'));
    jsonPath = path.join(dir, 'server_db.json');
    sqlitePath = path.join(dir, 'server_db.sqlite');
    sourceState = buildV3Fixture();
    fs.writeFileSync(jsonPath, JSON.stringify(sourceState, null, 2), 'utf-8');
  });

  after(() => {
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  });

  test('canario: el fixture V3 tiene contenido real y las 26 claves', () => {
    assert.ok(sourceState.rounds.length > 0);
    assert.ok(sourceState.scores.length > 0);
    assert.ok(sourceState.qualificationHistory[ROUND_ID].length > 0);
    assert.ok(Object.keys(sourceState.roundSnapshots).length > 0);
    assert.equal(
      Object.keys(sourceState).filter((k) => SUPPORTED_STATE_KEYS.includes(k as any)).length,
      SUPPORTED_STATE_KEYS.length,
      'El fixture debe cubrir TODAS las claves soportadas (si no, la fidelidad no prueba nada).'
    );
    assert.equal(Object.keys(sourceState).length, SUPPORTED_STATE_KEYS.length);
  });

  test('AC-3G-06: JSON→SQLite→JSON preserva TODO el estado V3 por igualdad profunda', () => {
    const result = migrateJsonToSqlite(jsonPath, sqlitePath);
    assert.ok(fs.existsSync(result.sqlitePath));
    assert.ok(result.stateKeys.length > 0);

    const fromBlob = exportSqliteToJson(sqlitePath);
    assert.deepEqual(
      fromBlob,
      sourceState,
      'El blob canónico debe ser exactamente el estado de origen (no una reconstrucción).'
    );

    /*
     * La prueba REAL de que las tablas relacionales representan el estado: se lee
     * la proyección sin el blob. Si algún campo moderno no se proyectara, aquí se ve.
     */
    const fromTables = exportSqliteToJson(sqlitePath, undefined, { ignoreSnapshot: true });
    assert.deepEqual(
      fromTables,
      sourceState,
      'La proyección relacional debe reconstruir el estado completo.'
    );

    const verification = verifySqliteDatabase(sqlitePath);
    assert.equal(verification.ok, true);
    assert.equal(verification.hasSnapshot, true);
    assert.equal(verification.projectionFidelity, 'ok', `Divergencias: ${(verification.divergentPaths ?? []).join(', ')}`);
    // `verifySqliteDatabase().schemaVersion` expone `PRAGMA user_version`, que versiona el
    // ESQUEMA SQLite (2), no el schemaVersion de la aplicación (3, en `_metadata`).
    assert.equal(verification.schemaVersion, 2);
    assert.equal(verification.stateKeyCount, SUPPORTED_STATE_KEYS.length);
  });

  test('AC-3G-07: el snapshot de ronda sobrevive sin alteración', () => {
    migrateJsonToSqlite(jsonPath, path.join(dir, 'snapshots.sqlite'));
    const exported = exportSqliteToJson(path.join(dir, 'snapshots.sqlite'));
    const snapshots = exported.roundSnapshots!;
    const sourceSnapshots = sourceState.roundSnapshots!;
    assert.deepEqual(snapshots[ROUND_ID], sourceSnapshots[ROUND_ID]);
    assert.equal(snapshots[ROUND_ID]!.capturedAt, SNAPSHOT_CAPTURED_AT);
    assert.deepEqual(snapshots[ROUND_ID]!.judgePanel.assignedJudgeIds, ['usr-juez-1']);
    assert.equal(snapshots[ROUND_ID]!.qualifyingSlots, 1);
    assert.equal(snapshots[ROUND_ID]!.qualificationRule!.maxQualifiers, 1);
    assert.equal(snapshots[ROUND_ID]!.rubricSource, 'ruleset');
  });

  test('AC-3G-08: qualifications y qualificationHistory sobreviven y SqliteStateStore no los canoniza fuera', () => {
    const target = path.join(dir, 'qualifications.sqlite');
    migrateJsonToSqlite(jsonPath, target);

    const store = new SqliteStateStore({ filePath: target });
    try {
      const opened = store.getState();
      assert.deepEqual(opened.qualifications, sourceState.qualifications);
      assert.deepEqual(opened.qualificationHistory, sourceState.qualificationHistory);
      assert.equal(opened.qualifications![ROUND_ID].assignments[0].isQualified, true);
      assert.equal(opened.qualificationHistory![ROUND_ID][0].supersedes, 'qual-3g-anterior');

      /* Persistir no puede vaciar ni reordenar el historial append-only. */
      store.persist();
    } finally {
      store.close();
    }

    const after = exportSqliteToJson(target);
    assert.deepEqual(after.qualifications, sourceState.qualifications);
    assert.deepEqual(after.qualificationHistory, sourceState.qualificationHistory);
    assert.deepEqual(after, sourceState, 'Persistir un estado ya canónico debe ser un no-op lógico.');
  });

  test('AC-3G-09: migrar dos veces es seguro y NO destruye una base existente', () => {
    const first = path.join(dir, 'idempotente-a.sqlite');
    const second = path.join(dir, 'idempotente-b.sqlite');

    migrateJsonToSqlite(jsonPath, first);
    migrateJsonToSqlite(jsonPath, second);

    const stateA = exportSqliteToJson(first);
    const stateB = exportSqliteToJson(second);
    assert.deepEqual(stateA, sourceState);
    assert.deepEqual(stateB, stateA, 'Dos migraciones del mismo origen producen el mismo estado.');

    /* Negativo: migrar SOBRE una base existente debe fallar cerrado, no sustituirla. */
    const hashBefore = fs.readFileSync(first);
    assert.throws(
      () => migrateJsonToSqlite(jsonPath, first),
      (err: any) => {
        assert.ok(err instanceof SqliteTargetNotMigratableError);
        assert.equal(err.code, 'sqlite_target_not_migratable');
        return true;
      }
    );

    assert.deepEqual(fs.readFileSync(first), hashBefore, 'La base existente debe quedar BYTE a BYTE intacta.');
    assert.equal(verifySqliteDatabase(first).hasSnapshot, true, 'La tabla canónica sigue presente.');
    assert.deepEqual(exportSqliteToJson(first), sourceState);
  });

  test('la exportación a un destino NUEVO escribe el estado completo sin veto', () => {
    const target = path.join(dir, 'runtime.sqlite');
    migrateJsonToSqlite(jsonPath, target);

    const newJson = path.join(dir, 'export-nuevo.json');
    assert.equal(fs.existsSync(newJson), false, 'canario: el destino debe ser nuevo.');
    const returned = exportSqliteToJson(target, newJson);
    assert.deepEqual(returned, sourceState);

    const written = JSON.parse(fs.readFileSync(newJson, 'utf-8'));
    assert.deepEqual(written, sourceState, 'El archivo exportado debe ser el estado completo.');
  });
});
