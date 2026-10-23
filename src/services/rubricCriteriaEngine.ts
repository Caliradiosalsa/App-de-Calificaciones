/**
 * Motor Canónico de Rúbricas y Criterios de Evaluación (Step 3C).
 *
 * Principios Arquitectónicos:
 * 1. Multicompetencia y Multirreglamento: Diferentes certámenes y modalidades
 *    pueden configurar sus propios criterios sin tocar código fuente.
 * 2. Inmutabilidad Estricta: Rúbricas bloqueadas o vinculadas a versiones de reglamento
 *    bloqueadas (RulesetVersion.isLocked) no admiten adición, edición, reordenamiento ni eliminación.
 * 3. Aislamiento Histórico: Las rondas con RoundSnapshot conservan su rúbrica inmutable
 *    incluso ante modificaciones posteriores del certamen.
 * 4. Ponderaciones Preservadas: RubricCriterion.weight se almacena y valida en configuración;
 *    su integración al cálculo canónico de resultados queda explícitamente diferida a la fase designada.
 * 5. Criterios como Semilla: INITIAL_CRITERIA sirve únicamente como migración/semilla v1;
 *    nunca se inyecta silenciosamente si una rúbrica define cero criterios explícitamente.
 */

import crypto from 'node:crypto';
import type {
  Rubric,
  RubricCriterion,
  CriteriaAggregationMethod,
  JudgePanelAggregationMethod,
  PenaltyDeductionMethod,
  PenaltyAuthorizationConfig,
  ScoringScaleConfig,
  DomainValidationResult,
  CreateRubricPayload,
  UpdateRubricPayload,
  CreateRubricCriterionPayload,
  UpdateRubricCriterionPayload,
} from '../types/domain.ts';
import type { AppDatabaseState, Criterion } from '../types/scoring.ts';
import { hasMaxTwoDecimals, INITIAL_CRITERIA } from '../types/scoring.ts';
import { isRulesetVersionLocked, resolveCompetitionConfiguration, type ActorContext } from './competitionEngine.ts';

// ============================================================================
// 1. VALIDACIONES DE DOMINIO PARA RÚBRICAS Y CRITERIOS
// ============================================================================

export function canonicalCriterionId(rawId: string): string {
  const match = /^crit(\d+)$/.exec(rawId);
  return match ? `crit-${match[1]}` : rawId;
}

export function validateRubricPayload(
  payload: unknown,
  state?: AppDatabaseState
): DomainValidationResult<CreateRubricPayload> {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['El payload de la rúbrica debe ser un objeto plano.'], error: 'El payload de la rúbrica debe ser un objeto plano.' };
  }

  const p = payload as Record<string, unknown>;

  // rulesetVersionId obligatorio
  if (!p.rulesetVersionId || typeof p.rulesetVersionId !== 'string' || p.rulesetVersionId.trim().length === 0) {
    errors.push('rulesetVersionId es obligatorio y debe ser una cadena no vacía.');
  } else if (state?.rulesetVersions && state.rulesetVersions.length > 0) {
    const rvExists = state.rulesetVersions.some((rv) => rv.id === p.rulesetVersionId);
    if (!rvExists) {
      errors.push(`La versión de reglamento con ID "${p.rulesetVersionId}" no existe.`);
    }
  }

  // name
  if (!p.name || typeof p.name !== 'string' || p.name.trim().length < 2) {
    errors.push('El nombre de la rúbrica debe tener al menos 2 caracteres.');
  } else if (p.name.trim().length > 120) {
    errors.push('El nombre de la rúbrica no puede exceder 120 caracteres.');
  }

  // criteriaAggregation
  const validCriteriaAgg: CriteriaAggregationMethod[] = ['arithmetic_mean', 'weighted_average', 'sum'];
  if (p.criteriaAggregation !== undefined && !validCriteriaAgg.includes(p.criteriaAggregation as CriteriaAggregationMethod)) {
    errors.push(`criteriaAggregation inválido. Opciones válidas: ${validCriteriaAgg.join(', ')}.`);
  }

  // judgePanelAggregation
  const validPanelAgg: JudgePanelAggregationMethod[] = ['arithmetic_mean', 'trimmed_olympic_mean', 'total_sum', 'median'];
  if (p.judgePanelAggregation !== undefined && !validPanelAgg.includes(p.judgePanelAggregation as JudgePanelAggregationMethod)) {
    errors.push(`judgePanelAggregation inválido. Opciones válidas: ${validPanelAgg.join(', ')}.`);
  }

  // scorePrecisionDecimals
  if (p.scorePrecisionDecimals !== undefined) {
    const dec = Number(p.scorePrecisionDecimals);
    if (!Number.isInteger(dec) || dec < 0 || dec > 4) {
      errors.push('scorePrecisionDecimals debe ser un entero entre 0 y 4.');
    }
  }

  // penaltyDeductionMethod
  const validDeduction: PenaltyDeductionMethod[] = ['per_judge', 'off_final_average'];
  if (p.penaltyDeductionMethod !== undefined && !validDeduction.includes(p.penaltyDeductionMethod as PenaltyDeductionMethod)) {
    errors.push(`penaltyDeductionMethod inválido. Opciones válidas: ${validDeduction.join(', ')}.`);
  }

  // criteria opcional
  if (p.criteria !== undefined && !Array.isArray(p.criteria)) {
    errors.push('criteria debe ser un arreglo de criterios.');
  }

  if (errors.length > 0) {
    return { valid: false, errors, error: errors.join(' ') };
  }

  return {
    valid: true,
    data: {
      id: typeof p.id === 'string' && p.id.trim().length > 0 ? p.id.trim() : undefined,
      rulesetVersionId: String(p.rulesetVersionId).trim(),
      editionId: typeof p.editionId === 'string' ? p.editionId.trim() : undefined,
      name: String(p.name).trim(),
      criteriaAggregation: (p.criteriaAggregation as CriteriaAggregationMethod) || 'arithmetic_mean',
      judgePanelAggregation: (p.judgePanelAggregation as JudgePanelAggregationMethod) || 'arithmetic_mean',
      scorePrecisionDecimals: p.scorePrecisionDecimals !== undefined ? Number(p.scorePrecisionDecimals) : 2,
      penaltyDeductionMethod: (p.penaltyDeductionMethod as PenaltyDeductionMethod) || 'per_judge',
      penaltyAuthorization: (p.penaltyAuthorization as PenaltyAuthorizationConfig) || {
        policy: 'judge_and_admin',
        authorizedRoles: ['judge', 'admin', 'superadmin'],
      },
      criteria: Array.isArray(p.criteria) ? (p.criteria as CreateRubricCriterionPayload[]) : undefined,
    },
  };
}

export function validateRubricCriterionPayload(
  payload: unknown,
  scaleConfig?: ScoringScaleConfig
): DomainValidationResult<CreateRubricCriterionPayload> {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['El payload del criterio debe ser un objeto plano.'], error: 'El payload del criterio debe ser un objeto plano.' };
  }

  const p = payload as Record<string, unknown>;

  // name
  if (!p.name || typeof p.name !== 'string' || p.name.trim().length < 2) {
    errors.push('El nombre del criterio debe tener al menos 2 caracteres.');
  } else if (p.name.trim().length > 100) {
    errors.push('El nombre del criterio no puede exceder 100 caracteres.');
  }

  // description
  if (p.description !== undefined && p.description !== null && typeof p.description !== 'string') {
    errors.push('La descripción del criterio debe ser una cadena de texto.');
  }

  // weight
  let weight = 1.0;
  if (p.weight !== undefined && p.weight !== null) {
    weight = Number(p.weight);
    if (!Number.isFinite(weight) || weight <= 0) {
      errors.push('El peso (weight) debe ser un número positivo mayor que 0.');
    } else if (!hasMaxTwoDecimals(weight)) {
      errors.push('El peso (weight) no puede tener más de dos decimales.');
    }
  }

  // scaleMin & scaleMax
  let scaleMin = scaleConfig?.minScore ?? 5.0;
  let scaleMax = scaleConfig?.maxScore ?? 10.0;

  if (p.scaleMin !== undefined && p.scaleMin !== null) {
    scaleMin = Number(p.scaleMin);
    if (!Number.isFinite(scaleMin) || scaleMin < 0) {
      errors.push('scaleMin debe ser un número finito no negativo.');
    } else if (!hasMaxTwoDecimals(scaleMin)) {
      errors.push('scaleMin no puede tener más de dos decimales.');
    }
  }

  if (p.scaleMax !== undefined && p.scaleMax !== null) {
    scaleMax = Number(p.scaleMax);
    if (!Number.isFinite(scaleMax) || scaleMax <= 0) {
      errors.push('scaleMax debe ser un número finito mayor que 0.');
    } else if (!hasMaxTwoDecimals(scaleMax)) {
      errors.push('scaleMax no puede tener más de dos decimales.');
    }
  }

  if (Number.isFinite(scaleMin) && Number.isFinite(scaleMax) && scaleMin >= scaleMax) {
    errors.push('scaleMin debe ser estrictamente menor que scaleMax.');
  }

  // stepIncrements
  let stepIncrements: number[] = scaleConfig?.stepIncrements || [0.25, 0.5];
  if (p.stepIncrements !== undefined && p.stepIncrements !== null) {
    if (!Array.isArray(p.stepIncrements) || p.stepIncrements.length === 0) {
      errors.push('stepIncrements debe ser un arreglo de números positivos.');
    } else {
      const validSteps: number[] = [];
      for (const step of p.stepIncrements) {
        const numStep = Number(step);
        if (!Number.isFinite(numStep) || numStep <= 0) {
          errors.push('Cada paso en stepIncrements debe ser un número positivo mayor que 0.');
          break;
        }
        validSteps.push(numStep);
      }
      stepIncrements = validSteps;
    }
  }

  // order
  let order = 1;
  if (p.order !== undefined && p.order !== null) {
    order = Number(p.order);
    if (!Number.isInteger(order) || order <= 0) {
      errors.push('order debe ser un entero positivo mayor que 0.');
    }
  }

  // active
  const active = p.active !== false;

  if (errors.length > 0) {
    return { valid: false, errors, error: errors.join(' ') };
  }

  return {
    valid: true,
    data: {
      id: typeof p.id === 'string' && p.id.trim().length > 0 ? canonicalCriterionId(p.id.trim()) : undefined,
      name: String(p.name).trim(),
      description: typeof p.description === 'string' ? p.description.trim() : undefined,
      weight,
      scaleMin,
      scaleMax,
      stepIncrements,
      order,
      active,
    },
  };
}

// ============================================================================
// 2. INMUTABILIDAD, CANDADOS Y PROTECCIÓN HISTÓRICA
// ============================================================================

export function isRubricLocked(state: AppDatabaseState, rubricId: string): boolean {
  if (!state.rubrics) return false;
  const rubric = state.rubrics.find((r) => r.id === rubricId);
  if (!rubric) return false;

  if (rubric.isLocked) return true;

  // Si la versión de reglamento está bloqueada, la rúbrica queda congelada
  if (rubric.rulesetVersionId && state.rulesetVersions) {
    const rv = state.rulesetVersions.find((v) => v.id === rubric.rulesetVersionId);
    if (rv && (rv.isLocked || rv.status === 'locked' || isRulesetVersionLocked(rv.id, state))) {
      return true;
    }
  }

  // Si alguna ronda activa o snapshot utiliza esta rúbrica
  if (state.roundSnapshots) {
    for (const snap of Object.values(state.roundSnapshots)) {
      if (snap?.rubric?.id === rubricId) {
        return true;
      }
    }
  }

  if (state.rounds) {
    for (const round of state.rounds) {
      if (round.snapshot?.rubric?.id === rubricId) {
        return true;
      }
      if (round.status && ['scoring', 'closed', 'finalized', 'published'].includes(round.status)) {
        if (round.rulesetVersionId === rubric.rulesetVersionId) {
          return true;
        }
      }
    }
  }

  return false;
}

export function canDeleteRubric(state: AppDatabaseState, rubricId: string): { canDelete: boolean; reason?: string } {
  if (!state.rubrics) {
    return { canDelete: false, reason: 'No existen rúbricas en el sistema.' };
  }

  const rubric = state.rubrics.find((r) => r.id === rubricId);
  if (!rubric) {
    return { canDelete: false, reason: `Rúbrica con ID "${rubricId}" no encontrada.` };
  }

  if (isRubricLocked(state, rubricId)) {
    return {
      canDelete: false,
      reason: `La rúbrica "${rubric.name}" (${rubricId}) está bloqueada (LOCKED) o en uso histórico y no puede eliminarse.`,
    };
  }

  // Si está asignada como rubricId activa en algún rulesetVersion
  if (state.rulesetVersions) {
    const referencingVersions = state.rulesetVersions.filter((rv) => rv.rubricId === rubricId);
    if (referencingVersions.length > 0) {
      return {
        canDelete: false,
        reason: `La rúbrica está vinculada a ${referencingVersions.length} versión(es) de reglamento (${referencingVersions.map((v) => v.name).join(', ')}).`,
      };
    }
  }

  return { canDelete: true };
}

export function canDeleteRubricCriterion(
  state: AppDatabaseState,
  rubricId: string,
  criterionId: string
): { canDelete: boolean; reason?: string } {
  if (isRubricLocked(state, rubricId)) {
    return {
      canDelete: false,
      reason: `La rúbrica "${rubricId}" está bloqueada (LOCKED) y sus criterios son inmutables.`,
    };
  }

  // Verificar si hay calificaciones registradas que dependan de este criterio
  if (state.scores && state.scores.length > 0) {
    const canonicalCid = canonicalCriterionId(criterionId);
    const scoreInUse = state.scores.some((s) => {
      if (s.criteriaScores) {
        return Object.keys(s.criteriaScores).some((k) => canonicalCriterionId(k) === canonicalCid);
      }
      return false;
    });

    if (scoreInUse) {
      return {
        canDelete: false,
        reason: `El criterio "${criterionId}" posee calificaciones históricas emitidas. Desactívelo en lugar de eliminarlo para preservar la integridad de datos.`,
      };
    }
  }

  return { canDelete: true };
}

// ============================================================================
// 3. OPERACIONES CRUD CANÓNICAS SOBRE RÚBRICAS
// ============================================================================

export function createRubric(
  state: AppDatabaseState,
  payload: CreateRubricPayload,
  _actor?: ActorContext
): Rubric {
  if (!state.rubrics) {
    state.rubrics = [];
  }

  const validation = validateRubricPayload(payload, state);
  if (!validation.valid) {
    throw new Error(`Validación fallida al crear rúbrica: ${validation.error}`);
  }

  const data = validation.data!;
  const id = data.id || `rubric-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  if (state.rubrics.some((r) => r.id === id)) {
    throw new Error(`Conflicto: Ya existe una rúbrica con el identificador "${id}".`);
  }

  // Resolver scaleConfig de la rulesetVersion padre para criterios por defecto
  let scaleConfig: ScoringScaleConfig | undefined;
  if (state.rulesetVersions) {
    const rv = state.rulesetVersions.find((v) => v.id === data.rulesetVersionId);
    if (rv) {
      scaleConfig = rv.scoringScale;
    }
  }

  // Procesar criterios iniciales si vienen en el payload
  const rubricCriteria: RubricCriterion[] = [];
  if (Array.isArray(data.criteria)) {
    let orderIndex = 1;
    for (const cPayload of data.criteria) {
      const cValidation = validateRubricCriterionPayload(cPayload, scaleConfig);
      if (!cValidation.valid) {
        throw new Error(`Validación de criterio fallida: ${cValidation.error}`);
      }
      const cData = cValidation.data!;
      const cId = cData.id || `crit-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      rubricCriteria.push({
        id: cId,
        rubricId: id,
        name: cData.name,
        description: cData.description,
        weight: cData.weight ?? 1.0,
        scaleMin: cData.scaleMin ?? scaleConfig?.minScore ?? 5.0,
        scaleMax: cData.scaleMax ?? scaleConfig?.maxScore ?? 10.0,
        stepIncrements: cData.stepIncrements || scaleConfig?.stepIncrements || [0.25, 0.5],
        order: cData.order ?? orderIndex++,
        active: cData.active !== false,
      });
    }
  }

  const newRubric: Rubric = {
    id,
    rulesetVersionId: data.rulesetVersionId,
    editionId: data.editionId,
    name: data.name,
    version: 1,
    isLocked: false,
    criteria: rubricCriteria,
    criteriaAggregation: data.criteriaAggregation || 'arithmetic_mean',
    judgePanelAggregation: data.judgePanelAggregation || 'arithmetic_mean',
    scorePrecisionDecimals: data.scorePrecisionDecimals ?? 2,
    penaltyDeductionMethod: data.penaltyDeductionMethod || 'per_judge',
    penaltyAuthorization: data.penaltyAuthorization || {
      policy: 'judge_and_admin',
      authorizedRoles: ['judge', 'admin', 'superadmin'],
    },
  };

  state.rubrics.push(newRubric);

  // Vincular a la rulesetVersion si no tenía rúbrica
  if (state.rulesetVersions) {
    const rv = state.rulesetVersions.find((v) => v.id === data.rulesetVersionId);
    if (rv && !rv.rubricId) {
      rv.rubricId = id;
    }
  }

  return newRubric;
}

export function updateRubric(
  state: AppDatabaseState,
  rubricId: string,
  payload: UpdateRubricPayload,
  _actor?: ActorContext
): { updated: Rubric; previous: Rubric } {
  if (!state.rubrics) {
    state.rubrics = [];
  }

  const index = state.rubrics.findIndex((r) => r.id === rubricId);
  if (index === -1) {
    throw new Error(`Rúbrica con ID "${rubricId}" no encontrada.`);
  }

  if (isRubricLocked(state, rubricId)) {
    throw new Error(`Operación rechazada: La rúbrica "${state.rubrics[index].name}" (${rubricId}) está bloqueada (LOCKED) y es inmutable. Clone la rúbrica o cree una nueva versión.`);
  }

  const previous = JSON.parse(JSON.stringify(state.rubrics[index])) as Rubric;
  const current = state.rubrics[index];

  if (payload.name !== undefined) {
    if (typeof payload.name !== 'string' || payload.name.trim().length < 2) {
      throw new Error('El nombre de la rúbrica debe tener al menos 2 caracteres.');
    }
    if (payload.name.trim().length > 120) {
      throw new Error('El nombre de la rúbrica no puede exceder 120 caracteres.');
    }
    current.name = payload.name.trim();
  }

  if (payload.criteriaAggregation !== undefined) {
    const valid: CriteriaAggregationMethod[] = ['arithmetic_mean', 'weighted_average', 'sum'];
    if (!valid.includes(payload.criteriaAggregation)) {
      throw new Error(`criteriaAggregation inválido: ${payload.criteriaAggregation}`);
    }
    current.criteriaAggregation = payload.criteriaAggregation;
  }

  if (payload.judgePanelAggregation !== undefined) {
    const valid: JudgePanelAggregationMethod[] = ['arithmetic_mean', 'trimmed_olympic_mean', 'total_sum', 'median'];
    if (!valid.includes(payload.judgePanelAggregation)) {
      throw new Error(`judgePanelAggregation inválido: ${payload.judgePanelAggregation}`);
    }
    current.judgePanelAggregation = payload.judgePanelAggregation;
  }

  if (payload.scorePrecisionDecimals !== undefined) {
    const dec = Number(payload.scorePrecisionDecimals);
    if (!Number.isInteger(dec) || dec < 0 || dec > 4) {
      throw new Error('scorePrecisionDecimals debe ser un entero entre 0 y 4.');
    }
    current.scorePrecisionDecimals = dec;
  }

  if (payload.penaltyDeductionMethod !== undefined) {
    const valid: PenaltyDeductionMethod[] = ['per_judge', 'off_final_average'];
    if (!valid.includes(payload.penaltyDeductionMethod)) {
      throw new Error(`penaltyDeductionMethod inválido: ${payload.penaltyDeductionMethod}`);
    }
    current.penaltyDeductionMethod = payload.penaltyDeductionMethod;
  }

  if (payload.penaltyAuthorization !== undefined) {
    current.penaltyAuthorization = payload.penaltyAuthorization;
  }

  current.version = (current.version || 1) + 1;

  return { updated: current, previous };
}

export function lockRubric(
  state: AppDatabaseState,
  rubricId: string,
  _actor?: ActorContext
): Rubric {
  if (!state.rubrics) {
    state.rubrics = [];
  }

  const rubric = state.rubrics.find((r) => r.id === rubricId);
  if (!rubric) {
    throw new Error(`Rúbrica con ID "${rubricId}" no encontrada.`);
  }

  rubric.isLocked = true;
  return rubric;
}

export function safeDeleteRubric(
  state: AppDatabaseState,
  rubricId: string,
  _actor?: ActorContext
): Rubric {
  const check = canDeleteRubric(state, rubricId);
  if (!check.canDelete) {
    throw new Error(`No se puede eliminar la rúbrica: ${check.reason}`);
  }

  const index = state.rubrics!.findIndex((r) => r.id === rubricId);
  const deleted = state.rubrics!.splice(index, 1)[0];

  // Desvincular de rulesetVersions si correspondía
  if (state.rulesetVersions) {
    for (const rv of state.rulesetVersions) {
      if (rv.rubricId === rubricId) {
        delete rv.rubricId;
      }
    }
  }

  return deleted;
}

export function cloneRubric(
  state: AppDatabaseState,
  sourceRubricId: string,
  targetRulesetVersionId: string,
  _actor?: ActorContext,
  newName?: string
): Rubric {
  if (!state.rubrics) {
    state.rubrics = [];
  }

  const source = state.rubrics.find((r) => r.id === sourceRubricId);
  if (!source) {
    throw new Error(`Rúbrica origen con ID "${sourceRubricId}" no encontrada.`);
  }

  const newId = `rubric-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const clonedCriteria: RubricCriterion[] = (source.criteria || []).map((c) => ({
    ...JSON.parse(JSON.stringify(c)),
    id: `crit-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    rubricId: newId,
  }));

  const cloned: Rubric = {
    ...JSON.parse(JSON.stringify(source)),
    id: newId,
    rulesetVersionId: targetRulesetVersionId,
    name: newName || `${source.name} (Copia)`,
    version: 1,
    isLocked: false,
    criteria: clonedCriteria,
  };

  state.rubrics.push(cloned);

  if (state.rulesetVersions) {
    const rv = state.rulesetVersions.find((v) => v.id === targetRulesetVersionId);
    if (rv && !rv.rubricId) {
      rv.rubricId = newId;
    }
  }

  return cloned;
}

// ============================================================================
// 4. OPERACIONES CANÓNICAS SOBRE CRITERIOS DE RÚBRICA
// ============================================================================

export function createRubricCriterion(
  state: AppDatabaseState,
  rubricId: string,
  payload: CreateRubricCriterionPayload,
  _actor?: ActorContext
): RubricCriterion {
  if (!state.rubrics) {
    state.rubrics = [];
  }

  const rubric = state.rubrics.find((r) => r.id === rubricId);
  if (!rubric) {
    throw new Error(`Rúbrica con ID "${rubricId}" no encontrada.`);
  }

  if (isRubricLocked(state, rubricId)) {
    throw new Error(`Operación rechazada: La rúbrica "${rubric.name}" (${rubricId}) está bloqueada (LOCKED) y sus criterios son inmutables.`);
  }

  // Obtener scaleConfig para validación
  let scaleConfig: ScoringScaleConfig | undefined;
  if (state.rulesetVersions) {
    const rv = state.rulesetVersions.find((v) => v.id === rubric.rulesetVersionId);
    if (rv) {
      scaleConfig = rv.scoringScale;
    }
  }

  const validation = validateRubricCriterionPayload(payload, scaleConfig);
  if (!validation.valid) {
    throw new Error(`Validación de criterio fallida: ${validation.error}`);
  }

  const data = validation.data!;
  const criterionId = data.id || `crit-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

  if (rubric.criteria.some((c) => c.id === criterionId)) {
    throw new Error(`Conflicto: Ya existe un criterio con ID "${criterionId}" en esta rúbrica.`);
  }

  // Asignar order determinista al final si no se especificó o colisiona
  let maxOrder = 0;
  for (const c of rubric.criteria) {
    if (c.order > maxOrder) maxOrder = c.order;
  }
  const nextOrder = data.order && !rubric.criteria.some((c) => c.order === data.order)
    ? data.order
    : maxOrder + 1;

  const newCriterion: RubricCriterion = {
    id: criterionId,
    rubricId,
    name: data.name,
    description: data.description,
    weight: data.weight ?? 1.0,
    scaleMin: data.scaleMin ?? scaleConfig?.minScore ?? 5.0,
    scaleMax: data.scaleMax ?? scaleConfig?.maxScore ?? 10.0,
    stepIncrements: data.stepIncrements || scaleConfig?.stepIncrements || [0.25, 0.5],
    order: nextOrder,
    active: data.active !== false,
  };

  rubric.criteria.push(newCriterion);
  rubric.version = (rubric.version || 1) + 1;

  return newCriterion;
}

export function updateRubricCriterion(
  state: AppDatabaseState,
  rubricId: string,
  criterionId: string,
  payload: UpdateRubricCriterionPayload,
  _actor?: ActorContext
): { updated: RubricCriterion; previous: RubricCriterion } {
  if (!state.rubrics) {
    state.rubrics = [];
  }

  const rubric = state.rubrics.find((r) => r.id === rubricId);
  if (!rubric) {
    throw new Error(`Rúbrica con ID "${rubricId}" no encontrada.`);
  }

  if (isRubricLocked(state, rubricId)) {
    throw new Error(`Operación rechazada: La rúbrica "${rubric.name}" (${rubricId}) está bloqueada (LOCKED) y sus criterios son inmutables.`);
  }

  const canonicalTargetId = canonicalCriterionId(criterionId);
  const criterionIndex = rubric.criteria.findIndex((c) => canonicalCriterionId(c.id) === canonicalTargetId);
  if (criterionIndex === -1) {
    throw new Error(`Criterio con ID "${criterionId}" no encontrado en la rúbrica "${rubric.name}".`);
  }

  const previous = JSON.parse(JSON.stringify(rubric.criteria[criterionIndex])) as RubricCriterion;
  const current = rubric.criteria[criterionIndex];

  if (payload.name !== undefined) {
    if (typeof payload.name !== 'string' || payload.name.trim().length < 2) {
      throw new Error('El nombre del criterio debe tener al menos 2 caracteres.');
    }
    if (payload.name.trim().length > 100) {
      throw new Error('El nombre del criterio no puede exceder 100 caracteres.');
    }
    current.name = payload.name.trim();
  }

  if (payload.description !== undefined) {
    current.description = payload.description ? payload.description.trim() : undefined;
  }

  if (payload.weight !== undefined) {
    const w = Number(payload.weight);
    if (!Number.isFinite(w) || w <= 0) {
      throw new Error('El peso (weight) debe ser un número positivo mayor que 0.');
    }
    if (!hasMaxTwoDecimals(w)) {
      throw new Error('El peso (weight) no puede tener más de dos decimales.');
    }
    current.weight = w;
  }

  if (payload.scaleMin !== undefined) {
    const sMin = Number(payload.scaleMin);
    if (!Number.isFinite(sMin) || sMin < 0) {
      throw new Error('scaleMin debe ser un número finito no negativo.');
    }
    if (!hasMaxTwoDecimals(sMin)) {
      throw new Error('scaleMin no puede tener más de dos decimales.');
    }
    current.scaleMin = sMin;
  }

  if (payload.scaleMax !== undefined) {
    const sMax = Number(payload.scaleMax);
    if (!Number.isFinite(sMax) || sMax <= 0) {
      throw new Error('scaleMax debe ser un número finito mayor que 0.');
    }
    if (!hasMaxTwoDecimals(sMax)) {
      throw new Error('scaleMax no puede tener más de dos decimales.');
    }
    current.scaleMax = sMax;
  }

  if (current.scaleMin >= current.scaleMax) {
    throw new Error('scaleMin debe ser estrictamente menor que scaleMax.');
  }

  if (payload.stepIncrements !== undefined) {
    if (!Array.isArray(payload.stepIncrements) || payload.stepIncrements.length === 0) {
      throw new Error('stepIncrements debe ser un arreglo no vacío de números positivos.');
    }
    current.stepIncrements = payload.stepIncrements.map(Number);
  }

  if (payload.order !== undefined) {
    const ord = Number(payload.order);
    if (!Number.isInteger(ord) || ord <= 0) {
      throw new Error('order debe ser un entero positivo mayor que 0.');
    }
    current.order = ord;
  }

  if (payload.active !== undefined) {
    current.active = Boolean(payload.active);
  }

  rubric.version = (rubric.version || 1) + 1;

  return { updated: current, previous };
}

export function activateRubricCriterion(
  state: AppDatabaseState,
  rubricId: string,
  criterionId: string,
  actor?: ActorContext
): RubricCriterion {
  const result = updateRubricCriterion(state, rubricId, criterionId, { active: true }, actor);
  return result.updated;
}

export function deactivateRubricCriterion(
  state: AppDatabaseState,
  rubricId: string,
  criterionId: string,
  actor?: ActorContext
): RubricCriterion {
  const result = updateRubricCriterion(state, rubricId, criterionId, { active: false }, actor);
  return result.updated;
}

export function safeDeleteRubricCriterion(
  state: AppDatabaseState,
  rubricId: string,
  criterionId: string,
  _actor?: ActorContext
): RubricCriterion {
  if (!state.rubrics) {
    state.rubrics = [];
  }

  const rubric = state.rubrics.find((r) => r.id === rubricId);
  if (!rubric) {
    throw new Error(`Rúbrica con ID "${rubricId}" no encontrada.`);
  }

  const check = canDeleteRubricCriterion(state, rubricId, criterionId);
  if (!check.canDelete) {
    throw new Error(`No se puede eliminar el criterio: ${check.reason}`);
  }

  const canonicalTargetId = canonicalCriterionId(criterionId);
  const criterionIndex = rubric.criteria.findIndex((c) => canonicalCriterionId(c.id) === canonicalTargetId);
  if (criterionIndex === -1) {
    throw new Error(`Criterio con ID "${criterionId}" no encontrado en la rúbrica "${rubric.name}".`);
  }

  const deleted = rubric.criteria.splice(criterionIndex, 1)[0];
  rubric.version = (rubric.version || 1) + 1;

  return deleted;
}

export function reorderRubricCriteria(
  state: AppDatabaseState,
  rubricId: string,
  orderedCriterionIds: string[],
  _actor?: ActorContext
): RubricCriterion[] {
  if (!state.rubrics) {
    state.rubrics = [];
  }

  const rubric = state.rubrics.find((r) => r.id === rubricId);
  if (!rubric) {
    throw new Error(`Rúbrica con ID "${rubricId}" no encontrada.`);
  }

  if (isRubricLocked(state, rubricId)) {
    throw new Error(`Operación rechazada: La rúbrica "${rubric.name}" (${rubricId}) está bloqueada (LOCKED) y sus criterios son inmutables.`);
  }

  if (!Array.isArray(orderedCriterionIds) || orderedCriterionIds.length === 0) {
    throw new Error('orderedCriterionIds debe ser un arreglo no vacío con los IDs de criterios a reordenar.');
  }

  // Validar unicidad en orderedCriterionIds
  const normalizedIds = orderedCriterionIds.map(canonicalCriterionId);
  const uniqueSet = new Set(normalizedIds);
  if (uniqueSet.size !== normalizedIds.length) {
    throw new Error('orderedCriterionIds contiene IDs duplicados.');
  }

  // Verificar que todos los IDs pertenezcan a la rúbrica
  for (const id of normalizedIds) {
    if (!rubric.criteria.some((c) => canonicalCriterionId(c.id) === id)) {
      throw new Error(`El criterio "${id}" no pertenece a la rúbrica "${rubric.name}".`);
    }
  }

  // Reasignar orden determinista
  let currentOrder = 1;
  for (const id of normalizedIds) {
    const crit = rubric.criteria.find((c) => canonicalCriterionId(c.id) === id);
    if (crit) {
      crit.order = currentOrder++;
    }
  }

  // Cualquier criterio no listado explícitamente se coloca al final
  for (const crit of rubric.criteria) {
    if (!normalizedIds.includes(canonicalCriterionId(crit.id))) {
      crit.order = currentOrder++;
    }
  }

  // Ordenar en sitio por order ascendente
  rubric.criteria.sort((a, b) => a.order - b.order);
  rubric.version = (rubric.version || 1) + 1;

  return rubric.criteria;
}

// ============================================================================
// 5. RESOLUCIÓN CANÓNICA DE RÚBRICA EFECTIVA
// ============================================================================

export interface ResolveEffectiveRubricOptions {
  roundId?: string;
  modalityId?: string;
  categoryId?: string;
  rulesetVersionId?: string;
  editionId?: string;
}

export function resolveEffectiveRubric(
  state: AppDatabaseState,
  options: ResolveEffectiveRubricOptions = {}
): Rubric {
  // 1. Prioridad Máxima: RoundSnapshot captured rubric
  if (options.roundId) {
    if (state.roundSnapshots?.[options.roundId]?.rubric) {
      return state.roundSnapshots[options.roundId].rubric;
    }
    if (state.rounds) {
      const round = state.rounds.find((r) => r.id === options.roundId);
      if (round?.snapshot?.rubric) {
        return round.snapshot.rubric;
      }
    }
  }

  // 2. Si se especificó rulesetVersionId directo
  if (options.rulesetVersionId && state.rubrics) {
    const byVersion = state.rubrics.find((r) => r.rulesetVersionId === options.rulesetVersionId);
    if (byVersion) return byVersion;
    if (state.rulesetVersions) {
      const rv = state.rulesetVersions.find((v) => v.id === options.rulesetVersionId);
      if (rv?.rubricId) {
        const byId = state.rubrics.find((r) => r.id === rv.rubricId);
        if (byId) return byId;
      }
    }
  }

  // 3. Resolución jerárquica a través de competitionEngine
  let resolvedEditionId = options.editionId;
  let resolvedRoundId = options.roundId;

  if (!resolvedRoundId && options.categoryId && options.modalityId && state.rounds) {
    const r = state.rounds.find(
      (rnd) =>
        (rnd.categoryId === options.categoryId && rnd.modalityId === options.modalityId) ||
        rnd.legacyRoundKey === `${options.categoryId}_${options.modalityId}`
    );
    if (r) {
      resolvedRoundId = r.id;
    }
  }

  if (!resolvedEditionId && options.categoryId && state.categories) {
    const cat = state.categories.find((c) => c.id === options.categoryId);
    if (cat?.editionId) {
      resolvedEditionId = cat.editionId;
    }
  }

  const resolved = resolveCompetitionConfiguration(state, {
    roundId: resolvedRoundId,
    editionId: resolvedEditionId,
    rulesetVersionId: options.rulesetVersionId,
  });

  if (resolved.rubric) {
    return resolved.rubric;
  }

  // 4. Si existen rúbricas en el estado, tomar la primera disponible
  if (state.rubrics && state.rubrics.length > 0) {
    return state.rubrics[0];
  }

  // 5. Fallback retrocompatible v1: sintetizar a partir de state.criteria
  const criteriaList: Criterion[] = Array.isArray(state.criteria) ? state.criteria : INITIAL_CRITERIA;
  const minScore = state.competition?.minScore ?? 5.0;
  const maxScore = state.competition?.maxScore ?? 10.0;
  const stepIncrements = state.competition?.stepIncrements || [0.25, 0.5];

  const syntheticCriteria: RubricCriterion[] = criteriaList.map((c, idx) => ({
    id: canonicalCriterionId(c.id),
    rubricId: 'rubric-fallback-legacy',
    name: c.name,
    description: c.name,
    weight: 1.0,
    scaleMin: minScore,
    scaleMax: maxScore,
    stepIncrements,
    order: c.order ?? idx + 1,
    active: c.active !== false,
  }));

  return {
    id: 'rubric-fallback-legacy',
    rulesetVersionId: 'ruleset-legacy-v1',
    name: 'Rúbrica Estándar (Fallback)',
    version: 1,
    isLocked: false,
    criteria: syntheticCriteria,
    criteriaAggregation: 'arithmetic_mean',
    judgePanelAggregation: 'arithmetic_mean',
    scorePrecisionDecimals: 2,
    penaltyDeductionMethod: 'per_judge',
    penaltyAuthorization: {
      policy: 'judge_and_admin',
      authorizedRoles: ['judge', 'admin', 'superadmin'],
    },
  };
}
