/**
 * Motor Canónico de Configuración de Penalizaciones y Catálogo de Faltas (Step 3D).
 *
 * Principios Arquitectónicos:
 * 1. Multicompetencia y Multirreglamento: Cada certamen y versión de reglamento
 *    define su propio catálogo de faltas sin reglas duras en el código fuente.
 * 2. Inmutabilidad y Bloqueo: Versiones de reglamento bloqueadas o archivadas
 *    (RulesetVersion.isLocked o status === 'locked' | 'archived') impiden cualquier
 *    creación, mutación, activación, desactivación, archivo, eliminación o reordenamiento.
 * 3. Magnitud Positiva: Las penalizaciones se expresan siempre como magnitud positiva
 *    (deduction > 0 con hasta 2 decimales).
 * 4. Sin Piso Universal Fijo: No existe un MIN_PENALTY = 0.30 fijo universal; la política
 *    de cada versión (penaltyPolicy.minPenalty) gobierna el límite inferior aplicable.
 * 5. Catálogo Vacío Explícito: Si una versión declara penaltyDefinitionIds = [], el catálogo
 *    efectivo es estrictamente [] y NUNCA se inyecta INITIAL_PENALTY_DEFINITIONS.
 * 6. Eliminación Segura: No se permite eliminar faltas referenciadas por notas históricas,
 *    snapshots congelados o versiones bloqueadas; se exige desactivar o archivar.
 * 7. Seguridad Anti-Falsificación: Las deducciones enviadas por jurados son re-validadas
 *    contra la definición de falta canónica autoritativa en el servidor.
 */

import crypto from 'node:crypto';
import type {
  PenaltyDefinition,
  PenaltyPolicyConfig,
  PenaltyInstance,
  DomainValidationResult,
  CreatePenaltyDefinitionPayload,
  UpdatePenaltyDefinitionPayload,
  ReorderPenaltyDefinitionsPayload,
  RulesetVersion,
} from '../types/domain.ts';
import type { AppDatabaseState } from '../types/scoring.ts';
import { hasMaxTwoDecimals, INITIAL_PENALTY_DEFINITIONS } from '../types/scoring.ts';
import { isRulesetVersionLocked, type ActorContext } from './competitionEngine.ts';

// ============================================================================
// 1. UTILIDADES Y VALIDACIONES DE DOMINIO
// ============================================================================

export function canonicalPenaltyId(rawId: string): string {
  if (!rawId || typeof rawId !== 'string') return '';
  const trimmed = rawId.trim();
  const match = /^pen(?:alty)?(?:-def)?-(\d+)$/i.exec(trimmed);
  return match ? `pen-def-${match[1]}` : trimmed;
}

export function generatePenaltyDefinitionId(): string {
  return `pen-def-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

export function generatePenaltyInstanceId(): string {
  return `pen-inst-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

export interface ValidatePenaltyDefinitionOptions {
  isUpdate?: boolean;
  currentId?: string;
}

export function validatePenaltyDefinitionPayload(
  payload: unknown,
  state: AppDatabaseState,
  options: ValidatePenaltyDefinitionOptions = {}
): DomainValidationResult<CreatePenaltyDefinitionPayload> {
  const errors: string[] = [];

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      valid: false,
      errors: ['El payload de la penalización debe ser un objeto plano.'],
      error: 'El payload de la penalización debe ser un objeto plano.',
    };
  }

  const p = payload as Record<string, unknown>;

  // rulesetVersionId (obligatorio en creación, opcional en update)
  let rulesetVersionId = typeof p.rulesetVersionId === 'string' ? p.rulesetVersionId.trim() : '';
  if (!options.isUpdate) {
    if (!rulesetVersionId) {
      errors.push('rulesetVersionId es obligatorio y debe ser una cadena no vacía.');
    }
  }

  // Si rulesetVersionId está presente, verificar existencia y bloqueo
  let targetVersion: RulesetVersion | undefined;
  if (rulesetVersionId && state.rulesetVersions) {
    targetVersion = state.rulesetVersions.find((rv) => rv.id === rulesetVersionId);
    if (!targetVersion) {
      errors.push(`La versión de reglamento con ID "${rulesetVersionId}" no existe.`);
    } else {
      if (isRulesetVersionLocked(targetVersion.id, state)) {
        errors.push(`La versión de reglamento "${targetVersion.name}" (${targetVersion.id}) está bloqueada y no admite mutaciones.`);
      }
      if (targetVersion.status === 'archived') {
        errors.push(`La versión de reglamento "${targetVersion.name}" (${targetVersion.id}) está archivada y es inmutable.`);
      }
    }
  }

  // Código reglamentario (code)
  if (!options.isUpdate || p.code !== undefined) {
    if (typeof p.code !== 'string' || p.code.trim().length === 0) {
      errors.push('El código de la penalización (code) es obligatorio y debe ser una cadena no vacía.');
    } else {
      const trimmedCode = p.code.trim().toUpperCase();
      // Validar unicidad dentro del rulesetVersion
      const versionIdToCheck = rulesetVersionId || (options.currentId ? state.penaltyDefinitions?.find(d => d.id === options.currentId)?.rulesetVersionId : '');
      if (versionIdToCheck && state.penaltyDefinitions) {
        const duplicate = state.penaltyDefinitions.some(
          (d) =>
            d.rulesetVersionId === versionIdToCheck &&
            d.code.trim().toUpperCase() === trimmedCode &&
            d.id !== options.currentId
        );
        if (duplicate) {
          errors.push(`Ya existe una penalización con el código "${trimmedCode}" en esta versión de reglamento.`);
        }
      }
    }
  }

  // Nombre (name)
  if (!options.isUpdate || p.name !== undefined) {
    if (typeof p.name !== 'string' || p.name.trim().length === 0) {
      errors.push('El nombre de la penalización (name) es obligatorio y debe ser una cadena no vacía.');
    }
  }

  // Magnitud positiva de la deducción (deduction)
  if (!options.isUpdate || p.deduction !== undefined) {
    if (typeof p.deduction !== 'number' || isNaN(p.deduction) || !Number.isFinite(p.deduction)) {
      errors.push('La deducción debe ser un número finito válido.');
    } else if (p.deduction <= 0) {
      errors.push('La convención de deducción es positiva: la deducción debe ser mayor a 0.00.');
    } else if (!hasMaxTwoDecimals(p.deduction)) {
      errors.push('La deducción no puede tener más de dos decimales.');
    } else if (targetVersion?.penaltyPolicy) {
      const policy = targetVersion.penaltyPolicy;
      if (policy.minPenalty !== undefined && policy.minPenalty > 0 && p.deduction < policy.minPenalty) {
        errors.push(`La deducción (${p.deduction.toFixed(2)}) es inferior al mínimo configurado en la política (${policy.minPenalty.toFixed(2)}).`);
      }
      if (policy.maxPenalty !== undefined && policy.maxPenalty > 0 && p.deduction > policy.maxPenalty) {
        errors.push(`La deducción (${p.deduction.toFixed(2)}) supera el límite máximo configurado en la política (${policy.maxPenalty.toFixed(2)}).`);
      }
    }
  }

  // displayOrder
  if (p.displayOrder !== undefined) {
    if (typeof p.displayOrder !== 'number' || isNaN(p.displayOrder) || !Number.isInteger(p.displayOrder) || p.displayOrder < 0) {
      errors.push('El orden de visualización (displayOrder) debe ser un entero mayor o igual a 0.');
    }
  }

  // isQuickAction / quickApply
  if (p.isQuickAction !== undefined && typeof p.isQuickAction !== 'boolean') {
    errors.push('isQuickAction debe ser un valor booleano.');
  }
  if (p.quickApply !== undefined && typeof p.quickApply !== 'boolean') {
    errors.push('quickApply debe ser un valor booleano.');
  }

  // active
  if (p.active !== undefined && typeof p.active !== 'boolean') {
    errors.push('active debe ser un valor booleano.');
  }

  // status
  if (p.status !== undefined) {
    const validStatuses = ['draft', 'active', 'deactivated', 'archived'];
    if (typeof p.status !== 'string' || !validStatuses.includes(p.status)) {
      errors.push(`El estado (status) debe ser uno de: ${validStatuses.join(', ')}.`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, error: errors.join(' ') };
  }

  return {
    valid: true,
    data: {
      id: typeof p.id === 'string' ? canonicalPenaltyId(p.id) : undefined,
      rulesetVersionId,
      competitionId: typeof p.competitionId === 'string' ? p.competitionId.trim() : undefined,
      code: typeof p.code === 'string' ? p.code.trim().toUpperCase() : '',
      name: typeof p.name === 'string' ? p.name.trim() : '',
      description: typeof p.description === 'string' ? p.description.trim() : undefined,
      deduction: typeof p.deduction === 'number' ? p.deduction : 0,
      isQuickAction: typeof p.isQuickAction === 'boolean' ? p.isQuickAction : (typeof p.quickApply === 'boolean' ? p.quickApply : false),
      quickApply: typeof p.quickApply === 'boolean' ? p.quickApply : (typeof p.isQuickAction === 'boolean' ? p.isQuickAction : false),
      displayOrder: typeof p.displayOrder === 'number' ? p.displayOrder : 0,
      active: typeof p.active === 'boolean' ? p.active : (p.status ? p.status === 'active' : true),
      status: (p.status as any) || (p.active === false ? 'deactivated' : 'active'),
      metadata: p.metadata && typeof p.metadata === 'object' && !Array.isArray(p.metadata) ? (p.metadata as Record<string, unknown>) : undefined,
    },
  };
}

// ============================================================================
// 2. OPERACIONES CANÓNICAS DEL CATÁLOGO DE PENALIZACIONES (CRUD)
// ============================================================================

export interface PenaltyEngineOperationOptions {
  skipAudit?: boolean;
}

export function createPenaltyDefinition(
  state: AppDatabaseState,
  payload: CreatePenaltyDefinitionPayload,
  actor: ActorContext,
  options: PenaltyEngineOperationOptions = {}
): PenaltyDefinition {
  const validation = validatePenaltyDefinitionPayload(payload, state, { isUpdate: false });
  if (!validation.valid) {
    const err = new Error(validation.error || 'Datos de penalización inválidos.');
    (err as any).statusCode = validation.error?.includes('bloqueada') || validation.error?.includes('archivada') ? 409 : 400;
    throw err;
  }

  const data = validation.data!;
  const version = state.rulesetVersions?.find((rv) => rv.id === data.rulesetVersionId);
  if (!version) {
    const err = new Error(`La versión de reglamento con ID "${data.rulesetVersionId}" no existe.`);
    (err as any).statusCode = 404;
    throw err;
  }

  if (isRulesetVersionLocked(version.id, state) || version.status === 'locked' || version.status === 'archived') {
    const err = new Error(`No se pueden crear penalizaciones en la versión bloqueada "${version.name}".`);
    (err as any).statusCode = 409;
    throw err;
  }

  if (!state.penaltyDefinitions) {
    state.penaltyDefinitions = [];
  }

  const definitionId = data.id || generatePenaltyDefinitionId();

  // Calcular displayOrder si no viene
  const existingInVersion = state.penaltyDefinitions.filter((d) => d.rulesetVersionId === version.id);
  const nextOrder = data.displayOrder ?? (existingInVersion.length > 0 ? Math.max(...existingInVersion.map((d) => d.displayOrder || 0)) + 1 : 0);

  const now = new Date().toISOString();
  const definition: PenaltyDefinition = {
    id: definitionId,
    rulesetVersionId: version.id,
    competitionId: data.competitionId || version.rulesetId,
    code: data.code,
    name: data.name,
    description: data.description,
    deduction: data.deduction,
    isQuickAction: data.isQuickAction ?? false,
    quickApply: data.quickApply ?? data.isQuickAction ?? false,
    displayOrder: nextOrder,
    active: data.active ?? true,
    status: data.status || (data.active === false ? 'deactivated' : 'active'),
    metadata: data.metadata,
    createdAt: now,
    updatedAt: now,
  };

  state.penaltyDefinitions.push(definition);

  // Vincular a version.penaltyDefinitionIds
  if (!version.penaltyDefinitionIds) {
    version.penaltyDefinitionIds = [];
  }
  if (!version.penaltyDefinitionIds.includes(definitionId)) {
    version.penaltyDefinitionIds.push(definitionId);
  }

  // Monotonic version increment
  state.version = (state.version || 0) + 1;

  // Registrar auditoría
  if (!options.skipAudit) {
    appendPenaltyAuditLog(state, {
      action: 'penalty_definition_created',
      entityId: definitionId,
      actor,
      details: {
        rulesetVersionId: version.id,
        code: definition.code,
        name: definition.name,
        deduction: definition.deduction,
        isQuickAction: definition.isQuickAction,
      },
    });
  }

  return definition;
}

export function updatePenaltyDefinition(
  state: AppDatabaseState,
  id: string,
  payload: UpdatePenaltyDefinitionPayload,
  actor: ActorContext,
  options: PenaltyEngineOperationOptions = {}
): PenaltyDefinition {
  const canonicalId = canonicalPenaltyId(id);
  const existing = state.penaltyDefinitions?.find((d) => d.id === canonicalId);
  if (!existing) {
    const err = new Error(`La definición de penalización con ID "${id}" no existe.`);
    (err as any).statusCode = 404;
    throw err;
  }

  const version = state.rulesetVersions?.find((rv) => rv.id === existing.rulesetVersionId);
  if (version && (isRulesetVersionLocked(version.id, state) || version.status === 'locked' || version.status === 'archived')) {
    const err = new Error(`No se puede modificar la penalización "${existing.name}": la versión de reglamento "${version.name}" está bloqueada.`);
    (err as any).statusCode = 409;
    throw err;
  }

  const merged = { ...existing, ...payload, rulesetVersionId: existing.rulesetVersionId };
  const validation = validatePenaltyDefinitionPayload(merged, state, { isUpdate: true, currentId: canonicalId });
  if (!validation.valid) {
    const err = new Error(validation.error || 'Datos de actualización inválidos.');
    (err as any).statusCode = validation.error?.includes('bloqueada') ? 409 : 400;
    throw err;
  }

  const data = validation.data!;
  const beforeSnapshot = { ...existing };

  if (payload.code !== undefined && data.code !== undefined) existing.code = data.code;
  if (payload.name !== undefined && data.name !== undefined) existing.name = data.name;
  if (payload.description !== undefined) existing.description = data.description;
  if (payload.deduction !== undefined && data.deduction !== undefined) existing.deduction = data.deduction;
  if (payload.isQuickAction !== undefined && data.isQuickAction !== undefined) existing.isQuickAction = data.isQuickAction;
  if (payload.quickApply !== undefined) existing.quickApply = data.quickApply;
  if (payload.displayOrder !== undefined && data.displayOrder !== undefined) existing.displayOrder = data.displayOrder;
  if (payload.active !== undefined && data.active !== undefined) {
    existing.active = data.active;
    existing.status = data.active ? 'active' : 'deactivated';
  }
  if (payload.status !== undefined) {
    existing.status = data.status;
    existing.active = data.status === 'active';
  }
  if (payload.metadata !== undefined) existing.metadata = data.metadata;
  existing.updatedAt = new Date().toISOString();

  state.version = (state.version || 0) + 1;

  if (!options.skipAudit) {
    appendPenaltyAuditLog(state, {
      action: 'penalty_definition_updated',
      entityId: canonicalId,
      actor,
      details: {
        rulesetVersionId: existing.rulesetVersionId,
        before: beforeSnapshot,
        after: { ...existing },
      },
    });
  }

  return existing;
}

export function activatePenaltyDefinition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext,
  options: PenaltyEngineOperationOptions = {}
): PenaltyDefinition {
  const canonicalId = canonicalPenaltyId(id);
  const existing = state.penaltyDefinitions?.find((d) => d.id === canonicalId);
  if (!existing) {
    const err = new Error(`La definición de penalización con ID "${id}" no existe.`);
    (err as any).statusCode = 404;
    throw err;
  }

  const version = state.rulesetVersions?.find((rv) => rv.id === existing.rulesetVersionId);
  if (version && (isRulesetVersionLocked(version.id, state) || version.status === 'locked' || version.status === 'archived')) {
    const err = new Error(`No se puede activar la penalización: la versión de reglamento está bloqueada.`);
    (err as any).statusCode = 409;
    throw err;
  }

  existing.active = true;
  existing.status = 'active';
  existing.updatedAt = new Date().toISOString();

  state.version = (state.version || 0) + 1;

  if (!options.skipAudit) {
    appendPenaltyAuditLog(state, {
      action: 'penalty_definition_activated',
      entityId: canonicalId,
      actor,
      details: { rulesetVersionId: existing.rulesetVersionId, code: existing.code },
    });
  }

  return existing;
}

export function deactivatePenaltyDefinition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext,
  options: PenaltyEngineOperationOptions = {}
): PenaltyDefinition {
  const canonicalId = canonicalPenaltyId(id);
  const existing = state.penaltyDefinitions?.find((d) => d.id === canonicalId);
  if (!existing) {
    const err = new Error(`La definición de penalización con ID "${id}" no existe.`);
    (err as any).statusCode = 404;
    throw err;
  }

  const version = state.rulesetVersions?.find((rv) => rv.id === existing.rulesetVersionId);
  if (version && (isRulesetVersionLocked(version.id, state) || version.status === 'locked' || version.status === 'archived')) {
    const err = new Error(`No se puede desactivar la penalización: la versión de reglamento está bloqueada.`);
    (err as any).statusCode = 409;
    throw err;
  }

  existing.active = false;
  existing.status = 'deactivated';
  existing.updatedAt = new Date().toISOString();

  state.version = (state.version || 0) + 1;

  if (!options.skipAudit) {
    appendPenaltyAuditLog(state, {
      action: 'penalty_definition_deactivated',
      entityId: canonicalId,
      actor,
      details: { rulesetVersionId: existing.rulesetVersionId, code: existing.code },
    });
  }

  return existing;
}

export function archivePenaltyDefinition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext,
  options: PenaltyEngineOperationOptions = {}
): PenaltyDefinition {
  const canonicalId = canonicalPenaltyId(id);
  const existing = state.penaltyDefinitions?.find((d) => d.id === canonicalId);
  if (!existing) {
    const err = new Error(`La definición de penalización con ID "${id}" no existe.`);
    (err as any).statusCode = 404;
    throw err;
  }

  const version = state.rulesetVersions?.find((rv) => rv.id === existing.rulesetVersionId);
  if (version && (isRulesetVersionLocked(version.id, state) || version.status === 'locked' || version.status === 'archived')) {
    const err = new Error(`No se puede archivar la penalización: la versión de reglamento está bloqueada.`);
    (err as any).statusCode = 409;
    throw err;
  }

  existing.active = false;
  existing.status = 'archived';
  existing.updatedAt = new Date().toISOString();

  state.version = (state.version || 0) + 1;

  if (!options.skipAudit) {
    appendPenaltyAuditLog(state, {
      action: 'penalty_definition_archived',
      entityId: canonicalId,
      actor,
      details: { rulesetVersionId: existing.rulesetVersionId, code: existing.code },
    });
  }

  return existing;
}

export function deletePenaltyDefinition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext,
  options: PenaltyEngineOperationOptions = {}
): { success: boolean; deletedId: string } {
  const canonicalId = canonicalPenaltyId(id);
  const existingIndex = state.penaltyDefinitions?.findIndex((d) => d.id === canonicalId) ?? -1;
  if (existingIndex === -1 || !state.penaltyDefinitions) {
    const err = new Error(`La definición de penalización con ID "${id}" no existe.`);
    (err as any).statusCode = 404;
    throw err;
  }

  const existing = state.penaltyDefinitions[existingIndex];
  const version = state.rulesetVersions?.find((rv) => rv.id === existing.rulesetVersionId);

  // 1. Verificar si la versión de reglamento está bloqueada
  if (version && (isRulesetVersionLocked(version.id, state) || version.status === 'locked' || version.status === 'archived')) {
    const err = new Error(`No se puede eliminar la falta "${existing.name}": la versión de reglamento está bloqueada. Considere desactivarla o archivarla.`);
    (err as any).statusCode = 409;
    throw err;
  }

  // 2. Verificar referencias en RoundSnapshots congelados
  if (state.roundSnapshots) {
    for (const [roundId, snap] of Object.entries(state.roundSnapshots)) {
      if (snap?.penaltyDefinitions?.some((p) => p.id === canonicalId)) {
        const err = new Error(`No se puede eliminar la falta "${existing.name}": está preservada en el snapshot inmutable de la ronda "${roundId}". Desactívela en su lugar.`);
        (err as any).statusCode = 409;
        throw err;
      }
    }
  }

  // 3. Verificar referencias en rondas activas
  if (state.rounds) {
    const inActiveRound = state.rounds.some((r) => r.snapshot?.penaltyDefinitions?.some((p) => p.id === canonicalId));
    if (inActiveRound) {
      const err = new Error(`No se puede eliminar la falta "${existing.name}": está en uso por una ronda con snapshot.`);
      (err as any).statusCode = 409;
      throw err;
    }
  }

  // 4. Verificar referencias en calificaciones registradas
  if (state.scores) {
    const inScores = state.scores.some((s: any) => {
      if (s.penaltyDefinitionId === canonicalId) return true;
      if (Array.isArray(s.penalties) && s.penalties.some((p: any) => p.penaltyDefinitionId === canonicalId)) return true;
      return false;
    });
    if (inScores) {
      const err = new Error(`No se puede eliminar la falta "${existing.name}": existen calificaciones históricas que la referencian. Desactívela en su lugar.`);
      (err as any).statusCode = 409;
      throw err;
    }
  }

  // Eliminación segura
  state.penaltyDefinitions.splice(existingIndex, 1);

  // Retirar de version.penaltyDefinitionIds
  if (version?.penaltyDefinitionIds) {
    version.penaltyDefinitionIds = version.penaltyDefinitionIds.filter((pid) => pid !== canonicalId);
  }

  state.version = (state.version || 0) + 1;

  if (!options.skipAudit) {
    appendPenaltyAuditLog(state, {
      action: 'penalty_definition_deleted',
      entityId: canonicalId,
      actor,
      details: { rulesetVersionId: existing.rulesetVersionId, code: existing.code, name: existing.name },
    });
  }

  return { success: true, deletedId: canonicalId };
}

export function reorderPenaltyDefinitions(
  state: AppDatabaseState,
  payload: ReorderPenaltyDefinitionsPayload,
  actor: ActorContext,
  options: PenaltyEngineOperationOptions = {}
): PenaltyDefinition[] {
  if (!payload || typeof payload !== 'object') {
    const err = new Error('El payload de reordenamiento debe ser un objeto.');
    (err as any).statusCode = 400;
    throw err;
  }

  const { rulesetVersionId, penaltyDefinitionIds } = payload;
  if (!rulesetVersionId || typeof rulesetVersionId !== 'string') {
    const err = new Error('rulesetVersionId es obligatorio.');
    (err as any).statusCode = 400;
    throw err;
  }

  if (!Array.isArray(penaltyDefinitionIds)) {
    const err = new Error('penaltyDefinitionIds debe ser un arreglo de identificadores.');
    (err as any).statusCode = 400;
    throw err;
  }

  const version = state.rulesetVersions?.find((rv) => rv.id === rulesetVersionId);
  if (!version) {
    const err = new Error(`La versión de reglamento "${rulesetVersionId}" no existe.`);
    (err as any).statusCode = 404;
    throw err;
  }

  if (isRulesetVersionLocked(version.id, state) || version.status === 'locked' || version.status === 'archived') {
    const err = new Error(`No se puede reordenar el catálogo: la versión "${version.name}" está bloqueada.`);
    (err as any).statusCode = 409;
    throw err;
  }

  const definitions = state.penaltyDefinitions || [];
  const versionDefs = definitions.filter((d) => d.rulesetVersionId === rulesetVersionId);
  const versionDefIds = new Set(versionDefs.map((d) => d.id));

  // Verificar que todos los IDs pertenezcan a esta versión
  for (const id of penaltyDefinitionIds) {
    const canon = canonicalPenaltyId(id);
    if (!versionDefIds.has(canon)) {
      const err = new Error(`La falta con ID "${id}" no pertenece a la versión "${rulesetVersionId}".`);
      (err as any).statusCode = 400;
      throw err;
    }
  }

  // Reasignar displayOrder
  penaltyDefinitionIds.forEach((id, index) => {
    const canon = canonicalPenaltyId(id);
    const def = versionDefs.find((d) => d.id === canon);
    if (def) {
      def.displayOrder = index;
      def.updatedAt = new Date().toISOString();
    }
  });

  // Actualizar también version.penaltyDefinitionIds en el mismo orden
  version.penaltyDefinitionIds = penaltyDefinitionIds.map(canonicalPenaltyId);

  state.version = (state.version || 0) + 1;

  if (!options.skipAudit) {
    appendPenaltyAuditLog(state, {
      action: 'penalty_definitions_reordered',
      entityId: rulesetVersionId,
      actor,
      details: { rulesetVersionId, orderedIds: version.penaltyDefinitionIds },
    });
  }

  return versionDefs.sort((a, b) => a.displayOrder - b.displayOrder);
}

// ============================================================================
// 3. RESOLUCIÓN DE CATÁLOGO Y POLÍTICA EFECTIVA
// ============================================================================

export interface ResolveEffectivePenaltyOptions {
  roundId?: string;
  modalityId?: string;
  categoryId?: string;
  rulesetVersionId?: string;
}

export function resolveEffectivePenaltyCatalog(
  state: AppDatabaseState,
  options: ResolveEffectivePenaltyOptions = {}
): {
  catalog: PenaltyDefinition[];
  policy: PenaltyPolicyConfig;
  source: 'snapshot' | 'ruleset_version' | 'active_edition' | 'state_definitions' | 'legacy_seed';
  rulesetVersionId?: string;
} {
  // Tier 1: RoundSnapshot congelado
  if (options.roundId) {
    const snap = state.roundSnapshots?.[options.roundId];
    if (snap?.penaltyDefinitions) {
      return {
        catalog: JSON.parse(JSON.stringify(snap.penaltyDefinitions)),
        policy: {
          signConvention: 'deduction_positive',
          deductionMethod: snap.rubric?.penaltyDeductionMethod || 'per_judge',
          minPenalty: snap.scoringScale?.minScore ? 0.01 : undefined,
          maxPenalty: undefined,
        },
        source: 'snapshot',
        rulesetVersionId: snap.rulesetVersionId,
      };
    }
  }

  let matchedVersion: RulesetVersion | undefined;

  // Tier 2: RulesetVersion explícito o derivado de la ronda / modalidad
  if (options.rulesetVersionId && state.rulesetVersions) {
    matchedVersion = state.rulesetVersions.find((rv) => rv.id === options.rulesetVersionId);
  } else if (options.roundId && state.rounds) {
    const round = state.rounds.find((r) => r.id === options.roundId || r.modalityId === options.roundId);
    if (round?.rulesetVersionId && state.rulesetVersions) {
      matchedVersion = state.rulesetVersions.find((rv) => rv.id === round.rulesetVersionId);
    }
  }

  // Tier 3: RulesetVersion activa de la edición
  if (!matchedVersion && state.editions?.[0]?.activeRulesetVersionId && state.rulesetVersions) {
    matchedVersion = state.rulesetVersions.find((rv) => rv.id === state.editions![0].activeRulesetVersionId);
  }

  if (matchedVersion) {
    const definitions = state.penaltyDefinitions || [];
    let resolvedCatalog: PenaltyDefinition[];

    if (Array.isArray(matchedVersion.penaltyDefinitionIds)) {
      // Regla inviolable: si penaltyDefinitionIds es un array explícito (incluso []), se respeta estrictamente
      const ids = matchedVersion.penaltyDefinitionIds.map(canonicalPenaltyId);
      resolvedCatalog = definitions.filter((d) => ids.includes(d.id));
    } else {
      resolvedCatalog = definitions.filter((d) => d.rulesetVersionId === matchedVersion!.id);
    }

    return {
      catalog: resolvedCatalog.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0)),
      policy: matchedVersion.penaltyPolicy || {
        signConvention: 'deduction_positive',
        deductionMethod: 'per_judge',
      },
      source: 'ruleset_version',
      rulesetVersionId: matchedVersion.id,
    };
  }

  // Tier 4: Definiciones generales si existen en el estado
  if (state.penaltyDefinitions && state.penaltyDefinitions.length > 0) {
    return {
      catalog: [...state.penaltyDefinitions].sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0)),
      policy: {
        signConvention: 'deduction_positive',
        deductionMethod: 'per_judge',
      },
      source: 'state_definitions',
    };
  }

  // Tier 5: Semilla por defecto SOLO para bases v1 sin versiones de reglamento
  return {
    catalog: [...INITIAL_PENALTY_DEFINITIONS],
    policy: {
      signConvention: 'deduction_positive',
      deductionMethod: 'per_judge',
      minPenalty: 0.1,
      maxPenalty: 10,
    },
    source: 'legacy_seed',
  };
}

// ============================================================================
// 4. VALIDACIÓN DE CALIFICACIÓN Y ANTI-FALSIFICACIÓN
// ============================================================================

export interface JudgePenaltyValidationInput {
  roundId?: string;
  modalityId?: string;
  judgeId: string;
  dancerId: string;
  penalty: number;
  penaltyDefinitionId?: string;
  penaltyReason?: string;
  criteriaAverage: number;
  minScore: number;
}

export function validateJudgePenaltySubmission(
  state: AppDatabaseState,
  input: JudgePenaltyValidationInput
): { valid: boolean; error?: string; authoritativeDefinition?: PenaltyDefinition; instance?: PenaltyInstance } {
  const { roundId, modalityId, penalty, penaltyDefinitionId, penaltyReason, criteriaAverage, minScore } = input;

  if (typeof penalty !== 'number' || isNaN(penalty) || !Number.isFinite(penalty)) {
    return { valid: false, error: 'La penalización debe ser un número finito válido.' };
  }

  if (penalty < 0) {
    return { valid: false, error: 'La penalización no puede ser un valor negativo.' };
  }

  if (!hasMaxTwoDecimals(penalty)) {
    return { valid: false, error: 'La penalización no puede tener más de dos decimales.' };
  }

  // Resolver catálogo y política efectiva para esta ronda
  const effective = resolveEffectivePenaltyCatalog(state, { roundId, modalityId });
  const { catalog, policy } = effective;

  let authoritativeDef: PenaltyDefinition | undefined;

  if (penaltyDefinitionId) {
    const canonId = canonicalPenaltyId(penaltyDefinitionId);
    authoritativeDef = catalog.find((d) => d.id === canonId);

    if (!authoritativeDef) {
      return {
        valid: false,
        error: `La penalización "${penaltyDefinitionId}" no existe en el catálogo reglamentario de esta ronda.`,
      };
    }

    if (authoritativeDef.active === false || authoritativeDef.status === 'deactivated' || authoritativeDef.status === 'archived') {
      return {
        valid: false,
        error: `La falta reglamentaria "${authoritativeDef.name}" (${authoritativeDef.code}) está inactiva o archivada y no puede ser aplicada.`,
      };
    }

    // Comprobación anti-falsificación de deducción: el cliente no puede alterar el valor configurado
    if (Math.abs(penalty - authoritativeDef.deduction) > 0.001) {
      return {
        valid: false,
        error: `Deducción falsificada detectada: la falta "${authoritativeDef.name}" tiene una deducción reglamentaria de ${authoritativeDef.deduction.toFixed(2)}, pero se envió ${penalty.toFixed(2)}.`,
      };
    }
  }

  // Validar límites de política si aplica
  if (penalty > 0) {
    if (policy.minPenalty !== undefined && policy.minPenalty > 0 && penalty < policy.minPenalty) {
      return {
        valid: false,
        error: `La penalización (${penalty.toFixed(2)}) es inferior a la deducción mínima permitida (${policy.minPenalty.toFixed(2)}).`,
      };
    }
    if (policy.maxPenalty !== undefined && policy.maxPenalty > 0 && penalty > policy.maxPenalty) {
      return {
        valid: false,
        error: `La penalización (${penalty.toFixed(2)}) supera el límite máximo permitido (${policy.maxPenalty.toFixed(2)}).`,
      };
    }
  }

  // Validar nota neta resultante
  const net = Math.round((criteriaAverage - penalty) * 100) / 100;
  if (net < minScore && penalty > 0) {
    return {
      valid: false,
      error: `La penalización (${penalty.toFixed(2)}) reduce la nota a ${net.toFixed(2)}, por debajo del mínimo permitido (${minScore.toFixed(2)}).`,
    };
  }

  let instance: PenaltyInstance | undefined;
  if (penalty > 0) {
    instance = {
      id: generatePenaltyInstanceId(),
      roundId,
      participantId: input.dancerId,
      judgeId: input.judgeId,
      penaltyDefinitionId: authoritativeDef?.id,
      code: authoritativeDef?.code,
      name: authoritativeDef?.name || penaltyReason || 'Falta reglamentaria',
      deduction: penalty,
      reason: penaltyReason,
      appliedAt: new Date().toISOString(),
    };
  }

  return { valid: true, authoritativeDefinition: authoritativeDef, instance };
}

// ============================================================================
// 5. REGISTRO EN BITÁCORA DE AUDITORÍA
// ============================================================================

function appendPenaltyAuditLog(
  state: AppDatabaseState,
  entry: {
    action: string;
    entityId: string;
    actor: ActorContext;
    details: Record<string, unknown>;
  }
) {
  if (!state.auditLog) {
    state.auditLog = [];
  }

  const logEntry = {
    id: `aud-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
    userId: entry.actor.userId,
    userName: entry.actor.userName || entry.actor.userId,
    role: entry.actor.userRole,
    action: entry.action,
    entityType: 'penalty_definition',
    entityId: entry.entityId,
    details: entry.details,
  };

  state.auditLog.push(logEntry as any);
}
