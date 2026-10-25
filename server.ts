import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'node:crypto';
import {
  AppDatabaseState,
  CompetitionSettings,
  Category,
  Modality,
  getEffectiveMinScore,
  getEffectiveMaxScore,
  getEffectiveMaxPenalty,
  validateMaxPenaltyConfig,
  INITIAL_CATEGORIES,
  INITIAL_CRITERIA,
  INITIAL_DANCERS,
  INITIAL_USERS,
  ScoreSubmission,
  JudgeActivePresence,
  PodiumVote,
  DebateMessage,
  Dancer,
  User,
  OfficialAbsenceRecord,
  OfficialAbsenceHistoryEntry,
  isDancerOfficiallyAbsent,
  ScoreReviewRequest,
  ScoreReviewStatus,
} from './src/types/scoring.ts';
import { detectTies, roundToPrecision } from './src/utils/scoringCalculations.ts';
import { calculateRoundResults } from './src/utils/roundResults.ts';
import type { AuditActionType, AuditLogEntry, Rubric, RubricCriterion, Round } from './src/types/domain.ts';
import {
  ServerUser,
  hashPassword,
  verifyPassword,
  createSession,
  deleteSession,
  extractToken,
  authMiddleware,
  requireAuth,
  requireRole,
  DEFAULT_USER_PASSWORDS,
  AuthenticatedRequest,
  validatePasswordStrength,
  generateSecureInitialPassword,
  timingSafeCompare,
  isDemoUserWithKnownKey,
  verifyPasswordAsync,
  deleteSessionsForUser,
  getLoginBlockRemainingMs,
  registerLoginFailure,
  clearLoginFailures,
} from './src/server/auth.ts';
import {
  DatabaseCorruptError,
  DatabaseReadError,
  createDatabaseBackup as createVerifiedDatabaseBackup,
  loadDatabaseState,
  persistDatabaseStateSafely,
  atomicWriteFileSync,
  verifyBackup,
  restoreDatabaseFromBackup,
  migrateStateV1ToV2,
  migrateStateV2ToV3,
} from './src/server/persistence.ts';
import {
  createCompetition,
  updateCompetition,
  deactivateCompetition,
  safeDeleteCompetition,
  createEdition,
  updateEdition,
  activateEdition,
  deactivateEdition,
  archiveEdition,
  safeDeleteEdition,
  createRuleset,
  updateRuleset,
  archiveRuleset,
  safeDeleteRuleset,
  createRulesetVersion,
  updateRulesetVersion,
  activateRulesetVersion,
  lockRulesetVersion,
  cloneRulesetVersion,
  archiveRulesetVersion,
  safeDeleteRulesetVersion,
  resolveCompetitionConfiguration,
  ActorContext,
} from './src/services/competitionEngine.ts';
import {
  validateRubricPayload,
  validateRubricCriterionPayload,
  isRubricLocked,
  canDeleteRubric,
  canDeleteRubricCriterion,
  createRubric,
  updateRubric,
  lockRubric,
  safeDeleteRubric,
  cloneRubric,
  createRubricCriterion,
  updateRubricCriterion,
  activateRubricCriterion,
  deactivateRubricCriterion,
  safeDeleteRubricCriterion,
  reorderRubricCriteria,
  resolveEffectiveRubric,
} from './src/services/rubricCriteriaEngine.ts';
import {
  canonicalPenaltyId,
  createPenaltyDefinition,
  updatePenaltyDefinition,
  activatePenaltyDefinition,
  deactivatePenaltyDefinition,
  archivePenaltyDefinition,
  deletePenaltyDefinition,
  reorderPenaltyDefinitions,
  resolveEffectivePenaltyCatalog,
  validateJudgePenaltySubmission,
} from './src/services/penaltyDefinitionEngine.ts';
import {
  isJudgeEligible,
  validateQuorumRequirement,
  validateJudgePanelPayload,
  isRoundPanelLocked,
  getRoundById,
  resolveEffectiveRoundPanel,
  createRound,
  updateRound,
  deleteRound,
  updateJudgePanel,
  lockJudgePanel,
  updateQuorumRequirement,
  openRound,
  evaluateRoundQuorumStatus,
  closeRound,
  finalizeRound,
  reopenRound,
  overrideQuorumEmergency,
  validateJudgeScoringAuthorization,
  markRoundReady,
  markRoundDraft,
  beginScoring,
  enterDeliberation,
  exitDeliberation,
  computeRoundMaterialProjection,
  evaluateRoundDeliberationRequirement,
  getTieResolutionRecord,
  deriveRoundQualification,
  computeQualificationDrift,
  freezeRoundQualification,
  JudgePanelDomainError,
  JudgePanelImmutabilityError,
  QuorumNotSatisfiedError,
  RoundVersionConflictError,
  RoundDeliberationRequiredError,
  RoundContentConflictError,
  RulesetVersionValidationError,
} from './src/services/judgePanelEngine.ts';
import {
  findScoreIndex,
  isLegacyDefaultRound,
  isScoreInRound,
  resolveScoringRound,
} from './src/services/roundScope.ts';
import {
  computeResultSignature,
  isResolutionApplicableToTieGroups,
  normalizeTieResolutionRecord,
  withSupersededStatus,
} from './src/services/tieResolutionIntegrity.ts';
import { resolveRoundAdditionalMedalists as resolveFrozenAwardedScope } from './src/utils/roundMedalScope.ts';
import {
  migrateJsonToSqlite,
  verifySqliteDatabase,
  exportSqliteToJson,
} from './src/server/sqlitePersistence.ts';
import { StateStore, JsonStateStore } from './src/server/stateStore.ts';
import { SqliteStateStore } from './src/server/sqliteStateStore.ts';
import {
  assertSupportedSchemaVersion,
  assertSupportedStateKeys,
} from './src/server/sqliteSchema.ts';

export {
  DatabaseCorruptError,
  DatabaseReadError,
  atomicWriteFileSync,
  verifyBackup,
  restoreDatabaseFromBackup,
  migrateJsonToSqlite,
  verifySqliteDatabase,
  exportSqliteToJson,
  JsonStateStore,
  SqliteStateStore,
};
export type { StateStore };

export function hasMaxTwoDecimals(num: number): boolean {
  if (typeof num !== 'number' || !Number.isFinite(num)) return false;
  const rounded = Math.round(num * 100) / 100;
  return Math.abs(num - rounded) < 1e-9;
}

/**
 * Valida que un objeto criteriaScores sea válido para la rúbrica dada.
 * Reutiliza la lógica de validateCriteriaScores pero adaptada para validación standalone.
 */
/**
 * Forma canónica de un id de criterio. `crit1` y `crit-1` son el mismo criterio
 * semántico: sin normalizar, un cliente podía enviar ambos y contarlos dos veces.
 */
export function canonicalCriterionId(rawId: string): string {
  const match = /^crit(\d+)$/.exec(rawId);
  return match ? `crit-${match[1]}` : rawId;
}

/**
 * Normaliza una ruta de petición HTTP para comprobación estricta contra la lista negra de estáticos.
 * Resuelve:
 * - Descodificación URL iterativa (hasta 3 niveles contra multi-encoding)
 * - Separadores de ruta tipo Windows (\ -> /)
 * - Retiro de fragmentos/consultas introducidos vía percent-encoding (%3f, %23)
 * - Normalización POSIX de barras repetidas (// -> /) y segmentos de punto (/./, /../)
 * - Conversión canónica a minúsculas
 */
export function normalizePathForSecurityCheck(rawPath: string): string {
  let decoded = rawPath || '/';
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  decoded = decoded.replace(/\\/g, '/');
  const queryIdx = decoded.indexOf('?');
  if (queryIdx !== -1) decoded = decoded.slice(0, queryIdx);
  const hashIdx = decoded.indexOf('#');
  if (hashIdx !== -1) decoded = decoded.slice(0, hashIdx);

  return path.posix.resolve('/', decoded).toLowerCase();
}

/**
 * Resuelve una ronda (categoría + modalidad) a partir de su `roundKey`.
 *
 * No se usa `roundKey.split('_')`: los identificadores son libres y pueden contener
 * guiones bajos, en cuyo caso el corte producía una modalidad inexistente o, peor,
 * una distinta. Se compara contra la clave canónica construida igual que en
 * `calculateRoundResults`.
 */
export function resolveRoundByKey(
  categories: Category[] | undefined,
  roundKey: unknown
): { category: Category; modality: Modality } | null {
  if (typeof roundKey !== 'string' || !roundKey) return null;
  for (const category of categories || []) {
    for (const modality of category.modalities || []) {
      if (`${category.id}_${modality.id}` === roundKey) {
        return { category, modality };
      }
    }
  }
  return null;
}

interface RoundPanelAuthority {
  category: Category;
  modality: Modality;
  round?: Round;
  roundKey: string;
  panel: string[];
  panelSource: 'round_snapshot' | 'round_panel' | 'modality_fallback';
}

function resolveRoundPanelAuthority(
  state: AppDatabaseState,
  input: {
    roundId?: unknown;
    roundKey?: unknown;
    categoryId?: unknown;
    modalityId?: unknown;
  }
): { authority?: RoundPanelAuthority; error?: string; statusCode?: number } {
  let round: Round | undefined;
  let category: Category | undefined;
  let modality: Modality | undefined;

  /*
   * `input.roundId` es `unknown` a propósito: es un dato del cuerpo de la petición y
   * por eso se valida en ejecución. El estrechamiento se resuelve UNA vez en una
   * constante local: dentro del callback de `find` TypeScript ya no narrowea la
   * propiedad mutable `input.roundId`, y el acceso volvía a ser `unknown`.
   */
  const declaredRoundId = typeof input.roundId === 'string' ? input.roundId.trim() : '';

  if (input.roundId !== undefined && !declaredRoundId) {
    return { error: 'roundId debe ser una cadena no vacía.', statusCode: 400 };
  }

  if (declaredRoundId) {
    round = state.rounds?.find((candidate) => candidate.id === declaredRoundId);
    if (!round) {
      return { error: 'La ronda indicada no existe.', statusCode: 404 };
    }
    category = round.categoryId
      ? state.categories.find((candidate) => candidate.id === round!.categoryId)
      : state.categories.find((candidate) =>
          candidate.modalities.some((item) => item.id === round!.modalityId)
        );
    modality = category?.modalities.find((item) => item.id === round!.modalityId);
    if (!category || !modality) {
      return { error: 'La ronda no pertenece a una categoría y modalidad válidas.', statusCode: 404 };
    }

    const canonicalRoundKey = `${category.id}_${modality.id}`;
    if (
      (input.categoryId !== undefined && input.categoryId !== category.id) ||
      (input.modalityId !== undefined && input.modalityId !== modality.id) ||
      (input.roundKey !== undefined && input.roundKey !== canonicalRoundKey)
    ) {
      return {
        error: 'La ronda indicada no coincide con la categoría o modalidad solicitada.',
        statusCode: 403,
      };
    }
  } else {
    const resolved = input.roundKey !== undefined
      ? resolveRoundByKey(state.categories, input.roundKey)
      : (() => {
          const foundCategory = state.categories.find((candidate) => candidate.id === input.categoryId);
          const foundModality = foundCategory?.modalities.find((item) => item.id === input.modalityId);
          return foundCategory && foundModality
            ? { category: foundCategory, modality: foundModality }
            : null;
        })();
    category = resolved?.category;
    modality = resolved?.modality;
    if (!category || !modality) {
      return { error: 'La categoría o modalidad no existe.', statusCode: 404 };
    }
    if (
      (input.categoryId !== undefined && input.categoryId !== category.id) ||
      (input.modalityId !== undefined && input.modalityId !== modality.id)
    ) {
      return {
        error: 'La categoría o modalidad solicitada no coincide con la ronda indicada.',
        statusCode: 403,
      };
    }

    const canonicalRoundKey = `${category.id}_${modality.id}`;
    const matchingRounds = (state.rounds || []).filter(
      (candidate) =>
        candidate.modalityId === modality!.id &&
        (!candidate.categoryId || candidate.categoryId === category!.id)
    );
    const legacyRoundId = `round-${category.id}-${modality.id}`;
    const hasModernRound = matchingRounds.some(
      (candidate) =>
        candidate.id !== legacyRoundId ||
        candidate.legacyRoundKey !== canonicalRoundKey ||
        candidate.rulesetVersionId !== 'ruleset-legacy-v1' ||
        Boolean(candidate.isPanelLocked) ||
        Boolean(candidate.snapshot || state.roundSnapshots?.[candidate.id])
    );
    if (hasModernRound) {
      return {
        error: 'roundId es obligatorio porque existe una ronda moderna para esta modalidad.',
        statusCode: 400,
      };
    }
    round = matchingRounds.find(
      (candidate) =>
        candidate.id === legacyRoundId &&
        candidate.legacyRoundKey === canonicalRoundKey
    );
  }

  if (!category || !modality) {
    return { error: 'La ronda o modalidad no existe.', statusCode: 404 };
  }

  const resolvedRoundPanel = round ? resolveEffectiveRoundPanel(round.id, state) : undefined;
  const resolvedPanel = resolvedRoundPanel
    ? resolvedRoundPanel.panel.assignedJudgeIds
    : modality.assignedJudgeIds;
  const panel = Array.isArray(resolvedPanel) ? resolvedPanel : [];

  return {
    authority: {
      category,
      modality,
      round,
      roundKey: `${category.id}_${modality.id}`,
      panel: [...panel],
      panelSource: resolvedRoundPanel?.source || 'modality_fallback',
    },
  };
}

/**
 * Family C / Q1: decisión de acceso de un juez a una operación con panel de ronda.
 *
 * El panel vacío NO se interpreta igual en todos los casos:
 * - Panel de MODALIDAD (fallback legacy) vacío → la modalidad nunca configuró panel y se
 *   conserva el comportamiento histórico establecido (sin restricción por pertenencia).
 * - Panel MODERNO (snapshot o panel de la propia ronda) vacío → es autoritativo: NO cae
 *   al panel vivo de la modalidad y no autoriza a nadie.
 * - Panel no vacío → la pertenencia se exige siempre (403 si queda fuera).
 */
type PanelAccessDecision = { kind: 'allow' } | { kind: 'deny_outside' } | { kind: 'deny_unconfigured' };

function classifyPanelAccess(authority: RoundPanelAuthority, userId: string): PanelAccessDecision {
  if (authority.panel.length > 0) {
    return authority.panel.includes(userId) ? { kind: 'allow' } : { kind: 'deny_outside' };
  }
  // `modality_fallback` solo se emite cuando la autoridad resolvió contra la modalidad
  // (ronda legacy sintetizada sin panel propio): ahí el panel vacío es "sin configurar"
  // y la política legacy lo tolera. Un snapshot/panel moderno vacío jamás llega aquí.
  return authority.panelSource === 'modality_fallback' ? { kind: 'allow' } : { kind: 'deny_unconfigured' };
}

/**
 * Family B / Q4: tipo de ronda efectivo, distinguiendo moderno de legacy.
 *
 * - Ronda MODERNA autoritativa → manda el `type` persistido en la ronda.
 * - Ronda LEGACY sintetizada por la migración → el `type: 'final'` que la migración
 *   inventó NO debe enmascarar la configuración de la modalidad; manda `modality.roundType`.
 *
 * Se resuelve aquí (capa de tipo efectivo) y no reescribiendo datos históricos, para no
 * alterar la migración persistida ni crear un segundo sistema de tipo de ronda.
 */
function resolveEffectiveRoundType(
  round: Round | undefined,
  modality: Modality,
  rounds: Round[] | undefined
) {
  if (round && !isLegacyDefaultRound(round, rounds)) {
    return round.type ?? modality.roundType;
  }
  return modality.roundType;
}

const MAX_CRITERIA_PER_SCORE = 100;
/**
 * Techo de la escala configurable. No es la escala por defecto (esa vive en la
 * configuración de la competencia): solo impide que un valor absurdo como 1000 se
 * cuele como «escala válida» y desactive de hecho el control de rango.
 */
export const MAX_SUPPORTED_SCORE = 100;
export const ALLOWED_USER_ROLES: readonly string[] = ['judge', 'admin', 'superadmin'];

/**
 * Hash señuelo para igualar el coste de un login con usuario inexistente.
 * Sin esto, un atacante distingue nombres de usuario válidos midiendo la latencia:
 * el camino «no existe» retornaba antes de ejecutar scrypt.
 */
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

/**
 * Valida `criteriaScores` de una nota y devuelve el promedio de criterios.
 *
 * Es la única puerta de entrada para notas del panel y correcciones administrativas.
 * Se comparte para que ambos caminos apliquen exactamente las mismas reglas: si solo
 * se endurece uno, el otro queda como bypass del P0-3.
 */
export function validateCriteriaScores(
  rawCriteria: unknown,
  state: AppDatabaseState,
  category?: Category,
  modality?: Modality,
  explicitRubric?: Rubric
): { valid: true; average: number; normalized: Record<string, number> } | { valid: false; error: string } {
  if (
    !rawCriteria ||
    typeof rawCriteria !== 'object' ||
    Array.isArray(rawCriteria) ||
    (Object.getPrototypeOf(rawCriteria) !== Object.prototype &&
      Object.getPrototypeOf(rawCriteria) !== null)
  ) {
    return { valid: false, error: 'criteriaScores debe ser un objeto plano de criterio → puntuación.' };
  }

  const entries = Object.entries(rawCriteria as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_CRITERIA_PER_SCORE) {
    return {
      valid: false,
      error: `criteriaScores debe contener entre 1 y ${MAX_CRITERIA_PER_SCORE} criterios.`,
    };
  }

  // 1. Resolver la rúbrica efectiva para la modalidad / categoría
  const effectiveRubric: Rubric | undefined =
    explicitRubric ||
    resolveEffectiveRubric(state, {
      categoryId: category?.id,
      modalityId: modality?.id,
    });

  const activeCriteriaMap = new Map<string, { scaleMin: number; scaleMax: number; name: string }>();

  if (effectiveRubric?.criteria && Array.isArray(effectiveRubric.criteria)) {
    for (const c of effectiveRubric.criteria) {
      if (c.active !== false) {
        activeCriteriaMap.set(canonicalCriterionId(c.id), {
          scaleMin: c.scaleMin,
          scaleMax: c.scaleMax,
          name: c.name,
        });
      }
    }
  } else if (state.criteria && state.criteria.length > 0) {
    const defaultMin = getEffectiveMinScore(state, category, modality);
    const defaultMax = getEffectiveMaxScore(state, category, modality);
    for (const c of state.criteria) {
      if (c.active !== false) {
        activeCriteriaMap.set(canonicalCriterionId(c.id), {
          scaleMin: defaultMin,
          scaleMax: defaultMax,
          name: c.name,
        });
      }
    }
  }

  const effectiveMaxScore = getEffectiveMaxScore(state, category, modality);
  const normalized: Record<string, number> = {};
  let sum = 0;

  for (const [criterionId, rawValue] of entries) {
    const canonicalId = canonicalCriterionId(criterionId);

    // Duplicados
    if (Object.prototype.hasOwnProperty.call(normalized, canonicalId)) {
      return {
        valid: false,
        error: `Criterio duplicado en criteriaScores: "${canonicalId}" aparece más de una vez (incluye alias).`,
      };
    }

    // Comprobar pertenencia a la lista blanca si hay criterios activos definidos
    if (activeCriteriaMap.size > 0 && !activeCriteriaMap.has(canonicalId)) {
      return {
        valid: false,
        error: `Criterio desconocido o inactivo en criteriaScores: "${criterionId}".`,
      };
    }
    if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
      return {
        valid: false,
        error: `La puntuación del criterio "${criterionId}" debe ser un número finito.`,
      };
    }
    if (!hasMaxTwoDecimals(rawValue)) {
      return {
        valid: false,
        error: `La puntuación del criterio "${criterionId}" no puede tener más de dos decimales.`,
      };
    }

    const bounds = activeCriteriaMap.get(canonicalId);
    const criterionMax = bounds?.scaleMax ?? effectiveMaxScore;

    if (rawValue < 0 || rawValue > criterionMax) {
      return {
        valid: false,
        error: `La puntuación del criterio "${criterionId}" debe estar entre 0.00 y ${criterionMax.toFixed(2)}.`,
      };
    }
    normalized[canonicalId] = rawValue;
    sum += rawValue;
  }

  // P0-3: con rúbrica configurada, el conjunto enviado debe ser EXACTAMENTE el activo.
  if (activeCriteriaMap.size > 0) {
    const missing = [...activeCriteriaMap.keys()].filter((id) => !(id in normalized));
    if (missing.length > 0) {
      return {
        valid: false,
        error: `Faltan criterios activos en criteriaScores: ${missing.map((id) => `"${id}"`).join(', ')}.`,
      };
    }
  }

  return { valid: true, average: sum / entries.length, normalized };
}

export const DEFAULT_DB_FILE = path.resolve(process.cwd(), 'server_db.json');

export interface ProcessedOperationRecord {
  idempotencyKey: string;
  operationType: 'submit_score' | 'mark_absent';
  userId: string;
  payloadFingerprint?: string;
  statusCode: number;
  responseBody: any;
  createdAt: string;
  /**
   * Marca una operacion que fue absorbida por una decision de mesa de control (hoy,
   * un traslado de calificacion). Si el dispositivo del juez reintenta la misma clave,
   * el servidor la reconoce y NO la vuelve a aplicar: en vez de resucitar la nota que el
   * admin traslado, responde que ya fue corregida.
   */
  supersededBy?: string;
}

/**
 * Ventana de "activo" para el monitoreo de la mesa de jueces.
 *
 * Es deliberadamente amplia (30 s) para no generar falsos positivos con red lenta: el
 * sondeo del cliente corre cada 2,5 s, asi que 30 s da margen de sobra para variation de
 * red o un dispositivo que se atasca un momento. Acortarla haria saltar la alerta antes de
 * tiempo, que en un torneo interrumpe a la mesa entera por nada.
 */
const JUDGE_ACTIVE_WINDOW_SECONDS = 30;

export function computeOperationFingerprint(
  operationType: 'submit_score' | 'mark_absent',
  payload: any
): string {
  if (operationType === 'submit_score') {
    const rawScores = payload?.criteriaScores || {};
    const sortedKeys = Object.keys(rawScores).sort();
    const normalizedCriteriaScores: Record<string, number> = {};
    for (const key of sortedKeys) {
      const num = Number(rawScores[key]);
      normalizedCriteriaScores[key] = isNaN(num) ? 0 : Math.round(num * 100) / 100;
    }
    const penaltyNum = Number(payload?.penalty || 0);
    const normalizedPayload = {
      type: 'submit_score',
      dancerId: String(payload?.dancerId || '').trim(),
      criteriaScores: normalizedCriteriaScores,
      penalty: isNaN(penaltyNum) ? 0 : Math.round(penaltyNum * 100) / 100,
      penaltyReason: String(payload?.penaltyReason || '').trim(),
      // F-09: sin esto, una nota normal y una ausencia declaradas con la misma clave
      // compartían huella y la caché de idempotencia respondía con el resultado ajeno.
      didNotShow: payload?.didNotShow === true,
    };
    return crypto.createHash('sha256').update(JSON.stringify(normalizedPayload)).digest('hex');
  } else if (operationType === 'mark_absent') {
    const sortedCriteriaIds = Array.isArray(payload?.criteriaIds)
      ? [...payload.criteriaIds].map(String).sort()
      : [];
    const normalizedPayload = {
      type: 'mark_absent',
      dancerId: String(payload?.dancerId || '').trim(),
      criteriaIds: sortedCriteriaIds,
    };
    return crypto.createHash('sha256').update(JSON.stringify(normalizedPayload)).digest('hex');
  }
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export interface ServerDatabaseState extends Omit<AppDatabaseState, 'users'> {
  users: ServerUser[];
  dismissedDebateVoteIds?: string[];
  processedOperations?: Record<string, ProcessedOperationRecord>;
  /**
   * Trazabilidad oficial de quién hizo qué. Es la base del requisito 9 del contrato de
   * dominio ("Auditoría y Transparencia") y de cualquier acta que la organización
   * necesite presentar después de un torneo.
   *
   * El append es solo-añadir: las entradas nunca se editan ni se borran.
   */
  auditLog?: AuditLogEntry[];
}

/**
 * Añade una entrada de auditoría. No es una operación de lectura ni de actualización:
 * el registro es append-only para que un resultado oficial pueda reconstruirse.
 */
export function appendAuditEntry(
  state: ServerDatabaseState,
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'>
): AuditLogEntry {
  if (!state.auditLog) state.auditLog = [];
  const full: AuditLogEntry = {
    ...entry,
    id: `aud-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
  };
  state.auditLog.push(full);
  return full;
}

/**
 * Normaliza el mapa completo de resoluciones de empate (Step 3I, §24).
 *
 * Se aplica a entradas NO confiables (backup restaurado, proyección SQLite) para que
 * un registro malformado nunca llegue al estado servido. Fail-closed: lo que no es un
 * objeto válido se descarta; lo que sí lo es se conserva con sus campos saneados.
 */
export function normalizeTieResolutionsMap(
  raw: unknown
): Record<string, any> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const output: Record<string, any> = {};
  for (const [key, record] of Object.entries(raw as Record<string, unknown>)) {
    const normalized = normalizeTieResolutionRecord(record);
    if (normalized) output[key] = normalized;
  }
  return output;
}

export interface CreateAppOptions {  dbPath?: string;
  inMemory?: boolean;
  isProduction?: boolean;
  skipDemoSeed?: boolean;
  bootstrapSecret?: string;
  store?: StateStore;
  /** Puerto de escucha. Solo lo usa `startServer`; permite tests en puerto efímero. */
  port?: number;
  /** Directorio de estáticos en producción. Solo `startServer`; permite tests herméticos. */
  distPath?: string;
}

/**
 * P0-2: manejador de errores común. Express devolvía HTML con el stack en desarrollo y
 * un HTML genérico en producción. Aquí todo error de `/api/*` sale como JSON sin stack y
 * con el código HTTP correcto (400 para JSON malformado, 413 para cuerpo grande, 500 para
 * lo inesperado).
 */
export function apiErrorHandler(
  err: any,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const errorType = err?.type;
  if (err instanceof SyntaxError && (errorType === 'entity.parse.failed' || 'body' in err)) {
    res.status(400).json({ error: 'JSON malformado en el cuerpo de la petición.', code: 'invalid_json' });
    return;
  }
  if (errorType === 'entity.too.large') {
    res.status(413).json({
      error: 'El cuerpo de la petición supera el límite permitido.',
      code: 'payload_too_large',
    });
    return;
  }

  const status =
    typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;

  if (status >= 500) {
    console.error('Error no controlado en la API:', err);
    res.status(500).json({ error: 'Error interno del servidor.', code: 'internal_error' });
    return;
  }

  res.status(status).json({ error: 'La petición no pudo procesarse.', code: 'request_error' });
}

export function createDatabaseBackup(filePath: string): string | null {
  return createVerifiedDatabaseBackup(filePath);
}

function initializeUsers(isProduction: boolean, skipDemoSeed: boolean): ServerUser[] {
  if (isProduction || skipDemoSeed) {
    // In production or when demo seed is disabled, do not create default demo accounts!
    return [];
  }
  // Local development mode: seed known demo passwords
  return INITIAL_USERS.map((u) => {
    const rawPass = DEFAULT_USER_PASSWORDS[u.username] || u.username;
    return {
      ...u,
      passwordHash: hashPassword(rawPass),
    };
  });
}

export function migrateState(rawState: any, isProduction: boolean, skipDemoSeed: boolean): ServerDatabaseState {
  /*
   * Step 3G (ADR-3G-014a/b y ADR-3G-005): la guardia corre en la ENTRADA.
   *
   * Antes, `migrateStateV1ToV2` solo retornaba temprano con `schemaVersion === 2`;
   * un estado V3 o V4 entraba en la síntesis legacy, se reescribía como V2 y el
   * siguiente `persist()` guardaba en disco rondas, rúbrica y reglamento inventados.
   * Y una clave fuera de la whitelist se descartaba en silencio al construir `base`.
   * Ahora ambas cosas fallan cerrado antes de sintetizar nada: el archivo no se
   * reescribe y el arranque se detiene con diagnóstico.
   */
  if (rawState && typeof rawState === 'object' && !Array.isArray(rawState)) {
    assertSupportedStateKeys(rawState);
    assertSupportedSchemaVersion(rawState);
  }

  let users: ServerUser[] = [];

  if (Array.isArray(rawState.users)) {
    if (isProduction) {
      // In production mode:
      // 1. Any demo superadmin with known demo key must be purged so it doesn't block bootstrap and doesn't allow access.
      // 2. Any other demo user with a known demo key has their password invalidated (passwordHash: '') so it doesn't allow access with demo keys.
      // 3. Any non-demo user or user with custom password is preserved intact with its credentials and settings.
      for (const u of rawState.users) {
        const isDemoWithKnownKey = isDemoUserWithKnownKey(u);
        if (isDemoWithKnownKey && u.role === 'superadmin') {
          // Omit demo superadmin so it cannot authenticate and does not block legitimate bootstrap
          continue;
        }

        let passwordHash = u.passwordHash;
        if (isDemoWithKnownKey) {
          // Invalidate demo credentials for judges/admins
          passwordHash = '';
        } else if (!passwordHash) {
          passwordHash = '';
        }

        users.push({
          id: u.id,
          username: u.username,
          name: u.name,
          role: u.role,
          judgeIndex: u.judgeIndex,
          passwordHash,
        });
      }
    } else {
      // Local development mode: allow demo passwords, seed if missing
      users = rawState.users.map((u: any) => {
        let passwordHash = u.passwordHash;
        if (!passwordHash) {
          if (skipDemoSeed) {
            passwordHash = '';
          } else {
            const plain = u.password || DEFAULT_USER_PASSWORDS[u.username] || u.username;
            passwordHash = hashPassword(plain);
          }
        }
        return {
          id: u.id,
          username: u.username,
          name: u.name,
          role: u.role,
          judgeIndex: u.judgeIndex,
          passwordHash,
        };
      });
    }
  } else {
    users = initializeUsers(isProduction, skipDemoSeed);
  }

  const base: any = {
    competition:
      typeof rawState.competition === 'object' && rawState.competition !== null
        ? rawState.competition
        : { minScore: 5.0, maxScore: 10.0 },
    users,
    categories: Array.isArray(rawState.categories) ? rawState.categories : INITIAL_CATEGORIES,
    criteria: Array.isArray(rawState.criteria) ? rawState.criteria : INITIAL_CRITERIA,
    dancers: Array.isArray(rawState.dancers) ? rawState.dancers : INITIAL_DANCERS,
    scores: Array.isArray(rawState.scores) ? rawState.scores : [],
    podiumVotes: Array.isArray(rawState.podiumVotes) ? rawState.podiumVotes : [],
    debateMessages: Array.isArray(rawState.debateMessages) ? rawState.debateMessages : [],
    judgeActiveDancers: rawState.judgeActiveDancers || {},
    dismissedDebateVoteIds: Array.isArray(rawState.dismissedDebateVoteIds) ? rawState.dismissedDebateVoteIds : [],
    tieResolutions:
      typeof rawState.tieResolutions === 'object' && rawState.tieResolutions !== null && !Array.isArray(rawState.tieResolutions)
        ? rawState.tieResolutions
        : {},
    processedOperations:
      typeof rawState.processedOperations === 'object' && rawState.processedOperations !== null && !Array.isArray(rawState.processedOperations)
        ? rawState.processedOperations
        : {},
    // La trazabilidad se conserva al reiniciar. Si el archivo no la tiene, arranca vacía
    // (bases anteriores a esta función), pero nunca se descarta una existente.
    auditLog: Array.isArray(rawState.auditLog) ? rawState.auditLog : [],
    scoreReviewRequests: Array.isArray(rawState.scoreReviewRequests) ? rawState.scoreReviewRequests : [],
    version: rawState.version || 1,
    schemaVersion: rawState.schemaVersion,
    competitions: rawState.competitions,
    editions: rawState.editions,
    rulesets: rawState.rulesets,
    rulesetVersions: rawState.rulesetVersions,
    rubrics: rawState.rubrics,
    penaltyDefinitions: rawState.penaltyDefinitions,
    rounds: rawState.rounds,
    roundSnapshots: rawState.roundSnapshots,
    // Colección de nivel de ronda (Step 3F): sin esta entrada los datos se
    // perderían en silencio al reiniciar (Riesgo R1 del contrato).
    qualifications: rawState.qualifications,
    qualificationHistory: rawState.qualificationHistory,
  };

  return migrateStateV2ToV3(migrateStateV1ToV2(base));
}

export function createApp(options: CreateAppOptions = {}) {
  const isProduction = options.isProduction ?? (process.env.NODE_ENV === 'production');
  const inMemory = options.inMemory ?? false;
  const skipDemoSeed = options.skipDemoSeed ?? false;
  const dbFile = inMemory ? null : (options.dbPath || DEFAULT_DB_FILE);
  const configuredBootstrapSecret = options.bootstrapSecret ?? process.env.BOOTSTRAP_SECRET;

  const store: StateStore =
    options.store ??
    new JsonStateStore({
      filePath: dbFile,
      inMemory,
      isProduction,
      skipDemoSeed,
      migrator: migrateState,
    });

  let appState: ServerDatabaseState = store.getState();

  function persistState(isMigration = false) {
    try {
      store.persist({ isMigration });
    } catch (err) {
      console.error(`Error persistiendo base de datos en ${store.getFilePath() || 'memoria'}:`, err);
      throw err;
    }
  }


/**
 * Campos RESERVADOS por el servidor dentro de una nota (Step 3F, D2/D8).
 *
 * - `isQualified`: la clasificación es un resultado DERIVADO a nivel de ronda
 *   (Step 3F, D2/ADR-3F-002). NUNCA se persiste dentro de `ScoreSubmission`: si
 *   viviera en la nota, una escritura de juez podría mutar la clasificación.
 * - Las marcas de corrección administrativa y de revisión las escribe
 *   exclusivamente el servidor. Aceptarlas desde el cuerpo del cliente
 *   permitiría a un juez marcar su propia nota como corrección de mesa de
 *   control y saltarse el control de concurrencia.
 */
const RESERVED_SCORE_FIELDS = [
  'isQualified',
  'isAdministrativeCorrection',
  'administrativeCorrectionByUserId',
  'administrativeCorrectionAt',
  'administrativeCorrectionReason',
  'updatedBySuperAdminAt',
  'superAdminOverrideReason',
  'revision',
] as const;

function stripReservedScoreFields<T extends Record<string, any>>(payload: T): T {
  if (!payload || typeof payload !== 'object') return payload;
  const clean: any = { ...payload };
  for (const field of RESERVED_SCORE_FIELDS) {
    delete clean[field];
  }
  return clean;
}

  // Sanitized public state: only safe User fields, never password or passwordHash, and omit internal idempotency cache
  function getPublicState(role?: string, userId?: string): AppDatabaseState {
    // Se retiran del estado compartido tanto la caché de idempotencia (interna) como
    // el registro de auditoría: este último solo se sirve por GET /api/audit, restringido
    // a mesa de control. Un juez no necesita el historial completo de correcciones
    // ajenas, y colarlo en /api/state ampliaría la superficie de datos sin motivo.
    const { processedOperations, auditLog, ...cleanState } = appState;
    return {
      ...cleanState,
      // GATE-A: la configuración de rondas se entrega completa a la mesa de control y
      // recortada a los jueces (cupos de clasificación, metadatos, quórum, versión).
      rounds: (appState.rounds || []).map((r) => {
        const sanitized = sanitizeRoundForRole(
          r,
          role || 'judge',
          resolveRoundAdditionalMedalists(r, appState.categories, appState.roundSnapshots)
        );
        /*
         * Step 3I (§22 / AC-3I-19): validez DERIVADA de la resolución, para que la UI
         * no tenga que confiar en el `status` persistido (que sólo cambia en los tres
         * puntos durables). Un registro `active` cuya firma ya no coincide se reporta
         * como no válido sin filtrar la firma ni el corte de clasificación.
         *
         * Sólo se calcula cuando la ronda TIENE un registro: es el único caso en que el
         * cliente no puede deducir la respuesta, y evita recalcular la proyección
         * material de todas las rondas en cada lectura de estado.
         */
        try {
          if (!getTieResolutionRecord(r, appState)) return sanitized;
          const requirement = evaluateRoundDeliberationRequirement(r, appState);
          return {
            ...sanitized,
            deliberation: {
              required: requirement.required,
              hasDebateTies: requirement.hasDebateTies,
              resolutionRecorded: requirement.resolutionRecorded,
              resolutionStatus: requirement.resolutionStatus,
              resolutionValid: requirement.resolutionValid,
            },
          };
        } catch {
          return sanitized;
        }
      }),
      /*
       * El mapa de snapshots ALSO se recorta: sin esto, el snapshot completo
       * (rúbrica, escala, penalizaciones, cuórum congelado, cupos, regla de corte y
       * metadatos) llegaría al juez por esta vía y anularía el recorte de `rounds`.
       */
      roundSnapshots: Object.fromEntries(
        Object.entries(appState.roundSnapshots || {}).map(([roundId, snapshot]) => [
          roundId,
          sanitizeSnapshotForRole(snapshot, role || 'judge'),
        ])
      ),
      categories: sanitizeCategoriesForRole(appState.categories, role || 'judge'),
      editions: sanitizeEditionsForRole(appState.editions, role || 'judge'),
      // La clasificación de una ronda no se vuelca en el estado compartido: el juez
      // consulta la de SU ronda por el endpoint de cualificación, con autorización.
      qualifications:
        role === 'admin' || role === 'superadmin' ? appState.qualifications : undefined,
      qualificationHistory:
        role === 'admin' || role === 'superadmin' ? appState.qualificationHistory : undefined,
      /*
       * Step 3H / ADR-3H-001: el endpoint dedicado
       * `GET /api/scores/review-requests` ya acota las solicitudes a las del juez
       * autenticado, pero `/api/state` las volcaba TODAS a través de `...cleanState`,
       * anulando ese recorte. Se aplica aquí la MISMA regla (ADR-3H-003: una sola
       * semántica de visibilidad, defensa en profundidad):
       *   juez → solo las suyas · admin/superadmin → todas.
       * El estado persistido no cambia: es un recorte de proyección.
       */
      scoreReviewRequests:
        role === 'admin' || role === 'superadmin'
          ? appState.scoreReviewRequests || []
          : (appState.scoreReviewRequests || []).filter(
              (r) => Boolean(userId) && r.judgeId === userId
            ),
      users: appState.users.map((u) => ({
        id: u.id,
        username: u.username,
        name: u.name,
        role: u.role,
        judgeIndex: u.judgeIndex,
      })),
      dismissedDebateVoteIds: appState.dismissedDebateVoteIds || [],
      /*
       * Step 3I (GATE-C): las resoluciones de empate se recortan por rol. El binding
       * transporta la firma material, que incluye el corte de clasificación.
       */
      tieResolutions: sanitizeTieResolutionsForRole(appState.tieResolutions, role || 'judge'),
    };
  }

  const app = express();
  app.locals.store = store;
  app.disable('x-powered-by');

  /*
   * P1-8-risk: `req.ip` solo es fiable detrás de un proxy declarado. Sin esta opción,
   * todos los clientes comparten la IP del proxy y un cubo de IP bloquea a la sala
   * entera. No se activa por defecto: confiar en X-Forwarded-For sin proxy delante
   * permite saltarse el límite falsificando la cabecera.
   */
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy) {
    app.set('trust proxy', trustProxy === 'true' ? 1 : trustProxy === 'false' ? false : trustProxy);
  }

  /*
   * P0-2: cabeceras de seguridad.
   *
   * No se usa `helmet` para no introducir una dependencia nueva en esta fase. En
   * producción se aplica una CSP restrictiva; en desarrollo solo `frame-ancestors`,
   * porque Vite/HMR inyecta scripts y un websocket que una CSP estricta rompería.
   */
  app.use((req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; " +
          "img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
          "script-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self' blob:"
      );
    } else {
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    }
    next();
  });

  /*
   * H3: el parser global de 10 MB se ejecutaba ANTES de autenticar, en cualquier ruta
   * (incluido un POST anónimo a /api/auth/login o a una ruta inexistente). 4 MB cubre
   * con holgura el estado real (14 KB) y un respaldo razonable, y acota la amplificación.
   */
  app.use(express.json({ limit: '4mb' }));

  /*
   * H10 / F1 / P0-2: en desarrollo Vite sirve el directorio raíz del proyecto, lo que
   * dejaba `server_db.json` (con hashes), el propio código del servidor y sus source maps
   * accesibles por HTTP a cualquiera en la LAN. Se bloquean antes de montar Vite, en todos
   * los entornos. En producción el static nunca sirve estos archivos, pero la lista se
   * aplica igual: la defensa no depende de dónde esté montado el frontend.
   */
  app.use((req: Request, res: Response, next) => {
    const normalizedPath = normalizePathForSecurityCheck(req.path);
    const forbidden =
      normalizedPath === '/server_db.json' ||
      normalizedPath.startsWith('/server_db.') ||
      normalizedPath.includes('.backup-') ||
      normalizedPath === '/.env' ||
      normalizedPath.startsWith('/.env.') ||
      normalizedPath.endsWith('.map') ||
      normalizedPath === '/server.ts' ||
      normalizedPath === '/server.js' ||
      normalizedPath === '/src/server' ||
      normalizedPath.startsWith('/src/server/') ||
      normalizedPath === '/.git' ||
      normalizedPath.startsWith('/.git/') ||
      normalizedPath === '/package.json' ||
      normalizedPath === '/package-lock.json' ||
      normalizedPath === '/bun.lock' ||
      normalizedPath === '/bun.lockb' ||
      normalizedPath === '/tsconfig.json' ||
      normalizedPath === '/vite.config.ts' ||
      normalizedPath === '/vite.config.js';
    if (forbidden) {
      res.status(404).json({ error: 'Recurso no encontrado.' });
      return;
    }
    next();
  });

  app.use(authMiddleware as any);

  /*
   * P1-7: revalidación de sesión en cada petición.
   *
   * La sesión guarda una copia del rol en el momento del login. Sin refrescarla, un
   * usuario degradado o eliminado conservaba sus permisos hasta 24 h, y `GET
   * /api/auth/me` podía discrepar de `requireRole`. Aquí se resuelve el usuario actual
   * y, si ya no existe, se invalida la sesión. El borrado proactivo de sesiones al
   * cambiar roles ocurre además en `PUT /api/users`.
   */
  app.use((req: AuthenticatedRequest, res: Response, next) => {
    const session = req.sessionUser;
    if (!session) {
      next();
      return;
    }
    const currentUser = appState.users.find((u) => u.id === session.userId);
    if (!currentUser) {
      const token = extractToken(req);
      if (token) deleteSession(token);
      req.sessionUser = undefined;
      next();
      return;
    }
    session.role = currentUser.role;
    session.username = currentUser.username;
    session.name = currentUser.name;
    session.judgeIndex = currentUser.judgeIndex;
    next();
  });

  // Health check (public)
  app.get('/api/health', (req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Auth: check current session using cookie
  app.get('/api/auth/me', (req: AuthenticatedRequest, res: Response) => {
    if (!req.sessionUser) {
      res.json({ authenticated: false });
      return;
    }
    const publicUser = appState.users.find((u) => u.id === req.sessionUser!.userId);
    if (!publicUser) {
      res.json({ authenticated: false });
      return;
    }
    const safeUser: User = {
      id: publicUser.id,
      username: publicUser.username,
      name: publicUser.name,
      role: publicUser.role,
      judgeIndex: publicUser.judgeIndex,
    };
    res.json({ authenticated: true, user: safeUser });
  });

  // Admin/SuperAdmin: list available judges for panel assignment
  app.get(
    '/api/judges',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const judges = appState.users
        .filter((u) => u.role === 'judge')
        .map((u) => ({
          id: u.id,
          username: u.username,
          name: u.name,
          judgeIndex: u.judgeIndex,
        }));
      res.json({ judges });
    }
  );

  // Auth: login (single session strategy: HttpOnly cookie ONLY, NO token in JSON response)
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const { username, password } = req.body || {};
    if (
      typeof username !== 'string' ||
      typeof password !== 'string' ||
      !username.trim() ||
      !password
    ) {
      res.status(400).json({ error: 'Usuario y contraseña requeridos' });
      return;
    }

    const normalizedUsername = username.trim().toLowerCase();
    const ipRateKey = `ip:${req.ip}`;
    const userRateKey = `user:${normalizedUsername}`;
    const rateKeys = [ipRateKey, userRateKey];

    /*
     * P1-8-risk: solo el cubo de IP bloquea ANTES de verificar la contraseña. Si el cubo
     * de usuario también lo hiciera, cualquiera que conociera un nombre de usuario podría
     * dejar fuera a su dueño enviando intentos fallidos desde otra máquina: un bloqueo
     * permanente y trivial de la cuenta. El cubo de usuario se sigue registrando (limita
     * la fuerza bruta distribuida) pero no impide que la contraseña correcta entre.
     */
    const ipRemaining = getLoginBlockRemainingMs(ipRateKey);
    if (ipRemaining > 0) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(ipRemaining / 1000))));
      res.status(429).json({
        error: 'Demasiados intentos de inicio de sesión. Intente de nuevo más tarde.',
      });
      return;
    }
    const userThrottled = getLoginBlockRemainingMs(userRateKey) > 0;

    const user = appState.users.find(
      (u) => u.username.toLowerCase() === normalizedUsername
    );

    // Se verifica SIEMPRE, incluso si el usuario no existe, contra un hash señuelo.
    // Así el tiempo de respuesta no revela qué nombres de usuario son válidos y el
    // event loop no se bloquea (scrypt asíncrono).
    const passwordOk = await verifyPasswordAsync(
      password,
      user?.passwordHash || DUMMY_PASSWORD_HASH
    );

    if (!user || !user.passwordHash || !passwordOk) {
      rateKeys.forEach(registerLoginFailure);
      res.status(401).json({ error: 'Credenciales inválidas' });
      return;
    }

    // In production, reject any default demo passwords
    if (isProduction && DEFAULT_USER_PASSWORDS[user.username] && DEFAULT_USER_PASSWORDS[user.username] === password) {
      rateKeys.forEach(registerLoginFailure);
      res.status(401).json({ error: 'Credenciales de demostración no permitidas en entorno de producción.' });
      return;
    }

    // P1-8-risk: aceptado aunque el cubo de usuario esté saturado, porque la contraseña
    // verificada es correcta. Queda constancia para distinguir abuso de bloqueo legítimo.
    if (userThrottled && user) {
      console.info(
        `Inicio de sesión aceptado para "${normalizedUsername}" con el cubo de usuario saturado ` +
          '(protección anti-bloqueo por nombre de usuario).'
      );
    }

    rateKeys.forEach(clearLoginFailures);

    const token = createSession(user);
    res.setHeader(
      'Set-Cookie',
      `danza_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${isProduction ? '; Secure' : ''}`
    );

    const safeUser: User = {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      judgeIndex: user.judgeIndex,
    };
    // Strictly return only public user information, NO token field in JSON
    res.json({ success: true, user: safeUser });
  });

  // Auth: logout (clears session and cookie)
  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = extractToken(req);
    if (token) {
      deleteSession(token);
    }
    res.setHeader('Set-Cookie', 'danza_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    res.json({ success: true });
  });

  // Auth: Bootstrap initial superadmin (strictly one-time use with external authorization secret via X-Bootstrap-Secret header ONLY)
  app.post('/api/auth/bootstrap-superadmin', (req: Request, res: Response) => {
    // 1. External authorization secret check
    if (!configuredBootstrapSecret || !configuredBootstrapSecret.trim()) {
      res.status(403).json({
        error: 'El bootstrap no está habilitado. Se requiere configurar la variable de entorno BOOTSTRAP_SECRET fuera de la base de datos.',
      });
      return;
    }

    // Must be sent exclusively in X-Bootstrap-Secret header.
    // Requests that only provide it in the body or Authorization header are rejected.
    const rawHeaderSecret = req.headers['x-bootstrap-secret'];
    const providedSecret = typeof rawHeaderSecret === 'string' ? rawHeaderSecret.trim() : null;

    if (!providedSecret || !timingSafeCompare(providedSecret, configuredBootstrapSecret.trim())) {
      res.status(401).json({
        error: 'No autorizado. Secreto de bootstrap ausente o inválido en la cabecera X-Bootstrap-Secret.',
      });
      return;
    }

    // 2. Strictly one-time use check: only allowed if no superadmin exists
    const hasSuperAdmin = appState.users.some((u) => u.role === 'superadmin');
    if (hasSuperAdmin) {
      res.status(403).json({
        error: 'El superadministrador inicial ya fue creado. Este procedimiento es de un solo uso.',
      });
      return;
    }

    const { username, name, password } = req.body || {};
    if (!username || typeof username !== 'string' || username.trim().length < 3) {
      res.status(400).json({ error: 'El nombre de usuario debe tener al menos 3 caracteres.' });
      return;
    }
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'El nombre debe tener al menos 2 caracteres.' });
      return;
    }

    // 3. Documented password strength rule validation
    const passCheck = validatePasswordStrength(password, username);
    if (!passCheck.valid) {
      res.status(400).json({ error: passCheck.error });
      return;
    }

    const cleanUsername = username.trim().toLowerCase();
    const cleanPassword = password.trim();

    const newSuperAdmin: ServerUser = {
      id: `usr-superadmin-${Date.now()}`,
      username: cleanUsername,
      name: name.trim(),
      role: 'superadmin',
      passwordHash: hashPassword(cleanPassword),
    };

    appState.users.push(newSuperAdmin);
    appState.version = (appState.version || 0) + 1;
    persistState();

    const safeUser: User = {
      id: newSuperAdmin.id,
      username: newSuperAdmin.username,
      name: newSuperAdmin.name,
      role: newSuperAdmin.role,
    };

    res.json({
      success: true,
      message: 'Superadministrador inicial configurado exitosamente.',
      user: safeUser,
    });
  });

  // Read: get authoritative database state (requires authentication)
  app.get('/api/state', requireAuth as any, (req: AuthenticatedRequest, res: Response) => {
    res.json(getPublicState(req.sessionUser!.role, req.sessionUser!.userId));
  });

  // Write: DISALLOW global state overwrite for security
  app.post('/api/state', (req: Request, res: Response) => {
    res.status(403).json({
      error: 'La sobrescritura global del estado ha sido deshabilitada por seguridad. Utilice operaciones atómicas autorizadas.',
    });
  });

  // --- ATOMIC AUTHORIZED ENDPOINTS ---

  // Submit score by assigned judge only
  app.post(
    '/api/scores',
    requireAuth as any,
    requireRole('judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      if (req.sessionUser!.role !== 'judge') {
        res.status(403).json({
          error: 'Solo los jueces asignados pueden emitir calificaciones desde su sesión.',
        });
        return;
      }

      const submission = stripReservedScoreFields(req.body?.submission || req.body);
      if (!submission || !submission.dancerId) {
        res.status(400).json({ error: 'Datos de calificación incompletos' });
        return;
      }

      // Check server idempotency key to prevent duplicate scores upon retry or server restart
      const idempotencyKey =
        (req.headers['x-idempotency-key'] as string) ||
        (req.headers['idempotency-key'] as string) ||
        submission.idempotencyKey;

      if (idempotencyKey && appState.processedOperations?.[idempotencyKey]) {
        const cached = appState.processedOperations[idempotencyKey];
        if (cached.userId !== req.sessionUser!.userId) {
          res.status(403).json({
            error: 'La clave de idempotencia especificada pertenece a otro usuario.',
          });
          return;
        }

        const currentFingerprint = computeOperationFingerprint('submit_score', submission);
        if (
          cached.operationType !== 'submit_score' ||
          (cached.payloadFingerprint && cached.payloadFingerprint !== currentFingerprint)
        ) {
          res.status(409).json({
            error: 'Conflicto de idempotencia: la clave especificada ya fue utilizada con otra operación o contenido diferente.',
          });
          return;
        }

        res.status(cached.statusCode).json(cached.responseBody);
        return;
      }

      // Enforce judge identity strictly from session
      if (submission.judgeId && submission.judgeId !== req.sessionUser!.userId) {
        res.status(403).json({ error: 'No puedes enviar calificaciones en nombre de otro juez' });
        return;
      }
      submission.judgeId = req.sessionUser!.userId;
      submission.judgeName = req.sessionUser!.name;

      // Validate dancer
      const dancer = appState.dancers.find((d) => d.id === submission.dancerId);
      if (!dancer) {
        res.status(400).json({ error: 'El participante especificado no existe' });
        return;
      }

      // Validate modality and assigned judge panel
      const category = appState.categories.find((c) => c.id === dancer.categoryId);
      const modality = category?.modalities.find((m) => m.id === dancer.modalityId);

      const roundResolution = resolveScoringRound(
        appState,
        dancer.modalityId,
        submission.roundId,
        dancer.categoryId
      );
      if (roundResolution.error) {
        res.status(roundResolution.statusCode || 400).json({ error: roundResolution.error });
        return;
      }
      const targetRoundIdOrModality = roundResolution.round?.id || dancer.modalityId;
      const judgeAuth = validateJudgeScoringAuthorization(
        targetRoundIdOrModality,
        submission.judgeId,
        appState,
        { dancerId: dancer.id, modalityId: dancer.modalityId, categoryId: dancer.categoryId }
      );
      if (!judgeAuth.authorized) {
        res.status(judgeAuth.statusCode || 403).json({
          error: judgeAuth.error,
        });
        return;
      }

      // Configurable minimum score and maximum penalty per competition/modality
      const minScore = getEffectiveMinScore(appState, category, modality);
      const effectiveMaxPenalty = getEffectiveMaxPenalty(appState, category, modality);

      // Calculate score according to current rules
      let totalCriteria = submission.totalCriteria;
      let finalScore = submission.finalScore;
      let penalty = submission.penalty || 0;
      let submissionCriteriaScores = submission.criteriaScores;

      if (submission.didNotShow) {
        totalCriteria = 0;
        penalty = 0;
        finalScore = 0;
      } else {
        const rawPenalty =
          submission.penalty !== undefined && submission.penalty !== null
            ? submission.penalty
            : 0;

        if (typeof rawPenalty !== 'number' || !Number.isFinite(rawPenalty)) {
          res.status(400).json({
            error: 'La penalización debe ser un número finito.',
          });
          return;
        }

        if (rawPenalty < 0) {
          res.status(400).json({
            error: 'La penalización no puede ser un valor negativo.',
          });
          return;
        }

        if (!hasMaxTwoDecimals(rawPenalty)) {
          res.status(400).json({
            error: 'La penalización no puede tener más de dos decimales.',
          });
          return;
        }

        if (effectiveMaxPenalty === 0 && rawPenalty > 0) {
          res.status(400).json({
            error: 'Las penalizaciones positivas están deshabilitadas para esta categoría/modalidad.',
          });
          return;
        }

        if (rawPenalty > effectiveMaxPenalty) {
          res.status(400).json({
            error: `La penalización (${rawPenalty.toFixed(2)}) supera el límite máximo permitido (${effectiveMaxPenalty.toFixed(2)}).`,
          });
          return;
        }

        // Dynamic minimum penalty derived from effective policy, falling back to 0.30 for legacy unconfigured state
        const effectiveConfig = resolveCompetitionConfiguration(appState, { roundId: dancer.modalityId });
        const policyMinPenalty = effectiveConfig?.penaltyPolicy?.minPenalty;
        const effectiveMinPenalty = policyMinPenalty !== undefined ? policyMinPenalty : 0.30;

        // Validación autoritativa y anti-falsificación si se especifica penaltyDefinitionId
        const penaltyDefId = (submission as any).penaltyDefinitionId;
        if (penaltyDefId) {
          const penaltyCatalog = effectiveConfig?.penaltyCatalog || appState.penaltyDefinitions || [];
          const canonPenId = canonicalPenaltyId(penaltyDefId);
          const authorDef = penaltyCatalog.find((d) => d.id === canonPenId);
          if (!authorDef) {
            res.status(400).json({
              error: `La penalización "${penaltyDefId}" no existe en el catálogo reglamentario de esta ronda.`,
            });
            return;
          }
          if (authorDef.active === false || authorDef.status === 'deactivated' || authorDef.status === 'archived') {
            res.status(400).json({
              error: `La falta reglamentaria "${authorDef.name}" (${authorDef.code}) está inactiva o archivada y no puede ser aplicada.`,
            });
            return;
          }
          if (Math.abs(rawPenalty - authorDef.deduction) > 0.001) {
            res.status(400).json({
              error: `Deducción falsificada detectada: la falta "${authorDef.name}" tiene una deducción reglamentaria de ${authorDef.deduction.toFixed(2)}, pero se envió ${rawPenalty.toFixed(2)}.`,
            });
            return;
          }
        }

        if (rawPenalty > 0 && effectiveMinPenalty > 0 && rawPenalty < effectiveMinPenalty) {
          res.status(400).json({
            error: `La penalización mínima es ${effectiveMinPenalty.toFixed(2)} (o 0.00 sin penalización).`,
          });
          return;
        }

        const criteriaValidation = validateCriteriaScores(
          (submission as any).criteriaScores,
          appState,
          category,
          modality
        );
        if (!criteriaValidation.valid) {
          res.status(400).json({ error: criteriaValidation.error });
          return;
        }
        const avg = criteriaValidation.average;

        // P0-3: se persiste el conjunto normalizado (ids canónicos), no las claves
        // arbitrarias del cliente.
        submissionCriteriaScores = criteriaValidation.normalized;

        penalty = roundToPrecision(rawPenalty, 2);
        totalCriteria = roundToPrecision(avg, 2);
        const net = roundToPrecision(totalCriteria - penalty, 2);

        // Si restar la penalización deja la nota por debajo del mínimo, se rechaza
        // No se recorta ni se eleva artificialmente al mínimo
        if (net < minScore) {
          res.status(400).json({
            error: `La penalización (${penalty.toFixed(2)}) reduce la nota por debajo del mínimo configurado (${minScore.toFixed(2)}). Nota neta resultante: ${net.toFixed(2)}. Penalización rechazada.`,
          });
          return;
        }

        finalScore = net;
      }

      const newSubmission: ScoreSubmission = {
        ...submission,
        // Se persiste el id canónico de la ronda resuelta (nunca la clave cruda del
        // cliente). Es lo que permite que el quórum cuente notas por ronda y no por
        // modalidad cuando una modalidad tiene varias rondas.
        ...(judgeAuth.roundId ? { roundId: judgeAuth.roundId } : {}),
        criteriaScores: submissionCriteriaScores,
        totalCriteria,
        penalty,
        finalScore,
        // NEW-02: el id lo genera el servidor. Un id del cliente permitía colisionar con
        // una nota existente y, con ella, sobrescribir la de otro juez vía DELETE/PUT.
        id: '',
        timestamp: new Date().toISOString(),
        confirmed: true,
        idempotencyKey: idempotencyKey || submission.idempotencyKey,
      };

      // Atomic update or insert
      const idx = findScoreIndex(
        appState.scores,
        {
          roundId: judgeAuth.roundId,
          dancerId: newSubmission.dancerId,
          judgeId: newSubmission.judgeId,
        },
        appState.rounds,
        dancer.categoryId
      );
      newSubmission.id =
        idx >= 0
          ? appState.scores[idx].id
          : `score-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      // Instantánea de la versión anterior para el asiento de auditoría. Se declara antes
      // de cualquier escritura para que no dependa del orden.
      let previousScoreSnapshot: Record<string, unknown> | null = null;
      // Marca explícita de que el juez está reinscribiendo sobre un 409 ya resuelto. Sin
      // ella no se puede distinguir un guardado normal de una resolución de conflicto, y
      // todo guardado posterior al primero quedaba etiquetado como `score_conflict_resolved`.
      const resolvesConflict = submission?.resolvesConflict === true;

      // Control de concurrencia optimista por nota.
      //
      // Sin esto, dos envíos concurrentes del mismo juez se resuelven por orden de
      // llegada: el último pisa al primero sin que nadie se entere. Con `expectedRevision`
      // el servidor rechaza el segundo con 409 y devuelve el estado vigente, de modo que
      // la interfaz pueda mostrar la diferencia y el juez decida.
      //
      // El campo es opcional por compatibilidad: si no llega, se conserva el
      // comportamiento anterior. Los reintentos de la cola offline no llegan aquí porque
      // se resuelven antes contra la caché de idempotencia.
      const expectedRevisionRaw = submission.expectedRevision;
      if (
        expectedRevisionRaw !== undefined &&
        expectedRevisionRaw !== null &&
        typeof expectedRevisionRaw !== 'number' &&
        typeof expectedRevisionRaw !== 'string'
      ) {
        res.status(400).json({ error: 'expectedRevision debe ser un número entero.' });
        return;
      }
      const expectedRevision =
        expectedRevisionRaw === undefined || expectedRevisionRaw === null
          ? undefined
          : Number(expectedRevisionRaw);
      if (expectedRevision !== undefined && !Number.isFinite(expectedRevision)) {
        res.status(400).json({ error: 'expectedRevision debe ser un número finito.' });
        return;
      }

      if (idx >= 0) {
        const currentScore = appState.scores[idx];
        const currentRevision = currentScore.revision || 0;
        const revisionMismatch =
          expectedRevision !== undefined &&
          Number.isFinite(expectedRevision) &&
          expectedRevision !== currentRevision;

        // Una calificación solo puede escribirla su propio juez o, por corrección
        // administrativa, un admin/superadmin. Por eso un desfase de revisión NO siempre
        // es un conflicto:
        //
        // - Si la versión vigente NO es una corrección administrativa, la escribió el
        //   mismo juez (típicamente su propio envío anterior que aún no había
        //   sincronizado). Se acepta y se incrementa: es su nota, no hay tercero.
        // - Si la versión vigente SÍ es una corrección administrativa, otro actor la
        //   cambió deliberadamente. Ahí sí se rechaza con 409 para que nadie pise la
        //   decisión de la mesa de control en silencio.
        const isAdminOverride = currentScore.isAdministrativeCorrection === true;

        // F-08/F-01: si la versión vigente es una corrección administrativa, la ausencia
        // de `expectedRevision` no es «sin opinión»: es un cliente que no puede demostrar
        // qué versión vio. Se rechaza igual que un desfase. Los clientes legacy siguen
        // funcionando sobre notas normales, donde la revisión ausente se acepta.
        const revisionUnknownOnAdminOverride =
          isAdminOverride &&
          (expectedRevision === undefined || !Number.isFinite(expectedRevision));

        if ((revisionMismatch || revisionUnknownOnAdminOverride) && isAdminOverride) {
          // Trazabilidad: queda constancia de que la mesa de control cambió la nota y de
          // que el juez intentó guardar sobre esa versión desactualizada. Sin esto, un
          // conflicto no deja rastro y no se puede reconstruir qué se descartó.
          appendAuditEntry(appState, {
            // NO se rellena roundId: el modelo no tiene entidad Round en el estado
            // ejecutado, y poner aquí un dancerId haría que una consolidación por ronda
            // ordenara participantes dentro de una ronda que no existe.
            participantId: newSubmission.dancerId,
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.name,
            userRole: req.sessionUser!.role,
            action: 'score_conflict_detected',
            details:
              `Conflicto de concurrencia en la calificación de ${newSubmission.dancerId}: la mesa de ` +
              `control corrigió la nota (revisión ${currentRevision}) y el juez intentó guardar sobre la ` +
              `revisión ${expectedRevision ?? 'ausente'}. Se devuelve 409 sin sobrescribir.`,
            previousValue: {
              revision: currentRevision,
              criteriaScores: currentScore.criteriaScores,
              penalty: currentScore.penalty,
              finalScore: currentScore.finalScore,
              isAdministrativeCorrection: true,
            },
            newValue: {
              revision: expectedRevision,
              criteriaScores: newSubmission.criteriaScores,
              penalty: newSubmission.penalty,
              finalScore: newSubmission.finalScore,
            },
          });
          persistState();
          res.status(409).json({
            error:
              'Conflicto de concurrencia: un administrador corrigió esta calificación después de que ' +
              'la cargaste. Revise la versión vigente antes de guardar.',
            conflict: {
              scope: 'score_revision',
              dancerId: newSubmission.dancerId,
              judgeId: newSubmission.judgeId,
              roundId: newSubmission.roundId,
              expectedRevision,
              currentRevision,
              currentScore,
              attemptedScore: {
                criteriaScores: newSubmission.criteriaScores,
                penalty: newSubmission.penalty,
                penaltyReason: newSubmission.penaltyReason,
                didNotShow: newSubmission.didNotShow,
              },
            },
          });
          return;
        }

        newSubmission.revision = currentRevision + 1;
        appState.scores[idx] = newSubmission;
        // Se captura ANTES de sobrescribir: leerlo después devolvía el mismo objeto y
        // `previousValue` quedaba idéntico a `newValue`, con lo que la auditoría no
        // podía reconstruir qué cambió.
        previousScoreSnapshot = {
          revision: currentRevision,
          criteriaScores: currentScore.criteriaScores,
          penalty: currentScore.penalty,
          penaltyReason: currentScore.penaltyReason,
          finalScore: currentScore.finalScore,
          didNotShow: currentScore.didNotShow,
          isAdministrativeCorrection: currentScore.isAdministrativeCorrection === true,
        };
      } else {
        if (expectedRevision !== undefined && Number.isFinite(expectedRevision) && expectedRevision !== 0) {
          // El cliente cree que está actualizando algo que el servidor no tiene.
          res.status(409).json({
            error:
              'Conflicto de concurrencia: el cliente esperaba actualizar una calificación que no existe ' +
              'en el servidor. Vuelva a cargar el estado.',
            conflict: {
              scope: 'score_missing',
              dancerId: newSubmission.dancerId,
              judgeId: newSubmission.judgeId,
              roundId: newSubmission.roundId,
              expectedRevision,
              currentRevision: 0,
              currentScore: null,
              attemptedScore: {
                criteriaScores: newSubmission.criteriaScores,
                penalty: newSubmission.penalty,
                penaltyReason: newSubmission.penaltyReason,
                didNotShow: newSubmission.didNotShow,
              },
            },
          });
          return;
        }

        newSubmission.revision = 1;
        appState.scores.push(newSubmission);
      }

      // Trazabilidad de la calificación aceptada.
      // Cuando la nota estaba en conflicto y el juez decidió reinscribirla, la entrada
      // queda enlazada con el score_conflict_detected correspondiente: se ve quién resolvió,
      // qué se conservó y qué se descartó.
      // Solo se marca como resolución de conflicto cuando el cliente lo declara
      // explícitamente. Inferirlo de `expectedRevision > 0` etiquetaba como "resolvió un
      // conflicto" a CADA guardado normal posterior al primero, y con ello
      // `GET /api/audit?action=score_conflict_resolved` devolvía el torneo entero.
      const resolvedConflict = resolvesConflict;

      appendAuditEntry(appState, {
        participantId: newSubmission.dancerId,
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: resolvedConflict ? 'score_conflict_resolved' : 'score_submission',
        details: resolvedConflict
          ? `El juez resolvió un conflicto reinscribiendo su nota sobre la revisión ${expectedRevision}; ` +
            `la versión ${newSubmission.revision} queda vigente.`
          : `Calificación registrada (revisión ${newSubmission.revision}).`,
        previousValue: previousScoreSnapshot ?? undefined,
        newValue: {
          revision: newSubmission.revision,
          criteriaScores: newSubmission.criteriaScores,
          penalty: newSubmission.penalty,
          penaltyReason: newSubmission.penaltyReason,
          finalScore: newSubmission.finalScore,
          didNotShow: newSubmission.didNotShow,
          idempotencyKey,
        },
      });

      appState.version = (appState.version || 0) + 1;

      /*
       * Step 3F (D10/ADR-3F-010 (iii)): la PRIMERA nota aceptada de la ronda mueve
       * la ronda de `open` a `scoring`. Es el gatillo observable que ya existía:
       * no se inventa ninguna regla nueva de negocio.
       */
      if (judgeAuth.roundId) {
        const scoringRound = getRoundById(judgeAuth.roundId, appState);
        if (scoringRound && scoringRound.status === 'open') {
          beginScoring(scoringRound.id, appState, {
            userId: submission.judgeId,
            userName: submission.judgeName,
            userRole: 'judge',
          });
        }
      }

      const responsePayload = { success: true, score: newSubmission, version: appState.version };

      if (idempotencyKey) {
        if (!appState.processedOperations) {
          appState.processedOperations = {};
        }
        appState.processedOperations[idempotencyKey] = {
          idempotencyKey,
          operationType: 'submit_score',
          userId: req.sessionUser!.userId,
          payloadFingerprint: computeOperationFingerprint('submit_score', submission),
          statusCode: 200,
          responseBody: responsePayload,
          createdAt: new Date().toISOString(),
        };
      }

      /*
       * F-03: la caché de idempotencia no puede sobrevivir a una persistencia fallida.
       * Si el disco no guarda la nota pero la clave queda registrada, el reintento del
       * juez recibe un «éxito» durable que nunca existió. Al fallar se retira la entrada
       * y se propaga el error; el reintento vuelve a escribir de verdad.
       */
      try {
        persistState();
      } catch (persistError) {
        if (idempotencyKey && appState.processedOperations) {
          delete appState.processedOperations[idempotencyKey];
        }
        throw persistError;
      }

      res.json(responsePayload);
    }
  );

  // Submit dancer absence by assigned judge only
  app.post(
    '/api/scores/absent',
    requireAuth as any,
    requireRole('judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      if (req.sessionUser!.role !== 'judge') {
        res.status(403).json({
          error: 'Solo los jueces asignados pueden reportar ausencias desde su sesión.',
        });
        return;
      }

      const { dancerId, criteriaIds = [] } = req.body || {};
      if (!dancerId) {
        res.status(400).json({ error: 'dancerId requerido' });
        return;
      }

      // Check server idempotency key to prevent duplicate absences upon retry or server restart
      const idempotencyKey =
        (req.headers['x-idempotency-key'] as string) ||
        (req.headers['idempotency-key'] as string) ||
        req.body?.idempotencyKey;

      if (idempotencyKey && appState.processedOperations?.[idempotencyKey]) {
        const cached = appState.processedOperations[idempotencyKey];
        if (cached.userId !== req.sessionUser!.userId) {
          res.status(403).json({
            error: 'La clave de idempotencia especificada pertenece a otro usuario.',
          });
          return;
        }

        const currentFingerprint = computeOperationFingerprint('mark_absent', req.body);
        if (
          cached.operationType !== 'mark_absent' ||
          (cached.payloadFingerprint && cached.payloadFingerprint !== currentFingerprint)
        ) {
          res.status(409).json({
            error: 'Conflicto de idempotencia: la clave especificada ya fue utilizada con otra operación o contenido diferente.',
          });
          return;
        }

        res.status(cached.statusCode).json(cached.responseBody);
        return;
      }

      const dancer = appState.dancers.find((d) => d.id === dancerId);
      if (!dancer) {
        res.status(400).json({ error: 'El participante especificado no existe' });
        return;
      }

      const category = appState.categories.find((c) => c.id === dancer.categoryId);
      const modality = category?.modalities.find((m) => m.id === dancer.modalityId);

      const judgeId = req.sessionUser!.userId;
      const judgeName = req.sessionUser!.name;

      const roundResolution = resolveScoringRound(
        appState,
        dancer.modalityId,
        req.body?.roundId,
        dancer.categoryId
      );
      if (roundResolution.error) {
        res.status(roundResolution.statusCode || 400).json({ error: roundResolution.error });
        return;
      }
      const targetRoundIdOrModality = roundResolution.round?.id || dancer.modalityId;
      const judgeAuth = validateJudgeScoringAuthorization(
        targetRoundIdOrModality,
        judgeId,
        appState,
        { dancerId: dancer.id, modalityId: dancer.modalityId, categoryId: dancer.categoryId }
      );
      if (!judgeAuth.authorized) {
        res.status(judgeAuth.statusCode || 403).json({
          error: judgeAuth.error,
        });
        return;
      }

      const zeroCriteria: Record<string, number> = {};
      criteriaIds.forEach((cId: string) => {
        zeroCriteria[cId] = 0;
      });

      const idx = findScoreIndex(
        appState.scores,
        { roundId: judgeAuth.roundId, dancerId, judgeId },
        appState.rounds,
        dancer.categoryId
      );
      const previous = idx >= 0 ? { ...appState.scores[idx] } : null;

      /*
       * DEFECTO CORREGIDO (2026-10-16): este endpoint reemplazaba la nota completa sin
       * mirar `revision` ni `isAdministrativeCorrection`. Si la mesa de control había
       * corregido esa nota y el juez re-reportaba la inasistencia (típico cuando la
       * operación seguía en su cola local), la corrección oficial desaparecía sustituida
       * por ceros, sin 409 y sin asiento de auditoría. Peor: `revision` quedaba
       * `undefined`, con lo que la puerta de concurrencia de esa nota quedaba anulada.
       *
       * Ahora la ausencia pasa por el mismo criterio que el resto de escritores, y deja
       * asiento con el valor anterior.
       */
      const expectedRevisionRaw = req.body?.expectedRevision;
      if (
        expectedRevisionRaw !== undefined &&
        expectedRevisionRaw !== null &&
        typeof expectedRevisionRaw !== 'number' &&
        typeof expectedRevisionRaw !== 'string'
      ) {
        res.status(400).json({ error: 'expectedRevision debe ser un número entero.' });
        return;
      }
      const expectedRevision =
        expectedRevisionRaw === undefined || expectedRevisionRaw === null
          ? undefined
          : Number(expectedRevisionRaw);
      if (expectedRevision !== undefined && !Number.isFinite(expectedRevision)) {
        res.status(400).json({ error: 'expectedRevision debe ser un número finito.' });
        return;
      }

      if (previous) {
        const currentRevision = previous.revision || 0;
        const isAdminOverride = previous.isAdministrativeCorrection === true;
        // F-01/F-08: con una nota vigente, la revisión deja de ser opcional. Sin ella el
        // reporte no puede demostrar qué versión vio y pisaba en silencio una corrección
        // de la mesa de control. Un desfase sobre una nota normal sigue aceptándose
        // porque lo escribe el mismo juez (resincronización offline).
        const revisionUnknown = expectedRevision === undefined;
        const revisionMismatch =
          expectedRevision !== undefined && expectedRevision !== currentRevision;

        if (revisionUnknown || (revisionMismatch && isAdminOverride)) {
          appendAuditEntry(appState, {
            participantId: dancerId,
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.name,
            userRole: req.sessionUser!.role,
            action: 'score_conflict_detected',
            details:
              `Reporte de inasistencia rechazado: la nota vigente del juez ${judgeId} está en la ` +
              `revisión ${currentRevision}${isAdminOverride ? ' (corrección administrativa)' : ''} y el ` +
              `reporte llegó con revisión ${expectedRevision ?? 'ausente'}. No se sobrescribió.`,
            previousValue: {
              revision: currentRevision,
              criteriaScores: previous.criteriaScores,
              penalty: previous.penalty,
              finalScore: previous.finalScore,
              isAdministrativeCorrection: isAdminOverride,
            },
            newValue: { revision: expectedRevision, didNotShow: true, finalScore: 0 },
          });
          persistState();
          res.status(409).json({
            error: isAdminOverride
              ? 'Un administrador corrigió esta calificación. La inasistencia no se aplicó. ' +
                'Revise la versión vigente.'
              : 'Conflicto de concurrencia: la calificación cambió. Reenvíe la inasistencia con la revisión vigente.',
            conflict: {
              scope: 'score_revision',
              dancerId,
              judgeId,
              roundId: judgeAuth.roundId,
              expectedRevision,
              currentRevision,
              currentScore: previous,
              attemptedScore: {
                criteriaScores: zeroCriteria,
                penalty: 0,
                penaltyReason: 'Reporte individual de inasistencia del juez',
                didNotShow: true,
              },
            },
          });
          return;
        }
      }

      const newSubmission: ScoreSubmission = {
        ...(previous?.roundId || judgeAuth.roundId
          ? { roundId: judgeAuth.roundId || previous?.roundId }
          : {}),
        id: previous?.id || `score-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dancerId,
        // La ausencia también pertenece a una ronda concreta; sin este dato contaba
        // para el quórum de cualquier ronda donde estuviera asignado el juez.
        ...(judgeAuth.roundId ? { roundId: judgeAuth.roundId } : {}),
        judgeId,
        judgeName,
        criteriaScores: zeroCriteria,
        penalty: 0,
        penaltyReason: 'Reporte individual de inasistencia del juez',
        totalCriteria: 0,
        finalScore: 0,
        timestamp: new Date().toISOString(),
        confirmed: true,
        didNotShow: true,
        didNotShowReported: true,
        idempotencyKey: idempotencyKey || req.body?.idempotencyKey,
        revision: previous ? (previous.revision || 0) + 1 : 1,
      };

      if (idx >= 0) {
        appState.scores[idx] = newSubmission;
      } else {
        appState.scores.push(newSubmission);
      }

      appendAuditEntry(appState, {
        participantId: dancerId,
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: previous ? 'absence_reported' : 'absence_reported',
        details: previous
          ? `El juez ${judgeName} reemplazó su calificación por un reporte de inasistencia (revisión ${newSubmission.revision}).`
          : `El juez ${judgeName} reportó inasistencia de ${dancerId}.`,
        previousValue: previous
          ? {
              revision: previous.revision,
              criteriaScores: previous.criteriaScores,
              penalty: previous.penalty,
              finalScore: previous.finalScore,
              didNotShow: previous.didNotShow,
            }
          : undefined,
        newValue: {
          revision: newSubmission.revision,
          didNotShow: true,
          finalScore: 0,
          idempotencyKey: newSubmission.idempotencyKey,
        },
      });

      appState.version = (appState.version || 0) + 1;

      /*
       * Step 3F (D10): la ausencia reportada por un juez también es una evaluación
       * aceptada: si era la primera, la ronda pasa de `open` a `scoring`.
       */
      if (judgeAuth.roundId) {
        const scoringRound = getRoundById(judgeAuth.roundId, appState);
        if (scoringRound && scoringRound.status === 'open') {
          beginScoring(scoringRound.id, appState, {
            userId: judgeId,
            userName: req.sessionUser!.name,
            userRole: 'judge',
          });
        }
      }

      const responsePayload = { success: true, score: newSubmission, version: appState.version };

      if (idempotencyKey) {
        if (!appState.processedOperations) {
          appState.processedOperations = {};
        }
        appState.processedOperations[idempotencyKey] = {
          idempotencyKey,
          operationType: 'mark_absent',
          userId: req.sessionUser!.userId,
          payloadFingerprint: computeOperationFingerprint('mark_absent', req.body),
          statusCode: 200,
          responseBody: responsePayload,
          createdAt: new Date().toISOString(),
        };
      }

      // F-03: igual que en POST /api/scores, una persistencia fallida no puede dejar una
      // clave de idempotencia «exitosa» que el reintento daría por aplicada.
      try {
        persistState();
      } catch (persistError) {
        if (idempotencyKey && appState.processedOperations) {
          delete appState.processedOperations[idempotencyKey];
        }
        throw persistError;
      }

      res.json(responsePayload);
    }
  );

  /*
   * TRASLADAR UNA CALIFICACIÓN A OTRO PARTICIPANTE
   *
   * Caso real: el juez 3 calificó por error al artista 8, que estaba marcado como no
   * presentado. La mesa de control traslada esa nota al artista 9, que es al que todos
   * los demás están calificando.
   *
   * Dos decisiones de diseño que lo sostienen:
   *
   * 1. LA AUTORÍA NO SE TRANSFIERE. El traslado lo hace la mesa de control, pero la nota
   *    sigue siendo del juez: `judgeId` y `judgeName` se conservan. El admin corrige la
   *    ubicación, no califica.
   *
   * 2. DECISIÓN A: el reintento del juez no resucita la nota trasladada. Si el juez tenía
   *    la operación aún en su cola local, al reconectar reenviaría su clave de
   *    idempotencia y volvería a crear la nota del artista 8, deshaciendo el traslado.
   *    Para evitarlo, la clave de origen queda registrada como `supersededBy`. Cuando
   *    llegue esa misma clave, el servidor responde que ya fue corregida en vez de
   *    re-aplicarla.
   */
  app.post(
    '/api/scores/transfer',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const { scoreId, targetDancerId, reason } = req.body || {};

      // El motivo es obligatorio, igual que en la corrección administrativa: sin él no
      // se puede reconstruir después por qué la mesa de control movió una nota de un juez.
      const motivo = String(reason ?? '').trim();
      if (!motivo) {
        res.status(400).json({ error: 'El motivo del traslado es obligatorio.' });
        return;
      }
      if (!scoreId || !targetDancerId) {
        res.status(400).json({ error: 'Se requieren scoreId y targetDancerId.' });
        return;
      }

      const scoreIdx = appState.scores.findIndex((s) => s.id === scoreId);
      if (scoreIdx === -1) {
        res.status(404).json({ error: 'La calificación a trasladar no existe.' });
        return;
      }
      const source = appState.scores[scoreIdx];

      const sourceDancer = appState.dancers.find((d) => d.id === source.dancerId);
      const targetDancer = appState.dancers.find((d) => d.id === targetDancerId);
      if (!sourceDancer || !targetDancer) {
        res.status(404).json({ error: 'El participante de origen o de destino no existe.' });
        return;
      }

      // Trasladar entre modalidades o categorías mixingaría mesas de jueces distintas.
      if (
        sourceDancer.categoryId !== targetDancer.categoryId ||
        sourceDancer.modalityId !== targetDancer.modalityId
      ) {
        res.status(400).json({
          error:
            'Solo se puede trasladar dentro de la misma categoría y modalidad. ' +
            'Mezclar participantes de mesas distintas no es válido.',
        });
        return;
      }

      if (sourceDancer.id === targetDancerId) {
        res.status(400).json({ error: 'El participante de destino es el mismo que el de origen.' });
        return;
      }

      // No trasladar hacia alguien ya marcado como ausente: el traslado no es el mecanismo
      // para revertir una ausencia, esa decisión es aparte.
      const existingAtTargetIndex = findScoreIndex(
        appState.scores,
        {
          roundId: source.roundId,
          dancerId: targetDancerId,
          judgeId: source.judgeId,
        },
        appState.rounds,
        targetDancer.categoryId
      );
      const existingAtTarget =
        existingAtTargetIndex >= 0 ? appState.scores[existingAtTargetIndex] : undefined;
      const targetAlreadyAbsent =
        targetDancer.didNotShow === true || existingAtTarget?.didNotShow === true;
      if (targetAlreadyAbsent) {
        res.status(400).json({
          error:
            'El participante de destino está marcado como no presentado. Revierte la ausencia ' +
            'antes de trasladar la calificación.',
        });
        return;
      }

      const panelResolution = resolveRoundPanelAuthority(appState, {
        roundId: source.roundId,
        categoryId: targetDancer.categoryId,
        modalityId: targetDancer.modalityId,
      });
      if (!panelResolution.authority) {
        res.status(panelResolution.statusCode || 400).json({ error: panelResolution.error });
        return;
      }
      if (!panelResolution.authority.panel.includes(source.judgeId)) {
        res.status(403).json({
          error: 'El juez autor de la nota no pertenecía al panel histórico de esta ronda.',
        });
        return;
      }

      // Si el juez ya tiene nota en el destino, el traslado se rechaza en vez de
      // sobrescribir en silencio. Que la mesa decida si reemplaza es una decisión aparte.
      if (existingAtTarget) {
        res.status(409).json({
          error:
            'Ese juez ya tiene una calificación para el participante de destino. ' +
            'Revise ambas notas antes de decidir.',
          conflict: { existingScore: existingAtTarget, targetDancerId },
        });
        return;
      }

      /*
       * FINALIDAD (Step 3F, D8/AC-11): el traslado mueve una nota y por tanto altera
       * el resultado oficial. No puede hacerse sobre una ronda CLOSED o PUBLISHED:
       * el mecanismo correcto es la corrección administrativa, que conserva motivo,
       * revisión, actor y auditoría.
       */
      const sourceRoundResolution = resolveScoringRound(
        appState,
        sourceDancer.modalityId,
        source.roundId,
        sourceDancer.categoryId
      );
      const sourceRound =
        sourceRoundResolution.round ||
        (appState.rounds || []).find(
          (r) =>
            r.modalityId === sourceDancer.modalityId &&
            (r.status === 'closed' || r.status === 'published') &&
            isScoreInRound(
              source,
              r,
              appState.rounds,
              {
                modalityId: sourceDancer.modalityId,
                categoryId: sourceDancer.categoryId,
              }
            )
        );
      if (sourceRound && (sourceRound.status === 'closed' || sourceRound.status === 'published')) {
        res.status(409).json({
          error:
            `No se puede trasladar una calificación de una ronda "${sourceRound.status}". ` +
            'Use la corrección administrativa, que preserva el historial de la nota.',
          conflict: {
            scope: 'score_finality',
            roundId: sourceRound.id,
            roundStatus: sourceRound.status,
            scoreId,
          },
        });
        return;
      }

      // El traslado no re-calcula nada: la nota conserva sus criterios, penalización y
      // total. Solo cambia a qué participante se atribuyen.
      /*
       * DEFECTO CORREGIDO (2026-10-16): `...source` arrastraba al destino metadatos que no
       * le corresponden. Un reporte de inasistencia (`didNotShow: true`) thereby marcaba
       * como ausente a un participante que nadie había declarado ausente, y el motivo de
       * una correccion administrativa sobre OTRO participante aparecia en el dialogo de
       * conflicto como si他们都了他的 nota.
       *
       * Ahora el traslado conserva unicamente lo que es la nota (criterios, penalizacion,
       * total) y la autoria del juez. La ausencia no se traslada: eso es otra decision.
       */
      if (source.didNotShow === true) {
        res.status(400).json({
          error:
            'La calificación de origen es un reporte de inasistencia y no se puede trasladar. ' +
            'Para cambiar la ausencia de un participante use el flujo de confirmación oficial.',
        });
        return;
      }

      const transferred: ScoreSubmission = {
        id: `score-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dancerId: targetDancerId,
        ...(source.roundId ? { roundId: source.roundId } : {}),
        judgeId: source.judgeId,
        judgeName: source.judgeName,
        criteriaScores: source.criteriaScores,
        penalty: source.penalty,
        penaltyReason: source.penaltyReason,
        totalCriteria: source.totalCriteria,
        finalScore: source.finalScore,
        timestamp: new Date().toISOString(),
        confirmed: true,
        revision: 1,
        // El traslado queda marcado en la propia nota, para que el dialogo de conflicto
        // no atribuya a esta nota una correccion que ocurrio sobre otro participante.
        transferredFrom: {
          dancerId: sourceDancer.id,
          dancerName: sourceDancer.name,
          movedByUserId: req.sessionUser!.userId,
          movedAt: new Date().toISOString(),
          reason: motivo,
        },
      };

      appState.scores.splice(scoreIdx, 1);
      appState.scores.push(transferred);

      // DECISIÓN A: la clave de origen queda consumida para que el reintento del juez no
      // revierta el traslado.
      const sourceKey = source.idempotencyKey;
      if (sourceKey && appState.processedOperations) {
        appState.processedOperations[sourceKey] = {
          idempotencyKey: sourceKey,
          operationType: 'submit_score',
          userId: source.judgeId,
          statusCode: 409,
          responseBody: {
            error:
              'Esta calificación fue trasladada por la mesa de control a otro participante. ' +
              'La operación ya no se aplica.',
            transferredTo: targetDancerId,
          },
          createdAt: new Date().toISOString(),
          supersededBy: `transfer:${targetDancerId}`,
        };
      }

      appendAuditEntry(appState, {
        participantId: targetDancerId,
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: 'score_reassigned',
        details:
          `La mesa de control trasladó la calificación del juez ${source.judgeName} ` +
          `del participante ${sourceDancer.name} (${sourceDancer.bibNumber}) al participante ` +
          `${targetDancer.name} (${targetDancer.bibNumber}). Motivo: ${motivo}`,
        previousValue: {
          dancerId: source.dancerId,
          dancerName: sourceDancer.name,
          bibNumber: sourceDancer.bibNumber,
          criteriaScores: source.criteriaScores,
          penalty: source.penalty,
          finalScore: source.finalScore,
          revision: source.revision,
          originalJudgeId: source.judgeId,
        },
        newValue: {
          dancerId: targetDancerId,
          dancerName: targetDancer.name,
          bibNumber: targetDancer.bibNumber,
          criteriaScores: transferred.criteriaScores,
          penalty: transferred.penalty,
          finalScore: transferred.finalScore,
          revision: transferred.revision,
          // La autoría no cambia: el traslado mueve la ubicación, no el autor.
          originalJudgeId: source.judgeId,
          reason: motivo,
        },
      });

      appState.version = (appState.version || 0) + 1;
      persistState();

      res.json({
        success: true,
        score: transferred,
        version: appState.version,
      });
    }
  );

  /*
   * SOLICITUDES DE REVISIÓN DE CALIFICACIÓN POR PARTE DE JUECES
   *
   * Un juez que ya emitió una calificación NO puede modificarla directamente.
   * Si necesita corregir o revisar una nota, debe solicitar la intervención
   * de la mesa de control (admin/superadmin) con un motivo obligatorio.
   */

  // Juez: crear solicitud de revisión para una calificación propia
  app.post(
    '/api/scores/review-requests',
    requireAuth as any,
    requireRole('judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const { scoreId, reason } = req.body || {};

      const trimmedReason = String(reason || '').trim();
      if (!trimmedReason) {
        res.status(400).json({ error: 'El motivo de la solicitud de revisión es obligatorio y no puede estar vacío.' });
        return;
      }

      if (!scoreId) {
        res.status(400).json({ error: 'scoreId requerido.' });
        return;
      }

      const score = appState.scores.find((s) => s.id === scoreId);
      if (!score) {
        res.status(404).json({ error: 'Calificación no encontrada.' });
        return;
      }

      // El juez solo puede solicitar revisión de sus propias notas
      if (score.judgeId !== req.sessionUser!.userId) {
        res.status(403).json({ error: 'Solo puedes solicitar revisión de tus propias calificaciones.' });
        return;
      }

      // Prevención de duplicados: no permitir más de una solicitud pendiente para la misma nota
      if (!appState.scoreReviewRequests) {
        appState.scoreReviewRequests = [];
      }

      const existingPending = appState.scoreReviewRequests.find(
        (r) => r.scoreId === scoreId && r.status === 'pending'
      );
      if (existingPending) {
        res.status(409).json({
          error: 'Ya existe una solicitud de revisión pendiente para esta calificación.',
          request: existingPending,
        });
        return;
      }

      const dancer = appState.dancers.find((d) => d.id === score.dancerId);
      const category = dancer ? appState.categories.find((c) => c.id === dancer.categoryId) : undefined;
      const modality = category?.modalities.find((m) => m.id === dancer?.modalityId);

      const newRequest: ScoreReviewRequest = {
        id: `rev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        scoreId: score.id,
        dancerId: score.dancerId,
        dancerName: dancer?.name || 'Desconocido',
        bibNumber: dancer?.bibNumber,
        categoryId: dancer?.categoryId || '',
        categoryName: category?.name,
        modalityId: dancer?.modalityId || '',
        modalityName: modality?.name,
        judgeId: req.sessionUser!.userId,
        judgeName: req.sessionUser!.name,
        reason: trimmedReason,
        createdAt: new Date().toISOString(),
        status: 'pending',
      };

      appState.scoreReviewRequests.push(newRequest);

      // Auditoría: registrar la creación de la solicitud de revisión
      appendAuditEntry(appState, {
        participantId: dancer?.id || score.dancerId,
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: 'score_review_request_created',
        details:
          `El juez ${req.sessionUser!.name} solicitó revisión de su calificación para ` +
          `${dancer?.name || score.dancerId} (${dancer?.bibNumber ? `Dorsal ${dancer.bibNumber}` : 'Sin dorsal'}). Motivo: ${trimmedReason}`,
        newValue: {
          reviewRequestId: newRequest.id,
          scoreId: score.id,
          finalScore: score.finalScore,
          reason: trimmedReason,
        },
      });

      appState.version = (appState.version || 0) + 1;
      persistState();

      res.json({
        success: true,
        request: newRequest,
        version: appState.version,
      });
    }
  );

  // Consultar solicitudes de revisión
  // Jueces: sólo sus propias solicitudes.
  // Admin / SuperAdmin: todas las solicitudes.
  app.get(
    '/api/scores/review-requests',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const allRequests = appState.scoreReviewRequests || [];
      const userRole = req.sessionUser!.role;
      const userId = req.sessionUser!.userId;

      let filtered = allRequests;
      if (userRole === 'judge') {
        filtered = filtered.filter((r) => r.judgeId === userId);
      } else if (userRole !== 'admin' && userRole !== 'superadmin') {
        res.status(403).json({ error: 'No autorizado para consultar solicitudes de revisión.' });
        return;
      }

      const statusQuery = req.query.status as string | undefined;
      if (statusQuery) {
        filtered = filtered.filter((r) => r.status === statusQuery);
      }

      res.json({
        success: true,
        requests: filtered,
      });
    }
  );

  // Admin / SuperAdmin: resolver (aprobar o rechazar) solicitud de revisión
  app.post(
    '/api/scores/review-requests/:id/resolve',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const { id } = req.params;
      const { status, resolutionNotes } = req.body || {};

      if (status !== 'approved' && status !== 'rejected') {
        res.status(400).json({ error: 'El estado de resolución debe ser "approved" o "rejected".' });
        return;
      }

      if (!appState.scoreReviewRequests) {
        appState.scoreReviewRequests = [];
      }

      const request = appState.scoreReviewRequests.find((r) => r.id === id);
      if (!request) {
        res.status(404).json({ error: 'Solicitud de revisión no encontrada.' });
        return;
      }

      /*
       * F-06: una solicitud ya resuelta no se vuelve a resolver. Antes el segundo POST
       * sobrescribía `resolvedBy`/`resolvedAt` y la auditoría quedaba como si esa fuera la
       * primera y única decisión de la mesa de control.
       */
      if (request.status !== 'pending') {
        res.status(409).json({
          error: `La solicitud de revisión ya fue resuelta (estado: "${request.status}"). No se puede resolver dos veces.`,
          request,
        });
        return;
      }

      const previousStatus = request.status;
      request.status = status;
      request.resolvedAt = new Date().toISOString();
      request.resolvedByUserId = req.sessionUser!.userId;
      request.resolvedByUserName = req.sessionUser!.name;
      if (resolutionNotes !== undefined) {
        request.resolutionNotes = String(resolutionNotes || '').trim();
      }

      const actionType = status === 'approved' ? 'score_review_request_resolved' : 'score_review_request_rejected';
      appendAuditEntry(appState, {
        participantId: request.dancerId,
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: actionType,
        details:
          `La mesa de control (${req.sessionUser!.name}) ${status === 'approved' ? 'aprobó' : 'rechazó'} ` +
          `la solicitud de revisión del juez ${request.judgeName} para ${request.dancerName}. ` +
          (request.resolutionNotes ? `Notas: ${request.resolutionNotes}` : 'Sin notas de resolución.'),
        previousValue: {
          reviewRequestId: request.id,
          status: previousStatus,
        },
        newValue: {
          reviewRequestId: request.id,
          status: request.status,
          resolvedAt: request.resolvedAt,
          resolvedBy: req.sessionUser!.name,
          resolutionNotes: request.resolutionNotes,
        },
      });

      appState.version = (appState.version || 0) + 1;
      persistState();

      res.json({
        success: true,
        request,
        version: appState.version,
      });
    }
  );

  /*
   * MONITOREO DE LA MESA DE JUECES
   *
   * Detecta que los jueces asignados no estén calificando al mismo participante. El
   * criterio es que la mesa avanza por indice (`setSelectedDancerIndex(index + 1)`), asi
   * que dos jueces en `dancerId` distintos estan, casi con seguridad, en participantes
   * distintos.
   *
   * Regla que evita falsos positivos: solo se marca `divergent` a un juez que esta ACTIVO
   * (latido reciente). Un juez que califica despacio sigue en su artista y NO es una
   * desalineacion; uno que cerro el navegador NO esta presente. Ambos van aparte.
   */
  app.get(
    '/api/monitoring/judges',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (_req: Request, res: Response) => {
      const now = Date.now();
      const presence = appState.judgeActiveDancers || {};

      // 1) Agrupar por ronda (categoryId + modalityId) y quedarse solo con lo activo.
      interface RoundGroup {
        categoryId: string;
        modalityId: string;
        roundId?: string;
        expectedDancerId: string;
        expectedDancerName: string;
        aligned: Array<Record<string, unknown>>;
        divergent: Array<Record<string, unknown>>;
        offline: Array<Record<string, unknown>>;
      }
      const rounds = new Map<string, RoundGroup>();

      for (const entry of Object.values(presence)) {
        if (!entry || typeof entry !== 'object') continue;
        const e = entry as unknown as JudgeActivePresence;

        const lastSeenMs = Date.parse(e.timestamp || '');
        const ageSeconds = Number.isFinite(lastSeenMs) ? Math.floor((now - lastSeenMs) / 1000) : null;

        // Sin latido no se puede afirmar que el juez este trabajando ahora mismo.
        if (ageSeconds === null || ageSeconds > JUDGE_ACTIVE_WINDOW_SECONDS) {
          const keyOff = `${e.roundId || 'legacy'}_${e.categoryId || ''}_${e.modalityId || ''}`;
          if (!rounds.has(keyOff)) {
            rounds.set(keyOff, {
              categoryId: e.categoryId || '',
              modalityId: e.modalityId || '',
              ...(e.roundId ? { roundId: e.roundId } : {}),
              expectedDancerId: '',
              expectedDancerName: '',
              aligned: [],
              divergent: [],
              offline: [],
            });
          }
          const g = rounds.get(keyOff)!;
          g.offline.push({
            judgeId: e.judgeId,
            judgeName: e.judgeName,
            lastDancerId: e.dancerId,
            lastDancerName: e.dancerName,
            lastSeen: e.timestamp,
            secondsSinceSeen: ageSeconds,
          });
          continue;
        }

        const key = `${e.roundId || 'legacy'}_${e.categoryId || ''}_${e.modalityId || ''}`;
        if (!rounds.has(key)) {
          rounds.set(key, {
            categoryId: e.categoryId || '',
            modalityId: e.modalityId || '',
            ...(e.roundId ? { roundId: e.roundId } : {}),
            expectedDancerId: e.dancerId || '',
            expectedDancerName: e.dancerName || '',
            aligned: [],
            divergent: [],
            offline: [],
          });
        }
        const g = rounds.get(key)!;
        g.aligned.push({
          judgeId: e.judgeId,
          judgeName: e.judgeName,
          dancerId: e.dancerId,
          dancerName: e.dancerName,
          lastSeen: e.timestamp,
          secondsSinceSeen: ageSeconds,
        });
      }

      // 2) El participante esperado es en el que esta la MAYORIA de los jueces activos.
      //    Asi un juez rezagado no arrastra al resto, y un juez adelantado tampoco.
      for (const g of rounds.values()) {
        const tally = new Map<string, { count: number; name: string }>();
        for (const a of g.aligned) {
          const dancerId = String(a.dancerId);
          const prev = tally.get(dancerId);
          if (prev) prev.count += 1;
          else tally.set(dancerId, { count: 1, name: String(a.dancerName ?? '') });
        }
        let bestId = '';
        let bestCount = 0;
        for (const [dancerId, info] of tally.entries()) {
          if (info.count > bestCount) {
            bestCount = info.count;
            bestId = dancerId;
          }
        }
        if (!bestId) continue;
        g.expectedDancerId = bestId;
        g.expectedDancerName = tally.get(bestId)?.name || '';

        // 3) Separar alineados de divergentes segun ese dato.
        const aligned: Array<Record<string, unknown>> = [];
        const divergent: Array<Record<string, unknown>> = [];
        for (const a of g.aligned) {
          if (a.dancerId === bestId) aligned.push(a);
          else divergent.push(a);
        }
        g.aligned = aligned;
        g.divergent = divergent;
      }

      const roundsOut = Array.from(rounds.values()).filter(
        (g) => g.aligned.length > 0 || g.divergent.length > 0 || g.offline.length > 0
      );

      res.json({
        generatedAt: new Date().toISOString(),
        activeWindowSeconds: JUDGE_ACTIVE_WINDOW_SECONDS,
        rounds: roundsOut,
      });
    }
  );

  // Update judge active presence
  app.post(
    '/api/judge/presence',
    requireAuth as any,
    requireRole('judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const { dancerId, categoryId, modalityId, roundId } = req.body || {};
      if (!dancerId || !categoryId || !modalityId) {
        res.status(400).json({ error: 'Parametros incompletos de presencia' });
        return;
      }

      /*
       * DEFECTO CORREGIDO (2026-10-16): la presencia se guardaba tal cual venía del
       * cliente, sin comprobar que el juez estuviera en el panel ni que el participante
       * perteneciera a esa modalidad. Como roundId/categoryId/modalityId son la CLAVE de
       * agrupacion de GET /api/monitoring/judges, un juez podia salirse de su ronda (creando una ronda
       * fantasma) o reportar el dancerId de la mayoria para desaparecer de `divergent` y
       * ocultar una desalineacion real.
       *
       * Todos los endpoints de calificacion validan panel y pertenencia; este se saltaba
       * ambas. Ahora los datos se derivan del servidor, no del cliente.
       */
      const judgeId = req.sessionUser!.userId;
      const dancer = appState.dancers.find((d) => d.id === dancerId);
      if (!dancer) {
        res.status(404).json({ error: 'El participante no existe.' });
        return;
      }
      if (dancer.categoryId !== categoryId || dancer.modalityId !== modalityId) {
        res.status(400).json({ error: 'El participante no pertenece a esa categoria o modalidad.' });
        return;
      }
      const category = appState.categories.find((c) => c.id === categoryId);
      const modality = category?.modalities.find((m) => m.id === modalityId);
      if (!modality) {
        res.status(400).json({ error: 'La modalidad no existe.' });
        return;
      }
      const panelResolution = resolveRoundPanelAuthority(appState, {
        roundId,
        categoryId,
        modalityId,
      });
      if (!panelResolution.authority) {
        res.status(panelResolution.statusCode || 400).json({ error: panelResolution.error });
        return;
      }
      if (!panelResolution.authority.panel.includes(judgeId)) {
        res.status(403).json({
          error: 'No pertenece al panel histórico de esta ronda y no puede registrar presencia en ella.',
        });
        return;
      }

      if (!appState.judgeActiveDancers) {
        appState.judgeActiveDancers = {};
      }
      appState.judgeActiveDancers[judgeId] = {
        judgeId,
        judgeName: req.sessionUser!.name,
        dancerId: dancer.id,
        // El nombre sale del servidor: el cliente no etiqueta al participante.
        dancerName: dancer.name,
        categoryId,
        modalityId,
        ...(panelResolution.authority.round
          ? { roundId: panelResolution.authority.round.id }
          : {}),
        timestamp: new Date().toISOString(),
      };
      res.json({ success: true });
    }
  );

  // Submit podium vote
  app.post(
    '/api/podium/vote',
    requireAuth as any,
    requireRole('judge', 'admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const {
        roundId: requestedRoundId,
        roundKey,
        categoryId,
        modalityId,
        approved,
        notes,
      } = req.body || {};
      if (typeof approved !== 'boolean') {
        res.status(400).json({ error: 'approved es obligatorio y debe ser booleano' });
        return;
      }
      if (roundKey !== undefined && (typeof roundKey !== 'string' || !roundKey)) {
        res.status(400).json({ error: 'roundKey debe ser una clave de ronda válida cuando se envía.' });
        return;
      }
      if (notes !== undefined && (typeof notes !== 'string' || notes.length > 2000)) {
        res.status(400).json({ error: 'notes debe ser texto de hasta 2000 caracteres.' });
        return;
      }

      const judgeId = req.sessionUser!.userId;
      const judgeName = req.sessionUser!.name;

      /*
       * P1-11: pertenencia real al panel.
       *
       * El guard de rol no basta: cualquier juez podía votar en una ronda ajena (o
       * inexistente) y generar alertas de debate falsas. Se resuelve la ronda por su
       * clave canónica y, si quien vota es juez, debe estar en `assignedJudgeIds`.
       * Admin/superadmin conservan la capacidad operativa, pero solo sobre rondas reales.
       */
      const panelResolution = resolveRoundPanelAuthority(appState, {
        roundId: requestedRoundId,
        roundKey,
        categoryId,
        modalityId,
      });
      if (!panelResolution.authority) {
        res.status(panelResolution.statusCode || 400).json({ error: panelResolution.error });
        return;
      }
      if (req.sessionUser!.role === 'judge') {
        // Family C / Q1: el panel vacío se interpreta por su origen, no globalmente.
        const access = classifyPanelAccess(panelResolution.authority, judgeId);
        if (access.kind === 'deny_outside') {
          res.status(403).json({
            error: 'El juez no pertenece al panel histórico de esta ronda y no puede votar en el podio.',
          });
          return;
        }
        if (access.kind === 'deny_unconfigured') {
          res.status(400).json({
            error: 'Panel de jueces no configurado para esta ronda. Se requiere asignación explícita de jurados.',
          });
          return;
        }
      }

      const newVote: PodiumVote = {
        id: `vote-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        roundKey: panelResolution.authority.roundKey,
        ...(panelResolution.authority.round ? { roundId: panelResolution.authority.round.id } : {}),
        judgeId,
        judgeName,
        approved,
        notes,
        timestamp: new Date().toISOString(),
      };
      const isSyntheticLegacyRound = Boolean(
        panelResolution.authority.round &&
          panelResolution.authority.round.id ===
            `round-${panelResolution.authority.category.id}-${panelResolution.authority.modality.id}` &&
          panelResolution.authority.round.legacyRoundKey === panelResolution.authority.roundKey &&
          panelResolution.authority.round.rulesetVersionId === 'ruleset-legacy-v1' &&
          !panelResolution.authority.round.snapshot &&
          !appState.roundSnapshots?.[panelResolution.authority.round.id]
      );
      const isSameVoteScope = (vote: PodiumVote) =>
        newVote.roundId
          ? vote.roundId === newVote.roundId ||
            (isSyntheticLegacyRound && !vote.roundId && vote.roundKey === newVote.roundKey)
          : !vote.roundId && vote.roundKey === newVote.roundKey;

      // If re-submitting or submitting a new vote, un-dismiss it if previously dismissed
      if (appState.dismissedDebateVoteIds) {
        const oldVote = appState.podiumVotes.find(
          (v) => v.judgeId === judgeId && isSameVoteScope(v)
        );
        if (oldVote) {
          appState.dismissedDebateVoteIds = appState.dismissedDebateVoteIds.filter((id) => id !== oldVote.id);
        }
      }

      appState.podiumVotes = appState.podiumVotes.filter(
        (v) => !(v.judgeId === judgeId && isSameVoteScope(v))
      );
      appState.podiumVotes.push(newVote);
      appState.version = (appState.version || 0) + 1;
      persistState();

      res.json({ success: true, version: appState.version, vote: newVote });
    }
  );

  // Clear debate alerts without mutating votes!
  // Separates visual alert dismissal from official vote records.
  app.post(
    '/api/podium/clear-alerts',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      // Find all currently unapproved votes and register their IDs as dismissed
      const unapprovedVotes = appState.podiumVotes.filter((v) => !v.approved);
      const dismissedSet = new Set(appState.dismissedDebateVoteIds || []);
      unapprovedVotes.forEach((v) => dismissedSet.add(v.id));
      appState.dismissedDebateVoteIds = Array.from(dismissedSet);

      // NOTE: VOTE RECORDS REMAIN 100% UNCHANGED. Neither approved nor notes are altered!

      appState.version = (appState.version || 0) + 1;
      persistState();
      res.json({ success: true, version: appState.version, dismissedCount: unapprovedVotes.length });
    }
  );

  // Register official human jury resolution for a detected tie
  // Register official human jury resolution for a detected tie
  // STRICT RULES:
  // - Only an assigned judge in this round can record the resolution.
  // - Admin and superadmin can receive alerts, but CANNOT decide or record on behalf of the jury.
  // - If roundType or assignedJudgeIds are not configured, reject without assuming default values.
  // - Validate that all participating judges belong to the assigned panel.
  // - Validate that resolved participants and ranks correspond to the detected tie in awarded positions.
  app.post(
    '/api/podium/tie-resolution',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const currentUser = req.sessionUser!;

      // 1. Only judges can register the jury's resolution; admin and superadmin are strictly forbidden
      if (currentUser.role !== 'judge') {
        res.status(403).json({
          error:
            'Solo los jueces asignados a la ronda pueden registrar la resolución del jurado. Administradores y superadministradores no pueden decidir el desempate ni registrar la decisión en nombre del jurado.',
        });
        return;
      }

      const {
        roundKey,
        roundId: requestedRoundId,
        categoryId,
        modalityId,
        resolution,
      } = req.body || {};
      if (!resolution || (roundKey !== undefined && (typeof roundKey !== 'string' || !roundKey))) {
        res.status(400).json({ error: 'resolution es obligatorio; roundKey, si se envía, debe ser válido.' });
        return;
      }

      const panelResolution = resolveRoundPanelAuthority(appState, {
        roundId: requestedRoundId,
        roundKey,
        categoryId,
        modalityId,
      });
      if (!panelResolution.authority) {
        res.status(panelResolution.statusCode || 400).json({ error: panelResolution.error });
        return;
      }
      const { category, modality, round: selectedRound } = panelResolution.authority;
      const canonicalRoundKey = panelResolution.authority.roundKey;
      // Family C / Q6–Q7: identidad de la resolución. Ronda moderna → id canónico de la
      // ronda; ronda legacy (sin identidad moderna) → clave `${cat}_${mod}` por
      // compatibilidad con clientes históricos. No se duplican registros modernos.
      const resolutionKey =
        selectedRound && !isLegacyDefaultRound(selectedRound, appState.rounds)
          ? selectedRound.id
          : canonicalRoundKey;
      // Family B / Q4: tipo efectivo que distingue ronda moderna de migrada (el
      // `type: 'final'` sintético de la migración no enmascara la modalidad).
      const effectiveRoundType = resolveEffectiveRoundType(selectedRound, modality, appState.rounds);

      /*
       * Step 3I (ADR-3I-005): una ronda PUBLICADA solo se re-oficializa reabriéndola.
       * Antes un juez del panel podía reemplazar la resolución sobre un resultado ya
       * publicado y cambiar el orden del podio oficial sin reapertura ni intervención
       * de la mesa, es decir sin ningún acto formal que retirase el resultado anterior.
       */
      if (selectedRound && selectedRound.status === 'published') {
        res.status(409).json({
          error:
            'No se puede registrar ni reemplazar una resolución de empate en una ronda publicada. Reabra la ronda para volver a deliberar.',
          code: 'round_not_mutable',
          conflict: { scope: 'tie_resolution', roundId: selectedRound.id, roundStatus: 'published' },
        });
        return;
      }

      // 3. Reject if roundType is not explicitly configured or not 'final'
      if (!effectiveRoundType) {
        res.status(400).json({
          error:
            'Tipo de ronda no configurado. Se requiere configuración explícita de ronda final para resolver empates.',
        });
        return;
      }
      if (effectiveRoundType !== 'final') {
        res.status(400).json({
          error: 'La resolución oficial de empates en podio solo aplica a la ronda final.',
        });
        return;
      }

      // 4. Reject if assignedJudgeIds is not explicitly configured
      const effectivePanel = panelResolution.authority.panel;
      if (!Array.isArray(effectivePanel) || effectivePanel.length === 0) {
        res.status(400).json({
          error:
            'Panel de jueces no configurado para esta ronda. Se requiere asignación explícita de jurados.',
        });
        return;
      }

      // 5. Verify that the submitting judge belongs to the assigned panel
      if (!effectivePanel.includes(currentUser.userId)) {
        res.status(403).json({
          error: 'El juez autenticado no pertenece al panel asignado para esta ronda.',
        });
        return;
      }

      // 6. Validate resolution payload structure
      if (
        !['jury_deliberation', 'tie_breaker_round'].includes(resolution.method) ||
        !Array.isArray(resolution.participatingJudgeIds) ||
        resolution.participatingJudgeIds.length === 0 ||
        !Array.isArray(resolution.resolvedRanking) ||
        resolution.resolvedRanking.length === 0 ||
        typeof resolution.justificationNotes !== 'string' ||
        !resolution.justificationNotes.trim()
      ) {
        res.status(400).json({
          error: 'Datos de resolución de empate incompletos o justificación técnica vacía',
        });
        return;
      }
      if (resolution.justificationNotes.trim().length > 2000) {
        res.status(400).json({
          error: 'La justificación del desempate no puede superar 2000 caracteres.',
        });
        return;
      }

      // 7. Validate that all participating judges belong to the assigned panel
      const nonPanelJudges = resolution.participatingJudgeIds.filter(
        (jId: string) => !effectivePanel.includes(jId)
      );
      if (nonPanelJudges.length > 0) {
        res.status(400).json({
          error: 'Todos los jueces participantes deben pertenecer al panel asignado para esta ronda.',
        });
        return;
      }

      // 8. Compute current detected ties for this modality using the canonical engine
      const roundSummary = calculateRoundResults({
        category,
        modality,
        dancers: appState.dancers,
        scores: appState.scores,
        competition: appState.competition,
        judgePanel: effectivePanel,
        roundId: selectedRound?.id,
        /*
         * Step 3H / ADR-3H-005 (N-3): el ámbito de premios debe ser el CONGELADO de la
         * ronda, no la configuración viva. Antes se omitía y el motor caía a
         * `modality/category.additionalMedalists`; si la mesa editaba esa config tras
         * OPEN, el endpoint podía no detectar un empate real dentro del ámbito
         * congelado (divergencia de resultado oficial). Se usa la MISMA resolución
         * server-side que el perfil de visibilidad (snapshot → modalidad → categoría),
         * sin introducir ningún criterio de desempate nuevo.
         */
        additionalMedalists: resolveRoundAdditionalMedalists(selectedRound, appState.categories, appState.roundSnapshots),
        // Family B / Q4: en rondas modernas manda el tipo persistido de la ronda; en
        // rondas legacy migradas prevalece la configuración de la modalidad.
        roundType: resolveEffectiveRoundType(selectedRound, modality, appState.rounds),
        options: {
          includeLegacyUnscopedScores: isLegacyDefaultRound(selectedRound, appState.rounds),
        },
      });
      const tieResult = roundSummary.tieDetectionResult;

      const relevantTies = tieResult.ties.filter((t) => t.requiresDebateNotification);
      if (relevantTies.length === 0) {
        res.status(400).json({
          error: 'No se detecta ningún empate relevante en puestos premiados para esta ronda.',
        });
        return;
      }

      const expectedTiedParticipantIds = new Set(relevantTies.flatMap((t) => t.participantIds));
      // P1-15: los puestos esperados se comparan como multiconjunto, no como pertenencia.
      // `{A:1, B:1}` pasaba la comprobación anterior y el motor producía dos primeros
      // puestos con `isTied=false`.
      const expectedTiedRanks = relevantTies
        .flatMap((t) => t.ranks)
        .map((rank) => Number(rank))
        .sort((a, b) => a - b);

      const resolvedParticipantIds = new Set<string>(
        resolution.resolvedRanking.map((r: any) => String(r.participantId))
      );
      const allResolvedIdsMatch =
        resolvedParticipantIds.size === expectedTiedParticipantIds.size &&
        [...resolvedParticipantIds].every((id) => expectedTiedParticipantIds.has(id));

      if (!allResolvedIdsMatch) {
        res.status(400).json({
          error:
            'Los participantes resueltos no corresponden a los artistas involucrados en el empate detectado.',
        });
        return;
      }

      const resolvedRankingIsWellFormed = resolution.resolvedRanking.every(
        (entry: any) =>
          entry &&
          typeof entry === 'object' &&
          typeof entry.participantId === 'string' &&
          Number.isInteger(entry.assignedRank)
      );
      if (!resolvedRankingIsWellFormed) {
        res.status(400).json({
          error: 'Cada entrada de resolvedRanking debe tener participantId y assignedRank entero.',
        });
        return;
      }

      const resolvedRanks = resolution.resolvedRanking
        .map((r: any) => Number(r.assignedRank))
        .sort((a: number, b: number) => a - b);
      const ranksAreExactPermutation =
        resolvedRanks.length === expectedTiedRanks.length &&
        resolvedRanks.every((rank: number, index: number) => rank === expectedTiedRanks[index]);

      if (!ranksAreExactPermutation) {
        res.status(400).json({
          error:
            'Los puestos resueltos no corresponden a los puestos afectados por el empate detectado: deben ser una permutación exacta (sin duplicados ni puestos ajenos).',
        });
        return;
      }

      /*
       * Step 3I (AC-3I-07/08): la resolución debe ser APLICABLE grupo por grupo.
       * Validar solo la unión permitía una permutación cruzada entre dos empates
       * distintos: pasaba la validación, el motor no la aplicaba y la ronda se
       * publicaba con los empates duplicados sin resolver.
       */
      const tieGroupsForApplication = relevantTies.map((tie) => ({
        participantIds: [...(tie.participantIds || [])],
        ranks: [...(tie.ranks || [])].map((rank) => Number(rank)),
        scope: String(tie.scope ?? ''),
      }));
      if (!isResolutionApplicableToTieGroups(resolution.resolvedRanking, tieGroupsForApplication)) {
        res.status(400).json({
          error:
            'Cada empate detectado debe quedar cubierto completo y con sus puestos exactos. Una permutación cruzada entre empates distintos no se puede aplicar.',
        });
        return;
      }

      if (!appState.tieResolutions) {
        appState.tieResolutions = {};
      }

      // F-04: una resolución oficial no se reemplaza en silencio. Si ya existe, el
      // llamador debe declarar explícitamente qué versión está reemplazando.
      const existingResolution = normalizeTieResolutionRecord(appState.tieResolutions[resolutionKey]);
      if (existingResolution) {
        const expectedResolvedAt = (resolution as any).expectedResolvedAt;
        if (
          typeof expectedResolvedAt !== 'string' ||
          expectedResolvedAt !== existingResolution.resolvedAt
        ) {
          res.status(409).json({
            error:
              'Ya existe una resolución oficial para este empate. Envíe expectedResolvedAt con el valor vigente para reemplazarla de forma explícita.',
            conflict: {
              scope: 'tie_resolution',
              roundKey: resolutionKey,
              currentResolution: isAdminRole(currentUser.role)
                ? existingResolution
                : stripTieResolutionPrivileges(existingResolution as Record<string, any>),
            },
          });
          return;
        }
      }

      /*
       * Step 3I (§12/§13): la resolución se vincula a la identidad MATERIAL del
       * resultado sobre el que se delibera. Sin ese vínculo, una corrección posterior
       * permitía publicar un empate distinto con la autorización vieja (F-01).
       *
       * La proyección se calcula SIN aplicar la resolución (invariante anti-recursión):
       * describe el resultado matemático que el jurado tuvo delante.
       */
      const projection = selectedRound
        ? computeRoundMaterialProjection(selectedRound, appState)
        : undefined;
      const resultSignature = projection ? computeResultSignature(projection) : undefined;
      const recordedAt = new Date().toISOString();

      const recordedResolution = {
        ...(selectedRound ? { roundId: selectedRound.id } : {}),
        method: resolution.method,
        participatingJudgeIds: resolution.participatingJudgeIds,
        resolvedRanking: resolution.resolvedRanking,
        justificationNotes: resolution.justificationNotes.trim(),
        resolvedAt: recordedAt,
        recordedByUserId: currentUser.userId,
        status: 'active' as const,
        ...(resultSignature && projection
          ? {
              resultBinding: {
                resultSignature,
                roundVersion: typeof selectedRound?.version === 'number' ? selectedRound.version : 0,
                snapshotRef: projection.snapshotRef,
                tieSet: projection.debateTieGroups,
                projection: projection as unknown as Record<string, unknown>,
              },
            }
          : {}),
        ...(existingResolution ? { supersedesResolvedAt: existingResolution.resolvedAt } : {}),
        /*
         * Historial append-only (§15): el registro saliente se conserva íntegro con su
         * estado terminal. Si ya estaba terminal, conserva su motivo (no se reescribe);
         * si estaba activo, la supersesión es por REEMPLAZO, así que no se le inventa
         * un motivo material.
         */
        ...(existingResolution
          ? {
              history: [
                ...(Array.isArray((existingResolution as any).history)
                  ? ((existingResolution as any).history as any[])
                  : []),
                existingResolution.status === 'superseded' ||
                existingResolution.status === 'invalidated'
                  ? { ...existingResolution, history: undefined }
                  : {
                      ...withSupersededStatus(
                        existingResolution as any,
                        undefined,
                        recordedAt,
                        recordedAt
                      ),
                      history: undefined,
                    },
              ],
            }
          : {}),
      };

      appState.tieResolutions[resolutionKey] = recordedResolution;

      if (existingResolution) {
        appendAuditEntry(appState, {
          ...(selectedRound ? { roundId: selectedRound.id } : {}),
          userId: currentUser.userId,
          userName: currentUser.name,
          userRole: currentUser.role,
          action: 'tie_resolution_superseded',
          details: `Resolución de empate anterior reemplazada en ${resolutionKey} por ${currentUser.name}.`,
          previousValue: {
            resolvedAt: existingResolution.resolvedAt,
            status: (existingResolution as any).status ?? 'active',
          },
          newValue: {
            resolvedAt: recordedResolution.resolvedAt,
            status: 'active',
            resultSignature: resultSignature ?? null,
          },
        });
      }

      /*
       * Step 3F (D10/ADR-3F-010 (iv)): la ronda sale de `deliberating` cuando la
       * resolución humana queda registrada. La deliberación es autoritativa: la
       * aplicación registra la decisión, nunca la sustituye.
       */
      if (selectedRound && selectedRound.status === 'deliberating') {
        exitDeliberation(selectedRound.id, appState, {
          userId: currentUser.userId,
          userName: currentUser.name,
          userRole: currentUser.role,
        });
      }

      appendAuditEntry(appState, {
        ...(selectedRound ? { roundId: selectedRound.id } : {}),
        userId: currentUser.userId,
        userName: currentUser.name,
        userRole: currentUser.role,
        action: 'tie_resolved',
        details:
          `Resolución oficial de empate en ${resolutionKey} por ${currentUser.name}. ` +
          `Método: ${resolution.method}.`,
        previousValue: existingResolution ? { ...existingResolution } : null,
        newValue: { ...recordedResolution },
      });

      appState.version = (appState.version || 0) + 1;
      persistState();

      /*
       * Step 3I (§25 / GATE-C): la respuesta de escritura también es una proyección.
       * El registro contiene el binding con la firma material (que transporta el corte
       * de clasificación). Un juez no puede recibirlo por aquí aunque /api/state lo
       * recorte.
       */
      res.json({
        success: true,
        version: appState.version,
        resolution: isAdminRole(currentUser.role)
          ? recordedResolution
          : stripTieResolutionPrivileges(recordedResolution as Record<string, any>),
      });
    }
  );

  // Send debate message
  app.post(
    '/api/debate/messages',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const {
        roundId: requestedRoundId,
        roundKey,
        categoryId,
        modalityId,
        message,
        isConvocation,
      } = req.body || {};
      if (typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'message es obligatorio.' });
        return;
      }
      if (roundKey !== undefined && (typeof roundKey !== 'string' || !roundKey)) {
        res.status(400).json({ error: 'roundKey debe ser una clave de ronda válida cuando se envía.' });
        return;
      }

      const trimmedMessage = message.trim();
      if (trimmedMessage.length > 2000) {
        res.status(400).json({ error: 'El mensaje de debate no puede superar 2000 caracteres.' });
        return;
      }

      /*
       * P1-12: autorización y límites del debate.
       *
       * Antes cualquier usuario autenticado podía escribir en cualquier ronda (incluida
       * una inexistente), con `isConvocation` controlado por el cliente y sin tope de
       * tamaño: un mensaje de hasta 10 MB se persistía y se servía a todos. Ahora la
       * ronda debe existir, un juez debe pertenecer a su panel y el tamaño está acotado.
       */
      const panelResolution = resolveRoundPanelAuthority(appState, {
        roundId: requestedRoundId,
        roundKey,
        categoryId,
        modalityId,
      });
      if (!panelResolution.authority) {
        res.status(panelResolution.statusCode || 400).json({ error: panelResolution.error });
        return;
      }
      if (req.sessionUser!.role === 'judge') {
        // Family C / Q1: el panel vacío se interpreta por su origen, no globalmente.
        const access = classifyPanelAccess(panelResolution.authority, req.sessionUser!.userId);
        if (access.kind === 'deny_outside') {
          res.status(403).json({
            error: 'El juez no pertenece al panel histórico de esta ronda y no puede intervenir en el debate.',
          });
          return;
        }
        if (access.kind === 'deny_unconfigured') {
          res.status(400).json({
            error: 'Panel de jueces no configurado para esta ronda. Se requiere asignación explícita de jurados.',
          });
          return;
        }
      }
      if ((appState.debateMessages || []).length >= 20000) {
        res.status(429).json({
          error: 'Se alcanzó el límite de mensajes de debate. La mesa de control debe archivar la ronda.',
        });
        return;
      }

      const newMsg: DebateMessage = {
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        roundKey: panelResolution.authority.roundKey,
        ...(panelResolution.authority.round ? { roundId: panelResolution.authority.round.id } : {}),
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        message: trimmedMessage,
        timestamp: new Date().toISOString(),
        isConvocation: Boolean(isConvocation),
      };

      appState.debateMessages.push(newMsg);
      appState.version = (appState.version || 0) + 1;
      persistState();

      res.json({ success: true, version: appState.version, message: newMsg });
    }
  );

  // Admin / SuperAdmin: update score override (operación administrativa de corrección separada, autorizada y auditada)
  app.put(
    '/api/scores/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const { id } = req.params;
      /*
       * El motivo se lee del cuerpo CRUDO: `administrativeCorrectionReason` es una
       * ENTRADA legítima de esta ruta (no un campo reservado que deba persistirse
       * sin control). El recorte de campos reservados se aplica a lo que se
       * guarda, no a lo que la ruta necesita leer.
       */
      const rawUpdates = req.body || {};
      const updates = stripReservedScoreFields(rawUpdates);
      const scoreIdx = appState.scores.findIndex((s) => s.id === id);
      if (scoreIdx === -1) {
        res.status(404).json({ error: 'Calificación no encontrada' });
        return;
      }

      // El motivo de la corrección administrativa es obligatorio
      const reason = (
        rawUpdates.administrativeCorrectionReason ||
        rawUpdates.reason ||
        rawUpdates.penaltyReason ||
        ''
      ).trim();
      if (!reason) {
        res.status(400).json({
          error: 'El motivo de la corrección administrativa es obligatorio.',
        });
        return;
      }

      const existing = appState.scores[scoreIdx];
      const dancer = appState.dancers.find((d) => d.id === existing.dancerId);
      const category = appState.categories.find((c) => c.id === dancer?.categoryId);
      const modality = category?.modalities.find((m) => m.id === dancer?.modalityId);
      const minScore = getEffectiveMinScore(appState, category, modality);
      const effectiveMaxPenalty = getEffectiveMaxPenalty(appState, category, modality);

      const merged: ScoreSubmission = {
        ...existing,
        ...updates,
        // Mantener cualquier operación administrativa de corrección separada de las calificaciones del panel
        isAdministrativeCorrection: true,
        administrativeCorrectionByUserId: req.sessionUser!.userId,
        administrativeCorrectionAt: new Date().toISOString(),
        administrativeCorrectionReason: reason,
        // Una corrección de mesa de control es un cambio de versión como cualquier otro.
        // Sin esto, un juez con una copia obsoleta coincidiría en `expectedRevision` y
        // pisaría la corrección sin detectable conflicto.
        revision: (existing.revision || 0) + 1,
        // Preservar la autoría y juez del panel para no confundir al admin/superadmin con un juez de panel
        judgeId: existing.judgeId,
        judgeName: existing.judgeName,
        dancerId: existing.dancerId,
        roundId: existing.roundId,
      };

      if (merged.didNotShow) {
        merged.totalCriteria = 0;
        merged.penalty = 0;
        merged.finalScore = 0;
      } else {
        const rawPenalty =
          updates.penalty !== undefined && updates.penalty !== null
            ? updates.penalty
            : merged.penalty || 0;

        if (typeof rawPenalty !== 'number' || !Number.isFinite(rawPenalty)) {
          res.status(400).json({
            error: 'La penalización debe ser un número finito.',
          });
          return;
        }

        if (rawPenalty < 0) {
          res.status(400).json({
            error: 'La penalización no puede ser un valor negativo.',
          });
          return;
        }

        if (!hasMaxTwoDecimals(rawPenalty)) {
          res.status(400).json({
            error: 'La penalización no puede tener más de dos decimales.',
          });
          return;
        }

        if (effectiveMaxPenalty === 0 && rawPenalty > 0) {
          res.status(400).json({
            error: 'Las penalizaciones positivas están deshabilitadas para esta categoría/modalidad.',
          });
          return;
        }

        if (rawPenalty > effectiveMaxPenalty) {
          res.status(400).json({
            error: `La penalización (${rawPenalty.toFixed(2)}) supera el límite máximo permitido (${effectiveMaxPenalty.toFixed(2)}).`,
          });
          return;
        }

        const effectiveConfig = resolveCompetitionConfiguration(appState, { roundId: dancer?.modalityId });
        const policyMinPenalty = effectiveConfig?.penaltyPolicy?.minPenalty;
        const effectiveMinPenalty = policyMinPenalty !== undefined ? policyMinPenalty : 0.30;

        if (rawPenalty > 0 && effectiveMinPenalty > 0 && rawPenalty < effectiveMinPenalty) {
          res.status(400).json({
            error: `La penalización mínima es ${effectiveMinPenalty.toFixed(2)} (o 0.00 sin penalización).`,
          });
          return;
        }

        // P0-3: la corrección administrativa usa la MISMA política que el panel. Antes
        // promediaba `Object.values` sin tipos ni rangos: {crit-1: 9999} se aceptaba y
        // publicaba como nota oficial, y un conjunto parcial se promediaba igual.
        const criteriaValidation = validateCriteriaScores(
          merged.criteriaScores,
          appState,
          category,
          modality
        );
        if (!criteriaValidation.valid) {
          res.status(400).json({ error: criteriaValidation.error });
          return;
        }
        merged.criteriaScores = criteriaValidation.normalized;
        const avg = criteriaValidation.average;
        const penalty = roundToPrecision(rawPenalty, 2);
        const totalCriteria = roundToPrecision(avg, 2);
        const net = roundToPrecision(totalCriteria - penalty, 2);

        // Si restar la penalización deja la nota por debajo del mínimo configurado, se rechaza
        if (net < minScore) {
          res.status(400).json({
            error: `La penalización (${penalty.toFixed(2)}) reduce la nota por debajo del mínimo configurado (${minScore.toFixed(2)}). Nota neta: ${net.toFixed(2)}. Penalización rechazada.`,
          });
          return;
        }

        merged.totalCriteria = totalCriteria;
        merged.penalty = penalty;
        merged.finalScore = net;
      }

      appState.scores[scoreIdx] = merged;

      appendAuditEntry(appState, {
        participantId: existing.dancerId,
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: 'score_override',
        details:
          `Corrección administrativa sobre la calificación de ${existing.dancerId} (juez ${existing.judgeId}). ` +
          `Motivo: ${reason}`,
        previousValue: {
          revision: existing.revision,
          criteriaScores: existing.criteriaScores,
          penalty: existing.penalty,
          finalScore: existing.finalScore,
        },
        newValue: {
          revision: merged.revision,
          criteriaScores: merged.criteriaScores,
          penalty: merged.penalty,
          finalScore: merged.finalScore,
          reason,
          originalJudgeId: existing.judgeId,
        },
      });

      appState.version = (appState.version || 0) + 1;
      persistState();

      res.json({ success: true, score: merged, version: appState.version });
    }
  );

  // Admin / SuperAdmin: registro administrativo de calificación o ausencia en nombre de un juez asignado (operación separada, auditada y autorizada)
  app.post(
    '/api/scores/administrative-correction',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const {
        dancerId,
        judgeId,
        roundId: requestedRoundId,
        criteriaScores = {},
        penalty = 0,
        penaltyReason,
        reason: customReason,
        administrativeCorrectionReason,
        didNotShow = false,
      } = req.body || {};

      const reason = (
        administrativeCorrectionReason ||
        customReason ||
        penaltyReason ||
        ''
      ).trim();
      if (!reason) {
        res.status(400).json({
          error: 'El motivo de la corrección administrativa es obligatorio.',
        });
        return;
      }

      if (!dancerId || !judgeId) {
        res.status(400).json({ error: 'dancerId y judgeId son obligatorios.' });
        return;
      }

      const dancer = appState.dancers.find((d) => d.id === dancerId);
      if (!dancer) {
        res.status(400).json({ error: 'El participante especificado no existe.' });
        return;
      }

      const category = appState.categories.find((c) => c.id === dancer.categoryId);
      const modality = category?.modalities.find((m) => m.id === dancer.modalityId);
      const roundResolution = resolveScoringRound(
        appState,
        dancer.modalityId,
        requestedRoundId,
        dancer.categoryId
      );
      if (roundResolution.error) {
        res.status(roundResolution.statusCode || 400).json({ error: roundResolution.error });
        return;
      }

      const panelResolution = resolveRoundPanelAuthority(appState, {
        roundId: roundResolution.round?.id,
        categoryId: dancer.categoryId,
        modalityId: dancer.modalityId,
      });
      if (!panelResolution.authority) {
        res.status(panelResolution.statusCode || 400).json({ error: panelResolution.error });
        return;
      }
      if (!panelResolution.authority.panel.includes(judgeId)) {
        res.status(403).json({
          error: 'El juez indicado no pertenece al panel histórico de esta ronda.',
        });
        return;
      }

      const judgeUser = appState.users.find((u) => u.id === judgeId);
      const judgeName = judgeUser?.name || `Juez (${judgeId})`;

      const minScore = getEffectiveMinScore(appState, category, modality);
      const effectiveMaxPenalty = getEffectiveMaxPenalty(appState, category, modality);

      let totalCriteria = 0;
      let finalScore = 0;
      let parsedPenalty = 0;
      let administrativeCriteriaScores: Record<string, number> = criteriaScores;

      if (didNotShow) {
        totalCriteria = 0;
        parsedPenalty = 0;
        finalScore = 0;
        appState.dancers = appState.dancers.map((d) =>
          d.id === dancerId ? { ...d, didNotShow: true } : d
        );
      } else {
        const rawPenalty = penalty !== undefined && penalty !== null ? penalty : 0;

        if (typeof rawPenalty !== 'number' || !Number.isFinite(rawPenalty)) {
          res.status(400).json({
            error: 'La penalización debe ser un número finito.',
          });
          return;
        }

        if (rawPenalty < 0) {
          res.status(400).json({
            error: 'La penalización no puede ser un valor negativo.',
          });
          return;
        }

        if (!hasMaxTwoDecimals(rawPenalty)) {
          res.status(400).json({
            error: 'La penalización no puede tener más de dos decimales.',
          });
          return;
        }

        if (effectiveMaxPenalty === 0 && rawPenalty > 0) {
          res.status(400).json({
            error: 'Las penalizaciones positivas están deshabilitadas para esta categoría/modalidad.',
          });
          return;
        }

        if (rawPenalty > effectiveMaxPenalty) {
          res.status(400).json({
            error: `La penalización (${rawPenalty.toFixed(2)}) supera el límite máximo permitido (${effectiveMaxPenalty.toFixed(2)}).`,
          });
          return;
        }

        const effectiveConfig = resolveCompetitionConfiguration(appState, { roundId: dancer?.modalityId });
        const policyMinPenalty = effectiveConfig?.penaltyPolicy?.minPenalty;
        const effectiveMinPenalty = policyMinPenalty !== undefined ? policyMinPenalty : 0.30;

        if (rawPenalty > 0 && effectiveMinPenalty > 0 && rawPenalty < effectiveMinPenalty) {
          res.status(400).json({
            error: `La penalización mínima es ${effectiveMinPenalty.toFixed(2)} (o 0.00 sin penalización).`,
          });
          return;
        }

        const criteriaValidation = validateCriteriaScores(criteriaScores, appState, category, modality);
        if (!criteriaValidation.valid) {
          res.status(400).json({ error: criteriaValidation.error });
          return;
        }
        const avg = criteriaValidation.average;
        administrativeCriteriaScores = criteriaValidation.normalized;

        parsedPenalty = roundToPrecision(rawPenalty, 2);
        totalCriteria = roundToPrecision(avg, 2);
        const net = roundToPrecision(totalCriteria - parsedPenalty, 2);

        if (net < minScore) {
          res.status(400).json({
            error: `La penalización (${parsedPenalty.toFixed(2)}) reduce la nota por debajo del mínimo configurado (${minScore.toFixed(2)}). Nota neta: ${net.toFixed(2)}. Penalización rechazada.`,
          });
          return;
        }

        finalScore = net;
      }

      const existingIdx = findScoreIndex(
        appState.scores,
        {
          roundId: roundResolution.round?.id,
          dancerId,
          judgeId,
        },
        appState.rounds,
        dancer.categoryId
      );
      const existing = existingIdx >= 0 ? appState.scores[existingIdx] : null;

      const correctedSubmission: ScoreSubmission = {
        // Se conserva la identidad y los metadatos de la nota existente (idempotencyKey,
        // transferredFrom, revision base). Reconstruirla desde cero perdía la clave de
        // idempotencia y reseteaba la revisión, lo que permitía que un juez con una
        // copia obsoleta pisara la corrección sin conflicto.
        ...(existing || {}),
        id: existing?.id || `score-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dancerId,
        ...(roundResolution.round?.id ? { roundId: roundResolution.round.id } : {}),
        judgeId,
        judgeName,
        criteriaScores: administrativeCriteriaScores,
        penalty: parsedPenalty,
        penaltyReason: penaltyReason || reason,
        totalCriteria,
        finalScore,
        timestamp: new Date().toISOString(),
        confirmed: true,
        didNotShow: Boolean(didNotShow),
        isAdministrativeCorrection: true,
        administrativeCorrectionByUserId: req.sessionUser!.userId,
        administrativeCorrectionAt: new Date().toISOString(),
        administrativeCorrectionReason: reason,
        revision: (existing?.revision || 0) + 1,
      };

      if (existingIdx >= 0) {
        appState.scores[existingIdx] = correctedSubmission;
      } else {
        appState.scores.push(correctedSubmission);
      }

      // P1-1: toda corrección administrativa deja asiento append-only con actor,
      // antes/después y revisión. Antes este endpoint (distinto de PUT /api/scores/:id)
      // no auditaba nada, así que una nota oficial podía cambiarse sin acta.
      appendAuditEntry(appState, {
        participantId: dancerId,
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: 'score_override',
        details:
          `Corrección administrativa (registro directo) sobre la calificación de ${dancerId} ` +
          `(juez ${judgeId}). Motivo: ${reason}`,
        previousValue: existing
          ? {
              revision: existing.revision,
              criteriaScores: existing.criteriaScores,
              penalty: existing.penalty,
              finalScore: existing.finalScore,
              didNotShow: existing.didNotShow,
            }
          : null,
        newValue: {
          revision: correctedSubmission.revision,
          criteriaScores: administrativeCriteriaScores,
          penalty: correctedSubmission.penalty,
          finalScore: correctedSubmission.finalScore,
          didNotShow: correctedSubmission.didNotShow,
          reason,
          originalJudgeId: judgeId,
        },
      });

      appState.version = (appState.version || 0) + 1;
      persistState();

      res.json({ success: true, score: correctedSubmission, version: appState.version });
    }
  );

  // Admin / SuperAdmin: update competition configuration (e.g. minScore, maxPenalty)
  app.put(
    '/api/competition',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: Request, res: Response) => {
      const incoming = req.body || {};

      /*
       * P1-6: la escala se valida como un par coherente, no como dos campos sueltos.
       * Antes `maxScore` no se miraba (1000 se aceptaba y anulaba el control de rango) y
       * `minScore` estaba clavado a 10, lo que impedía competencias de otra escala.
       */
      const currentCompetition = appState.competition || {};
      const nextMin =
        incoming.minScore !== undefined ? Number(incoming.minScore) : currentCompetition.minScore;
      const nextMax =
        incoming.maxScore !== undefined ? Number(incoming.maxScore) : currentCompetition.maxScore;

      if (incoming.minScore !== undefined && !Number.isFinite(nextMin)) {
        res.status(400).json({ error: 'minScore debe ser un número finito.' });
        return;
      }
      if (incoming.maxScore !== undefined && !Number.isFinite(nextMax)) {
        res.status(400).json({ error: 'maxScore debe ser un número finito.' });
        return;
      }

      const effectiveMin = nextMin === undefined ? 0 : (nextMin as number);
      const effectiveMax = nextMax === undefined ? 10 : (nextMax as number);

      if (effectiveMin < 0 || effectiveMin > MAX_SUPPORTED_SCORE) {
        res.status(400).json({
          error: `minScore debe estar entre 0 y ${MAX_SUPPORTED_SCORE}.`,
        });
        return;
      }
      if (effectiveMax <= 0 || effectiveMax > MAX_SUPPORTED_SCORE) {
        res.status(400).json({
          error: `maxScore debe ser mayor que 0 y no superar ${MAX_SUPPORTED_SCORE}.`,
        });
        return;
      }
      if (effectiveMin >= effectiveMax) {
        res.status(400).json({ error: 'minScore debe ser menor que maxScore.' });
        return;
      }

      if (incoming.minScore !== undefined) incoming.minScore = nextMin;
      if (incoming.maxScore !== undefined) incoming.maxScore = nextMax;
      if (incoming.maxPenalty !== undefined) {
        if (incoming.maxPenalty === null || incoming.maxPenalty === '') {
          delete incoming.maxPenalty;
          if (appState.competition) {
            delete appState.competition.maxPenalty;
          }
        } else {
          const penVal = typeof incoming.maxPenalty === 'number' ? incoming.maxPenalty : Number(incoming.maxPenalty);
          const validation = validateMaxPenaltyConfig(penVal);
          if (!validation.valid) {
            res.status(400).json({
              error: validation.error,
            });
            return;
          }
          incoming.maxPenalty = penVal;
        }
      }
      appState.competition = {
        ...(appState.competition || {}),
        ...incoming,
      };
      appState.version = (appState.version || 0) + 1;
      persistState();
      res.json({ success: true, competition: appState.competition, version: appState.version });
    }
  );

  // SuperAdmin: delete score
  /*
   * Borrado destructivo de una nota (Step 3F, D8/ADR-3F-008).
   *
   * - 404 si la nota no existe (antes devolvía 200 y borraba nada).
   * - 409 `score_finality` si la ronda de la nota está CLOSED o PUBLISHED: no
   *   existe ninguna vía destructiva para resultados ya oficializados. El
   *   mecanismo correcto es la CORRECCIÓN ADMINISTRATIVA, que conserva motivo,
   *   revisión, actor, timestamp y auditoría.
   * - La ronda se resuelve con `resolveScoringRound`/`isScoreInRound`, NO con
   *   igualdad ingenua de `roundId` (las notas históricas no lo tienen).
   */
  app.delete(
    '/api/scores/:id',
    requireAuth as any,
    requireRole('superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const { id } = req.params;
      const scoreIndex = appState.scores.findIndex((s) => s.id === id);
      if (scoreIndex < 0) {
        res.status(404).json({ error: `La calificación "${id}" no existe.` });
        return;
      }

      const target = appState.scores[scoreIndex];
      const targetDancer = appState.dancers.find((d) => d.id === target.dancerId);
      const resolution = resolveScoringRound(
        appState,
        targetDancer?.modalityId || '',
        target.roundId,
        targetDancer?.categoryId
      );
      /*
       * Si la resolución automática NO identifica una ronda (nota legacy sin
       * `roundId` en una modalidad con varias rondas), la nota puede seguir
       * compitiendo en una ronda ya oficializada. Se barren las rondas de la
       * modalidad y se busca aquella en la que la nota realmente cuenta: si esa
       * ronda está cerrada o publicada, el borrado queda bloqueado.
       */
      const finalityRound =
        resolution.round ||
        (targetDancer
          ? (appState.rounds || []).find(
              (r) =>
                r.modalityId === targetDancer.modalityId &&
                (r.status === 'closed' || r.status === 'published') &&
                isScoreInRound(
                  target,
                  r,
                  appState.rounds,
                  {
                    modalityId: targetDancer.modalityId,
                    categoryId: targetDancer.categoryId,
                  }
                )
            )
          : undefined);

      const resolvedRound = resolution.round || finalityRound;
      const participant =
        targetDancer && resolvedRound
          ? { modalityId: targetDancer.modalityId, categoryId: targetDancer.categoryId }
          : undefined;

      const belongsToResolvedRound =
        !resolvedRound ||
        isScoreInRound(target, resolvedRound, appState.rounds, participant);

      if (
        resolvedRound &&
        belongsToResolvedRound &&
        (resolvedRound.status === 'closed' || resolvedRound.status === 'published')
      ) {
        res.status(409).json({
          error:
            `No se puede eliminar una calificación de una ronda "${resolvedRound.status}". ` +
            'Use la corrección administrativa, que preserva el historial de la nota.',
          conflict: {
            scope: 'score_finality',
            roundId: resolvedRound.id,
            roundStatus: resolvedRound.status,
            scoreId: id,
          },
        });
        return;
      }

      appState.scores.splice(scoreIndex, 1);
      appState.version = (appState.version || 0) + 1;
      appendAuditEntry(appState, {
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: 'score_deleted',
        details: `Calificación "${id}" eliminada por superadministrador.`,
        roundId: resolvedRound?.id,
        previousValue: target,
      });
      persistState();
      res.json({ success: true, version: appState.version });
    }
  );

  // Admin / SuperAdmin: add or update dancer
  app.post(
    '/api/dancers',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: Request, res: Response) => {
      const dancer = req.body as Dancer;
      if (!dancer || !dancer.name || !dancer.categoryId || !dancer.modalityId) {
        res.status(400).json({ error: 'Datos de bailarín inválidos' });
        return;
      }
      const idx = appState.dancers.findIndex((d) => d.id === dancer.id);
      if (idx >= 0) {
        appState.dancers[idx] = dancer;
      } else {
        appState.dancers.push(dancer);
      }
      appState.version = (appState.version || 0) + 1;
      persistState();
      res.json({ success: true, dancer, version: appState.version });
    }
  );

  // Admin / SuperAdmin: delete dancer
  app.delete(
    '/api/dancers/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: Request, res: Response) => {
      const { id } = req.params;
      const dancerIndex = appState.dancers.findIndex((d) => d.id === id);
      if (dancerIndex < 0) {
        res.status(404).json({ error: `El participante "${id}" no existe.` });
        return;
      }
      const dancerToRemove = appState.dancers[dancerIndex];

      /*
       * D8: eliminar un participante no puede descartar en silencio resultados ya
       * oficializados. Si tiene notas en una ronda CLOSED o PUBLISHED se rechaza
       * el borrado y se exige la corrección administrativa.
       */
      const participant = {
        modalityId: dancerToRemove.modalityId,
        categoryId: dancerToRemove.categoryId,
      };
      /*
       * Se revisa CADA nota del participante: la ronda se resuelve por nota (no por
       * modalidad) y, si la resolución automática no identifica una ronda, se barren
       * las rondas de la modalidad buscando aquella en la que la nota cuenta.
       */
      const blockedRound = appState.scores
        .filter((s) => s.dancerId === id)
        .map((score) => {
          const resolution = resolveScoringRound(
            appState,
            dancerToRemove.modalityId,
            score.roundId,
            dancerToRemove.categoryId
          );
          if (resolution.round) return resolution.round;
          return (appState.rounds || []).find(
            (r) =>
              r.modalityId === dancerToRemove.modalityId &&
              (r.status === 'closed' || r.status === 'published') &&
              isScoreInRound(score, r, appState.rounds, participant)
          );
        })
        .find((r) => r && (r.status === 'closed' || r.status === 'published'));

      if (blockedRound) {
        res.status(409).json({
          error:
            `No se puede eliminar el participante porque tiene calificaciones en la ronda "${blockedRound.status}" ` +
            `"${blockedRound.name}". Los resultados oficializados no se descartan de forma destructiva.`,
          conflict: {
            scope: 'score_finality',
            roundId: blockedRound.id,
            roundStatus: blockedRound.status,
            dancerId: id,
          },
        });
        return;
      }

      appState.dancers = appState.dancers.filter((d) => d.id !== id);
      appState.scores = appState.scores.filter((s) => s.dancerId !== id);
      appState.version = (appState.version || 0) + 1;
      persistState();
      res.json({ success: true, version: appState.version });
    }
  );

  // Admin / SuperAdmin: acción explícita y autorizada para confirmar o revocar ausencia oficial
  app.post(
    '/api/dancers/:id/official-absence',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const { id } = req.params;
      const { confirmed, reason } = req.body || {};

      if (typeof confirmed !== 'boolean') {
        res.status(400).json({
          error: 'El campo "confirmed" es obligatorio y debe ser un valor booleano (true o false).',
        });
        return;
      }

      const dancerIdx = appState.dancers.findIndex((d) => d.id === id);
      if (dancerIdx === -1) {
        res.status(404).json({ error: 'Participante no encontrado.' });
        return;
      }

      const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
      if (!trimmedReason) {
        res.status(400).json({
          error: confirmed
            ? 'El motivo de la confirmación de ausencia oficial es obligatorio para auditoría.'
            : 'El motivo de la revocación de ausencia oficial es obligatorio para auditoría.',
        });
        return;
      }

      const targetDancer = appState.dancers[dancerIdx];
      const now = new Date().toISOString();
      const currentRecord = targetDancer.officialAbsence;

      const previousHistory: OfficialAbsenceHistoryEntry[] = Array.isArray(currentRecord?.history)
        ? [...currentRecord.history]
        : currentRecord?.confirmedAt
        ? [
            {
              action: currentRecord.confirmed ? 'confirmed' : 'revoked',
              userId: currentRecord.confirmedByUserId,
              userName: currentRecord.confirmedByUserName,
              timestamp: currentRecord.confirmedAt,
              reason: currentRecord.reason,
            },
          ]
        : [];

      const newHistoryEntry: OfficialAbsenceHistoryEntry = {
        action: confirmed ? 'confirmed' : 'revoked',
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        timestamp: now,
        reason: trimmedReason,
      };

      const updatedHistory = [...previousHistory, newHistoryEntry];

      const officialRecord: OfficialAbsenceRecord = {
        confirmed,
        confirmedByUserId: req.sessionUser!.userId,
        confirmedByUserName: req.sessionUser!.name,
        confirmedAt: now,
        reason: trimmedReason,
        history: updatedHistory,
      };

      const updatedDancer: Dancer = {
        ...targetDancer,
        didNotShow: confirmed, // Mantener en sincronía la bandera histórica vigente
        officialAbsence: officialRecord,
      };

      appState.dancers[dancerIdx] = updatedDancer;
      appState.version = (appState.version || 0) + 1;
      /*
       * Step 3G (ADR-3G-009): la confirmación/revocación de una ausencia OFICIAL es
       * una decisión administrativa que cambiaba el estado sin dejar traza. El log
       * histórico ya contenía `official_absence_confirmed` (fuera del tipo); ahora
       * se emite con actor, motivo y estado antes/después.
       */
      appendAuditEntry(appState, {
        participantId: targetDancer.id,
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: 'official_absence_confirmed',
        details: confirmed
          ? `La mesa de control confirmó la ausencia oficial de ${targetDancer.id}. Motivo: ${trimmedReason}`
          : `La mesa de control revocó la ausencia oficial de ${targetDancer.id}. Motivo: ${trimmedReason}`,
        previousValue: currentRecord
          ? {
              confirmed: currentRecord.confirmed,
              confirmedAt: currentRecord.confirmedAt,
              reason: currentRecord.reason,
            }
          : null,
        newValue: { confirmed, confirmedAt: now, reason: trimmedReason },
      });
      persistState();

      res.json({ success: true, dancer: updatedDancer, version: appState.version });
    }
  );

  // Admin / SuperAdmin: batch import dancers (UX-007)
  app.post(
    '/api/dancers/batch-import',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const { newDancers, newCategories, updateDancers } = req.body || {};
      if (!Array.isArray(newDancers)) {
        res.status(400).json({ error: 'newDancers debe ser un array' });
        return;
      }

      if (newDancers.length === 0 && (!Array.isArray(updateDancers) || updateDancers.length === 0)) {
        res.status(400).json({ error: 'El lote de importación no puede estar vacío' });
        return;
      }

      if (newDancers.length > 2000) {
        res.status(400).json({ error: 'El lote supera el límite máximo permitido de 2,000 participantes' });
        return;
      }

      const sanitizeText = (val: unknown, maxLen = 150): string => {
        if (val === null || val === undefined) return '';
        return String(val)
          .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
          .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
          .trim()
          .slice(0, maxLen);
      };

      // 1. Clonar categorías existentes para validación preflight atómica
      const categoriesMap = new Map<string, any>(
        appState.categories.map((c) => [c.id, JSON.parse(JSON.stringify(c))])
      );

      if (Array.isArray(newCategories)) {
        for (const nc of newCategories) {
          if (!nc || typeof nc !== 'object' || !nc.id || !nc.name) {
            res.status(400).json({ error: 'Estructura de categoría inválida en newCategories' });
            return;
          }
          const catId = sanitizeText(nc.id, 64);
          const catName = sanitizeText(nc.name, 100);
          const modalities = Array.isArray(nc.modalities) ? nc.modalities : [];

          if (!categoriesMap.has(catId)) {
            categoriesMap.set(catId, {
              id: catId,
              name: catName,
              order: typeof nc.order === 'number' ? nc.order : categoriesMap.size + 1,
              modalities: modalities.map((m: any, mIdx: number) => ({
                id: sanitizeText(m.id, 64) || `mod-${Date.now()}-${mIdx}`,
                categoryId: catId,
                name: sanitizeText(m.name, 100) || 'Solista',
                order: typeof m.order === 'number' ? m.order : mIdx + 1,
                roundType: m.roundType,
                usesBibNumber: typeof m.usesBibNumber === 'boolean' ? m.usesBibNumber : undefined,
              })),
            });
          } else {
            const existing = categoriesMap.get(catId)!;
            const modMap = new Map(existing.modalities.map((m: any) => [m.id, m]));
            modalities.forEach((m: any, mIdx: number) => {
              const mId = sanitizeText(m.id, 64);
              if (mId && !modMap.has(mId)) {
                modMap.set(mId, {
                  id: mId,
                  categoryId: catId,
                  name: sanitizeText(m.name, 100) || 'Solista',
                  order: typeof m.order === 'number' ? m.order : modMap.size + 1,
                  roundType: m.roundType,
                  usesBibNumber: typeof m.usesBibNumber === 'boolean' ? m.usesBibNumber : undefined,
                });
              }
            });
            existing.modalities = Array.from(modMap.values());
          }
        }
      }

      // 2. Preflight validation de todos los nuevos participantes (todo o nada)
      const sanitizedDancers: Dancer[] = [];
      const validationErrors: string[] = [];

      newDancers.forEach((d: any, index: number) => {
        if (!d || typeof d !== 'object') {
          validationErrors.push(`Fila ${index + 1}: el elemento de participante no es válido.`);
          return;
        }

        const name = sanitizeText(d.name, 120);
        const categoryId = sanitizeText(d.categoryId, 64);
        const modalityId = sanitizeText(d.modalityId, 64);
        const bibNumber = d.bibNumber !== undefined && d.bibNumber !== null && String(d.bibNumber).trim() !== ''
          ? sanitizeText(d.bibNumber, 20)
          : undefined;
        const studioOrCountry = d.studioOrCountry ? sanitizeText(d.studioOrCountry, 150) : undefined;

        if (!name || name.length < 2) {
          validationErrors.push(`Fila ${index + 1}: el nombre del participante es obligatorio (mínimo 2 caracteres).`);
          return;
        }

        const cat = categoriesMap.get(categoryId);
        if (!cat) {
          validationErrors.push(`Fila ${index + 1}: categoría ID "${categoryId}" no encontrada.`);
          return;
        }

        const mod = Array.isArray(cat.modalities)
          ? cat.modalities.find((m: any) => m.id === modalityId)
          : undefined;
        if (!mod) {
          validationErrors.push(`Fila ${index + 1}: modalidad ID "${modalityId}" no encontrada en categoría "${cat.name}".`);
          return;
        }

        const id = typeof d.id === 'string' && d.id.trim()
          ? sanitizeText(d.id, 64)
          : `dan-${Date.now()}-${index}-${crypto.randomBytes(3).toString('hex')}`;

        sanitizedDancers.push({
          id,
          name,
          categoryId,
          modalityId,
          bibNumber,
          studioOrCountry,
        });
      });

      // Si existe algún error en el lote, rechazar completamente la operación (cero mutación)
      if (validationErrors.length > 0) {
        res.status(400).json({
          error: `El lote contiene ${validationErrors.length} error(es) de validación.`,
          details: validationErrors.slice(0, 20),
        });
        return;
      }

      // 3. Procesar actualizaciones de participantes existentes si aplica (updateDancers)
      let updatedDancersCount = 0;
      if (Array.isArray(updateDancers)) {
        for (const upd of updateDancers) {
          if (!upd || typeof upd !== 'object' || !upd.id) continue;
          const dancerIdx = appState.dancers.findIndex((d) => d.id === upd.id);
          if (dancerIdx >= 0) {
            const existing = appState.dancers[dancerIdx];
            appState.dancers[dancerIdx] = {
              ...existing,
              name: upd.name ? sanitizeText(upd.name, 120) : existing.name,
              studioOrCountry: upd.studioOrCountry !== undefined
                ? sanitizeText(upd.studioOrCountry, 150) || undefined
                : existing.studioOrCountry,
              bibNumber: upd.bibNumber !== undefined
                ? (upd.bibNumber ? sanitizeText(upd.bibNumber, 20) : undefined)
                : existing.bibNumber,
            };
            updatedDancersCount++;
          }
        }
      }

      // 4. Mutación atómica del estado
      appState.categories = Array.from(categoriesMap.values());
      appState.dancers.push(...sanitizedDancers);
      appState.version = (appState.version || 0) + 1;

      // 5. Asiento oficial de auditoría append-only
      const auditEntry = appendAuditEntry(appState, {
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role as any,
        action: 'participant_batch_imported',
        details: `Importación masiva: ${sanitizedDancers.length} nuevos participantes incorporados, ${updatedDancersCount} actualizados. Categorías registradas: ${categoriesMap.size}.`,
        newValue: {
          createdCount: sanitizedDancers.length,
          updatedCount: updatedDancersCount,
          categoriesCount: categoriesMap.size,
          firstDancerId: sanitizedDancers[0]?.id,
          lastDancerId: sanitizedDancers[sanitizedDancers.length - 1]?.id,
        },
      });

      persistState();

      res.json({
        success: true,
        version: appState.version,
        count: sanitizedDancers.length,
        createdDancersCount: sanitizedDancers.length,
        updatedDancersCount,
        auditEntryId: auditEntry.id,
      });
    }
  );

  // Admin / SuperAdmin: update categories
  app.put(
    '/api/categories',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: Request, res: Response) => {
      const { categories } = req.body || {};
      if (!Array.isArray(categories)) {
        res.status(400).json({ error: 'categories debe ser un array' });
        return;
      }

      // Validar maxPenalty en categorías y modalidades
      const competitionMaxScore =
        appState.competition?.maxScore !== undefined && Number.isFinite(appState.competition.maxScore)
          ? appState.competition.maxScore
          : 10;

      const validateScale = (
        label: string,
        minRaw: unknown,
        maxRaw: unknown,
        fallbackMin: number,
        fallbackMax: number
      ): string | null => {
        const min = minRaw === undefined ? fallbackMin : Number(minRaw);
        const max = maxRaw === undefined ? fallbackMax : Number(maxRaw);
        if (!Number.isFinite(min) || min < 0 || min > MAX_SUPPORTED_SCORE) {
          return `La escala mínima de ${label} debe estar entre 0 y ${MAX_SUPPORTED_SCORE}.`;
        }
        if (!Number.isFinite(max) || max <= 0 || max > MAX_SUPPORTED_SCORE) {
          return `La escala máxima de ${label} debe ser mayor que 0 y no superar ${MAX_SUPPORTED_SCORE}.`;
        }
        if (min >= max) {
          return `La escala mínima de ${label} debe ser menor que la máxima.`;
        }
        return null;
      };

      for (const cat of categories) {
        /*
         * REG-02: `calculateRoundResults` rechaza `additionalMedalists` fuera de 0..10
         * entero. Aceptarlo aquí dejaba guardada una configuración con la que el motor
         * no puede calcular el podio: el fallo aparecía al publicar resultados.
         */
        if (cat.additionalMedalists !== undefined) {
          const medalists = cat.additionalMedalists;
          if (typeof medalists !== 'number' || !Number.isInteger(medalists) || medalists < 0 || medalists > 10) {
            res.status(400).json({
              error: `additionalMedalists en la categoría "${cat.name || cat.id}" debe ser un entero entre 0 y 10.`,
            });
            return;
          }
        }

        const categoryScaleError = validateScale(
          `la categoría "${cat.name || cat.id}"`,
          cat.minScore,
          cat.maxScore,
          0,
          competitionMaxScore
        );
        if (categoryScaleError) {
          res.status(400).json({ error: categoryScaleError });
          return;
        }
        if (cat.maxPenalty !== undefined) {
          if (cat.maxPenalty === null || cat.maxPenalty === '') {
            delete cat.maxPenalty;
          } else {
            const pen = typeof cat.maxPenalty === 'number' ? cat.maxPenalty : Number(cat.maxPenalty);
            const validation = validateMaxPenaltyConfig(pen);
            if (!validation.valid) {
              res.status(400).json({
                error: `maxPenalty en la categoría "${cat.name || cat.id}": ${validation.error}`,
              });
              return;
            }
            cat.maxPenalty = pen;
          }
        }

        if (Array.isArray(cat.modalities)) {
          for (const mod of cat.modalities) {
            const modalityScaleError = validateScale(
              `la modalidad "${mod.name || mod.id}"`,
              mod.minScore,
              mod.maxScore,
              cat.minScore === undefined ? 0 : Number(cat.minScore),
              cat.maxScore === undefined ? competitionMaxScore : Number(cat.maxScore)
            );
            if (modalityScaleError) {
              res.status(400).json({ error: modalityScaleError });
              return;
            }

            if (mod.additionalMedalists !== undefined) {
              const medalists = mod.additionalMedalists;
              if (
                typeof medalists !== 'number' ||
                !Number.isInteger(medalists) ||
                medalists < 0 ||
                medalists > 10
              ) {
                res.status(400).json({
                  error: `additionalMedalists en la modalidad "${mod.name || mod.id}" debe ser un entero entre 0 y 10.`,
                });
                return;
              }
            }

            /*
             * P2-1: si el cliente omite `assignedJudgeIds` (por ejemplo, al editar solo
             * el nombre), se conserva el panel vigente. Antes el campo desaparecía del
             * objeto y la modalidad quedaba sin panel sin que nadie lo pidiera.
             */
            if (mod.assignedJudgeIds === undefined) {
              const previousModality = appState.categories
                .find((c) => c.id === cat.id)
                ?.modalities?.find((m) => m.id === mod.id);
              if (previousModality?.assignedJudgeIds) {
                mod.assignedJudgeIds = previousModality.assignedJudgeIds;
              }
            }

            if (mod.maxPenalty !== undefined) {
              if (mod.maxPenalty === null || mod.maxPenalty === '') {
                delete mod.maxPenalty;
              } else {
                const pen = typeof mod.maxPenalty === 'number' ? mod.maxPenalty : Number(mod.maxPenalty);
                const validation = validateMaxPenaltyConfig(pen);
                if (!validation.valid) {
                  res.status(400).json({
                    error: `maxPenalty en la modalidad "${mod.name || mod.id}": ${validation.error}`,
                  });
                  return;
                }
                mod.maxPenalty = pen;
              }
            }

            /*
             * P0-1: el panel de jueces es la autoridad que habilita calificar. El
             * servidor ya lo exigía al registrar notas, pero no existía ningún punto
             * que lo escribiera: `assignedJudgeIds` solo se leía. Sin esta validación,
             * un `PUT /api/categories` podía asignar ids inexistentes, cuentas que no
             * son jueces o duplicados, y el panel quedaba «configurado» sin ser real.
             */
            if (mod.assignedJudgeIds !== undefined) {
              if (!Array.isArray(mod.assignedJudgeIds)) {
                res.status(400).json({
                  error: `assignedJudgeIds de la modalidad "${mod.name || mod.id}" debe ser un array.`,
                });
                return;
              }
              if (mod.assignedJudgeIds.length > 50) {
                res.status(400).json({
                  error: `El panel de la modalidad "${mod.name || mod.id}" no puede superar 50 jueces.`,
                });
                return;
              }
              const seenJudgeIds = new Set<string>();
              for (const judgeId of mod.assignedJudgeIds) {
                if (typeof judgeId !== 'string' || !judgeId.trim()) {
                  res.status(400).json({
                    error: `El panel de la modalidad "${mod.name || mod.id}" contiene un id de juez inválido.`,
                  });
                  return;
                }
                if (seenJudgeIds.has(judgeId)) {
                  res.status(400).json({
                    error: `El panel de la modalidad "${mod.name || mod.id}" contiene el juez duplicado "${judgeId}".`,
                  });
                  return;
                }
                const judge = appState.users.find((u) => u.id === judgeId);
                if (!judge || judge.role !== 'judge') {
                  res.status(400).json({
                    error: `El usuario "${judgeId}" no existe o no tiene rol de juez y no puede formar parte del panel.`,
                  });
                  return;
                }
                seenJudgeIds.add(judgeId);
              }
              mod.assignedJudgeIds = Array.from(seenJudgeIds);
            }
          }
        }
      }

      appState.categories = categories;
      appState.version = (appState.version || 0) + 1;
      persistState();
      res.json({ success: true, version: appState.version });
    }
  );

  // Admin / SuperAdmin: update criteria
  app.put(
    '/api/criteria',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: Request, res: Response) => {
      const { criteria } = req.body || {};
      if (!Array.isArray(criteria)) {
        res.status(400).json({ error: 'criteria debe ser un array' });
        return;
      }
      appState.criteria = criteria;
      appState.version = (appState.version || 0) + 1;
      persistState();
      res.json({ success: true, version: appState.version });
    }
  );

  // SuperAdmin: create user (judge or admin) with optional password or auto-generated secure key
  app.post(
    '/api/users',
    requireAuth as any,
    requireRole('superadmin') as any,
    (req: Request, res: Response) => {
      const { name, username, role = 'judge', judgeIndex, password } = req.body || {};
      if (typeof role !== 'string' || !ALLOWED_USER_ROLES.includes(role)) {
        res.status(400).json({
          error: `Rol inválido: "${String(role)}". Roles permitidos: ${ALLOWED_USER_ROLES.join(', ')}.`,
        });
        return;
      }
      if (!name || typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'El nombre es requerido.' });
        return;
      }
      if (!username || typeof username !== 'string' || !username.trim()) {
        res.status(400).json({ error: 'El nombre de usuario es requerido.' });
        return;
      }

      const cleanUsername = username.trim().toLowerCase();
      const exists = appState.users.some((u) => u.username.toLowerCase() === cleanUsername);
      if (exists) {
        res.status(409).json({ error: 'El nombre de usuario ya está registrado.' });
        return;
      }

      let initialPassword = '';
      if (password && typeof password === 'string' && password.trim()) {
        const passCheck = validatePasswordStrength(password, cleanUsername);
        if (!passCheck.valid) {
          res.status(400).json({ error: passCheck.error });
          return;
        }
        initialPassword = password.trim();
      } else {
        // Cryptographically secure random assignment adhering to strength rules
        initialPassword = generateSecureInitialPassword();
      }

      const newUser: ServerUser = {
        id: `usr-${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: name.trim(),
        username: cleanUsername,
        role: role as any,
        judgeIndex: judgeIndex !== undefined && judgeIndex !== null && !isNaN(parseInt(judgeIndex, 10))
          ? parseInt(judgeIndex, 10)
          : undefined,
        passwordHash: hashPassword(initialPassword),
      };

      appState.users.push(newUser);
      appState.version = (appState.version || 0) + 1;
      persistState();

      const safeUser: User = {
        id: newUser.id,
        username: newUser.username,
        name: newUser.name,
        role: newUser.role,
        judgeIndex: newUser.judgeIndex,
      };

      res.json({
        success: true,
        user: safeUser,
        initialPassword,
        version: appState.version,
      });
    }
  );

  // SuperAdmin: update users safely
  // For new users without password, creates cryptographically random temporary password
  // (does NOT derive predictable key from username)
  app.put(
    '/api/users',
    requireAuth as any,
    requireRole('superadmin') as any,
    (req: Request, res: Response) => {
      const { users } = req.body || {};
      if (!Array.isArray(users)) {
        res.status(400).json({ error: 'users debe ser un array' });
        return;
      }

      // Pre-validate any new passwords before mutating state
      for (const u of users) {
        /*
         * NEW-03: el rol se valida contra la lista canónica. Antes se copiaba tal cual,
         * así que un `role: "owner"` entraba en la base y quedaba fuera de todo
         * `requireRole`, creando una cuenta que no es ni juez ni administrador.
         */
        if (!u || typeof u !== 'object' || !ALLOWED_USER_ROLES.includes(u.role)) {
          res.status(400).json({
            error: `Usuario "${String(u?.username ?? '')}": rol inválido. Roles permitidos: ${ALLOWED_USER_ROLES.join(', ')}.`,
          });
          return;
        }
        if (u.newPassword && typeof u.newPassword === 'string' && u.newPassword.trim()) {
          const passCheck = validatePasswordStrength(u.newPassword.trim(), u.username);
          if (!passCheck.valid) {
            res.status(400).json({
              error: `Usuario "${u.username}": ${passCheck.error}`,
            });
            return;
          }
        }
      }

      const generatedCredentials: { userId: string; username: string; initialPassword: string }[] = [];

      const nextUsers: ServerUser[] = users.map((u: any) => {
        const existing = appState.users.find((eu) => eu.id === u.id);
        let passwordHash = existing ? existing.passwordHash : '';

        if (u.newPassword && typeof u.newPassword === 'string' && u.newPassword.trim()) {
          passwordHash = hashPassword(u.newPassword.trim());
        } else if (!passwordHash) {
          // Cryptographically secure random password assignment adhering to strength rules
          const randomPass = generateSecureInitialPassword();
          passwordHash = hashPassword(randomPass);
          generatedCredentials.push({
            userId: u.id,
            username: u.username,
            initialPassword: randomPass,
          });
        }

        return {
          id: u.id,
          username: u.username,
          name: u.name,
          role: u.role,
          judgeIndex: u.judgeIndex,
          passwordHash,
        };
      });

      /*
       * NEW-01: el sistema no puede quedar sin un superadministrador utilizable.
       * El chequeo se hace sobre el conjunto RESULTANTE y antes de asignarlo: un rechazo
       * no muta nada y el actor conserva su sesión activa.
       */
      const survivingSuperadmins = nextUsers.filter(
        (u) => u.role === 'superadmin' && typeof u.passwordHash === 'string' && u.passwordHash.length > 0
      );
      if (survivingSuperadmins.length === 0) {
        res.status(400).json({
          error:
            'La actualización eliminaría la última cuenta de superadministrador con credenciales. ' +
            'Asigne primero otro superadministrador válido.',
        });
        return;
      }

      appState.users = nextUsers;
      appState.version = (appState.version || 0) + 1;
      persistState();
      res.json({
        success: true,
        version: appState.version,
        generatedCredentials: generatedCredentials.length > 0 ? generatedCredentials : undefined,
      });
    }
  );

  // SuperAdmin: reset database
  app.post(
    '/api/admin/reset',
    requireAuth as any,
    requireRole('superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      /*
       * Step 3I — F-04 / HG-3I-02 (AC-3I-17/18).
       *
       * Antes el reset vaciaba las calificaciones sin tocar rondas, snapshots,
       * cualificaciones ni resoluciones de empate, y sin dejar auditoría: quedaban
       * rondas publicadas con resultado congelado y CERO notas, es decir un acta
       * oficial no reproducible, y empates "resueltos" sin sujeto.
       *
       * Política aprobada (no es un rediseño):
       * - nunca se borran artifacts de ronda (rounds/snapshots/qualifications/
       *   qualificationHistory/tieResolutions): se preservan siempre;
       * - si el reset dejaría una ronda oficializada sin notas se rechaza con 409;
       * - `forceReset` + motivo (≥10) lo permite, dejando constancia explícita;
       * - toda ejecución queda auditada.
       */
      const { keepConfig = false, forceReset = false, reason } = req.body || {};
      const normalizedReason = typeof reason === 'string' ? reason.trim() : '';

      const affectedRounds = (appState.rounds || [])
        .filter((round: any) => {
          if (round?.status !== 'closed' && round?.status !== 'published') return false;
          return (appState.scores || []).some(
            (score: any) =>
              score?.roundId === round.id ||
              (!score?.roundId && isLegacyDefaultRound(round, appState.rounds))
          );
        })
        .map((round: any) => ({ roundId: round.id, name: round.name, status: round.status }));

      if (affectedRounds.length > 0 && !forceReset) {
        res.status(409).json({
          error:
            'El reset eliminaría las calificaciones de rondas ya oficializadas y dejaría resultados publicados sin acta reproducible. Confirme con forceReset y un motivo formal para continuar.',
          code: 'reset_finality',
          conflict: {
            scope: 'reset_finality',
            affectedRounds,
          },
        });
        return;
      }

      if (forceReset && normalizedReason.length < 10) {
        res.status(400).json({
          error:
            'El reset forzado requiere un motivo formal de al menos 10 caracteres. Quedará registrado en la auditoría.',
          code: 'reset_reason_required',
        });
        return;
      }

      const removedScoreCount = (appState.scores || []).length;

      if (keepConfig) {
        appState.scores = [];
        appState.podiumVotes = [];
        appState.debateMessages = [];
        appState.judgeActiveDancers = {};
        appState.dismissedDebateVoteIds = [];
      } else {
        appState.categories = INITIAL_CATEGORIES;
        appState.criteria = INITIAL_CRITERIA;
        appState.dancers = INITIAL_DANCERS;
        appState.scores = [];
        appState.podiumVotes = [];
        appState.debateMessages = [];
        appState.judgeActiveDancers = {};
        appState.dismissedDebateVoteIds = [];
      }

      appendAuditEntry(appState, {
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: 'admin_reset',
        details:
          `Reset administrativo de la base de datos (${keepConfig ? 'conservando configuración' : 'restablecimiento total'}). ` +
          `${removedScoreCount} calificación(es) eliminada(s). ` +
          `Rondas oficializadas afectadas: ${affectedRounds.length}` +
          `${affectedRounds.length > 0 ? ` (forzado: ${normalizedReason})` : ''}.`,
        previousValue: { removedScoreCount, affectedRounds },
        newValue: {
          keepConfig,
          forceReset: Boolean(forceReset),
          reason: normalizedReason || undefined,
          preservedArtifacts: {
            rounds: (appState.rounds || []).length,
            qualifications: Object.keys(appState.qualifications || {}).length,
            tieResolutions: Object.keys(appState.tieResolutions || {}).length,
          },
        },
      });

      appState.version = (appState.version || 0) + 1;
      persistState();
      res.json({
        success: true,
        version: appState.version,
        forced: Boolean(forceReset) && affectedRounds.length > 0,
        affectedRounds,
      });
    }
  );

  // SuperAdmin: restore backup
  app.post(
    '/api/admin/restore',
    requireAuth as any,
    requireRole('superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const incoming = req.body;
      if (!incoming || !Array.isArray(incoming.categories)) {
        res.status(400).json({ error: 'Formato de base de datos inválido' });
        return;
      }

      const previousUsers = appState.users || [];
      const previousById = new Map(previousUsers.map((u) => [u.id, u] as const));

      // Validación estructural básica: un respaldo corrupto no debe llegar a migrateState.
      for (const key of [
        'users',
        'dancers',
        'scores',
        'criteria',
        'podiumVotes',
        'debateMessages',
        'scoreReviewRequests',
      ]) {
        if (incoming[key] !== undefined && !Array.isArray(incoming[key])) {
          res.status(400).json({
            error: `El campo "${key}" del respaldo debe ser un array.`,
          });
          return;
        }
      }

      /*
       * Step 3G (ADR-3G-014c): la restauración aplica la MISMA guardia de esquema y
       * whitelist que la carga. Un respaldo con versión desconocida degradaba a la
       * síntesis legacy y se persistía como si fuera válido.
       */
      try {
        assertSupportedStateKeys(incoming);
        assertSupportedSchemaVersion(incoming);
      } catch (guardErr: any) {
        res.status(400).json({
          error: guardErr?.message || 'El respaldo no cumple el contrato de estado.',
          code: guardErr?.code || 'unsupported_state',
        });
        return;
      }

      /*
       * P0-4: restauración segura.
       *
       * Antes, si el respaldo no traía `users`, `migrateState` sembraba las cuentas demo
       * (en desarrollo) o dejaba el sistema sin acceso (en producción). Además se
       * aceptaba cualquier `passwordHash` y cualquier rol, incluido un superadmin
       * inyectado. Aquí:
       *
       *  - se exige al menos un usuario válido y roles de la lista blanca;
       *  - NUNCA se acepta un hash del archivo: se conserva el del mismo id en la base
       *    vigente y los ids nuevos quedan sin contraseña hasta asignarla por el
       *    endpoint auditado de usuarios;
       *  - se garantiza que el superadmin que restaura siga existiendo y con hash;
       *  - se valida la forma de las calificaciones (números finitos).
       */
      const allowedRoles = new Set(['judge', 'admin', 'superadmin']);
      const sourceUsers = Array.isArray(incoming.users) ? incoming.users : previousUsers;
      const validatedUsers: ServerUser[] = [];
      const seenUserIds = new Set<string>();
      const seenUsernames = new Set<string>();

      for (const raw of sourceUsers) {
        if (!raw || typeof raw !== 'object') {
          res.status(400).json({ error: 'El respaldo contiene un usuario inválido.' });
          return;
        }
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        const username = typeof raw.username === 'string' ? raw.username.trim() : '';
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        if (!id || !username || !name) {
          res.status(400).json({
            error: 'Cada usuario del respaldo necesita id, username y name no vacíos.',
          });
          return;
        }
        if (!allowedRoles.has(raw.role)) {
          res.status(400).json({
            error: `El usuario "${username}" tiene un rol inválido: "${String(raw.role)}".`,
          });
          return;
        }
        if (seenUserIds.has(id)) {
          res.status(400).json({ error: `El respaldo contiene el id de usuario duplicado "${id}".` });
          return;
        }
        const normalizedUsername = username.toLowerCase();
        if (seenUsernames.has(normalizedUsername)) {
          res.status(400).json({
            error: `El respaldo contiene el nombre de usuario duplicado "${username}".`,
          });
          return;
        }

        const previous = previousById.get(id);
        if (
          typeof raw.passwordHash === 'string' &&
          raw.passwordHash &&
          raw.passwordHash !== previous?.passwordHash
        ) {
          res.status(400).json({
            error:
              `El respaldo intenta sustituir las credenciales del usuario "${username}". ` +
              'Las contraseñas no se restauran desde un archivo externo.',
          });
          return;
        }

        seenUserIds.add(id);
        seenUsernames.add(normalizedUsername);
        validatedUsers.push({
          id,
          username,
          name,
          role: raw.role,
          judgeIndex:
            typeof raw.judgeIndex === 'number' && Number.isFinite(raw.judgeIndex)
              ? raw.judgeIndex
              : undefined,
          passwordHash: previous?.passwordHash || '',
        });
      }

      if (validatedUsers.length === 0) {
        res.status(400).json({
          error: 'El respaldo no contiene usuarios válidos; se rechaza para no sembrar cuentas demo ni dejar el sistema sin acceso.',
        });
        return;
      }

      // El superadmin que ejecuta la restauración no puede quedar fuera de su sistema.
      const actorId = req.sessionUser!.userId;
      const actorPreserved = validatedUsers.some(
        (u) => u.id === actorId && u.role === 'superadmin' && u.passwordHash
      );
      if (!actorPreserved) {
        const actorUser = previousById.get(actorId);
        if (!actorUser) {
          res.status(400).json({
            error: 'La restauración eliminaría la cuenta que la ejecuta y no fue posible preservarla.',
          });
          return;
        }
        if (seenUsernames.has(actorUser.username.toLowerCase())) {
          res.status(400).json({
            error: `El respaldo ya usa el nombre de usuario "${actorUser.username}" para otra cuenta.`,
          });
          return;
        }
        validatedUsers.push(actorUser);
      }

      if (!validatedUsers.some((u) => u.role === 'superadmin' && u.passwordHash)) {
        res.status(400).json({
          error: 'La restauración debe conservar al menos un superadministrador con credenciales válidas.',
        });
        return;
      }

      /*
       * P0-4: validación de los dominios persistidos que afectan a los resultados.
       * Un respaldo no es una fuente autenticada. Antes solo se comprobaba que ciertos
       * campos fueran arrays: entraban categorías sin id, modalidades con jueces
       * inexistentes, notas con `finalScore` arbitrario y criterios duplicados.
       */
      const incomingCategories = incoming.categories as any[];
      const seenCategoryIds = new Set<string>();
      const incomingModalitiesByRound = new Map<string, any>();
      const restoredCompetitionMin =
        incoming.competition?.minScore !== undefined ? Number(incoming.competition.minScore) : 0;
      const restoredCompetitionMax =
        incoming.competition?.maxScore !== undefined ? Number(incoming.competition.maxScore) : 10;

      if (
        !Number.isFinite(restoredCompetitionMin) ||
        !Number.isFinite(restoredCompetitionMax) ||
        restoredCompetitionMin < 0 ||
        restoredCompetitionMax <= 0 ||
        restoredCompetitionMin >= restoredCompetitionMax ||
        restoredCompetitionMax > MAX_SUPPORTED_SCORE
      ) {
        res.status(400).json({
          error: `La escala de la competencia en el respaldo es inválida: minScore debe ser >= 0 y menor que maxScore, y maxScore no puede superar ${MAX_SUPPORTED_SCORE}.`,
        });
        return;
      }

      for (const cat of incomingCategories) {
        if (
          !cat ||
          typeof cat !== 'object' ||
          typeof cat.id !== 'string' ||
          !cat.id.trim() ||
          typeof cat.name !== 'string'
        ) {
          res.status(400).json({
            error: 'El respaldo contiene una categoría sin id o nombre válidos.',
          });
          return;
        }
        if (seenCategoryIds.has(cat.id)) {
          res.status(400).json({ error: `El respaldo contiene la categoría duplicada "${cat.id}".` });
          return;
        }
        seenCategoryIds.add(cat.id);

        if (
          cat.additionalMedalists !== undefined &&
          (!Number.isInteger(cat.additionalMedalists) ||
            cat.additionalMedalists < 0 ||
            cat.additionalMedalists > 10)
        ) {
          res.status(400).json({
            error: `La categoría "${cat.id}" tiene additionalMedalists inválido (debe ser entero 0..10).`,
          });
          return;
        }

        if (cat.modalities !== undefined && !Array.isArray(cat.modalities)) {
          res.status(400).json({
            error: `Las modalidades de la categoría "${cat.id}" deben ser un array.`,
          });
          return;
        }

        const seenModalityIds = new Set<string>();
        for (const mod of cat.modalities || []) {
          if (
            !mod ||
            typeof mod !== 'object' ||
            typeof mod.id !== 'string' ||
            !mod.id.trim() ||
            typeof mod.name !== 'string'
          ) {
            res.status(400).json({
              error: `La categoría "${cat.id}" contiene una modalidad sin id o nombre válidos.`,
            });
            return;
          }
          if (seenModalityIds.has(mod.id)) {
            res.status(400).json({
              error: `La categoría "${cat.id}" contiene la modalidad duplicada "${mod.id}".`,
            });
            return;
          }
          seenModalityIds.add(mod.id);
          incomingModalitiesByRound.set(`${cat.id}_${mod.id}`, mod);

          if (
            mod.additionalMedalists !== undefined &&
            (!Number.isInteger(mod.additionalMedalists) ||
              mod.additionalMedalists < 0 ||
              mod.additionalMedalists > 10)
          ) {
            res.status(400).json({
              error: `La modalidad "${mod.id}" de la categoría "${cat.id}" tiene additionalMedalists inválido (debe ser entero 0..10).`,
            });
            return;
          }

          if (mod.assignedJudgeIds !== undefined) {
            if (!Array.isArray(mod.assignedJudgeIds)) {
              res.status(400).json({
                error: `assignedJudgeIds de la modalidad "${mod.id}" debe ser un array.`,
              });
              return;
            }
            const seenJudges = new Set<string>();
            for (const judgeId of mod.assignedJudgeIds) {
              if (typeof judgeId !== 'string' || !judgeId.trim()) {
                res.status(400).json({
                  error: `El panel de la modalidad "${mod.id}" contiene un id de juez inválido.`,
                });
                return;
              }
              if (seenJudges.has(judgeId)) {
                res.status(400).json({
                  error: `El panel de la modalidad "${mod.id}" contiene el juez duplicado "${judgeId}".`,
                });
                return;
              }
              const judge = validatedUsers.find((u) => u.id === judgeId);
              if (!judge || judge.role !== 'judge') {
                res.status(400).json({
                  error: `El panel de la modalidad "${mod.id}" referencia a "${judgeId}", que no es un juez válido.`,
                });
                return;
              }
              seenJudges.add(judgeId);
            }
          }
        }
      }

      const incomingCriteria: any[] = Array.isArray(incoming.criteria) ? incoming.criteria : [];
      const seenCriterionIds = new Set<string>();
      for (const criterion of incomingCriteria) {
        if (
          !criterion ||
          typeof criterion !== 'object' ||
          typeof criterion.id !== 'string' ||
          !criterion.id.trim() ||
          typeof criterion.name !== 'string'
        ) {
          res.status(400).json({
            error: 'El respaldo contiene un criterio sin id o nombre válidos.',
          });
          return;
        }
        const canonicalId = canonicalCriterionId(criterion.id);
        if (seenCriterionIds.has(canonicalId)) {
          res.status(400).json({
            error: `El respaldo contiene el criterio duplicado "${canonicalId}" (incluye alias crit1/crit-1).`,
          });
          return;
        }
        if (criterion.active !== undefined && typeof criterion.active !== 'boolean') {
          res.status(400).json({
            error: `El criterio "${criterion.id}" tiene un valor de "active" inválido.`,
          });
          return;
        }
        seenCriterionIds.add(canonicalId);
      }

      const incomingDancers: any[] = Array.isArray(incoming.dancers) ? incoming.dancers : [];
      const dancerIds = new Set<string>();
      for (const dancer of incomingDancers) {
        if (
          !dancer ||
          typeof dancer !== 'object' ||
          typeof dancer.id !== 'string' ||
          !dancer.id.trim() ||
          typeof dancer.name !== 'string'
        ) {
          res.status(400).json({
            error: 'El respaldo contiene un participante sin id o nombre válidos.',
          });
          return;
        }
        if (dancerIds.has(dancer.id)) {
          res.status(400).json({
            error: `El respaldo contiene el participante duplicado "${dancer.id}".`,
          });
          return;
        }
        const roundModality = incomingModalitiesByRound.get(`${dancer.categoryId}_${dancer.modalityId}`);
        if (!roundModality) {
          res.status(400).json({
            error: `El participante "${dancer.id}" referencia una categoría y modalidad inexistentes en el respaldo.`,
          });
          return;
        }
        dancerIds.add(dancer.id);
      }

      if (Array.isArray(incoming.scores)) {
        const seenScoreIds = new Set<string>();
        for (const score of incoming.scores) {
          if (
            !score ||
            typeof score !== 'object' ||
            typeof score.dancerId !== 'string' ||
            typeof score.judgeId !== 'string' ||
            typeof score.finalScore !== 'number' ||
            !Number.isFinite(score.finalScore)
          ) {
            res.status(400).json({
              error:
                'El respaldo contiene una calificación inválida: dancerId y judgeId deben ser texto y finalScore un número finito.',
            });
            return;
          }
          if (typeof score.id !== 'string' || !score.id.trim()) {
            res.status(400).json({
              error: 'El respaldo contiene una calificación sin id válido.',
            });
            return;
          }
          if (seenScoreIds.has(score.id)) {
            res.status(400).json({
              error: `El respaldo contiene el id de calificación duplicado "${score.id}".`,
            });
            return;
          }
          seenScoreIds.add(score.id);

          if (
            score.revision !== undefined &&
            (!Number.isInteger(score.revision) || score.revision < 0)
          ) {
            res.status(400).json({
              error: `La calificación "${score.id}" tiene una revisión inválida.`,
            });
            return;
          }
          if (
            score.criteriaScores !== undefined &&
            (score.criteriaScores === null ||
              typeof score.criteriaScores !== 'object' ||
              Array.isArray(score.criteriaScores))
          ) {
            res.status(400).json({
              error: `La calificación "${score.id}" tiene criteriaScores inválidos.`,
            });
            return;
          }

          const scoreDancer = incomingDancers.find((d) => d.id === score.dancerId);
          const scoreModality = scoreDancer
            ? incomingModalitiesByRound.get(`${scoreDancer.categoryId}_${scoreDancer.modalityId}`)
            : undefined;
          const scoreCategory = incomingCategories.find(
            (c) => c.id === scoreDancer?.categoryId
          );
          const effectiveMax = getEffectiveMaxScore(incoming, scoreCategory, scoreModality);
          // El tope de penalización también es jerárquico: usar solo el de la competencia
          // rechazaría notas válidas de una modalidad con override mayor.
          const effectiveMaxPenalty = getEffectiveMaxPenalty(incoming, scoreCategory, scoreModality);

          if (
            score.penalty !== undefined &&
            (typeof score.penalty !== 'number' ||
              !Number.isFinite(score.penalty) ||
              score.penalty < 0 ||
              score.penalty > effectiveMaxPenalty)
          ) {
            res.status(400).json({
              error: `La calificación "${score.id}" tiene una penalización inválida.`,
            });
            return;
          }

          if (!scoreDancer || !dancerIds.has(score.dancerId)) {
            res.status(400).json({
              error: `La calificación "${score.id}" referencia al participante inexistente "${score.dancerId}".`,
            });
            return;
          }
          const scoreJudge = validatedUsers.find((u) => u.id === score.judgeId);
          if (!scoreJudge || scoreJudge.role !== 'judge') {
            res.status(400).json({
              error: `La calificación "${score.id}" referencia a "${score.judgeId}", que no es un juez válido.`,
            });
            return;
          }

          if (score.didNotShow === true) {
            if (
              score.finalScore !== 0 ||
              (score.penalty !== undefined && score.penalty !== 0) ||
              (score.totalCriteria !== undefined && score.totalCriteria !== 0)
            ) {
              res.status(400).json({
                error: `La calificación "${score.id}" marcada como didNotShow debe tener finalScore 0, penalty 0 y totalCriteria 0.`,
              });
              return;
            }
          } else {
            const criteriaValidation = validateCriteriaScores(
              score.criteriaScores,
              incoming,
              scoreCategory,
              scoreModality
            );
            if (!criteriaValidation.valid) {
              res.status(400).json({
                error: `La calificación "${score.id}" tiene criteriaScores inválidos: ${criteriaValidation.error}`,
              });
              return;
            }

            const expectedTotalCriteria = roundToPrecision(criteriaValidation.average, 2);
            const expectedPenalty = roundToPrecision(score.penalty || 0, 2);
            const expectedFinal = roundToPrecision(expectedTotalCriteria - expectedPenalty, 2);

            if (
              score.totalCriteria !== undefined &&
              roundToPrecision(score.totalCriteria, 2) !== expectedTotalCriteria
            ) {
              res.status(400).json({
                error: `La calificación "${score.id}" tiene un totalCriteria (${score.totalCriteria}) que no coincide con el promedio de criterios (${expectedTotalCriteria}).`,
              });
              return;
            }

            if (roundToPrecision(score.finalScore, 2) !== expectedFinal) {
              res.status(400).json({
                error: `La calificación "${score.id}" tiene un finalScore (${score.finalScore}) que no coincide con totalCriteria - penalty (${expectedFinal}).`,
              });
              return;
            }

            const effectiveMin = getEffectiveMinScore(incoming, scoreCategory, scoreModality);
            if (expectedFinal < effectiveMin || expectedFinal > effectiveMax) {
              res.status(400).json({
                error: `La calificación "${score.id}" tiene una nota final (${expectedFinal}) fuera del rango permitido [${effectiveMin}, ${effectiveMax}].`,
              });
              return;
            }
          }
        }
      }

      const incomingWithCredentials = {
        ...incoming,
        users: validatedUsers,
        /*
         * El registro de auditoría no se importa desde el archivo: un respaldo externo
         * no es una fuente autenticada y permitiría fabricar entradas o diluir el acta.
         * Se conserva el log vigente (más abajo) y se añade el asiento de restauración.
         */
        auditLog: [],
      };

      /*
       * `skipDemoSeed = true` es obligatorio aunque el servidor corra en desarrollo:
       * una restauración nunca debe poder activar credenciales de demostración.
       */
      const previousState = appState;
      const migrated = migrateState(incomingWithCredentials, isProduction, true);
      const previousAudit = appState.auditLog || [];

      appState = {
        ...migrated,
        /*
         * Step 3I (§24): un respaldo externo es una fuente NO autenticada. Las
         * resoluciones de empate se normalizan fail-closed antes de entrar en memoria,
         * de modo que un `status` inventado, un binding malformado o un historial que no
         * es array no lleguen nunca al estado servido.
         */
        tieResolutions: normalizeTieResolutionsMap((migrated as any).tieResolutions),
        version: (incoming.version || appState.version || 0) + 1,
      };

      // Restaurar una base NO puede borrar la trazabilidad: el registro anterior se
      // conserva y la restauración queda anotada. Un resultado oficial que se puede
      // reescribir sin dejar rastro no sirve como acta.
      appendAuditEntry(appState, {
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
        action: 'bundle_imported',
        details:
          'Restauración de base de datos desde un archivo externo. La trazabilidad previa se conserva ' +
          'y no se elimina.',
        previousValue: { auditEntriesBefore: previousAudit.length },
        newValue: { restoredFromVersion: incoming.version ?? null, previousAuditEntries: previousAudit.length },
      });
      appState.auditLog = [...previousAudit, ...(appState.auditLog || [])];

      /*
       * P0-4: restauración atómica. Si la persistencia falla, ni la memoria ni el disco
       * pueden quedar a medio restaurar: se revierte el estado en memoria al anterior y
       * se responde con un error. El archivo previo sigue intacto porque persist escribe
       * a un temporal y renombra.
       */
      try {
        store.setState(appState);
        persistState();
      } catch (restoreError) {
        console.error('Fallo al persistir la restauración; se revierte al estado anterior.', restoreError);
        appState = previousState;
        store.setState(previousState);
        res.status(500).json({
          error: 'No se pudo guardar la restauración. La base anterior permanece intacta.',
        });
        return;
      }

      res.json({ success: true, version: appState.version });
    }
  );

  /**
   * Consulta de la trazabilidad. Solo mesa de control y superadministración: un juez no
   * necesita ver el registro completo, y exponerlo ampliaría la superficie de datos.
   *
   * Filtros opcionales: `action`, `participantId`, `limit`. El registro es append-only,
   * así que no existe endpoint de edición ni de borrado por diseño.
   */
  app.get(
    '/api/audit',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: Request, res: Response) => {
      const all = appState.auditLog || [];
      const action = typeof req.query.action === 'string' ? req.query.action : undefined;
      const participantId =
        typeof req.query.participantId === 'string' ? req.query.participantId : undefined;

      const limitRaw = Number(req.query.limit ?? 200);
      const limit = Number.isFinite(limitRaw)
        ? Math.min(Math.max(Math.trunc(limitRaw), 1), 1000)
        : 200;

      const filtered = all.filter((e) => {
        if (action && e.action !== action) return false;
        if (participantId && e.participantId !== participantId) return false;
        return true;
      });

      // Más reciente primero: es lo que se consulta en una revisión posterior a un evento.
      res.json({
        total: filtered.length,
        totalEntries: all.length,
        entries: filtered.slice(-limit).reverse(),
      });
    }
  );

  // ============================================================================
  // STEP 3B: MOTOR DE CONFIGURACIÓN DE COMPETENCIAS, EDICIONES Y REGLAMENTOS
  // ============================================================================

  function getDomainErrorStatus(err: unknown): number {
    if (err instanceof JudgePanelImmutabilityError || err instanceof QuorumNotSatisfiedError) {
      return 409;
    }
    if (err instanceof JudgePanelDomainError && err.statusCode) {
      return err.statusCode;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes('inmutable') ||
      msg.includes('bloqueada') ||
      msg.includes('bloqueado') ||
      msg.includes('protegid') ||
      msg.includes('referenciada') ||
      msg.includes('rechazada') ||
      msg.includes('no puede eliminarse') ||
      msg.includes('Conflicto') ||
      msg.includes('ya está registrado') ||
      msg.includes('no pertenece a la competencia') ||
      msg.includes('quórum no satisfecho')
    ) {
      return 409;
    }
    if (
      msg.includes('no existe') ||
      msg.includes('no encontrada') ||
      msg.includes('no encontrado')
    ) {
      return 404;
    }
    return 400;
  }

  // --- COMPETITIONS ---

  app.get(
    '/api/competitions',
    requireAuth as any,
    (_req: AuthenticatedRequest, res: Response) => {
      res.json({ competitions: appState.competitions || [] });
    }
  );

  app.post(
    '/api/competitions',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const comp = createCompetition(appState, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'competition_created',
          competitionId: comp.id,
          details: `Competencia "${comp.name}" creada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.status(201).json({ competition: comp, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.get(
    '/api/competitions/:id',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const comp = (appState.competitions || []).find((c) => c.id === req.params.id);
      if (!comp) {
        res.status(404).json({ error: `La competencia "${req.params.id}" no existe.` });
        return;
      }
      // §8.5.3: el endpoint suelto aplica el mismo perfil que el estado compartido.
      const [sanitized] = sanitizeCompetitionsForRole(
        [comp],
        req.sessionUser?.role || 'judge'
      );
      res.json({ competition: sanitized });
    }
  );

  app.put(
    '/api/competitions/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { updated } = updateCompetition(appState, req.params.id, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'competition_updated',
          competitionId: updated.id,
          details: `Competencia "${updated.name}" actualizada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ competition: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.delete(
    '/api/competitions/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const deleted = safeDeleteCompetition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'competition_deleted',
          competitionId: deleted.id,
          details: `Competencia "${deleted.name}" eliminada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, deleted, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.post(
    '/api/competitions/:id/deactivate',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { updated } = deactivateCompetition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'competition_deactivated',
          competitionId: updated.id,
          details: `Competencia "${updated.name}" desactivada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ competition: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // --- COMPETITION EDITIONS ---

  app.get(
    '/api/competitions/:competitionId/editions',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const editions = (appState.editions || []).filter((e) => e.competitionId === req.params.competitionId);
      // §8.5.3: mismo perfil de visibilidad que el estado compartido.
      res.json({
        editions: sanitizeEditionsForRole(editions, req.sessionUser?.role || 'judge'),
      });
    }
  );

  app.post(
    '/api/competitions/:competitionId/editions',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const comp = (appState.competitions || []).find((c) => c.id === req.params.competitionId);
        if (!comp) {
          res.status(404).json({ error: `La competencia "${req.params.competitionId}" no existe.` });
          return;
        }
        const edition = createEdition(appState, req.params.competitionId, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'edition_created',
          competitionId: edition.competitionId,
          editionId: edition.id,
          details: `Edición "${edition.name}" creada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.status(201).json({ edition, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.get(
    '/api/editions/:id',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const edition = (appState.editions || []).find((e) => e.id === req.params.id);
      if (!edition) {
        res.status(404).json({ error: `La edición "${req.params.id}" no existe.` });
        return;
      }
      const [sanitizedEdition] = sanitizeEditionsForRole(
        [edition],
        req.sessionUser?.role || 'judge'
      );
      res.json({ edition: sanitizedEdition });
    }
  );

  app.put(
    '/api/editions/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { updated } = updateEdition(appState, req.params.id, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'edition_updated',
          competitionId: updated.competitionId,
          editionId: updated.id,
          details: `Edición "${updated.name}" actualizada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ edition: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.post(
    '/api/editions/:id/activate',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { updated, competition } = activateEdition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'edition_activated',
          competitionId: updated.competitionId,
          editionId: updated.id,
          details: `Edición "${updated.name}" activada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ edition: updated, competition, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.post(
    '/api/editions/:id/deactivate',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const updated = deactivateEdition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'edition_deactivated',
          competitionId: updated.competitionId,
          editionId: updated.id,
          details: `Edición "${updated.name}" desactivada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ edition: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.post(
    '/api/editions/:id/archive',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const updated = archiveEdition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'edition_archived',
          competitionId: updated.competitionId,
          editionId: updated.id,
          details: `Edición "${updated.name}" archivada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ edition: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.delete(
    '/api/editions/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const deleted = safeDeleteEdition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'edition_deleted',
          competitionId: deleted.competitionId,
          editionId: deleted.id,
          details: `Edición "${deleted.name}" eliminada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, deleted, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // --- RULESETS ---

  app.get(
    '/api/competitions/:competitionId/rulesets',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const rulesets = (appState.rulesets || []).filter((r) => r.competitionId === req.params.competitionId);
      res.json({ rulesets });
    }
  );

  app.post(
    '/api/competitions/:competitionId/rulesets',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const comp = (appState.competitions || []).find((c) => c.id === req.params.competitionId);
        if (!comp) {
          res.status(404).json({ error: `La competencia "${req.params.competitionId}" no existe.` });
          return;
        }
        const ruleset = createRuleset(appState, req.params.competitionId, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_created',
          competitionId: ruleset.competitionId,
          details: `Reglamento "${ruleset.name}" creado.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.status(201).json({ ruleset, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.get(
    '/api/rulesets/:id',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const ruleset = (appState.rulesets || []).find((r) => r.id === req.params.id);
      if (!ruleset) {
        res.status(404).json({ error: `El reglamento "${req.params.id}" no existe.` });
        return;
      }
      res.json({ ruleset });
    }
  );

  app.put(
    '/api/rulesets/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { updated } = updateRuleset(appState, req.params.id, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_updated',
          competitionId: updated.competitionId,
          details: `Reglamento "${updated.name}" actualizado.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ ruleset: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.post(
    '/api/rulesets/:id/archive',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const updated = archiveRuleset(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_archived',
          competitionId: updated.competitionId,
          details: `Reglamento "${updated.name}" archivado.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ ruleset: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.delete(
    '/api/rulesets/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const deleted = safeDeleteRuleset(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_deleted',
          competitionId: deleted.competitionId,
          details: `Reglamento "${deleted.name}" eliminado.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, deleted, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // --- RULESET VERSIONS ---

  app.get(
    '/api/rulesets/:rulesetId/versions',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const versions = (appState.rulesetVersions || []).filter((v) => v.rulesetId === req.params.rulesetId);
      res.json({ rulesetVersions: versions });
    }
  );

  app.post(
    '/api/rulesets/:rulesetId/versions',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const rs = (appState.rulesets || []).find((r) => r.id === req.params.rulesetId);
        if (!rs) {
          res.status(404).json({ error: `El reglamento "${req.params.rulesetId}" no existe.` });
          return;
        }
        const rulesetVersion = createRulesetVersion(appState, req.params.rulesetId, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_version_created',
          competitionId: rs.competitionId,
          details: `Versión "${rulesetVersion.name}" (v${rulesetVersion.versionNumber}) creada para reglamento "${rs.name}".`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.status(201).json({ rulesetVersion, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.get(
    '/api/ruleset-versions/:id',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const rulesetVersion = (appState.rulesetVersions || []).find((v) => v.id === req.params.id);
      if (!rulesetVersion) {
        res.status(404).json({ error: `La versión de reglamento "${req.params.id}" no existe.` });
        return;
      }
      res.json({ rulesetVersion });
    }
  );

  app.put(
    '/api/ruleset-versions/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { updated } = updateRulesetVersion(appState, req.params.id, req.body, actor);
        const rs = (appState.rulesets || []).find((r) => r.id === updated.rulesetId);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_version_updated',
          competitionId: rs?.competitionId,
          details: `Versión "${updated.name}" actualizada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ rulesetVersion: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.post(
    '/api/ruleset-versions/:id/activate',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { version: activatedVersion, ruleset, edition } = activateRulesetVersion(
          appState,
          req.params.id,
          actor,
          req.body?.editionId
        );
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_version_activated',
          competitionId: ruleset.competitionId,
          details: `Versión "${activatedVersion.name}" activada en reglamento "${ruleset.name}".`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ rulesetVersion: activatedVersion, ruleset, edition, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.post(
    '/api/ruleset-versions/:id/lock',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const updated = lockRulesetVersion(appState, req.params.id, actor);
        const rs = (appState.rulesets || []).find((r) => r.id === updated.rulesetId);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_version_locked',
          competitionId: rs?.competitionId,
          details: `Versión "${updated.name}" bloqueada e inmutable.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ rulesetVersion: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.post(
    '/api/ruleset-versions/:id/clone',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const cloned = cloneRulesetVersion(appState, req.params.id, actor, req.body?.name);
        const rs = (appState.rulesets || []).find((r) => r.id === cloned.rulesetId);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_version_cloned',
          competitionId: rs?.competitionId,
          details: `Versión "${cloned.name}" clonada como borrador v${cloned.versionNumber}.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.status(201).json({ rulesetVersion: cloned, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.post(
    '/api/ruleset-versions/:id/archive',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const archived = archiveRulesetVersion(appState, req.params.id, actor);
        const rs = (appState.rulesets || []).find((r) => r.id === archived.rulesetId);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_version_archived',
          competitionId: rs?.competitionId,
          details: `Versión "${archived.name}" archivada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ rulesetVersion: archived, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  app.delete(
    '/api/ruleset-versions/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const deleted = safeDeleteRulesetVersion(appState, req.params.id, actor);
        const rs = (appState.rulesets || []).find((r) => r.id === deleted.rulesetId);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'ruleset_version_deleted',
          competitionId: rs?.competitionId,
          details: `Versión "${deleted.name}" eliminada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, deleted, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // --- CONFIGURATION RESOLUTION ---

  app.get(
    '/api/competitions/:competitionId/resolve-config',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      const comp = (appState.competitions || []).find((c) => c.id === req.params.competitionId);
      if (!comp) {
        res.status(404).json({ error: `La competencia "${req.params.competitionId}" no existe.` });
        return;
      }
      try {
        const resolution = resolveCompetitionConfiguration(appState, {
          competitionId: req.params.competitionId,
          editionId: typeof req.query.editionId === 'string' ? req.query.editionId : undefined,
          rulesetId: typeof req.query.rulesetId === 'string' ? req.query.rulesetId : undefined,
          rulesetVersionId: typeof req.query.rulesetVersionId === 'string' ? req.query.rulesetVersionId : undefined,
          roundId: typeof req.query.roundId === 'string' ? req.query.roundId : undefined,
        });
        /*
         * §8.5.3 / ADR-3G-016: el endpoint de resolución entrega configuración de mesa.
         * A un juez se le aplica el mismo perfil que al resto del estado (sin
         * `additionalMedalists` ni `metadata` de la edición).
         */
        const role = req.sessionUser?.role || 'judge';
        const safeResolution = {
          ...resolution,
          edition:
            resolution.edition && isAdminRole(role)
              ? resolution.edition
              : sanitizeEditionsForRole([resolution.edition], role)[0],
        };
        res.json({ resolved: safeResolution });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // ============================================================================
  // STEP 3C: MOTOR DE CONFIGURACIÓN DE RÚBRICAS Y CRITERIOS
  // ============================================================================

  // --- RUBRICS ---

  // List rubrics (with optional filters: rulesetVersionId, editionId)
  app.get(
    '/api/rubrics',
    requireAuth as any,
    requireRole('superadmin', 'admin', 'judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      let rubrics = [...(appState.rubrics || [])];
      if (typeof req.query.rulesetVersionId === 'string') {
        rubrics = rubrics.filter((r) => r.rulesetVersionId === req.query.rulesetVersionId);
      }
      if (typeof req.query.editionId === 'string') {
        rubrics = rubrics.filter((r) => r.editionId === req.query.editionId);
      }
      res.json({ rubrics });
    }
  );

  // Get effective rubric resolution
  app.get(
    '/api/rubrics/effective',
    requireAuth as any,
    requireRole('superadmin', 'admin', 'judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const rubric = resolveEffectiveRubric(appState, {
          roundId: typeof req.query.roundId === 'string' ? req.query.roundId : undefined,
          modalityId: typeof req.query.modalityId === 'string' ? req.query.modalityId : undefined,
          categoryId: typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined,
          rulesetVersionId: typeof req.query.rulesetVersionId === 'string' ? req.query.rulesetVersionId : undefined,
          editionId: typeof req.query.editionId === 'string' ? req.query.editionId : undefined,
        });
        res.json({ rubric });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Get single rubric by ID
  app.get(
    '/api/rubrics/:id',
    requireAuth as any,
    requireRole('superadmin', 'admin', 'judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const rubric = (appState.rubrics || []).find((r) => r.id === req.params.id);
      if (!rubric) {
        res.status(404).json({ error: `La rúbrica "${req.params.id}" no existe.` });
        return;
      }
      res.json({ rubric });
    }
  );

  // Create rubric
  app.post(
    '/api/rubrics',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const rubric = createRubric(appState, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_created',
          details: `Rúbrica "${rubric.name}" creada para la versión de reglamento "${rubric.rulesetVersionId}".`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.status(201).json({ success: true, rubric, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Update rubric (returns 409 if locked)
  app.put(
    '/api/rubrics/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { updated } = updateRubric(appState, req.params.id, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_updated',
          details: `Rúbrica "${updated.name}" actualizada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, rubric: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Lock rubric explicitly
  app.post(
    '/api/rubrics/:id/lock',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const rubric = lockRubric(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_locked',
          details: `Rúbrica "${rubric.name}" bloqueada (congelada para uso histórico).`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, rubric, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Clone rubric
  app.post(
    '/api/rubrics/:id/clone',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const targetRulesetVersionId = req.body?.targetRulesetVersionId;
        if (!targetRulesetVersionId || typeof targetRulesetVersionId !== 'string') {
          res.status(400).json({ error: 'targetRulesetVersionId es obligatorio para clonar una rúbrica.' });
          return;
        }
        const cloned = cloneRubric(appState, req.params.id, targetRulesetVersionId, actor, req.body?.name);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_cloned',
          details: `Rúbrica "${cloned.name}" clonada desde "${req.params.id}".`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.status(201).json({ success: true, rubric: cloned, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Delete rubric (safe deletion, returns 409 if locked or in use)
  app.delete(
    '/api/rubrics/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const deleted = safeDeleteRubric(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_deleted',
          details: `Rúbrica "${deleted.name}" eliminada.`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, deleted, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // --- RUBRIC CRITERIA ---

  // Add criterion to rubric
  app.post(
    '/api/rubrics/:rubricId/criteria',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const criterion = createRubricCriterion(appState, req.params.rubricId, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_criterion_created',
          details: `Criterio "${criterion.name}" agregado a la rúbrica "${req.params.rubricId}".`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.status(201).json({ success: true, criterion, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Reorder criteria in rubric (MUST precede /:criterionId)
  const handleReorderCriteria = (req: AuthenticatedRequest, res: Response) => {
    try {
      const actor: ActorContext = {
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.name,
        userRole: req.sessionUser!.role,
      };
      const orderedCriterionIds = req.body?.orderedCriterionIds;
      if (!Array.isArray(orderedCriterionIds)) {
        res.status(400).json({ error: 'orderedCriterionIds debe ser un arreglo de IDs de criterios.' });
        return;
      }
      const criteria = reorderRubricCriteria(appState, req.params.rubricId, orderedCriterionIds, actor);
      appendAuditEntry(appState, {
        userId: actor.userId,
        userName: actor.userName,
        userRole: actor.userRole,
        action: 'rubric_criteria_reordered',
        details: `Criterios de la rúbrica "${req.params.rubricId}" reordenados: [${orderedCriterionIds.join(', ')}].`,
      });
      appState.version = (appState.version || 0) + 1;
      persistState();
      res.json({ success: true, criteria, version: appState.version });
    } catch (err: any) {
      res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
    }
  };

  app.put('/api/rubrics/:rubricId/criteria/reorder', requireAuth as any, requireRole('admin', 'superadmin') as any, handleReorderCriteria);
  app.put('/api/rubrics/:rubricId/criteria-order', requireAuth as any, requireRole('admin', 'superadmin') as any, handleReorderCriteria);

  // Update criterion in rubric
  app.put(
    '/api/rubrics/:rubricId/criteria/:criterionId',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { updated } = updateRubricCriterion(
          appState,
          req.params.rubricId,
          req.params.criterionId,
          req.body,
          actor
        );
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_criterion_updated',
          details: `Criterio "${updated.name}" actualizado en la rúbrica "${req.params.rubricId}".`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, criterion: updated, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Activate criterion in rubric
  app.post(
    '/api/rubrics/:rubricId/criteria/:criterionId/activate',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const criterion = activateRubricCriterion(appState, req.params.rubricId, req.params.criterionId, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_criterion_activated',
          details: `Criterio "${criterion.name}" activado en la rúbrica "${req.params.rubricId}".`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, criterion, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Deactivate criterion in rubric
  app.post(
    '/api/rubrics/:rubricId/criteria/:criterionId/deactivate',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const criterion = deactivateRubricCriterion(appState, req.params.rubricId, req.params.criterionId, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_criterion_deactivated',
          details: `Criterio "${criterion.name}" desactivado en la rúbrica "${req.params.rubricId}".`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, criterion, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Delete criterion from rubric (safe deletion, returns 409 if in use)
  app.delete(
    '/api/rubrics/:rubricId/criteria/:criterionId',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const deleted = safeDeleteRubricCriterion(appState, req.params.rubricId, req.params.criterionId, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'rubric_criterion_deleted',
          details: `Criterio "${deleted.name}" eliminado de la rúbrica "${req.params.rubricId}".`,
        });
        appState.version = (appState.version || 0) + 1;
        persistState();
        res.json({ success: true, deleted, version: appState.version });
      } catch (err: any) {
        res.status(getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );


  // ============================================================================
  // STEP 3D: MOTOR CANÓNICO DE CONFIGURACIÓN DE PENALIZACIONES
  // ============================================================================

  // List penalty definitions (optional filters: rulesetVersionId, competitionId, active)
  app.get(
    '/api/penalties',
    requireAuth as any,
    requireRole('superadmin', 'admin', 'judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      let penalties = [...(appState.penaltyDefinitions || [])];
      if (typeof req.query.rulesetVersionId === 'string') {
        penalties = penalties.filter((p) => p.rulesetVersionId === req.query.rulesetVersionId);
      }
      if (typeof req.query.competitionId === 'string') {
        penalties = penalties.filter((p) => p.competitionId === req.query.competitionId);
      }
      if (req.query.active !== undefined) {
        const isActive = req.query.active === 'true';
        penalties = penalties.filter((p) => p.active === isActive);
      }
      res.json({ penalties });
    }
  );

  // Get effective penalty catalog and policy (PREVIENE COLISIÓN CON :id)
  app.get(
    '/api/penalties/effective',
    requireAuth as any,
    requireRole('superadmin', 'admin', 'judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const effective = resolveEffectivePenaltyCatalog(appState, {
          roundId: typeof req.query.roundId === 'string' ? req.query.roundId : undefined,
          modalityId: typeof req.query.modalityId === 'string' ? req.query.modalityId : undefined,
          categoryId: typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined,
          rulesetVersionId: typeof req.query.rulesetVersionId === 'string' ? req.query.rulesetVersionId : undefined,
        });
        res.json(effective);
      } catch (err: any) {
        res.status((err as any)?.statusCode || getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Reorder penalties in a ruleset version (PREVIENE COLISIÓN CON :id)
  app.put(
    '/api/penalties/reorder',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const reordered = reorderPenaltyDefinitions(appState, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'penalty_definitions_reordered',
          details: `Catálogo de penalizaciones reordenado para la versión "${req.body?.rulesetVersionId}".`,
        });
        persistState();
        res.json({ success: true, penalties: reordered, version: appState.version });
      } catch (err: any) {
        res.status((err as any)?.statusCode || getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Get single penalty definition by ID
  app.get(
    '/api/penalties/:id',
    requireAuth as any,
    requireRole('superadmin', 'admin', 'judge') as any,
    (req: AuthenticatedRequest, res: Response) => {
      const canonId = canonicalPenaltyId(req.params.id);
      const penalty = (appState.penaltyDefinitions || []).find((p) => p.id === canonId);
      if (!penalty) {
        res.status(404).json({ error: `La penalización "${req.params.id}" no existe.` });
        return;
      }
      res.json({ penalty });
    }
  );

  // Create penalty definition
  app.post(
    '/api/penalties',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const created = createPenaltyDefinition(appState, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'penalty_definition_created',
          details: `Penalización "${created.name}" (${created.code}) creada con deducción ${created.deduction}.`,
        });
        persistState();
        res.status(201).json({ success: true, penalty: created, version: appState.version });
      } catch (err: any) {
        res.status((err as any)?.statusCode || getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Update penalty definition
  app.put(
    '/api/penalties/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const updated = updatePenaltyDefinition(appState, req.params.id, req.body, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'penalty_definition_updated',
          details: `Penalización "${updated.name}" (${updated.code}) actualizada.`,
        });
        persistState();
        res.json({ success: true, penalty: updated, version: appState.version });
      } catch (err: any) {
        res.status((err as any)?.statusCode || getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Activate penalty definition
  app.post(
    '/api/penalties/:id/activate',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const activated = activatePenaltyDefinition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'penalty_definition_activated',
          details: `Penalización "${activated.name}" (${activated.code}) activada.`,
        });
        persistState();
        res.json({ success: true, penalty: activated, version: appState.version });
      } catch (err: any) {
        res.status((err as any)?.statusCode || getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Deactivate penalty definition
  app.post(
    '/api/penalties/:id/deactivate',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const deactivated = deactivatePenaltyDefinition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'penalty_definition_deactivated',
          details: `Penalización "${deactivated.name}" (${deactivated.code}) desactivada.`,
        });
        persistState();
        res.json({ success: true, penalty: deactivated, version: appState.version });
      } catch (err: any) {
        res.status((err as any)?.statusCode || getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Archive penalty definition
  app.post(
    '/api/penalties/:id/archive',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const archived = archivePenaltyDefinition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'penalty_definition_archived',
          details: `Penalización "${archived.name}" (${archived.code}) archivada.`,
        });
        persistState();
        res.json({ success: true, penalty: archived, version: appState.version });
      } catch (err: any) {
        res.status((err as any)?.statusCode || getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // Delete penalty definition (safe deletion, rejects if referenced)
  app.delete(
    '/api/penalties/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const result = deletePenaltyDefinition(appState, req.params.id, actor);
        appendAuditEntry(appState, {
          userId: actor.userId,
          userName: actor.userName,
          userRole: actor.userRole,
          action: 'penalty_definition_deleted',
          details: `Penalización "${result.deletedId}" eliminada del catálogo.`,
        });
        persistState();
        res.json({ success: true, deleted: result.deletedId, version: appState.version });
      } catch (err: any) {
        res.status((err as any)?.statusCode || getDomainErrorStatus(err)).json({ error: err?.message || String(err) });
      }
    }
  );

  // ============================================================================
  // STEP 3F: CICLO DE VIDA DE RONDA, CONCURRENCIA OPTIMISTA Y CUALIFICACIÓN
  // ============================================================================

  /**
   * Token de concurrencia esperado (Step 3F, D7).
   *
   * Se acepta en el cuerpo (`expectedVersion`) o en la cabecera
   * `X-Expected-Version`. Si NO viaja, la mutación conserva el comportamiento
   * previo (last-write-wins) por compatibilidad con clientes REST existentes.
   */
  function readExpectedVersion(req: Request): number | undefined {
    const raw =
      (req.body && typeof req.body === 'object' ? (req.body as any).expectedVersion : undefined) ??
      req.get('x-expected-version');
    if (raw === undefined || raw === null || raw === '') return undefined;
    const parsed = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new JudgePanelDomainError(
        'El token de versión esperado debe ser un número entero mayor o igual a 0.'
      );
    }
    return parsed;
  }

  /**
   * Respuesta canónica de error en las rutas de ronda (Step 3F).
   *
   * - 409 `round_version_conflict`: token de versión obsoleto. Incluye la ronda
   *   vigente para que el cliente pueda reconciliar SIN adivinar.
   * - 409 `round_deliberation_required`: hay un empate que exige decisión humana.
   */
  function respondWithRoundError(res: Response, err: any): void {
    if (err instanceof RoundVersionConflictError) {
      // La auditoría del conflicto debe sobrevivir: sin persistir, el evento
      // `version_conflict` se perdería al reiniciar.
      try {
        persistState();
      } catch (persistError) {
        console.error('No se pudo persistir la auditoría de conflicto de versión:', persistError);
      }
      res.status(409).json({
        error: err.message,
        code: 'round_version_conflict',
        conflict: {
          scope: 'round_version',
          roundId: err.conflict.roundId,
          expectedVersion: err.conflict.expectedVersion,
          currentVersion: err.conflict.currentVersion,
          currentRound: err.conflict.currentRound,
          attemptedPatch: err.conflict.attemptedPatch,
        },
      });
      return;
    }
    if (err instanceof RoundDeliberationRequiredError) {
      /*
       * Step 3I (§18/§26): cuando el rechazo se debe a una resolución OBSOLETA, el
       * motor ya marcó el registro y escribió la auditoría en memoria. Sin persistir
       * aquí, ese `INVALIDATED` y su motivo se perderían al reiniciar (mismo patrón
       * que `version_conflict`).
       */
      try {
        persistState();
      } catch (persistError) {
        console.error('No se pudo persistir la auditoría de deliberación requerida:', persistError);
      }
      res.status(409).json({
        error: err.message,
        code: 'round_deliberation_required',
        requiresDeliberation: true,
        roundId: err.details.roundId,
        roundName: err.details.roundName,
        ...(err.details.reason ? { reason: err.details.reason } : {}),
        ...(typeof err.details.roundVersion === 'number'
          ? { roundVersion: err.details.roundVersion }
          : {}),
        ...(err.details.resolutionStatus ? { resolutionStatus: err.details.resolutionStatus } : {}),
      });
      return;
    }
    if (err instanceof RoundContentConflictError) {
      res.status(409).json({
        error: err.message,
        code: 'round_content_conflict',
        conflict: err.conflict,
      });
      return;
    }
    /*
     * Step 3G (WS-H, ADR-3G-011): códigos estables para que el cliente distinga
     * "no existe" (422), "no utilizable" (409) y "requerida" (422).
     */
    if (err instanceof RulesetVersionValidationError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
      return;
    }
    res
      .status((err as any)?.statusCode || getDomainErrorStatus(err))
      .json({ error: err?.message || String(err) });
  }

  // ============================================================================
  // STEP 3E: MOTOR DE PANELES DE JURADOS Y ENFORCEMENT DE QUÓRUM
  // ============================================================================

  // Resumen de rondas y estado de quórum (debe declararse antes de /api/rounds/:id)
  app.get(
    '/api/rounds/summary',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        /*
         * Aislamiento por ronda: una ronda con panel vacío o quórum incompatible
         * (caso real de las rondas sintetizadas por la migración) hacía que
         * `evaluateRoundQuorumStatus` lanzara y el resumen completo respondiera
         * 400. El panel de administración dejaba de listar todas las rondas por
         * culpa de una sola. Cada ronda reporta su propio diagnóstico.
         */
        const rounds = (appState.rounds || []).map((r) => {
          const base = {
            id: r.id,
            name: r.name,
            modalityId: r.modalityId,
            status: r.status,
            sequenceOrder: r.sequenceOrder,
            isPanelLocked: r.isPanelLocked || false,
            panelSize: Array.isArray(r.judgePanel?.assignedJudgeIds)
              ? r.judgePanel.assignedJudgeIds.length
              : 0,
          };
          try {
            const quorumStatus = evaluateRoundQuorumStatus(r.id, appState);
            return {
              ...base,
              quorumSatisfied: quorumStatus.quorumReached,
              evaluatedJudges: quorumStatus.evaluatedAssignedJudgeCount,
              requiredJudges:
                quorumStatus.requiredJudgeCount ?? quorumStatus.assignedJudgeCount,
              quorumError: undefined,
            };
          } catch (roundErr: any) {
            return {
              ...base,
              quorumSatisfied: false,
              evaluatedJudges: 0,
              requiredJudges: 0,
              quorumError: roundErr?.message || String(roundErr),
            };
          }
        });
        res.json({ rounds });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Listar rondas con filtros opcionales (modalityId, rulesetVersionId, status)
  app.get(
    '/api/rounds',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        let rounds = appState.rounds || [];
        const { modalityId, rulesetVersionId, status } = req.query;
        if (typeof modalityId === 'string' && modalityId) {
          rounds = rounds.filter((r) => r.modalityId === modalityId);
        }
        if (typeof rulesetVersionId === 'string' && rulesetVersionId) {
          rounds = rounds.filter((r) => r.rulesetVersionId === rulesetVersionId);
        }
        if (typeof status === 'string' && status) {
          rounds = rounds.filter((r) => r.status === status);
        }
        const role = req.sessionUser!.role;
        res.json({
          rounds: rounds.map((r) =>
            sanitizeRoundForRole(r, role, resolveRoundAdditionalMedalists(r, appState.categories, appState.roundSnapshots))
          ),
          total: rounds.length,
        });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Crear ronda canónica con panel de jurados y quórum
  app.post(
    '/api/rounds',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const round = createRound(req.body, appState, actor);
        persistState();
        res.status(201).json({ success: true, round, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Obtener detalle de ronda por ID
  app.get(
    '/api/rounds/:id',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const round = getRoundById(req.params.id, appState);
        if (!round) {
          res.status(404).json({ error: `La ronda "${req.params.id}" no existe.` });
          return;
        }
        res.json({
          round: sanitizeRoundForRole(
            round,
            req.sessionUser!.role,
            resolveRoundAdditionalMedalists(round, appState.categories, appState.roundSnapshots)
          ),
        });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Actualizar metadatos de ronda
  app.put(
    '/api/rounds/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const round = updateRound(req.params.id, req.body, appState, actor, {
          expectedVersion: readExpectedVersion(req),
          attemptedPatch: req.body,
        });
        persistState();
        res.json({ success: true, round, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Eliminar ronda de forma segura (solo draft y sin notas)
  app.delete(
    '/api/rounds/:id',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const result = deleteRound(req.params.id, appState, actor, {
          expectedVersion: readExpectedVersion(req),
        });
        persistState();
        res.json({ success: true, deleted: result.deletedId, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Obtener panel de jurados efectivo de la ronda (Step 3G, ADR-3G-002: admin-only)
  app.get(
    '/api/rounds/:id/panel',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const resolved = resolveEffectiveRoundPanel(req.params.id, appState);
        res.json({
          panel: resolved.panel,
          source: resolved.source,
          isLocked: resolved.isLocked,
        });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Actualizar configuración del panel de jurados
  app.put(
    '/api/rounds/:id/panel',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const panel = updateJudgePanel(req.params.id, req.body, appState, actor, {
          expectedVersion: readExpectedVersion(req),
          attemptedPatch: req.body,
        });
        persistState();
        res.json({ success: true, panel, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Bloquear explícitamente el panel de jurados
  app.post(
    '/api/rounds/:id/panel/lock',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const round = lockJudgePanel(req.params.id, appState, actor, {
          expectedVersion: readExpectedVersion(req),
        });
        persistState();
        res.json({ success: true, round, isPanelLocked: true, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Obtener especificación de quórum de la ronda (Step 3G, ADR-3G-002: admin-only)
  app.get(
    '/api/rounds/:id/quorum',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const round = getRoundById(req.params.id, appState);
        if (!round) {
          res.status(404).json({ error: `La ronda "${req.params.id}" no existe.` });
          return;
        }
        res.json({ quorum: round.judgePanel.quorum });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Actualizar especificación de quórum
  app.put(
    '/api/rounds/:id/quorum',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        /*
         * El motor espera `{ quorum }`. La ruta aceptaba el cuerpo plano o
         * envuelto y lo pasaba sin normalizar: cualquier cuerpo terminaba en
         * `payload.quorum === undefined` → 400. Se normaliza aquí.
         */
        const quorumPayload = {
          quorum: (req.body?.quorum || req.body) as any,
        };
        const quorum = updateQuorumRequirement(req.params.id, quorumPayload, appState, actor, {
          expectedVersion: readExpectedVersion(req),
          attemptedPatch: req.body,
        });
        persistState();
        res.json({ success: true, quorum, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  /*
   * Evaluar estado en vivo de cuórum (Step 3G, ADR-3G-002).
   *
   * Para la mesa de control: payload completo.
   * Para un juez: SOLO el miembro del panel efectivo recibe un payload MÍNIMO
   * (progreso, sin umbral ni qué jueces faltan), y se conserva el sobre
   * `{ quorumStatus: { … } }` porque es la forma vigente.
   */
  app.get(
    '/api/rounds/:id/quorum/status',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const status = evaluateRoundQuorumStatus(req.params.id, appState);
        const role = req.sessionUser!.role;
        if (isAdminRole(role)) {
          res.json({ quorumStatus: status });
          return;
        }
        const effectivePanel = resolveEffectiveRoundPanel(req.params.id, appState).panel;
        if (!effectivePanel.assignedJudgeIds.includes(req.sessionUser!.userId)) {
          res.status(403).json({
            error: 'Solo los jueces del panel de esta ronda pueden consultar su progreso de quórum.',
          });
          return;
        }
        res.json({
          quorumStatus: {
            quorumReached: status.quorumReached,
            // Solo jueces ASIGNADOS: `evaluatedJudgeCount` incluye no asignados.
            evaluatedAssignedJudgeCount: status.evaluatedAssignedJudgeCount,
            assignedJudgeCount: status.assignedJudgeCount,
            roundStatus: status.roundStatus,
          },
        });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Abrir ronda para evaluación (congela panel y crea RoundSnapshot)
  app.post(
    '/api/rounds/:id/open',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { round, snapshot } = openRound(req.params.id, appState, actor, {
          expectedVersion: readExpectedVersion(req),
        });
        persistState();
        res.json({ success: true, round, status: round.status, snapshot, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Cerrar ronda (valida quórum estrictamente o aplica override con motivo)
  app.post(
    '/api/rounds/:id/close',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const result = closeRound(req.params.id, req.body, appState, actor, {
          expectedVersion: readExpectedVersion(req),
          attemptedPatch: req.body,
        });
        persistState();
        res.json({
          success: true,
          round: result.round,
          quorumResult: result.quorumResult,
          overridden: result.overridden || false,
          version: appState.version,
        });
      } catch (err: any) {
        /*
         * DELIBERACIÓN REQUERIDA (Step 3F, D10): la ronda tiene un empate que exige
         * decisión humana. El servidor NO resuelve el empate: registra la ronda en
         * `deliberating` y rechaza el cierre hasta que exista una resolución humana
         * (o una dispensa administrativa justificada).
         */
        if (err instanceof RoundDeliberationRequiredError) {
          try {
            enterDeliberation(req.params.id, appState, {
              userId: req.sessionUser!.userId,
              userName: req.sessionUser!.name,
              userRole: req.sessionUser!.role,
            });
            persistState();
          } catch (transitionErr: any) {
            console.error('No se pudo registrar la entrada en deliberación:', transitionErr);
          }
        }
        respondWithRoundError(res, err);
      }
    }
  );

  // Finalizar y publicar ronda
  app.post(
    '/api/rounds/:id/finalize',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const result = finalizeRound(req.params.id, appState, actor, {
          expectedVersion: readExpectedVersion(req),
        });
        persistState();
        res.json({
          success: true,
          round: result.round,
          quorumResult: result.quorumResult,
          qualification: result.qualification || null,
          version: appState.version,
        });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Reapertura formal de ronda (exclusiva de SuperAdmin)
  app.post(
    '/api/rounds/:id/reopen',
    requireAuth as any,
    requireRole('superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const { reason } = req.body || {};
        const round = reopenRound(req.params.id, reason, appState, actor, {
          expectedVersion: readExpectedVersion(req),
        });
        persistState();
        res.json({ success: true, round, status: round.status, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Dispensa de quórum de emergencia (Admin/SuperAdmin con motivo formal)
  app.post(
    '/api/rounds/:id/emergency-quorum-override',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const result = overrideQuorumEmergency(
          req.params.id,
          {
            reason: req.body?.overrideReason || req.body?.reason || '',
          },
          appState,
          actor,
          {
            expectedVersion: readExpectedVersion(req),
            attemptedPatch: req.body,
          }
        );
        persistState();
        res.json({
          success: true,
          round: result.round,
          quorumResult: result.quorumResult,
          overridden: true,
          version: appState.version,
        });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // ============================================================================
  // STEP 3F: RUTAS DE CICLO DE VIDA Y CUALIFICACIÓN
  // ============================================================================

  /**
   * Vista de ronda según el rol (GATE-A).
   *
   * La configuración de la mesa de control (cupos de clasificación, metadatos,
   * regla de quórum y token de versión) NO se expone a los jueces: no se
   * expone configuración "meramente porque existe".
   */
  function isAdminRole(role: string): boolean {
    return role === 'admin' || role === 'superadmin';
  }

  /**
   * Step 3I (§25 / AC-3I-11/20): frontera de información de las resoluciones de empate.
   *
   * `getPublicState` sirve el estado completo a todo el mundo, así que `tieResolutions`
   * llegaba al juez con todos sus campos. Con 3I ese registro incluye el binding y su
   * `projection`, que contiene el corte de clasificación (`qualifiedParticipantIds`),
   * información que Step 3F oculta explícitamente al juez (GATE-C).
   *
   * El juez conserva lo que su pantalla necesita para deliberar y para saber si la
   * resolución sigue vigente: método, jueces participantes, puestos asignados,
   * justificación, autor, fecha y `status`. Se eliminan binding, firma, snapshotRef,
   * proyección y motivo de invalidación.
   */
  function sanitizeTieResolutionsForRole(
    resolutions: Record<string, any> | undefined,
    role: string
  ): Record<string, any> | undefined {
    if (!resolutions) return resolutions;
    if (isAdminRole(role)) return resolutions;

    const output: Record<string, any> = {};
    for (const [key, raw] of Object.entries(resolutions)) {
      const normalized = normalizeTieResolutionRecord(raw) as Record<string, any> | undefined;
      if (!normalized) continue;
      output[key] = stripTieResolutionPrivileges(normalized);
    }
    return output;
  }

  function stripTieResolutionPrivileges(record: Record<string, any>): Record<string, any> {
    const {
      resultBinding,
      invalidatedReason,
      invalidatedAt,
      supersededByResolvedAt,
      history,
      ...rest
    } = record;
    void resultBinding;
    void invalidatedReason;
    void invalidatedAt;
    void supersededByResolvedAt;
    const cleaned: Record<string, any> = { ...rest };
    if (Array.isArray(history)) {
      cleaned.history = history
        .filter((entry: any) => entry && typeof entry === 'object' && !Array.isArray(entry))
        .map((entry: any) => stripTieResolutionPrivileges(entry));
    }
    return cleaned;
  }

  /**
   * Perfil de visibilidad de una ronda (Step 3G, ADR-3G-002/015).
   *
   * Se OCULTA la configuración de la mesa de control: cuórum, cupos de
   * clasificación, regla de corte, medallistas adicionales, metadatos, versión
   * (token de concurrencia), historial de publicaciones y designaciones internas.
   *
   * Se CONSERVA la MEMBRESÍA del panel (`assignedJudgeIds`): el cliente la usa
   * para calcular el podio (`resolvePanelForModalityFromRounds` devuelve `[]` si
   * el snapshot no trae panel → el podio del juez puntuaría 0), para los votos de
   * empate y para las citaciones de debate. Recortarla ROMPERÍA la aplicación.
   */
  function sanitizeRoundForRole(round: any, role: string, effectiveAdditionalMedalists?: number): any {
    if (!round || isAdminRole(role)) return round;
    const sanitized = { ...round };
    // Hardening: nunca propagar un `medalScope` que llegara persistido por otra vía.
    delete sanitized.medalScope;
    delete sanitized.qualifyingSlots;
    delete sanitized.metadata;
    delete sanitized.version;
    delete sanitized.publicationHistory;
    /*
     * Step 3H / ADR-3H-002: metadatos de dispensa y publicación. `overrideReason` es
     * la justificación libre de la mesa y `quorumOverridden` revela que la ronda se
     * cerró sin quórum; los `*ByUserId` identifican a los operadores. Nada de esto es
     * necesario para calificar, votar ni deliberar, y ninguna vista de juez los lee.
     */
    delete sanitized.quorumOverridden;
    delete sanitized.overrideReason;
    delete sanitized.overrideByUserId;
    delete sanitized.closedByUserId;
    delete sanitized.publishedByUserId;
    if (sanitized.judgePanel && typeof sanitized.judgePanel === 'object') {
      sanitized.judgePanel = { ...sanitized.judgePanel };
      delete sanitized.judgePanel.quorum;
      delete sanitized.judgePanel.headJudgeId;
      delete sanitized.judgePanel.authorizedPenaltyJudgeIds;
    }
    if (sanitized.snapshot && typeof sanitized.snapshot === 'object') {
      sanitized.snapshot = sanitizeSnapshotForRole(sanitized.snapshot, role);
    }
    /*
     * Step 3G, AC-3G-23 / ADR-3G-016 (decisión del operador, opción "c"): el juez NO
     * recibe la configuración `additionalMedalists`, pero SÍ un valor DERIVADO que su
     * cliente necesita para no romperse: el techo de puestos premiados. Sin él, un
     * empate en el último puesto con medalla se clasificaría como "fuera de premios"
     * y el juez perdería los botones de voto y el cuadro de honor.
     */
    if (typeof effectiveAdditionalMedalists === 'number' && Number.isFinite(effectiveAdditionalMedalists)) {
      sanitized.medalScope = {
        lastAwardedRank: 3 + Math.max(0, Math.trunc(effectiveAdditionalMedalists)),
      };
    }
    return sanitized;
  }

  /**
   * Ámbito de puestos premiados efectivo de una ronda (Step 3I — W3/F-02).
   *
   * Delegación a `src/utils/roundMedalScope.ts`: la MISMA función la usa el cliente
   * (exportación y preview administrativos). Antes vivía sólo aquí, así que el cliente
   * caía a la configuración VIVA y el acta podía discrepar del resultado oficial.
   */
  function resolveRoundAdditionalMedalists(
    round: any,
    categories: any[],
    roundSnapshots?: Record<string, any>
  ): number | undefined {
    return resolveFrozenAwardedScope(round, categories, roundSnapshots);
  }

  /**
   * Perfil de visibilidad de un snapshot congelado (Step 3G, ADR-3G-002).
   *
   * El juez conserva rúbrica, escala, penalizaciones, tipo/nombre de la ronda y
   * la MEMBRESÍA congelada del panel; se le ocultan la configuración de
   * cualificación, los medallistas adicionales, los metadatos y las designaciones.
   */
  function sanitizeSnapshotForRole(snapshot: any, role: string): any {
    if (!snapshot || isAdminRole(role)) return snapshot;
    const sanitized = { ...snapshot };
    delete sanitized.qualifyingSlots;
    delete sanitized.qualificationRule;
    delete sanitized.additionalMedalists;
    delete sanitized.metadata;
    if (sanitized.judgePanel && typeof sanitized.judgePanel === 'object') {
      sanitized.judgePanel = { ...sanitized.judgePanel };
      delete sanitized.judgePanel.quorum;
      delete sanitized.judgePanel.headJudgeId;
      delete sanitized.judgePanel.authorizedPenaltyJudgeIds;
    }
    return sanitized;
  }

  /**
   * Perfil de visibilidad de categorías y modalidades (Step 3G, ADR-3G-002).
   *
   * `assignedJudgeIds` es MEMBRESÍA (se conserva); `additionalMedalists` es
   * configuración de la mesa (se recorta).
   */
  function sanitizeCategoriesForRole(categories: any, role: string): any {
    if (!Array.isArray(categories) || isAdminRole(role)) return categories;
    return categories.map((category: any) => {
      const sanitized = { ...category };
      // Hardening (P2): nunca propagar un `medalScope` escrito por el cliente; se re-deriva.
      delete sanitized.medalScope;
      // ADR-3G-016: el ámbito de premios se entrega DERIVADO, nunca la configuración.
      // Se calcula aquí para cubrir la ruta sin `Round` (modalidad legacy importada),
      // donde el cliente cae al nivel de modalidad/categoría.
      if (typeof category.additionalMedalists === 'number' && Number.isFinite(category.additionalMedalists)) {
        sanitized.medalScope = {
          lastAwardedRank: 3 + Math.max(0, Math.trunc(category.additionalMedalists)),
        };
      }
      delete sanitized.additionalMedalists;
      // §8.5.3: los campos de configuración restantes también se recortan.
      delete sanitized.metadata;
      if (Array.isArray(sanitized.modalities)) {
        sanitized.modalities = sanitized.modalities.map((modality: any) => {
          const cleanModality = { ...modality };
          delete cleanModality.medalScope;
          if (
            typeof modality.additionalMedalists === 'number' &&
            Number.isFinite(modality.additionalMedalists)
          ) {
            cleanModality.medalScope = {
              lastAwardedRank: 3 + Math.max(0, Math.trunc(modality.additionalMedalists)),
            };
          }
          delete cleanModality.additionalMedalists;
          delete cleanModality.metadata;
          return cleanModality;
        });
      }
      return sanitized;
    });
  }

  /**
   * Perfil de visibilidad de ediciones (Step 3G, ADR-3G-002).
   */
  function sanitizeEditionsForRole(editions: any, role: string): any {
    if (!Array.isArray(editions) || isAdminRole(role)) return editions;
    return editions.map((edition: any) => {
      const sanitized = { ...edition };
      delete sanitized.additionalMedalists;
      delete sanitized.metadata;
      return sanitized;
    });
  }

  /**
   * Perfil de visibilidad de competiciones (Step 3G, §8.5.3). Hoy `CompetitionProfile`
   * no tiene configuración de mesa, pero el saneo se aplica igual para que un campo
   * futuro no se filtre por omisión.
   */
  function sanitizeCompetitionsForRole(competitions: any, role: string): any {
    if (!Array.isArray(competitions) || isAdminRole(role)) return competitions;
    return competitions.map((competition: any) => {
      const sanitized = { ...competition };
      delete sanitized.additionalMedalists;
      delete sanitized.metadata;
      return sanitized;
    });
  }

  // Marcar la ronda como READY (configuración validada)
  app.post(
    '/api/rounds/:id/ready',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const round = markRoundReady(req.params.id, appState, actor, {
          expectedVersion: readExpectedVersion(req),
          attemptedPatch: req.body,
        });
        persistState();
        res.json({ success: true, round, status: round.status, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  // Devolver la ronda a DRAFT para reeditar su configuración
  app.post(
    '/api/rounds/:id/draft',
    requireAuth as any,
    requireRole('admin', 'superadmin') as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor: ActorContext = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.name,
          userRole: req.sessionUser!.role,
        };
        const round = markRoundDraft(req.params.id, appState, actor, {
          expectedVersion: readExpectedVersion(req),
          attemptedPatch: req.body,
        });
        persistState();
        res.json({ success: true, round, status: round.status, version: appState.version });
      } catch (err: any) {
        respondWithRoundError(res, err);
      }
    }
  );

  /*
   * CUALIFICACIÓN (Step 3F, D2) — servidor-autoritativa.
   *
   * GATE-A (visibilidad):
   * - admin/superadmin: siempre.
   * - juez: únicamente en rondas PUBLICADAS en las que forma parte del panel
   *   efectivo. Durante la captura no se expone (evita influir en la
   *   calificación) y nunca se expone la configuración de otras modalidades.
   *
   * Si la ronda ya fue publicada, el registro CONGELADO es el que manda: la
   * republicación no recalcula en silencio (GATE-C).
   */
  app.get(
    '/api/rounds/:id/qualification',
    requireAuth as any,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const round = getRoundById(req.params.id, appState);
        if (!round) {
          res.status(404).json({ error: `La ronda "${req.params.id}" no existe.` });
          return;
        }

        const role = req.sessionUser!.role;
        const isAdmin = role === 'admin' || role === 'superadmin';
        const effectivePanel = resolveEffectiveRoundPanel(round.id, appState).panel.assignedJudgeIds;
        const isPanelMember = effectivePanel.includes(req.sessionUser!.userId);

        if (!isAdmin) {
          if (round.status !== 'published') {
            res.status(403).json({
              error:
                'La cualificación de una ronda solo está disponible para la mesa de control hasta que la ronda se publica.',
            });
            return;
          }
          if (!isPanelMember) {
            res.status(403).json({
              error: 'Solo los jueces del panel de esta ronda pueden consultar su cualificación.',
            });
            return;
          }
        }

        const frozen = appState.qualifications?.[round.id] || null;
        const derived = deriveRoundQualification(round, appState);

        res.json({
          roundId: round.id,
          roundStatus: round.status,
          frozen: Boolean(frozen),
          /*
           * `qualification` es SIEMPRE el registro CONGELADO (o null si la ronda
           * aún no se publicó). La derivación viva viaja aparte, en `derived`, y
           * solo existe mientras no hay registro congelado: así nadie puede leer
           * un cálculo en vivo como si fuera la decisión oficial (GATE-C).
           */
          qualification: frozen || null,
          derived: frozen ? null : derived || null,
          /*
           * Señal de DERIVA (Step 3G, ADR-3G-008): SOLO LECTURA y solo para la mesa
           * de control. No contiene `assignments` ni `isQualified`: es un aviso de
           * que el registro congelado y la derivación viva discrepan en el CONJUNTO
           * de clasificados. La vía de resolución es la REAPERTURA, no un recálculo.
           */
          drift: isAdmin ? computeQualificationDrift(round.id, appState) || null : undefined,
          sourceSnapshotRef:
            (round.snapshot || appState.roundSnapshots?.[round.id])?.roundId || null,
        });
      } catch (err: any) {
        res
          .status((err as any)?.statusCode || getDomainErrorStatus(err))
          .json({ error: err?.message || String(err) });
      }
    }
  );

  // Explicit UTF-8 manifest serving to prevent PWA charset misinterpretation
  app.get('/manifest.webmanifest', (_req: Request, res: Response) => {
    const manifestPath = isProduction
      ? path.resolve(process.cwd(), 'dist/manifest.webmanifest')
      : path.resolve(process.cwd(), 'public/manifest.webmanifest');
    if (fs.existsSync(manifestPath)) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.sendFile(manifestPath);
    } else {
      res.status(404).end();
    }
  });

  // P0-2: una ruta /api inexistente responde JSON, no el index.html del SPA.
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint de API no encontrado.', code: 'api_not_found' });
  });

  app.use(apiErrorHandler);

  return app;
}

export async function startServer(options: CreateAppOptions = {}) {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';

  /*
   * P0-2: en producción no hay vuelta atrás silenciosa a desarrollo. Si `dist/` no
   * existe, el proceso se detiene con un mensaje explícito: arrancar el servidor de
   * Vite por accidente expondría el código fuente y HMR en el entorno real.
   */
  const distPath = path.resolve(options.distPath || path.resolve(process.cwd(), 'dist'));
  if (isProduction && !fs.existsSync(path.join(distPath, 'index.html'))) {
    throw new Error(
      `No se encontró la compilación de producción en "${distPath}". ` +
        'Ejecute "npm run build" antes de "npm start". No se inicia el servidor de desarrollo en su lugar.'
    );
  }

  const app = createApp({ ...options, isProduction });
  const server = http.createServer(app);

  // Stores that keep an open handle (for example the opt-in SQLite adapter) must
  // release it after HTTP connections have drained. JsonStateStore.close() is a no-op.
  server.once('close', () => {
    const store = app.locals.store as StateStore | undefined;
    store?.close?.();
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(distPath, {
        // P0-2: aunque el bloqueo global ya cubre *.map, el estático no debe servirlos
        // siquiera si un build futuro los generara.
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          } else if (filePath.endsWith('.html')) {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Endpoint de API no encontrado.', code: 'api_not_found' });
        return;
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  // Registrado después del estático para que un fallo de `sendFile` también responda JSON
  // sin stack. El de `createApp` sigue cubriendo las rutas de la API.
  app.use(apiErrorHandler);

  const PORT = options.port ?? (process.env.PORT ? parseInt(process.env.PORT, 10) : 3000);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '0.0.0.0', () => {
      server.removeListener('error', reject);
      console.log(
        `DanzaJuez server ready on http://0.0.0.0:${PORT} (${isProduction ? 'production' : 'development'})`
      );
      resolve();
    });
  });
  return server;
}

// Auto start only if directly executed from CLI
const isDirectRun = Boolean(
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'))
);

if (isDirectRun && process.env.NODE_ENV !== 'test') {
  startServer().then((server) => {
    const handleShutdown = () => {
      server.close(() => {
        process.exit(0);
      });
    };
    process.on('SIGINT', handleShutdown);
    process.on('SIGTERM', handleShutdown);
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
