import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrateJsonToSqlite, verifySqliteDatabase, isSqliteSupported } from '../src/server/sqlitePersistence.ts';
import { SqliteStateStore } from '../src/server/sqliteStateStore.ts';
import { DatabaseSync } from 'node:sqlite';
import { INITIAL_CATEGORIES, INITIAL_CRITERIA, INITIAL_DANCERS } from '../src/types/scoring.ts';
import { hashPassword } from '../src/server/auth.ts';

/**
 * Prueba de extremo para el DEFECTO que se corrigió el 2026-10-17.
 *
 * `migrateJsonToSqlite` crea el esquema con `CREATE TABLE IF NOT EXISTS`, pero escribe los
 * datos en las tablas normalizadas (`users`, `categories`, `_metadata`, ...), NUNCA en
 * `state_snapshot`. La tabla queda EXISTENTE pero VACÍA.
 *
 * Antes, `validateSnapshotDatabase` lanzaba "no contiene una fila de instantánea" en ese
 * caso, con lo que una base recién migrada —el primer paso obligatorio para usar SQLite—
 * se negaba a arrancar. Este archivo comprueba que el fallback al esquema legado sigue
 * funcionando DESPUÉS de que el módulo se reescribiera.
 */

function buildJsonState(): any {
  return {
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'admin', name: 'Control', role: 'admin', passwordHash: hashPassword('admin') },
      { id: 'usr-juez-1', username: 'juez1', name: 'Juez 1', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('juez1') },
    ],
    categories: INITIAL_CATEGORIES.map((c) => ({
      ...c,
      modalities: c.modalities.map((m) =>
        m.id === 'mod-urb-1' ? { ...m, assignedJudgeIds: ['usr-juez-1'], roundType: 'final' } : m
      ),
    })),
    criteria: INITIAL_CRITERIA,
    dancers: INITIAL_DANCERS,
    scores: [
      {
        id: 'score-1', dancerId: INITIAL_DANCERS[0].id, judgeId: 'usr-juez-1', judgeName: 'Juez 1',
        criteriaScores: { [INITIAL_CRITERIA[0].id]: 8.25 }, penalty: 0, totalCriteria: 8.25,
        finalScore: 8.25, timestamp: '2026-10-17T10:00:00.000Z', confirmed: true, revision: 3,
      },
    ],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {
      op1: { idempotencyKey: 'op1', operationType: 'submit_score', userId: 'usr-juez-1', statusCode: 200, responseBody: { ok: true }, createdAt: '2026-10-17T10:00:00.000Z' },
    },
    auditLog: [
      { id: 'audit-1', timestamp: '2026-10-17T10:00:00.000Z', action: 'score_submission',
        userId: 'usr-juez-1', userName: 'Juez 1', userRole: 'judge', details: 'Nota guardada' },
    ],
    version: 7,
  };
}

describe('Regresión: una base recién migrada a SQLite debe poder abrirse', { skip: !isSqliteSupported() }, () => {
  let dir: string;
  let jsonPath: string;
  let sqlitePath: string;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'danza-migracion-real-'));
    jsonPath = path.join(dir, 'server_db.json');
    sqlitePath = path.join(dir, 'server_db.sqlite');
    fs.writeFileSync(jsonPath, JSON.stringify(buildJsonState(), null, 2), 'utf-8');
  });

  after(() => {
    if (dir) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  it('1. migrateJsonToSqlite deja state_snapshot EXISTENTE pero VACÍA (la precondición del defecto)', () => {
    const result = migrateJsonToSqlite(jsonPath, sqlitePath);
    assert.ok(fs.existsSync(result.sqlitePath));

    const check = verifySqliteDatabase(sqlitePath);
    assert.equal(check.ok, true, 'la base migrada debe ser íntegra');

    // Se comprueba el estado con node:sqlite directamente.
    const db = new DatabaseSync(sqlitePath);
    try {
      const table = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='state_snapshot'")
        .get();
      const metadata = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='_metadata'")
        .get();

      assert.ok(metadata, 'la migración debe escribir _metadata');
      if (table) {
        const rows = db.prepare('SELECT COUNT(*) AS n FROM state_snapshot').get() as { n?: number };
        assert.equal(Number(rows?.n), 0, 'la migración NO rellena el snapshot; la tabla queda vacía');
      }
    } finally {
      db.close();
    }
  });

  it('2. SqliteStateStore ABRE esa base migrada sin lanzar', () => {
    // Este es el fallo que se corrigió. Si alguien revierte el fallback, aquí revienta.
    let store: any;
    assert.doesNotThrow(() => {
      store = new SqliteStateStore({ filePath: sqlitePath });
    }, 'una base recién migrada NO puede negarse a arrancar');
    try {
      const st = store.getState();
      assert.equal(st.version, 7, 'debe conservar la versión');
      assert.equal(st.users.length, 2, 'debe recuperar los usuarios');
      assert.ok(
        st.users.every((u: any) => typeof u.passwordHash === 'string' && u.passwordHash.length > 0),
        'las credenciales NO deben perderse al extraer del esquema legado'
      );
    } finally {
      store?.close?.();
    }
  });

  it('3. Se conservan hash, idempotencia y auditoría al abrir la base migrada', () => {
    const store = new SqliteStateStore({ filePath: sqlitePath });
    try {
      const st = store.getState();
      const judge = st.users.find((u: any) => u.username === "juez1");
      assert.ok(judge?.passwordHash?.startsWith('scrypt:'), 'el hash debe conservarse íntegro');

      assert.ok(st.processedOperations?.op1, 'la idempotencia no puede perderse');
      assert.equal(st.processedOperations!.op1.statusCode, 200);

      assert.ok(Array.isArray(st.auditLog) && st.auditLog.length >= 1, 'la auditoría no puede perderse');

      const nota = st.scores.find((s: any) => s.id === 'score-1');
      assert.ok(nota, 'la calificación debe recuperarse');
      assert.equal(nota.finalScore, 8.25);
      assert.equal(nota.revision, 3, 'la revisión debe conservarse');
    } finally {
      store.close();
    }
  });

  it('4. Tras el primer persist, la base queda canonicalizada en state_snapshot', () => {
    const store = new SqliteStateStore({ filePath: sqlitePath });
    try {
      store.persist();
      const db = new DatabaseSync(sqlitePath);
      try {
        const row = db.prepare('SELECT schema_version, state_json FROM state_snapshot WHERE id = 1').get() as
          | { schema_version?: number; state_json?: string }
          | undefined;
        assert.ok(row, 'tras persistir debe existir la fila de snapshot');
        assert.ok(Number(row?.schema_version) > 0, 'debe llevar versión de esquema');
        const parsed = JSON.parse(String(row?.state_json));
        assert.equal(parsed.version, 7, 'el snapshot refleja el estado vigente');
        assert.equal(String(parsed.users.find((u: any) => u.username === 'juez1')?.passwordHash).startsWith('scrypt:'), true);
      } finally {
        db.close();
      }
    } finally {
      store.close();
    }
  });

  it('5. Una base con state_snapshot vacío y SIN _metadata se rechaza (no es inventar datos)', () => {
    const huerfana = path.join(dir, 'huerfana.sqlite');
    const db = new DatabaseSync(huerfana);
    try {
      db.exec(`CREATE TABLE state_snapshot (id INTEGER PRIMARY KEY, schema_version INTEGER NOT NULL, state_json TEXT NOT NULL, updated_at TEXT NOT NULL);`);
    } finally {
      db.close();
    }

    let store: any;
    assert.throws(() => {
      store = new SqliteStateStore({ filePath: huerfana });
    }, /no contiene un snapshot canónico ni un esquema de migración|state_snapshot/, 'una base huérfana debe rechazarse');
    try { store?.close?.(); } catch {}
  });
});