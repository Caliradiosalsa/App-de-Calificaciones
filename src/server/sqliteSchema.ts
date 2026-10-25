/**
 * Step 3G — WS-B: esquema de proyección relacional de SQLite (ADR-3G-003/005/006).
 *
 * Reglas no negociables (contrato §9.3):
 * 1. El blob canónico (`state_snapshot`) es la ÚNICA autoridad dentro de SQLite.
 * 2. Las tablas relacionales son una PROYECCIÓN DERIVADA: se regeneran completas y
 *    nunca se leen para decidir el estado.
 * 3. Toda clave del estado debe estar representada. Una clave desconocida falla
 *    cerrado (`unsupported_state_key`); una clave conocida sin representación falla
 *    cerrado también (`sqlite_projection_unmapped_key`).
 *
 * Este módulo no abre conexiones: recibe un `db` ya abierto, de modo que la
 * migración y el `persist()` de runtime pueden escribir blob + proyección en la
 * MISMA transacción sin duplicar el esquema.
 */

/**
 * Las 26 claves del estado de servidor (`server.ts`, `migrateState`).
 * La lista es exhaustiva y permanente: cualquier clave futura obliga a decidir su
 * representación aquí o a fallar cerrado. Nunca se descarta en silencio.
 */
import { isValidIsoDateString } from './dateValidation.ts';
import { normalizeTieResolutionRecord } from '../services/tieResolutionIntegrity.ts';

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
    throw new Error('Registro histórico de calificación no es un objeto válido: ' + JSON.stringify(s));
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
      'Registro histórico de calificación inválido: faltan campos obligatorios (' +
        missing.join(', ') +
        ') en ' +
        JSON.stringify(s)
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
    throw new Error('Calificación ScoreSubmission no es un objeto válido: ' + JSON.stringify(s));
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
        missing.push('criteriaScores[' + cId + '] (debe ser número finito)');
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
  if (s.revision !== undefined && (typeof s.revision !== 'number' || !Number.isFinite(s.revision))) {
    missing.push('revision (si está presente debe ser número finito)');
  }

  if (missing.length > 0) {
    throw new Error(
      'Calificación ScoreSubmission inválida: faltan campos obligatorios (' +
        missing.join(', ') +
        ') en ' +
        JSON.stringify(s)
    );
  }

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
    revision: s.revision !== undefined ? Number(s.revision) : null,
  };
}

export const SUPPORTED_STATE_KEYS = [
  'competition',
  'users',
  'categories',
  'criteria',
  'dancers',
  'scores',
  'podiumVotes',
  'debateMessages',
  'judgeActiveDancers',
  'dismissedDebateVoteIds',
  'tieResolutions',
  'processedOperations',
  'auditLog',
  'scoreReviewRequests',
  'version',
  'schemaVersion',
  'competitions',
  'editions',
  'rulesets',
  'rulesetVersions',
  'rubrics',
  'penaltyDefinitions',
  'rounds',
  'roundSnapshots',
  'qualifications',
  'qualificationHistory',
] as const;

export type SupportedStateKey = (typeof SUPPORTED_STATE_KEYS)[number];

const SUPPORTED_STATE_KEY_SET: ReadonlySet<string> = new Set(SUPPORTED_STATE_KEYS);

/** Claves que la proyección relacional representa como tabla de arreglo `raw_json`. */
const ARRAY_TABLE_BY_KEY: Record<string, string> = {
  users: 'users',
  categories: 'categories',
  criteria: 'criteria',
  dancers: 'dancers',
  scores: 'scores',
  podiumVotes: 'podium_votes',
  debateMessages: 'debate_messages',
  auditLog: 'audit_log',
  scoreReviewRequests: 'score_review_requests',
  competitions: 'competitions',
  editions: 'editions',
  rulesets: 'rulesets',
  rulesetVersions: 'ruleset_versions',
  rubrics: 'rubrics',
  penaltyDefinitions: 'penalty_definitions',
  rounds: 'rounds',
};

/** Claves que la proyección representa como mapa (clave → raw_json). */
const MAP_TABLE_BY_KEY: Record<string, string> = {
  judgeActiveDancers: 'judge_active_dancers',
  tieResolutions: 'tie_resolutions',
  processedOperations: 'processed_operations',
  roundSnapshots: 'round_snapshots',
  qualifications: 'qualifications',
  qualificationHistory: 'qualification_history',
};

/** Claves escalares guardadas en `_metadata`. */
const SCALAR_KEYS = new Set(['version', 'schemaVersion', 'competition', 'dismissedDebateVoteIds']);

export type StateKeyKind = 'array' | 'map' | 'scalar' | 'string-list';

export interface StateLayoutEntry {
  key: string;
  kind: StateKeyKind;
}

export class UnsupportedStateKeyError extends Error {
  public readonly code = 'unsupported_state_key';
  constructor(public readonly stateKey: string) {
    super(
      `El estado contiene la clave no soportada "${stateKey}". La migración SQLite se cancela ` +
        'sin crear la base: una clave que el adaptador no representa se perdería en silencio.'
    );
    this.name = 'UnsupportedStateKeyError';
  }
}

export class UnsupportedSchemaVersionError extends Error {
  public readonly code = 'unsupported_schema_version';
  constructor(public readonly schemaVersion: unknown) {
    super(
      `Versión de esquema no soportada: ${JSON.stringify(schemaVersion)}. ` +
        'Se admiten schemaVersion ausente, 1, 2 o 3. La operación se cancela sin migrar.'
    );
    this.name = 'UnsupportedSchemaVersionError';
  }
}

export class SqliteTargetNotMigratableError extends Error {
  public readonly code = 'sqlite_target_not_migratable';
  constructor(public readonly targetPath: string, reason: string) {
    super(`El destino SQLite "${targetPath}" no es migrable: ${reason}`);
    this.name = 'SqliteTargetNotMigratableError';
  }
}

export class SqliteProjectionError extends Error {
  public readonly code = 'sqlite_projection_error';
  constructor(
    message: string,
    public readonly stateKey: string,
    public readonly entryId?: string
  ) {
    super(message);
    this.name = 'SqliteProjectionError';
  }
}

export class SqliteFidelityError extends Error {
  public readonly code = 'sqlite_projection_fidelity_failed';
  constructor(
    message: string,
    public readonly divergentPaths: string[]
  ) {
    super(message);
    this.name = 'SqliteFidelityError';
  }
}

export class SqliteExportVetoError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'export_veto_source_of_truth'
      | 'export_veto_unverified_source'
      | 'export_veto_backup_failed' = 'export_veto_source_of_truth'
  ) {
    super(message);
    this.name = 'SqliteExportVetoError';
  }
}

export class SqliteRuntimeSchemaError extends Error {
  public readonly code = 'sqlite_base_not_runtime_schema';
  constructor(message: string) {
    super(message);
    this.name = 'SqliteRuntimeSchemaError';
  }
}

/** Valida que el estado no contenga claves fuera de la whitelist permanente. */
export function assertSupportedStateKeys(state: any): void {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw new UnsupportedStateKeyError('<estado no es un objeto>');
  }
  for (const key of Object.keys(state)) {
    if (!SUPPORTED_STATE_KEY_SET.has(key)) {
      throw new UnsupportedStateKeyError(key);
    }
  }
}

/**
 * Guardián de `schemaVersion` en la ENTRADA (ADR-3G-005).
 * `ausente | 1 | 2 | 3` son válidos; cualquier otra cosa falla cerrado antes de
 * que `migrateStateV1ToV2` pueda re-sintetizar un estado V3 como V2.
 */
export function assertSupportedSchemaVersion(state: any): number | undefined {
  const version = state?.schemaVersion;
  if (version === undefined || version === null) return undefined;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new UnsupportedSchemaVersionError(version);
  }
  if (version < 1 || version > 3) {
    throw new UnsupportedSchemaVersionError(version);
  }
  return version;
}

function kindOfValue(key: string, value: unknown): StateKeyKind {
  if (key === 'dismissedDebateVoteIds') return 'string-list';
  if (SCALAR_KEYS.has(key)) return 'scalar';
  if (Array.isArray(value)) return 'array';
  if (value && typeof value === 'object') return 'map';
  // Una clave conocida con una forma inesperada no puede proyectarse fielmente.
  throw new SqliteProjectionError(
    `La clave "${key}" tiene una forma no representable (${value === null ? 'null' : typeof value}).`,
    key
  );
}

/** Describe el conjunto de claves y su forma para restaurarlas exactamente. */
export function detectStateLayout(state: any): StateLayoutEntry[] {
  const layout: StateLayoutEntry[] = [];
  for (const key of Object.keys(state)) {
    if (!SUPPORTED_STATE_KEY_SET.has(key)) throw new UnsupportedStateKeyError(key);
    const value = state[key];
    if (value === undefined) continue;
    layout.push({ key, kind: kindOfValue(key, value) });
  }
  return layout;
}

/** Crea (idempotente) todas las tablas de proyección y sus índices. */
export function ensureProjectionSchema(db: any): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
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

    CREATE TABLE IF NOT EXISTS score_review_requests (
      id TEXT PRIMARY KEY,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS competitions (
      id TEXT PRIMARY KEY,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS editions (
      id TEXT PRIMARY KEY,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rulesets (
      id TEXT PRIMARY KEY,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ruleset_versions (
      id TEXT PRIMARY KEY,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rubrics (
      id TEXT PRIMARY KEY,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS penalty_definitions (
      id TEXT PRIMARY KEY,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rounds (
      id TEXT PRIMARY KEY,
      category_id TEXT,
      modality_id TEXT,
      name TEXT,
      type TEXT,
      sequence_order INTEGER,
      status TEXT,
      version INTEGER,
      ruleset_version_id TEXT,
      qualifying_slots INTEGER,
      metadata_json TEXT,
      judge_panel_json TEXT,
      snapshot_id TEXT,
      closed_at TEXT,
      published_at TEXT,
      quorum_overridden INTEGER,
      override_reason TEXT,
      override_by_user_id TEXT,
      closed_by_user_id TEXT,
      published_by_user_id TEXT,
      publication_history_json TEXT,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS round_snapshots (
      round_id TEXT PRIMARY KEY,
      captured_at TEXT,
      ruleset_version_id TEXT,
      ruleset_version_name TEXT,
      scoring_scale_json TEXT,
      penalty_definitions_json TEXT,
      rubric_json TEXT,
      judge_panel_json TEXT,
      qualifying_slots INTEGER,
      additional_medalists INTEGER,
      metadata_json TEXT,
      round_type TEXT,
      round_name TEXT,
      qualification_rule_json TEXT,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qualifications (
      round_id TEXT PRIMARY KEY,
      computed_at TEXT,
      computed_by_user_id TEXT,
      qualified_count INTEGER,
      tie_at_cut INTEGER,
      rule_json TEXT,
      assignments_json TEXT,
      supersedes_json TEXT,
      insertion_order INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qualification_history (
      round_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      computed_at TEXT,
      computed_by_user_id TEXT,
      qualified_count INTEGER,
      tie_at_cut INTEGER,
      rule_json TEXT,
      assignments_json TEXT,
      supersedes_json TEXT,
      raw_json TEXT NOT NULL,
      PRIMARY KEY (round_id, seq)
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
    CREATE INDEX IF NOT EXISTS idx_rounds_status ON rounds (status);
    CREATE INDEX IF NOT EXISTS idx_rounds_modality ON rounds (modality_id);
    CREATE INDEX IF NOT EXISTS idx_rounds_order ON rounds (insertion_order);
    CREATE INDEX IF NOT EXISTS idx_qualifications_order ON qualifications (insertion_order);
    CREATE INDEX IF NOT EXISTS idx_qualification_history_round ON qualification_history (round_id, seq);
  `);

  /*
   * `PRAGMA user_version` versiona el esquema SQLite (no la aplicación). Se fija a 2
   * (esquema de proyección Step 3G); las bases anteriores quedan en 0/1 y no se
   * reescriben desde aquí.
   */
  const current = Number((db.prepare('PRAGMA user_version;').get() as any)?.user_version ?? 0);
  if (current < 2) {
    db.exec('PRAGMA user_version = 2;');
  }
}

const PROYECTION_TABLES = [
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
  'score_review_requests',
  'competitions',
  'editions',
  'rulesets',
  'ruleset_versions',
  'rubrics',
  'penalty_definitions',
  'rounds',
  'round_snapshots',
  'qualifications',
  'qualification_history',
];

const OWNED_METADATA_KEYS = [
  'version',
  'app_schema_version',
  'sqlite_schema_version',
  'snapshot_format_version',
  'state_layout',
  'competition',
  'migrated_at',
  'source_hash',
  'processed_operations',
  'has_competition',
  'has_processed_operations',
  'has_judge_active_dancers',
  'has_dismissed_debate_vote_ids',
  'has_tie_resolutions',
  'has_audit_log',
];

function requireStringId(stateKey: string, value: any, index: number): string {
  const id = value && typeof value === 'object' ? (value.id ?? value[`${stateKey}Id`]) : undefined;
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new SqliteProjectionError(
      `La colección "${stateKey}" contiene un registro sin id en la posición ${index}.`,
      stateKey,
      String(index)
    );
  }
  return id;
}

function jsonOf(stateKey: string, id: string, value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch (err: any) {
    throw new SqliteProjectionError(
      `El registro "${id}" de "${stateKey}" no es serializable: ${err?.message || err}`,
      stateKey,
      id
    );
  }
}

/**
 * Regenera COMPLETA la proyección relacional a partir del estado canónico.
 * Debe llamarse dentro de la misma transacción que escribe el blob.
 */
export function writeRelationalProjection(
  db: any,
  state: any,
  extraMetadata: Record<string, string> = {}
): void {
  assertSupportedStateKeys(state);
  const layout = detectStateLayout(state);

  for (const table of PROYECTION_TABLES) {
    db.exec(`DELETE FROM ${table};`);
  }
  for (const key of OWNED_METADATA_KEYS) {
    db.prepare('DELETE FROM _metadata WHERE key = ?').run(key);
  }

  const setMeta = db.prepare('INSERT INTO _metadata (key, value) VALUES (?, ?)');
  setMeta.run('version', String(state.version ?? 1));
  if (typeof state.schemaVersion === 'number') {
    setMeta.run('app_schema_version', String(state.schemaVersion));
  }
  setMeta.run('sqlite_schema_version', '2');
  setMeta.run('state_layout', JSON.stringify(layout));
  if (state.competition !== undefined) {
    setMeta.run('competition', jsonOf('competition', 'competition', state.competition));
  }
  for (const [key, value] of Object.entries(extraMetadata)) {
    setMeta.run(key, String(value));
  }

  // --- Arreglos de catálogo y operativos -----------------------------------
  for (const [stateKey, table] of Object.entries(ARRAY_TABLE_BY_KEY)) {
    const value = state[stateKey];
    if (value === undefined) continue;
    if (!Array.isArray(value)) {
      throw new SqliteProjectionError(`La clave "${stateKey}" debe ser un arreglo.`, stateKey);
    }

    if (table === 'users') {
      const insert = db.prepare(
        'INSERT INTO users (id, username, name, role, judge_index, password_hash, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      value.forEach((u: any, i: number) => {
        const id = requireStringId(stateKey, u, i);
        if (typeof u.username !== 'string' || u.username.trim().length === 0) {
          throw new SqliteProjectionError(
            `Usuario inválido sin id o username: ${JSON.stringify(u)} [clave "${stateKey}", posición ${i}]`,
            stateKey,
            id
          );
        }
        if (typeof u.name !== 'string' || typeof u.role !== 'string') {
          throw new SqliteProjectionError(
            `Usuario inválido: faltan campos requeridos (name, role) en ${JSON.stringify(u)}`,
            stateKey,
            id
          );
        }
        insert.run(
          id,
          u.username,
          u.name,
          u.role,
          u.judgeIndex !== undefined && Number.isFinite(u.judgeIndex) ? Number(u.judgeIndex) : null,
          u.passwordHash !== undefined ? String(u.passwordHash) : null,
          i,
          jsonOf(stateKey, id, u)
        );
      });
      continue;
    }

    if (table === 'categories') {
      const insert = db.prepare(
        'INSERT INTO categories (id, name, category_order, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?)'
      );
      value.forEach((c: any, i: number) => {
        const id = requireStringId(stateKey, c, i);
        if (typeof c.name !== 'string' || c.name.trim().length === 0) {
          throw new SqliteProjectionError(
            `Categoría inválida: faltan campos requeridos en ${JSON.stringify(c)}`,
            stateKey,
            id
          );
        }
        insert.run(id, c.name, Number.isFinite(c.order) ? Number(c.order) : null, i, jsonOf(stateKey, id, c));
      });
      continue;
    }

    if (table === 'criteria') {
      const insert = db.prepare(
        'INSERT INTO criteria (id, name, criterion_order, active, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?)'
      );
      value.forEach((c: any, i: number) => {
        const id = requireStringId(stateKey, c, i);
        if (typeof c.name !== 'string' || c.name.trim().length === 0) {
          throw new SqliteProjectionError(
            `Criterio inválido: faltan campos requeridos en ${JSON.stringify(c)}`,
            stateKey,
            id
          );
        }
        insert.run(
          id,
          c.name,
          Number.isFinite(c.order) ? Number(c.order) : null,
          typeof c.active === 'boolean' ? (c.active ? 1 : 0) : null,
          i,
          jsonOf(stateKey, id, c)
        );
      });
      continue;
    }

    if (table === 'dancers') {
      const insert = db.prepare(
        'INSERT INTO dancers (id, name, bib_number, category_id, modality_id, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      value.forEach((d: any, i: number) => {
        const id = requireStringId(stateKey, d, i);
        if (typeof d.name !== 'string' || d.name.trim().length === 0) {
          throw new SqliteProjectionError(
            `Participante inválido: faltan campos requeridos en ${JSON.stringify(d)}`,
            stateKey,
            id
          );
        }
        insert.run(
          id,
          d.name,
          d.bibNumber !== undefined ? String(d.bibNumber) : d.number !== undefined ? String(d.number) : null,
          d.categoryId !== undefined ? String(d.categoryId) : null,
          d.modalityId !== undefined ? String(d.modalityId) : null,
          i,
          jsonOf(stateKey, id, d)
        );
      });
      continue;
    }

    if (table === 'scores') {
      const insert = db.prepare(
        'INSERT INTO scores (id, dancer_id, judge_id, total_criteria, penalty, final_score, revision, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      value.forEach((s: any, i: number) => {
        const id = requireStringId(stateKey, s, i);
        const historical = isHistoricalScoreRecord(s);
        /*
         * Validación estricta por registro (ADR-3G-003): la nota pasa por el MISMO
         * contrato que usaba el migrador anterior. La proyección no relaja campos
         * obligatorios ni acepta números no finitos.
         */
        let record: any;
        try {
          record = historical ? validateHistoricalScoreRecord(s) : validateScoreSubmission(s);
        } catch (err: any) {
          throw new SqliteProjectionError(
            `${err?.message || err} [clave "${stateKey}", posición ${i}]`,
            stateKey,
            id
          );
        }
        insert.run(
          record.id,
          record.dancerId,
          record.judgeId,
          historical ? null : record.totalCriteria,
          historical ? null : record.penalty,
          historical ? record.score : record.finalScore,
          historical ? null : record.revision,
          i,
          jsonOf(stateKey, id, s)
        );
      });
      continue;
    }

    if (table === 'podium_votes') {
      const insert = db.prepare(
        'INSERT INTO podium_votes (id, round_key, judge_id, approved, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?)'
      );
      value.forEach((v: any, i: number) => {
        const id = requireStringId(stateKey, v, i);
        if (typeof v.judgeId !== 'string' || v.judgeId.length === 0) {
          throw new SqliteProjectionError(
            `Voto de podio inválido sin id o judgeId: ${JSON.stringify(v)}`,
            stateKey,
            id
          );
        }
        const roundKey = v.roundKey ?? v.round_key ?? v.dancerId;
        if (typeof roundKey !== 'string' || roundKey.length === 0) {
          throw new SqliteProjectionError(`Voto de podio inválido sin roundKey: ${JSON.stringify(v)}`, stateKey, id);
        }
        if (typeof v.approved !== 'boolean') {
          throw new SqliteProjectionError(
            `Voto de podio inválido sin booleano approved: ${JSON.stringify(v)}`,
            stateKey,
            id
          );
        }
        insert.run(id, roundKey, v.judgeId, v.approved ? 1 : 0, i, jsonOf(stateKey, id, v));
      });
      continue;
    }

    if (table === 'debate_messages') {
      const insert = db.prepare(
        'INSERT INTO debate_messages (id, round_key, user_id, user_role, message, created_at, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      value.forEach((m: any, i: number) => {
        const id = requireStringId(stateKey, m, i);
        if (typeof m.message !== 'string') {
          throw new SqliteProjectionError(
            `Mensaje de debate inválido sin id o message: ${JSON.stringify(m)}`,
            stateKey,
            id
          );
        }
        const userId = m.userId ?? m.senderId;
        if (typeof userId !== 'string' || userId.length === 0) {
          throw new SqliteProjectionError(`Mensaje de debate inválido sin userId: ${JSON.stringify(m)}`, stateKey, id);
        }
        const createdAt = m.timestamp ?? m.createdAt;
        if (typeof createdAt !== 'string' || createdAt.length === 0) {
          throw new SqliteProjectionError(
            `Mensaje de debate inválido sin timestamp/createdAt: ${JSON.stringify(m)}`,
            stateKey,
            id
          );
        }
        insert.run(
          id,
          m.roundKey !== undefined ? String(m.roundKey) : null,
          userId,
          m.userRole !== undefined ? String(m.userRole) : null,
          m.message,
          createdAt,
          i,
          jsonOf(stateKey, id, m)
        );
      });
      continue;
    }

    if (table === 'audit_log') {
      const insert = db.prepare(
        'INSERT INTO audit_log (id, timestamp, action, user_id, user_name, user_role, details, participant_id, round_id, competition_id, edition_id, insertion_order, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      value.forEach((e: any, i: number) => {
        const id = requireStringId(stateKey, e, i);
        if (
          typeof e.timestamp !== 'string' ||
          typeof e.action !== 'string' ||
          typeof e.userId !== 'string' ||
          typeof e.details !== 'string'
        ) {
          throw new SqliteProjectionError(
            `Entrada de auditoría inválida: campos requeridos faltantes en ${JSON.stringify(e)}`,
            stateKey,
            id
          );
        }
        insert.run(
          id,
          e.timestamp,
          e.action,
          e.userId,
          e.userName !== undefined ? String(e.userName) : null,
          e.userRole !== undefined ? String(e.userRole) : null,
          e.details,
          e.participantId !== undefined ? String(e.participantId) : null,
          e.roundId !== undefined ? String(e.roundId) : null,
          e.competitionId !== undefined ? String(e.competitionId) : null,
          e.editionId !== undefined ? String(e.editionId) : null,
          i,
          jsonOf(stateKey, id, e)
        );
      });
      continue;
    }

    if (table === 'rounds') {
      const insert = db.prepare(
        `INSERT INTO rounds (
          id, category_id, modality_id, name, type, sequence_order, status, version,
          ruleset_version_id, qualifying_slots, metadata_json, judge_panel_json, snapshot_id,
          closed_at, published_at, quorum_overridden, override_reason, override_by_user_id,
          closed_by_user_id, published_by_user_id, publication_history_json, insertion_order, raw_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      value.forEach((r: any, i: number) => {
        const id = requireStringId(stateKey, r, i);
        insert.run(
          id,
          r.categoryId ?? null,
          r.modalityId ?? null,
          r.name ?? null,
          r.type ?? null,
          Number.isFinite(r.sequenceOrder) ? Number(r.sequenceOrder) : null,
          r.status ?? null,
          Number.isFinite(r.version) ? Number(r.version) : null,
          r.rulesetVersionId ?? null,
          Number.isFinite(r.qualifyingSlots) ? Number(r.qualifyingSlots) : null,
          r.metadata !== undefined ? JSON.stringify(r.metadata) : null,
          r.judgePanel !== undefined ? JSON.stringify(r.judgePanel) : null,
          r.snapshot?.roundId ?? (r.snapshot ? id : null),
          r.closedAt ?? null,
          r.publishedAt ?? null,
          r.quorumOverridden === undefined ? null : r.quorumOverridden ? 1 : 0,
          r.overrideReason ?? null,
          r.overrideByUserId ?? null,
          r.closedByUserId ?? null,
          r.publishedByUserId ?? null,
          r.publicationHistory !== undefined ? JSON.stringify(r.publicationHistory) : null,
          i,
          jsonOf(stateKey, id, r)
        );
      });
      continue;
    }

    // Catálogos modernos con id + insertion_order + raw_json.
    const insert = db.prepare(
      `INSERT INTO ${table} (id, insertion_order, raw_json) VALUES (?, ?, ?)`
    );
    value.forEach((item: any, i: number) => {
      const id = requireStringId(stateKey, item, i);
      insert.run(id, i, jsonOf(stateKey, id, item));
    });
  }

  // --- Mapas --------------------------------------------------------------
  const judgeActiveDancers = state.judgeActiveDancers;
  if (judgeActiveDancers !== undefined) {
    if (!judgeActiveDancers || typeof judgeActiveDancers !== 'object' || Array.isArray(judgeActiveDancers)) {
      throw new SqliteProjectionError('"judgeActiveDancers" debe ser un objeto.', 'judgeActiveDancers');
    }
    const insert = db.prepare(
      'INSERT INTO judge_active_dancers (judge_id, dancer_id, raw_json) VALUES (?, ?, ?)'
    );
    for (const [judgeId, presence] of Object.entries(judgeActiveDancers)) {
      if (!presence || typeof presence !== 'object' || Array.isArray(presence)) {
        throw new SqliteProjectionError(
          `Presencia de juez inválida para juez ${judgeId}`,
          'judgeActiveDancers',
          judgeId
        );
      }
      const dancerId = (presence as any).dancerId;
      if (typeof dancerId !== 'string' || dancerId.trim().length === 0) {
        throw new SqliteProjectionError(
          `Presencia de juez inválida sin dancerId para juez ${judgeId}`,
          'judgeActiveDancers',
          judgeId
        );
      }
      insert.run(judgeId, dancerId, jsonOf('judgeActiveDancers', judgeId, presence));
    }
  }

  const tieResolutions = state.tieResolutions;
  if (tieResolutions !== undefined) {
    if (!tieResolutions || typeof tieResolutions !== 'object' || Array.isArray(tieResolutions)) {
      throw new SqliteProjectionError('"tieResolutions" debe ser un objeto.', 'tieResolutions');
    }
    const insert = db.prepare('INSERT INTO tie_resolutions (id, round_id, raw_json) VALUES (?, ?, ?)');
    for (const [id, record] of Object.entries(tieResolutions)) {
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new SqliteProjectionError(`Resolución de empate inválida para "${id}".`, 'tieResolutions', id);
      }
      /*
       * Step 3I (§24): la proyección exige que el registro sea un OBJETO. La
       * normalización fail-closed se aplica al consumirlo (motor, proyección de rol,
       * restauración de backup): aquí no se reescribe el registro para no alterar el
       * round-trip de datos históricos cuya forma legítima es anterior a 3I.
       */
      if (!normalizeTieResolutionRecord(record)) {
        throw new SqliteProjectionError(
          `Resolución de empate no normalizable para "${id}".`,
          'tieResolutions',
          id
        );
      }
      const roundId = (record as any).roundId ?? null;
      insert.run(id, roundId, jsonOf('tieResolutions', id, record));
    }
  }

  const processedOperations = state.processedOperations;
  if (processedOperations !== undefined) {
    if (!processedOperations || typeof processedOperations !== 'object' || Array.isArray(processedOperations)) {
      throw new SqliteProjectionError('"processedOperations" debe ser un objeto.', 'processedOperations');
    }
    const insert = db.prepare(
      'INSERT INTO processed_operations (idempotency_key, operation_type, user_id, status_code, created_at, raw_json) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const [key, op] of Object.entries(processedOperations)) {
      const record: any = op;
      if (
        !record ||
        typeof record !== 'object' ||
        !record.operationType ||
        !record.userId ||
        record.statusCode === undefined ||
        !record.createdAt
      ) {
        throw new SqliteProjectionError(
          `Operación procesada inválida: campos requeridos faltantes en ${JSON.stringify(op)}`,
          'processedOperations',
          key
        );
      }
      insert.run(
        key,
        String(record.operationType),
        String(record.userId),
        Number(record.statusCode),
        String(record.createdAt),
        jsonOf('processedOperations', key, record)
      );
    }
  }

  const roundSnapshots = state.roundSnapshots;
  if (roundSnapshots !== undefined) {
    if (!roundSnapshots || typeof roundSnapshots !== 'object' || Array.isArray(roundSnapshots)) {
      throw new SqliteProjectionError('"roundSnapshots" debe ser un objeto.', 'roundSnapshots');
    }
    const insert = db.prepare(
      `INSERT INTO round_snapshots (
        round_id, captured_at, ruleset_version_id, ruleset_version_name, scoring_scale_json,
        penalty_definitions_json, rubric_json, judge_panel_json, qualifying_slots,
        additional_medalists, metadata_json, round_type, round_name, qualification_rule_json,
        insertion_order, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    Object.entries(roundSnapshots).forEach(([roundId, snap]: [string, any], i: number) => {
      if (!roundId || !snap || typeof snap !== 'object' || Array.isArray(snap)) {
        throw new SqliteProjectionError(`Snapshot inválido para la ronda "${roundId}".`, 'roundSnapshots', roundId);
      }
      insert.run(
        roundId,
        snap.capturedAt ?? null,
        snap.rulesetVersionId ?? null,
        snap.rulesetVersionName ?? null,
        snap.scoringScale !== undefined ? JSON.stringify(snap.scoringScale) : null,
        snap.penaltyDefinitions !== undefined ? JSON.stringify(snap.penaltyDefinitions) : null,
        snap.rubric !== undefined ? JSON.stringify(snap.rubric) : null,
        snap.judgePanel !== undefined ? JSON.stringify(snap.judgePanel) : null,
        Number.isFinite(snap.qualifyingSlots) ? Number(snap.qualifyingSlots) : null,
        Number.isFinite(snap.additionalMedalists) ? Number(snap.additionalMedalists) : null,
        snap.metadata !== undefined ? JSON.stringify(snap.metadata) : null,
        snap.roundType ?? null,
        snap.roundName ?? null,
        snap.qualificationRule !== undefined ? JSON.stringify(snap.qualificationRule) : null,
        i,
        jsonOf('roundSnapshots', roundId, snap)
      );
    });
  }

  const qualifications = state.qualifications;
  if (qualifications !== undefined) {
    if (!qualifications || typeof qualifications !== 'object' || Array.isArray(qualifications)) {
      throw new SqliteProjectionError('"qualifications" debe ser un objeto.', 'qualifications');
    }
    const insert = db.prepare(
      `INSERT INTO qualifications (
        round_id, computed_at, computed_by_user_id, qualified_count, tie_at_cut, rule_json,
        assignments_json, supersedes_json, insertion_order, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    Object.entries(qualifications).forEach(([roundId, q]: [string, any], i: number) => {
      if (!q || typeof q !== 'object' || Array.isArray(q)) {
        throw new SqliteProjectionError(`Cualificación inválida para la ronda "${roundId}".`, 'qualifications', roundId);
      }
      insert.run(
        roundId,
        q.computedAt ?? null,
        q.computedByUserId ?? null,
        Number.isFinite(q.qualifiedCount) ? Number(q.qualifiedCount) : null,
        q.tieAtCut === undefined ? null : q.tieAtCut ? 1 : 0,
        q.rule !== undefined ? JSON.stringify(q.rule) : null,
        q.assignments !== undefined ? JSON.stringify(q.assignments) : null,
        q.supersedes !== undefined ? JSON.stringify(q.supersedes) : null,
        i,
        jsonOf('qualifications', roundId, q)
      );
    });
  }

  const qualificationHistory = state.qualificationHistory;
  if (qualificationHistory !== undefined) {
    if (!qualificationHistory || typeof qualificationHistory !== 'object' || Array.isArray(qualificationHistory)) {
      throw new SqliteProjectionError('"qualificationHistory" debe ser un objeto.', 'qualificationHistory');
    }
    const insert = db.prepare(
      `INSERT INTO qualification_history (
        round_id, seq, computed_at, computed_by_user_id, qualified_count, tie_at_cut,
        rule_json, assignments_json, supersedes_json, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const [roundId, entries] of Object.entries(qualificationHistory)) {
      if (!Array.isArray(entries)) {
        throw new SqliteProjectionError(
          `El historial de cualificación de "${roundId}" debe ser un arreglo.`,
          'qualificationHistory',
          roundId
        );
      }
      entries.forEach((q: any, seq: number) => {
        if (!q || typeof q !== 'object' || Array.isArray(q)) {
          throw new SqliteProjectionError(
            `Entrada ${seq} inválida en el historial de "${roundId}".`,
            'qualificationHistory',
            roundId
          );
        }
        insert.run(
          roundId,
          seq,
          q.computedAt ?? null,
          q.computedByUserId ?? null,
          Number.isFinite(q.qualifiedCount) ? Number(q.qualifiedCount) : null,
          q.tieAtCut === undefined ? null : q.tieAtCut ? 1 : 0,
          q.rule !== undefined ? JSON.stringify(q.rule) : null,
          q.assignments !== undefined ? JSON.stringify(q.assignments) : null,
          q.supersedes !== undefined ? JSON.stringify(q.supersedes) : null,
          jsonOf('qualificationHistory', `${roundId}#${seq}`, q)
        );
      });
    }
  }

  // --- Lista de cadenas ----------------------------------------------------
  const dismissed = state.dismissedDebateVoteIds;
  if (dismissed !== undefined) {
    if (!Array.isArray(dismissed)) {
      throw new SqliteProjectionError('"dismissedDebateVoteIds" debe ser un arreglo.', 'dismissedDebateVoteIds');
    }
    const insert = db.prepare('INSERT INTO dismissed_debate_vote_ids (vote_id, insertion_order) VALUES (?, ?)');
    dismissed.forEach((id: any, i: number) => {
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new SqliteProjectionError(
          `ID de alerta descartada inválido: ${JSON.stringify(id)}`,
          'dismissedDebateVoteIds',
          String(i)
        );
      }
      insert.run(id, i);
    });
  }
}

function parseStrictJson(stateKey: string, entryId: string, raw: unknown): any {
  if (typeof raw !== 'string') {
    throw new SqliteProjectionError(
      `La fila "${entryId}" de "${stateKey}" no tiene raw_json legible (tipo ${typeof raw}).`,
      stateKey,
      entryId
    );
  }
  try {
    return JSON.parse(raw);
  } catch (err: any) {
    throw new SqliteProjectionError(
      `La fila "${entryId}" de "${stateKey}" contiene JSON corrupto: ${err?.message || err}. ` +
        'La exportación se aborta para no reconstruir un estado parcial.',
      stateKey,
      entryId
    );
  }
}

function readRows(db: any, sql: string, stateKey: string): any[] {
  try {
    return db.prepare(sql).all() as any[];
  } catch (err: any) {
    throw new SqliteProjectionError(
      `No se pudo leer la proyección de "${stateKey}": ${err?.message || err}.`,
      stateKey
    );
  }
}

function readMetadata(db: any): Record<string, string> {
  const rows = readRows(db, 'SELECT key, value FROM _metadata', '_metadata');
  const meta: Record<string, string> = {};
  for (const row of rows) meta[row.key] = row.value;
  return meta;
}

/**
 * Reconstruye el estado canónico desde las tablas relacionales (SIN leer el blob).
 * Es la vía que usa la verificación de fidelidad de la migración y la exportación
 * con `ignoreSnapshot`.
 */
export function readRelationalProjection(db: any): any {
  const meta = readMetadata(db);
  if (!meta.state_layout) {
    throw new SqliteProjectionError(
      'La base no declara `_metadata.state_layout`: no se puede reconstruir el conjunto exacto ' +
        'de claves del estado y exportarla sería una reconstrucción a ciegas.',
      '_metadata'
    );
  }
  let layout: StateLayoutEntry[];
  try {
    layout = JSON.parse(meta.state_layout);
  } catch (err: any) {
    throw new SqliteProjectionError(
      `\`_metadata.state_layout\` no es JSON válido: ${err?.message || err}`,
      '_metadata'
    );
  }
  if (!Array.isArray(layout)) {
    throw new SqliteProjectionError('`_metadata.state_layout` debe ser un arreglo.', '_metadata');
  }

  const state: any = {};

  for (const entry of layout) {
    const { key } = entry;
    if (!SUPPORTED_STATE_KEY_SET.has(key)) throw new UnsupportedStateKeyError(key);

    if (key === 'version') {
      state.version = Number.parseInt(meta.version ?? '1', 10);
      if (!Number.isFinite(state.version)) {
        throw new SqliteProjectionError('`_metadata.version` no es numérico.', 'version');
      }
      continue;
    }
    if (key === 'schemaVersion') {
      const parsed = Number.parseInt(meta.app_schema_version ?? '', 10);
      if (!Number.isFinite(parsed)) {
        throw new SqliteProjectionError(
          'La base declara `schemaVersion` pero no conserva `_metadata.app_schema_version`.',
          'schemaVersion'
        );
      }
      state.schemaVersion = parsed;
      continue;
    }
    if (key === 'competition') {
      if (meta.competition === undefined) {
        throw new SqliteProjectionError(
          'La base declara `competition` pero `_metadata.competition` no existe.',
          'competition'
        );
      }
      state.competition = parseStrictJson('competition', 'competition', meta.competition);
      continue;
    }
    if (key === 'dismissedDebateVoteIds') {
      const rows = readRows(
        db,
        'SELECT vote_id FROM dismissed_debate_vote_ids ORDER BY insertion_order ASC',
        key
      );
      state[key] = rows.map((r) => {
        if (typeof r.vote_id !== 'string') {
          throw new SqliteProjectionError('Id no textual en dismissed_debate_vote_ids.', key, String(r.vote_id));
        }
        return r.vote_id;
      });
      continue;
    }

    const arrayTable = ARRAY_TABLE_BY_KEY[key];
    if (arrayTable) {
      if (arrayTable === 'rounds') {
        const rows = readRows(db, 'SELECT id, raw_json FROM rounds ORDER BY insertion_order ASC', key);
        state[key] = rows.map((r) => parseStrictJson(key, String(r.id), r.raw_json));
      } else {
        const rows = readRows(
          db,
          `SELECT id, raw_json FROM ${arrayTable} ORDER BY insertion_order ASC`,
          key
        );
        state[key] = rows.map((r) => parseStrictJson(key, String(r.id), r.raw_json));
      }
      continue;
    }

    if (key === 'judgeActiveDancers') {
      const rows = readRows(db, 'SELECT judge_id, raw_json FROM judge_active_dancers', key);
      const map: Record<string, any> = {};
      for (const r of rows) {
        map[String(r.judge_id)] = parseStrictJson(key, String(r.judge_id), r.raw_json);
      }
      state[key] = map;
      continue;
    }
    if (key === 'tieResolutions') {
      const rows = readRows(db, 'SELECT id, raw_json FROM tie_resolutions', key);
      const map: Record<string, any> = {};
      for (const r of rows) map[String(r.id)] = parseStrictJson(key, String(r.id), r.raw_json);
      state[key] = map;
      continue;
    }
    if (key === 'processedOperations') {
      const rows = readRows(db, 'SELECT idempotency_key, raw_json FROM processed_operations', key);
      const map: Record<string, any> = {};
      for (const r of rows) {
        map[String(r.idempotency_key)] = parseStrictJson(key, String(r.idempotency_key), r.raw_json);
      }
      state[key] = map;
      continue;
    }
    if (key === 'roundSnapshots') {
      const rows = readRows(db, 'SELECT round_id, raw_json FROM round_snapshots ORDER BY insertion_order ASC', key);
      const map: Record<string, any> = {};
      for (const r of rows) map[String(r.round_id)] = parseStrictJson(key, String(r.round_id), r.raw_json);
      state[key] = map;
      continue;
    }
    if (key === 'qualifications') {
      const rows = readRows(db, 'SELECT round_id, raw_json FROM qualifications ORDER BY insertion_order ASC', key);
      const map: Record<string, any> = {};
      for (const r of rows) map[String(r.round_id)] = parseStrictJson(key, String(r.round_id), r.raw_json);
      state[key] = map;
      continue;
    }
    if (key === 'qualificationHistory') {
      const rows = readRows(
        db,
        'SELECT round_id, seq, raw_json FROM qualification_history ORDER BY round_id ASC, seq ASC',
        key
      );
      const map: Record<string, any[]> = {};
      for (const r of rows) {
        const roundId = String(r.round_id);
        if (!map[roundId]) map[roundId] = [];
        map[roundId].push(parseStrictJson(key, `${roundId}#${r.seq}`, r.raw_json));
      }
      state[key] = map;
      continue;
    }

    throw new SqliteProjectionError(
      `La clave "${key}" está declarada en \`state_layout\` pero no tiene representación de lectura.`,
      key
    );
  }

  return state;
}

/** Normaliza por serialización para comparar la forma exacta que se persiste. */
export function normalizeStateForComparison(value: any): any {
  const serialized = JSON.stringify(value);
  if (typeof serialized !== 'string') {
    throw new SqliteFidelityError('El estado contiene valores no serializables.', ['<raíz>']);
  }
  return JSON.parse(serialized);
}

/**
 * Diferencia estructural con rutas. Compara el CONJUNTO de claves, no solo valores:
 * una clave presente en el origen y ausente en el destino es una divergencia.
 */
export function diffStates(expected: any, actual: any, basePath = ''): string[] {
  const diffs: string[] = [];

  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) {
      diffs.push(`${basePath || '<raíz>'} (tipo distinto: arreglo vs objeto)`);
      return diffs;
    }
    if (expected.length !== actual.length) {
      diffs.push(`${basePath || '<raíz>'}.length (${expected.length} vs ${actual.length})`);
    }
    const limit = Math.min(expected.length, actual.length);
    for (let i = 0; i < limit && diffs.length < 200; i++) {
      diffs.push(...diffStates(expected[i], actual[i], `${basePath}[${i}]`));
    }
    return diffs;
  }

  const isObj = (v: any) => v !== null && typeof v === 'object';
  if (isObj(expected) || isObj(actual)) {
    if (!isObj(expected) || !isObj(actual)) {
      diffs.push(`${basePath || '<raíz>'} (tipo distinto)`);
      return diffs;
    }
    const expectedKeys = Object.keys(expected);
    const actualKeys = Object.keys(actual);
    for (const key of expectedKeys) {
      if (!(key in actual)) {
        diffs.push(`${basePath ? `${basePath}.` : ''}${key} (ausente en el destino)`);
      }
    }
    for (const key of actualKeys) {
      if (!(key in expected)) {
        diffs.push(`${basePath ? `${basePath}.` : ''}${key} (clave inesperada en el destino)`);
      }
    }
    for (const key of expectedKeys) {
      if (!(key in actual)) continue;
      if (diffs.length >= 200) break;
      diffs.push(...diffStates(expected[key], actual[key], `${basePath ? `${basePath}.` : ''}${key}`));
    }
    return diffs;
  }

  if (!Object.is(expected, actual)) {
    diffs.push(`${basePath || '<raíz>'} (${JSON.stringify(expected)} vs ${JSON.stringify(actual)})`);
  }
  return diffs;
}

/** Igualdad profunda obligatoria; lanza con las rutas divergentes. */
export function assertDeepStateEquality(source: any, exported: any, context: string): void {
  const expected = normalizeStateForComparison(source);
  const actual = normalizeStateForComparison(exported);
  const diffs = diffStates(expected, actual);
  if (diffs.length > 0) {
    throw new SqliteFidelityError(
      `La verificación de fidelidad falló (${context}): ${diffs.length} divergencia(s). ` +
        `Primeras rutas: ${diffs.slice(0, 25).join(', ')}`,
      diffs
    );
  }
}

/** Tablas de la proyección, expuestas para diagnóstico (nunca como prueba de fidelidad). */
export function projectionTableNames(): string[] {
  return [...PROYECTION_TABLES];
}
