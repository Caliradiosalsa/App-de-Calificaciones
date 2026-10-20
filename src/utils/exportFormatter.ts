/**
 * Utilidades Canónicas de Formateo y Serialización de Exportaciones (FOUNDATION-001)
 *
 * Protege contra vulnerabilidades conocidas de exportación:
 * - Neutralización de inyección de fórmulas CSV (CWE-1236).
 * - Sanitización de nombres de archivo con barras '/' o caracteres prohibidos.
 * - Formateo consistente de puntuaciones sin NaNs ni strings rotos.
 * - Serialización estructurada de tablas con UTF-8 BOM.
 */

import type { ExportTable, ExportContext } from '../types/exportContracts';
import type { DancerResult } from '../types/scoring';
import { roundToPrecision } from './scoringCalculations';

/**
 * Sanitiza el valor de una celda para evitar Inyección de Fórmulas CSV (CWE-1236).
 * Si el texto comienza con caracteres de comando en hojas de cálculo (=, +, -, @, \t, \r),
 * le antepone un apóstrofe (') para forzar su interpretación como texto literal.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  let str = String(value);
  if (str.length === 0) {
    return '';
  }

  // Eliminar caracteres de control peligrosos excepto tab y saltos reglamentarios
  str = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

  // Si es un número puro (ej. "8.50", "+8.50" o "-0.50"), no alterar
  const trimmed = str.trim();
  const isNumeric = /^[+-]?\d+(\.\d+)?$/.test(trimmed);
  if (isNumeric) {
    return trimmed;
  }

  // Caracteres que inician ejecución de fórmulas o macros en Excel / LibreOffice
  const formulaTriggers = ['=', '+', '-', '@', '\t', '\r', '\n', '\uFF1D', '\uFF0D', '\u2212'];
  const rawFirstChar = str.charAt(0);
  const trimmedFirstChar = str.trimStart().charAt(0);

  // Manejar también cadenas donde comillas envuelven un comando (ej. "=cmd...")
  const strippedQuoteFirstChar = str.trimStart().replace(/^["']+/, '').charAt(0);

  if (
    formulaTriggers.includes(rawFirstChar) ||
    formulaTriggers.includes(trimmedFirstChar) ||
    formulaTriggers.includes(strippedQuoteFirstChar)
  ) {
    return `'${str}`;
  }

  return str;
}

/**
 * Escapa un valor para formato CSV según estándar RFC 4180 con delimitador configurable (por defecto ';').
 */
export function escapeCsv(value: unknown, delimiter: string = ';'): string {
  const sanitized = sanitizeCsvCell(value);
  if (sanitized.includes(delimiter) || sanitized.includes('"') || sanitized.includes('\n') || sanitized.includes('\r')) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
}

/**
 * Escapa entidades HTML para prevenir Stored XSS en reportes e impresiones oficiales.
 */
export function escapeHtml(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Sanitiza el contenido de una celda para exportaciones XLSX.
 * Evita que Excel interprete celdas de texto como fórmulas ejecutables.
 */
export function sanitizeCellForXlsx(value: unknown): unknown {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  const trimmed = str.trim();
  if (/^[+-]?\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : trimmed;
  }
  return sanitizeCsvCell(str);
}

/**
 * Sanitiza nombres de archivo eliminando path traversal (..), caracteres de control,
 * bidi overrides y caracteres prohibidos en sistemas de archivos (/ \ : * ? " < > |).
 * Trunca a un máximo de 120 caracteres para evitar errores de longitud en sistemas de archivos.
 */
export function sanitizeFilename(filename: string, fallback: string = 'export'): string {
  if (!filename || typeof filename !== 'string' || filename.trim().length === 0) return fallback;

  // 1. Desarmar secuencias de path traversal (..)
  let cleaned = filename.replace(/\.{2,}/g, '_');

  // 2. Eliminar caracteres de control y bidi overrides
  cleaned = cleaned.replace(/[\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g, '');

  // 3. Reemplazar caracteres prohibidos en sistemas de archivos y espacios múltiples
  cleaned = cleaned
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, '_')
    .trim();

  if (cleaned.length === 0) return fallback;

  // 4. Truncar a máximo 120 caracteres preservando extensión si existe
  const lastDot = cleaned.lastIndexOf('.');
  if (lastDot > 0 && lastDot > cleaned.length - 8) {
    const namePart = cleaned.slice(0, lastDot);
    const extPart = cleaned.slice(lastDot);
    const maxNameLen = Math.max(1, 120 - extPart.length);
    cleaned = namePart.slice(0, maxNameLen) + extPart;
  } else if (cleaned.length > 120) {
    cleaned = cleaned.slice(0, 120);
  }

  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Formatea un puntaje con exactamente dos decimales, retornando '0.00' si es inválido.
 * Emplea roundToPrecision para consistencia de redondeo half-up con IEEE-754.
 */
export function formatExportScore(score: number | null | undefined, decimals: number = 2): string {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return (0).toFixed(decimals);
  }
  return roundToPrecision(score, decimals).toFixed(decimals);
}

/**
 * Genera la etiqueta canónica de puesto / podio / reconocimiento / ausencia para exportaciones.
 * Garantiza que didNotShow y participantes no calificados no reciban puestos ni medallas.
 */
export function getExportPositionLabel(
  result: Pick<DancerResult, 'rank' | 'isPodium' | 'isRecognition' | 'isTied' | 'didNotShow' | 'judgeCount'>
): string {
  if (result.didNotShow) {
    return 'Artista o Grupo no se presentó';
  }
  if (result.rank === 0 || result.judgeCount === 0) {
    return 'Pendiente / Sin calificar';
  }
  if (result.isPodium) {
    const medal = result.isTied
      ? ' (Podio)'
      : result.rank === 1
      ? ' (Oro - Podio)'
      : result.rank === 2
      ? ' (Plata - Podio)'
      : result.rank === 3
      ? ' (Bronce - Podio)'
      : ' (Podio)';
    return `${result.rank}° Lugar${result.isTied ? ' (Empate)' : ''}${medal}`;
  }
  if (result.isRecognition) {
    return `${result.rank}° Lugar${result.isTied ? ' (Empate)' : ''} (Reconocimiento de Honor)`;
  }
  return `Puesto ${result.rank}${result.isTied ? ' (Empate)' : ''}`;
}

/**
 * Construye una cadena CSV completa con UTF-8 BOM a partir de una estructura ExportTable o arreglos de encabezados y filas.
 */
export function buildCsvContent<T>(table: ExportTable<T>, delimiter?: string): string;
export function buildCsvContent(headers: string[], rows: unknown[][], delimiter?: string): string;
export function buildCsvContent<T>(
  tableOrHeaders: ExportTable<T> | string[],
  rowsOrDelimiter?: unknown[][] | string,
  maybeDelimiter: string = ';'
): string {
  if (Array.isArray(tableOrHeaders)) {
    const headers = tableOrHeaders;
    const rows = (Array.isArray(rowsOrDelimiter) ? rowsOrDelimiter : []) as unknown[][];
    const delimiter = typeof rowsOrDelimiter === 'string' ? rowsOrDelimiter : maybeDelimiter;
    const headerLine = headers.map((h) => escapeCsv(h, delimiter)).join(delimiter);
    const rowLines = rows.map((row) => row.map((val) => escapeCsv(val, delimiter)).join(delimiter));
    return `\uFEFF${[headerLine, ...rowLines].join('\r\n')}`;
  }

  const table = tableOrHeaders;
  const delimiter = typeof rowsOrDelimiter === 'string' ? rowsOrDelimiter : ';';
  const ctx = table.context;
  const activeColumns = table.columns.filter((col) => !col.include || col.include(ctx));

  const headerLine = activeColumns.map((col) => escapeCsv(col.header, delimiter)).join(delimiter);

  const rowLines = table.rows.map((row) => {
    return activeColumns
      .map((col) => {
        const val = col.value(row, ctx);
        return escapeCsv(val, delimiter);
      })
      .join(delimiter);
  });

  // UTF-8 BOM (\uFEFF) para correcta apertura de tildes y caracteres en Excel para Windows/Mac
  return `\uFEFF${[headerLine, ...rowLines].join('\r\n')}`;
}
