import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ServerDatabaseState } from '../../server.ts';
import type {
  CompetitionProfile,
  CompetitionEdition,
  Ruleset,
  RulesetVersion,
  Rubric,
  RubricCriterion,
  Round,
} from '../types/domain.ts';
import { INITIAL_PENALTY_DEFINITIONS } from '../types/scoring.ts';
import { assertSupportedSchemaVersion, assertSupportedStateKeys } from './sqliteSchema.ts';

/*
 * La validación de fechas ISO vive en un módulo propio para no crear un ciclo
 * `persistence ↔ sqliteSchema` (Step 3G, WS-B). Se re-exporta para conservar la
 * API pública histórica.
 */
export { isValidIsoDateString } from './dateValidation.ts';

export class DatabaseCorruptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseCorruptError';
  }
}

export class DatabaseReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseReadError';
  }
}

/**
 * Computes SHA-256 hexadecimal checksum of a file.
 */
export function computeFileHash(filePath: string): string {
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Validates that a backup matches the source file in size, SHA-256 checksum,
 * and valid JSON syntax (if JSON).
 */
export function verifyBackup(sourcePath: string, backupPath: string): { valid: boolean; error?: string } {
  if (!fs.existsSync(sourcePath)) {
    return { valid: false, error: `El archivo de origen no existe: ${sourcePath}` };
  }
  if (!fs.existsSync(backupPath)) {
    return { valid: false, error: `El archivo de respaldo no existe: ${backupPath}` };
  }

  const sourceStat = fs.statSync(sourcePath);
  const backupStat = fs.statSync(backupPath);
  if (sourceStat.size !== backupStat.size) {
    return {
      valid: false,
      error: `Discrepancia de tamaño: origen (${sourceStat.size} bytes) vs respaldo (${backupStat.size} bytes)`,
    };
  }

  const sourceHash = computeFileHash(sourcePath);
  const backupHash = computeFileHash(backupPath);
  if (sourceHash !== backupHash) {
    return {
      valid: false,
      error: `Discrepancia de suma de verificación SHA-256 entre origen y respaldo`,
    };
  }

  if (backupPath.endsWith('.json')) {
    try {
      const raw = fs.readFileSync(backupPath, 'utf-8');
      JSON.parse(raw);
    } catch (err: any) {
      return {
        valid: false,
        error: `El archivo de respaldo contiene JSON sintácticamente inválido: ${err?.message || err}`,
      };
    }
  }

  return { valid: true };
}

/**
 * Creates a verified timestamped backup of an existing database file before any write or migration.
 * Verifies that the backup was written completely and without corruption.
 */
export function createDatabaseBackup(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;

  const dir = path.dirname(filePath);
  const ext = path.extname(filePath);
  const base = path.basename(filePath, ext);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  let backupPath = path.join(dir, `${base}.backup-${timestamp}${ext}`);
  if (fs.existsSync(backupPath)) {
    const uniqueSuffix = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    backupPath = path.join(dir, `${base}.backup-${timestamp}-${uniqueSuffix}${ext}`);
  }

  // Pre-validate source JSON if applicable to avoid creating a verified backup from an already corrupt source
  if (ext === '.json') {
    try {
      const sourceContent = fs.readFileSync(filePath, 'utf-8');
      if (sourceContent.trim().length === 0) {
        console.error(`No se puede respaldar "${filePath}": el archivo está vacío.`);
        return null;
      }
      JSON.parse(sourceContent);
    } catch (err) {
      console.error(`No se puede respaldar "${filePath}": el archivo de origen está corrupto.`, err);
      return null;
    }
  }

  try {
    // Copy atomically: write to temp and rename in same directory
    const tempBackupPath = path.join(
      dir,
      `.${base}.backup-tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`
    );
    const content = fs.readFileSync(filePath);
    const fd = fs.openSync(tempBackupPath, 'w');
    try {
      fs.writeFileSync(fd, content);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tempBackupPath, backupPath);

    // Verify backup integrity against source
    const verification = verifyBackup(filePath, backupPath);
    if (!verification.valid) {
      console.error(`Fallo en la verificación del respaldo en ${backupPath}: ${verification.error}`);
      try {
        if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
      } catch {}
      return null;
    }

    return backupPath;
  } catch (err) {
    console.error(`Error creando respaldo verificado de base de datos en ${backupPath}:`, err);
    try {
      if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
    } catch {}
    return null;
  }
}

/**
 * Atomically writes data to a file using temporary file + fsync + atomic rename.
 * Guarantees that the destination file is never truncated or partially written if interrupted.
 */
export function atomicWriteFileSync(filePath: string, data: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const baseName = path.basename(filePath);
  const tempPath = path.join(
    dir,
    `.${baseName}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
  );

  let fd: number | null = null;
  try {
    fd = fs.openSync(tempPath, 'w');
    fs.writeFileSync(fd, data, 'utf-8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;

    // Atomic replacement of target file
    fs.renameSync(tempPath, filePath);

    // Best-effort directory fsync to commit directory inode entry on POSIX
    try {
      const dirFd = fs.openSync(dir, 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch {
      // Ignored if directory cannot be opened/fsynced (e.g. non-POSIX or restricted filesystems)
    }
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {}
    }
    throw err;
  }
}

/**
 * Safely loads the database state from disk.
 *
 * CRITICAL RULE: If the file exists and is unreadable or corrupted (syntax error, empty, truncated,
 * non-object), halts startup immediately by throwing DatabaseReadError or DatabaseCorruptError.
 * NEVER falls back to default seed data and NEVER allows an automatic rewrite.
 */
export function loadDatabaseState(
  filePath: string,
  isProduction: boolean,
  skipDemoSeed: boolean,
  migrator: (raw: any, isProd: boolean, skipSeed: boolean) => ServerDatabaseState
): ServerDatabaseState {
  if (!fs.existsSync(filePath)) {
    // New database file: return default seed / production state
    return migrator({}, isProduction, skipDemoSeed);
  }

  let rawContent: string;
  try {
    rawContent = fs.readFileSync(filePath, 'utf-8');
  } catch (err: any) {
    throw new DatabaseReadError(
      `CRITICAL_DATABASE_ERROR: No se puede leer el archivo de base de datos en "${filePath}": ${err?.message || err}. El arranque se detiene para prevenir pérdida de datos.`
    );
  }

  if (rawContent.trim().length === 0) {
    throw new DatabaseCorruptError(
      `CRITICAL_DATABASE_ERROR: El archivo de base de datos en "${filePath}" está vacío (0 bytes o truncado). El arranque se detiene para evitar sobrescribir datos.`
    );
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawContent);
  } catch (err: any) {
    throw new DatabaseCorruptError(
      `CRITICAL_DATABASE_ERROR: El archivo de base de datos en "${filePath}" está corrupto o tiene formato JSON inválido: ${err?.message || err}. El arranque se detiene para evitar sobrescribir datos.`
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new DatabaseCorruptError(
      `CRITICAL_DATABASE_ERROR: El archivo de base de datos en "${filePath}" no contiene un objeto JSON válido (tipo recibido: ${Array.isArray(parsed) ? 'array' : typeof parsed}). El arranque se detiene.`
    );
  }

  // Ensure file has recognized DanzaJuez structure and is not an arbitrary foreign JSON file
  const recognizedKeys = ['users', 'categories', 'criteria', 'dancers', 'scores', 'competition', 'version'];
  const hasRecognizedStructure = recognizedKeys.some((key) => key in parsed);
  if (!hasRecognizedStructure) {
    throw new DatabaseCorruptError(
      `CRITICAL_DATABASE_ERROR: El archivo de base de datos en "${filePath}" no contiene una estructura reconocida de DanzaJuez. El arranque se detiene para evitar corrupción de datos.`
    );
  }

  return migrator(parsed, isProduction, skipDemoSeed);
}

/**
 * Persists the database state atomically and creates a verified backup if modifying an existing file.
 */
export function persistDatabaseStateSafely(
  filePath: string,
  state: ServerDatabaseState,
  options: { isMigration?: boolean; hasCreatedInitialBackup?: boolean } = {}
): { backupPath: string | null } {
  let backupPath: string | null = null;

  // If the target file already exists on disk, ensure a verified pre-write backup is created
  if (fs.existsSync(filePath) && (options.isMigration || !options.hasCreatedInitialBackup)) {
    backupPath = createDatabaseBackup(filePath);
    if (!backupPath) {
      throw new Error(
        `CRITICAL_PERSISTENCE_ERROR: No se pudo crear o verificar el respaldo previo antes de modificar "${filePath}". La persistencia se cancela para proteger los datos existentes.`
      );
    }
  }

  const serialized = JSON.stringify(state, null, 2);
  atomicWriteFileSync(filePath, serialized);

  return { backupPath };
}

/**
 * Restores a database file from a verified backup.
 */
export function restoreDatabaseFromBackup(backupPath: string, targetPath: string): boolean {
  if (!fs.existsSync(backupPath)) {
    throw new Error(`El archivo de respaldo no existe: ${backupPath}`);
  }

  // Verify backup syntax and CONTRACT before restoring (Step 3G, ADR-3G-014d).
  const backupContent = fs.readFileSync(backupPath, 'utf-8');
  let parsedBackup: any;
  try {
    parsedBackup = JSON.parse(backupContent);
  } catch (err: any) {
    throw new DatabaseCorruptError(`El respaldo en "${backupPath}" está corrupto: ${err?.message || err}`);
  }
  if (!parsedBackup || typeof parsedBackup !== 'object' || Array.isArray(parsedBackup)) {
    throw new DatabaseCorruptError(`El respaldo en "${backupPath}" no contiene un objeto de estado válido.`);
  }
  /*
   * Un respaldo con versión de esquema desconocida o claves fuera del contrato no se
   * escribe nunca: el `migrateState` posterior podría truncarlo en silencio.
   */
  assertSupportedStateKeys(parsedBackup);
  assertSupportedSchemaVersion(parsedBackup);

  /*
   * Si el destino ya existe, el respaldo de seguridad es OBLIGATORIO. Antes se
   * ignoraba el resultado de `createDatabaseBackup`: un fallo dejaba la restauración
   * seguir sin red de recuperación.
   */
  if (fs.existsSync(targetPath)) {
    const safetyBackup = createDatabaseBackup(targetPath);
    if (!safetyBackup) {
      throw new Error(
        `No se pudo crear el respaldo de seguridad previo a restaurar "${targetPath}". ` +
          'La restauración se cancela para no perder el estado vigente.'
      );
    }
  }

  atomicWriteFileSync(targetPath, backupContent);
  return computeFileHash(targetPath) === computeFileHash(backupPath);
}

/**
 * Promueve el estado de la base de datos de versión 1 a versión 2 (Phase 3 Core Domain & Schema Engine).
 * Si el estado ya posee `schemaVersion: 2`, se devuelve sin cambios.
 * De forma determinista, idempotente y no destructiva:
 * - Sintetiza el perfil de certamen por defecto a partir de `competition`
 * - Sintetiza la edición de certamen por defecto
 * - Siembra el catálogo de faltas reglamentarias (INITIAL_PENALTY_DEFINITIONS)
 * - Sintetiza la versión de reglamento base (ruleset-legacy-v1)
 * - Sintetiza la rúbrica base a partir de los criterios existentes
 * - Sintetiza las entidades Round para cada modalidad con enlace a su clave legacy `${catId}_${modId}`
 * - Conserva el 100% de los datos históricos (usuarios, categorías, criterios, participantes, notas, auditoría).
 */
export function migrateStateV1ToV2(state: any): any {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return state;
  // ADR-3G-005: un estado ya migrado (V2 o V3) NO debe volver a sintetizar colecciones
  // legacy. El guard anterior (`=== 2`) dejaba pasar V3 y re-sembraba rondas/rúbricas
  // cuando la colección estaba vacía, resucitando datos borrados.
  if (typeof state.schemaVersion === 'number' && state.schemaVersion >= 2) return state;

  const migrated = { ...state, schemaVersion: 2 };

  // 1. Sintetizar perfil de certamen si no existe
  if (!migrated.competitions || !Array.isArray(migrated.competitions) || migrated.competitions.length === 0) {
    const compSettings = state.competition || {};
    const defaultComp: CompetitionProfile = {
      id: compSettings.id || 'comp-legacy-default',
      name: compSettings.name || 'Torneo DanzaJuez',
      slug: (compSettings.name || 'torneo-danzajuez')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, ''),
      country: 'Colombia',
      city: 'Cali',
      activeEditionId: 'edition-legacy-default',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    migrated.competitions = [defaultComp];
  }

  // 2. Sintetizar edición activa si no existe
  if (!migrated.editions || !Array.isArray(migrated.editions) || migrated.editions.length === 0) {
    const defaultEdition: CompetitionEdition = {
      id: 'edition-legacy-default',
      competitionId: migrated.competitions[0]?.id || 'comp-legacy-default',
      name: `${migrated.competitions[0]?.name || 'Torneo'} - Edición Vigente`,
      year: new Date().getFullYear(),
      startDate: new Date().toISOString().split('T')[0],
      endDate: new Date().toISOString().split('T')[0],
      status: 'in_progress',
      activeRulesetVersionId: 'ruleset-legacy-v1',
      defaultScaleMin: state.competition?.minScore ?? 5,
      defaultScaleMax: state.competition?.maxScore ?? 10,
      defaultIncrementSteps: state.competition?.stepIncrements ?? [0.25, 0.5],
      usesBibNumber: state.competition?.usesBibNumber ?? false,
    };
    migrated.editions = [defaultEdition];
  }

  // 3. Sembrar catálogo de penalizaciones si no existe
  if (!migrated.penaltyDefinitions || !Array.isArray(migrated.penaltyDefinitions) || migrated.penaltyDefinitions.length === 0) {
    migrated.penaltyDefinitions = [...INITIAL_PENALTY_DEFINITIONS];
  }

  // 4. Sintetizar reglamento y versión de reglamento si no existen
  if (!migrated.rulesets || !Array.isArray(migrated.rulesets) || migrated.rulesets.length === 0) {
    const defaultRuleset: Ruleset = {
      id: 'ruleset-legacy-default',
      competitionId: migrated.competitions[0]?.id || 'comp-legacy-default',
      name: 'Reglamento Estándar DanzaJuez',
      description: 'Reglamento base sintetizado para compatibilidad v1',
      activeVersionId: 'ruleset-legacy-v1',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    migrated.rulesets = [defaultRuleset];
  }

  if (!migrated.rulesetVersions || !Array.isArray(migrated.rulesetVersions) || migrated.rulesetVersions.length === 0) {
    const defaultRulesetVersion: RulesetVersion = {
      id: 'ruleset-legacy-v1',
      rulesetId: 'ruleset-legacy-default',
      versionNumber: 1,
      name: 'Reglamento Estándar DanzaJuez - v1',
      isLocked: false,
      scoringScale: {
        minScore: state.competition?.minScore ?? 5,
        maxScore: state.competition?.maxScore ?? 10,
        precisionDecimals: 2,
        stepIncrements: state.competition?.stepIncrements ?? [0.25, 0.5],
      },
      penaltyPolicy: {
        minPenalty: 0.3,
        maxPenalty: state.competition?.maxPenalty ?? 10,
        signConvention: 'deduction_positive',
        deductionMethod: 'per_judge',
        authorizationPolicy: 'judge_and_admin',
        authorizedRoles: ['judge', 'admin', 'superadmin'],
      },
      rubricId: 'rubric-legacy-default',
      penaltyDefinitionIds: migrated.penaltyDefinitions.map((p: any) => p.id),
      createdAt: new Date().toISOString(),
    };
    migrated.rulesetVersions = [defaultRulesetVersion];
  }

  // 5. Sintetizar rúbrica a partir de criterios vigentes
  if (!migrated.rubrics || !Array.isArray(migrated.rubrics) || migrated.rubrics.length === 0) {
    const criteria = Array.isArray(state.criteria) ? state.criteria : [];
    const rubricCriteria: RubricCriterion[] = criteria.map((c: any, idx: number) => ({
      id: c.id,
      rubricId: 'rubric-legacy-default',
      name: c.name,
      description: c.name,
      weight: 1.0,
      scaleMin: state.competition?.minScore ?? 5,
      scaleMax: state.competition?.maxScore ?? 10,
      stepIncrements: state.competition?.stepIncrements ?? [0.25, 0.5],
      order: c.order ?? idx + 1,
      active: c.active !== false,
    }));

    const defaultRubric: Rubric = {
      id: 'rubric-legacy-default',
      rulesetVersionId: 'ruleset-legacy-v1',
      editionId: 'edition-legacy-default',
      name: 'Rúbrica Estándar',
      version: 1,
      isLocked: false,
      criteria: rubricCriteria,
      criteriaAggregation: 'arithmetic_mean',
      judgePanelAggregation: 'arithmetic_mean',
      scorePrecisionDecimals: 2,
      penaltyDeductionMethod: 'per_judge',
      penaltyAuthorization: {
        policy: 'judge_and_admin',
        authorizedRoles: ['judge', 'admin', 'superadmin'],
      },
    };
    migrated.rubrics = [defaultRubric];
  }

  // 6. Sintetizar rondas a partir de modalidades existentes
  if (!migrated.rounds || !Array.isArray(migrated.rounds) || migrated.rounds.length === 0) {
    const rounds: Round[] = [];
    if (Array.isArray(state.categories)) {
      for (const cat of state.categories) {
        if (Array.isArray(cat.modalities)) {
          for (const mod of cat.modalities) {
            const roundId = `round-${cat.id}-${mod.id}`;
            rounds.push({
              id: roundId,
              categoryId: cat.id,
              modalityId: mod.id,
              name: `${cat.name} - ${mod.name}`,
              type: mod.roundType || 'final',
              sequenceOrder: mod.order || 1,
              /*
               * `draft` y no `open`: el panel se congela al abrir la ronda, así que una
               * ronda migrada en `open` nacía con el panel inmutable, sin snapshot y sin
               * forma de asignarle jueces (`PUT /panel` respondía 409). Las rondas que ya
               * tienen notas quedan protegidas igualmente por la comprobación de notas.
               */
              status: 'draft',
              isPanelLocked: false,
              rulesetVersionId: 'ruleset-legacy-v1',
              legacyRoundKey: `${cat.id}_${mod.id}`,
              judgePanel: {
                roundId,
                assignedJudgeIds: Array.isArray(mod.assignedJudgeIds) ? [...mod.assignedJudgeIds] : [],
                quorum: {
                  mode: 'minimum_count',
                  // Un quórum de 0 no es válido; el panel vacío se resuelve al asignar jueces.
                  minJudgeCount:
                    Array.isArray(mod.assignedJudgeIds) && mod.assignedJudgeIds.length > 0
                      ? mod.assignedJudgeIds.length
                      : 1,
                },
              },
            });
          }
        }
      }
    }
    migrated.rounds = rounds;
  }

  if (!migrated.roundSnapshots) {
    migrated.roundSnapshots = {};
  }

  return migrated;
}

/**
 * Migración V2 → V3 (Step 3F, §16 del contrato de arquitectura).
 *
 * Añade:
 * - `schemaVersion: 3`.
 * - La colección de nivel de ronda `qualifications` (cualificación congelada).
 * - `version` (token de concurrencia optimista) en las rondas que aún no lo tienen.
 *
 * Reglas:
 * - Determinista, segura e idempotente (una base ya en V3 se devuelve tal cual).
 * - NO reescribe el cuádruplo legacy de las rondas migradas
 *   (`id`, `legacyRoundKey`, `rulesetVersionId`, sin snapshot): solo se AGREGA el
 *   token de versión, que no participa en ningún predicado de compatibilidad.
 * - No ejecuta migraciones destructivas sobre datos reales.
 */
export function migrateStateV2ToV3(state: any): any {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    return state;
  }
  if (state.schemaVersion === 3) {
    return state;
  }

  const migrated: any = { ...state };
  migrated.schemaVersion = 3;

  if (
    !migrated.qualifications ||
    typeof migrated.qualifications !== 'object' ||
    Array.isArray(migrated.qualifications)
  ) {
    migrated.qualifications = {};
  }

  if (
    !migrated.qualificationHistory ||
    typeof migrated.qualificationHistory !== 'object' ||
    Array.isArray(migrated.qualificationHistory)
  ) {
    migrated.qualificationHistory = {};
  }

  if (Array.isArray(migrated.rounds)) {
    migrated.rounds = migrated.rounds.map((round: any) => {
      if (!round || typeof round !== 'object') return round;
      if (Number.isInteger(round.version) && round.version >= 0) return round;
      return { ...round, version: 0 };
    });
  }

  return migrated;
}

export type { StateStore, JsonStateStoreOptions } from './stateStore.ts';
export { JsonStateStore } from './stateStore.ts';
