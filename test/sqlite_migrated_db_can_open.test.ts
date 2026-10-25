import { describe, it, before, after } from 'node:test';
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
import { SqliteRuntimeSchemaError, ensureProjectionSchema } from '../src/server/sqliteSchema.ts';
import { DatabaseSync } from 'node:sqlite';
import { INITIAL_CATEGORIES, INITIAL_CRITERIA, INITIAL_DANCERS } from '../src/types/scoring.ts';
import { hashPassword } from '../src/server/auth.ts';

/**
 * STEP 3G — V-08 / V-09: qué base SQLite puede abrir el runtime.
 *
 * Historia del defecto original (2026-10-17): `migrateJsonToSqlite` creaba el
 * esquema y escribía solo las tablas normalizadas, dejando `state_snapshot`
 * EXISTENTE pero VACÍA. El runtime se negaba a abrir una base recién migrada.
 *
 * Step 3G cambia la regla de forma deliberada y verificable:
 *
 * - V-08: la migración escribe el blob canónico al final, de modo que una base
 *   recién migrada ES una base de runtime y se abre sin extracción legada.
 * - V-09: una base PRE-3G que no tenga fila de snapshot NO se abre en runtime
 *   (`sqlite_base_not_runtime_schema`). Antes se extraía el esquema legado y el
 *   primer `persist()` canonizaba una reconstrucción parcial: si faltaba algo,
 *   el truncamiento se volvía permanente. La recuperación explícita sigue siendo
 *   posible con `exportSqliteToJson` (con sus guardarraíles de exportación).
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

/**
 * Construye una base con la forma PRE-3G: esquema relacional y `_metadata`, sin
 * fila canónica en `state_snapshot`. Es el insumo de la prueba V-09.
 */
function buildLegacyBaseWithoutSnapshot(targetPath: string): void {
  const db = new DatabaseSync(targetPath);
  try {
    // Esquema relacional completo tal como lo dejaba la migración PRE-3G...
    ensureProjectionSchema(db);
    // ...y, deliberadamente, SIN fila canónica en `state_snapshot`.
    db.exec(`
      CREATE TABLE IF NOT EXISTS state_snapshot (
        id INTEGER PRIMARY KEY, schema_version INTEGER NOT NULL, state_json TEXT NOT NULL, updated_at TEXT NOT NULL
      );
    `);
    db.prepare('INSERT INTO _metadata (key, value) VALUES (?, ?)').run('version', '7');
    db.prepare('INSERT INTO _metadata (key, value) VALUES (?, ?)').run(
      'competition',
      JSON.stringify({ minScore: 5, maxScore: 10 })
    );
    db.prepare(
      'INSERT INTO users (id, username, name, role, judge_index, password_hash, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'usr-juez-1',
      'juez1',
      'Juez 1',
      'judge',
      1,
      hashPassword('juez1'),
      0,
      JSON.stringify({ id: 'usr-juez-1', username: 'juez1', name: 'Juez 1', role: 'judge', judgeIndex: 1 })
    );
  } finally {
    db.close();
  }
}

describe('STEP 3G — V-08/V-09: apertura de bases SQLite migradas', { skip: !isSqliteSupported() }, () => {
  let dir: string;
  let jsonPath: string;
  let sqlitePath: string;
  /** Estado de origen congelado: los hashes scrypt usan sal aleatoria por llamada. */
  let sourceState: any;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'danza-migracion-real-'));
    jsonPath = path.join(dir, 'server_db.json');
    sqlitePath = path.join(dir, 'server_db.sqlite');
    sourceState = buildJsonState();
    fs.writeFileSync(jsonPath, JSON.stringify(sourceState, null, 2), 'utf-8');
  });

  after(() => {
    if (dir) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  it('1. V-08: la migración deja el blob canónico escrito y fiel al JSON de origen', () => {
    const result = migrateJsonToSqlite(jsonPath, sqlitePath);
    assert.ok(fs.existsSync(result.sqlitePath));

    const check = verifySqliteDatabase(sqlitePath);
    assert.equal(check.ok, true, 'la base migrada debe ser íntegra');
    assert.equal(check.hasSnapshot, true, 'V-08 exige blob canónico tras migrar');
    assert.equal(check.projectionFidelity, 'ok', 'la proyección debe coincidir con el blob');
    assert.ok(check.stateKeyCount > 0, 'debe declarar el conjunto de claves proyectadas');

    const db = new DatabaseSync(sqlitePath);
    try {
      const rows = db.prepare('SELECT COUNT(*) AS n FROM state_snapshot').get() as { n?: number };
      assert.equal(Number(rows?.n), 1, 'debe existir EXACTAMENTE una fila de snapshot');

      const row = db.prepare('SELECT state_json FROM state_snapshot WHERE id = 1').get() as { state_json?: string };
      const persisted = JSON.parse(String(row?.state_json));
      assert.deepEqual(persisted, sourceState, 'el blob debe ser el estado de origen, no una reconstrucción');
    } finally {
      db.close();
    }
  });

  it('2. SqliteStateStore ABRE la base migrada sin extracción legada', () => {
    let store: any;
    assert.doesNotThrow(() => {
      store = new SqliteStateStore({ filePath: sqlitePath });
    }, 'una base migrada por Step 3G es una base de runtime válida');
    try {
      const st = store.getState();
      assert.equal(st.version, 7, 'debe conservar la versión');
      assert.equal(st.users.length, 2, 'debe recuperar los usuarios');
      assert.ok(
        st.users.every((u: any) => typeof u.passwordHash === 'string' && u.passwordHash.length > 0),
        'las credenciales NO deben perderse'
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

  it('4. Tras el primer persist, blob y proyección siguen canonicalizados', () => {
    const store = new SqliteStateStore({ filePath: sqlitePath });
    try {
      store.persist();
      const check = verifySqliteDatabase(sqlitePath);
      assert.equal(check.hasSnapshot, true);
      assert.equal(check.projectionFidelity, 'ok', 'persist debe reescribir blob y proyección en la misma transacción');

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

  it('5. V-09: una base PRE-3G sin fila canónica NO se abre en runtime', () => {
    const legacyPath = path.join(dir, 'pre-3g.sqlite');
    buildLegacyBaseWithoutSnapshot(legacyPath);

    // Positivo: el archivo conserva datos y puede exportarse explícitamente.
    const exported = exportSqliteToJson(legacyPath);
    assert.equal((exported as any).version, 7);
    assert.equal(exported.users.length, 1);

    // Negativo: el runtime falla cerrado con código estable, sin canonizar nada.
    assert.throws(
      () => new SqliteStateStore({ filePath: legacyPath }),
      (err: any) => {
        assert.ok(err instanceof SqliteRuntimeSchemaError, `esperaba SqliteRuntimeSchemaError, recibí ${err?.constructor?.name}`);
        assert.equal(err.code, 'sqlite_base_not_runtime_schema');
        return true;
      },
      'abrir y canonizar una reconstrucción parcial es una pérdida silenciosa'
    );

    // El archivo no se modificó: la negativa no reescribe la base.
    const after = exportSqliteToJson(legacyPath);
    assert.equal(after.users.length, 1, 'la base original debe seguir intacta tras el rechazo');
  });

  it('6. Una base con state_snapshot vacío y SIN _metadata se rechaza (no es inventar datos)', () => {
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
