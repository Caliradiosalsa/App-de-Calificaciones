/**
 * Judge Panel & Quorum Enforcement Engine (Step 3E)
 *
 * Provides canonical, server-enforced management for:
 * 1. Explicit round judge panel assignments (arbitrary valid sizes: 1, 2, 3, 5, 7, 9, etc.).
 * 2. Deterministic panel membership, eligibility, and deduplication.
 * 3. Round-specific panel freezing / snapshotting at scoring start.
 * 4. Panel immutability once judging begins (throws 409 Conflict).
 * 5. Configurable quorum policy (minimum_count, percentage, both_required).
 * 6. Server-side quorum enforcement at round close/finalization.
 * 7. Safe handling of missing judges and distinct evaluation counting.
 * 8. Explicit, auditable emergency bypass / override for administrators.
 * 9. Historical preservation of panel and quorum via RoundSnapshot.
 * 10. Multi-competition isolation without universal hardcoded judge counts.
 */

import type {
  Round,
  RoundJudgePanel,
  RoundSnapshot,
  RoundStatus,
  RoundType,
  QuorumRequirement,
  CreateRoundPayload,
  UpdateRoundPayload,
  UpdateJudgePanelPayload,
  UpdateQuorumPayload,
  CloseRoundPayload,
  EmergencyQuorumOverridePayload,
  AuditActionType,
  DomainUserRole,
  QualificationRecord,
} from '../types/domain.ts';
import type { AppDatabaseState, ScoreSubmission } from '../types/scoring.ts';
import { createRoundSnapshot, DEFAULT_LEGACY_RULESET_VERSION_ID } from '../types/scoring.ts';
import { evaluateRoundQuorum, QuorumEvaluationResult } from '../utils/scoringCalculations.ts';
import { calculateRoundResults, RoundResultsSummary } from '../utils/roundResults.ts';
import { isScoreInRound, isLegacyDefaultRound } from './roundScope.ts';
import {
  buildQualificationRecord,
  computeQualification,
  resolveQualifyingSlots,
} from './qualificationEngine.ts';
import {
  buildMaterialProjection,
  computeResultSignature,
  evaluateTieResolutionValidity,
  normalizeTieResolutionRecord,
  withInvalidatedStatus,
  withSupersededStatus,
  type MaterialProjection,
  type TieResolutionInvalidationReason,
  type TieResolutionRejectionReason,
  type TieResolutionValidity,
} from './tieResolutionIntegrity.ts';
import type { TieResolutionRecord } from '../types/domain.ts';

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().substring(0, 8)}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
}

// ============================================================================
// CONTEXT & ERRORS
// ============================================================================

export interface ActorContext {
  userId: string;
  userName: string;
  userRole: DomainUserRole | string;
}

export class JudgePanelDomainError extends Error {
  constructor(message: string, public statusCode: number = 400) {
    super(message);
    this.name = 'JudgePanelDomainError';
  }
}

export class JudgePanelImmutabilityError extends JudgePanelDomainError {
  constructor(message: string) {
    super(message, 409);
    this.name = 'JudgePanelImmutabilityError';
  }
}

export class QuorumNotSatisfiedError extends JudgePanelDomainError {
  constructor(message: string, public quorumResult: QuorumEvaluationResult) {
    super(message, 409);
    this.name = 'QuorumNotSatisfiedError';
  }
}

/**
 * La ronda tiene un empate que exige deliberación humana antes de cerrarse
 * (Step 3F, D10/ADR-3F-010).
 *
 * El sistema NO resuelve el empate: bloquea el cierre y deja la ronda en
 * `deliberating` hasta que exista una resolución humana registrada.
 */
export class RoundDeliberationRequiredError extends JudgePanelDomainError {
  constructor(
    message: string,
    public details: {
      roundId: string;
      roundName: string;
      hasDebateTies: boolean;
      /**
       * Step 3I: motivo determinista del rechazo cuando la causa es una autorización
       * OBSOLETA (no la mera ausencia de resolución). `undefined` en el rechazo clásico
       * de cierre sin deliberar (Step 3F).
       */
      reason?: TieResolutionRejectionReason;
      roundVersion?: number;
      resolutionStatus?: string;
    }
  ) {
    super(message, 409);
    this.name = 'RoundDeliberationRequiredError';
  }
}

/**
 * Conflicto de concurrencia optimista de ronda (Step 3F, D7).
 *
 * El servidor NUNCA acepta un `expectedVersion` obsoleto: devuelve 409 con la
 * versión vigente y el intento, para que el cliente decida (nunca
 * last-write-wins silencioso). Un cliente que omite el token conserva el
 * comportamiento previo (LWW) por compatibilidad con clientes REST existentes.
 */
export class RoundVersionConflictError extends JudgePanelDomainError {  constructor(
    message: string,
    public conflict: {
      scope: 'round_version';
      roundId: string;
      expectedVersion: number;
      currentVersion: number;
      currentRound?: Round;
      attemptedPatch?: unknown;
    }
  ) {
    super(message, 409);
    this.name = 'RoundVersionConflictError';
  }
}

/**
 * Conflicto de CONTENIDO de ronda (Step 3G, ADR-3G-007).
 *
 * `deleteRound` no puede eliminar una ronda que aún tiene calificaciones que le
 * pertenecen según la resolución CANÓNICA de pertenencia (`isScoreInRound`).
 * La igualdad ingenua `score.roundId === round.id` dejaba pasar las notas legacy
 * SIN `roundId`, que pertenecen a la ronda legacy por defecto: al borrar la ronda
 * esas notas quedaban sin contexto histórico (detached).
 */
/**
 * Validación determinista del reglamento de una ronda (Step 3G, ADR-3G-011).
 *
 * Códigos estables para el cliente:
 * - `ruleset_version_not_found` (422): se declaró una versión que no existe.
 * - `ruleset_version_not_usable` (409): existe pero está en `draft`/`archived`.
 * - `ruleset_version_required` (422): el estado tiene versiones y ninguna resuelve.
 */
export type RulesetVersionErrorCode =
  | 'ruleset_version_not_found'
  | 'ruleset_version_not_usable'
  | 'ruleset_version_required';

export class RulesetVersionValidationError extends JudgePanelDomainError {
  constructor(
    message: string,
    public readonly code: RulesetVersionErrorCode,
    statusCode: number
  ) {
    super(message, statusCode);
    this.name = 'RulesetVersionValidationError';
  }
}

/**
 * Resuelve la versión de reglamento de una ronda nueva de forma determinista.
 *
 * Cadena (ADR-3G-011 §15.2):
 *   payload.rulesetVersionId
 *     || categoría.editionId → edition.activeRulesetVersionId
 *     || edición activa del certamen → activeRulesetVersionId
 *     || state.rulesetVersions.find(isLocked)
 *     || undefined
 *
 * `modality.rulesetVersionId` NO forma parte de la cadena: no existe en el tipo
 * vivo (`src/types/scoring.ts`) y algunos estados/fixtures lo conservan con un
 * id obsoleto. Honrarlo permitía que un valor muerto se saltara la edición
 * vigente y acabara en una versión inexistente.
 *
 * La versión declarada SIEMPRE se valida contra el estado. El fallback
 * `ruleset-legacy-v1` solo se admite cuando el estado NO tiene versiones
 * (CASO 4): en un estado versionado sería una degradación silenciosa.
 *
 * La edición activa del certamen es el último eslabón "semántico" antes de la
 * versión bloqueada: el estado migrado no asigna `editionId` a las categorías,
 * pero sí tiene una edición vigente con `activeRulesetVersionId`. Sin este
 * eslabón, CASO 3 se dispararía sobre cualquier estado migrado (el contrato
 * afirma explícitamente que eso no puede ocurrir).
 */
export function resolveRoundRulesetVersionId(
  payloadRulesetVersionId: unknown,
  category: any,
  state: AppDatabaseState
): string {
  const versions: any[] = Array.isArray(state.rulesetVersions) ? (state.rulesetVersions as any[]) : [];
  const editions: any[] = Array.isArray((state as any).editions) ? (state as any).editions : [];
  const competitions: any[] = Array.isArray((state as any).competitions)
    ? [...(state as any).competitions].sort((a: any, b: any) => String(a?.id).localeCompare(String(b?.id)))
    : [];

  const declared =
    typeof payloadRulesetVersionId === 'string' ? payloadRulesetVersionId.trim() : '';

  const categoryEdition = category?.editionId
    ? editions.find((e: any) => e.id === category.editionId)
    : undefined;
  const categoryEditionVersionId =
    typeof categoryEdition?.activeRulesetVersionId === 'string'
      ? categoryEdition.activeRulesetVersionId.trim()
      : '';

  /*
   * Edición activa del certamen para estados MIGRADOS donde la categoría no declara
   * `editionId`. Solo se usa cuando hay UNA única competición: elegir "la primera por
   * id" entre varias podía ligar la ronda al reglamento de otra edición (GAP-H1).
   */
  const uniqueCompetition =
    competitions.length === 1 ? competitions[0] : undefined;
  const activeEditionId =
    uniqueCompetition && typeof uniqueCompetition.activeEditionId === 'string'
      ? uniqueCompetition.activeEditionId.trim()
      : '';
  const activeEdition = activeEditionId
    ? editions.find((e: any) => e.id === activeEditionId)
    : undefined;
  const activeEditionVersionId =
    typeof activeEdition?.activeRulesetVersionId === 'string'
      ? activeEdition.activeRulesetVersionId.trim()
      : '';

  const lockedVersionId =
    versions.find((rv: any) => rv?.isLocked && typeof rv?.id === 'string' && rv.id.trim())?.id?.trim() ||
    '';

  // CASO 4: estado sin registro de versiones → legacy explícito.
  /*
   * Sin versiones no hay nada contra lo que validar: cualquier `requested` sería
   * un id que el estado no puede honrar ni comprobar. Este es el camino legacy
   * (estados migrados antiguos y fixtures de Step3F que declaran una versión en
   * la modalidad sin registro de versiones). Degradar aquí no puede "adoptar una
   * rúbrica ajena": `createRoundSnapshot` ya no adopta `state.rubrics[0]`.
   */
  if (versions.length === 0) {
    return DEFAULT_LEGACY_RULESET_VERSION_ID;
  }

  const assertUsable = (resolved: any): string => {
    // CASO 1: existe pero no es utilizable.
    if (resolved.status === 'draft' || resolved.status === 'archived') {
      throw new RulesetVersionValidationError(
        `La versión de reglamento "${resolved.id}" está en estado "${resolved.status}" y no puede usarse en una ronda.`,
        'ruleset_version_not_usable',
        409
      );
    }
    // CASO 0 / CASO 5: aceptada (sin status, `active` o `locked`).
    return resolved.id;
  };

  /*
   * CASO 2 y CASO 5: una versión DECLARADA explícitamente se valida siempre y sin
   * fallback. Es una orden del operador: si no existe o no es utilizable, la ronda
   * no se crea.
   */
  if (declared) {
    const resolved = versions.find((rv: any) => rv?.id === declared);
    if (!resolved) {
      throw new RulesetVersionValidationError(
        `La versión de reglamento "${declared}" no existe en el estado.`,
        'ruleset_version_not_found',
        422
      );
    }
    return assertUsable(resolved);
  }

  /*
   * Referencias INFERIDAS: un eslabón colgante no invalida la creación mientras
   * otro resuelva. `migrateStateV1ToV2` re-siembra una edición sintética que apunta
   * a `ruleset-legacy-v1` incluso sobre estados V3 que ya tienen su propio
   * reglamento; sin este filtro, ese eslabón fantasma rechazaba toda ronda nueva
   * de un estado perfectamente versionado.
   */
  const exists = (id: string): boolean => id.length > 0 && versions.some((rv: any) => rv?.id === id);
  const references = [categoryEditionVersionId, activeEditionVersionId, lockedVersionId].filter(
    (id: string) => id.length > 0
  );
  const inferred = references.find(exists) || '';

  // CASO 3: hay versiones pero ninguna referencia utilizable resolvió.
  if (!inferred) {
    /*
     * GAP-H2: distinguir "referencia presente pero colgante" (CASO 2 → not_found)
     * de "no hay ninguna referencia" (CASO 3 → required). El eslabón fantasma
     * `ruleset-legacy-v1` que re-siembra la migración no se cuenta como referencia
     * del operador.
     */
    const dangling = references.filter((id: string) => id !== DEFAULT_LEGACY_RULESET_VERSION_ID);
    if (dangling.length > 0) {
      throw new RulesetVersionValidationError(
        `La versión de reglamento referenciada por la edición/categoría no existe en el estado: ${dangling
          .map((id: string) => `"${id}"`)
          .join(', ')}.`,
        'ruleset_version_not_found',
        422
      );
    }
    throw new RulesetVersionValidationError(
      'La ronda debe declarar una versión de reglamento utilizable: el estado tiene versiones pero ninguna está activa, bloqueada ni ligada a la edición de la categoría.',
      'ruleset_version_required',
      422
    );
  }

  return assertUsable(versions.find((rv: any) => rv?.id === inferred));
}

export class RoundContentConflictError extends JudgePanelDomainError {
  constructor(
    message: string,
    public conflict: {
      scope: 'round_content';
      roundId: string;
      blockingScoreCount: number;
      blockingScoreIds: string[];
      resolution: 'isScoreInRound';
    }
  ) {
    super(message, 409);
    this.name = 'RoundContentConflictError';
  }
}

/**
 * Estados en los que la configuración que afecta los resultados oficiales
 * (orden de exposición, cupos de clasificación, metadatos) sigue siendo editable.
 * A partir de OPEN la configuración queda CONGELADA (Step 3F, D6/ADR-3F-006).
 */
const CONFIG_EDITABLE_STATUSES: RoundStatus[] = ['draft', 'ready'];

/** Opciones comunes de las mutaciones de ronda (Step 3F, D7). */
export interface RoundMutationOptions {  /**
   * Token de concurrencia esperado. Si viaja y no coincide con la versión vigente
   * de la ronda, la mutación se rechaza con 409 `round_version`.
   */
  expectedVersion?: number;
  /** Payload intentado, para reconstruir el conflicto en el 409. */
  attemptedPatch?: unknown;
}

// ============================================================================
// AUDIT LOG HELPER
// ============================================================================

function appendAudit(
  state: AppDatabaseState,
  actor: ActorContext,
  action: AuditActionType,
  details: string,
  extra: {
    roundId?: string;
    competitionId?: string;
    editionId?: string;
    previousValue?: unknown;
    newValue?: unknown;
  } = {}
): void {
  if (!Array.isArray(state.auditLog)) {
    state.auditLog = [];
  }
  state.auditLog.push({
    id: generateId('audit'),
    userId: actor.userId,
    userName: actor.userName,
    userRole: actor.userRole as any,
    action,
    details,
    roundId: extra.roundId,
    competitionId: extra.competitionId,
    editionId: extra.editionId,
    previousValue: extra.previousValue,
    newValue: extra.newValue,
    timestamp: new Date().toISOString(),
  });
}

function bumpVersion(state: AppDatabaseState): void {
  if (typeof (state as any).version === 'number') {
    (state as any).version += 1;
  }
}

/**
 * Incrementa el token de concurrencia de la ronda (Step 3F, D7).
 * Es un contador POR RONDA: el `version` global del estado cambia por
 * mutaciones ajenas y no sirve como token de concurrencia.
 */
export function bumpRoundVersion(round: Round): number {
  const next = (typeof round.version === 'number' ? round.version : 0) + 1;
  round.version = next;
  return next;
}

/**
 * Verifica el token de concurrencia esperado de una mutación de ronda.
 *
 * - Sin token: se conserva el comportamiento previo (LWW) por compatibilidad.
 * - Con token obsoleto: 409 `round_version` + auditoría `version_conflict`.
 */
export function assertRoundVersion(
  round: Round,
  options: RoundMutationOptions | undefined,
  state: AppDatabaseState,
  actor: ActorContext
): void {
  const expected = options?.expectedVersion;
  if (expected === undefined || expected === null) {
    return;
  }
  const current = typeof round.version === 'number' ? round.version : 0;
  if (expected === current) {
    return;
  }

  appendAudit(
    state,
    actor,
    'version_conflict',
    `Mutación rechazada por conflicto de versión en la ronda "${round.name}" (esperada ${expected}, vigente ${current}).`,
    {
      roundId: round.id,
      previousValue: { expectedVersion: expected },
      newValue: { currentVersion: current, attemptedPatch: options?.attemptedPatch },
    }
  );

  throw new RoundVersionConflictError(
    `Conflicto de concurrencia: la ronda "${round.name}" cambió (versión ${current}, se esperaba ${expected}).`,
    {
      scope: 'round_version',
      roundId: round.id,
      expectedVersion: expected,
      currentVersion: current,
      currentRound: round,
      attemptedPatch: options?.attemptedPatch,
    }
  );
}

/**
 * Transición de estado de ronda con auditoría `round_status_changed`
 * (Step 3F, D10). El estado es autoridad del servidor: el cliente solo lo pide.
 */
export function setRoundStatus(
  round: Round,
  nextStatus: RoundStatus,
  state: AppDatabaseState,
  actor: ActorContext,
  details?: string
): void {
  const previousStatus = round.status;
  if (previousStatus === nextStatus) return;
  round.status = nextStatus;
  bumpRoundVersion(round);
  appendAudit(
    state,
    actor,
    'round_status_changed',
    details ||
      `Ronda "${round.name}" cambió de estado "${previousStatus}" a "${nextStatus}".`,
    {
      roundId: round.id,
      previousValue: { status: previousStatus },
      newValue: { status: nextStatus },
    }
  );
}

// ============================================================================
// ELIGIBILITY & VALIDATION
// ============================================================================

/**
 * Verifica si un usuario es elegible para formar parte del panel de jurados:
 * - Cuenta existente en `state.users`.
 * - Rol autorizado ('judge' o 'penalty_judge').
 * - Cuenta activa (`user.active !== false` y `user.status !== 'inactive'`).
 */
export function isJudgeEligible(
  userId: string,
  state: AppDatabaseState,
  options: { allowPenaltyJudge?: boolean } = {}
): { eligible: boolean; user?: any; reason?: string } {
  if (!userId || typeof userId !== 'string' || !userId.trim()) {
    return { eligible: false, reason: 'ID de usuario de jurado inválido o vacío.' };
  }
  const users = (state as any).users || [];
  const user = users.find((u: any) => u.id === userId);
  if (!user) {
    return { eligible: false, reason: `El usuario "${userId}" no existe en el sistema.` };
  }
  const allowedRoles = options.allowPenaltyJudge ? ['judge', 'penalty_judge'] : ['judge'];
  if (!allowedRoles.includes(user.role)) {
    return {
      eligible: false,
      user,
      reason: `El usuario "${user.name || user.username}" tiene rol "${user.role}" y no está autorizado como jurado calificador.`,
    };
  }
  if (user.active === false || user.status === 'inactive') {
    return {
      eligible: false,
      user,
      reason: `La cuenta del juez "${user.name || user.username}" está inactiva o deshabilitada.`,
    };
  }
  return { eligible: true, user };
}

/**
 * Valida la configuración de quórum de forma exhaustiva según el modo seleccionado.
 * No asume ningún umbral universal fijo (3 jueces, 50%, etc.).
 */
export function validateQuorumRequirement(
  quorum: QuorumRequirement,
  panelSize: number
): void {
  if (!quorum || typeof quorum !== 'object') {
    throw new JudgePanelDomainError('La especificación de quórum es obligatoria.');
  }

  const validModes = ['minimum_count', 'percentage', 'both_required'];
  if (!validModes.includes(quorum.mode)) {
    throw new JudgePanelDomainError(
      `Modo de quórum inválido "${(quorum as any).mode}". Valores permitidos: ${validModes.join(', ')}.`
    );
  }

  if (quorum.mode === 'minimum_count' || quorum.mode === 'both_required') {
    const minCount = (quorum as any).minJudgeCount;
    if (minCount === undefined || minCount === null || !Number.isInteger(minCount) || minCount <= 0) {
      throw new JudgePanelDomainError(
        'El quórum por cantidad mínima (minJudgeCount) debe ser un número entero estrictamente mayor a 0.'
      );
    }
    if (panelSize > 0 && minCount > panelSize) {
      throw new JudgePanelDomainError(
        `El quórum mínimo requerido (${minCount}) no puede superar la cantidad de jueces asignados al panel (${panelSize}).`
      );
    }
  }

  if (quorum.mode === 'percentage' || quorum.mode === 'both_required') {
    const minPct = (quorum as any).minPanelPercentage;
    if (minPct === undefined || minPct === null || typeof minPct !== 'number' || !Number.isFinite(minPct)) {
      throw new JudgePanelDomainError(
        'El quórum por porcentaje (minPanelPercentage) debe ser un número finito válido.'
      );
    }
    if (minPct <= 0 || minPct > 100) {
      throw new JudgePanelDomainError(
        `El porcentaje de quórum (${minPct}%) debe ubicarse estrictamente en el rango (0, 100].`
      );
    }
  }
}

/**
 * Valida un payload de panel de jueces antes de aplicarlo.
 * Permite tamaños de panel arbitrarios (1, 2, 3, 5, 7, 9, etc.) sin imponer una cantidad mínima artificial.
 */
export function validateJudgePanelPayload(
  payload: UpdateJudgePanelPayload,
  state: AppDatabaseState
): { deduplicatedJudges: string[]; deduplicatedPenaltyJudges: string[] } {
  if (!payload || typeof payload !== 'object') {
    throw new JudgePanelDomainError('El payload de configuración del panel es inválido.');
  }

  // 1. Validar lista de jueces asignados
  let deduplicatedJudges: string[] = [];
  if (payload.assignedJudgeIds !== undefined) {
    if (!Array.isArray(payload.assignedJudgeIds)) {
      throw new JudgePanelDomainError('assignedJudgeIds debe ser un arreglo de identificadores de jueces.');
    }
    const seen = new Set<string>();
    for (const jId of payload.assignedJudgeIds) {
      if (typeof jId !== 'string' || !jId.trim()) {
        throw new JudgePanelDomainError('Cada ID de juez asignado debe ser una cadena no vacía.');
      }
      if (seen.has(jId)) {
        throw new JudgePanelDomainError(`El panel contiene el juez duplicado "${jId}".`);
      }
      seen.add(jId);
      const eligibility = isJudgeEligible(jId, state);
      if (!eligibility.eligible) {
        throw new JudgePanelDomainError(eligibility.reason || `Juez "${jId}" no elegible.`);
      }
    }
    deduplicatedJudges = Array.from(seen);
  }

  // 2. Validar jueces de penalización autorizados opcionales
  let deduplicatedPenaltyJudges: string[] = [];
  if (payload.authorizedPenaltyJudgeIds !== undefined) {
    if (!Array.isArray(payload.authorizedPenaltyJudgeIds)) {
      throw new JudgePanelDomainError('authorizedPenaltyJudgeIds debe ser un arreglo.');
    }
    const seenPenalty = new Set<string>();
    for (const pId of payload.authorizedPenaltyJudgeIds) {
      if (typeof pId !== 'string' || !pId.trim()) {
        throw new JudgePanelDomainError('Cada ID de juez de penalización debe ser una cadena no vacía.');
      }
      if (seenPenalty.has(pId)) {
        throw new JudgePanelDomainError(`Juez de penalización duplicado "${pId}".`);
      }
      seenPenalty.add(pId);
      const eligibility = isJudgeEligible(pId, state, { allowPenaltyJudge: true });
      if (!eligibility.eligible) {
        throw new JudgePanelDomainError(eligibility.reason || `Juez de penalización "${pId}" no elegible.`);
      }
    }
    deduplicatedPenaltyJudges = Array.from(seenPenalty);
  }

  // 3. Validar juez principal / director si se especifica
  if (payload.headJudgeId !== undefined && payload.headJudgeId !== null && payload.headJudgeId.trim()) {
    const headId = payload.headJudgeId.trim();
    const eligibility = isJudgeEligible(headId, state);
    if (!eligibility.eligible) {
      throw new JudgePanelDomainError(`Juez principal "${headId}" no elegible: ${eligibility.reason}`);
    }
  }

  // 4. Validar quórum si se incluye
  if (payload.quorum !== undefined) {
    validateQuorumRequirement(payload.quorum, deduplicatedJudges.length);
  }

  return { deduplicatedJudges, deduplicatedPenaltyJudges };
}

// ============================================================================
// PANEL IMMUTABILITY CHECK
// ============================================================================

/**
 * Determina de forma rigurosa si el panel de jueces de una ronda está congelado / inmutable:
 * - Si `round.isPanelLocked === true`.
 * - Si el estado de la ronda ha avanzado a `open`, `scoring`, `deliberating`, `closed` o `published`.
 * - Si la ronda ya posee un `RoundSnapshot` (en `round.snapshot` o `state.roundSnapshots[round.id]`).
 * - Si ya se han emitido calificaciones para esta ronda o modalidad.
 */
export function isRoundPanelLocked(
  round: Round,
  state: AppDatabaseState
): { locked: boolean; reason?: string } {
  if (round.isPanelLocked) {
    return { locked: true, reason: 'El panel de la ronda está bloqueado explícitamente.' };
  }

  const activeOrClosedStatuses: RoundStatus[] = ['open', 'scoring', 'deliberating', 'closed', 'published'];
  if (activeOrClosedStatuses.includes(round.status)) {
    return {
      locked: true,
      reason: `El panel no puede modificarse porque la ronda se encuentra en estado "${round.status}".`,
    };
  }

  // Si ya existe snapshot congelado
  if (round.snapshot || (state.roundSnapshots && state.roundSnapshots[round.id])) {
    return {
      locked: true,
      reason: 'El panel está protegido históricamente por un snapshot inmutable de ronda.',
    };
  }

  // Si ya existen calificaciones emitidas por jueces para esta ronda/modalidad
  const scores = (state as any).scores || [];
  const dancers = (state as any).dancers || [];
  const roundDancerIds = new Set(
    dancers.filter((d: any) => d.modalityId === round.modalityId).map((d: any) => d.id)
  );

  /*
   * Cuando la nota declara su ronda, solo bloquea el panel de ESA ronda. Antes,
   * cualquier nota de un participante de la modalidad bloqueaba el panel de todas
   * las rondas de la modalidad: la semifinal ya calificada impedía configurar y
   * abrir la final. Las notas legacy sin `roundId` siguen bloqueando por modalidad
   * porque no hay forma segura de atribuirlas a una ronda concreta.
   */
  const hasScores = scores.some((s: any) => {
    if (s.roundId) return s.roundId === round.id;
    if (s.dancerId && roundDancerIds.has(s.dancerId)) return true;
    return false;
  });

  if (hasScores) {
    return {
      locked: true,
      reason: 'No se puede mutar el panel de jurados porque ya existen calificaciones registradas en esta ronda.',
    };
  }

  return { locked: false };
}

// ============================================================================
// ROUND & PANEL RESOLUTION
// ============================================================================

/**
 * Localiza una ronda canónica por ID, legacyRoundKey o modalidad.
 */
export function getRoundById(
  roundIdOrKey: string,
  state: AppDatabaseState
): Round | undefined {
  if (!roundIdOrKey) return undefined;
  const rounds = (state as any).rounds || [];
  return (
    rounds.find((r: Round) => r.id === roundIdOrKey) ||
    rounds.find((r: Round) => r.legacyRoundKey === roundIdOrKey) ||
    rounds.find((r: Round) => r.modalityId === roundIdOrKey && (r.status === 'open' || r.status === 'scoring')) ||
    rounds.find((r: Round) => r.modalityId === roundIdOrKey)
  );
}

/**
 * Resuelve el panel de jurados efectivo de una ronda respetando la jerarquía:
 * 1. `RoundSnapshot.judgePanel` (Inmutable histórico congelado)
 * 2. `Round.judgePanel` (Configuración explícita de ronda)
 * 3. Fallback a `Modality.assignedJudgeIds` (Compatibilidad transicional)
 */
export function resolveEffectiveRoundPanel(
  roundIdOrModalityId: string,
  state: AppDatabaseState
): {
  panel: RoundJudgePanel;
  source: 'round_snapshot' | 'round_panel' | 'modality_fallback';
  isLocked: boolean;
  round?: Round;
} {
  const exactRound = Array.isArray(state.rounds)
    ? state.rounds.find((candidate) => candidate.id === roundIdOrModalityId)
    : undefined;
  const round = exactRound || getRoundById(roundIdOrModalityId, state);

  // 1. Snapshot congelado
  const snapshot = round?.snapshot || state.roundSnapshots?.[round?.id || roundIdOrModalityId];
  if (snapshot?.judgePanel) {
    return {
      panel: JSON.parse(JSON.stringify(snapshot.judgePanel)),
      source: 'round_snapshot',
      isLocked: true,
      round,
    };
  }

  const resolvedRoundKey = round?.categoryId
    ? `${round.categoryId}_${round.modalityId}`
    : undefined;
  const isMigratedEmptyLegacyPanel = Boolean(
    round &&
      round.id === `round-${round.categoryId}-${round.modalityId}` &&
      round.legacyRoundKey === resolvedRoundKey &&
      round.rulesetVersionId === 'ruleset-legacy-v1' &&
      round.judgePanel.assignedJudgeIds.length === 0 &&
      !round.isPanelLocked &&
      !round.snapshot &&
      !state.roundSnapshots?.[round.id]
  );

  // Explicit modern round panels remain authoritative, including when empty.
  // Only the synthetic, unlocked, snapshot-free legacy round may use the live panel.
  if (round?.judgePanel && !isMigratedEmptyLegacyPanel) {
    const lockInfo = isRoundPanelLocked(round, state);
    return {
      panel: JSON.parse(JSON.stringify(round.judgePanel)),
      source: 'round_panel',
      isLocked: lockInfo.locked,
      round,
    };
  }

  // 3. Fallback a modalidad legacy
  const targetModalityId = round?.modalityId || roundIdOrModalityId;
  const categories = (state as any).categories || [];
  let foundModality: any;
  for (const cat of categories) {
    const m = (cat.modalities || []).find((mod: any) => mod.id === targetModalityId);
    if (m) {
      foundModality = m;
      break;
    }
  }

  const assigned = Array.isArray(foundModality?.assignedJudgeIds) ? [...foundModality.assignedJudgeIds] : [];
  const synthesizedPanel: RoundJudgePanel = {
    roundId: round?.id || `round-${roundIdOrModalityId}`,
    assignedJudgeIds: assigned,
    quorum: round?.judgePanel?.quorum || {
      mode: 'minimum_count',
      minJudgeCount: assigned.length > 0 ? assigned.length : 1,
    },
  };

  return {
    panel: synthesizedPanel,
    source: 'modality_fallback',
    isLocked: false,
    round,
  };
}

// ============================================================================
// CANONICAL OPERATIONS (CRUD & LIFECYCLE)
// ============================================================================

/**
 * Resuelve el panel que debe gobernar los resultados de una modalidad a partir de
 * la colección de rondas: snapshot congelado primero, panel vigente después.
 * Devuelve `undefined` cuando no hay autoridad por ronda, incluido el panel vacío
 * de la ronda sintética legacy sin bloqueo ni snapshot. Un snapshot moderno vacío
 * sigue siendo autoritativo y no cae al panel vivo.
 *
 * Existe para que las vistas que no reciben el estado completo (podio, exportador)
 * puedan seguir usando el panel histórico sin reimplementar la jerarquía.
 */
export function resolvePanelForModalityFromRounds(
  modalityId: string,
  rounds?: Round[],
  roundId?: string,
  roundSnapshots?: Record<string, RoundSnapshot>
): string[] | undefined {
  if (!Array.isArray(rounds) || !modalityId) return undefined;
  const round = roundId
    ? rounds.find((r) => r.id === roundId || r.legacyRoundKey === roundId)
    : rounds.find((r) => r.modalityId === modalityId && (r.status === 'open' || r.status === 'scoring')) ||
      rounds.find((r) => r.modalityId === modalityId);
  if (!round) return undefined;

  const snapshot = round.snapshot || roundSnapshots?.[round.id];
  const snapshotPanel = snapshot?.judgePanel?.assignedJudgeIds;
  if (snapshot) {
    return Array.isArray(snapshotPanel) ? [...snapshotPanel] : [];
  }
  const livePanel = round?.judgePanel?.assignedJudgeIds;
  if (round.judgePanel) {
    const roundKey = round.categoryId ? `${round.categoryId}_${round.modalityId}` : undefined;
    const isMigratedEmptyLegacyPanel =
      round.id === `round-${round.categoryId}-${round.modalityId}` &&
      round.legacyRoundKey === roundKey &&
      round.rulesetVersionId === 'ruleset-legacy-v1' &&
      Array.isArray(livePanel) &&
      livePanel.length === 0 &&
      !round.isPanelLocked;
    if (isMigratedEmptyLegacyPanel) return undefined;
    return Array.isArray(livePanel) ? [...livePanel] : [];
  }
  return undefined;
}

/**
 * Crea una nueva ronda de competencia con su panel de jurados y regla de quórum.
 */
export function createRound(
  payload: CreateRoundPayload,
  state: AppDatabaseState,
  actor: ActorContext
): Round {
  if (!payload || !payload.modalityId || !payload.name) {
    throw new JudgePanelDomainError('La modalidad y el nombre de la ronda son obligatorios.');
  }

  const roundId = payload.id || generateId('round');
  /*
   * El id lo propone el cliente y se usa como clave en `state.roundSnapshots`.
   * Asignar `__proto__`/`constructor` a un objeto plano no crea una propiedad
   * propia: cambia el prototipo del mapa de snapshots y el snapshot deja de
   * serializarse. Se admite solo un conjunto seguro de caracteres y se excluyen
   * las claves especiales.
   */
  if (
    typeof roundId !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(roundId) ||
    ['__proto__', 'prototype', 'constructor'].includes(roundId)
  ) {
    throw new JudgePanelDomainError(
      'El identificador de ronda es inválido. Use letras, números, punto, guion, dos puntos o guion bajo (máx. 128).'
    );
  }
  if (!Array.isArray(state.rounds)) {
    state.rounds = [];
  }

  if (state.rounds.some((r) => r.id === roundId)) {
    throw new JudgePanelDomainError(`Ya existe una ronda con el ID "${roundId}".`);
  }

  // Resolver reglas y categorías
  const categories = (state as any).categories || [];
  let categoryId = payload.categoryId;
  let owningCategoryId: string | undefined;
  let owningCategory: any;
  let modality: any;
  for (const c of categories) {
    const m = (c.modalities || []).find((mod: any) => mod.id === payload.modalityId);
    if (m) {
      modality = m;
      owningCategory = c;
      owningCategoryId = c.id;
      if (!categoryId) categoryId = c.id;
      break;
    }
  }

  if (!modality) {
    throw new JudgePanelDomainError(`La modalidad "${payload.modalityId}" no existe.`);
  }

  /*
   * Una categoría declarada que no contiene la modalidad deja una ronda
   * inutilizable: la comprobación de alcance rechaza a todos los participantes
   * reales (su categoría es otra) y `updateRound` no permite corregir `categoryId`.
   */
  if (payload.categoryId && owningCategoryId && payload.categoryId !== owningCategoryId) {
    throw new JudgePanelDomainError(
      `La modalidad "${payload.modalityId}" pertenece a la categoría "${owningCategoryId}", no a "${payload.categoryId}".`
    );
  }

  // Validar y preparar panel de jurados
  let initialAssigned = Array.isArray(payload.judgePanel?.assignedJudgeIds)
    ? payload.judgePanel.assignedJudgeIds
    : Array.isArray(modality.assignedJudgeIds)
    ? modality.assignedJudgeIds
    : [];

  const initialQuorum: QuorumRequirement =
    payload.judgePanel?.quorum || {
      mode: 'minimum_count',
      minJudgeCount: initialAssigned.length > 0 ? initialAssigned.length : 1,
    };

  const validation = validateJudgePanelPayload(
    {
      assignedJudgeIds: initialAssigned,
      authorizedPenaltyJudgeIds: payload.judgePanel?.authorizedPenaltyJudgeIds,
      headJudgeId: payload.judgePanel?.headJudgeId,
      quorum: initialQuorum,
    },
    state
  );

  /*
   * Los cupos de clasificación se validan al crear la ronda, no solo al declararla
   * lista: un valor inválido (negativo o no entero) desactivaría la cualificación
   * en silencio al construir la regla congelada.
   */
  if (
    payload.qualifyingSlots !== undefined &&
    (!Number.isInteger(payload.qualifyingSlots) || payload.qualifyingSlots < 0)
  ) {
    throw new JudgePanelDomainError(
      'Los cupos de clasificación deben ser un número entero mayor o igual a 0.'
    );
  }

  const newRound: Round = {
    id: roundId,
    categoryId,
    modalityId: payload.modalityId,
    name: payload.name.trim(),
    type: payload.type || modality.roundType || 'final',
    sequenceOrder: payload.sequenceOrder ?? (state.rounds.length + 1),
    status: 'draft',
    /*
     * Step 3G (ADR-3G-011): versión resuelta y VALIDADA, no el valor crudo del
     * payload. Una versión inexistente o en `draft`/`archived` ya habría lanzado
     * aquí; nunca llega al snapshot una referencia no reproducible.
     */
    rulesetVersionId: resolveRoundRulesetVersionId(
      payload.rulesetVersionId,
      owningCategory,
      state
    ),
    rubricVersionId: payload.rubricVersionId,
    qualifyingSlots: payload.qualifyingSlots,
    /** Token de concurrencia de la ronda (Step 3F, D7). */
    version: 0,
    metadata: payload.metadata ? JSON.parse(JSON.stringify(payload.metadata)) : undefined,
    isPanelLocked: false,
    judgePanel: {
      roundId,
      assignedJudgeIds: validation.deduplicatedJudges,
      authorizedPenaltyJudgeIds: validation.deduplicatedPenaltyJudges,
      headJudgeId: payload.judgePanel?.headJudgeId,
      quorum: initialQuorum,
    },
  };

  state.rounds.push(newRound);
  bumpVersion(state);
  appendAudit(state, actor, 'round_created', `Ronda "${newRound.name}" creada para modalidad "${modality.name}".`, {
    roundId,
    newValue: newRound,
  });

  return newRound;
}

/**
 * Actualiza los metadatos de una ronda existente respetando la matriz de
 * mutabilidad por estado (Step 3F, D6/ADR-3F-006).
 *
 * | Campo                  | DRAFT | READY | OPEN | SCORING | DELIBERATING | CLOSED | PUBLISHED |
 * |------------------------|-------|-------|------|---------|---------------|--------|-----------|
 * | name / horarios        |  ✏️    |  ✏️    |  ✏️  |   ✏️     |      ✏️       |   🔒   |    🔒      |
 * | sequenceOrder          |  ✏️    |  ✏️    |  🔒  |   🔒     |      🔒       |   🔒   |    🔒      |
 * | qualifyingSlots        |  ✏️    |  ✏️    |  🔒  |   🔒     |      🔒       |   🔒   |    🔒      |
 * | metadata               |  ✏️    |  ✏️    |  🔒  |   🔒     |      🔒       |   🔒   |    🔒      |
 */
export function updateRound(
  roundId: string,
  payload: UpdateRoundPayload,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): Round {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  if (round.status === 'closed' || round.status === 'published') {
    throw new JudgePanelImmutabilityError(`No se puede modificar una ronda en estado "${round.status}".`);
  }

  assertRoundVersion(round, options, state, actor);

  const previousValue = JSON.parse(JSON.stringify(round));

  /*
   * `qualifyingSlots` decide quién avanza → afecta los resultados oficiales → es
   * INMUTABLE desde OPEN (ADR-3F-006). `sequenceOrder` altera el orden de
   * exposición de los resultados → también inmutable desde OPEN. `name` y los
   * horarios no alteran la matemática: siguen editables hasta CLOSED.
   */
  const configLocked = !CONFIG_EDITABLE_STATUSES.includes(round.status);

  if (payload.sequenceOrder !== undefined) {
    if (configLocked) {
      throw new JudgePanelImmutabilityError(
        `No se puede modificar el orden de la ronda "${round.name}" porque se encuentra en estado "${round.status}". El orden de exposición se congela al abrir la ronda.`
      );
    }
    round.sequenceOrder = payload.sequenceOrder;
  }

  if (payload.qualifyingSlots !== undefined) {
    if (configLocked) {
      throw new JudgePanelImmutabilityError(
        `No se puede modificar los cupos de clasificación de la ronda "${round.name}" porque se encuentra en estado "${round.status}". Los cupos se congelan al abrir la ronda.`
      );
    }
    if (
      typeof payload.qualifyingSlots !== 'number' ||
      !Number.isInteger(payload.qualifyingSlots) ||
      payload.qualifyingSlots < 0
    ) {
      throw new JudgePanelDomainError(
        'Los cupos de clasificación deben ser un número entero mayor o igual a 0.'
      );
    }
    round.qualifyingSlots = payload.qualifyingSlots;
  }

  if (payload.metadata !== undefined) {
    if (configLocked) {
      throw new JudgePanelImmutabilityError(
        `No se pueden modificar los metadatos de la ronda "${round.name}" porque se encuentra en estado "${round.status}".`
      );
    }
    if (
      !payload.metadata ||
      typeof payload.metadata !== 'object' ||
      Array.isArray(payload.metadata)
    ) {
      throw new JudgePanelDomainError('Los metadatos de la ronda deben ser un objeto plano.');
    }
    round.metadata = JSON.parse(JSON.stringify(payload.metadata));
  }

  if (payload.name !== undefined && payload.name.trim()) {
    round.name = payload.name.trim();
  }
  if (payload.scheduledStartTime !== undefined) {
    round.scheduledStartTime = payload.scheduledStartTime;
  }
  if (payload.actualStartTime !== undefined) {
    round.actualStartTime = payload.actualStartTime;
  }

  bumpRoundVersion(round);
  bumpVersion(state);
  appendAudit(state, actor, 'round_updated', `Ronda "${round.name}" actualizada.`, {
    roundId: round.id,
    previousValue,
    newValue: round,
  });

  return round;
}

/**
 * Elimina una ronda si se encuentra en estado draft y no posee calificaciones ni snapshot.
 */
export function deleteRound(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): { deletedId: string } {
  const roundIndex = (state.rounds || []).findIndex((r) => r.id === roundId);
  if (roundIndex < 0) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  const round = state.rounds![roundIndex];
  if (round.status !== 'draft' && round.status !== 'ready') {
    throw new JudgePanelImmutabilityError(
      `No se puede eliminar la ronda "${round.name}" porque se encuentra en estado "${round.status}". Solo se pueden eliminar rondas en estado "draft" o "ready".`
    );
  }

  assertRoundVersion(round, options, state, actor);

  if (round.snapshot || (state.roundSnapshots && state.roundSnapshots[round.id])) {
    throw new JudgePanelImmutabilityError(
      `No se puede eliminar la ronda "${round.name}" porque posee un snapshot histórico inmutable.`
    );
  }

  const scores = (state as any).scores || [];
  /*
   * Step 3G, ADR-3G-007: la pertenencia se resuelve por `isScoreInRound` (la
   * MISMA regla que usa el cálculo de resultados), no por igualdad ingenua de
   * `roundId`. Las notas legacy sin `roundId` pertenecen a la ronda legacy por
   * defecto de su modalidad; borrarla las dejaría sin contexto histórico.
   *
   * El participante es obligatorio: sin él, una nota legacy de OTRA modalidad
   * bloquearía rondas modernas.
   */
  const blocking = scores.filter((s: any) => {
    const participant = (state.dancers || []).find((d: any) => d.id === s.dancerId);
    if (!participant) {
      // Nota huérfana: sin participante no hay contexto verificable. Se trata
      // como bloqueante salvo que declare explícitamente otra ronda.
      return !s.roundId || s.roundId === round.id;
    }
    return isScoreInRound(s, round, state.rounds, participant);
  }) as any[];

  if (blocking.length > 0) {
    throw new RoundContentConflictError(
      `No se puede eliminar la ronda "${round.name}" porque tiene ${blocking.length} calificaciones que le pertenecen.`,
      {
        scope: 'round_content',
        roundId: round.id,
        blockingScoreCount: blocking.length,
        blockingScoreIds: blocking.map((s: any) => s.id),
        resolution: 'isScoreInRound',
      }
    );
  }

  const legacyNotesInModality = scores.filter((s: any) => {
    if (s.roundId) return false;
    const participant = (state.dancers || []).find((d: any) => d.id === s.dancerId);
    return !participant || participant.modalityId === round.modalityId;
  }).length;

  state.rounds!.splice(roundIndex, 1);
  bumpVersion(state);
  appendAudit(state, actor, 'round_deleted', `Ronda "${round.name}" eliminada.`, {
    roundId,
    previousValue: {
      round,
      blockingNotes: 0,
      legacyNotesInModality,
      resolution: 'isScoreInRound',
    },
  });

  return { deletedId: roundId };
}

/**
 * Actualiza la asignación de jurados y quórum en una ronda.
 * Falla con 409 Conflict si la ronda o el panel ya están congelados.
 */
export function updateJudgePanel(
  roundId: string,
  payload: UpdateJudgePanelPayload,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): RoundJudgePanel {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  const lockCheck = isRoundPanelLocked(round, state);
  if (lockCheck.locked) {
    throw new JudgePanelImmutabilityError(
      lockCheck.reason || 'El panel de jurados es inmutable y no puede modificarse.'
    );
  }

  assertRoundVersion(round, options, state, actor);

  const previousPanel = JSON.parse(JSON.stringify(round.judgePanel));
  const validation = validateJudgePanelPayload(payload, state);

  /*
   * Validar ANTES de mutar. Reducir el panel sin tocar el quórum dejaba una
   * configuración imposible (p. ej. 2 jueces con mínimo 3): se guardaba con 200,
   * y a partir de ahí `evaluateRoundQuorum` lanzaba `ConfigurationError`, el panel
   * ya estaba bloqueado y la ronda no podía cerrarse nunca. Comprobar el quórum
   * efectivo contra el panel efectivo evita además dejar el estado a medio mutar
   * cuando la validación falla.
   */
  const nextAssignedJudgeIds =
    payload.assignedJudgeIds !== undefined
      ? validation.deduplicatedJudges
      : round.judgePanel.assignedJudgeIds;
  const nextQuorum = payload.quorum !== undefined ? payload.quorum : round.judgePanel.quorum;
  validateQuorumRequirement(nextQuorum, nextAssignedJudgeIds.length);

  if (payload.assignedJudgeIds !== undefined) {
    round.judgePanel.assignedJudgeIds = nextAssignedJudgeIds;
  }
  if (payload.authorizedPenaltyJudgeIds !== undefined) {
    round.judgePanel.authorizedPenaltyJudgeIds = validation.deduplicatedPenaltyJudges;
  }
  if (payload.headJudgeId !== undefined) {
    round.judgePanel.headJudgeId = payload.headJudgeId || undefined;
  }
  if (payload.quorum !== undefined) {
    round.judgePanel.quorum = payload.quorum;
  }

  bumpRoundVersion(round);
  bumpVersion(state);
  appendAudit(
    state,
    actor,
    'judge_panel_updated',
    `Panel de jurados actualizado para la ronda "${round.name}" (${round.judgePanel.assignedJudgeIds.length} jueces asignados).`,
    {
      roundId: round.id,
      previousValue: previousPanel,
      newValue: round.judgePanel,
    }
  );

  return round.judgePanel;
}

/**
 * Bloquea explícitamente el panel de jurados antes de iniciar la ronda.
 *
 * Step 3F (ADR-3F-006): el bloqueo solo es legal mientras la ronda NO se ha
 * abierto. Antes no tenía guard y podía dejar una ronda publicada con el panel
 * "cambiado" sin historia.
 */
export function lockJudgePanel(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): RoundJudgePanel {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  if (!CONFIG_EDITABLE_STATUSES.includes(round.status)) {
    throw new JudgePanelImmutabilityError(
      `No se puede bloquear el panel de jurados de la ronda "${round.name}" porque se encuentra en estado "${round.status}". El panel se congela automáticamente al abrir la ronda.`
    );
  }

  assertRoundVersion(round, options, state, actor);

  round.isPanelLocked = true;
  bumpRoundVersion(round);
  bumpVersion(state);
  appendAudit(
    state,
    actor,
    'judge_panel_locked',
    `Panel de jurados congelado/bloqueado explícitamente para la ronda "${round.name}".`,
    { roundId: round.id, newValue: round.judgePanel }
  );

  return round.judgePanel;
}

/**
 * Actualiza la regla de quórum de una ronda abierta a configuración.
 */
export function updateQuorumRequirement(
  roundId: string,
  payload: UpdateQuorumPayload,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): QuorumRequirement {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  const lockCheck = isRoundPanelLocked(round, state);
  if (lockCheck.locked) {
    throw new JudgePanelImmutabilityError(
      lockCheck.reason || 'No se puede modificar el quórum porque el panel de la ronda está congelado.'
    );
  }

  assertRoundVersion(round, options, state, actor);

  validateQuorumRequirement(payload.quorum, round.judgePanel.assignedJudgeIds.length);
  const previousQuorum = JSON.parse(JSON.stringify(round.judgePanel.quorum));
  round.judgePanel.quorum = payload.quorum;

  bumpRoundVersion(round);
  bumpVersion(state);
  appendAudit(
    state,
    actor,
    'quorum_updated',
    `Regla de quórum actualizada a modo "${payload.quorum.mode}" para ronda "${round.name}".`,
    {
      roundId: round.id,
      previousValue: previousQuorum,
      newValue: payload.quorum,
    }
  );

  return round.judgePanel.quorum;
}

/**
 * Inicia/abre formalmente una ronda para calificación:
 * - Congela el panel (`isPanelLocked = true`).
 * - Transiciona el estado a `open` (o `scoring`).
 * - Captura y persiste el `RoundSnapshot` profundo e inmutable.
 */
export function openRound(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): { round: Round; snapshot: RoundSnapshot } {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  if (round.status === 'closed' || round.status === 'published') {
    throw new JudgePanelImmutabilityError(`La ronda ya se encuentra en estado "${round.status}".`);
  }

  /*
   * Una ronda puede abrirse desde DRAFT (camino directo, permitido también para las
   * rondas legacy que C6 prohíbe auto-promover en carga) o desde READY, que es el
   * camino recomendado: READY declara que la configuración pasó la validación.
   */
  if (round.status !== 'draft' && round.status !== 'ready' && round.status !== 'open') {
    throw new JudgePanelImmutabilityError(
      `No se puede abrir una ronda en estado "${round.status}".`
    );
  }

  assertRoundVersion(round, options, state, actor);

  /*
   * Abrir no es idempotente: captura el snapshot histórico. Un segundo POST (doble
   * clic, reintento tras timeout, cliente offline) re-capturaba la rúbrica viva y
   * mutaba en silencio el snapshot que se supone inmutable. Si ya hay snapshot, la
   * ronda ya está abierta.
   */
  if (round.snapshot || state.roundSnapshots?.[round.id]) {
    throw new JudgePanelImmutabilityError(
      'La ronda ya fue abierta y su snapshot histórico no puede recapturarse.'
    );
  }

  /*
   * C2 (compatibility): la ronda sintética legacy puede nacer con panel vacío porque
   * su autoridad cae al panel de la modalidad. Para que esa ronda sea ABIERTE
   * (y por tanto publicable) se adopta el panel de la modalidad en el momento de
   * abrir, que es justo lo que quedaría congelado en el snapshot. Sin esta
   * adopción, marcar la ronda como lista la dejaba en un limbo: ni calificable ni
   * abrible.
   */
  if (!round.judgePanel || !Array.isArray(round.judgePanel.assignedJudgeIds) || round.judgePanel.assignedJudgeIds.length === 0) {
    const isLegacy = isLegacyDefaultRound(round, state.rounds);
    const categories = state.categories || [];
    let modalityPanel: string[] = [];
    for (const category of categories) {
      const modality = (category.modalities || []).find((m: any) => m.id === round.modalityId);
      if (modality && Array.isArray(modality.assignedJudgeIds)) {
        modalityPanel = [...modality.assignedJudgeIds];
        break;
      }
    }
    if (!isLegacy || modalityPanel.length === 0) {
      throw new JudgePanelDomainError('No se puede abrir una ronda sin al menos un juez formalmente asignado.');
    }
    const validation = validateJudgePanelPayload({ assignedJudgeIds: modalityPanel }, state);
    round.judgePanel = {
      ...round.judgePanel,
      assignedJudgeIds: validation.deduplicatedJudges,
    };
    if (round.judgePanel.quorum.mode === 'minimum_count') {
      round.judgePanel.quorum = {
        mode: 'minimum_count',
        minJudgeCount: Math.min(
          round.judgePanel.quorum.minJudgeCount,
          validation.deduplicatedJudges.length
        ),
      };
    }
  }

  /*
   * Congelar un panel con un quórum incompatible produce una ronda que jamás
   * podrá cerrarse (el panel ya no se puede editar). Se rechaza antes de abrir.
   */
  validateQuorumRequirement(round.judgePanel.quorum, round.judgePanel.assignedJudgeIds.length);

  round.isPanelLocked = true;
  const previousStatus = round.status;
  round.actualStartTime = round.actualStartTime || new Date().toISOString();

  // Capturar snapshot inmutable profundo
  const snapshot = createRoundSnapshot(round, state);
  round.snapshot = snapshot;

  if (!state.roundSnapshots) {
    state.roundSnapshots = {};
  }
  state.roundSnapshots[round.id] = snapshot;

  /* La transición emite `round_status_changed` con el estado anterior y el nuevo. */
  setRoundStatus(
    round,
    'open',
    state,
    actor,
    `Ronda "${round.name}" cambió de estado "${previousStatus}" a "open".`
  );
  bumpVersion(state);
  appendAudit(
    state,
    actor,
    'round_opened',
    `Ronda "${round.name}" abierta formalmente. Panel de ${round.judgePanel.assignedJudgeIds.length} jueces y configuración de resultados congelados en snapshot inmutable.`,
    {
      roundId: round.id,
      previousValue: { status: previousStatus },
      newValue: { status: 'open', snapshotCapturedAt: snapshot.capturedAt },
    }
  );
  appendAudit(
    state,
    actor,
    'judge_panel_locked',
    `Panel de jurados congelado al abrir la ronda "${round.name}".`,
    { roundId: round.id, newValue: snapshot.judgePanel }
  );

  return { round, snapshot };
}

/**
 * Resuelve la categoría y la modalidad propietaria de una ronda.
 */
function resolveRoundCategoryAndModality(
  round: Round,
  state: AppDatabaseState
): { category?: any; modality?: any } {
  const categories = state.categories || [];
  for (const category of categories) {
    const modality = (category.modalities || []).find((m: any) => m.id === round.modalityId);
    if (modality) {
      return { category, modality };
    }
  }
  return {};
}

/**
 * Claves con las que puede estar almacenada la resolución de una ronda.
 * Ronda moderna → id canónico; ronda legacy → `${cat}_${mod}` (y su `legacyRoundKey`).
 */
function tieResolutionLookupKeys(round: Round): string[] {
  const keys: string[] = [];
  if (round.id) keys.push(round.id);
  if (round.categoryId) keys.push(`${round.categoryId}_${round.modalityId}`);
  if (round.legacyRoundKey && !keys.includes(round.legacyRoundKey)) keys.push(round.legacyRoundKey);
  return keys;
}

/**
 * Resolución almacenada de una ronda, normalizada (fail-closed).
 * Nunca devuelve registros malformados: si no es un objeto válido, se ignora.
 */
export function getTieResolutionRecord(
  round: Round,
  state: AppDatabaseState
): TieResolutionRecord | undefined {
  for (const key of tieResolutionLookupKeys(round)) {
    const normalized = normalizeTieResolutionRecord(state.tieResolutions?.[key]);
    if (normalized) return normalized as TieResolutionRecord;
  }
  return undefined;
}

/**
 * PROYECCIÓN MATERIAL del resultado de la ronda (Step 3I, §13).
 *
 * Se calcula SIEMPRE sin aplicar la resolución humana (invariante anti-recursión,
 * §18.1 / ADR-3I-006): describe el insumo que el jurado vio antes de decidir.
 * Es el ÚNICO origen de la firma que se guarda al registrar y se compara al finalizar.
 */
export function computeRoundMaterialProjection(
  round: Round,
  state: AppDatabaseState
): MaterialProjection | undefined {
  const { category, modality } = resolveRoundCategoryAndModality(round, state);
  if (!category || !modality) return undefined;

  const snapshot = round.snapshot || state.roundSnapshots?.[round.id];
  const effectivePanel = resolveEffectiveRoundPanel(round.id, state).panel.assignedJudgeIds;
  const frozenPanel = snapshot?.judgePanel?.assignedJudgeIds;
  const judgePanel = Array.isArray(frozenPanel) && frozenPanel.length > 0 ? frozenPanel : effectivePanel;

  const results = calculateRoundResults({
    category,
    modality,
    dancers: state.dancers || [],
    scores: state.scores || [],
    competition: state.competition,
    judgePanel,
    roundId: round.id,
    roundType: round.type,
    options: {
      // Nunca la resolución: la firma no puede depender de su propio efecto.
      applyTieResolution: false,
      includeLegacyUnscopedScores: isLegacyDefaultRound(round, state.rounds),
    },
    additionalMedalists:
      snapshot?.additionalMedalists ?? modality?.additionalMedalists ?? category?.additionalMedalists ?? 0,
  });

  const qualifyingSlots = resolveQualifyingSlots(round, snapshot);
  const qualification = computeQualification({ round, snapshot, results, qualifyingSlots });
  const slotsApplied = qualification.configured ? qualification.qualifyingSlots : null;
  const rankCeiling = Math.max(
    results.lastAwardedRank,
    typeof slotsApplied === 'number' ? slotsApplied : 0
  );

  return buildMaterialProjection({
    roundId: round.id,
    snapshotRef: snapshot ? `${round.id}@${snapshot.capturedAt}` : null,
    results,
    qualification: {
      slots: slotsApplied,
      qualifiedParticipantIds: (qualification.assignments || [])
        .filter((assignment) => assignment.isQualified)
        .map((assignment) => assignment.dancerId),
      tieAtCut: qualification.tieAtCut === true,
      assignmentRanks: (qualification.assignments || [])
        .filter((assignment) => assignment.rank > 0 && assignment.rank <= rankCeiling)
        .map((assignment) => ({ participantId: assignment.dancerId, rank: assignment.rank })),
    },
  });
}

/**
 * Validez de la resolución almacenada contra el resultado VIGENTE (Step 3I, §14/§18).
 */
export function evaluateRoundTieResolutionValidity(
  round: Round,
  state: AppDatabaseState
): { projection?: MaterialProjection; record?: TieResolutionRecord; validity: TieResolutionValidity } {
  const projection = computeRoundMaterialProjection(round, state);
  const record = getTieResolutionRecord(round, state);
  const validity = evaluateTieResolutionValidity({
    record,
    projection,
    publicationHistory: round.publicationHistory,
  });
  return { projection, record, validity };
}

/**
 * Calcula los resultados CANÓNICOS de una ronda usando la configuración congelada.
 *
 * Es el mismo camino que consume la resolución de empate (Step 3E): el panel
 * congelado del snapshot manda y las notas se filtran por ronda. No reimplementa
 * el ranking: `calculateRoundResults()` sigue siendo la única autoridad (AC-03).
 *
 * Step 3I (AC-3I-05/07): la resolución se aplica SÓLO si autoriza el resultado
 * vigente. Una resolución obsoleta no puede reescribir el ranking actual.
 */
export function computeRoundCanonicalResults(
  round: Round,
  state: AppDatabaseState
): RoundResultsSummary | undefined {
  const { category, modality } = resolveRoundCategoryAndModality(round, state);
  if (!category || !modality) return undefined;

  const snapshot = round.snapshot || state.roundSnapshots?.[round.id];
  const effectivePanel = resolveEffectiveRoundPanel(round.id, state).panel.assignedJudgeIds;
  const frozenPanel = snapshot?.judgePanel?.assignedJudgeIds;
  const judgePanel = Array.isArray(frozenPanel) && frozenPanel.length > 0 ? frozenPanel : effectivePanel;

  let tieResolution: TieResolutionRecord | undefined;
  const storedRecord = getTieResolutionRecord(round, state);
  if (storedRecord) {
    const projection = computeRoundMaterialProjection(round, state);
    const validity = evaluateTieResolutionValidity({
      record: storedRecord,
      projection,
      publicationHistory: round.publicationHistory,
    });
    if (validity.valid) tieResolution = storedRecord;
  }

  return calculateRoundResults({
    category,
    modality,
    dancers: state.dancers || [],
    scores: state.scores || [],
    competition: state.competition,
    judgePanel,
    roundId: round.id,
    roundType: round.type,
    tieResolution,
    options: {
      applyTieResolution: true,
      includeLegacyUnscopedScores: isLegacyDefaultRound(round, state.rounds),
    },
    additionalMedalists:
      snapshot?.additionalMedalists ?? modality?.additionalMedalists ?? category?.additionalMedalists ?? 0,
  });
}

/**
 * Deriva (sin persistir) la cualificación vigente de una ronda (Step 3F, D2).
 *
 * La lectura NO congela ni audita: el congelado ocurre al publicar. Una ronda
 * ya publicada expone su registro congelado, que es el que manda.
 */
export function deriveRoundQualification(
  round: Round,
  state: AppDatabaseState
): ReturnType<typeof computeQualification> | undefined {
  const snapshot = round.snapshot || state.roundSnapshots?.[round.id];
  const results = computeRoundCanonicalResults(round, state);
  if (!results) return undefined;
  const qualifyingSlots = resolveQualifyingSlots(round, snapshot);
  return computeQualification({ round, snapshot, results, qualifyingSlots });
}

/**
 * Señal de DERIVA de la cualificación (Step 3G, ADR-3G-008 / DEFERRED-3G-01).
 *
 * Compara el CONJUNTO de clasificados del registro congelado con el de la derivación
 * viva. Es una señal de SOLO LECTURA:
 * - no asigna ni modifica `isQualified`;
 * - no muta el registro congelado ni `qualificationHistory`;
 * - no altera resultados publicados;
 * - NO expone `assignments` ni `isQualified` (solo el conjunto de identificadores
 *   que difieren y dos conteos), de modo que no sea una vía de lectura de la
 *   clasificación viva (GATE-C).
 *
 * Un cambio de RANKING sin cambio del conjunto de clasificados NO es deriva.
 */
export function computeQualificationDrift(
  roundId: string,
  state: AppDatabaseState
): {
  present: boolean;
  qualifiedCountLive: number;
  qualifiedCountFrozen: number;
  differsAt: string[];
} | undefined {
  const round = getRoundById(roundId, state);
  if (!round) return undefined;

  const frozen = state.qualifications?.[round.id];
  if (!frozen) {
    return {
      present: false,
      qualifiedCountLive: 0,
      qualifiedCountFrozen: 0,
      differsAt: [],
    };
  }

  const derived = deriveRoundQualification(round, state);
  if (!derived) {
    return {
      present: false,
      qualifiedCountLive: 0,
      qualifiedCountFrozen: frozen.qualifiedCount,
      differsAt: [],
    };
  }

  const frozenQualified = new Set(
    (frozen.assignments || []).filter((a) => a.isQualified).map((a) => a.dancerId)
  );
  const liveQualified = new Set(
    (derived.assignments || []).filter((a) => a.isQualified).map((a) => a.dancerId)
  );

  const differsAt = Array.from(
    new Set([...frozenQualified, ...liveQualified].filter((id) => frozenQualified.has(id) !== liveQualified.has(id)))
  ).sort();

  return {
    present: differsAt.length > 0,
    qualifiedCountLive: liveQualified.size,
    qualifiedCountFrozen: frozenQualified.size,
    differsAt,
  };
}

/**
 * Congela la cualificación de una ronda (Step 3F, D2/GATE-C).
 *
 * Se invoca al PUBLICAR la ronda: la decisión de avance queda congelada junto al
 * snapshot, es reproducible y auditable. Si la ronda ya tenía una cualificación
 * (reapertura → republicación), el registro anterior NO se sobrescribe: el nuevo
 * lo referencia en `supersedes`.
 */
export function freezeRoundQualification(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext
): QualificationRecord | undefined {
  const round = getRoundById(roundId, state);
  if (!round) return undefined;

  const snapshot = round.snapshot || state.roundSnapshots?.[round.id];
  const results = computeRoundCanonicalResults(round, state);
  if (!results) return undefined;

  const qualifyingSlots = resolveQualifyingSlots(round, snapshot);
  const computation = computeQualification({ round, snapshot, results, qualifyingSlots });
  const previous = state.qualifications?.[round.id];

  const record = buildQualificationRecord({
    round,
    snapshot,
    computation,
    computedByUserId: actor.userId,
    resultVersionRef: typeof state.version === 'number' ? state.version : 0,
    previous,
  });

  if (!state.qualifications) {
    state.qualifications = {};
  }
  /*
   * Historial append-only: cada registro congelado se conserva. `qualifications`
   * apunta al REGISTRO VIGENTE; el historial conserva todos los anteriores, de modo
   * que una cadena de reaperturas y republicaciones no destruye ninguna decisión
   * de clasificación previa (AC-09).
   */
  if (!state.qualificationHistory) {
    state.qualificationHistory = {};
  }
  if (!Array.isArray(state.qualificationHistory[round.id])) {
    state.qualificationHistory[round.id] = [];
  }
  state.qualificationHistory[round.id].push(record);
  state.qualifications[round.id] = record;

  if (previous) {
    appendAudit(
      state,
      actor,
      'qualification_calculated',
      `Cualificación recalculada de la ronda "${round.name}": ${record.qualifiedCount} clasificados de ${record.qualifyingSlotsAplicado} cupos${record.tieAtCut ? ' (empate en la frontera: avanzan todos los empatados)' : ''}.`,
      {
        roundId: round.id,
        previousValue: {
          computedAt: previous.computedAt,
          qualifiedCount: previous.qualifiedCount,
          tieAtCut: previous.tieAtCut,
        },
        newValue: {
          computedAt: record.computedAt,
          qualifiedCount: record.qualifiedCount,
          tieAtCut: record.tieAtCut,
        },
      }
    );
  }

  appendAudit(
    state,
    actor,
    'qualification_resolved',
    computation.configured
      ? `Cualificación congelada de la ronda "${round.name}": ${computation.qualifiedCount} clasificados de ${computation.qualifyingSlots} cupos${computation.tieAtCut ? ' (empate en la frontera: avanzan todos los empatados)' : ''}.`
      : `Cualificación congelada de la ronda "${round.name}": la ronda no declara cupos de avance.`,
    {
      roundId: round.id,
      previousValue: previous ? { computedAt: previous.computedAt, qualifiedCount: previous.qualifiedCount } : undefined,
      newValue: {
        computedAt: record.computedAt,
        qualifiedCount: record.qualifiedCount,
        qualifyingSlotsAplicado: record.qualifyingSlotsAplicado,
        tieAtCut: record.tieAtCut,
      },
    }
  );

  return record;
}

/**
 * Marca la ronda como READY (Step 3F, D10/ADR-3F-010).
 *
 * READY significa "la configuración pasó la validación requerida". No congela nada:
 * el congelado ocurre al abrir. Es reversible (READY → DRAFT) para reeditar.
 */
export function markRoundReady(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): Round {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  if (round.status !== 'draft') {
    throw new JudgePanelImmutabilityError(
      `Solo una ronda en estado "draft" puede marcarse como "ready" (estado actual: "${round.status}").`
    );
  }

  assertRoundVersion(round, options, state, actor);

  const { category, modality } = resolveRoundCategoryAndModality(round, state);
  if (!modality) {
    throw new JudgePanelDomainError(
      `La modalidad "${round.modalityId}" no existe: la ronda no puede declararse lista.`
    );
  }

  const ownPanel = round.judgePanel?.assignedJudgeIds || [];
  const isLegacy = isLegacyDefaultRound(round, state.rounds);
  const modalityPanel = Array.isArray(modality.assignedJudgeIds) ? modality.assignedJudgeIds : [];

  /*
   * Panel resoluble (ADR-3F-010 (i)). Una ronda legacy con panel vacío es válida:
   * su autoridad cae al panel de la modalidad (C2). Una ronda moderna sin panel no
   * tiene autoridad de calificación y no puede declararse lista.
   */
  if (ownPanel.length === 0 && !(isLegacy && modalityPanel.length > 0)) {
    throw new JudgePanelDomainError(
      `La ronda "${round.name}" no tiene panel de jueces asignado: asigna al menos un juez antes de declararla lista.`
    );
  }

  const panelSize = ownPanel.length > 0 ? ownPanel.length : modalityPanel.length;
  validateQuorumRequirement(round.judgePanel.quorum, panelSize);

  const criteria = state.criteria || [];
  const rubrics = state.rubrics || [];
  if (criteria.length === 0 && rubrics.length === 0) {
    throw new JudgePanelDomainError(
      `La ronda "${round.name}" no puede declararse lista: no hay criterios de evaluación configurados.`
    );
  }

  if (
    round.qualifyingSlots !== undefined &&
    (!Number.isInteger(round.qualifyingSlots) || round.qualifyingSlots < 0)
  ) {
    throw new JudgePanelDomainError(
      'Los cupos de clasificación deben ser un número entero mayor o igual a 0.'
    );
  }

  setRoundStatus(
    round,
    'ready',
    state,
    actor,
    `Ronda "${round.name}" declarada lista: configuración validada (${panelSize} Panel(es) de jurados, cuórum "${round.judgePanel.quorum.mode}").`
  );
  bumpVersion(state);

  return round;
}

/**
 * Devuelve la ronda a DRAFT para reeditar su configuración (Step 3F, D10).
 */
export function markRoundDraft(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): Round {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }
  if (round.status !== 'ready') {
    throw new JudgePanelImmutabilityError(
      `Solo una ronda en estado "ready" puede volver a "draft" (estado actual: "${round.status}").`
    );
  }
  assertRoundVersion(round, options, state, actor);
  setRoundStatus(round, 'draft', state, actor, `Ronda "${round.name}" reabierta para edición de configuración.`);
  bumpVersion(state);
  return round;
}

/**
 * OPEN → SCORING (Step 3F, D10/ADR-3F-010 (iii)).
 *
 * El gatillo es observable y no inventa regla nueva: la PRIMERA nota aceptada de
 * la ronda. Si la ronda ya está en `scoring`, la operación es idempotente.
 */
export function beginScoring(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext
): Round {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }
  if (round.status !== 'open') {
    return round;
  }
  setRoundStatus(
    round,
    'scoring',
    state,
    actor,
    `Ronda "${round.name}" pasó a "scoring": se registró la primera calificación.`
  );
  bumpVersion(state);
  return round;
}

/**
 * Entra en DELIBERATING (Step 3F, D10/ADR-3F-010 (iv)).
 *
 * La deliberación humana se requiere cuando la ronda tiene un empate que exige
 * decisión. El sistema NO resuelve el empate: solo lo registra y bloquea el
 * cierre hasta que exista una resolución humana.
 */
export function enterDeliberation(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext
): Round {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }
  if (round.status === 'deliberating') {
    return round;
  }
  if (round.status !== 'open' && round.status !== 'scoring') {
    throw new JudgePanelImmutabilityError(
      `No se puede deliberation la ronda "${round.name}" porque se encuentra en estado "${round.status}".`
    );
  }
  setRoundStatus(
    round,
    'deliberating',
    state,
    actor,
    `Ronda "${round.name}" entra en deliberación: hay un empate que requiere decisión humana.`
  );
  appendAudit(
    state,
    actor,
    'round_deliberation_entered',
    `Deliberación abierta para la ronda "${round.name}". El cierre queda pendiente de resolución humana.`,
    { roundId: round.id, newValue: { status: 'deliberating' } }
  );
  bumpVersion(state);
  return round;
}

/**
 * Sale de DELIBERATING (Step 3F, D10): la resolución humana quedó registrada.
 */
export function exitDeliberation(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext
): Round {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }
  if (round.status !== 'deliberating') {
    return round;
  }
  setRoundStatus(
    round,
    'scoring',
    state,
    actor,
    `Ronda "${round.name}" sale de deliberación: la resolución humana quedó registrada.`
  );
  appendAudit(
    state,
    actor,
    'round_deliberation_exited',
    `Deliberación cerrada para la ronda "${round.name}".`,
    { roundId: round.id, newValue: { status: 'scoring' } }
  );
  bumpVersion(state);

  /*
   * CUALIFICACIÓN (Step 3F, §7.1): al salir de la deliberación de una ronda que
   * YA tenía una cualificación congelada (es decir, una ronda reabierta) se
   * recalcula y se congela el nuevo registro, que referencia al anterior en
   * `supersedes`. La publicación anterior queda trazable.
   */
  if (state.qualifications?.[round.id]) {
    freezeRoundQualification(round.id, state, actor);
  }

  return round;
}

/**
 * ¿Requiere la ronda deliberación humana antes de cerrarse?
 *
 * Regla (ADR-3F-010): hay empate que requiere debate (`hasDebateTies`) y todavía
 * no existe resolución humana registrada. Las rondas heredadas con empates
 * históricos sin resolver se grandfatheran: no se bloquea su cierre retroactivo.
 */
export function evaluateRoundDeliberationRequirement(
  round: Round,
  state: AppDatabaseState
): {
  required: boolean;
  hasDebateTies: boolean;
  /** Compatibilidad 3F: `true` cuando la resolución almacenada autoriza el resultado vigente. */
  resolved: boolean;
  resolutionRecorded: boolean;
  resolutionStatus: string;
  resolutionValid: boolean;
  resolutionReason?: TieResolutionRejectionReason;
  grandfathered: boolean;
} {
  /*
   * Step 3I (AC-3I-05/06): la EXISTENCIA de una resolución ya no equivale a
   * deliberación cumplida. Sólo una resolución ACTIVA y válida para el resultado
   * vigente satisface el requisito. La proyección se calcula sin aplicar la
   * resolución, así que no hay circularidad.
   */
  const { projection, validity } = evaluateRoundTieResolutionValidity(round, state);
  const hasDebateTies = (projection?.debateTieGroups.length ?? 0) > 0;

  /*
   * F-09 (Step 3I, §19 L1): el indulto legacy se acota a rondas heredadas que
   * NUNCA fueron abiertas ni reabiertas bajo el ciclo moderno. Antes bastaba con ser
   * la ronda sintética legacy, de modo que abrir o reabrir una de esas rondas seguía
   * silenciando los empates NUEVOS.
   */
  const grandfathered =
    isLegacyDefaultRound(round, state.rounds) &&
    !round.snapshot &&
    !state.roundSnapshots?.[round.id] &&
    (round.publicationHistory?.length ?? 0) === 0;

  const resolutionValid = validity.valid === true;

  /*
   * Estado publicado al cliente (§17): distingue el registro vigente-pero-obsoleto
   * (`stale`) de un terminal, y las dos variantes legacy. Sin esto, un consumidor que
   * confíe en `resolutionStatus` clasificaría como `active` algo que ya no autoriza.
   */
  let resolutionStatus: string = String(validity.status);
  if (validity.mode === 'legacy') {
    resolutionStatus = resolutionValid ? 'legacy_valid' : 'legacy_stale';
  } else if (validity.recorded && !resolutionValid && validity.status === 'active') {
    resolutionStatus = 'stale';
  }

  return {
    required: hasDebateTies && !resolutionValid && !grandfathered,
    hasDebateTies,
    resolved: resolutionValid,
    resolutionRecorded: validity.recorded,
    resolutionStatus,
    resolutionValid,
    resolutionReason: validity.reason,
    grandfathered,
  };
}

/**
 * Evalúa el quórum actual de la ronda consultando calificaciones válidas registradas en el servidor.
 * Cuenta únicamente jueces distintos que forman parte del panel asignado y emitieron notas confirmadas.
 */
export function evaluateRoundQuorumStatus(
  roundIdOrModalityId: string,
  state: AppDatabaseState
): QuorumEvaluationResult & { roundStatus: RoundStatus; isPanelLocked: boolean; roundId: string } {
  const resolved = resolveEffectiveRoundPanel(roundIdOrModalityId, state);
  const panel = resolved.panel;
  const round = resolved.round;

  const scores = (state as any).scores || [];

  /*
   * Obtener IDs únicos de jueces que emitieron calificación confirmada para ESTA ronda.
   *
   * La ausencia (`didNotShow`) se contaba antes sin mirar la ronda ni la modalidad:
   * un juez que reportaba la inasistencia de un participante de otra modalidad
   * satisfacía el quórum de cualquier ronda donde estuviera asignado. Ahora toda
   * nota, incluida la ausencia, pasa por el mismo filtro de alcance.
   *
   * Cuando la nota declara `roundId`, ese dato manda: una nota de la ronda 1 no
   * cuenta para la ronda 2 de la misma modalidad. Las notas legacy (sin `roundId`)
   * siguen resolviéndose por modalidad del participante.
   */
  const evaluatedJudgeSet = new Set<string>();
  for (const s of scores) {
    if (!s.confirmed && s.confirmed !== undefined) continue;
    if (!s.judgeId) continue;

    /*
     * Step 3E-FIX (B1/B2): la pertenencia se decide en roundScope. Una nota sin
     * `roundId` ya no cuenta en TODAS las rondas de la modalidad: solo en la ronda
     * legacy por defecto. Sin este filtro una nota histórica (o una ausencia)
     * satisfacía el quórum de preliminar, semifinal y final a la vez.
     */
    const participant = state.dancers?.find((dancer) => dancer.id === s.dancerId);
    const matchesRound = isScoreInRound(s, round, state.rounds, participant);
    if (matchesRound) {
      evaluatedJudgeSet.add(s.judgeId);
    }
  }

  const distinctEvaluators = Array.from(evaluatedJudgeSet);
  const quorumResult = evaluateRoundQuorum(panel, distinctEvaluators);

  return {
    ...quorumResult,
    roundId: panel.roundId,
    roundStatus: round?.status || 'open',
    isPanelLocked: resolved.isLocked,
  };
}

/**
 * Cierra formalmente la ronda tras validar el cumplimiento reglamentario del quórum.
 * Si el quórum no se cumple:
 * - Rechaza el cierre y bloquea la operación arrojando QuorumNotSatisfiedError.
 * - Salvo que un usuario con rol 'admin' o 'superadmin' solicite explícitamente `forceClose: true` con justificación.
 */
export function closeRound(
  roundId: string,
  payload: CloseRoundPayload = {},
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): { round: Round; quorumResult: QuorumEvaluationResult; overridden: boolean; deliberationOverridden: boolean } {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  if (round.status === 'closed' || round.status === 'published') {
    throw new JudgePanelImmutabilityError(`La ronda ya fue cerrada previamente (estado: "${round.status}").`);
  }

  /*
   * Cerrar una ronda que nunca se abrió permitía saltarse el ciclo de vida y
   * publicar sin `RoundSnapshot`: el panel, la rúbrica y la escala históricos no
   * quedaban congelados. La apertura es la que captura el snapshot; sin ella no
   * hay resultados oficializables.
   */
  if (round.status === 'draft' || round.status === 'ready') {
    throw new JudgePanelImmutabilityError(
      `No se puede cerrar una ronda que no fue abierta (estado actual: "${round.status}"). Abra la ronda para capturar su configuración histórica.`
    );
  }

  assertRoundVersion(round, options, state, actor);

  const forceRequested = payload.forceClose === true;
  if (forceRequested) {
    if (actor.userRole !== 'admin' && actor.userRole !== 'superadmin') {
      throw new JudgePanelDomainError(
        'Permiso denegado: solo administradores o superadministradores pueden aplicar una dispensa de quórum.',
        403
      );
    }
    if (!payload.overrideReason || payload.overrideReason.trim().length < 10) {
      throw new JudgePanelDomainError(
        'La dispensa de quórum requiere una justificación detallada obligatoria (mínimo 10 caracteres).'
      );
    }
  }

  /*
   * DELIBERACIÓN (Step 3F, D10/ADR-3F-010). Si la ronda tiene un empate que exige
   * debate y no hay resolución humana, el cierre se bloquea: la aplicación
   * registra el empate pero NUNCA decide un ganador. El administrador puede
   * forzar el cierre con `forceClose` + motivo, lo que cierra el ciclo SIN
   * resolver el empate (la regla de corte D3 se aplica igual).
   */
  const deliberation = evaluateRoundDeliberationRequirement(round, state);
  let deliberationOverridden = false;
  if (deliberation.required) {
    if (!forceRequested) {
      throw new RoundDeliberationRequiredError(
        `La ronda "${round.name}" tiene un empate que requiere deliberación humana antes de cerrarse. Registre la resolución del jurado o cierre con dispensa administrativa justificada.`,
        {
          roundId: round.id,
          roundName: round.name,
          hasDebateTies: deliberation.hasDebateTies,
        }
      );
    }
    deliberationOverridden = true;
    appendAudit(
      state,
      actor,
      'round_deliberation_overridden',
      `Cierre de la ronda "${round.name}" con dispensa administrativa sobre un empate sin resolver. El cierre NO determina clasificados. Motivo: ${payload.overrideReason!.trim()}`,
      { roundId: round.id, newValue: deliberation }
    );
  }

  // Recalcular quórum desde el estado autoritativo del servidor
  const quorumStatus = evaluateRoundQuorumStatus(round.id, state);

  if (!quorumStatus.quorumReached) {
    if (forceRequested) {
      const previousStatus = round.status;
      setRoundStatus(
        round,
        'closed',
        state,
        actor,
        `Ronda "${round.name}" cambió de estado "${previousStatus}" a "closed" bajo dispensa administrativa.`
      );
      round.closedAt = new Date().toISOString();
      round.closedByUserId = actor.userId;
      round.isPanelLocked = true;
      round.quorumOverridden = true;
      round.overrideReason = payload.overrideReason!.trim();
      round.overrideByUserId = actor.userId;

      bumpVersion(state);
      appendAudit(
        state,
        actor,
        'quorum_override_requested',
        `Cierre forzado con dispensa de quórum en ronda "${round.name}". Motivo: ${round.overrideReason}`,
        {
          roundId: round.id,
          previousValue: { status: previousStatus },
          newValue: { status: 'closed', quorum: quorumStatus },
        }
      );
      appendAudit(
        state,
        actor,
        'round_closed',
        `Ronda "${round.name}" cerrada formalmente bajo dispensa administrativa.`,
        {
          roundId: round.id,
          previousValue: { status: previousStatus },
          newValue: { status: 'closed', closedAt: round.closedAt, closedByUserId: actor.userId },
        }
      );

      return { round, quorumResult: quorumStatus, overridden: true, deliberationOverridden };
    }

    // Quórum insatisfecho sin override
    appendAudit(
      state,
      actor,
      'round_close_blocked',
      `Intento de cierre bloqueado por falta de quórum en ronda "${round.name}" (${quorumStatus.evaluatedAssignedJudgeCount}/${quorumStatus.assignedJudgeCount} jueces).`,
      { roundId: round.id, newValue: quorumStatus }
    );

    throw new QuorumNotSatisfiedError(
      `No se puede cerrar la ronda: quórum no satisfecho (${quorumStatus.evaluatedAssignedJudgeCount} de ${quorumStatus.assignedJudgeCount} jueces requeridos han calificado).`,
      quorumStatus
    );
  }

  // Quórum satisfecho naturalmente
  const previousStatus = round.status;
  setRoundStatus(
    round,
    'closed',
    state,
    actor,
    `Ronda "${round.name}" cambió de estado "${previousStatus}" a "closed".`
  );
  round.closedAt = new Date().toISOString();
  round.closedByUserId = actor.userId;
  round.isPanelLocked = true;
  round.quorumOverridden = false;

  bumpVersion(state);
  appendAudit(
    state,
    actor,
    'round_quorum_satisfied',
    `Quórum alcanzado exitosamente en ronda "${round.name}" (${quorumStatus.evaluatedAssignedJudgeCount}/${quorumStatus.assignedJudgeCount} jueces).`,
    {
      roundId: round.id,
      previousValue: { status: previousStatus },
      newValue: { status: 'closed', quorum: quorumStatus },
    }
  );
  appendAudit(
    state,
    actor,
    'round_closed',
    `Ronda "${round.name}" cerrada formalmente con quórum reglamentario completo.`,
    {
      roundId: round.id,
      previousValue: { status: previousStatus },
      newValue: { status: 'closed', closedAt: round.closedAt, closedByUserId: actor.userId },
    }
  );

  return { round, quorumResult: quorumStatus, overridden: false, deliberationOverridden };
}

/**
 * Publica y oficializa los resultados de la ronda:
 * - Recalcula el quórum para impedir publicación de resultados con caché desactualizado.
 * - Transiciona a `published`.
 */
export function finalizeRound(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): { round: Round; quorumResult: QuorumEvaluationResult; qualification?: QualificationRecord } {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  /*
   * El control de versión va ANTES de la vía idempotente: si el cliente envía un
   * token obsoleto, la mutación se rechaza aunque la ronda ya esté publicada.
   * Aceptar el token obsoleto "porque no cambia nada" sería un lost update
   * silencioso (D7).
   */
  assertRoundVersion(round, options, state, actor);

  if (round.status === 'published') {
    return { round, quorumResult: evaluateRoundQuorumStatus(round.id, state) };
  }

  /*
   * Publicar es la oficialización de un cierre, no un atajo al podio. Antes
   * `finalizeRound` aceptaba cualquier estado distinto de `published`, de modo que
   * una ronda `draft`/`open` con quórum aparente pasaba a `published` sin `closedAt`
   * y sin el cierre formal que exige el ciclo de vida. El gate de quórum no se
   * relaja: se exige el paso intermedio.
   */
  if (round.status !== 'closed') {
    throw new JudgePanelImmutabilityError(
      `No se pueden publicar resultados: la ronda debe cerrarse formalmente antes de finalizar (estado actual: "${round.status}").`
    );
  }

  /*
   * GUARDA DE FINALIZACIÓN (Step 3I, §18 / AC-3I-01/06).
   *
   * Entre el cierre y la publicación, una corrección administrativa de notas puede
   * haber cambiado el resultado material sin que nadie revalide la deliberación. Antes
   * se publicaba igual y el motor aplicaba rangos resueltos sobre un empate distinto.
   *
   * La guarda se ejecuta ANTES del quórum y de cualquier mutación oficial
   * (`setRoundStatus`, `freezeRoundQualification`): si rechaza, el resultado no cambia.
   * Sólo rechaza autorizaciones OBSOLETAS: un empate sin resolución registrada sigue
   * el camino de 3F (indulto legacy o dispensa administrativa ya auditada).
   */
  const guardProjection = computeRoundMaterialProjection(round, state);
  const hasDebateTies = (guardProjection?.debateTieGroups.length ?? 0) > 0;
  const guardRecord = getTieResolutionRecord(round, state);
  const guardValidity = evaluateTieResolutionValidity({
    record: guardRecord,
    projection: guardProjection,
    publicationHistory: round.publicationHistory,
  });

  if (hasDebateTies && guardValidity.recorded && !guardValidity.valid) {
    const reason: TieResolutionInvalidationReason | 'superseded' = guardValidity.reason || 'result_changed';
    const currentRound = getRoundById(roundId, state)!;

    /*
     * Materialización del rechazo (§14 punto 3). Los estados terminales NO se
     * reescriben: un registro ya `SUPERSEDED` o `INVALIDATED` conserva su motivo y su
     * fecha originales (las transiciones terminales no se repiten).
     */
    const isTerminal = guardValidity.status === 'superseded' || guardValidity.status === 'invalidated';
    if (guardRecord && !isTerminal) {
      const key = tieResolutionLookupKeys(round).find((candidate) => {
        const stored = normalizeTieResolutionRecord(state.tieResolutions?.[candidate]);
        return Boolean(stored);
      });
      if (key && state.tieResolutions) {
        state.tieResolutions[key] = withInvalidatedStatus(
          guardRecord,
          reason as TieResolutionInvalidationReason,
          new Date().toISOString()
        );
      }
    }

    appendAudit(
      state,
      actor,
      'tie_resolution_invalidated',
      `Publicación rechazada en la ronda "${round.name}": la resolución de empate no autoriza el resultado vigente (motivo: ${reason}). Se requiere nueva deliberación humana.`,
      {
        roundId: round.id,
        previousValue: {
          status: guardValidity.status,
          resultSignature: (guardRecord as any)?.resultBinding?.resultSignature ?? null,
        },
        newValue: {
          resultSignature: guardProjection ? computeResultSignature(guardProjection) : null,
          reason,
          resolutionStatus: guardValidity.status,
          roundVersion: currentRound.version ?? 0,
        },
      }
    );

    throw new RoundDeliberationRequiredError(
      `No se pueden publicar los resultados de "${round.name}": la resolución de empate registrada no corresponde al resultado vigente (${reason}). Registre una nueva resolución del jurado.`,
      {
        roundId: round.id,
        roundName: round.name,
        hasDebateTies,
        reason: reason as TieResolutionInvalidationReason,
        roundVersion: currentRound.version ?? 0,
        resolutionStatus: guardValidity.status,
      }
    );
  }

  // Recalcular quórum estricto
  const quorumStatus = evaluateRoundQuorumStatus(round.id, state);
  if (!quorumStatus.quorumReached && !round.quorumOverridden) {
    throw new QuorumNotSatisfiedError(
      'No se pueden oficializar o publicar resultados: el quórum reglamentario de la ronda no está satisfecho.',
      quorumStatus
    );
  }

  const previousStatus = round.status;
  setRoundStatus(
    round,
    'published',
    state,
    actor,
    `Ronda "${round.name}" cambió de estado "${previousStatus}" a "published".`
  );
  round.publishedAt = new Date().toISOString();
  round.publishedByUserId = actor.userId;
  round.isPanelLocked = true;

  bumpVersion(state);

  /*
   * La cualificación se congela AL PUBLICAR (Step 3F, D2/GATE-C): la decisión de
   * avance queda tied al snapshot y al resultado oficial de esa publicación.
   */
  const qualification = freezeRoundQualification(round.id, state, actor);

  appendAudit(
    state,
    actor,
    'round_published',
    `Resultados oficiales de la ronda "${round.name}" publicados públicamente.`,
    {
      roundId: round.id,
      previousValue: { status: previousStatus },
      newValue: {
        status: 'published',
        publishedAt: round.publishedAt,
        publishedByUserId: actor.userId,
      },
    }
  );

  return { round, quorumResult: quorumStatus, qualification };
}

/**
 * Reapertura controlada de una ronda cerrada (exclusiva de SuperAdmin con motivo).
 */
export function reopenRound(
  roundId: string,
  reason: string,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): Round {
  if (actor.userRole !== 'superadmin') {
    throw new JudgePanelDomainError('Solo un superadministrador puede reabrir una ronda cerrada.', 403);
  }

  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  if (!reason || reason.trim().length < 10) {
    throw new JudgePanelDomainError('La reapertura de una ronda requiere un motivo formal (mínimo 10 caracteres).');
  }

  if (round.status !== 'closed' && round.status !== 'published') {
    throw new JudgePanelImmutabilityError(
      `Solo se puede reabrir una ronda cerrada o publicada (estado actual: "${round.status}").`
    );
  }

  assertRoundVersion(round, options, state, actor);

  const previousStatus = round.status;
  const previousOverride = {
    quorumOverridden: round.quorumOverridden === true,
    overrideReason: round.overrideReason,
    overrideByUserId: round.overrideByUserId,
  };
  const previousClosedAt = round.closedAt;
  const previousClosedByUserId = round.closedByUserId;
  const previousPublishedAt = round.publishedAt;
  const previousPublishedByUserId = round.publishedByUserId;
  const previousQualification = state.qualifications?.[round.id];

  /*
   * REOPEN (Step 3F, D6): `closedAt/closedBy` y `publishedAt/publishedBy` NUNCA se
   * borran. Se conservan en la ronda y la publicación superada se traslada al
   * historial append-only, de modo que el resultado publicado anterior siempre es
   * reconstruible y trazable.
   */
  if (!Array.isArray(round.publicationHistory)) {
    round.publicationHistory = [];
  }
  round.publicationHistory.push({
    previousClosedAt,
    previousClosedByUserId,
    previousPublishedAt,
    previousPublishedByUserId,
    supersededAt: new Date().toISOString(),
    supersededByUserId: actor.userId,
    reason: reason.trim(),
    qualificationRef: previousQualification
      ? {
          computedAt: previousQualification.computedAt,
          qualifiedCount: previousQualification.qualifiedCount,
          sourceSnapshotRef: previousQualification.sourceSnapshotRef,
        }
      : undefined,
  });

  /*
   * Step 3I (§16, AC-3I-08/09): reabrir retira SIEMPRE la autorización de la
   * resolución vigente, incluso si después el resultado material volviera a
   * coincidir. Reutilizar la deliberación que produjo un resultado ya retirado
   * convertiría la reapertura en un mecanismo de lavado. El registro NO se borra:
   * conserva su estado y su motivo, y sólo pasa al historial cuando llegue un
   * reemplazo (§15).
   */
  const reopenResolutionKeys = tieResolutionLookupKeys(round);
  const reopenResolutionKey = reopenResolutionKeys.find((candidate) =>
    Boolean(normalizeTieResolutionRecord(state.tieResolutions?.[candidate]))
  );
  const reopenResolution = reopenResolutionKey
    ? normalizeTieResolutionRecord(state.tieResolutions?.[reopenResolutionKey])
    : undefined;

  if (reopenResolution && state.tieResolutions && reopenResolutionKey) {
    const alreadyTerminal =
      reopenResolution.status === 'superseded' || reopenResolution.status === 'invalidated';
    if (!alreadyTerminal) {
      state.tieResolutions[reopenResolutionKey] = withSupersededStatus(
        reopenResolution as TieResolutionRecord,
        'round_reopened',
        new Date().toISOString()
      );
      appendAudit(
        state,
        actor,
        'tie_resolution_superseded',
        `La resolución de empate de la ronda "${round.name}" quedó SUPERSEDED por la reapertura. Se requiere nueva deliberación para volver a oficializar.`,
        {
          roundId: round.id,
          previousValue: { status: reopenResolution.status ?? 'active' },
          newValue: { status: 'superseded', reason: 'round_reopened' },
        }
      );
    }
  }

  setRoundStatus(
    round,
    'scoring',
    state,
    actor,
    `Ronda "${round.name}" reabierta desde estado "${previousStatus}". Motivo: ${reason.trim()}`
  );

  /*
   * Reabrir tiene que devolver la ronda al estado de exigencia plena. Si se
   * conservaba `quorumOverridden`, el siguiente `finalizeRound` publicaba sin
   * quórum amparándose en una dispensa ya consumida por el cierre anterior. La
   * dispensa queda registrada en la auditoría, no activa para siempre.
   */
  round.quorumOverridden = false;
  round.overrideReason = undefined;
  round.overrideByUserId = undefined;

  /* `setRoundStatus` ya incrementó la versión de la ronda: no se duplica. */
  bumpVersion(state);
  appendAudit(
    state,
    actor,
    'round_reopened',
    `Ronda "${round.name}" reabierta desde estado "${previousStatus}". Motivo: ${reason.trim()}`,
    {
      roundId: round.id,
      previousValue: {
        status: previousStatus,
        ...previousOverride,
        closedAt: previousClosedAt,
        closedByUserId: previousClosedByUserId,
        publishedAt: previousPublishedAt,
        publishedByUserId: previousPublishedByUserId,
      },
      newValue: {
        status: 'scoring',
        quorumOverridden: false,
        publicationHistoryLength: round.publicationHistory.length,
      },
    }
  );

  return round;
}

/**
 * Valida la autorización de un juez para emitir calificaciones en una ronda:
 * - Verifica que el usuario sea juez.
 * - Verifica que el juez pertenezca al panel asignado (congelado en snapshot o activo).
 * - Verifica que la ronda acepte calificaciones (no esté cerrada ni publicada).
 */
export function validateJudgeScoringAuthorization(
  roundIdOrModalityId: string,
  judgeId: string,
  state: AppDatabaseState,
  participant?: { dancerId?: string; modalityId?: string; categoryId?: string }
): { authorized: boolean; error?: string; statusCode?: number; roundId?: string } {
  const resolved = resolveEffectiveRoundPanel(roundIdOrModalityId, state);
  const panel = resolved.panel;
  const round = resolved.round;

  /*
   * GATE POSITIVO DE CALIFICACIÓN (Step 3F, D6/ADR-3F-006).
   *
   * Antes bastaba con que la ronda NO estuviera cerrada/publicada, de modo que se
   * aceptaban notas en `draft`/`ready`/`deliberating`. Ahora solo califica una
   * ronda `open` o `scoring`.
   *
   * Carván de compatibilidad legacy (C1): la ronda sintética por defecto de una
   * modalidad migrada nace en `draft` y debe seguir siendo operable, o las
   * competencias ya migradas quedarían sin poder calificar ni cerrar.
   */
  if (round) {
    const isScorableStatus = round.status === 'open' || round.status === 'scoring';
    const legacyCaravan =
      (round.status === 'draft' || round.status === 'ready') &&
      isLegacyDefaultRound(round, state.rounds);
    if (!isScorableStatus && !legacyCaravan) {
      return {
        authorized: false,
        statusCode: 409,
        error:
          `No se pueden registrar calificaciones: la ronda "${round.name}" se encuentra en estado "${round.status}" ` +
          `y no admite capturas. Solo las rondas abiertas o en captura aceptan notas.`,
      };
    }
  }

  if (!panel || !Array.isArray(panel.assignedJudgeIds) || panel.assignedJudgeIds.length === 0) {
    return {
      authorized: false,
      statusCode: 400,
      error: 'No se pueden registrar calificaciones: la modalidad no tiene un panel de jueces configurado.',
    };
  }

  if (!panel.assignedJudgeIds.includes(judgeId)) {
    return {
      authorized: false,
      statusCode: 403,
      error: 'El juez no está asignado al panel de esta modalidad y no puede emitir calificaciones.',
    };
  }

  /*
   * El `roundId` que envía el cliente es una afirmación, no un hecho. Sin esta
   * comprobación un juez del panel de la ronda R (modalidad A) podía enviar
   * `roundId: R` con el `dancerId` de un participante de la modalidad B: pasaba
   * la autorización de panel y la nota se guardaba contra un participante que su
   * ronda no gobierna. La ronda solo tiene autoridad sobre participantes de su
   * propia modalidad (y categoría, cuando ambas están declaradas).
   */
  if (round && participant?.modalityId && round.modalityId !== participant.modalityId) {
    return {
      authorized: false,
      statusCode: 403,
      error:
        `La ronda "${round.name}" pertenece a otra modalidad y su panel no puede calificar ` +
        `al participante "${participant.dancerId || ''}".`,
    };
  }
  if (
    round &&
    participant?.categoryId &&
    round.categoryId &&
    round.categoryId !== participant.categoryId
  ) {
    return {
      authorized: false,
      statusCode: 403,
      error: `La ronda "${round.name}" pertenece a otra categoría y no puede calificar este participante.`,
    };
  }

  return { authorized: true, roundId: round?.id };
}

/**
 * Dispensa explícita de quórum de emergencia (disponible para Admin/SuperAdmin).
 */
export function overrideQuorumEmergency(
  roundId: string,
  payload: EmergencyQuorumOverridePayload,
  state: AppDatabaseState,
  actor: ActorContext,
  options?: RoundMutationOptions
): { round: Round; quorumResult: ReturnType<typeof evaluateRoundQuorum>; overridden: boolean; deliberationOverridden: boolean } {
  const closePayload: CloseRoundPayload = {
    forceClose: true,
    overrideReason: payload?.reason,
  };
  return closeRound(roundId, closePayload, state, actor, options);
}
