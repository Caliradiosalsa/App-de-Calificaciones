import type { ServerDatabaseState } from '../../server.ts';
import {
  loadDatabaseState,
  persistDatabaseStateSafely,
  createDatabaseBackup,
  restoreDatabaseFromBackup,
  DatabaseCorruptError,
  DatabaseReadError,
} from './persistence.ts';

/**
 * Interfaz fundamental para el almacenamiento del estado del servidor.
 * Desacopla la lógica HTTP y de negocio de la tecnología concreta de persistencia (JSON, SQLite, etc.).
 */
export interface StateStore {
  /**
   * Obtiene el estado actual de la base de datos del servidor.
   */
  getState(): ServerDatabaseState;

  /**
   * Reemplaza el estado completo en memoria (usado p. ej. en restauraciones de respaldo).
   */
  setState(newState: ServerDatabaseState): void;

  /**
   * Persiste el estado actual garantizando atomicidad y durabilidad.
   * Crea un respaldo previo verificado en la primera modificación de un archivo preexistente
   * o cuando isMigration es true.
   */
  persist(options?: { isMigration?: boolean }): { backupPath: string | null };

  /**
   * Crea un respaldo verificado del estado actual en disco.
   * Retorna la ruta del archivo de respaldo generado o null si opera en memoria o falla.
   */
  createBackup(): string | null;

  /**
   * Restaura el estado desde un archivo de respaldo verificado.
   */
  restoreBackup(backupPath: string): boolean;

  /**
   * Retorna la ruta física del archivo en disco o null si el almacenamiento opera exclusivamente en memoria.
   */
  getFilePath(): string | null;

  /**
   * Indica si el almacenamiento opera exclusivamente en memoria.
   */
  isInMemory(): boolean;

  /**
   * Cierra el almacenamiento y libera descriptores o recursos si aplica.
   */
  close?(): void;
}

export interface JsonStateStoreOptions {
  filePath?: string | null;
  inMemory?: boolean;
  isProduction?: boolean;
  skipDemoSeed?: boolean;
  initialState?: ServerDatabaseState;
  migrator?: (rawState: any, isProduction: boolean, skipDemoSeed: boolean) => ServerDatabaseState;
}

function defaultStateMigrator(rawState: any): ServerDatabaseState {
  if (rawState && typeof rawState === 'object' && !Array.isArray(rawState) && Object.keys(rawState).length > 0) {
    return rawState as ServerDatabaseState;
  }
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
  };
}

function cloneState(state: ServerDatabaseState): ServerDatabaseState {
  return JSON.parse(JSON.stringify(state)) as ServerDatabaseState;
}

/**
 * Implementación de StateStore basada en archivo JSON atómico y seguro.
 * Preserva al 100% el comportamiento existente de carga, validación anticorrupción,
 * escrituras atómicas (temp + fsync + rename), respaldos previos verificados y restauración.
 */
export class JsonStateStore implements StateStore {
  private filePath: string | null;
  private inMemory: boolean;
  private isProduction: boolean;
  private skipDemoSeed: boolean;
  private migrator: (rawState: any, isProduction: boolean, skipDemoSeed: boolean) => ServerDatabaseState;
  private state: ServerDatabaseState;
  private hasCreatedInitialBackup: boolean = false;
  /**
   * Último estado COMMITEADO en disco (Step 3G, ADR-3G-014b). Si la escritura falla,
   * la referencia mutable compartida con `server.ts` se restaura aquí: antes la
   * mutación seguía en memoria y disco y memoria quedaban incoherentes.
   */
  private lastCommittedState!: ServerDatabaseState;

  constructor(options: JsonStateStoreOptions = {}) {
    this.inMemory = Boolean(options.inMemory);
    this.filePath = this.inMemory ? null : (options.filePath ?? null);
    this.isProduction = Boolean(options.isProduction);
    this.skipDemoSeed = Boolean(options.skipDemoSeed);
    this.migrator = options.migrator ?? defaultStateMigrator;

    if (options.initialState) {
      this.state = options.initialState;
    } else if (this.inMemory || !this.filePath) {
      this.state = this.migrator({}, this.isProduction, this.skipDemoSeed);
    } else {
      // loadDatabaseState detiene el arranque inmediatamente arrojando DatabaseCorruptError
      // o DatabaseReadError si el archivo existe y está corrupto, truncado o no legible.
      this.state = loadDatabaseState(
        this.filePath,
        this.isProduction,
        this.skipDemoSeed,
        this.migrator
      );
    }

    // Asegurar estructura base requerida
    this.state.processedOperations = this.state.processedOperations || {};
    this.state.auditLog = this.state.auditLog || [];
    this.lastCommittedState = cloneState(this.state);
  }

  getState(): ServerDatabaseState {
    return this.state;
  }

  setState(newState: ServerDatabaseState): void {
    if (!newState || typeof newState !== 'object' || Array.isArray(newState)) {
      throw new Error('JsonStateStore: el nuevo estado debe ser un objeto válido.');
    }
    this.state = newState;
    this.state.processedOperations = this.state.processedOperations || {};
    this.state.auditLog = this.state.auditLog || [];
  }

  persist(options?: { isMigration?: boolean }): { backupPath: string | null } {
    if (this.inMemory || !this.filePath) {
      return { backupPath: null };
    }

    const rollbackState = cloneState(this.lastCommittedState);
    try {
      const result = persistDatabaseStateSafely(this.filePath, this.state, {
        isMigration: options?.isMigration,
        hasCreatedInitialBackup: this.hasCreatedInitialBackup,
      });

      if (result.backupPath) {
        this.hasCreatedInitialBackup = true;
      }
      this.lastCommittedState = cloneState(this.state);
      return result;
    } catch (error) {
      /*
       * La escritura falló: el archivo sigue siendo el último estado confirmado. La
       * memoria debe volver a él para que la API no presente como durable algo que
       * nunca llegó al disco.
       */
      for (const key of Object.keys(this.state as any)) {
        delete (this.state as any)[key];
      }
      Object.assign(this.state as any, rollbackState);
      throw error;
    }
  }

  createBackup(): string | null {
    if (this.inMemory || !this.filePath) {
      return null;
    }
    return createDatabaseBackup(this.filePath);
  }

  restoreBackup(backupPath: string): boolean {
    if (this.inMemory || !this.filePath) {
      return false;
    }
    const restored = restoreDatabaseFromBackup(backupPath, this.filePath);
    if (restored) {
      this.state = loadDatabaseState(
        this.filePath,
        this.isProduction,
        this.skipDemoSeed,
        this.migrator
      );
      this.state.processedOperations = this.state.processedOperations || {};
      this.state.auditLog = this.state.auditLog || [];
      this.lastCommittedState = cloneState(this.state);
    }
    return restored;
  }

  getFilePath(): string | null {
    return this.filePath;
  }

  isInMemory(): boolean {
    return Boolean(this.inMemory || !this.filePath);
  }

  close(): void {
    // Para JSON no hay descriptores persistentes que cerrar
  }
}
