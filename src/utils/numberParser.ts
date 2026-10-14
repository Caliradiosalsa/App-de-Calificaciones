/**
 * Precision number parsing and validation for dance scoring.
 * Accepts both '.' and ',' as decimal separators.
 * Enforces two decimal places and ranges:
 * - Score: 5.00 to 10.00
 * - Penalty: 0.3 to 3.0 (or 0)
 */

export const MIN_SCORE = 5.0;
export const MAX_SCORE = 10.0;
export const MIN_PENALTY = 0.3;
export const MAX_PENALTY = 3.0;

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
 * Validates whether a score is within the legal 5.00 - 10.00 range.
 */
export function validateScore(val: number | null): { valid: boolean; error?: string } {
  if (val === null || isNaN(val)) {
    return { valid: false, error: 'Debe ingresar un valor numérico' };
  }
  if (val < MIN_SCORE) {
    return { valid: false, error: `La calificación mínima es ${MIN_SCORE.toFixed(2)}` };
  }
  if (val > MAX_SCORE) {
    return { valid: false, error: `La calificación máxima es ${MAX_SCORE.toFixed(2)}` };
  }
  return { valid: true };
}

/**
 * Validates whether a penalty is either 0 or within 0.3 - 3.0.
 */
export function validatePenalty(val: number | null): { valid: boolean; error?: string } {
  if (val === null || isNaN(val)) {
    return { valid: false, error: 'Valor de penalización inválido' };
  }
  if (val === 0) {
    return { valid: true };
  }
  if (val < MIN_PENALTY) {
    return { valid: false, error: `La penalización mínima es ${MIN_PENALTY.toFixed(2)}` };
  }
  if (val > MAX_PENALTY) {
    return { valid: false, error: `La penalización máxima es ${MAX_PENALTY.toFixed(2)}` };
  }
  return { valid: true };
}

/**
 * Formats a number to 2 decimal places with localized or standard dot representation.
 */
export function formatScore(num: number, useComma = false): string {
  if (isNaN(num)) return '0.00';
  const formatted = (Math.round(num * 100) / 100).toFixed(2);
  return useComma ? formatted.replace('.', ',') : formatted;
}
