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
} from '../types/domain.ts';
import type { AppDatabaseState } from '../types/scoring.ts';
import { createRoundSnapshot } from '../types/scoring.ts';
import { evaluateRoundQuorum, QuorumEvaluationResult } from '../utils/scoringCalculations.ts';
import { isScoreInRound } from './roundScope.ts';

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
  let modality: any;
  for (const c of categories) {
    const m = (c.modalities || []).find((mod: any) => mod.id === payload.modalityId);
    if (m) {
      modality = m;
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

  const newRound: Round = {
    id: roundId,
    categoryId,
    modalityId: payload.modalityId,
    name: payload.name.trim(),
    type: payload.type || modality.roundType || 'final',
    sequenceOrder: payload.sequenceOrder ?? (state.rounds.length + 1),
    status: 'draft',
    rulesetVersionId: payload.rulesetVersionId || modality.rulesetVersionId || 'ruleset-legacy-v1',
    rubricVersionId: payload.rubricVersionId,
    qualifyingSlots: payload.qualifyingSlots,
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
 * Actualiza los metadatos de una ronda existente (nombre, sequenceOrder, qualifyingSlots).
 */
export function updateRound(
  roundId: string,
  payload: UpdateRoundPayload,
  state: AppDatabaseState,
  actor: ActorContext
): Round {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  if (round.status === 'closed' || round.status === 'published') {
    throw new JudgePanelImmutabilityError(`No se puede modificar una ronda en estado "${round.status}".`);
  }

  const previousValue = JSON.parse(JSON.stringify(round));

  if (payload.name !== undefined && payload.name.trim()) {
    round.name = payload.name.trim();
  }
  if (payload.sequenceOrder !== undefined) {
    round.sequenceOrder = payload.sequenceOrder;
  }
  if (payload.qualifyingSlots !== undefined) {
    round.qualifyingSlots = payload.qualifyingSlots;
  }
  if (payload.scheduledStartTime !== undefined) {
    round.scheduledStartTime = payload.scheduledStartTime;
  }
  if (payload.actualStartTime !== undefined) {
    round.actualStartTime = payload.actualStartTime;
  }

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
  actor: ActorContext
): { deletedId: string } {
  const roundIndex = (state.rounds || []).findIndex((r) => r.id === roundId);
  if (roundIndex < 0) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  const round = state.rounds![roundIndex];
  if (round.status !== 'draft') {
    throw new JudgePanelImmutabilityError(
      `No se puede eliminar la ronda "${round.name}" porque se encuentra en estado "${round.status}". Solo se pueden eliminar rondas en estado "draft".`
    );
  }

  if (round.snapshot || (state.roundSnapshots && state.roundSnapshots[round.id])) {
    throw new JudgePanelImmutabilityError(
      `No se puede eliminar la ronda "${round.name}" porque posee un snapshot histórico inmutable.`
    );
  }

  const scores = (state as any).scores || [];
  if (scores.some((s: any) => s.roundId === round.id)) {
    throw new JudgePanelDomainError(
      `No se puede eliminar la ronda "${round.name}" porque contiene calificaciones registradas.`,
      409
    );
  }

  state.rounds!.splice(roundIndex, 1);
  bumpVersion(state);
  appendAudit(state, actor, 'round_deleted', `Ronda "${round.name}" eliminada.`, {
    roundId,
    previousValue: round,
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
  actor: ActorContext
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
 */
export function lockJudgePanel(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext
): RoundJudgePanel {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  round.isPanelLocked = true;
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
  actor: ActorContext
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

  validateQuorumRequirement(payload.quorum, round.judgePanel.assignedJudgeIds.length);
  const previousQuorum = JSON.parse(JSON.stringify(round.judgePanel.quorum));
  round.judgePanel.quorum = payload.quorum;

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
  actor: ActorContext
): { round: Round; snapshot: RoundSnapshot } {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

  if (round.status === 'closed' || round.status === 'published') {
    throw new JudgePanelImmutabilityError(`La ronda ya se encuentra en estado "${round.status}".`);
  }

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

  // Validar que el panel tenga al menos un juez asignado y quórum configurado
  if (!round.judgePanel || !Array.isArray(round.judgePanel.assignedJudgeIds) || round.judgePanel.assignedJudgeIds.length === 0) {
    throw new JudgePanelDomainError('No se puede abrir una ronda sin al menos un juez formalmente asignado.');
  }

  /*
   * Congelar un panel con un quórum incompatible produce una ronda que jamás
   * podrá cerrarse (el panel ya no se puede editar). Se rechaza antes de abrir.
   */
  validateQuorumRequirement(round.judgePanel.quorum, round.judgePanel.assignedJudgeIds.length);

  round.isPanelLocked = true;
  round.status = 'open';
  round.actualStartTime = round.actualStartTime || new Date().toISOString();

  // Capturar snapshot inmutable profundo
  const snapshot = createRoundSnapshot(round, state);
  round.snapshot = snapshot;

  if (!state.roundSnapshots) {
    state.roundSnapshots = {};
  }
  state.roundSnapshots[round.id] = snapshot;

  bumpVersion(state);
  appendAudit(
    state,
    actor,
    'judge_panel_locked',
    `Ronda "${round.name}" abierta formalmente. Panel de ${round.judgePanel.assignedJudgeIds.length} jueces congelado en snapshot inmutable.`,
    { roundId: round.id, newValue: snapshot }
  );

  return { round, snapshot };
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
  actor: ActorContext
): { round: Round; quorumResult: QuorumEvaluationResult; overridden: boolean } {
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

  // Recalcular quórum desde el estado autoritativo del servidor
  const quorumStatus = evaluateRoundQuorumStatus(round.id, state);

  if (!quorumStatus.quorumReached) {
    if (payload.forceClose) {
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

      round.status = 'closed';
      round.closedAt = new Date().toISOString();
      round.closedByUserId = actor.userId;
      round.isPanelLocked = true;
      round.quorumOverridden = true;
      round.overrideReason = payload.overrideReason.trim();
      round.overrideByUserId = actor.userId;

      bumpVersion(state);
      appendAudit(
        state,
        actor,
        'quorum_override_requested',
        `Cierre forzado con dispensa de quórum en ronda "${round.name}". Motivo: ${round.overrideReason}`,
        { roundId: round.id, newValue: quorumStatus }
      );
      appendAudit(
        state,
        actor,
        'round_closed',
        `Ronda "${round.name}" cerrada formalmente bajo dispensa administrativa.`,
        { roundId: round.id }
      );

      return { round, quorumResult: quorumStatus, overridden: true };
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
  round.status = 'closed';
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
    { roundId: round.id, newValue: quorumStatus }
  );
  appendAudit(
    state,
    actor,
    'round_closed',
    `Ronda "${round.name}" cerrada formalmente con quórum reglamentario completo.`,
    { roundId: round.id }
  );

  return { round, quorumResult: quorumStatus, overridden: false };
}

/**
 * Publica y oficializa los resultados de la ronda:
 * - Recalcula el quórum para impedir publicación de resultados con caché desactualizado.
 * - Transiciona a `published`.
 */
export function finalizeRound(
  roundId: string,
  state: AppDatabaseState,
  actor: ActorContext
): { round: Round; quorumResult: QuorumEvaluationResult } {
  const round = getRoundById(roundId, state);
  if (!round) {
    throw new JudgePanelDomainError(`La ronda "${roundId}" no existe.`, 404);
  }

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

  // Recalcular quórum estricto
  const quorumStatus = evaluateRoundQuorumStatus(round.id, state);
  if (!quorumStatus.quorumReached && !round.quorumOverridden) {
    throw new QuorumNotSatisfiedError(
      'No se pueden oficializar o publicar resultados: el quórum reglamentario de la ronda no está satisfecho.',
      quorumStatus
    );
  }

  round.status = 'published';
  round.publishedAt = new Date().toISOString();
  round.publishedByUserId = actor.userId;
  round.isPanelLocked = true;

  bumpVersion(state);
  appendAudit(
    state,
    actor,
    'round_published',
    `Resultados oficiales de la ronda "${round.name}" publicados públicamente.`,
    { roundId: round.id }
  );

  return { round, quorumResult: quorumStatus };
}

/**
 * Reapertura controlada de una ronda cerrada (exclusiva de SuperAdmin con motivo).
 */
export function reopenRound(
  roundId: string,
  reason: string,
  state: AppDatabaseState,
  actor: ActorContext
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

  const previousStatus = round.status;
  const previousOverride = {
    quorumOverridden: round.quorumOverridden === true,
    overrideReason: round.overrideReason,
    overrideByUserId: round.overrideByUserId,
  };
  round.status = 'scoring';
  round.closedAt = undefined;
  round.closedByUserId = undefined;
  round.publishedAt = undefined;
  round.publishedByUserId = undefined;
  /*
   * Reabrir tiene que devolver la ronda al estado de exigencia plena. Si se
   * conservaba `quorumOverridden`, el siguiente `finalizeRound` publicaba sin
   * quórum amparándose en una dispensa ya consumida por el cierre anterior. La
   * dispensa queda registrada en la auditoría, no activa para siempre.
   */
  round.quorumOverridden = false;
  round.overrideReason = undefined;
  round.overrideByUserId = undefined;

  bumpVersion(state);
  appendAudit(
    state,
    actor,
    'round_reopened',
    `Ronda "${round.name}" reabierta desde estado "${previousStatus}". Motivo: ${reason.trim()}`,
    {
      roundId: round.id,
      previousValue: { status: previousStatus, ...previousOverride },
      newValue: { status: 'scoring', quorumOverridden: false },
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

  if (round && (round.status === 'closed' || round.status === 'published')) {
    return {
      authorized: false,
      statusCode: 409,
      error: `No se pueden registrar calificaciones: la ronda "${round.name}" está ${round.status === 'published' ? 'publicada' : 'cerrada'} y no acepta más notas.`,
    };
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
  actor: ActorContext
): { round: Round; quorumResult: ReturnType<typeof evaluateRoundQuorum>; overridden: boolean } {
  const closePayload: CloseRoundPayload = {
    forceClose: true,
    overrideReason: payload?.reason,
  };
  return closeRound(roundId, closePayload, state, actor);
}
