import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type { ServerDatabaseState, ProcessedOperationRecord } from '../../server.ts';
import type { AuditLogEntry } from '../types/domain.ts';
import {
  computeFileHash,
  createDatabaseBackup,
  atomicWriteFileSync,
  DatabaseCorruptError,
  DatabaseReadError,
} from './persistence.ts';
import {
  isHistoricalScoreRecord,
  validateHistoricalScoreRecord,
  validateScoreSubmission,
  SUPPORTED_STATE_KEYS,
  assertSupportedStateKeys,
  assertSupportedSchemaVersion,
  assertDeepStateEquality,
  detectStateLayout,
  diffStates,
  ensureProjectionSchema,
  normalizeStateForComparison,
  projectionTableNames,
  readRelationalProjection,
  SqliteExportVetoError,
  SqliteFidelityError,
  SqliteProjectionError,
  SqliteTargetNotMigratableError,
  writeRelationalProjection,
} from './sqliteSchema.ts';

let cachedDatabaseSync: any = null;

/**
 * Determina si el entorno actual de Node.js soporta el módulo nativo "node:sqlite".
 * node:sqlite se introdujo en 22.5 pero dejó de requerir la bandera --experimental-sqlite
 * a partir de Node.js 22.13.
 */
export function isSqliteSupported(): boolean {
  try {
    const require = createRequire(import.meta.url);
    const mod = require('node:sqlite');
    return typeof mod?.DatabaseSync === 'function';
  } catch {
    return false;
  }
}

/**
 * Obtiene la clase DatabaseSync de forma diferida bajo demanda.
 * Evita cargar node:sqlite durante el arranque del servidor JSON.
 * Si el módulo no está disponible (ej. Node.js < 22.13 sin bandera), arroja un error descriptivo.
 */
export function getDatabaseSync(): any {
  if (cachedDatabaseSync) {
    return cachedDatabaseSync;
  }
  try {
    const require = createRequire(import.meta.url);
    const mod = require('node:sqlite');
    if (typeof mod?.DatabaseSync === 'function') {
      cachedDatabaseSync = mod.DatabaseSync;
      return cachedDatabaseSync;
    }
  } catch {}

  throw new Error(
    `El módulo nativo "node:sqlite" no está disponible en este entorno de Node.js (${process.version}). ` +
    `Las utilidades de migración y almacenamiento SQLite requieren Node.js 22.13 o posterior.`
  );
}

export interface MigrateSqliteOptions {
  /** Hook interno para simular fallos controlados en pruebas unitarias */
  _testSimulateFailureAtStep?: 'during_insert' | 'before_commit';
}

/**
 * Migra un archivo JSON de base de datos a SQLite de manera atómica y verificada.
 * Carga DatabaseSync de forma diferida sin penalizar entornos donde SQLite no esté disponible.
 */

export interface ExportSqliteOptions {
  /**
   * Autoriza sobrescribir el destino cuando coincide con el hash de la fuente de
   * verdad registrada (ADR-3G-006). Sin esto, el veto es la respuesta por defecto.
   */
  allowOverwriteSourceOfTruth?: boolean;
  /** SHA-256 esperado del JSON de origen; prevalece sobre `_metadata.source_hash`. */
  expectedSourceHash?: string;
  /**
   * Fuerza la lectura de la vía RELACIONAL ignorando `state_snapshot`. Es la única
   * forma de verificar fidelidad: si se leyera el blob, la comparación sería trivial.
   */
  ignoreSnapshot?: boolean;
}

export interface MigrateSqliteResult {
  backupPath: string;
  sqlitePath: string;
  tableCounts: Record<string, number>;
  /** SHA-256 del JSON de origen congelado al inicio de la migración. */
  sourceHash: string;
  /** Claves del estado preservadas (conjunto exacto del origen). */
  stateKeys: string[];
}

function sha256OfContent(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function removeTempArtifacts(tempSqlitePath: string): void {
  for (const p of [tempSqlitePath, `${tempSqlitePath}-wal`, `${tempSqlitePath}-shm`]) {
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {}
    }
  }
}

/**
 * Migra un archivo JSON de base de datos a SQLite de manera atómica y verificada.
 *
 * Paso 3G (ADR-3G-003/005/006):
 * 1. Lee el JSON UNA sola vez y congela sus bytes (estado, respaldo y hash salen de ahí).
 * 2. Valida whitelist de claves y `schemaVersion` ANTES de crear nada.
 * 3. Rechaza un destino existente (`sqlite_target_not_migratable`).
 * 4. Proyecta en una transacción y verifica por IGUALDAD PROFUNDA leyendo las tablas.
 * 5. Solo entonces escribe el blob canónico y renombra el temporal.
 */
export function migrateJsonToSqlite(
  jsonPath: string,
  sqlitePath: string,
  options?: MigrateSqliteOptions
): MigrateSqliteResult {
  if (!fs.existsSync(jsonPath)) {
    throw new Error(`El archivo JSON de origen no existe: ${jsonPath}`);
  }

  // 1. Lectura ÚNICA: estado, hash y respaldo proceden de los mismos bytes.
  let raw: string;
  try {
    raw = fs.readFileSync(jsonPath, 'utf-8');
  } catch (err: any) {
    throw new DatabaseReadError(`Error leyendo archivo JSON de origen: ${err?.message || err}`);
  }

  if (raw.trim().length === 0) {
    throw new DatabaseCorruptError(`El archivo JSON de origen está vacío: ${jsonPath}`);
  }

  let sourceState: any;
  try {
    sourceState = JSON.parse(raw);
  } catch (err: any) {
    throw new DatabaseCorruptError(`El archivo JSON de origen está corrupto: ${err?.message || err}`);
  }

  if (!sourceState || typeof sourceState !== 'object' || Array.isArray(sourceState)) {
    throw new DatabaseCorruptError(`El archivo JSON de origen no es un objeto válido: ${jsonPath}`);
  }

  // 2. Guardias de ENTRADA (antes de crear backup, temporales o base).
  assertSupportedStateKeys(sourceState);
  assertSupportedSchemaVersion(sourceState);
  const stateLayout = detectStateLayout(sourceState);
  const sourceHash = sha256OfContent(raw);

  // 3. Destino existente: la migración no reconstruye una base en uso.
  if (fs.existsSync(sqlitePath) && fs.statSync(sqlitePath).size > 0) {
    throw new SqliteTargetNotMigratableError(
      sqlitePath,
      'ya existe y no está vacío. Migrar sobre una base existente puede dejarla sin su ' +
        'tabla canónica (el renombrado sustituiría el archivo). Use una ruta nueva o restaure un respaldo.'
    );
  }

  // 4. Respaldo verificado, con el MISMO hash que los bytes congelados.
  const backupPath = createDatabaseBackup(jsonPath);
  if (!backupPath) {
    throw new Error(`No se pudo crear el respaldo verificado previo a la migración SQLite para "${jsonPath}".`);
  }
  if (computeFileHash(backupPath) !== sourceHash) {
    throw new Error(
      'El respaldo creado no coincide con los bytes leídos del origen: el archivo cambió durante la migración. ' +
        'Se cancela sin crear la base SQLite.'
    );
  }

  const dir = path.dirname(sqlitePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const tempSqlitePath = path.join(
    dir,
    `.${path.basename(sqlitePath)}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
  );

  const DatabaseSync = getDatabaseSync();
  let db: any = null;
  let inTransaction = false;

  try {
    db = new DatabaseSync(tempSqlitePath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
    `);

    ensureProjectionSchema(db);

    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    inTransaction = true;
    writeRelationalProjection(db, sourceState, { migrated_at: new Date().toISOString() });
    if (options?._testSimulateFailureAtStep === 'during_insert') {
      throw new Error('Fallo simulado durante inserción en migración SQLite');
    }
    if (options?._testSimulateFailureAtStep === 'before_commit') {
      throw new Error('Fallo simulado antes de COMMIT en migración SQLite');
    }
    db.exec('COMMIT;');
    inTransaction = false;

    // 5. Integridad + verificación de fidelidad por la vía RELACIONAL (sin blob todavía).
    const integrityRows = db.prepare('PRAGMA integrity_check;').all() as any[];
    const integrityCheck = integrityRows[0]?.integrity_check;
    if (integrityCheck !== 'ok') {
      throw new Error(`Fallo de integridad en SQLite migrado: ${integrityCheck}`);
    }

    const relationalExport = readRelationalProjection(db);
    assertDeepStateEquality(sourceState, relationalExport, 'migración JSON→SQLite');

    // 6. Blob canónico para que la base sea abrible en runtime (V-08).
    const serializedState = JSON.stringify(sourceState);
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    inTransaction = true;
    db.exec(`
      CREATE TABLE IF NOT EXISTS state_snapshot (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        schema_version INTEGER NOT NULL,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    db.prepare(
      `INSERT INTO state_snapshot (id, schema_version, state_json, updated_at)
       VALUES (1, 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET schema_version = excluded.schema_version,
         state_json = excluded.state_json, updated_at = excluded.updated_at`
    ).run(serializedState, new Date().toISOString());

    const setMeta = db.prepare(
      'INSERT INTO _metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    setMeta.run('source_hash', sourceHash);
    setMeta.run('snapshot_format_version', '1');
    setMeta.run('migrated_at', new Date().toISOString());
    db.exec('COMMIT;');
    inTransaction = false;

    // 7. Diagnóstico por tabla (nunca prueba de fidelidad).
    const tableCounts: Record<string, number> = {};
    for (const tbl of projectionTableNames()) {
      const countRow = db.prepare(`SELECT COUNT(*) as count FROM ${tbl}`).get() as any;
      tableCounts[tbl] = Number(countRow?.count ?? 0);
    }

    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    db.close();
    db = null;

    fs.renameSync(tempSqlitePath, sqlitePath);

    return {
      backupPath,
      sqlitePath,
      tableCounts,
      sourceHash,
      stateKeys: stateLayout.map((entry) => entry.key),
    };
  } catch (err) {
    if (db) {
      if (inTransaction) {
        try {
          db.exec('ROLLBACK;');
        } catch {}
      }
      try {
        db.close();
      } catch {}
      db = null;
    }
    removeTempArtifacts(tempSqlitePath);
    throw err;
  }
}

export interface VerifySqliteDatabaseResult {
  ok: boolean;
  integrityCheck: string;
  tableCounts: Record<string, number>;
  schemaVersion: number | null;
  hasSnapshot: boolean;
  stateKeyCount: number;
  /** Diagnóstico de la proyección; `ok` NUNCA depende de esto (V-10). */
  projectionFidelity: 'ok' | 'diverged' | 'unavailable';
  divergentPaths?: string[];
}

/**
 * Valida integridad y reporta diagnóstico de la base. `ok` deriva solo de
 * `PRAGMA integrity_check`; la fidelidad se informa aparte y nunca sustituye a la
 * igualdad profunda de la migración.
 */
export function verifySqliteDatabase(sqlitePath: string): VerifySqliteDatabaseResult {
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`El archivo SQLite no existe: ${sqlitePath}`);
  }
  const DatabaseSync = getDatabaseSync();
  const db = new DatabaseSync(sqlitePath);
  try {
    const integrityRows = db.prepare('PRAGMA integrity_check;').all() as any[];
    const integrityCheck = String(integrityRows[0]?.integrity_check || 'unknown');
    const tableCounts: Record<string, number> = {};
    for (const tbl of projectionTableNames()) {
      try {
        const row = db.prepare(`SELECT COUNT(*) as count FROM ${tbl}`).get() as any;
        tableCounts[tbl] = Number(row?.count ?? 0);
      } catch {
        tableCounts[tbl] = -1;
      }
    }

    const userVersion = Number((db.prepare('PRAGMA user_version;').get() as any)?.user_version ?? 0);

    const snapshotTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'state_snapshot'")
      .get();
    const snapshotRow = snapshotTable
      ? (db.prepare('SELECT state_json FROM state_snapshot WHERE id = 1').get() as any)
      : undefined;

    let stateKeyCount = 0;
    let projectionFidelity: 'ok' | 'diverged' | 'unavailable' = 'unavailable';
    let divergentPaths: string[] | undefined;

    const metaTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_metadata'")
      .get();
    if (metaTable && snapshotRow?.state_json) {
      try {
        const layoutRow = db
          .prepare("SELECT value FROM _metadata WHERE key = 'state_layout'")
          .get() as any;
        if (layoutRow?.value) {
          stateKeyCount = Array.isArray(JSON.parse(layoutRow.value))
            ? JSON.parse(layoutRow.value).length
            : 0;
          const relational = readRelationalProjection(db);
          const blob = JSON.parse(snapshotRow.state_json);
          const diffs = diffStates(
            normalizeStateForComparison(blob),
            normalizeStateForComparison(relational)
          );
          if (diffs.length === 0) {
            projectionFidelity = 'ok';
          } else {
            projectionFidelity = 'diverged';
            divergentPaths = diffs.slice(0, 25);
          }
        }
      } catch (err: any) {
        projectionFidelity = 'diverged';
        divergentPaths = [err?.message || String(err)];
      }
    }

    return {
      ok: integrityCheck === 'ok',
      integrityCheck,
      tableCounts,
      schemaVersion: userVersion || null,
      hasSnapshot: Boolean(snapshotRow),
      stateKeyCount,
      projectionFidelity,
      divergentPaths,
    };
  } finally {
    db.close();
  }
}

/**
 * Reconstrucción de una base PRE-3G (sin `state_layout`): replica el lector legado
 * con parseo estricto. Estas bases nunca contuvieron colecciones modernas, así que
 * no puede perderse estado moderno por esta vía; aun así, una fila corrupta aborta
 * la exportación con la clave y el id.
 */
function exportLegacyRelationalState(db: any): ServerDatabaseState {
  const metaRows = db.prepare('SELECT key, value FROM _metadata').all() as any[];
  const meta: Record<string, string> = {};
  for (const row of metaRows) meta[row.key] = row.value;

  const parse = (stateKey: string, id: string, rawValue: unknown) => {
    if (typeof rawValue !== 'string') {
      throw new SqliteProjectionError(
        `La fila "${id}" de "${stateKey}" no tiene raw_json legible.`,
        stateKey,
        id
      );
    }
    try {
      return JSON.parse(rawValue);
    } catch (err: any) {
      throw new SqliteProjectionError(
        `La fila "${id}" de "${stateKey}" contiene JSON corrupto: ${err?.message || err}.`,
        stateKey,
        id
      );
    }
  };

  const readArray = (table: string, stateKey: string, orderColumn = 'insertion_order') => {
    let rows: any[];
    try {
      rows = db.prepare(`SELECT * FROM ${table} ORDER BY ${orderColumn} ASC`).all() as any[];
    } catch {
      try {
        rows = db.prepare(`SELECT * FROM ${table}`).all() as any[];
      } catch {
        return undefined;
      }
    }
    return rows.map((r: any) => {
      if (r.raw_json) return parse(stateKey, String(r.id ?? r.judge_id ?? r.vote_id ?? ''), r.raw_json);
      // Filas sin raw_json (esquemas antiguos muy reducidos): reconstrucción mínima.
      return r;
    });
  };

  const state: any = { version: meta.version ? parseInt(meta.version, 10) : 1 };
  if (meta.competition !== undefined) state.competition = parse('competition', 'competition', meta.competition);

  for (const [table, key] of [
    ['users', 'users'],
    ['categories', 'categories'],
    ['criteria', 'criteria'],
    ['dancers', 'dancers'],
    ['scores', 'scores'],
    ['podium_votes', 'podiumVotes'],
    ['debate_messages', 'debateMessages'],
    ['audit_log', 'auditLog'],
  ] as const) {
    const value = readArray(table, key);
    if (value !== undefined) state[key] = value;
  }

  const jadRows = db.prepare('SELECT judge_id, raw_json FROM judge_active_dancers').all() as any[];
  if (jadRows.length > 0) {
    state.judgeActiveDancers = {};
    for (const r of jadRows) {
      state.judgeActiveDancers[String(r.judge_id)] = parse('judgeActiveDancers', String(r.judge_id), r.raw_json);
    }
  }

  const dismissedRows = db
    .prepare('SELECT vote_id FROM dismissed_debate_vote_ids ORDER BY insertion_order ASC')
    .all() as any[];
  if (dismissedRows.length > 0) {
    state.dismissedDebateVoteIds = dismissedRows.map((r) => String(r.vote_id));
  }

  const tieRows = db.prepare('SELECT id, raw_json FROM tie_resolutions').all() as any[];
  if (tieRows.length > 0) {
    state.tieResolutions = {};
    for (const r of tieRows) state.tieResolutions[String(r.id)] = parse('tieResolutions', String(r.id), r.raw_json);
  }

  const opRows = db.prepare('SELECT idempotency_key, raw_json FROM processed_operations').all() as any[];
  if (opRows.length > 0) {
    state.processedOperations = {};
    for (const r of opRows) {
      state.processedOperations[String(r.idempotency_key)] = parse(
        'processedOperations',
        String(r.idempotency_key),
        r.raw_json
      );
    }
  }

  return state as ServerDatabaseState;
}

function readSourceHashFromMetadata(db: any): string | undefined {
  try {
    const row = db.prepare("SELECT value FROM _metadata WHERE key = 'source_hash'").get() as any;
    return typeof row?.value === 'string' && row.value.trim().length > 0 ? row.value.trim().toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

function hasStateLayout(db: any): boolean {
  try {
    const row = db.prepare("SELECT value FROM _metadata WHERE key = 'state_layout'").get() as any;
    return typeof row?.value === 'string' && row.value.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Exporta una base SQLite al estado canónico (ADR-3G-006).
 *
 * Autoridad: `state_snapshot` si existe (salvo `ignoreSnapshot`, usado para verificar
 * la vía relacional). Antes de escribir el destino se comprueba que la proyección no
 * divergió del blob y se aplica el VETO sobre la fuente de verdad:
 * - destino inexistente → permitido;
 * - destino existente sin hash de origen verificable → veto por defecto;
 * - destino existente cuyo hash coincide con el origen registrado → veto salvo
 *   `allowOverwriteSourceOfTruth`, y en ese caso exige respaldo verificado previo.
 */
export function exportSqliteToJson(
  sqlitePath: string,
  targetJsonPath?: string,
  options: ExportSqliteOptions = {}
): ServerDatabaseState {
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`El archivo SQLite no existe: ${sqlitePath}`);
  }
  const DatabaseSync = getDatabaseSync();
  const db = new DatabaseSync(sqlitePath);
  try {
    const metaTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_metadata'")
      .get();
    const snapshotTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'state_snapshot'")
      .get();
    const snapshotRow = snapshotTable
      ? (db.prepare('SELECT schema_version, state_json FROM state_snapshot WHERE id = 1').get() as any)
      : undefined;

    let state: ServerDatabaseState;

    if (snapshotRow && !options.ignoreSnapshot) {
      if (snapshotRow.schema_version !== 1) {
        throw new Error(`Versión de snapshot SQLite no compatible: ${snapshotRow.schema_version}.`);
      }
      let parsed: any;
      try {
        parsed = JSON.parse(snapshotRow.state_json);
      } catch (err: any) {
        throw new SqliteProjectionError(
          `El snapshot SQLite no contiene JSON válido: ${err?.message || err}`,
          'state_snapshot'
        );
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new SqliteProjectionError('El snapshot SQLite no contiene un estado de servidor válido.', 'state_snapshot');
      }

      /*
       * Verificación de espejo: si la base declara la proyección, debe coincidir con
       * el blob. Una proyección divergente indica una escritura incompleta; exportar
       * sería canonizar una inconsistencia.
       */
      if (hasStateLayout(db)) {
        const relational = readRelationalProjection(db);
        const diffs = diffStates(
          normalizeStateForComparison(parsed),
          normalizeStateForComparison(relational)
        );
        if (diffs.length > 0) {
          throw new SqliteFidelityError(
            'La proyección relacional divergió del blob canónico; la exportación se cancela. ' +
              `Primeras rutas: ${diffs.slice(0, 25).join(', ')}`,
            diffs
          );
        }
      }
      state = parsed as ServerDatabaseState;
    } else if (metaTable && hasStateLayout(db)) {
      state = readRelationalProjection(db) as ServerDatabaseState;
    } else if (metaTable) {
      state = exportLegacyRelationalState(db);
    } else {
      throw new SqliteProjectionError(
        'La base no contiene ni snapshot canónico ni esquema de migración reconocido.',
        '_metadata'
      );
    }

    if (targetJsonPath) {
      const serialized = JSON.stringify(state, null, 2);

      if (fs.existsSync(targetJsonPath)) {
        const targetHash = sha256OfContent(fs.readFileSync(targetJsonPath));
        // ADR-3G-006: el hash registrado y el esperado se evalúan por SEPARADO. Antes,
        // `expectedSourceHash` sustituía al del `_metadata`, de modo que un hash obsoleto
        // desactivaba el veto y permitía sobrescribir la fuente de verdad sin respaldo.
        const metadataHash = (readSourceHashFromMetadata(db) || '').trim().toLowerCase();
        const expectedHash = (options.expectedSourceHash || '').trim().toLowerCase();

        if (metadataHash && expectedHash && metadataHash !== expectedHash) {
          throw new SqliteExportVetoError(
            `La exportación a "${targetJsonPath}" se cancela: el hash esperado no coincide con el ` +
              'origen registrado en `_metadata.source_hash`. Procedencia no verificable.',
            'export_veto_unverified_source'
          );
        }

        const recordedSourceHash = metadataHash || expectedHash;
        if (!recordedSourceHash) {
          throw new SqliteExportVetoError(
            `La exportación a "${targetJsonPath}" se cancela: no hay hash de origen verificable ` +
              '(`_metadata.source_hash` ausente y `expectedSourceHash` no proporcionado). ' +
              'Sobrescribir el destino sería una escritura a ciegas.',
            'export_veto_unverified_source'
          );
        }

        const isSourceOfTruth =
          targetHash === metadataHash || (expectedHash !== '' && targetHash === expectedHash);

        if (isSourceOfTruth && !options.allowOverwriteSourceOfTruth) {
          throw new SqliteExportVetoError(
            `La exportación a "${targetJsonPath}" se cancela: el destino ES la fuente de verdad ` +
              'registrada para esta base. Se requiere `allowOverwriteSourceOfTruth: true` y un respaldo verificado.',
            'export_veto_source_of_truth'
          );
        }

        // ADR-3G-006 exige respaldo verificado antes de sobrescribir CUALQUIER destino
        // existente, no solo la fuente de verdad.
        const backup = createDatabaseBackup(targetJsonPath);
        if (!backup || computeFileHash(backup) !== targetHash) {
          throw new SqliteExportVetoError(
            `La exportación a "${targetJsonPath}" se cancela: no se pudo crear o verificar el respaldo ` +
              'previo obligatorio antes de sobrescribir el destino.',
            'export_veto_backup_failed'
          );
        }
      }

      atomicWriteFileSync(targetJsonPath, serialized);
    }

    return state;
  } finally {
    db.close();
  }
}

export {
  SUPPORTED_STATE_KEYS,
  SqliteTargetNotMigratableError,
  SqliteExportVetoError,
  SqliteFidelityError,
  isHistoricalScoreRecord,
  validateHistoricalScoreRecord,
  validateScoreSubmission,
};
