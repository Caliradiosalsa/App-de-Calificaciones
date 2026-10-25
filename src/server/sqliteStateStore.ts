import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ServerDatabaseState } from '../../server.ts';
import { exportSqliteToJson, getDatabaseSync } from './sqlitePersistence.ts';
import {
  assertSupportedSchemaVersion,
  assertSupportedStateKeys,
  ensureProjectionSchema,
  writeRelationalProjection,
  SqliteRuntimeSchemaError,
} from './sqliteSchema.ts';
import type { StateStore } from './stateStore.ts';

const SNAPSHOT_SCHEMA_VERSION = 1;
const SNAPSHOT_ROW_ID = 1;

/**
 * Valida que el entorno actual cumpla los requisitos mínimos para ejecutar SQLite nativo.
 * El módulo nativo node:sqlite se introdujo en Node.js 22.5 pero requiere Node.js 22.13 o posterior
 * para operar de forma estable sin la bandera --experimental-sqlite.
 */
export function assertSqliteSupported(): void {
  const v = process.versions.node;
  const [majorStr = '0', minorStr = '0'] = v.split('.');
  const major = parseInt(majorStr, 10);
  const minor = parseInt(minorStr, 10);
  if (major < 22 || (major === 22 && minor < 13)) {
    throw new Error(
      `El almacenamiento SQLite requiere Node.js 22.13 o posterior (versión actual: ${process.version}). ` +
      `Para versiones anteriores, utilice el almacenamiento JSON predeterminado.`
    );
  }
}

export interface SqliteStateStoreOptions {
  /** Ruta física de un archivo SQLite en disco. Omitirla con inMemory=true crea una base efímera. */
  filePath?: string | null;
  /** Habilita modo en memoria (:memory:). */
  inMemory?: boolean;
  /** Indicador de entorno de producción. */
  isProduction?: boolean;
  /** Omite cuentas o contraseñas demo. */
  skipDemoSeed?: boolean;
  /** Estado inicial opcional para sembrar una base nueva. */
  initialState?: ServerDatabaseState;
  /** Función opcional para migrar o sanitizar el estado crudo cargado. */
  migrator?: (rawState: any, isProduction: boolean, skipDemoSeed: boolean) => ServerDatabaseState;
}

function emptyState(): ServerDatabaseState {
  return {
    version: 1,
    users: [],
    categories: [],
    criteria: [],
    dancers: [],
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
  } as ServerDatabaseState;
}

function defaultStateMigrator(rawState: any): ServerDatabaseState {
  if (rawState && typeof rawState === 'object' && !Array.isArray(rawState) && Object.keys(rawState).length > 0) {
    return rawState as ServerDatabaseState;
  }
  return emptyState();
}

function cloneState(state: ServerDatabaseState): ServerDatabaseState {
  const serialized = JSON.stringify(state);
  if (typeof serialized !== 'string') {
    throw new Error('SqliteStateStore: el estado no se puede serializar como JSON.');
  }
  return JSON.parse(serialized) as ServerDatabaseState;
}

function assertState(value: unknown): asserts value is ServerDatabaseState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('SqliteStateStore: el estado debe ser un objeto JSON válido.');
  }
}

function integrityCheck(db: any): string {
  const row = db.prepare('PRAGMA integrity_check;').get() as { integrity_check?: string } | undefined;
  return String(row?.integrity_check ?? 'unknown');
}

/**
 * Valida minuciosamente una base de datos SQLite antes de permitir su uso en carga o restauración:
 * 1. Verifica existencia y tamaño físico (> 512 bytes, descartando archivos vacíos o truncados).
 * 2. Ejecuta PRAGMA integrity_check verificando que devuelva 'ok'.
 * 3. Comprueba la presencia de la tabla state_snapshot con schema_version compatible y JSON parseable.
 * 4. Si no tiene state_snapshot pero posee _metadata de migración previa, la extrae mediante exportSqliteToJson.
 */
function validateSnapshotDatabase(filePath: string): ServerDatabaseState {
  assertSqliteSupported();
  if (!fs.existsSync(filePath)) {
    throw new Error(`El archivo de base de datos SQLite no existe: ${filePath}`);
  }
  const stats = fs.statSync(filePath);
  if (stats.size < 512) {
    throw new Error(`El archivo SQLite está vacío o truncado (${stats.size} bytes): ${filePath}`);
  }

  const DatabaseSync = getDatabaseSync();
  const db = new DatabaseSync(filePath);
  try {
    const checkResult = integrityCheck(db);
    if (checkResult !== 'ok') {
      throw new Error(`La base SQLite no pasó la verificación de integridad (PRAGMA integrity_check): ${checkResult}`);
    }

    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'state_snapshot'").get();
    if (table) {
      const row = db.prepare('SELECT schema_version, state_json FROM state_snapshot WHERE id = ?').get(SNAPSHOT_ROW_ID) as
        | { schema_version: number; state_json: string }
        | undefined;
      if (row) {
        if (row.schema_version !== SNAPSHOT_SCHEMA_VERSION) {
          throw new Error(`Versión de snapshot SQLite no compatible: ${row.schema_version} (esperada: ${SNAPSHOT_SCHEMA_VERSION}).`);
        }
        let parsed: any;
        try {
          parsed = JSON.parse(row.state_json);
        } catch (err: any) {
          throw new Error(`El contenido del snapshot en state_snapshot contiene JSON no parseable: ${err?.message || err}`);
        }
        assertState(parsed);
        /*
         * Step 3G (ADR-3G-014d): un respaldo también valida esquema y whitelist antes
         * de convertirse en estado vigente. Un archivo con versión desconocida o
         * claves fuera del contrato no puede degradarse en silencio al restaurar.
         */
        assertSupportedStateKeys(parsed);
        assertSupportedSchemaVersion(parsed);
        return parsed;
      }

      /*
       * DEFECTO CORREGIDO (2026-10-17): la tabla state_snapshot puede EXISTIR y estar VACIA.
       * Es justo lo que produce una base creada por migrateJsonToSqlite: el esquema se crea
       * con CREATE TABLE IF NOT EXISTS, pero la migracion escribe en las tablas normalizadas
       * (users, categories, _metadata, ...), nunca en el snapshot.
       *
       * Antes, la comprobacion de "no hay fila" lanzaba aqui y el camino legacy de mas abajo
       * quedaba INALCANZABLE: una base ya migrada a SQLite se negaba a arrancar. Se rompia
       * precisamente el camino de migracion que hay que usar en produccion.
       *
       * Ahora, si no hay fila pero existe _metadata de una migracion previa, se sigue por la
       * extraccion legada en lugar de fallar.
       */
      const hasLegacyMigration =
        !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_metadata'").get();
      if (!hasLegacyMigration) {
        throw new Error(
          'El archivo SQLite tiene la tabla state_snapshot pero no contiene una fila de instantanea, ' +
            'ni conserva un esquema de migracion previo del que recuperarla.'
        );
      }
    }

    const legacyMetadata = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_metadata'").get();
    if (!legacyMetadata) {
      throw new Error('El archivo SQLite no contiene un snapshot canónico ni un esquema de migración reconocido.');
    }
  } finally {
    db.close();
  }

  /*
   * Esquema legado de migración (base PRE-3G sin fila de snapshot): solo se acepta
   * para VALIDAR UN RESPALDO y restaurarlo explícitamente. El runtime ya no abre
   * estas bases (V-09): lo hace `SqliteStateStore` con `sqlite_base_not_runtime_schema`.
   */
  return exportSqliteToJson(filePath);
}

/**
 * Adaptador optativo de persistencia SQLite de instantánea completa (puente de persistencia).
 *
 * NO es un repositorio SQL por entidad ni una migración terminada a consultas relacionales en runtime.
 * Las rutas HTTP actuales de server.ts leen y modifican `appState` en memoria directamente; esta clase
 * expone la referencia mutable requerida y la persiste atómicamente dentro de una transacción SQLite
 * en la tabla `state_snapshot`.
 *
 * Aclaración de diseño sobre tablas relacionales:
 * Las tablas relacionales existentes generadas por `migrateJsonToSqlite` (users, categories, criteria,
 * dancers, scores, etc.) pertenecen a las utilidades de migración y exportación; NO se mantienen como
 * fuente de verdad de runtime en esta etapa ni se actualizan en cada persist().
 * La única fuente de verdad canónica en SQLite es la tabla `state_snapshot`.
 *
 * Configuración y entorno:
 * - JSON y server_db.json continúan siendo la configuración predeterminada.
 * - SqliteStateStore se activa únicamente mediante inyección explícita vía createApp({ store }).
 * - Requiere Node.js 22.13 o posterior; rechaza versiones incompatibles (como Node 20.19+) con un mensaje claro.
 */
export class SqliteStateStore implements StateStore {
  private readonly filePath: string | null;
  private readonly inMemory: boolean;
  private readonly isProduction: boolean;
  private readonly skipDemoSeed: boolean;
  private readonly migrator: (rawState: any, isProduction: boolean, skipDemoSeed: boolean) => ServerDatabaseState;
  private db: any;
  private state: ServerDatabaseState;
  private lastCommittedState!: ServerDatabaseState;
  private closed = false;
  private hasCreatedInitialBackup = false;
  private readonly fileExistsOnStartup: boolean;

  constructor(options: SqliteStateStoreOptions = {}) {
    assertSqliteSupported();
    this.inMemory = Boolean(options.inMemory);
    this.filePath = this.inMemory ? null : (options.filePath ?? null);
    this.isProduction = Boolean(options.isProduction);
    this.skipDemoSeed = Boolean(options.skipDemoSeed);
    this.migrator = options.migrator ?? defaultStateMigrator;

    if (!this.inMemory && !this.filePath) {
      throw new Error('SqliteStateStore requiere filePath o inMemory: true.');
    }

    this.fileExistsOnStartup = Boolean(this.filePath && fs.existsSync(this.filePath));

    if (this.filePath) {
      fs.mkdirSync(path.dirname(path.resolve(this.filePath)), { recursive: true });
    }

    const DatabaseSync = getDatabaseSync();
    this.db = new DatabaseSync(this.inMemory ? ':memory:' : this.filePath);
    try {
      if (!this.inMemory) {
        this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
      } else {
        this.db.exec('PRAGMA busy_timeout = 5000;');
      }

      /*
       * NO se crea `state_snapshot` antes de saber qué archivo tenemos: hacerlo
       * sobre una base PRE-3G la MODIFICABA (DDL) aunque el arranque fallara.
       * Un rechazo debe dejar el archivo intacto.
       */
      const current = this.readCanonicalSnapshot();
      if (current) {
        this.state = options.migrator ? this.migrator(current, this.isProduction, this.skipDemoSeed) : current;
      } else if (options.initialState) {
        assertState(options.initialState);
        this.state = options.initialState;
      } else if (this.fileExistsOnStartup) {
        /*
         * Step 3G (V-09): una base SIN fila canónica en `state_snapshot` no es una
         * base de runtime. Antes se abría extrayendo el esquema legado y el primer
         * `persist()` canonizaba ese estado; si la extracción era parcial, el
         * truncamiento se volvía permanente. Ahora falla cerrado y la recuperación
         * pasa por `exportSqliteToJson` (con veto) o por un respaldo verificado.
         */
        if (this.hasLegacyMigrationSchema()) {
          throw new SqliteRuntimeSchemaError(
            `La base SQLite en "${this.filePath}" conserva un esquema de migración pero no tiene fila ` +
              'canónica en state_snapshot. No se abre en runtime para no canonizar un estado parcial: ' +
              'exporte con exportSqliteToJson o restaure un respaldo verificado.'
          );
        }
        /*
         * DEFECTO CORREGIDO (2026-10-17): sin esta rama, un archivo SQLite que YA existia
         * pero no contenia ni snapshot ni esquema de migracion se abria en silencio con
         * `emptyState()`. El siguiente `persist()` lo sobrescribia: un archivo equivocado,
         * truncado o de otra aplicacion se convertia en "una base valida pero vacia", y los
         * datos se perdian sin que nadie se enterara.
         *
         * Un archivo INEXISTENTE si puede arrancar vacio (es una base nueva). Uno que ya
         * existia y no tiene nada que extraer es corrupto o ajeno, y debe hablar.
         */
        throw new Error(
          `La base SQLite en "${this.filePath}" ya existia pero no contiene ni una instantanea en ` +
            'state_snapshot ni un esquema de migracion previo del que recuperarla. No se abre para no ' +
            'sobrescribir datos con un estado vacio. Restaure un respaldo o indique una ruta distinta.'
        );
      } else {
        this.state = options.migrator ? options.migrator({}, this.isProduction, this.skipDemoSeed) : emptyState();
      }

      /*
       * A partir de aquí el archivo es una base de runtime: nueva, en memoria, con
       * estado inicial explícito o con fila canónica ya verificada. Recién ahora es
       * seguro crear la tabla si faltaba.
       */
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS state_snapshot (
          id INTEGER PRIMARY KEY CHECK (id = ${SNAPSHOT_ROW_ID}),
          schema_version INTEGER NOT NULL,
          state_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);

      this.state.processedOperations = this.state.processedOperations || {};
      this.state.auditLog = this.state.auditLog || [];
      this.lastCommittedState = cloneState(this.state);
    } catch (error) {
      try {
        this.db.close();
      } catch {}
      this.closed = true;
      throw error;
    }
  }

  private ensureOpen(): void {
    if (this.closed) {
      throw new Error('SqliteStateStore ya fue cerrado.');
    }
  }

  private readCanonicalSnapshot(): ServerDatabaseState | null {
    const table = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'state_snapshot'")
      .get();
    // Una base PRE-3G no tiene la tabla: se trata como "sin snapshot", no como error de SQL.
    if (!table) return null;
    const row = this.db.prepare('SELECT schema_version, state_json FROM state_snapshot WHERE id = ?').get(SNAPSHOT_ROW_ID) as
      | { schema_version: number; state_json: string }
      | undefined;
    if (!row) return null;
    if (row.schema_version !== SNAPSHOT_SCHEMA_VERSION) {
      throw new Error(`Versión de snapshot SQLite no compatible: ${row.schema_version}.`);
    }
    const parsed = JSON.parse(row.state_json);
    assertState(parsed);
    return parsed;
  }

  private hasLegacyMigrationSchema(): boolean {
    if (!this.filePath) return false;
    const row = this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_metadata'").get();
    return Boolean(row);
  }

  getState(): ServerDatabaseState {
    this.ensureOpen();
    return this.state;
  }

  setState(newState: ServerDatabaseState): void {
    this.ensureOpen();
    assertState(newState);
    this.state = newState;
    this.state.processedOperations = this.state.processedOperations || {};
    this.state.auditLog = this.state.auditLog || [];
  }

  persist(options?: { isMigration?: boolean }): { backupPath: string | null } {
    this.ensureOpen();
    let backupPath: string | null = null;

    if (!this.inMemory && this.filePath) {
      if (options?.isMigration || (!this.hasCreatedInitialBackup && this.fileExistsOnStartup)) {
        backupPath = this.createBackup();
        this.hasCreatedInitialBackup = true;
      }
    }

    const rollbackState = cloneState(this.lastCommittedState);
    let inTransaction = false;
    try {
      /*
       * Step 3G (ADR-3G-003): la proyección relacional se regenera COMPLETA en la
       * MISMA transacción que el blob. Sigue sin ser autoridad: si divergiera, manda
       * el blob (y `exportSqliteToJson` lo detecta y se niega a exportar).
       */
      assertSupportedStateKeys(this.state);
      assertSupportedSchemaVersion(this.state);

      const serialized = JSON.stringify(this.state);
      if (typeof serialized !== 'string') {
        throw new Error('SqliteStateStore: el estado no se puede serializar como JSON.');
      }

      this.db.exec('BEGIN IMMEDIATE;');
      inTransaction = true;
      ensureProjectionSchema(this.db);
      writeRelationalProjection(this.db, this.state);
      this.db.prepare(`
        INSERT INTO state_snapshot (id, schema_version, state_json, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          schema_version = excluded.schema_version,
          state_json = excluded.state_json,
          updated_at = excluded.updated_at
      `).run(SNAPSHOT_ROW_ID, SNAPSHOT_SCHEMA_VERSION, serialized, new Date().toISOString());
      this.db.exec('COMMIT;');
      inTransaction = false;

      this.lastCommittedState = cloneState(this.state);
      return { backupPath };
    } catch (error) {
      if (inTransaction) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {}
      }
      // Revertir la referencia en memoria compartida con server.ts para que no observe
      // un estado no confirmado ni lo presente como durable
      for (const key of Object.keys(this.state as any)) {
        delete (this.state as any)[key];
      }
      Object.assign(this.state as any, rollbackState);
      throw error;
    }
  }

  createBackup(): string | null {
    this.ensureOpen();
    if (!this.filePath || this.inMemory) return null;
    const dir = path.dirname(path.resolve(this.filePath));
    const base = path.basename(this.filePath, path.extname(this.filePath));
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const suffix = crypto.randomBytes(4).toString('hex');
    const backupPath = path.join(dir, `${base}.backup-${stamp}-${suffix}.sqlite`);
    const tempPath = path.join(dir, `.${path.basename(backupPath)}.tmp-${process.pid}-${Date.now()}`);

    if (fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch {}
    }

    const sqlLiteral = tempPath.replace(/'/g, "''");
    try {
      // VACUUM INTO genera una instantánea consistente de SQLite incluyendo páginas del WAL.
      // Nunca se debe copiar el archivo principal directamente mientras el modo WAL está activo.
      this.db.exec(`VACUUM INTO '${sqlLiteral}'`);

      if (!fs.existsSync(tempPath)) {
        throw new Error(`El archivo de respaldo temporal no fue generado: ${tempPath}`);
      }
      const stats = fs.statSync(tempPath);
      if (stats.size < 512) {
        throw new Error(`El archivo de respaldo SQLite generado está vacío o truncado (${stats.size} bytes).`);
      }
      validateSnapshotDatabase(tempPath);

      fs.renameSync(tempPath, backupPath);
      try {
        const dirFd = fs.openSync(dir, 'r');
        try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      } catch {}
      return backupPath;
    } catch (error) {
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {}
      throw error;
    }
  }

  restoreBackup(backupPath: string): boolean {
    this.ensureOpen();
    if (this.inMemory || !this.filePath) return false;

    // 1. Validar el respaldo entrante (integridad, tamaño y snapshot JSON) antes de alterar el estado vigente
    const restoredState = validateSnapshotDatabase(backupPath);

    // 2. Preservar credenciales (passwordHash) de los usuarios vigentes si el respaldo no los tiene o vienen vacíos
    if (Array.isArray(restoredState.users)) {
      const currentUsers = this.state.users || [];
      restoredState.users = restoredState.users.map((u: any) => {
        if (u?.passwordHash && typeof u.passwordHash === 'string' && u.passwordHash.trim().length > 0) {
          return u;
        }
        const previous = currentUsers.find((p: any) => p.id === u?.id || p.username === u?.username);
        return previous?.passwordHash ? { ...u, passwordHash: previous.passwordHash } : u;
      });
    }

    // 3. Crear respaldo de seguridad verificado del estado actual antes de sobrescribirlo
    const safetyBackup = this.createBackup();
    if (!safetyBackup) {
      throw new Error('No se pudo crear el respaldo de seguridad previo a la restauración SQLite.');
    }

    // 4. Preparar rollback en memoria si la persistencia del nuevo estado falla
    const priorState = this.state;
    const priorSnapshot = cloneState(this.lastCommittedState);

    for (const key of Object.keys(this.state as any)) {
      delete (this.state as any)[key];
    }
    Object.assign(this.state as any, restoredState);

    try {
      this.persist();
      return true;
    } catch (error) {
      for (const key of Object.keys(this.state as any)) {
        delete (this.state as any)[key];
      }
      Object.assign(this.state as any, priorSnapshot);
      throw error;
    }
  }

  getFilePath(): string | null {
    return this.filePath;
  }

  isInMemory(): boolean {
    return this.inMemory || !this.filePath;
  }

  close(): void {
    if (this.closed) return;
    try {
      this.db.close();
    } finally {
      this.closed = true;
    }
  }
}
