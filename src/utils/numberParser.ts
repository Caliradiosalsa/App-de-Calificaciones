/**
 * Precision number parsing and validation for dance scoring.
 * Accepts both '.' and ',' as decimal separators.
 * Enforces two decimal places and ranges:
 * - Score: 5.00 to 10.00
 * - Penalty: 0.3 to 3.0 (or 0)
 */

import {
  hasMaxTwoDecimals,
  validateMaxPenaltyConfig,
  MIN_PENALTY,
} from '../types/scoring';
import { roundToPrecision } from './scoringCalculations';

export { hasMaxTwoDecimals, validateMaxPenaltyConfig, MIN_PENALTY, roundToPrecision };
export const MIN_SCORE = 5.0;
export const MAX_SCORE = 10.0;
export const MAX_PENALTY = 3.0;

/**
 * Deriva de forma limpia la calificación inicial sugerida por criterio para un participante nuevo,
 * garantizando compatibilidad con la escala de 10 puntos (retorna 8.00) y adaptándose
 * dinámicamente a escalas de 100 puntos (retorna 80.00) o rangos personalizados,
 * manteniéndose siempre dentro de [minScore, maxScore].
 */
export function deriveDefaultCriterionScore(minScore: number, maxScore: number): number {
  if (!Number.isFinite(minScore) || !Number.isFinite(maxScore)) {
    return 8.0;
  }
  if (minScore >= maxScore) {
    return minScore;
  }
  const target = roundToPrecision(maxScore * 0.8, 2);
  const clamped = Math.max(minScore, Math.min(maxScore, target));
  return roundToPrecision(clamped, 2);
}

/**
 * Normalizes a string by replacing commas with dots and trimming.
 */
export function normalizeDecimalString(val: string | number): string {
  if (typeof val === 'number') return isNaN(val) ? '' : val.toString();
  if (!val) return '';
  return val.toString().trim().replace(/,/g, '.');
}

/**
 * Parses a decimal string (with '.' or ',') into a number rounded to 2 decimals.
 * Returns null if invalid.
 */
export function parseFlexibleDecimal(val: string | number): number | null {
  const normalized = normalizeDecimalString(val);
  if (!normalized) return null;

  // Check if string contains only digits and at most one decimal point
  if (!/^\d+(\.\d{0,2})?$/.test(normalized)) {
    // If more than 2 decimals were provided, attempt to parse and round to 2 decimals
    const num = parseFloat(normalized);
    if (isNaN(num)) return null;
    return Math.round(num * 100) / 100;
  }

  const parsed = parseFloat(normalized);
  if (isNaN(parsed)) return null;
  return Math.round(parsed * 100) / 100;
}

/**
 * Parsea y valida estrictamente un string o número para penalizaciones o límites máximos de penalización.
 * - Soporta separador decimal '.' o ','.
 * - Rechaza entradas con más de dos decimales sin redondearlas ni normalizarlas silenciosamente.
 * - Devuelve { value: number | null, error?: string }.
 */
export function parsePenaltyDecimal(
  val: string | number | null | undefined
): { value: number | null; error?: string } {
  if (val === '' || val === null || val === undefined) {
    return { value: null };
  }

  if (typeof val === 'number') {
    if (isNaN(val) || !Number.isFinite(val)) {
      return { value: null, error: 'Debe ingresar un valor numérico válido.' };
    }
    if (!hasMaxTwoDecimals(val)) {
      return { value: null, error: 'No se permiten más de dos decimales.' };
    }
    return { value: val };
  }

  const trimmed = val.toString().trim();
  if (trimmed === '') {
    return { value: null };
  }

  // Soporte de coma o punto decimal
  const normalized = trimmed.replace(/,/g, '.');

  // Validar formato numérico decimal con signo opcional
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return { value: null, error: 'Debe ingresar un valor numérico válido.' };
  }

  // Comprobar cantidad de decimales sin redondear
  const dotIndex = normalized.indexOf('.');
  if (dotIndex !== -1) {
    const decimals = normalized.slice(dotIndex + 1);
    if (decimals.length > 2) {
      return { value: null, error: 'No se permiten más de dos decimales.' };
    }
  }

  const num = parseFloat(normalized);
  if (isNaN(num) || !Number.isFinite(num)) {
    return { value: null, error: 'Debe ingresar un valor numérico válido.' };
  }

  return { value: num };
}

/**
 * Validates whether a score is within the configured legal range (default: 5.00 - 10.00).
 */
export function validateScore(
  val: number | null,
  minScore: number = MIN_SCORE,
  maxScore: number = MAX_SCORE
): { valid: boolean; error?: string } {
  if (val === null || isNaN(val)) {
    return { valid: false, error: 'Debe ingresar un valor numérico' };
  }
  if (val < minScore) {
    return { valid: false, error: `La calificación mínima es ${minScore.toFixed(2)}` };
  }
  if (val > maxScore) {
    return { valid: false, error: `La calificación máxima es ${maxScore.toFixed(2)}` };
  }
  return { valid: true };
}

/**
 * Validates whether a penalty is either 0 or within 0.30 - maxPenalty.
 * If maxPenalty is 0.00, positive penalties are disabled.
 */
export function validatePenalty(
  val: number | null,
  maxPenalty: number = MAX_PENALTY,
  minPenalty: number = MIN_PENALTY
): { valid: boolean; error?: string } {
  if (val === null || isNaN(val)) {
    return { valid: false, error: 'Valor de penalización inválido' };
  }
  if (val === 0) {
    return { valid: true };
  }
  if (val < 0) {
    return { valid: false, error: 'La penalización no puede ser un valor negativo' };
  }
  if (!hasMaxTwoDecimals(val)) {
    return { valid: false, error: 'No se permiten más de dos decimales' };
  }
  if (maxPenalty === 0) {
    return { valid: false, error: 'Las penalizaciones positivas están deshabilitadas para esta categoría/modalidad' };
  }
  if (val > maxPenalty) {
    return { valid: false, error: `La penalización máxima es ${maxPenalty.toFixed(2)}` };
  }
  if (minPenalty > 0 && val < minPenalty) {
    return { valid: false, error: `La penalización mínima es ${minPenalty.toFixed(2)}` };
  }
  return { valid: true };
}

/**
 * Validates a penalty in conjunction with the base criteria score and configured minScore and maxPenalty.
 * If subtracting penalty leaves the net score below minScore, rejects that penalty.
 * An exact match (net === minScore) is valid.
 */
export function validatePenaltyWithNet(
  penalty: number | null,
  criteriaScore: number,
  minScore: number = MIN_SCORE,
  maxPenalty: number = MAX_PENALTY,
  minPenalty: number = MIN_PENALTY
): { valid: boolean; net: number; error?: string } {
  const penaltyValidation = validatePenalty(penalty, maxPenalty, minPenalty);
  if (!penaltyValidation.valid) {
    return { valid: false, net: criteriaScore, error: penaltyValidation.error };
  }

  const p = penalty ?? 0;
  const net = Math.round((criteriaScore - p) * 100) / 100;

  if (p > 0 && net < minScore) {
    return {
      valid: false,
      net,
      error: `La penalización (${p.toFixed(2)}) reduce la nota a ${net.toFixed(2)}, por debajo del mínimo permitido (${minScore.toFixed(2)}). Penalización rechazada.`,
    };
  }

  return { valid: true, net };
}

/**
 * Formats a number to 2 decimal places with localized or standard dot representation.
 */
export function formatScore(num: number, useComma = false): string {
  // P1-13: una sola política de redondeo. `Math.round(num*100)/100` discrepaba de
  // `roundToPrecision` en los medios exactos (9.995 → 9.99 aquí, 10.00 allí), así que la
  // pantalla y las exportaciones podían mostrar cifras distintas del mismo dato.
  if (typeof num !== 'number' || !Number.isFinite(num)) return '0.00';
  const formatted = roundToPrecision(num, 2).toFixed(2);
  return useComma ? formatted.replace('.', ',') : formatted;
}
