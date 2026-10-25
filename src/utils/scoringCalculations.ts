/**
 * Módulo puro de cálculos para evaluación, quórum y empates en competencias.
 *
 * @remarks
 * Cumple con AGENTS.md y docs/PROJECT_CONTEXT.md:
 * - Funciones puras desacopladas de componentes, base de datos y APIs.
 * - Exactitud matemática a dos decimales con redondeo consistente (Round Half Up).
 * - No fija valores predeterminados ni reglas oficiales para ninguna competencia.
 * - Valida configuraciones incompletas o incompatibles mediante errores explícitos.
 * - Detecta empates sin resolverlos automáticamente.
 */

import type {
  CriteriaAggregationMethod,
  JudgePanelAggregationMethod,
  QuorumRequirement,
  RoundJudgePanel,
  Round,
  RoundSnapshot,
  RoundType,
  RubricCriterion,
} from '../types/domain';

// ============================================================================
// ERRORES EXPLÍCITOS DE CONFIGURACIÓN Y CÁLCULO
// ============================================================================

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationError';
  }
}

export class CalculationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalculationError';
  }
}

// ============================================================================
// 1. UTILIDADES MATEMÁTICAS Y REDONDEO
// ============================================================================

/**
 * Redondeo matemático consistente (Round Half Up) con precisión decimal parametrizada.
 *
 * @param value Número a redondear.
 * @param decimals Cantidad de decimales requeridos (requisito del sistema: 2 decimales).
 * @throws {CalculationError} Si el valor no es un número finito.
 */
export function roundToPrecision(value: number, decimals: number = 2): number {
  if (!Number.isFinite(value)) {
    throw new CalculationError(`El valor a redondear no es un número finito: ${value}`);
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 2) {
    throw new ConfigurationError(
      `La precisión decimal debe ser un entero entre 0 y 2 decimales (requisito del sistema: máximo 2 decimales): ${decimals}`
    );
  }
  const factor = Math.pow(10, decimals);
  const sign = value < 0 ? -1 : 1;
  const absValue = Math.abs(value);
  // Un offset de 1e-9 absorbe los residuos binarios de punto flotante de IEEE-754 (ej. (8.25 + 8.26)/2 = 8.254999999999999)
  // sin alterar ningún promedio real entre jurados (cuya distancia mínima a la frontera 0.005 es ~2.6e-4).
  const rounded = (sign * Math.round(absValue * factor + 1e-9)) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Opciones para el cálculo de la nota neta con penalización.
 */
export interface NetScoreOptions {
  /** Escala mínima de calificación configurable por competencia/modalidad (ej. 5.00 o 6.00). Por defecto 5.0. */
  minScore?: number;
  /** Escala máxima de calificación permitida (ej. 10.00). Por defecto 10.0. */
  maxScore?: number;
  /** Si es true, el participante no se presentó (ausencia confirmada). La nota es 0.00 y no se trata como penalización. */
  didNotShow?: boolean;
  /** Precisión decimal requerida (por defecto 2). */
  decimals?: number;
}

/**
 * Calcula la calificación neta aplicando la deducción reglamentaria (penalización)
 * sobre la nota base de criterios, respetando el mínimo configurable por competencia.
 *
 * Reglas de integridad:
 * 1. La ausencia confirmada (`didNotShow: true`) tiene su tratamiento propio:
 *    el puntaje final es 0.00 y jamás se confunde con una nota penalizada.
 * 2. Si la deducción por penalización deja la nota por debajo del mínimo configurado (`net < minScore`),
 *    la penalización es RECHAZADA (arroja `CalculationError`). No se recorta ni eleva artificialmente al mínimo.
 * 3. Una nota neta exactamente igual al mínimo (`net === minScore`) sí es válida.
 * 4. Precisión matemática a dos decimales con redondeo consistente (Round Half Up).
 *
 * @param totalCriteria Nota base acumulada o promedio de criterios.
 * @param penalty Puntos de penalización o deducción reglamentaria (número no negativo).
 * @param options Opciones de escala mínima, máxima, ausencia y precisión decimal.
 * @returns Calificación neta final redondeada a dos decimales.
 * @throws {CalculationError} Si la penalización es negativa, excede el rango o deja la nota bajo el mínimo configurado.
 */
export function calculateNetScore(
  totalCriteria: number,
  penalty: number = 0,
  options: NetScoreOptions = {}
): number {
  if (options.didNotShow) {
    return 0;
  }

  const decimals = options.decimals ?? 2;
  const minScore = options.minScore ?? 5.0;
  const maxScore = options.maxScore ?? 10.0;

  if (!Number.isFinite(totalCriteria)) {
    throw new CalculationError(`La nota base de criterios no es un número finito: ${totalCriteria}`);
  }
  if (!Number.isFinite(penalty)) {
    throw new CalculationError(`La penalización no es un número finito: ${penalty}`);
  }
  if (!Number.isFinite(minScore) || !Number.isFinite(maxScore) || minScore > maxScore) {
    throw new ConfigurationError(`Rango de escala de calificación inválido: min=${minScore}, max=${maxScore}`);
  }

  const roundedCriteria = roundToPrecision(totalCriteria, decimals);
  const roundedPenalty = roundToPrecision(penalty, decimals);

  if (roundedPenalty < 0) {
    throw new CalculationError(`La penalización no puede ser un valor negativo: ${roundedPenalty}`);
  }

  const net = roundToPrecision(roundedCriteria - roundedPenalty, decimals);

  if (net < minScore) {
    throw new CalculationError(
      `Penalización rechazada: restar ${roundedPenalty.toFixed(decimals)} a la nota base ${roundedCriteria.toFixed(decimals)} resulta en ${net.toFixed(decimals)}, que queda por debajo del mínimo configurado (${minScore.toFixed(decimals)}). La nota no puede recortarse ni elevarse artificialmente.`
    );
  }

  if (net > maxScore) {
    throw new CalculationError(
      `La nota resultante ${net.toFixed(decimals)} excede el máximo permitido (${maxScore.toFixed(decimals)}).`
    );
  }

  return net;
}

/**
 * Valida si una penalización es admisible frente a una nota de criterios y un mínimo configurado.
 *
 * @param criteriaScore Nota base de criterios.
 * @param penalty Puntos de penalización.
 * @param minScore Mínimo configurado por competencia (ej. 5.00 o 6.00).
 * @param decimals Precisión decimal (por defecto 2).
 * @param maxPenalty Límite máximo de penalización configurado.
 */
export function validatePenaltyAgainstScore(
  criteriaScore: number,
  penalty: number,
  minScore: number = 5.0,
  decimals: number = 2,
  maxPenalty?: number
): { valid: boolean; net: number; error?: string } {
  const roundedCriteria = roundToPrecision(criteriaScore, decimals);
  const roundedPenalty = roundToPrecision(penalty, decimals);
  const net = roundToPrecision(roundedCriteria - roundedPenalty, decimals);

  if (roundedPenalty < 0) {
    return {
      valid: false,
      net,
      error: 'La penalización no puede ser un valor negativo.',
    };
  }

  if (maxPenalty !== undefined && roundedPenalty > roundToPrecision(maxPenalty, decimals)) {
    return {
      valid: false,
      net,
      error: `La penalización (${roundedPenalty.toFixed(decimals)}) supera el límite máximo permitido (${maxPenalty.toFixed(decimals)}).`,
    };
  }

  if (net < minScore) {
    return {
      valid: false,
      net,
      error: `La penalización (${roundedPenalty.toFixed(decimals)}) reduce la nota a ${net.toFixed(decimals)}, quedando por debajo del mínimo configurado (${minScore.toFixed(decimals)}). Penalización rechazada.`,
    };
  }

  return {
    valid: true,
    net,
  };
}

// ============================================================================
// 2. AGREGACIÓN DE CRITERIOS (UN SOLO JUEZ)
// ============================================================================

/**
 * Agrega las calificaciones por criterio asignadas por un juez según el método configurado en la rúbrica.
 *
 * Reglas de integridad:
 * - Cada juez asignado debe calificar todos los criterios de la ronda.
 * - Las notas deben estar dentro del rango [scaleMin, scaleMax] de cada criterio.
 * - Las ponderaciones deben ser mayores a cero en métodos ponderados.
 *
 * @param criteriaScores Diccionario de notas asignadas { [criterionId]: puntaje }.
 * @param criteria Lista de criterios configurados en la rúbrica.
 * @param method Método de agregación entre criterios ('sum' | 'weighted_average' | 'arithmetic_mean').
 * @param decimals Precisión decimal requerida (por defecto 2).
 * @returns Puntaje agregado del juez con hasta dos decimales.
 *
 * @deprecated Step 3G (ADR-3G-012) — DORMIDO. La producción usa la media aritmética
 * simple del servidor y de `calculateRoundResults`. Activar ponderación cambiaría
 * resultados oficiales y requiere una decisión de negocio (D9 permanece diferido).
 */
export function aggregateJudgeCriteria(
  criteriaScores: Record<string, number>,
  criteria: RubricCriterion[],
  method: CriteriaAggregationMethod,
  decimals: number = 2
): number {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 2) {
    throw new ConfigurationError(`La precisión decimal debe ser un entero entre 0 y 2 decimales: ${decimals}`);
  }

  if (!Array.isArray(criteria) || criteria.length === 0) {
    throw new ConfigurationError('La rúbrica no contiene criterios configurados para la evaluación.');
  }

  if (!criteriaScores || typeof criteriaScores !== 'object') {
    throw new CalculationError('Las notas por criterio del juez son requeridas y deben ser un objeto válido.');
  }

  // Validar consistencia de los criterios y recopilar notas
  let totalScore = 0;
  let totalWeight = 0;
  let weightedScoreSum = 0;

  for (const crit of criteria) {
    if (!crit.id || typeof crit.id !== 'string') {
      throw new ConfigurationError('Criterio con identificador inválido o faltante en la rúbrica.');
    }

    if (!Number.isFinite(crit.scaleMin) || !Number.isFinite(crit.scaleMax) || crit.scaleMin > crit.scaleMax) {
      throw new ConfigurationError(
        `La escala del criterio '${crit.name}' (${crit.id}) es inválida: min=${crit.scaleMin}, max=${crit.scaleMax}.`
      );
    }

    // Comprobar que el juez calificó este criterio
    const score = criteriaScores[crit.id];
    if (typeof score !== 'number' || !Number.isFinite(score)) {
      throw new CalculationError(
        `Falta la calificación para el criterio requerido '${crit.name}' (${crit.id}). Todos los criterios deben ser evaluados.`
      );
    }

    // Comprobar rango de la escala
    if (score < crit.scaleMin || score > crit.scaleMax) {
      throw new CalculationError(
        `La calificación ${score} para el criterio '${crit.name}' está fuera del rango permitido [${crit.scaleMin}, ${crit.scaleMax}].`
      );
    }

    totalScore += score;

    if (method === 'weighted_average') {
      if (!Number.isFinite(crit.weight) || crit.weight < 0) {
        throw new ConfigurationError(
          `El criterio '${crit.name}' tiene un peso inválido (${crit.weight}). Los pesos deben ser números no negativos.`
        );
      }
      totalWeight += crit.weight;
      weightedScoreSum += score * crit.weight;
    }
  }

  switch (method) {
    case 'sum':
      return roundToPrecision(totalScore, decimals);

    case 'arithmetic_mean':
      return roundToPrecision(totalScore / criteria.length, decimals);

    case 'weighted_average':
      if (totalWeight <= 0) {
        throw new ConfigurationError(
          'La sumatoria de los pesos de los criterios debe ser estrictamente mayor a cero para el promedio ponderado.'
        );
      }
      return roundToPrecision(weightedScoreSum / totalWeight, decimals);

    default:
      throw new ConfigurationError(`Método de agregación entre criterios no reconocido o no configurado: ${method}`);
  }
}

// ============================================================================
// 3. AGREGACIÓN DEL PANEL DE JUECES (RESULTADO DE LA RONDA)
// ============================================================================

/**
 * Agrega las notas netas de todos los jueces evaluadores según el método configurado en la rúbrica.
 *
 * @param judgeScores Lista de notas de los jueces evaluadores.
 * @param method Método de agregación del panel ('arithmetic_mean' | 'trimmed_olympic_mean' | 'total_sum' | 'median').
 * @param decimals Precisión decimal requerida (por defecto 2).
 * @returns Nota final consolidada del panel con hasta dos decimales.
 *
 * @deprecated Step 3G (ADR-3G-012) — DORMIDO. La producción usa la media aritmética
 * simple del servidor y de `calculateRoundResults`. Activar ponderación cambiaría
 * resultados oficiales y requiere una decisión de negocio (D9 permanece diferido).
 */
export function aggregateJudgePanelScores(
  judgeScores: number[],
  method: JudgePanelAggregationMethod,
  decimals: number = 2
): number {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 2) {
    throw new ConfigurationError(`La precisión decimal debe ser un entero entre 0 y 2 decimales: ${decimals}`);
  }

  if (!Array.isArray(judgeScores) || judgeScores.length === 0) {
    throw new CalculationError('No se proporcionaron calificaciones de jueces para consolidar.');
  }

  for (const s of judgeScores) {
    if (typeof s !== 'number' || !Number.isFinite(s)) {
      throw new CalculationError(`Se encontró una calificación inválida en el panel de jueces: ${s}`);
    }
  }

  switch (method) {
    case 'arithmetic_mean': {
      const sum = judgeScores.reduce((acc, curr) => acc + curr, 0);
      return roundToPrecision(sum / judgeScores.length, decimals);
    }

    case 'total_sum': {
      const sum = judgeScores.reduce((acc, curr) => acc + curr, 0);
      return roundToPrecision(sum, decimals);
    }

    case 'trimmed_olympic_mean': {
      // El descarte olímpico requiere al menos 3 calificaciones para descartar nota mayor y menor
      if (judgeScores.length < 3) {
        throw new CalculationError(
          `El método de descarte olímpico requiere un mínimo de 3 calificaciones de jueces. Se recibieron ${judgeScores.length}.`
        );
      }
      const sorted = [...judgeScores].sort((a, b) => a - b);
      // Descartar una nota menor (primer elemento) y una nota mayor (último elemento)
      const trimmed = sorted.slice(1, -1);
      const sum = trimmed.reduce((acc, curr) => acc + curr, 0);
      return roundToPrecision(sum / trimmed.length, decimals);
    }

    case 'median': {
      const sorted = [...judgeScores].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      if (sorted.length % 2 !== 0) {
        return roundToPrecision(sorted[mid], decimals);
      } else {
        const medianAvg = (sorted[mid - 1] + sorted[mid]) / 2;
        return roundToPrecision(medianAvg, decimals);
      }
    }

    default:
      throw new ConfigurationError(`Método de agregación de panel no reconocido o no configurado: ${method}`);
  }
}

// ============================================================================
// 4. EVALUACIÓN DE QUÓRUM CONTRA EL PANEL ASIGNADO
// ============================================================================

export interface QuorumEvaluationResult {
  quorumReached: boolean;
  assignedJudgeCount: number;
  evaluatedJudgeCount: number;
  evaluatedAssignedJudgeCount: number;
  coveragePercentage: number;
  mode: QuorumRequirement['mode'];
  requiredJudgeCount?: number;
  requiredPanelPercentage?: number;
  unassignedEvaluators: string[];
  missingAssignedJudges: string[];
}

/**
 * Evalúa si una ronda alcanzó el quórum reglamentario basándose estrictamente en los jueces
 * asignados a esa ronda y en el modo configurado en `RoundJudgePanel`.
 *
 * Reglas de integridad:
 * - Nunca asume un panel fijo (ej. 10 jurados).
 * - Solo los jueces que pertenezcan a `assignedJudgeIds` cuentan para el quórum.
 * - Detecta si jueces no asignados intentaron evaluar y los reporta como anomalía.
 *
 * @param panel Configuración del panel de la ronda con su regla de quórum.
 * @param evaluatedJudgeIds Lista de identificadores de usuarios que han enviado calificaciones.
 */
export function evaluateRoundQuorum(
  panel: RoundJudgePanel,
  evaluatedJudgeIds: string[]
): QuorumEvaluationResult {
  if (!panel || typeof panel !== 'object') {
    throw new ConfigurationError('El panel de jurados de la ronda no está configurado.');
  }

  if (!Array.isArray(panel.assignedJudgeIds) || panel.assignedJudgeIds.length === 0) {
    throw new ConfigurationError('El panel de la ronda debe tener al menos un juez asignado.');
  }

  if (!panel.quorum || typeof panel.quorum !== 'object' || !panel.quorum.mode) {
    throw new ConfigurationError('La regla de quórum del panel no está configurada.');
  }

  if (!Array.isArray(evaluatedJudgeIds)) {
    throw new CalculationError('La lista de jueces evaluadores debe ser un arreglo.');
  }

  // Normalizar y deducir jueces únicos
  const assignedUnique = Array.from(new Set(panel.assignedJudgeIds));
  const evaluatedUnique = Array.from(new Set(evaluatedJudgeIds));

  const assignedSet = new Set(assignedUnique);
  const evaluatedAssigned = evaluatedUnique.filter((id) => assignedSet.has(id));
  const unassignedEvaluators = evaluatedUnique.filter((id) => !assignedSet.has(id));
  const missingAssignedJudges = assignedUnique.filter((id) => !evaluatedUnique.includes(id));

  const assignedCount = assignedUnique.length;
  const evaluatedAssignedCount = evaluatedAssigned.length;
  // Proporción real sin redondear para la evaluación matemática del quórum
  const actualRatio = evaluatedAssignedCount / assignedCount;
  // Redondeo a máximo dos decimales exclusivamente para reporte o visualización
  const coveragePercentage = roundToPrecision(actualRatio * 100, 2);

  const quorum = panel.quorum;

  switch (quorum.mode) {
    case 'minimum_count': {
      if (!Number.isInteger(quorum.minJudgeCount) || quorum.minJudgeCount <= 0) {
        throw new ConfigurationError(
          `La cantidad mínima de jueces requerida debe ser un entero positivo: ${quorum.minJudgeCount}.`
        );
      }
      if (quorum.minJudgeCount > assignedCount) {
        throw new ConfigurationError(
          `Configuración incompatible: el quórum mínimo exigido (${quorum.minJudgeCount} jueces) supera los jueces asignados a la ronda (${assignedCount}).`
        );
      }
      const quorumReached = evaluatedAssignedCount >= quorum.minJudgeCount;
      return {
        quorumReached,
        assignedJudgeCount: assignedCount,
        evaluatedJudgeCount: evaluatedUnique.length,
        evaluatedAssignedJudgeCount: evaluatedAssignedCount,
        coveragePercentage,
        mode: 'minimum_count',
        requiredJudgeCount: quorum.minJudgeCount,
        unassignedEvaluators,
        missingAssignedJudges,
      };
    }

    case 'percentage': {
      if (
        typeof quorum.minPanelPercentage !== 'number' ||
        !Number.isFinite(quorum.minPanelPercentage) ||
        quorum.minPanelPercentage <= 0 ||
        quorum.minPanelPercentage > 100
      ) {
        throw new ConfigurationError(
          `El porcentaje de quórum exigido debe estar en el rango (0, 100]: ${quorum.minPanelPercentage}.`
        );
      }
      // Comparar la proporción real sin redondear
      const requiredRatio = quorum.minPanelPercentage / 100;
      const quorumReached = actualRatio >= requiredRatio;
      return {
        quorumReached,
        assignedJudgeCount: assignedCount,
        evaluatedJudgeCount: evaluatedUnique.length,
        evaluatedAssignedJudgeCount: evaluatedAssignedCount,
        coveragePercentage,
        mode: 'percentage',
        requiredPanelPercentage: quorum.minPanelPercentage,
        unassignedEvaluators,
        missingAssignedJudges,
      };
    }

    case 'both_required': {
      if (!Number.isInteger(quorum.minJudgeCount) || quorum.minJudgeCount <= 0) {
        throw new ConfigurationError(
          `En modo both_required, la cantidad mínima de jueces debe ser un entero positivo: ${quorum.minJudgeCount}.`
        );
      }
      if (quorum.minJudgeCount > assignedCount) {
        throw new ConfigurationError(
          `Configuración incompatible en both_required: el quórum mínimo (${quorum.minJudgeCount}) supera los jueces asignados (${assignedCount}).`
        );
      }
      if (
        typeof quorum.minPanelPercentage !== 'number' ||
        !Number.isFinite(quorum.minPanelPercentage) ||
        quorum.minPanelPercentage <= 0 ||
        quorum.minPanelPercentage > 100
      ) {
        throw new ConfigurationError(
          `En modo both_required, el porcentaje de quórum debe estar en el rango (0, 100]: ${quorum.minPanelPercentage}.`
        );
      }
      const requiredRatio = quorum.minPanelPercentage / 100;
      const countReached = evaluatedAssignedCount >= quorum.minJudgeCount;
      // Comparar la proporción real sin redondear
      const percentReached = actualRatio >= requiredRatio;
      const quorumReached = countReached && percentReached;
      return {
        quorumReached,
        assignedJudgeCount: assignedCount,
        evaluatedJudgeCount: evaluatedUnique.length,
        evaluatedAssignedJudgeCount: evaluatedAssignedCount,
        coveragePercentage,
        mode: 'both_required',
        requiredJudgeCount: quorum.minJudgeCount,
        requiredPanelPercentage: quorum.minPanelPercentage,
        unassignedEvaluators,
        missingAssignedJudges,
      };
    }

    default:
      throw new ConfigurationError(
        `Modo de quórum no reconocido o no configurado: ${(quorum as { mode?: string }).mode}`
      );
  }
}

// ============================================================================
// 5. DETECCIÓN DE EMPATES (PODIO Y CORTE CLASIFICATORIO)
// ============================================================================

export interface ParticipantScoreItem {
  participantId: string;
  finalScore: number;
}

export type TieScope =
  | 'podium'                  // Empate que afecta los 3 puestos de podio
  | 'additional_medalists'     // Empate entre medallistas adicionales configurados (puestos 4 a lastAwardedRank)
  | 'last_medal_boundary'     // Empate que cruza la frontera de la última medalla (un puesto adentro y otro afuera)
  | 'outside_awarded'         // Empate completamente posterior al límite de medallas (no genera aviso de desempate)
  | 'non_final_round';        // Empate en ronda no final (no genera aviso de desempate)

export interface DetectedTie {
  id: string;
  tiedScore: number;
  participantIds: string[];
  ranks: number[];
  scope: TieScope;
  isPodiumTie: boolean;
  isAdditionalMedalistTie: boolean;
  isLastMedalBoundaryTie: boolean;
  requiresDebateNotification: boolean;
}

export interface TieDetectionOptions {
  /**
   * Tipo de ronda. Los avisos de desempate aplican ÚNICAMENTE a la ronda final ('final').
   * Si no se especifica o la ronda no es 'final', los empates se detectan y reportan, pero NO
   * generan avisos de debate (isFinalRound: false, requiresDebateNotification: false).
   */
  roundType?: RoundType;
  /**
   * Cantidad de medallistas adicionales configurados más allá del podio de 3 puestos.
   * Debe ser un entero entre 0 y 10 (por defecto 0).
   */
  additionalMedalists?: number;
  /** Precisión decimal para evaluar la igualdad (requisito: máximo 2 decimales) */
  decimals?: number;
}

export interface TieDetectionResult {
  hasTies: boolean;
  hasDebateTies: boolean;
  podiumLimit: number; // Siempre 3
  additionalMedalists: number; // Entre 0 y 10
  lastAwardedRank: number; // 3 + additionalMedalists
  isFinalRound: boolean;
  roundType?: RoundType;
  ties: DetectedTie[];
  rankedParticipants: {
    participantId: string;
    finalScore: number;
    rank: number;
    isTied: boolean;
  }[];
}

/**
 * Detecta empates matemáticos a dos decimales en los puestos premiados de la ronda final.
 *
 * Reglas del certamen:
 * 1. Los avisos de debate aplican ÚNICAMENTE a la ronda final explícita ('final').
 *    Si falta el tipo de ronda o no es 'final', el sistema detecta el empate pero NO genera avisos de debate.
 * 2. El podio siempre comprende exactamente 3 puestos.
 * 3. Se configuran entre 0 y 10 medallistas adicionales por evento/categoría.
 * 4. Solo genera empates relevantes para debate (`requiresDebateNotification: true`)
 *    si afectan posiciones premiadas (hasta lastAwardedRank) o cruzan el límite de la última medalla.
 * 5. Los empates completamente posteriores a ese límite y los de rondas no finales
 *    NO generan avisos de desempate.
 * 6. REGLA INVIOLABLE: El sistema jamás decide el ganador ni modifica las posiciones de los empatados.
 *    Todos los participantes empatados conservan idéntico puesto (`rank`) y se reportan con `isTied: true`.
 *
 * @param participantScores Lista de competidores con su nota final calculada.
 * @param options Opciones configurables (roundType, additionalMedalists, decimals).
 */
export function detectTies(
  participantScores: ParticipantScoreItem[],
  options: TieDetectionOptions = {}
): TieDetectionResult {
  if (!Array.isArray(participantScores)) {
    throw new CalculationError('La lista de participantes y notas debe ser un arreglo.');
  }

  const decimals = options.decimals ?? 2;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 2) {
    throw new ConfigurationError(`La precisión decimal para detección de empates debe ser entre 0 y 2: ${decimals}`);
  }

  const additionalMedalists = options.additionalMedalists ?? 0;
  if (!Number.isInteger(additionalMedalists) || additionalMedalists < 0 || additionalMedalists > 10) {
    throw new ConfigurationError(
      `additionalMedalists debe ser un entero entre 0 y 10 (se recibió: ${additionalMedalists}).`
    );
  }

  const PODIUM_LIMIT = 3; // El podio siempre comprende exactamente 3 puestos
  const lastAwardedRank = PODIUM_LIMIT + additionalMedalists;
  const isFinalRound = options.roundType === 'final';

  if (participantScores.length === 0) {
    return {
      hasTies: false,
      hasDebateTies: false,
      podiumLimit: PODIUM_LIMIT,
      additionalMedalists,
      lastAwardedRank,
      isFinalRound,
      roundType: options.roundType,
      ties: [],
      rankedParticipants: [],
    };
  }

  // Validar y redondear notas
  const validatedScores = participantScores.map((p, idx) => {
    if (!p.participantId || typeof p.participantId !== 'string') {
      throw new CalculationError(`El participante en la posición ${idx} no tiene un participantId válido.`);
    }
    if (typeof p.finalScore !== 'number' || !Number.isFinite(p.finalScore)) {
      throw new CalculationError(
        `El participante '${p.participantId}' tiene una calificación no finita o inválida: ${p.finalScore}.`
      );
    }
    return {
      participantId: p.participantId,
      finalScore: roundToPrecision(p.finalScore, decimals),
    };
  });

  // Ordenar de mayor a menor nota
  validatedScores.sort((a, b) => b.finalScore - a.finalScore);

  // Asignar rangos estándar para empates
  const rankedParticipants: {
    participantId: string;
    finalScore: number;
    rank: number;
    isTied: boolean;
  }[] = [];

  // Agrupar por puntaje redondeado
  const scoreGroups = new Map<number, { participantId: string; initialIndex: number }[]>();
  validatedScores.forEach((item, index) => {
    const list = scoreGroups.get(item.finalScore) || [];
    list.push({ participantId: item.participantId, initialIndex: index });
    scoreGroups.set(item.finalScore, list);
  });

  const ties: DetectedTie[] = [];
  let currentRank = 1;

  for (const [score, items] of scoreGroups.entries()) {
    const isTied = items.length > 1;
    const ranksInGroup: number[] = [];

    for (let i = 0; i < items.length; i++) {
      ranksInGroup.push(currentRank + i);
    }

    // Asignar rango idéntico compartido sin declarar ganadores
    items.forEach((item) => {
      rankedParticipants.push({
        participantId: item.participantId,
        finalScore: score,
        rank: currentRank,
        isTied,
      });
    });

    if (isTied) {
      // 1. Podio: algún puesto del grupo está dentro del podio (puestos 1, 2 o 3)
      const isPodiumTie = ranksInGroup.some((r) => r <= PODIUM_LIMIT);

      // 2. Medallistas adicionales: algún puesto está dentro de los adicionales (puestos 4 a lastAwardedRank)
      const isAdditionalMedalistTie = ranksInGroup.some((r) => r > PODIUM_LIMIT && r <= lastAwardedRank);

      // 3. Cruce del límite de la última medalla: el grupo cruza la frontera del último puesto premiado
      // (al menos un participante quedaría adentro <= lastAwardedRank y al menos uno afuera > lastAwardedRank)
      const isLastMedalBoundaryTie =
        ranksInGroup.some((r) => r <= lastAwardedRank) &&
        ranksInGroup.some((r) => r > lastAwardedRank);

      // 4. Posterior al límite: todos los puestos del grupo son estrictamente mayores que lastAwardedRank
      const isBeyondLimit = ranksInGroup.every((r) => r > lastAwardedRank);

      // Determinar ámbito (scope)
      let scope: TieScope;
      if (!isFinalRound) {
        scope = 'non_final_round';
      } else if (isBeyondLimit) {
        scope = 'outside_awarded';
      } else if (isLastMedalBoundaryTie) {
        scope = 'last_medal_boundary';
      } else if (isPodiumTie) {
        scope = 'podium';
      } else {
        scope = 'additional_medalists';
      }

      // Regla del certamen:
      // Solo genera empates relevantes para debate si es ronda final Y
      // (afecta posiciones premiadas o cruza el límite de la última medalla).
      // Los empates completamente posteriores o de rondas no finales NO generan avisos.
      const requiresDebateNotification = isFinalRound && !isBeyondLimit;

      ties.push({
        id: `tie-${score.toFixed(decimals).replace('.', '_')}-${items.map((x) => x.participantId).join('_')}`,
        tiedScore: score,
        participantIds: items.map((x) => x.participantId),
        ranks: ranksInGroup,
        scope,
        isPodiumTie,
        isAdditionalMedalistTie,
        isLastMedalBoundaryTie,
        requiresDebateNotification,
      });
    }

    currentRank += items.length;
  }

  const hasDebateTies = ties.some((t) => t.requiresDebateNotification);

  return {
    hasTies: ties.length > 0,
    hasDebateTies,
    podiumLimit: PODIUM_LIMIT,
    additionalMedalists,
    lastAwardedRank,
    isFinalRound,
    roundType: options.roundType,
    ties,
    rankedParticipants,
  };
}

// ============================================================================
// 4. ALERTAS TEMPRANAS PROVISIONALES DURANTE PRESENTACIONES
// ============================================================================

export interface ProvisionalParticipantProgress {
  participantId: string;
  participantName: string;
  scoredJudgeCount: number;
  assignedJudgeCount: number;
}

export interface ProvisionalTieAlertItem {
  roundKey: string;
  categoryId: string;
  categoryName: string;
  modalityId: string;
  modalityName: string;
  tiedScore: number;
  ranks: number[];
  participantIds: string[];
  participantNames: string[];
  participantProgress: ProvisionalParticipantProgress[];
  isProvisional: true;
  requiresDebateNotification: false;
  disclaimer: string;
}

/**
 * Detecta alertas tempranas provisionales durante las presentaciones en curso.
 *
 * @remarks
 * Reglas:
 * 1. Aplica únicamente a modalidades identificadas explícitamente como ronda final ('final').
 * 2. Evalúa únicamente los resultados acumulados de los artistas que ya cuentan con calificaciones registradas.
 * 3. Notifica a admin y superadmin de un posible empate relevante en puestos premiados.
 * 4. Muestra cuántos jueces han calificado a cada artista empatado y cuántos están asignados al panel.
 * 5. Debe quedar claramente marcada como provisional (`isProvisional: true`).
 * 6. NO inicia un debate formal (`requiresDebateNotification: false`) ni define puestos ni ganadores.
 * 7. Se actualiza o retira automáticamente cuando cambian las calificaciones.
 */
export function detectProvisionalTies(
  scoredDancers: {
    participantId: string;
    participantName: string;
    finalScore: number;
    scoredJudgeCount?: number;
    assignedJudgeCount?: number;
  }[],
  options: TieDetectionOptions & {
    roundKey?: string;
    categoryId?: string;
    categoryName?: string;
    modalityId?: string;
    modalityName?: string;
    assignedJudgeIds?: string[];
    assignedJudgeCount?: number;
  }
): ProvisionalTieAlertItem[] {
  if (options.roundType !== 'final') {
    return [];
  }
  // Si no hay panel configurado, no invente un total de jueces ni genere una alerta basada en calificaciones ajenas al panel
  if (options.assignedJudgeCount !== undefined && options.assignedJudgeCount <= 0) {
    return [];
  }
  if (options.assignedJudgeIds !== undefined && options.assignedJudgeIds.length === 0) {
    return [];
  }
  if (!Array.isArray(scoredDancers) || scoredDancers.length < 2) {
    return [];
  }

  const tieResult = detectTies(
    scoredDancers.map((d) => ({
      participantId: d.participantId,
      finalScore: d.finalScore,
    })),
    {
      roundType: 'final',
      additionalMedalists: options.additionalMedalists,
      decimals: options.decimals ?? 2,
    }
  );

  if (!tieResult.hasDebateTies) {
    return [];
  }

  return tieResult.ties
    .filter((t) => t.requiresDebateNotification)
    .map((t) => {
      const participantProgress: ProvisionalParticipantProgress[] = t.participantIds.map((pId) => {
        const found = scoredDancers.find((d) => d.participantId === pId);
        return {
          participantId: pId,
          participantName: found?.participantName || pId,
          scoredJudgeCount: found?.scoredJudgeCount ?? 1,
          assignedJudgeCount: found?.assignedJudgeCount ?? options.assignedJudgeCount ?? 0,
        };
      });

      return {
        roundKey: options.roundKey || `${options.categoryId || ''}_${options.modalityId || ''}`,
        categoryId: options.categoryId || '',
        categoryName: options.categoryName || '',
        modalityId: options.modalityId || '',
        modalityName: options.modalityName || '',
        tiedScore: t.tiedScore,
        ranks: t.ranks,
        participantIds: t.participantIds,
        participantNames: t.participantIds.map(
          (pId) => scoredDancers.find((d) => d.participantId === pId)?.participantName || pId
        ),
        participantProgress,
        isProvisional: true as const,
        requiresDebateNotification: false as const,
        disclaimer:
          'Alerta temprana provisional generada durante las presentaciones en tarima según puntajes acumulados. NO inicia debate ni decide puestos oficiales.',
      };
    });
}

// ============================================================================
// 5. NOTIFICACIÓN DE CONVOCATORIA AL PANEL ASIGNADO
// ============================================================================

export interface ConvocationMessageItem {
  id: string;
  roundId?: string;
  roundKey: string;
  userId: string;
  userName?: string;
  message: string;
  timestamp: string;
  isConvocation?: boolean;
}

export interface UserTarget {
  id: string;
  role: string;
}

export interface ModalityWithPanel {
  id: string;
  assignedJudgeIds?: string[];
}

export interface CategoryWithModalities {
  id: string;
  modalities: ModalityWithPanel[];
}

/**
 * Determina si una sesión abierta de un usuario debe recibir la alerta de convocatoria a debate.
 *
 * Reglas de certamen:
 * 1. Solo aplica si el usuario es juez ('judge').
 * 2. El mensaje debe ser una convocatoria de debate (`isConvocation: true` o prefijo formal).
 * 3. NO notifica al propio juez que emitió la convocatoria.
 * 4. Notifica exclusivamente a los jueces que pertenezcan al panel asignado (`assignedJudgeIds`).
 *    NO notifica a jueces fuera del panel asignado.
 * 5. Respeta el descarte local en la sesión y el límite de caducidad temporal (por defecto 5 minutos).
 */
export function shouldNotifyJudgeOfConvocation(
  msg: ConvocationMessageItem,
  user: UserTarget | null | undefined,
  categories: CategoryWithModalities[],
  options?: {
    maxAgeMs?: number;
    now?: number;
    dismissedIds?: string[];
    rounds?: Round[];
    roundSnapshots?: Record<string, RoundSnapshot>;
  }
): boolean {
  if (!user || user.role !== 'judge') return false;

  const isConv = Boolean(msg.isConvocation) || msg.message.startsWith('🚨 Convocatoria formal de debate');
  if (!isConv) return false;

  // No notificar al convocante
  if (msg.userId === user.id) return false;

  // Descartado localmente por este usuario
  if (options?.dismissedIds && options.dismissedIds.includes(msg.id)) return false;

  // Modalidad dueña de la clave `${catId}_${modId}` del mensaje (para el fallback legacy).
  const modalityByRoundKey = categories
    .flatMap((category) =>
      category.modalities.map((item) => ({ categoryId: category.id, modality: item }))
    )
    .filter(({ categoryId, modality: item }) => `${categoryId}_${item.id}` === msg.roundKey)[0];

  let assignedJudgeIds: string[] | undefined;
  if (msg.roundId) {
    const round = options?.rounds?.find((candidate) => candidate.id === msg.roundId);
    if (!round) return false;
    const snapshot = round.snapshot || options?.roundSnapshots?.[round.id];
    const panel = snapshot?.judgePanel || round.judgePanel;
    const isSyntheticLegacyRound =
      round.id === `round-${round.categoryId}-${round.modalityId}` &&
      round.legacyRoundKey === msg.roundKey &&
      round.rulesetVersionId === 'ruleset-legacy-v1';
    /*
     * Family C / Q1: solo la ronda LEGACY sintetizada, sin snapshot ni bloqueo y con el
     * panel vacío que la migración dejó, hereda el panel vivo de la modalidad. Un
     * snapshot o panel MODERNO vacío sigue siendo autoritativo y NO cae al panel vivo:
     * ahí `assignedJudgeIds` queda vacío y no se notifica a nadie.
     */
    const useLiveModalityPanel =
      !snapshot &&
      !round.isPanelLocked &&
      isSyntheticLegacyRound &&
      panel.assignedJudgeIds.length === 0;
    assignedJudgeIds = useLiveModalityPanel
      ? modalityByRoundKey?.modality?.assignedJudgeIds
      : panel.assignedJudgeIds;
  } else {
    const matchingCategories = categories
      .flatMap((category) =>
        category.modalities.map((item) => ({
          categoryId: category.id,
          modality: item,
        }))
      )
      .filter(({ categoryId, modality: item }) => `${categoryId}_${item.id}` === msg.roundKey);
    const { categoryId, modality } = matchingCategories[0] || {};
    const matchingRounds = (options?.rounds || []).filter(
      (round) =>
        round.modalityId === modality?.id &&
        (!round.categoryId || round.categoryId === categoryId)
    );
    const legacyRound = matchingRounds.find(
      (round) =>
        round.id === `round-${categoryId}-${modality?.id}` &&
        round.legacyRoundKey === msg.roundKey &&
        round.rulesetVersionId === 'ruleset-legacy-v1'
    );
    if (matchingRounds.length > 0 && !legacyRound) return false;

    if (legacyRound) {
      const snapshot = legacyRound.snapshot || options?.roundSnapshots?.[legacyRound.id];
      const panel = snapshot?.judgePanel || legacyRound.judgePanel;
      assignedJudgeIds =
        panel.assignedJudgeIds.length > 0 || legacyRound.isPanelLocked
          ? panel.assignedJudgeIds
          : modality?.assignedJudgeIds;
    } else {
      assignedJudgeIds = modality?.assignedJudgeIds;
    }
  }

  const isAssigned = Array.isArray(assignedJudgeIds) && assignedJudgeIds.includes(user.id);
  if (!isAssigned) return false;

  // Caducidad temporal (5 minutos por defecto)
  const maxAge = options?.maxAgeMs ?? 5 * 60 * 1000;
  const now = options?.now ?? Date.now();
  const msgTime = new Date(msg.timestamp).getTime();
  const age = now - msgTime;
  if (Number.isNaN(age) || age < 0 || age > maxAge) return false;

  return true;
}
