import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ServerDatabaseState } from '../server.ts';
import { SqliteStateStore } from '../src/server/sqliteStateStore.ts';
import { getDatabaseSync, isSqliteSupported, migrateJsonToSqlite } from '../src/server/sqlitePersistence.ts';

const sqliteAvailable = isSqliteSupported();

function makeState(version = 1): ServerDatabaseState {
  return {
    version,
    competition: { id: 'comp-1', name: 'Festival de prueba', minScore: 5, maxScore: 10 },
    users: [{ id: 'user-1', username: 'admin', name: 'Admin', role: 'admin', passwordHash: 'hash-preserved' }],
    categories: [{ id: 'cat-1', name: 'Salsa', order: 1, modalities: [] }],
    criteria: [{ id: 'crit-1', name: 'Técnica', active: true, order: 1 }],
    dancers: [{ id: 'dancer-1', name: 'Artista Uno', bibNumber: '01', categoryId: 'cat-1', modalityId: 'mod-1' }],
    scores: [{
      id: 'score-1', dancerId: 'dancer-1', judgeId: 'judge-1', judgeName: 'Juez Uno',
      criteriaScores: { 'crit-1': 8.25 }, penalty: 0, totalCriteria: 8.25, finalScore: 8.25,
      timestamp: '2026-10-17T10:00:00.000Z', confirmed: true, revision: 2,
    }],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {
      'judge-1': {
        judgeId: 'judge-1', judgeName: 'Juez Uno', dancerId: 'dancer-1', dancerName: 'Artista Uno',
        categoryId: 'cat-1', modalityId: 'mod-1', timestamp: '2026-10-17T10:00:00.000Z',
      },
    },
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: { op1: { idempotencyKey: 'op1', operationType: 'submit_score', userId: 'judge-1', statusCode: 200, responseBody: { ok: true }, createdAt: '2026-10-17T10:00:00.000Z' } },
    auditLog: [{
      id: 'audit-1', timestamp: '2026-10-17T10:00:00.000Z',
      action: 'score_submission', userId: 'judge-1', userName: 'Juez Uno', userRole: 'judge',
      details: 'Nota guardada',
    }],
  } as ServerDatabaseState;
}

describe('SqliteStateStore optativo de snapshot completo', { skip: !sqliteAvailable }, () => {
  let tempDir: string;

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danza-sqlite-state-store-'));
  });

  after(() => {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  });

  test('guarda y reabre el snapshot JSON completo sin perder propiedades, orden, hashes ni campos opcionales', () => {
    const dbPath = path.join(tempDir, 'snapshot.sqlite');
    const expected = makeState(7);
    const store = new SqliteStateStore({ filePath: dbPath, initialState: expected });
    try {
      store.persist();
    } finally {
      store.close();
    }

    const reopened = new SqliteStateStore({ filePath: dbPath });
    try {
      assert.deepEqual(reopened.getState(), expected);
      assert.equal(reopened.getState().users[0].passwordHash, 'hash-preserved');
      assert.equal(reopened.getState().scores[0].revision, 2);
      assert.equal(reopened.getState().auditLog?.[0].id, 'audit-1');
    } finally {
      reopened.close();
    }
  });

  test('el estado inicial se persiste atómicamente y un error SQL revierte DB y la referencia mutable en memoria', () => {
    const dbPath = path.join(tempDir, 'rollback.sqlite');
    const initial = makeState(3);
    const original = JSON.parse(JSON.stringify(initial)) as ServerDatabaseState;
    const store = new SqliteStateStore({ filePath: dbPath, initialState: initial });
    const stateReference = store.getState();
    store.persist();

    const DatabaseSync = getDatabaseSync();
    const sabotage = new DatabaseSync(dbPath);
    try {
      sabotage.exec(`CREATE TRIGGER fail_snapshot_update BEFORE UPDATE ON state_snapshot
        BEGIN SELECT RAISE(ABORT, 'forced write failure'); END;`);
    } finally {
      sabotage.close();
    }

    stateReference.version = 99;
    stateReference.categories.push({ id: 'cat-unsaved', name: 'No guardar', order: 2, modalities: [] });
    assert.throws(() => store.persist(), /forced write failure/);
    assert.strictEqual(store.getState(), stateReference, 'la referencia mutable usada por el servidor debe conservar identidad');
    assert.deepEqual(store.getState(), original, 'tras fallo, la memoria vuelve al último snapshot confirmado');

    store.close();
    const reopened = new SqliteStateStore({ filePath: dbPath });
    try {
      assert.deepEqual(reopened.getState(), original, 'el rollback debe dejar persistido el snapshot anterior');
    } finally {
      reopened.close();
    }
  });

  test('genera un respaldo SQLite coherente con VACUUM INTO y restaura solo un snapshot validado', () => {
    const dbPath = path.join(tempDir, 'backup-source.sqlite');
    const store = new SqliteStateStore({ filePath: dbPath, initialState: makeState(4) });
    store.persist();
    const backupPath = store.createBackup();
    assert.ok(backupPath);
    assert.ok(fs.existsSync(backupPath!));

    // Keep a read transaction open so the writer's committed change remains in
    // the WAL while VACUUM INTO creates a consistent, standalone backup.
    const DatabaseSync = getDatabaseSync();
    const reader = new DatabaseSync(dbPath);
    reader.exec('BEGIN;');
    reader.prepare('SELECT state_json FROM state_snapshot WHERE id = 1').get();
    store.getState().version = 12;
    store.persist();
    assert.equal(store.getState().version, 12);
    const walBackupPath = store.createBackup();
    assert.ok(walBackupPath);
    const walBackup = new SqliteStateStore({ filePath: walBackupPath! });
    try {
      assert.equal(walBackup.getState().version, 12, 'VACUUM INTO debe incluir la escritura confirmada aún presente en WAL');
    } finally {
      walBackup.close();
      reader.exec('ROLLBACK;');
      reader.close();
    }
    const sharedRootReference = store.getState();
    assert.equal(store.restoreBackup(backupPath!), true);
    assert.strictEqual(store.getState(), sharedRootReference, 'restore debe conservar la identidad de la raíz observada por createApp');
    assert.equal(sharedRootReference.version, 4, 'la referencia capturada por las rutas HTTP debe reflejar la restauración confirmada');
    assert.equal(store.getState().version, 4);
    assert.deepEqual(store.getState(), makeState(4));

    const invalidPath = path.join(tempDir, 'invalid.sqlite');
    fs.writeFileSync(invalidPath, 'not sqlite');
    assert.throws(() => store.restoreBackup(invalidPath));
    assert.deepEqual(store.getState(), makeState(4), 'respaldo inválido no debe alterar el estado actual');
    store.close();

    const reopened = new SqliteStateStore({ filePath: dbPath });
    try {
      assert.deepEqual(reopened.getState(), makeState(4));
    } finally {
      reopened.close();
    }
  });

  test('carga una base de migración JSON→SQLite existente y canoniza el snapshot en el primer persist', () => {
    const jsonPath = path.join(tempDir, 'legacy-source.json');
    const sqlitePath = path.join(tempDir, 'legacy-migrated.sqlite');
    const legacyState = {
      version: 5,
      competition: { id: 'legacy-comp', name: 'Legacy', minScore: 5, maxScore: 10 },
      users: [], categories: [], criteria: [], dancers: [], scores: [], podiumVotes: [], debateMessages: [],
      judgeActiveDancers: {}, dismissedDebateVoteIds: [], tieResolutions: {}, processedOperations: {}, auditLog: [],
    };
    fs.writeFileSync(jsonPath, JSON.stringify(legacyState), 'utf8');
    migrateJsonToSqlite(jsonPath, sqlitePath);

    const store = new SqliteStateStore({ filePath: sqlitePath });
    try {
      assert.deepEqual(store.getState(), legacyState);
      store.getState().version = 6;
      const firstWrite = store.persist();
      assert.ok(firstWrite.backupPath, 'la primera escritura sobre la base migrada debe respaldar el archivo preexistente');
    } finally {
      store.close();
    }

    const reopened = new SqliteStateStore({ filePath: sqlitePath });
    try {
      assert.equal(reopened.getState().version, 6);
    } finally {
      reopened.close();
    }
  });

  test('el modo memoria no expone ruta ni crea respaldos y close es idempotente', () => {
    const store = new SqliteStateStore({ inMemory: true, initialState: makeState() });
    assert.equal(store.isInMemory(), true);
    assert.equal(store.getFilePath(), null);
    store.persist();
    assert.equal(store.createBackup(), null);
    assert.equal(store.restoreBackup('/not-used.sqlite'), false);
    store.close();
    store.close();
    assert.throws(() => store.getState(), /ya fue cerrado/);
  });

  test('rechaza una versión de esquema de snapshot que no reconoce', () => {
    const dbPath = path.join(tempDir, 'future-version.sqlite');
    const store = new SqliteStateStore({ filePath: dbPath, initialState: makeState() });
    store.persist();
    store.close();
    const DatabaseSync = getDatabaseSync();
    const db = new DatabaseSync(dbPath);
    try {
      db.prepare('UPDATE state_snapshot SET schema_version = 2 WHERE id = 1').run();
    } finally {
      db.close();
    }
    assert.throws(() => new SqliteStateStore({ filePath: dbPath }), /Versión de snapshot SQLite no compatible: 2/);
  });
});
