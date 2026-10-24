/**
 * STEP 3F — CUALIFICACIÓN: persistencia round-trip (D2 §7.9, §16)
 *
 * Invariante: la colección `qualifications[roundId]` sobrevive a recargar el
 * estado. Eso exige DOS cosas:
 *
 *  1. La migración `migrateStateV2ToV3` (schemaVersion 3 + colección
 *     `qualifications` + token `version` en las rondas).
 *  2. La WHITELIST de `server.ts` (`migrateState`): sin la entrada
 *     `qualifications` los datos se perderían en silencio al reiniciar.
 *
 * La prueba recorre el ciclo completo: estado en memoria → disco → nueva
 * carga → respuesta HTTP con el registro congelado intacto.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { createApp, migrateState } from '../server.ts';
import { migrateStateV2ToV3 } from '../src/server/persistence.ts';
import { JsonStateStore } from '../src/server/stateStore.ts';
import type { QualificationRecord, Round } from '../src/types/domain.ts';
import type { AppDatabaseState, ScoreSubmission } from '../src/types/scoring.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

const ROUND_ID = 'round-test-persistence';
const JUDGE_IDS = ['usr-juez-1', 'usr-juez-2'];

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

/** Registro congelado de ejemplo, tal como lo dejaría `freezeRoundQualification`. */
function buildFrozenRecord(): QualificationRecord {
  return {
    roundId: ROUND_ID,
    computedAt: '2026-02-01T10:00:00.000Z',
    computedByUserId: 'usr-admin',
    resultVersionRef: 12,
    sourceSnapshotRef: `${ROUND_ID}@2026-02-01T09:00:00.000Z`,
    sourceSnapshotCapturedAt: '2026-02-01T09:00:00.000Z',
    qualifyingSlotsAplicado: 2,
    qualifiedCount: 2,
    tieAtCut: false,
    rule: {
      mode: 'cut_line_tie_expansion',
      configured: true,
      maxQualifiers: 2,
      cutLineTie: 'all_tied_qualify',
      absentPolicy: 'excluded_from_candidates',
      version: 1,
    },
    assignments: [
      {
        dancerId: 'dan-1',
        participantName: 'Participante 1',
        rank: 1,
        isQualified: true,
        finalNetScore: 9.5,
        judgeCount: 2,
      },
      {
        dancerId: 'dan-2',
        participantName: 'Participante 2',
        rank: 2,
        isQualified: true,
        finalNetScore: 8.25,
        judgeCount: 2,
      },
      {
        dancerId: 'dan-3',
        participantName: 'Participante 3',
        rank: 3,
        isQualified: false,
        finalNetScore: 7.5,
        judgeCount: 2,
      },
    ],
  };
}

function buildRound(): Round {
  return {
    id: ROUND_ID,
    categoryId: 'cat-salsa',
    modalityId: 'mod-on1',
    name: 'Ronda publicada de prueba',
    type: 'preliminary',
    sequenceOrder: 1,
    status: 'published',
    rulesetVersionId: 'ruleset-mundial-v1',
    judgePanel: {
      roundId: ROUND_ID,
      assignedJudgeIds: [...JUDGE_IDS],
      quorum: { mode: 'minimum_count', minJudgeCount: JUDGE_IDS.length },
    },
    qualifyingSlots: 2,
    version: 3,
    publishedAt: '2026-02-01T10:00:00.000Z',
    publishedByUserId: 'usr-super',
    closedAt: '2026-02-01T09:30:00.000Z',
    closedByUserId: 'usr-super',
  };
}

function buildScores(): ScoreSubmission[] {
  const scores: ScoreSubmission[] = [];
  const values: Record<string, number> = { 'dan-1': 9.5, 'dan-2': 8.25, 'dan-3': 7.5 };
  for (const [dancerId, value] of Object.entries(values)) {
    for (const judgeId of JUDGE_IDS) {
      scores.push({
        id: `${dancerId}-${judgeId}`,
        dancerId,
        roundId: ROUND_ID,
        judgeId,
        judgeName: judgeId,
        criteriaScores: { 'crit-tecnica': value, 'crit-sabor': value },
        penalty: 0,
        totalCriteria: value,
        finalScore: value,
        timestamp: '2026-02-01T09:10:00.000Z',
        confirmed: true,
      });
    }
  }
  return scores;
}

/** Estado base tal como quedaría en disco (schemaVersion 2, sin la colección V3). */
function buildDiskState(): Record<string, unknown> {
  return {
    version: 12,
    schemaVersion: 2,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin', active: true },
      { id: 'usr-super', username: 'superadmin', role: 'superadmin', name: 'Super', active: true },
      { id: 'usr-juez-1', username: 'juez1', role: 'judge', name: 'Juez Uno', active: true },
      { id: 'usr-juez-2', username: 'juez2', role: 'judge', name: 'Juez Dos', active: true },
    ],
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
            order: 1,
            rulesetVersionId: 'ruleset-mundial-v1',
            assignedJudgeIds: [...JUDGE_IDS],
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
      { id: 'dan-3', name: 'Participante 3', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '103' },
    ],
    rounds: [buildRound()],
    roundSnapshots: {},
    scores: buildScores(),
    podiumVotes: [],
    debateMessages: [],
    auditLog: [],
  };
}

describe('STEP 3F — CUALIFICACIÓN: persistencia round-trip (D2 §7.9)', () => {
  describe('migración V2 → V3', () => {
    test('añade schemaVersion 3, crea la colección qualifications y el token de versión', () => {
      const migrated = migrateStateV2ToV3({
        version: 1,
        rounds: [{ id: 'r-1', modalityId: 'mod-on1', name: 'Ronda' }],
      });

      assert.equal(migrated.schemaVersion, 3);
      assert.deepEqual(migrated.qualifications, {});
      assert.equal(migrated.rounds[0].version, 0);
    });

    test('conserva intacta una colección qualifications ya existente', () => {
      const record = buildFrozenRecord();
      const migrated = migrateStateV2ToV3({
        version: 1,
        qualifications: { [ROUND_ID]: record },
      });

      assert.equal(migrated.schemaVersion, 3);
      assert.deepEqual(migrated.qualifications[ROUND_ID], record);
    });

    test('es idempotente: una base ya en V3 se devuelve sin cambios', () => {
      const already = { version: 1, schemaVersion: 3, qualifications: { [ROUND_ID]: buildFrozenRecord() } };
      const migrated = migrateStateV2ToV3(already);
      assert.equal(migrated, already, 'No se reconstruye un estado ya migrado.');
    });

    test('no reescribe el cuádruplo legacy de las rondas migradas', () => {
      const legacyRound = {
        id: 'round-cat-salsa-mod-on1',
        categoryId: 'cat-salsa',
        modalityId: 'mod-on1',
        name: 'Salsa - Pareja On1 / On2',
        legacyRoundKey: 'cat-salsa_mod-on1',
        rulesetVersionId: 'ruleset-legacy-v1',
        status: 'draft',
        judgePanel: { roundId: 'round-cat-salsa-mod-on1', assignedJudgeIds: [], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
      };

      const migrated = migrateStateV2ToV3({ version: 1, rounds: [legacyRound] });
      const round = migrated.rounds[0];

      assert.equal(round.id, legacyRound.id);
      assert.equal(round.legacyRoundKey, legacyRound.legacyRoundKey);
      assert.equal(round.rulesetVersionId, legacyRound.rulesetVersionId);
      assert.equal(round.status, legacyRound.status);
      assert.equal(round.version, 0, 'Solo se AGREGA el token de versión.');
    });
  });

  describe('whitelist del servidor', () => {
    test('migrateState conserva la colección qualifications leída del disco', () => {
      const record = buildFrozenRecord();
      const migrated = migrateState(
        { ...buildDiskState(), qualifications: { [ROUND_ID]: record } },
        false,
        true
      );

      assert.ok(migrated.qualifications);
      assert.deepEqual(migrated.qualifications[ROUND_ID], record);
      assert.equal(migrated.schemaVersion, 3);
    });

    test('migrateState crea la colección cuando el archivo aún no la tiene', () => {
      const migrated = migrateState(buildDiskState(), false, true);
      assert.deepEqual(migrated.qualifications, {});
      assert.equal(migrated.schemaVersion, 3);
    });
  });

  describe('round-trip por el almacén real', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danza_3f_qual_persist_'));
    const dbPath = path.join(tempDir, 'server_db.json');

    before(() => {
      fs.writeFileSync(dbPath, JSON.stringify(buildDiskState(), null, 2), 'utf-8');
    });

    after(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    test('el registro congelado sobrevive a escribir y volver a leer el estado en disco', () => {
      const record = buildFrozenRecord();

      const store = new JsonStateStore({
        filePath: dbPath,
        isProduction: false,
        migrator: migrateState,
      });
      const state = store.getState() as AppDatabaseState;
      state.qualifications = { [ROUND_ID]: record };
      store.persist();

      // El archivo en disco contiene la colección.
      const onDisk = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
      assert.deepEqual(onDisk.qualifications[ROUND_ID], record);

      // Una NUEVA carga del mismo archivo recupera el registro intacto.
      const reloaded = new JsonStateStore({
        filePath: dbPath,
        isProduction: false,
        migrator: migrateState,
      }).getState() as AppDatabaseState;

      assert.ok(reloaded.qualifications);
      assert.deepEqual(reloaded.qualifications[ROUND_ID], record);
    });
  });

  describe('round-trip por HTTP (arranque → consulta → reinicio)', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danza_3f_qual_http_'));
    const dbPath = path.join(tempDir, 'server_db.json');
    let server: http.Server | undefined;
    let baseUrl = '';

    before(() => {
      assert.equal(
        computeMd5(OFFICIAL_DB_PATH),
        EXPECTED_OFFICIAL_MD5,
        'server_db.json debe estar intacto al inicio del test'
      );

      const diskState = buildDiskState();
      diskState.qualifications = { [ROUND_ID]: buildFrozenRecord() };
      fs.writeFileSync(dbPath, JSON.stringify(diskState, null, 2), 'utf-8');
    });

    after(async () => {
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
      fs.rmSync(tempDir, { recursive: true, force: true });

      assert.equal(
        computeMd5(OFFICIAL_DB_PATH),
        EXPECTED_OFFICIAL_MD5,
        'CRÍTICO: server_db.json físico no debe ser modificado por estas pruebas'
      );
    });

    async function startServer(): Promise<void> {
      const app = createApp({ dbPath, isProduction: false });
      server = http.createServer(app);
      await new Promise<void>((resolve) => {
        server!.listen(0, '127.0.0.1', () => {
          const addr = server!.address() as { port: number };
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    }

    async function stopServer(): Promise<void> {
      if (!server) return;
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }

    async function loginCookie(username: string, password = username): Promise<string> {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      assert.equal(res.status, 200, `Login falló para ${username}`);
      return res.headers.get('set-cookie')?.split(';')[0] || '';
    }

    test('la cualificación congelada se sirve tras recargar el estado y sobrevive al reinicio', async () => {
      await startServer();
      const cookie = await loginCookie('admin');

      const res = await fetch(`${baseUrl}/api/rounds/${ROUND_ID}/qualification`, {
        headers: { Cookie: cookie },
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        roundId: string;
        frozen: boolean;
        qualification: QualificationRecord | null;
        derived: unknown;
      };

      assert.equal(body.roundId, ROUND_ID);
      assert.equal(body.frozen, true, 'El registro congelado debe estar disponible tras la recarga.');
      assert.equal(body.derived, null, 'Si hay registro congelado, no se expone una derivación paralela.');
      assert.ok(body.qualification);
      assert.deepEqual(body.qualification, buildFrozenRecord());

      // Una escritura posterior fuerza la persistencia del estado completo.
      const writeRes = await fetch(`${baseUrl}/api/rounds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          id: 'round-test-persistence-2',
          modalityId: 'mod-on1',
          name: 'Segunda ronda de prueba',
          type: 'preliminary',
          qualifyingSlots: 1,
          judgePanel: {
            assignedJudgeIds: [...JUDGE_IDS],
            quorum: { mode: 'minimum_count', minJudgeCount: JUDGE_IDS.length },
          },
        }),
      });
      assert.equal(writeRes.status, 201);

      // El archivo en disco conserva la cualificación congelada.
      const onDisk = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
      assert.deepEqual(onDisk.qualifications[ROUND_ID], buildFrozenRecord());

      // Reinicio real: un proceso nuevo lee el mismo archivo y sirve lo mismo.
      await stopServer();
      await startServer();
      const cookie2 = await loginCookie('admin');

      const res2 = await fetch(`${baseUrl}/api/rounds/${ROUND_ID}/qualification`, {
        headers: { Cookie: cookie2 },
      });
      assert.equal(res2.status, 200);
      const body2 = (await res2.json()) as {
        frozen: boolean;
        qualification: QualificationRecord | null;
      };
      assert.equal(body2.frozen, true);
      assert.deepEqual(body2.qualification, buildFrozenRecord());
    });
  });
});
