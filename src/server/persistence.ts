import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ServerDatabaseState } from '../../server.ts';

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

  // Verify backup syntax before restoring
  const backupContent = fs.readFileSync(backupPath, 'utf-8');
  try {
    JSON.parse(backupContent);
  } catch (err: any) {
    throw new DatabaseCorruptError(`El respaldo en "${backupPath}" está corrupto: ${err?.message || err}`);
  }

  // If target already exists, make pre-restore safety backup
  if (fs.existsSync(targetPath)) {
    createDatabaseBackup(targetPath);
  }

  atomicWriteFileSync(targetPath, backupContent);
  return computeFileHash(targetPath) === computeFileHash(backupPath);
}

/**
 * Valida si una cadena corresponde a una fecha ISO 8601 válida y calendáricamente posible.
 * Rechaza cadenas arbitrarias y fechas imposibles (ej. 31 de febrero o mes 13).
 */
export function isValidIsoDateString(str: any): boolean {
  if (typeof str !== 'string' || str.trim().length === 0) return false;
  const isoRegex = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-]\d{2}:?\d{2}))?$/i;
  const match = str.match(isoRegex);
  if (!match) return false;

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  const hour = parseInt(match[4], 10);
  const minute = parseInt(match[5], 10);
  const second = parseInt(match[6], 10);

  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23) return false;
  if (minute < 0 || minute > 59) return false;
  if (second < 0 || second > 59) return false;

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth) return false;

  const parsed = Date.parse(str);
  return Number.isFinite(parsed);
}

export type { StateStore, JsonStateStoreOptions } from './stateStore.ts';
export { JsonStateStore } from './stateStore.ts';
