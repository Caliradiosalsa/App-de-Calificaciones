/**
 * Motor Canónico de Configuración de Competencias, Ediciones y Reglamentos (Step 3B).
 *
 * Principios:
 * 1. Multicompetencia y multiedición aisladas sin fugas cruzadas.
 * 2. Inmutabilidad estricta de versiones bloqueadas (RulesetVersion.isLocked).
 * 3. Ciclo de vida explícito de versiones: DRAFT, ACTIVE, LOCKED, ARCHIVED.
 * 4. Activación atómica con validación completa de escala, rúbrica y penalizaciones.
 * 5. Protección histórica: nunca eliminar dependencias de rondas concluidas o congeladas.
 * 6. Sin suposiciones globales universales (sin escalas fijas 5-10 ni penalizaciones fijas 0.30).
 */

import crypto from 'node:crypto';
import type {
  CompetitionProfile,
  CompetitionStatus,
  CompetitionEdition,
  EditionStatus,
  Ruleset,
  RulesetStatus,
  RulesetVersion,
  RulesetVersionStatus,
  ScoringScaleConfig,
  PenaltyPolicyConfig,
  PenaltyDefinition,
  Rubric,
  Round,
  RoundSnapshot,
  DomainValidationResult,
  CreateCompetitionPayload,
  UpdateCompetitionPayload,
  CreateEditionPayload,
  UpdateEditionPayload,
  CreateRulesetPayload,
  UpdateRulesetPayload,
  CreateRulesetVersionPayload,
  UpdateRulesetVersionPayload,
  DomainUserRole,
} from '../types/domain.ts';
import type { AppDatabaseState } from '../types/scoring.ts';
import { INITIAL_PENALTY_DEFINITIONS, DEFAULT_LEGACY_RULESET_VERSION_ID, hasMaxTwoDecimals } from '../types/scoring.ts';

export interface ActorContext {
  userId: string;
  userName: string;
  userRole: DomainUserRole;
}

// ============================================================================
// 1. VALIDACIONES CANÓNICAS DE DOMINIO
// ============================================================================

export function validateScoringScaleConfig(scale: unknown): DomainValidationResult<ScoringScaleConfig> {
  const errors: string[] = [];
  if (!scale || typeof scale !== 'object' || Array.isArray(scale)) {
    return { valid: false, errors: ['scoringScale debe ser un objeto plano.'], error: 'scoringScale debe ser un objeto plano.' };
  }

  const s = scale as Record<string, unknown>;
  const minScore = Number(s.minScore);
  const maxScore = Number(s.maxScore);

  if (s.minScore === undefined || !Number.isFinite(minScore)) {
    errors.push('minScore debe ser un número finito.');
  }
  if (s.maxScore === undefined || !Number.isFinite(maxScore)) {
    errors.push('maxScore debe ser un número finito.');
  }

  if (Number.isFinite(minScore) && Number.isFinite(maxScore)) {
    if (minScore >= maxScore) {
      errors.push('minScore debe ser menor estricto que maxScore.');
    }
  }

  const precisionDecimals = s.precisionDecimals !== undefined ? Number(s.precisionDecimals) : 2;
  if (!Number.isInteger(precisionDecimals) || precisionDecimals < 0 || precisionDecimals > 4) {
    errors.push('precisionDecimals debe ser un entero entre 0 y 4.');
  }

  let stepIncrements: number[] = [0.25, 0.5];
  if (s.stepIncrements !== undefined) {
    if (!Array.isArray(s.stepIncrements) || s.stepIncrements.length === 0) {
      errors.push('stepIncrements debe ser un arreglo no vacío de números positivos.');
    } else {
      for (const step of s.stepIncrements) {
        const numStep = Number(step);
        if (!Number.isFinite(numStep) || numStep <= 0) {
          errors.push('Cada paso en stepIncrements debe ser un número finito mayor que 0.');
          break;
        }
      }
      stepIncrements = s.stepIncrements.map(Number);
    }
  }

  let defaultScore: number | undefined;
  if (s.defaultScore !== undefined && s.defaultScore !== null) {
    const d = Number(s.defaultScore);
    if (!Number.isFinite(d)) {
      errors.push('defaultScore debe ser un número finito.');
    } else if (Number.isFinite(minScore) && Number.isFinite(maxScore)) {
      if (d < minScore || d > maxScore) {
        errors.push(`defaultScore (${d}) debe estar comprendido entre minScore (${minScore}) y maxScore (${maxScore}).`);
      } else {
        defaultScore = d;
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, error: errors[0] };
  }

  return {
    valid: true,
    data: {
      minScore,
      maxScore,
      precisionDecimals,
      stepIncrements,
      defaultScore: defaultScore ?? minScore,
    },
  };
}

export function validatePenaltyPolicyConfig(policy: unknown): DomainValidationResult<PenaltyPolicyConfig> {
  const errors: string[] = [];
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
    // Retornar defaults válidos
    return {
      valid: true,
      data: {
        signConvention: 'deduction_positive',
        deductionMethod: 'per_judge',
        minPenalty: 0.01,
        maxPenalty: 100,
      },
    };
  }

  const p = policy as Record<string, unknown>;

  if (p.signConvention !== undefined && p.signConvention !== 'deduction_positive') {
    errors.push('signConvention debe ser exclusivamente "deduction_positive".');
  }

  const method = p.deductionMethod ?? 'per_judge';
  if (method !== 'per_judge' && method !== 'off_final_average') {
    errors.push('deductionMethod debe ser "per_judge" o "off_final_average".');
  }

  let minPenalty: number | undefined;
  if (p.minPenalty !== undefined && p.minPenalty !== null) {
    const val = Number(p.minPenalty);
    if (!Number.isFinite(val) || val < 0) {
      errors.push('minPenalty debe ser un número finito mayor o igual a 0.');
    } else if (!hasMaxTwoDecimals(val)) {
      errors.push('minPenalty no puede tener más de dos decimales.');
    } else {
      minPenalty = val;
    }
  }

  let maxPenalty: number | undefined;
  if (p.maxPenalty !== undefined && p.maxPenalty !== null) {
    const val = Number(p.maxPenalty);
    if (!Number.isFinite(val) || val < 0) {
      errors.push('maxPenalty debe ser un número finito mayor o igual a 0.');
    } else if (!hasMaxTwoDecimals(val)) {
      errors.push('maxPenalty no puede tener más de dos decimales.');
    } else {
      maxPenalty = val;
    }
  }

  if (minPenalty !== undefined && maxPenalty !== undefined && minPenalty > maxPenalty) {
    errors.push(`minPenalty (${minPenalty}) no puede superar a maxPenalty (${maxPenalty}).`);
  }

  if (errors.length > 0) {
    return { valid: false, errors, error: errors[0] };
  }

  return {
    valid: true,
    data: {
      signConvention: 'deduction_positive',
      deductionMethod: method as 'per_judge' | 'off_final_average',
      minPenalty,
      maxPenalty,
      authorizationPolicy: p.authorizationPolicy as any,
      authorizedRoles: Array.isArray(p.authorizedRoles) ? (p.authorizedRoles as any) : undefined,
    },
  };
}

export function validateCompetitionPayload(
  payload: unknown,
  existingCompetitions: CompetitionProfile[] = [],
  isUpdate = false,
  currentId?: string
): DomainValidationResult<CreateCompetitionPayload> {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['El cuerpo de la petición debe ser un objeto JSON.'], error: 'Cuerpo no válido.' };
  }

  const p = payload as Record<string, unknown>;

  if (!isUpdate || p.name !== undefined) {
    if (typeof p.name !== 'string' || !p.name.trim()) {
      errors.push('El nombre de la competencia es obligatorio.');
    } else if (p.name.trim().length > 200) {
      errors.push('El nombre de la competencia no puede exceder 200 caracteres.');
    }
  }

  let cleanSlug = '';
  if (!isUpdate || p.slug !== undefined) {
    if (typeof p.slug !== 'string' || !p.slug.trim()) {
      errors.push('El slug de la competencia es obligatorio.');
    } else {
      cleanSlug = p.slug.trim().toLowerCase();
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanSlug)) {
        errors.push('El slug debe contener únicamente letras minúsculas, números y guiones sencillos.');
      }
    }
  }

  if (cleanSlug) {
    const duplicate = existingCompetitions.find((c) => c.slug === cleanSlug && (!isUpdate || c.id !== currentId));
    if (duplicate) {
      errors.push(`El slug "${cleanSlug}" ya está registrado en otra competencia.`);
    }
  }

  if (!isUpdate || p.country !== undefined) {
    if (typeof p.country !== 'string' || !p.country.trim()) {
      errors.push('El país de la competencia es obligatorio.');
    }
  }

  if (!isUpdate || p.city !== undefined) {
    if (typeof p.city !== 'string' || !p.city.trim()) {
      errors.push('La ciudad de la competencia es obligatoria.');
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, error: errors[0] };
  }

  return {
    valid: true,
    data: {
      id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : undefined,
      name: String(p.name || '').trim(),
      slug: cleanSlug || String(p.slug || '').trim(),
      description: typeof p.description === 'string' ? p.description.trim() : undefined,
      country: String(p.country || '').trim(),
      city: String(p.city || '').trim(),
      activeEditionId: typeof p.activeEditionId === 'string' ? p.activeEditionId.trim() : undefined,
    },
  };
}

export function validateEditionPayload(
  payload: unknown,
  competitionId: string,
  state: AppDatabaseState,
  isUpdate = false,
  currentId?: string
): DomainValidationResult<CreateEditionPayload> {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['El cuerpo de la petición debe ser un objeto.'], error: 'Cuerpo no válido.' };
  }

  const comp = state.competitions?.find((c) => c.id === competitionId);
  if (!comp) {
    return { valid: false, errors: [`La competencia "${competitionId}" no existe.`], error: 'Competencia no encontrada.' };
  }

  const p = payload as Record<string, unknown>;

  if (!isUpdate || p.name !== undefined) {
    if (typeof p.name !== 'string' || !p.name.trim()) {
      errors.push('El nombre de la edición es obligatorio.');
    }
  }

  if (!isUpdate || p.year !== undefined) {
    const yr = Number(p.year);
    if (!Number.isInteger(yr) || yr < 1900 || yr > 2200) {
      errors.push('El año de la edición debe ser un año válido entre 1900 y 2200.');
    }
  }

  if (!isUpdate || p.startDate !== undefined || p.endDate !== undefined) {
    const startStr = typeof p.startDate === 'string' ? p.startDate.trim() : '';
    const endStr = typeof p.endDate === 'string' ? p.endDate.trim() : '';
    if (!isUpdate && (!startStr || !endStr)) {
      errors.push('startDate y endDate son obligatorios.');
    } else if (startStr && endStr && startStr > endStr) {
      errors.push('startDate no puede ser posterior a endDate.');
    }
  }

  if (p.activeRulesetVersionId) {
    const rvId = String(p.activeRulesetVersionId);
    const rv = state.rulesetVersions?.find((r) => r.id === rvId);
    if (!rv) {
      errors.push(`La versión de reglamento "${rvId}" asignada como activa no existe.`);
    } else {
      const rs = state.rulesets?.find((r) => r.id === rv.rulesetId);
      if (!rs || rs.competitionId !== competitionId) {
        errors.push(`La versión de reglamento "${rvId}" no pertenece a la competencia "${competitionId}".`);
      }
    }
  }

  if (p.status !== undefined) {
    const allowedStatuses: EditionStatus[] = ['draft', 'registration', 'in_progress', 'completed', 'archived'];
    if (!allowedStatuses.includes(p.status as EditionStatus)) {
      errors.push(`status debe ser uno de: ${allowedStatuses.join(', ')}.`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, error: errors[0] };
  }

  return {
    valid: true,
    data: {
      id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : undefined,
      name: String(p.name || '').trim(),
      year: Number(p.year),
      startDate: String(p.startDate || '').trim(),
      endDate: String(p.endDate || '').trim(),
      status: (p.status as EditionStatus) || 'draft',
      activeRulesetVersionId: typeof p.activeRulesetVersionId === 'string' ? p.activeRulesetVersionId.trim() : undefined,
      participantTypes: Array.isArray(p.participantTypes) ? (p.participantTypes as any) : undefined,
      defaultScaleMin: p.defaultScaleMin !== undefined ? Number(p.defaultScaleMin) : undefined,
      defaultScaleMax: p.defaultScaleMax !== undefined ? Number(p.defaultScaleMax) : undefined,
      defaultIncrementSteps: Array.isArray(p.defaultIncrementSteps) ? p.defaultIncrementSteps.map(Number) : undefined,
      additionalMedalists: p.additionalMedalists !== undefined ? Number(p.additionalMedalists) : undefined,
      usesBibNumber: typeof p.usesBibNumber === 'boolean' ? p.usesBibNumber : undefined,
      metadata: typeof p.metadata === 'object' && p.metadata !== null ? (p.metadata as Record<string, unknown>) : undefined,
    },
  };
}

export function validateRulesetPayload(
  payload: unknown,
  competitionId: string,
  state: AppDatabaseState,
  isUpdate = false,
  currentId?: string
): DomainValidationResult<CreateRulesetPayload> {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['El cuerpo de la petición debe ser un objeto.'], error: 'Cuerpo no válido.' };
  }

  const comp = state.competitions?.find((c) => c.id === competitionId);
  if (!comp) {
    return { valid: false, errors: [`La competencia "${competitionId}" no existe.`], error: 'Competencia no encontrada.' };
  }

  const p = payload as Record<string, unknown>;

  if (!isUpdate || p.name !== undefined) {
    if (typeof p.name !== 'string' || !p.name.trim()) {
      errors.push('El nombre del reglamento es obligatorio.');
    }
  }

  if (p.activeVersionId) {
    const rvId = String(p.activeVersionId);
    const rv = state.rulesetVersions?.find((r) => r.id === rvId);
    if (!rv) {
      errors.push(`La versión activa "${rvId}" no existe.`);
    } else if (currentId && rv.rulesetId !== currentId) {
      errors.push(`La versión "${rvId}" no pertenece a este reglamento.`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, error: errors[0] };
  }

  return {
    valid: true,
    data: {
      id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : undefined,
      name: String(p.name || '').trim(),
      description: typeof p.description === 'string' ? p.description.trim() : undefined,
      activeVersionId: typeof p.activeVersionId === 'string' ? p.activeVersionId.trim() : undefined,
    },
  };
}

export function validateRulesetVersionPayload(
  payload: unknown,
  rulesetId: string,
  state: AppDatabaseState,
  isUpdate = false,
  currentId?: string
): DomainValidationResult<CreateRulesetVersionPayload> {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['El cuerpo de la petición debe ser un objeto.'], error: 'Cuerpo no válido.' };
  }

  const rs = state.rulesets?.find((r) => r.id === rulesetId);
  if (!rs) {
    return { valid: false, errors: [`El reglamento "${rulesetId}" no existe.`], error: 'Reglamento no encontrado.' };
  }

  const p = payload as Record<string, unknown>;

  if (!isUpdate || p.name !== undefined) {
    if (typeof p.name !== 'string' || !p.name.trim()) {
      errors.push('El nombre de la versión es obligatorio.');
    }
  }

  let validatedScale: ScoringScaleConfig = {
    minScore: 5,
    maxScore: 10,
    precisionDecimals: 2,
    stepIncrements: [0.25, 0.5],
  };

  if (!isUpdate || p.scoringScale !== undefined) {
    const scaleValidation = validateScoringScaleConfig(p.scoringScale);
    if (!scaleValidation.valid) {
      errors.push(...scaleValidation.errors);
    } else if (scaleValidation.data) {
      validatedScale = scaleValidation.data;
    }
  }

  let validatedPenaltyPolicy: PenaltyPolicyConfig | undefined;
  if (p.penaltyPolicy !== undefined) {
    const policyValidation = validatePenaltyPolicyConfig(p.penaltyPolicy);
    if (!policyValidation.valid) {
      errors.push(...policyValidation.errors);
    } else {
      validatedPenaltyPolicy = policyValidation.data;
    }
  }

  if (p.rubricId) {
    const rubId = String(p.rubricId);
    const rubric = state.rubrics?.find((r) => r.id === rubId);
    if (!rubric) {
      errors.push(`La rúbrica "${rubId}" no existe.`);
    }
  }

  if (p.penaltyDefinitionIds && Array.isArray(p.penaltyDefinitionIds)) {
    for (const pid of p.penaltyDefinitionIds) {
      const penDef = state.penaltyDefinitions?.find((d) => d.id === pid);
      if (!penDef) {
        errors.push(`La penalización con ID "${pid}" no existe en el catálogo.`);
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, error: errors[0] };
  }

  return {
    valid: true,
    data: {
      id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : undefined,
      versionNumber: p.versionNumber !== undefined ? Number(p.versionNumber) : undefined,
      name: String(p.name || '').trim(),
      description: typeof p.description === 'string' ? p.description.trim() : undefined,
      scoringScale: validatedScale,
      penaltyPolicy: validatedPenaltyPolicy,
      rubricId: typeof p.rubricId === 'string' ? p.rubricId.trim() : undefined,
      penaltyDefinitionIds: Array.isArray(p.penaltyDefinitionIds) ? p.penaltyDefinitionIds.map(String) : undefined,
      cloneFromVersionId: typeof p.cloneFromVersionId === 'string' ? p.cloneFromVersionId.trim() : undefined,
    },
  };
}

export function validateActivation(
  rulesetVersionId: string,
  state: AppDatabaseState
): DomainValidationResult<{ ruleset: Ruleset; rulesetVersion: RulesetVersion }> {
  const rv = state.rulesetVersions?.find((r) => r.id === rulesetVersionId);
  if (!rv) {
    return { valid: false, errors: [`La versión de reglamento "${rulesetVersionId}" no existe.`], error: 'Versión no encontrada.' };
  }

  if (rv.status === 'archived') {
    return { valid: false, errors: ['Una versión archivada no puede activarse.'], error: 'Versión archivada no activable.' };
  }

  const rs = state.rulesets?.find((r) => r.id === rv.rulesetId);
  if (!rs) {
    return { valid: false, errors: [`El reglamento "${rv.rulesetId}" padre no existe.`], error: 'Reglamento padre no encontrado.' };
  }

  const comp = state.competitions?.find((c) => c.id === rs.competitionId);
  if (!comp) {
    return { valid: false, errors: [`La competencia "${rs.competitionId}" asociada no existe.`], error: 'Competencia no encontrada.' };
  }

  // Validación de escala de calificación
  const scaleValidation = validateScoringScaleConfig(rv.scoringScale);
  if (!scaleValidation.valid) {
    return { valid: false, errors: scaleValidation.errors, error: scaleValidation.error };
  }

  // Validación de política de penalizaciones
  if (rv.penaltyPolicy) {
    const policyValidation = validatePenaltyPolicyConfig(rv.penaltyPolicy);
    if (!policyValidation.valid) {
      return { valid: false, errors: policyValidation.errors, error: policyValidation.error };
    }
  }

  // Si tiene rúbrica asignada, validar existencia y criterios
  if (rv.rubricId) {
    const rubric = state.rubrics?.find((r) => r.id === rv.rubricId);
    if (!rubric) {
      return { valid: false, errors: [`La rúbrica asignada "${rv.rubricId}" no existe.`], error: 'Rúbrica no encontrada.' };
    }
    if (!Array.isArray(rubric.criteria) || rubric.criteria.length === 0) {
      return { valid: false, errors: ['La rúbrica asignada no contiene criterios de evaluación.'], error: 'Rúbrica sin criterios.' };
    }
  }

  return { valid: true, data: { ruleset: rs, rulesetVersion: rv } };
}

// ============================================================================
// 2. SEGURIDAD DE ELIMINACIÓN Y PROTECCIÓN HISTÓRICA
// ============================================================================

export function canDeleteCompetition(competitionId: string, state: AppDatabaseState): { safe: boolean; reason?: string } {
  // Verificar si hay ediciones que tengan rondas
  const editions = (state.editions || []).filter((e) => e.competitionId === competitionId);
  for (const ed of editions) {
    // Si la edición tiene estado completed o archived, o tiene rondas
    if (ed.status === 'completed' || ed.status === 'archived') {
      return { safe: false, reason: `La competencia tiene la edición histórica "${ed.name}" (${ed.id}) y no puede eliminarse.` };
    }
  }

  // Verificar si hay modalidades o rondas con calificaciones existentes
  const rounds = (state.rounds || []).filter((r) => {
    // Buscar si la categoría de la ronda pertenece a esta competencia
    const cat = state.categories?.find((c) => c.id === r.categoryId);
    return (cat as any)?.editionId && editions.some((e) => e.id === (cat as any).editionId);
  });

  if (rounds.length > 0) {
    return { safe: false, reason: `La competencia tiene ${rounds.length} rondas asociadas y no puede eliminarse.` };
  }

  return { safe: true };
}

export function canDeleteEdition(editionId: string, state: AppDatabaseState): { safe: boolean; reason?: string } {
  const ed = state.editions?.find((e) => e.id === editionId);
  if (!ed) return { safe: false, reason: 'La edición no existe.' };

  if (ed.status === 'completed' || ed.status === 'archived') {
    return { safe: false, reason: `La edición "${ed.name}" está en estado "${ed.status}" y es histórica.` };
  }

  // Verificar si hay rondas o participantes
  const participants = (state.dancers || []).filter((d: any) => d.editionId === editionId);
  if (participants.length > 0) {
    return { safe: false, reason: `La edición tiene ${participants.length} participantes registrados y no puede eliminarse.` };
  }

  return { safe: true };
}

export function canDeleteRuleset(rulesetId: string, state: AppDatabaseState): { safe: boolean; reason?: string } {
  const rs = state.rulesets?.find((r) => r.id === rulesetId);
  if (!rs) return { safe: false, reason: 'El reglamento no existe.' };

  const versions = (state.rulesetVersions || []).filter((v) => v.rulesetId === rulesetId);
  for (const v of versions) {
    const vCheck = canDeleteRulesetVersion(v.id, state);
    if (!vCheck.safe) {
      return { safe: false, reason: `El reglamento tiene la versión "${v.name}" (${v.id}) protegida: ${vCheck.reason}` };
    }
  }

  return { safe: true };
}

export function canDeleteRulesetVersion(rulesetVersionId: string, state: AppDatabaseState): { safe: boolean; reason?: string } {
  const rv = state.rulesetVersions?.find((r) => r.id === rulesetVersionId);
  if (!rv) return { safe: false, reason: 'La versión de reglamento no existe.' };

  if (rv.isLocked || rv.status === 'locked') {
    return { safe: false, reason: 'La versión de reglamento está bloqueada/congelada y es inmutable.' };
  }

  // Verificar si está referenciada en alguna ronda abierta, cerrada o publicada
  const dependentRound = (state.rounds || []).find((r) => r.rulesetVersionId === rulesetVersionId);
  if (dependentRound) {
    return { safe: false, reason: `La versión está referenciada por la ronda "${dependentRound.name}" (${dependentRound.id}).` };
  }

  // Verificar si está en algún snapshot histórico
  if (state.roundSnapshots) {
    for (const snap of Object.values(state.roundSnapshots)) {
      if (snap.rulesetVersionId === rulesetVersionId) {
        return { safe: false, reason: 'La versión está preservada en una instantánea histórica de ronda (RoundSnapshot).' };
      }
    }
  }

  // Verificar si es la versión activa de alguna edición
  const activeInEdition = (state.editions || []).find((e) => e.activeRulesetVersionId === rulesetVersionId);
  if (activeInEdition) {
    return { safe: false, reason: `La versión está activa en la edición "${activeInEdition.name}". Desactívela primero.` };
  }

  return { safe: true };
}

export function isRulesetVersionLocked(rulesetVersionId: string, state: AppDatabaseState): boolean {
  const rv = state.rulesetVersions?.find((r) => r.id === rulesetVersionId);
  if (!rv) return false;
  return rv.isLocked === true || rv.status === 'locked';
}

// ============================================================================
// 3. OPERACIONES DE GESTIÓN Y MUTACIÓN DEL DOMINIO
// ============================================================================

export function createCompetition(
  state: AppDatabaseState,
  payload: CreateCompetitionPayload,
  actor: ActorContext
): CompetitionProfile {
  if (!state.competitions) state.competitions = [];

  const validation = validateCompetitionPayload(payload, state.competitions);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const data = validation.data!;

  const id = data.id || `comp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  const comp: CompetitionProfile = {
    id,
    name: data.name,
    slug: data.slug,
    description: data.description,
    country: data.country,
    city: data.city,
    status: 'active',
    activeEditionId: data.activeEditionId,
    createdAt: now,
    updatedAt: now,
  };

  state.competitions.push(comp);
  return comp;
}

export function updateCompetition(
  state: AppDatabaseState,
  id: string,
  payload: UpdateCompetitionPayload,
  actor: ActorContext
): { updated: CompetitionProfile; previous: CompetitionProfile } {
  if (!state.competitions) state.competitions = [];
  const comp = state.competitions.find((c) => c.id === id);
  if (!comp) {
    throw new Error(`La competencia "${id}" no existe.`);
  }

  const previous = { ...comp };
  const validation = validateCompetitionPayload(payload, state.competitions, true, id);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const data = validation.data!;

  if (data.name !== undefined && data.name !== '') comp.name = data.name;
  if (data.slug !== undefined && data.slug !== '') comp.slug = data.slug;
  if (payload.description !== undefined) comp.description = payload.description;
  if (data.country !== undefined && data.country !== '') comp.country = data.country;
  if (data.city !== undefined && data.city !== '') comp.city = data.city;
  if (payload.status !== undefined) comp.status = payload.status;
  if (payload.activeEditionId !== undefined) {
    if (payload.activeEditionId) {
      const ed = state.editions?.find((e) => e.id === payload.activeEditionId);
      if (!ed || ed.competitionId !== id) {
        throw new Error(`La edición "${payload.activeEditionId}" no pertenece a la competencia "${id}".`);
      }
    }
    comp.activeEditionId = payload.activeEditionId || undefined;
  }

  comp.updatedAt = new Date().toISOString();
  return { updated: comp, previous };
}

export function deactivateCompetition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): { updated: CompetitionProfile; previous: CompetitionProfile } {
  return updateCompetition(state, id, { status: 'inactive' }, actor);
}

export function safeDeleteCompetition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): CompetitionProfile {
  if (!state.competitions) state.competitions = [];
  const idx = state.competitions.findIndex((c) => c.id === id);
  if (idx < 0) {
    throw new Error(`La competencia "${id}" no existe.`);
  }

  const check = canDeleteCompetition(id, state);
  if (!check.safe) {
    throw new Error(`Eliminación rechazada: ${check.reason}`);
  }

  const [removed] = state.competitions.splice(idx, 1);
  return removed;
}

export function createEdition(
  state: AppDatabaseState,
  competitionId: string,
  payload: CreateEditionPayload,
  actor: ActorContext
): CompetitionEdition {
  if (!state.editions) state.editions = [];

  const validation = validateEditionPayload(payload, competitionId, state);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const data = validation.data!;

  const id = data.id || `edition-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const edition: CompetitionEdition = {
    id,
    competitionId,
    name: data.name,
    year: data.year,
    startDate: data.startDate,
    endDate: data.endDate,
    status: data.status || 'draft',
    activeRulesetVersionId: data.activeRulesetVersionId,
    participantTypes: data.participantTypes,
    defaultScaleMin: data.defaultScaleMin,
    defaultScaleMax: data.defaultScaleMax,
    defaultIncrementSteps: data.defaultIncrementSteps,
    additionalMedalists: data.additionalMedalists,
    usesBibNumber: data.usesBibNumber,
    metadata: data.metadata,
  };

  state.editions.push(edition);

  // Si no hay edición activa en la competencia, o si se marcó explícitamente como in_progress
  const comp = state.competitions?.find((c) => c.id === competitionId);
  if (comp && !comp.activeEditionId && edition.status === 'in_progress') {
    comp.activeEditionId = id;
    comp.updatedAt = new Date().toISOString();
  }

  return edition;
}

export function updateEdition(
  state: AppDatabaseState,
  id: string,
  payload: UpdateEditionPayload,
  actor: ActorContext
): { updated: CompetitionEdition; previous: CompetitionEdition } {
  if (!state.editions) state.editions = [];
  const ed = state.editions.find((e) => e.id === id);
  if (!ed) {
    throw new Error(`La edición "${id}" no existe.`);
  }

  const previous = { ...ed };
  const validation = validateEditionPayload(payload, ed.competitionId, state, true, id);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const data = validation.data!;

  if (data.name !== undefined && data.name !== '') ed.name = data.name;
  if (data.year !== undefined && Number.isFinite(data.year)) ed.year = data.year;
  if (data.startDate !== undefined && data.startDate !== '') ed.startDate = data.startDate;
  if (data.endDate !== undefined && data.endDate !== '') ed.endDate = data.endDate;
  if (payload.status !== undefined) ed.status = payload.status;
  if (payload.activeRulesetVersionId !== undefined) ed.activeRulesetVersionId = payload.activeRulesetVersionId || undefined;
  if (payload.participantTypes !== undefined) ed.participantTypes = payload.participantTypes;
  if (payload.defaultScaleMin !== undefined) ed.defaultScaleMin = payload.defaultScaleMin;
  if (payload.defaultScaleMax !== undefined) ed.defaultScaleMax = payload.defaultScaleMax;
  if (payload.defaultIncrementSteps !== undefined) ed.defaultIncrementSteps = payload.defaultIncrementSteps;
  if (payload.additionalMedalists !== undefined) ed.additionalMedalists = payload.additionalMedalists;
  if (payload.usesBibNumber !== undefined) ed.usesBibNumber = payload.usesBibNumber;
  if (payload.metadata !== undefined) ed.metadata = payload.metadata;

  return { updated: ed, previous };
}

export function activateEdition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): { updated: CompetitionEdition; competition: CompetitionProfile } {
  if (!state.editions) state.editions = [];
  const ed = state.editions.find((e) => e.id === id);
  if (!ed) {
    throw new Error(`La edición "${id}" no existe.`);
  }

  const comp = state.competitions?.find((c) => c.id === ed.competitionId);
  if (!comp) {
    throw new Error(`La competencia "${ed.competitionId}" asociada a la edición no existe.`);
  }

  // Desactivar cualquier edición activa anterior de esta misma competencia
  for (const other of state.editions) {
    if (other.competitionId === ed.competitionId && other.id !== id && other.status === 'in_progress') {
      other.status = 'completed';
    }
  }

  ed.status = 'in_progress';
  comp.activeEditionId = id;
  comp.updatedAt = new Date().toISOString();

  return { updated: ed, competition: comp };
}

export function deactivateEdition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): CompetitionEdition {
  if (!state.editions) state.editions = [];
  const ed = state.editions.find((e) => e.id === id);
  if (!ed) {
    throw new Error(`La edición "${id}" no existe.`);
  }

  ed.status = 'completed';
  const comp = state.competitions?.find((c) => c.id === ed.competitionId);
  if (comp && comp.activeEditionId === id) {
    comp.activeEditionId = undefined;
    comp.updatedAt = new Date().toISOString();
  }

  return ed;
}

export function archiveEdition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): CompetitionEdition {
  if (!state.editions) state.editions = [];
  const ed = state.editions.find((e) => e.id === id);
  if (!ed) {
    throw new Error(`La edición "${id}" no existe.`);
  }

  ed.status = 'archived';
  const comp = state.competitions?.find((c) => c.id === ed.competitionId);
  if (comp && comp.activeEditionId === id) {
    comp.activeEditionId = undefined;
    comp.updatedAt = new Date().toISOString();
  }

  return ed;
}

export function safeDeleteEdition(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): CompetitionEdition {
  if (!state.editions) state.editions = [];
  const idx = state.editions.findIndex((e) => e.id === id);
  if (idx < 0) {
    throw new Error(`La edición "${id}" no existe.`);
  }

  const check = canDeleteEdition(id, state);
  if (!check.safe) {
    throw new Error(`Eliminación rechazada: ${check.reason}`);
  }

  const [removed] = state.editions.splice(idx, 1);
  const comp = state.competitions?.find((c) => c.id === removed.competitionId);
  if (comp && comp.activeEditionId === id) {
    comp.activeEditionId = undefined;
    comp.updatedAt = new Date().toISOString();
  }

  return removed;
}

export function createRuleset(
  state: AppDatabaseState,
  competitionId: string,
  payload: CreateRulesetPayload,
  actor: ActorContext
): Ruleset {
  if (!state.rulesets) state.rulesets = [];

  const validation = validateRulesetPayload(payload, competitionId, state);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const data = validation.data!;

  const id = data.id || `ruleset-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  const ruleset: Ruleset = {
    id,
    competitionId,
    name: data.name,
    description: data.description,
    status: 'active',
    activeVersionId: data.activeVersionId,
    createdAt: now,
    updatedAt: now,
  };

  state.rulesets.push(ruleset);
  return ruleset;
}

export function updateRuleset(
  state: AppDatabaseState,
  id: string,
  payload: UpdateRulesetPayload,
  actor: ActorContext
): { updated: Ruleset; previous: Ruleset } {
  if (!state.rulesets) state.rulesets = [];
  const rs = state.rulesets.find((r) => r.id === id);
  if (!rs) {
    throw new Error(`El reglamento "${id}" no existe.`);
  }

  const previous = { ...rs };
  const validation = validateRulesetPayload(payload, rs.competitionId, state, true, id);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const data = validation.data!;

  if (data.name !== undefined && data.name !== '') rs.name = data.name;
  if (payload.description !== undefined) rs.description = payload.description;
  if (payload.status !== undefined) rs.status = payload.status;
  if (payload.activeVersionId !== undefined) {
    if (payload.activeVersionId) {
      const rv = state.rulesetVersions?.find((v) => v.id === payload.activeVersionId);
      if (!rv || rv.rulesetId !== id) {
        throw new Error(`La versión "${payload.activeVersionId}" no pertenece al reglamento "${id}".`);
      }
    }
    rs.activeVersionId = payload.activeVersionId || undefined;
  }

  rs.updatedAt = new Date().toISOString();
  return { updated: rs, previous };
}

export function archiveRuleset(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): Ruleset {
  if (!state.rulesets) state.rulesets = [];
  const rs = state.rulesets.find((r) => r.id === id);
  if (!rs) {
    throw new Error(`El reglamento "${id}" no existe.`);
  }

  rs.status = 'archived';
  rs.updatedAt = new Date().toISOString();
  return rs;
}

export function safeDeleteRuleset(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): Ruleset {
  if (!state.rulesets) state.rulesets = [];
  const idx = state.rulesets.findIndex((r) => r.id === id);
  if (idx < 0) {
    throw new Error(`El reglamento "${id}" no existe.`);
  }

  const check = canDeleteRuleset(id, state);
  if (!check.safe) {
    throw new Error(`Eliminación rechazada: ${check.reason}`);
  }

  const [removed] = state.rulesets.splice(idx, 1);
  return removed;
}

export function createRulesetVersion(
  state: AppDatabaseState,
  rulesetId: string,
  payload: CreateRulesetVersionPayload,
  actor: ActorContext
): RulesetVersion {
  if (!state.rulesetVersions) state.rulesetVersions = [];

  const validation = validateRulesetVersionPayload(payload, rulesetId, state);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const data = validation.data!;

  // Calcular número de versión siguiente
  const existingForRuleset = state.rulesetVersions.filter((v) => v.rulesetId === rulesetId);
  const nextVersionNumber = data.versionNumber || (existingForRuleset.length > 0 ? Math.max(...existingForRuleset.map((v) => v.versionNumber)) + 1 : 1);

  const id = data.id || `rv-${rulesetId}-v${nextVersionNumber}-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  let scoringScale = data.scoringScale;
  let penaltyPolicy = data.penaltyPolicy || {
    signConvention: 'deduction_positive',
    deductionMethod: 'per_judge',
    minPenalty: 0.1,
    maxPenalty: 10,
  };
  let rubricId = data.rubricId;
  let penaltyDefinitionIds = data.penaltyDefinitionIds;

  // Si clona desde una versión existente
  if (payload.cloneFromVersionId) {
    const source = state.rulesetVersions.find((v) => v.id === payload.cloneFromVersionId);
    if (!source) {
      throw new Error(`La versión origen "${payload.cloneFromVersionId}" para clonar no existe.`);
    }
    scoringScale = JSON.parse(JSON.stringify(source.scoringScale));
    penaltyPolicy = JSON.parse(JSON.stringify(source.penaltyPolicy));
    rubricId = source.rubricId;
    penaltyDefinitionIds = source.penaltyDefinitionIds ? [...source.penaltyDefinitionIds] : undefined;
  }

  const version: RulesetVersion = {
    id,
    rulesetId,
    versionNumber: nextVersionNumber,
    name: data.name,
    description: data.description,
    status: 'draft',
    isLocked: false,
    scoringScale,
    penaltyPolicy,
    rubricId,
    penaltyDefinitionIds,
    createdAt: now,
  };

  state.rulesetVersions.push(version);
  return version;
}

export function updateRulesetVersion(
  state: AppDatabaseState,
  id: string,
  payload: UpdateRulesetVersionPayload,
  actor: ActorContext
): { updated: RulesetVersion; previous: RulesetVersion } {
  if (!state.rulesetVersions) state.rulesetVersions = [];
  const rv = state.rulesetVersions.find((v) => v.id === id);
  if (!rv) {
    throw new Error(`La versión de reglamento "${id}" no existe.`);
  }

  // REGLA CRÍTICA: Una versión bloqueada o congelada es estrictamente inmutable
  if (rv.isLocked || rv.status === 'locked') {
    throw new Error(
      `Operación rechazada: La versión "${rv.name}" (${rv.id}) está bloqueada (LOCKED) y es inmutable. ` +
        'No se pueden alterar escalas, rúbricas ni políticas de penalización sobre una versión congelada. Cree una nueva versión.'
    );
  }

  if (rv.status === 'archived') {
    throw new Error(`Operación rechazada: La versión "${rv.name}" (${rv.id}) está archivada y no puede modificarse.`);
  }

  const previous = { ...rv };
  const validation = validateRulesetVersionPayload(payload, rv.rulesetId, state, true, id);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const data = validation.data!;

  if (payload.name !== undefined && payload.name.trim() !== '') rv.name = payload.name.trim();
  if (payload.description !== undefined) rv.description = payload.description;
  if (payload.scoringScale !== undefined && data.scoringScale) rv.scoringScale = data.scoringScale;
  if (payload.penaltyPolicy !== undefined && data.penaltyPolicy) rv.penaltyPolicy = data.penaltyPolicy;
  if (payload.rubricId !== undefined) rv.rubricId = payload.rubricId || undefined;
  if (payload.penaltyDefinitionIds !== undefined) rv.penaltyDefinitionIds = payload.penaltyDefinitionIds;

  return { updated: rv, previous };
}

export function activateRulesetVersion(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext,
  editionId?: string
): { version: RulesetVersion; ruleset: Ruleset; edition?: CompetitionEdition } {
  const activation = validateActivation(id, state);
  if (!activation.valid) {
    throw new Error(`Activación fallida: ${activation.error}`);
  }
  const { ruleset, rulesetVersion } = activation.data!;

  // Actualizar versión activa del reglamento
  ruleset.activeVersionId = id;
  ruleset.updatedAt = new Date().toISOString();
  rulesetVersion.status = 'active';

  let edition: CompetitionEdition | undefined;
  if (editionId) {
    edition = state.editions?.find((e) => e.id === editionId);
    if (!edition) {
      throw new Error(`La edición "${editionId}" no existe.`);
    }
    if (edition.competitionId !== ruleset.competitionId) {
      throw new Error(`La edición "${editionId}" pertenece a otra competencia y no puede asociar este reglamento.`);
    }
    edition.activeRulesetVersionId = id;
  }

  return { version: rulesetVersion, ruleset, edition };
}

export function lockRulesetVersion(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): RulesetVersion {
  if (!state.rulesetVersions) state.rulesetVersions = [];
  const rv = state.rulesetVersions.find((v) => v.id === id);
  if (!rv) {
    throw new Error(`La versión de reglamento "${id}" no existe.`);
  }

  rv.isLocked = true;
  rv.status = 'locked';
  rv.lockedAt = new Date().toISOString();

  // Si tiene rúbrica vinculada, también marcarla como bloqueada
  if (rv.rubricId && state.rubrics) {
    const rubric = state.rubrics.find((r) => r.id === rv.rubricId);
    if (rubric) {
      rubric.isLocked = true;
    }
  }

  return rv;
}

export function cloneRulesetVersion(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext,
  newName?: string
): RulesetVersion {
  if (!state.rulesetVersions) state.rulesetVersions = [];
  const source = state.rulesetVersions.find((v) => v.id === id);
  if (!source) {
    throw new Error(`La versión origen "${id}" para clonar no existe.`);
  }

  const existingForRuleset = state.rulesetVersions.filter((v) => v.rulesetId === source.rulesetId);
  const nextVersionNumber = Math.max(...existingForRuleset.map((v) => v.versionNumber)) + 1;
  const newVersionId = `rv-${source.rulesetId}-v${nextVersionNumber}-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  const cloned: RulesetVersion = {
    id: newVersionId,
    rulesetId: source.rulesetId,
    versionNumber: nextVersionNumber,
    name: newName || `${source.name} (v${nextVersionNumber})`,
    description: source.description,
    status: 'draft',
    isLocked: false,
    scoringScale: JSON.parse(JSON.stringify(source.scoringScale)),
    penaltyPolicy: JSON.parse(JSON.stringify(source.penaltyPolicy)),
    rubricId: source.rubricId,
    penaltyDefinitionIds: source.penaltyDefinitionIds ? [...source.penaltyDefinitionIds] : undefined,
    createdAt: now,
  };

  state.rulesetVersions.push(cloned);
  return cloned;
}

export function archiveRulesetVersion(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): RulesetVersion {
  if (!state.rulesetVersions) state.rulesetVersions = [];
  const rv = state.rulesetVersions.find((v) => v.id === id);
  if (!rv) {
    throw new Error(`La versión "${id}" no existe.`);
  }

  // No permitir archivar si es la versión activa de alguna edición en curso
  const activeEdition = (state.editions || []).find(
    (e) => e.activeRulesetVersionId === id && e.status === 'in_progress'
  );
  if (activeEdition) {
    throw new Error(`No se puede archivar la versión porque está activa en la edición "${activeEdition.name}".`);
  }

  rv.status = 'archived';
  rv.archivedAt = new Date().toISOString();
  return rv;
}

export function safeDeleteRulesetVersion(
  state: AppDatabaseState,
  id: string,
  actor: ActorContext
): RulesetVersion {
  if (!state.rulesetVersions) state.rulesetVersions = [];
  const idx = state.rulesetVersions.findIndex((v) => v.id === id);
  if (idx < 0) {
    throw new Error(`La versión "${id}" no existe.`);
  }

  const check = canDeleteRulesetVersion(id, state);
  if (!check.safe) {
    throw new Error(`Eliminación rechazada: ${check.reason}`);
  }

  const [removed] = state.rulesetVersions.splice(idx, 1);
  return removed;
}

// ============================================================================
// 4. RESOLUTOR DETERMINISTA DE CONFIGURACIÓN
// ============================================================================

export interface ResolvedCompetitionConfig {
  competition?: CompetitionProfile;
  edition?: CompetitionEdition;
  ruleset?: Ruleset;
  rulesetVersion?: RulesetVersion;
  scoringScale: ScoringScaleConfig;
  penaltyPolicy: PenaltyPolicyConfig;
  rubric?: Rubric;
  penaltyCatalog: PenaltyDefinition[];
  participantTypes: any[];
}

export function resolveCompetitionConfiguration(
  state: AppDatabaseState,
  options: {
    competitionId?: string;
    editionId?: string;
    rulesetId?: string;
    rulesetVersionId?: string;
    roundId?: string;
  } = {}
): ResolvedCompetitionConfig {
  // 1. Resolver round si aplica
  let matchedRound: Round | undefined;
  if (options.roundId && state.rounds) {
    matchedRound = state.rounds.find(
      (r) => r.id === options.roundId || r.modalityId === options.roundId || r.legacyRoundKey === options.roundId
    );
  }

  // Si la ronda tiene snapshot congelado, este tiene prioridad absoluta
  const snap =
    matchedRound?.snapshot ||
    (options.roundId && state.roundSnapshots ? state.roundSnapshots[options.roundId] : undefined);
  if (snap) {
    return {
      scoringScale: snap.scoringScale,
      penaltyPolicy: {
        signConvention: 'deduction_positive',
        deductionMethod: snap.rubric?.penaltyDeductionMethod || 'per_judge',
      },
      rubric: snap.rubric,
      penaltyCatalog: snap.penaltyDefinitions || [],
      participantTypes: [],
    };
  }

  // 2. Resolver competencia
  let comp: CompetitionProfile | undefined;
  if (options.competitionId && state.competitions) {
    comp = state.competitions.find((c) => c.id === options.competitionId);
  }

  // 3. Resolver edición
  let edition: CompetitionEdition | undefined;
  if (options.editionId && state.editions) {
    edition = state.editions.find((e) => e.id === options.editionId);
    if (edition && !comp && state.competitions) {
      comp = state.competitions.find((c) => c.id === edition!.competitionId);
    }
  } else if (comp?.activeEditionId && state.editions) {
    edition = state.editions.find((e) => e.id === comp!.activeEditionId);
  } else if (!comp && state.editions && state.editions.length > 0) {
    edition = state.editions[0];
    if (edition && state.competitions) {
      comp = state.competitions.find((c) => c.id === edition!.competitionId);
    }
  }

  // 4. Resolver RulesetVersion
  let rulesetVersion: RulesetVersion | undefined;
  const targetRvId =
    options.rulesetVersionId ||
    matchedRound?.rulesetVersionId ||
    edition?.activeRulesetVersionId;

  if (targetRvId && state.rulesetVersions) {
    rulesetVersion = state.rulesetVersions.find((rv) => rv.id === targetRvId);
  }

  // 5. Resolver Ruleset
  let ruleset: Ruleset | undefined;
  const targetRsId = options.rulesetId || rulesetVersion?.rulesetId;
  if (targetRsId && state.rulesets) {
    ruleset = state.rulesets.find((r) => r.id === targetRsId);
  } else if (comp && state.rulesets) {
    ruleset = state.rulesets.find((r) => r.competitionId === comp!.id);
  }

  // Si aún no tenemos version, intentar por el ruleset
  if (!rulesetVersion && ruleset?.activeVersionId && state.rulesetVersions) {
    rulesetVersion = state.rulesetVersions.find((rv) => rv.id === ruleset!.activeVersionId);
  }

  // 6. Escala de puntuación efectiva
  let scoringScale: ScoringScaleConfig;
  if (rulesetVersion?.scoringScale) {
    scoringScale = rulesetVersion.scoringScale;
  } else if (edition?.defaultScaleMin !== undefined && edition?.defaultScaleMax !== undefined) {
    scoringScale = {
      minScore: edition.defaultScaleMin,
      maxScore: edition.defaultScaleMax,
      precisionDecimals: 2,
      stepIncrements: edition.defaultIncrementSteps || [0.25, 0.5],
      defaultScore: edition.defaultScaleMin,
    };
  } else if (state.competition?.minScore !== undefined && state.competition?.maxScore !== undefined) {
    scoringScale = {
      minScore: state.competition.minScore,
      maxScore: state.competition.maxScore,
      precisionDecimals: 2,
      stepIncrements: state.competition.stepIncrements || [0.25, 0.5],
      defaultScore: state.competition.minScore,
    };
  } else {
    scoringScale = {
      minScore: 5.0,
      maxScore: 10.0,
      precisionDecimals: 2,
      stepIncrements: [0.25, 0.5],
      defaultScore: 5.0,
    };
  }

  // 7. Política de penalización
  let penaltyPolicy: PenaltyPolicyConfig;
  if (rulesetVersion?.penaltyPolicy) {
    penaltyPolicy = rulesetVersion.penaltyPolicy;
  } else {
    penaltyPolicy = {
      signConvention: 'deduction_positive',
      deductionMethod: 'per_judge',
      minPenalty: 0.1,
      maxPenalty: state.competition?.maxPenalty ?? 10,
    };
  }

  // 8. Rúbrica
  /*
   * Step 3G (WS-H, ADR-3G-011): la rúbrica debe pertenecer al reglamento
   * resuelto. Antes, cuando no había versión de reglamento, se adoptaba
   * `state.rubrics[0]` —una rúbrica arbitraria de otro reglamento—. Ahora, sin
   * reglamento resuelto no se adopta ninguna: `rubric` queda `undefined` y el
   * llamador decide (el snapshot sintetiza una y lo declara).
   */
  let rubric: Rubric | undefined;
  if (rulesetVersion?.rubricId && state.rubrics) {
    rubric = state.rubrics.find((r) => r.id === rulesetVersion!.rubricId);
  } else if (rulesetVersion && state.rubrics) {
    rubric = state.rubrics.find((r) => r.rulesetVersionId === rulesetVersion!.id);
  }

  // 9. Catálogo de faltas / penalizaciones
  let penaltyCatalog: PenaltyDefinition[] = [];
  if (rulesetVersion) {
    if (Array.isArray(rulesetVersion.penaltyDefinitionIds)) {
      // Regla estricta: si penaltyDefinitionIds = [], el catálogo DEBE ser vacío (no sembrar ni filtrar)
      const penaltyIds = rulesetVersion.penaltyDefinitionIds;
      penaltyCatalog = (state.penaltyDefinitions || []).filter((p) => penaltyIds.includes(p.id));
    } else if (state.penaltyDefinitions && state.penaltyDefinitions.length > 0) {
      // Filtrar por pertenencia a la versión
      const scoped = state.penaltyDefinitions.filter((p) => p.rulesetVersionId === rulesetVersion!.id);
      if (scoped.length > 0) {
        penaltyCatalog = scoped;
      } else if (rulesetVersion.id === DEFAULT_LEGACY_RULESET_VERSION_ID) {
        // Solo para certamen legacy por defecto
        penaltyCatalog = INITIAL_PENALTY_DEFINITIONS;
      }
    }
  } else if (state.penaltyDefinitions && state.penaltyDefinitions.length > 0) {
    penaltyCatalog = state.penaltyDefinitions;
  } else {
    penaltyCatalog = INITIAL_PENALTY_DEFINITIONS;
  }

  // 10. Tipos de participantes
  const participantTypes = edition?.participantTypes || [];

  return {
    competition: comp,
    edition,
    ruleset,
    rulesetVersion,
    scoringScale,
    penaltyPolicy,
    rubric,
    penaltyCatalog,
    participantTypes,
  };
}
