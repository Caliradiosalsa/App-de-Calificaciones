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
  isValidIsoDateString,
} from './persistence.ts';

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
 * Determina si un registro de calificación corresponde a la ruta histórica (por criterio).
 * En versiones anteriores de DanzaJuez, las notas se persistían por criterio individual con
 * `criterionId` (o `criterion_id`), a diferencia del contrato actual consolidado `ScoreSubmission`.
 */
export function isHistoricalScoreRecord(score: any): boolean {
  if (!score || typeof score !== 'object') return false;
  return 'criterionId' in score || 'criterion_id' in score;
}

/**
 * Valida un registro de calificación histórica (Ruta B - Registros Históricos).
 */
export function validateHistoricalScoreRecord(s: any): {
  id: string;
  dancerId: string;
  judgeId: string;
  criterionId: string;
  score: number;
} {
  const missing: string[] = [];
  if (!s || typeof s !== 'object') {
    throw new Error(`Registro histórico de calificación no es un objeto válido: ${JSON.stringify(s)}`);
  }
  if (!s.id || typeof s.id !== 'string' || s.id.trim().length === 0) missing.push('id');
  const dancerId = s.dancerId || s.dancer_id;
  if (!dancerId || typeof dancerId !== 'string' || dancerId.trim().length === 0) missing.push('dancerId');
  const judgeId = s.judgeId || s.judge_id;
  if (!judgeId || typeof judgeId !== 'string' || judgeId.trim().length === 0) missing.push('judgeId');
  const criterionId = s.criterionId || s.criterion_id;
  if (!criterionId || typeof criterionId !== 'string' || criterionId.trim().length === 0) missing.push('criterionId');
  if (s.score === undefined || typeof s.score !== 'number' || !Number.isFinite(s.score)) missing.push('score');

  if (missing.length > 0) {
    throw new Error(
      `Registro histórico de calificación inválido: faltan campos obligatorios (${missing.join(', ')}) en ${JSON.stringify(s)}`
    );
  }

  return {
    id: String(s.id),
    dancerId: String(dancerId),
    judgeId: String(judgeId),
    criterionId: String(criterionId),
    score: Number(s.score),
  };
}

/**
 * Valida un registro de calificación actual según el contrato de dominio ScoreSubmission (Ruta A).
 */
export function validateScoreSubmission(s: any): {
  id: string;
  dancerId: string;
  judgeId: string;
  judgeName: string;
  criteriaScores: Record<string, number>;
  penalty: number;
  totalCriteria: number;
  finalScore: number;
  timestamp: string;
  confirmed: boolean;
  revision: number | null;
} {
  const missing: string[] = [];
  if (!s || typeof s !== 'object') {
    throw new Error(`Calificación ScoreSubmission no es un objeto válido: ${JSON.stringify(s)}`);
  }
  if (!s.id || typeof s.id !== 'string' || s.id.trim().length === 0) missing.push('id');
  if (!s.dancerId || typeof s.dancerId !== 'string' || s.dancerId.trim().length === 0) missing.push('dancerId');
  if (!s.judgeId || typeof s.judgeId !== 'string' || s.judgeId.trim().length === 0) missing.push('judgeId');
  if (!s.judgeName || typeof s.judgeName !== 'string' || s.judgeName.trim().length === 0) missing.push('judgeName');

  if (!s.criteriaScores || typeof s.criteriaScores !== 'object' || Array.isArray(s.criteriaScores)) {
    missing.push('criteriaScores');
  } else {
    for (const [cId, val] of Object.entries(s.criteriaScores)) {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        missing.push(`criteriaScores[${cId}] (debe ser número finito)`);
      }
    }
  }

  if (s.penalty === undefined || typeof s.penalty !== 'number' || !Number.isFinite(s.penalty) || s.penalty < 0) {
    missing.push('penalty (debe ser número finito >= 0)');
  }
  if (s.totalCriteria === undefined || typeof s.totalCriteria !== 'number' || !Number.isFinite(s.totalCriteria)) {
    missing.push('totalCriteria (debe ser número finito)');
  }
  if (s.finalScore === undefined || typeof s.finalScore !== 'number' || !Number.isFinite(s.finalScore)) {
    missing.push('finalScore (debe ser número finito)');
  }
  if (!s.timestamp || typeof s.timestamp !== 'string' || !isValidIsoDateString(s.timestamp)) {
    missing.push('timestamp (debe ser una fecha ISO válida)');
  }
  if (typeof s.confirmed !== 'boolean') {
    missing.push('confirmed (debe ser booleano)');
  }

  if (s.revision !== undefined) {
    if (typeof s.revision !== 'number' || !Number.isFinite(s.revision)) {
      missing.push('revision (si está presente debe ser número finito)');
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Calificación ScoreSubmission inválida: faltan campos obligatorios (${missing.join(', ')}) en ${JSON.stringify(s)}`
    );
  }

  const revision = s.revision !== undefined ? Number(s.revision) : null;

  return {
    id: String(s.id),
    dancerId: String(s.dancerId),
    judgeId: String(s.judgeId),
    judgeName: String(s.judgeName),
    criteriaScores: s.criteriaScores,
    penalty: Number(s.penalty),
    totalCriteria: Number(s.totalCriteria),
    finalScore: Number(s.finalScore),
    timestamp: String(s.timestamp),
    confirmed: s.confirmed,
    revision,
  };
}

/**
 * Migra un archivo JSON de base de datos a SQLite de manera atómica y verificada.
 * Carga DatabaseSync de forma diferida sin penalizar entornos donde SQLite no esté disponible.
 */
export function migrateJsonToSqlite(
  jsonPath: string,
  sqlitePath: string,
  options?: MigrateSqliteOptions
): { backupPath: string; sqlitePath: string; tableCounts: Record<string, number> } {
  if (!fs.existsSync(jsonPath)) {
    throw new Error(`El archivo JSON de origen no existe: ${jsonPath}`);
  }

  // Verificar sintaxis y legibilidad del JSON de origen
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

  // 1. Crear respaldo verificado previo a la migración
  const backupPath = createDatabaseBackup(jsonPath);
  if (!backupPath) {
    throw new Error(`No se pudo crear el respaldo verificado previo a la migración SQLite para "${jsonPath}".`);
  }

  // 2. Ejecutar migración utilizando un archivo SQLite temporal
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

    // Inicializar Esquema
    db.exec(`
      CREATE TABLE IF NOT EXISTS _metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        judge_index INTEGER,
        password_hash TEXT,
        insertion_order INTEGER NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category_order INTEGER,
        insertion_order INTEGER NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS criteria (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        criterion_order INTEGER,
        active INTEGER,
        insertion_order INTEGER NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dancers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        bib_number TEXT,
        category_id TEXT,
        modality_id TEXT,
        insertion_order INTEGER NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scores (
        id TEXT PRIMARY KEY,
        dancer_id TEXT NOT NULL,
        judge_id TEXT NOT NULL,
        total_criteria REAL,
        penalty REAL,
        final_score REAL,
        revision INTEGER,
        insertion_order INTEGER NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS podium_votes (
        id TEXT PRIMARY KEY,
        round_key TEXT NOT NULL,
        judge_id TEXT NOT NULL,
        approved INTEGER NOT NULL,
        insertion_order INTEGER NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS debate_messages (
        id TEXT PRIMARY KEY,
        round_key TEXT,
        user_id TEXT NOT NULL,
        user_role TEXT,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL,
        insertion_order INTEGER NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS judge_active_dancers (
        judge_id TEXT PRIMARY KEY,
        dancer_id TEXT NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dismissed_debate_vote_ids (
        vote_id TEXT PRIMARY KEY,
        insertion_order INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tie_resolutions (
        id TEXT PRIMARY KEY,
        round_id TEXT,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS processed_operations (
        idempotency_key TEXT PRIMARY KEY,
        operation_type TEXT NOT NULL,
        user_id TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        action TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT,
        user_role TEXT,
        details TEXT NOT NULL,
        participant_id TEXT,
        round_id TEXT,
        competition_id TEXT,
        edition_id TEXT,
        insertion_order INTEGER NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_users_order ON users (insertion_order);
      CREATE INDEX IF NOT EXISTS idx_categories_order ON categories (insertion_order);
      CREATE INDEX IF NOT EXISTS idx_criteria_order ON criteria (insertion_order);
      CREATE INDEX IF NOT EXISTS idx_dancers_order ON dancers (insertion_order);
      CREATE INDEX IF NOT EXISTS idx_scores_order ON scores (insertion_order);
      CREATE INDEX IF NOT EXISTS idx_scores_dancer ON scores (dancer_id);
      CREATE INDEX IF NOT EXISTS idx_scores_judge ON scores (judge_id);
      CREATE INDEX IF NOT EXISTS idx_podium_votes_order ON podium_votes (insertion_order);
      CREATE INDEX IF NOT EXISTS idx_podium_votes_round ON podium_votes (round_key);
      CREATE INDEX IF NOT EXISTS idx_debate_messages_order ON debate_messages (insertion_order);
      CREATE INDEX IF NOT EXISTS idx_debate_messages_round ON debate_messages (round_key);
      CREATE INDEX IF NOT EXISTS idx_dismissed_votes_order ON dismissed_debate_vote_ids (insertion_order);
      CREATE INDEX IF NOT EXISTS idx_audit_log_order ON audit_log (insertion_order);
      CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log (timestamp);
      CREATE INDEX IF NOT EXISTS idx_audit_log_action ON audit_log (action);
      CREATE INDEX IF NOT EXISTS idx_audit_log_participant ON audit_log (participant_id);
      CREATE INDEX IF NOT EXISTS idx_processed_ops_user ON processed_operations (user_id);
    `);

    // Inserción en transacción inmediata
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    inTransaction = true;

    // Metadatos
    const insertMeta = db.prepare('INSERT INTO _metadata (key, value) VALUES (?, ?)');
    insertMeta.run('version', String(sourceState.version || 1));
    insertMeta.run('migrated_at', new Date().toISOString());
    insertMeta.run('source_hash', computeFileHash(jsonPath));
    if (sourceState.competition !== undefined) {
      insertMeta.run('competition', JSON.stringify(sourceState.competition));
      insertMeta.run('has_competition', '1');
    }
    if (sourceState.processedOperations !== undefined) {
      insertMeta.run('processed_operations', JSON.stringify(sourceState.processedOperations));
      insertMeta.run('has_processed_operations', '1');
    }
    if (sourceState.judgeActiveDancers !== undefined) {
      insertMeta.run('has_judge_active_dancers', '1');
    }
    if (sourceState.dismissedDebateVoteIds !== undefined) {
      insertMeta.run('has_dismissed_debate_vote_ids', '1');
    }
    if (sourceState.tieResolutions !== undefined) {
      insertMeta.run('has_tie_resolutions', '1');
    }
    if (sourceState.auditLog !== undefined) {
      insertMeta.run('has_audit_log', '1');
    }

    // Usuarios
    if (Array.isArray(sourceState.users)) {
      const insertUser = db.prepare(
        'INSERT INTO users (id, username, name, role, judge_index, password_hash, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (let i = 0; i < sourceState.users.length; i++) {
        const u = sourceState.users[i];
        if (!u || typeof u !== 'object' || !u.id || typeof u.username !== 'string' || u.username.trim().length === 0) {
          throw new Error(`Usuario inválido sin id o username: ${JSON.stringify(u)}`);
        }
        if (typeof u.name !== 'string' || typeof u.role !== 'string') {
          throw new Error(`Usuario inválido: faltan campos requeridos (name, role) en ${JSON.stringify(u)}`);
        }
        const judgeIndex = u.judgeIndex !== undefined && Number.isFinite(u.judgeIndex) ? Number(u.judgeIndex) : null;
        const passwordHash = u.passwordHash !== undefined ? String(u.passwordHash) : null;
        insertUser.run(
          u.id,
          u.username,
          u.name,
          u.role,
          judgeIndex,
          passwordHash,
          i,
          JSON.stringify(u)
        );
      }
    }

    // Categorías
    if (Array.isArray(sourceState.categories)) {
      const insertCategory = db.prepare(
        'INSERT INTO categories (id, name, category_order, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?)'
      );
      for (let i = 0; i < sourceState.categories.length; i++) {
        const c = sourceState.categories[i];
        if (!c || typeof c !== 'object' || !c.id || typeof c.name !== 'string' || c.name.trim().length === 0) {
          throw new Error(`Categoría inválida: faltan campos requeridos en ${JSON.stringify(c)}`);
        }
        const categoryOrder = c.order !== undefined && Number.isFinite(c.order) ? Number(c.order) : null;
        insertCategory.run(c.id, c.name, categoryOrder, i, JSON.stringify(c));
      }
    }

    // Criterios
    if (Array.isArray(sourceState.criteria)) {
      const insertCriterion = db.prepare(
        'INSERT INTO criteria (id, name, criterion_order, active, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (let i = 0; i < sourceState.criteria.length; i++) {
        const cr = sourceState.criteria[i];
        if (!cr || typeof cr !== 'object' || !cr.id || typeof cr.name !== 'string' || cr.name.trim().length === 0) {
          throw new Error(`Criterio inválido: faltan campos requeridos en ${JSON.stringify(cr)}`);
        }
        const orderVal = cr.order !== undefined && Number.isFinite(cr.order) ? Number(cr.order) : null;
        const activeVal = typeof cr.active === 'boolean' ? (cr.active ? 1 : 0) : null;
        insertCriterion.run(cr.id, cr.name, orderVal, activeVal, i, JSON.stringify(cr));
      }
    }

    // Participantes
    if (Array.isArray(sourceState.dancers)) {
      const insertDancer = db.prepare(
        'INSERT INTO dancers (id, name, bib_number, category_id, modality_id, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (let i = 0; i < sourceState.dancers.length; i++) {
        const d = sourceState.dancers[i];
        if (!d || typeof d !== 'object' || !d.id || typeof d.name !== 'string' || d.name.trim().length === 0) {
          throw new Error(`Participante inválido: faltan campos requeridos en ${JSON.stringify(d)}`);
        }
        const bibNumber = d.bibNumber !== undefined
          ? String(d.bibNumber)
          : (d.number !== undefined ? String(d.number) : null);
        const categoryId = d.categoryId !== undefined ? String(d.categoryId) : null;
        const modalityId = d.modalityId !== undefined ? String(d.modalityId) : null;
        insertDancer.run(
          d.id,
          d.name,
          bibNumber,
          categoryId,
          modalityId,
          i,
          JSON.stringify(d)
        );
      }
    }

    // Calificaciones
    if (Array.isArray(sourceState.scores)) {
      const insertScore = db.prepare(
        'INSERT INTO scores (id, dancer_id, judge_id, total_criteria, penalty, final_score, revision, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (let i = 0; i < sourceState.scores.length; i++) {
        const s = sourceState.scores[i];

        if (isHistoricalScoreRecord(s)) {
          const historical = validateHistoricalScoreRecord(s);
          insertScore.run(
            historical.id,
            historical.dancerId,
            historical.judgeId,
            null,
            null,
            historical.score,
            null,
            i,
            JSON.stringify(s)
          );
        } else {
          const valid = validateScoreSubmission(s);
          insertScore.run(
            valid.id,
            valid.dancerId,
            valid.judgeId,
            valid.totalCriteria,
            valid.penalty,
            valid.finalScore,
            valid.revision,
            i,
            JSON.stringify(s)
          );
        }
      }
    }

    // Hook de prueba
    if (options?._testSimulateFailureAtStep === 'during_insert') {
      throw new Error('Fallo simulado durante inserción en migración SQLite');
    }

    // Votos de podio
    if (Array.isArray(sourceState.podiumVotes)) {
      const insertVote = db.prepare(
        'INSERT INTO podium_votes (id, round_key, judge_id, approved, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (let i = 0; i < sourceState.podiumVotes.length; i++) {
        const v = sourceState.podiumVotes[i];
        if (!v || typeof v !== 'object' || !v.id || !v.judgeId) {
          throw new Error(`Voto de podio inválido sin id o judgeId: ${JSON.stringify(v)}`);
        }
        const roundKey = v.roundKey || (v as any).round_key || (v as any).dancerId;
        if (!roundKey || typeof roundKey !== 'string') {
          throw new Error(`Voto de podio inválido sin roundKey: ${JSON.stringify(v)}`);
        }
        if (typeof v.approved !== 'boolean') {
          throw new Error(`Voto de podio inválido sin booleano approved: ${JSON.stringify(v)}`);
        }
        insertVote.run(v.id, roundKey, v.judgeId, v.approved ? 1 : 0, i, JSON.stringify(v));
      }
    }

    // Mensajes de debate
    if (Array.isArray(sourceState.debateMessages)) {
      const insertMsg = db.prepare(
        'INSERT INTO debate_messages (id, round_key, user_id, user_role, message, created_at, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (let i = 0; i < sourceState.debateMessages.length; i++) {
        const m = sourceState.debateMessages[i];
        if (!m || typeof m !== 'object' || !m.id || typeof m.message !== 'string') {
          throw new Error(`Mensaje de debate inválido sin id o message: ${JSON.stringify(m)}`);
        }
        const userId = m.userId || (m as any).senderId;
        if (!userId || typeof userId !== 'string') {
          throw new Error(`Mensaje de debate inválido sin userId: ${JSON.stringify(m)}`);
        }
        const createdAt = m.timestamp || (m as any).createdAt;
        if (!createdAt || typeof createdAt !== 'string') {
          throw new Error(`Mensaje de debate inválido sin timestamp/createdAt: ${JSON.stringify(m)}`);
        }
        const roundKey = m.roundKey !== undefined ? String(m.roundKey) : null;
        const userRole = m.userRole !== undefined ? String(m.userRole) : null;
        insertMsg.run(
          m.id,
          roundKey,
          userId,
          userRole,
          m.message,
          createdAt,
          i,
          JSON.stringify(m)
        );
      }
    }

    // Presencia activa de jurados
    if (sourceState.judgeActiveDancers && typeof sourceState.judgeActiveDancers === 'object') {
      const insertJudgeDancer = db.prepare(
        'INSERT INTO judge_active_dancers (judge_id, dancer_id, raw_json) VALUES (?, ?, ?)'
      );
      for (const [judgeId, presence] of Object.entries(sourceState.judgeActiveDancers)) {
        if (!presence || typeof presence !== 'object') {
          throw new Error(`Presencia de juez inválida para juez ${judgeId}`);
        }
        const dancerId = (presence as any).dancerId;
        if (!dancerId) {
          throw new Error(`Presencia de juez inválida sin dancerId para juez ${judgeId}`);
        }
        insertJudgeDancer.run(judgeId, String(dancerId), JSON.stringify(presence));
      }
    }

    // Alertas de debate descartadas
    if (Array.isArray(sourceState.dismissedDebateVoteIds)) {
      const insertDismissed = db.prepare(
        'INSERT INTO dismissed_debate_vote_ids (vote_id, insertion_order) VALUES (?, ?)'
      );
      for (let i = 0; i < sourceState.dismissedDebateVoteIds.length; i++) {
        const id = sourceState.dismissedDebateVoteIds[i];
        if (typeof id !== 'string' || id.trim().length === 0) {
          throw new Error(`ID de alerta descartada inválido: ${JSON.stringify(id)}`);
        }
        insertDismissed.run(id, i);
      }
    }

    // Resoluciones de empate
    if (sourceState.tieResolutions && typeof sourceState.tieResolutions === 'object') {
      const insertTie = db.prepare(
        'INSERT INTO tie_resolutions (id, round_id, raw_json) VALUES (?, ?, ?)'
      );
      for (const [id, resObj] of Object.entries(sourceState.tieResolutions)) {
        if (!resObj || typeof resObj !== 'object') {
          throw new Error(`Resolución de empate inválida para clave ${id}`);
        }
        const roundId = (resObj as any)?.roundId || null;
        insertTie.run(id, roundId, JSON.stringify(resObj));
      }
    }

    // processedOperations (idempotencia)
    if (sourceState.processedOperations && typeof sourceState.processedOperations === 'object') {
      const insertProcessedOp = db.prepare(
        'INSERT INTO processed_operations (idempotency_key, operation_type, user_id, status_code, created_at, raw_json) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const [key, op] of Object.entries(sourceState.processedOperations)) {
        if (!op || typeof op !== 'object') {
          throw new Error(`Operación procesada inválida para clave ${key}`);
        }
        const opRecord = op as any;
        if (!opRecord.operationType || !opRecord.userId || opRecord.statusCode === undefined || !opRecord.createdAt) {
          throw new Error(`Operación procesada inválida: campos requeridos faltantes en ${JSON.stringify(op)}`);
        }
        insertProcessedOp.run(
          key,
          String(opRecord.operationType),
          String(opRecord.userId),
          Number(opRecord.statusCode),
          String(opRecord.createdAt),
          JSON.stringify(op)
        );
      }
    }

    // auditLog (trazabilidad oficial append-only)
    if (Array.isArray(sourceState.auditLog)) {
      const insertAudit = db.prepare(
        'INSERT INTO audit_log (id, timestamp, action, user_id, user_name, user_role, details, participant_id, round_id, competition_id, edition_id, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (let i = 0; i < sourceState.auditLog.length; i++) {
        const entry = sourceState.auditLog[i];
        if (
          !entry ||
          typeof entry !== 'object' ||
          !entry.id ||
          !entry.timestamp ||
          !entry.action ||
          !entry.userId ||
          typeof entry.details !== 'string'
        ) {
          throw new Error(`Entrada de auditoría inválida: campos requeridos faltantes en ${JSON.stringify(entry)}`);
        }
        const participantId = entry.participantId !== undefined ? String(entry.participantId) : null;
        const roundId = entry.roundId !== undefined ? String(entry.roundId) : null;
        const competitionId = entry.competitionId !== undefined ? String(entry.competitionId) : null;
        const editionId = entry.editionId !== undefined ? String(entry.editionId) : null;
        const userName = entry.userName !== undefined ? String(entry.userName) : null;
        const userRole = entry.userRole !== undefined ? String(entry.userRole) : null;

        insertAudit.run(
          entry.id,
          String(entry.timestamp),
          String(entry.action),
          String(entry.userId),
          userName,
          userRole,
          entry.details,
          participantId,
          roundId,
          competitionId,
          editionId,
          i,
          JSON.stringify(entry)
        );
      }
    }

    if (options?._testSimulateFailureAtStep === 'before_commit') {
      throw new Error('Fallo simulado antes de COMMIT en migración SQLite');
    }

    db.exec('COMMIT;');
    inTransaction = false;

    // 3. Verificar integridad
    const integrityRows = db.prepare('PRAGMA integrity_check;').all() as any[];
    const integrityCheck = integrityRows[0]?.integrity_check;
    if (integrityCheck !== 'ok') {
      throw new Error(`Fallo de integridad en SQLite migrado: ${integrityCheck}`);
    }

    // Conteo de filas
    const tableCounts: Record<string, number> = {};
    const tables = [
      'users',
      'categories',
      'criteria',
      'dancers',
      'scores',
      'podium_votes',
      'debate_messages',
      'judge_active_dancers',
      'dismissed_debate_vote_ids',
      'tie_resolutions',
      'processed_operations',
      'audit_log',
    ];
    for (const tbl of tables) {
      const countRow = db.prepare(`SELECT COUNT(*) as count FROM ${tbl}`).get() as any;
      tableCounts[tbl] = Number(countRow?.count ?? 0);
    }

    const expectedCounts: Record<string, number> = {
      users: Array.isArray(sourceState.users) ? sourceState.users.length : 0,
      categories: Array.isArray(sourceState.categories) ? sourceState.categories.length : 0,
      criteria: Array.isArray(sourceState.criteria) ? sourceState.criteria.length : 0,
      dancers: Array.isArray(sourceState.dancers) ? sourceState.dancers.length : 0,
      scores: Array.isArray(sourceState.scores) ? sourceState.scores.length : 0,
      podium_votes: Array.isArray(sourceState.podiumVotes) ? sourceState.podiumVotes.length : 0,
      debate_messages: Array.isArray(sourceState.debateMessages) ? sourceState.debateMessages.length : 0,
      judge_active_dancers: sourceState.judgeActiveDancers && typeof sourceState.judgeActiveDancers === 'object'
        ? Object.keys(sourceState.judgeActiveDancers).length
        : 0,
      dismissed_debate_vote_ids: Array.isArray(sourceState.dismissedDebateVoteIds)
        ? sourceState.dismissedDebateVoteIds.length
        : 0,
      tie_resolutions: sourceState.tieResolutions && typeof sourceState.tieResolutions === 'object'
        ? Object.keys(sourceState.tieResolutions).length
        : 0,
      processed_operations: sourceState.processedOperations && typeof sourceState.processedOperations === 'object'
        ? Object.keys(sourceState.processedOperations).length
        : 0,
      audit_log: Array.isArray(sourceState.auditLog) ? sourceState.auditLog.length : 0,
    };

    for (const [tbl, expected] of Object.entries(expectedCounts)) {
      if (tableCounts[tbl] !== expected) {
        throw new Error(
          `Discrepancia en migración de tabla "${tbl}": esperado ${expected} filas vs ${tableCounts[tbl]} insertadas`
        );
      }
    }

    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    db.close();
    db = null;

    fs.renameSync(tempSqlitePath, sqlitePath);

    return { backupPath, sqlitePath, tableCounts };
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
    for (const p of [tempSqlitePath, `${tempSqlitePath}-wal`, `${tempSqlitePath}-shm`]) {
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {}
      }
    }
    throw err;
  }
}

/**
 * Valida la integridad y las tablas de una base de datos SQLite existente.
 */
export function verifySqliteDatabase(sqlitePath: string): { ok: boolean; integrityCheck: string; tableCounts: Record<string, number> } {
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`El archivo SQLite no existe: ${sqlitePath}`);
  }
  const DatabaseSync = getDatabaseSync();
  const db = new DatabaseSync(sqlitePath);
  try {
    const integrityRows = db.prepare('PRAGMA integrity_check;').all() as any[];
    const integrityCheck = String(integrityRows[0]?.integrity_check || 'unknown');
    const tableCounts: Record<string, number> = {};
    const tables = [
      'users',
      'categories',
      'criteria',
      'dancers',
      'scores',
      'podium_votes',
      'debate_messages',
      'judge_active_dancers',
      'dismissed_debate_vote_ids',
      'tie_resolutions',
      'processed_operations',
      'audit_log',
    ];
    for (const tbl of tables) {
      try {
        const row = db.prepare(`SELECT COUNT(*) as count FROM ${tbl}`).get() as any;
        tableCounts[tbl] = Number(row?.count ?? 0);
      } catch {
        tableCounts[tbl] = -1;
      }
    }
    return {
      ok: integrityCheck === 'ok',
      integrityCheck,
      tableCounts,
    };
  } finally {
    db.close();
  }
}

/**
 * Exporta una base de datos SQLite de vuelta a un objeto ServerDatabaseState.
 * Preserva el orden ordinal exacto de los arreglos mediante insertion_order.
 */
export function exportSqliteToJson(sqlitePath: string, targetJsonPath?: string): ServerDatabaseState {
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`El archivo SQLite no existe: ${sqlitePath}`);
  }
  const DatabaseSync = getDatabaseSync();
  const db = new DatabaseSync(sqlitePath);
  try {
    // Runtime SqliteStateStore databases keep the exact authoritative server
    // snapshot in a versioned row. Prefer it over any relational migration
    // tables that may coexist as legacy import data.
    const snapshotTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'state_snapshot'")
      .get();
    if (snapshotTable) {
      const snapshot = db
        .prepare('SELECT schema_version, state_json FROM state_snapshot WHERE id = 1')
        .get() as { schema_version: number; state_json: string } | undefined;
      if (snapshot) {
        if (snapshot.schema_version !== 1) {
          throw new Error(`Versión de snapshot SQLite no compatible: ${snapshot.schema_version}.`);
        }
        const state = JSON.parse(snapshot.state_json);
        if (!state || typeof state !== 'object' || Array.isArray(state)) {
          throw new Error('El snapshot SQLite no contiene un estado de servidor válido.');
        }
        if (targetJsonPath) {
          atomicWriteFileSync(targetJsonPath, JSON.stringify(state, null, 2));
        }
        return state as ServerDatabaseState;
      }
    }

    const metaRows = db.prepare('SELECT key, value FROM _metadata').all() as any[];
    const meta: Record<string, string> = {};
    for (const row of metaRows) {
      meta[row.key] = row.value;
    }

    const competition = meta.competition ? JSON.parse(meta.competition) : undefined;
    const version = meta.version ? parseInt(meta.version, 10) : 1;

    let userRows: any[] = [];
    try {
      userRows = db.prepare('SELECT raw_json FROM users ORDER BY insertion_order ASC').all() as any[];
    } catch {
      try {
        userRows = db.prepare('SELECT id, username, name, role, judge_index, password_hash, raw_json FROM users').all() as any[];
      } catch {
        userRows = db.prepare('SELECT id, username, name, role, judge_index, password_hash FROM users').all() as any[];
      }
    }
    const users = userRows.map((u) => {
      if (u.raw_json) {
        return JSON.parse(u.raw_json);
      }
      return {
        id: u.id,
        username: u.username,
        name: u.name,
        role: u.role,
        judgeIndex: u.judge_index ?? undefined,
        passwordHash: u.password_hash ?? undefined,
      };
    });

    let categoryRows: any[] = [];
    try {
      categoryRows = db.prepare('SELECT raw_json FROM categories ORDER BY insertion_order ASC').all() as any[];
    } catch {
      try {
        categoryRows = db.prepare('SELECT raw_json FROM categories ORDER BY category_order ASC').all() as any[];
      } catch {
        categoryRows = db.prepare('SELECT raw_json FROM categories').all() as any[];
      }
    }
    const categories = categoryRows.map((r) => JSON.parse(r.raw_json));

    let criteriaRows: any[] = [];
    try {
      criteriaRows = db.prepare('SELECT raw_json FROM criteria ORDER BY insertion_order ASC').all() as any[];
    } catch {
      criteriaRows = db.prepare('SELECT raw_json FROM criteria').all() as any[];
    }
    const criteria = criteriaRows.map((r) => JSON.parse(r.raw_json));

    let dancerRows: any[] = [];
    try {
      dancerRows = db.prepare('SELECT raw_json FROM dancers ORDER BY insertion_order ASC').all() as any[];
    } catch {
      dancerRows = db.prepare('SELECT raw_json FROM dancers').all() as any[];
    }
    const dancers = dancerRows.map((r) => JSON.parse(r.raw_json));

    let scoreRows: any[] = [];
    try {
      scoreRows = db.prepare('SELECT raw_json FROM scores ORDER BY insertion_order ASC').all() as any[];
    } catch {
      scoreRows = db.prepare('SELECT raw_json FROM scores').all() as any[];
    }
    const scores = scoreRows.map((r) => JSON.parse(r.raw_json));

    let voteRows: any[] = [];
    try {
      voteRows = db.prepare('SELECT raw_json FROM podium_votes ORDER BY insertion_order ASC').all() as any[];
    } catch {
      voteRows = db.prepare('SELECT raw_json FROM podium_votes').all() as any[];
    }
    const podiumVotes = voteRows.map((r) => JSON.parse(r.raw_json));

    let msgRows: any[] = [];
    try {
      msgRows = db.prepare('SELECT raw_json FROM debate_messages ORDER BY insertion_order ASC').all() as any[];
    } catch {
      msgRows = db.prepare('SELECT raw_json FROM debate_messages').all() as any[];
    }
    const debateMessages = msgRows.map((r) => JSON.parse(r.raw_json));

    let judgeActiveDancers: Record<string, any> | undefined = undefined;
    if (meta.has_judge_active_dancers === '1') {
      judgeActiveDancers = {};
    }
    try {
      const jadRows = db.prepare('SELECT judge_id, raw_json FROM judge_active_dancers').all() as any[];
      if (jadRows.length > 0 || meta.has_judge_active_dancers === '1') {
        judgeActiveDancers = {};
        for (const r of jadRows) {
          judgeActiveDancers[r.judge_id] = JSON.parse(r.raw_json);
        }
      }
    } catch {}

    let dismissedDebateVoteIds: string[] | undefined = undefined;
    if (meta.has_dismissed_debate_vote_ids === '1') {
      dismissedDebateVoteIds = [];
    }
    try {
      let dismissedRows: any[] = [];
      try {
        dismissedRows = db.prepare('SELECT vote_id FROM dismissed_debate_vote_ids ORDER BY insertion_order ASC').all() as any[];
      } catch {
        dismissedRows = db.prepare('SELECT vote_id FROM dismissed_debate_vote_ids').all() as any[];
      }
      if (dismissedRows.length > 0 || meta.has_dismissed_debate_vote_ids === '1') {
        dismissedDebateVoteIds = dismissedRows.map((r) => r.vote_id);
      }
    } catch {}

    let tieResolutions: Record<string, any> | undefined = undefined;
    if (meta.has_tie_resolutions === '1') {
      tieResolutions = {};
    }
    try {
      const tieRows = db.prepare('SELECT id, raw_json FROM tie_resolutions').all() as any[];
      if (tieRows.length > 0 || meta.has_tie_resolutions === '1') {
        tieResolutions = {};
        for (const r of tieRows) {
          tieResolutions[r.id] = JSON.parse(r.raw_json);
        }
      }
    } catch {}

    let processedOperations: Record<string, any> | undefined = undefined;
    if (meta.has_processed_operations === '1') {
      processedOperations = {};
    }
    try {
      const opRows = db.prepare('SELECT idempotency_key, raw_json FROM processed_operations').all() as any[];
      if (opRows.length > 0 || meta.has_processed_operations === '1') {
        processedOperations = {};
        for (const r of opRows) {
          processedOperations[r.idempotency_key] = JSON.parse(r.raw_json);
        }
      } else if (meta.processed_operations) {
        processedOperations = JSON.parse(meta.processed_operations);
      }
    } catch {
      if (meta.processed_operations) {
        processedOperations = JSON.parse(meta.processed_operations);
      }
    }

    let auditLog: any[] | undefined = undefined;
    if (meta.has_audit_log === '1') {
      auditLog = [];
    }
    try {
      let auditRows: any[] = [];
      try {
        auditRows = db.prepare('SELECT raw_json FROM audit_log ORDER BY insertion_order ASC').all() as any[];
      } catch {
        auditRows = db.prepare('SELECT raw_json FROM audit_log ORDER BY timestamp ASC, id ASC').all() as any[];
      }
      if (auditRows.length > 0 || meta.has_audit_log === '1') {
        auditLog = auditRows.map((r) => JSON.parse(r.raw_json));
      }
    } catch {
      if (meta.has_audit_log === '1') {
        auditLog = [];
      }
    }

    const state: any = {
      version,
      users,
      categories,
      criteria,
      dancers,
      scores,
      podiumVotes,
      debateMessages,
    };
    if (competition !== undefined) state.competition = competition;
    if (judgeActiveDancers !== undefined) state.judgeActiveDancers = judgeActiveDancers;
    if (dismissedDebateVoteIds !== undefined) state.dismissedDebateVoteIds = dismissedDebateVoteIds;
    if (tieResolutions !== undefined) state.tieResolutions = tieResolutions;
    if (processedOperations !== undefined) state.processedOperations = processedOperations;
    if (auditLog !== undefined) state.auditLog = auditLog;

    if (targetJsonPath) {
      atomicWriteFileSync(targetJsonPath, JSON.stringify(state, null, 2));
    }

    return state;
  } finally {
    db.close();
  }
}
