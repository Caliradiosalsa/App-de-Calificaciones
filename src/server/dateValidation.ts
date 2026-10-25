/**
 * Validación de fechas ISO 8601 compartida por la capa de persistencia.
 *
 * Vive en un módulo propio para que `persistence.ts` y `sqliteSchema.ts` la usen
 * sin introducir un ciclo de importación entre ambos (Step 3G, WS-B).
 */

/**
 * Valida si una cadena corresponde a una fecha ISO 8601 válida y calendáricamente posible.
 * Rechaza cadenas arbitrarias y fechas imposibles (ej. 31 de febrero o mes 13).
 */
export function isValidIsoDateString(str: any): boolean {
  if (typeof str !== 'string' || str.trim().length === 0) return false;
  const isoRegex = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-]\d{2}:?\d{2}))?$/i;
  const match = str.match(isoRegex);
  if (!match) return false;

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  const hour = parseInt(match[4], 10);
  const minute = parseInt(match[5], 10);
  const second = parseInt(match[6], 10);

  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23) return false;
  if (minute < 0 || minute > 59) return false;
  if (second < 0 || second > 59) return false;

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}
