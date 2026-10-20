/**
 * Universal Importer Utility (UX-007):
 * Soporta Excel (.xlsx, .xls), CSV (RFC 4180, delimitadores automáticos ',', ';', '\t', BOM UTF-8),
 * JSON estructurado, documentos Word (.docx vía mammoth), y texto copiado/pegado de Google Sheets.
 * Genera plantillas oficiales descargables en Excel.
 */

import mammoth from 'mammoth';
import type { Category, Dancer, CompetitionSettings } from '../types/scoring.ts';
import { isBibNumberEnabled } from '../types/scoring.ts';
import type {
  ColumnMappingConfig,
  ImportInspectionResult,
  ImportIssue,
  ImportValidationSummary,
  SheetMetadata,
  SupportedImportFormat,
  SystemTargetField,
  ValidatedImportRow,
} from '../types/importContracts.ts';
import type { RawImportRow } from '../types/importContracts.ts';

/**
 * Carga diferida de la biblioteca de Excel.
 *
 * `xlsx` pesa varios cientos de KB. Importarla de forma estática lo descarga en el
 * arranque para TODOS los usuarios, incluidos los jueces que solo califican y nunca
 * importan ni exportan nada. Con `await loadXLSX()` la librería baja solo cuando un
 * administrador realmente abre un Excel o descarga una plantilla.
 */
type XLSXModule = typeof import('xlsx');
let xlsxPromise: Promise<XLSXModule> | null = null;

export function loadXLSX(): Promise<XLSXModule> {
  if (!xlsxPromise) {
    xlsxPromise = import('xlsx').catch((err) => {
      // Permite reintentar tras un fallo transitorio de red en vez de quedar envenenado.
      xlsxPromise = null;
      throw err;
    });
  }
  return xlsxPromise;
}

/**
 * Límite máximo de tamaño de archivo (5 MB).
 * Un listado masivo de miles de bailarines no supera 1-2 MB.
 * Limitar a 5 MB previene ataques de denegación de servicio (zip-bomb en XLSX/DOCX).
 */
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Límite máximo de participantes por lote (2,000 registros).
 */
export const MAX_IMPORT_ROWS = 2000;

/**
 * Límite máximo de texto copiado y pegado (2 MB / 2,000,000 caracteres).
 */
export const MAX_PASTED_TEXT_CHARS = 2 * 1024 * 1024;

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function assertFileWithinSizeLimit(file: File): void {
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    const mb = (MAX_IMPORT_FILE_BYTES / (1024 * 1024)).toFixed(0);
    const real = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `El archivo es demasiado grande (${real} MB). El máximo permitido es ${mb} MB. ` +
        `Divide el listado en varios archivos e impórtalos por separado.`
    );
  }
}

/**
 * Sanitiza valores de texto:
 * - Elimina caracteres de control ASCII invisibles y Bidi Overrides (Trojan Source).
 * - Aplica trim() y limita longitud máxima.
 */
export function sanitizeImportText(val: unknown, maxLen = 150): string {
  if (val === null || val === undefined) return '';
  const str = String(val)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return str.slice(0, maxLen);
}

/**
 * Normaliza nombres para comparación de duplicados (insensible a acentos y mayúsculas).
 */
export function normalizeTextForComparison(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export type { RawImportRow };

export interface ParseResult {
  rows: RawImportRow[];
  headers: string[];
  totalDetected: number;
  warnings: string[];
}

/**
 * Detecta delimitador CSV analizando las primeras líneas del archivo.
 */
export function detectCsvDelimiter(sampleText: string): string {
  const lines = sampleText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 5);

  if (lines.length === 0) return ',';

  const candidates = [';', '\t', ','];
  let bestDelim = ',';
  let maxScore = -1;

  for (const delim of candidates) {
    const counts = lines.map((line) => {
      let count = 0;
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') inQuotes = !inQuotes;
        else if (char === delim && !inQuotes) count++;
      }
      return count;
    });

    const firstCount = counts[0];
    if (firstCount > 0 && counts.every((c) => c === firstCount)) {
      const score = firstCount * 10;
      if (score > maxScore) {
        maxScore = score;
        bestDelim = delim;
      }
    } else if (firstCount > 0 && maxScore === -1) {
      bestDelim = delim;
    }
  }

  return bestDelim;
}

/**
 * Parser CSV conforme a RFC 4180.
 * Soporta comillas dobles, comillas escapadas (""), saltos de línea y delimitadores internos.
 */
export function parseCsvContentRFC4180(content: string, delimiter?: string): string[][] {
  const cleanContent = content.replace(/^\uFEFF/, '');
  const delim = delimiter || detectCsvDelimiter(cleanContent);
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleanContent.length; i++) {
    const char = cleanContent[i];
    const nextChar = cleanContent[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        currentCell += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === delim && !inQuotes) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if ((char === '\r' || char === '\n') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++;
      }
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += char;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

/**
 * Detecta el mapeo de columnas a partir de encabezados de tabla con scoring y límites de palabra.
 */
export function detectColumnMapping(headers: string[]): {
  bibKey: string;
  nameKey: string;
  catKey: string;
  modKey: string;
  studioKey: string;
  confidences: Record<SystemTargetField, 'auto' | 'unmapped'>;
} {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();

  let bibKey = '';
  let nameKey = '';
  let catKey = '';
  let modKey = '';
  let studioKey = '';

  const confidences: Record<SystemTargetField, 'auto' | 'unmapped'> = {
    bibNumber: 'unmapped',
    name: 'unmapped',
    category: 'unmapped',
    modality: 'unmapped',
    studio: 'unmapped',
  };

  for (const h of headers) {
    if (FORBIDDEN_OBJECT_KEYS.has(h)) continue;
    const n = norm(h);

    // Prioridad con límites de palabra para evitar que "no" case en "nombre" o "id" en "modalidad"
    if (
      !bibKey &&
      (/\b(dorsal|dorsales|bib|bibs|numero|número|num|nro)\b/i.test(n) ||
        /^#$/.test(n) ||
        /\bno\b/i.test(n) ||
        /dorsal\s*\/\s*no/i.test(n))
    ) {
      bibKey = h;
      confidences.bibNumber = 'auto';
    } else if (
      !nameKey &&
      /\b(nombre|nombres|artista|artistas|bailarin|bailarines|participante|participantes|grupo|duo|pareja|crew)\b/i.test(
        n
      )
    ) {
      nameKey = h;
      confidences.name = 'auto';
    } else if (!catKey && /\b(categoria|categoría|genero|género|estilo|cat)\b/i.test(n)) {
      catKey = h;
      confidences.category = 'auto';
    } else if (
      !modKey &&
      /\b(modalidad|modalidades|division|división|tipo|subcategoria|subcategoría|formato|mod)\b/i.test(
        n
      )
    ) {
      modKey = h;
      confidences.modality = 'auto';
    } else if (
      !studioKey &&
      /\b(academia|academias|escuela|escuelas|club|estudio|studio|pais|país|ciudad|procedencia)\b/i.test(
        n
      )
    ) {
      studioKey = h;
      confidences.studio = 'auto';
    }
  }

  // Fallback posicional solo para campos no-dorsal si no se detectó por encabezado
  // REGLA INVIOLABLE (FOUNDATION-001): bibKey NUNCA tiene fallback posicional;
  // si el archivo no contiene columna de dorsal (ej. Modo Salsa), bibKey permanece vacío ('')
  if (!nameKey && headers.length > 0) {
    nameKey = headers[0];
  }
  if (!catKey && headers.length > 1) {
    catKey = headers[1];
  }
  if (!modKey && headers.length > 2) {
    modKey = headers[2];
  }
  if (!studioKey && headers.length > 3) {
    studioKey = headers[3];
  }

  return { bibKey, nameKey, catKey, modKey, studioKey, confidences };
}

/**
 * Evalúa las primeras filas de una matriz de celdas para detectar si la fila 0
 * es un banner publicitario/título y los verdaderos encabezados están en la fila 1 o 2.
 */
export function scoreHeaderRowIndex(rawGrid: string[][]): number {
  if (rawGrid.length === 0) return 0;
  const maxInspect = Math.min(5, rawGrid.length);
  let bestIndex = 0;
  let highestScore = -1;

  for (let r = 0; r < maxInspect; r++) {
    const row = rawGrid[r];
    if (!row || row.length === 0) continue;
    let score = 0;
    const mapping = detectColumnMapping(row);
    if (mapping.nameKey) score += 4;
    if (mapping.catKey) score += 3;
    if (mapping.modKey) score += 3;
    if (mapping.bibKey) score += 2;
    if (mapping.studioKey) score += 1;

    // Penalizar si la fila solo tiene 1 celda con contenido (ej. banner de título centrado)
    const filledCells = row.filter((c) => c && c.trim().length > 0).length;
    if (filledCells <= 1 && rawGrid[r + 1]?.length > 1) {
      score = 0;
    }

    if (score > highestScore) {
      highestScore = score;
      bestIndex = r;
    }
  }

  return bestIndex;
}

/**
 * Inspecciona un archivo para el asistente de importación (Step 2 - ANALYZE).
 */
export async function inspectImportFile(file: File): Promise<ImportInspectionResult> {
  assertFileWithinSizeLimit(file);
  const fileName = file.name.toLowerCase();
  const fileSizeBytes = file.size;

  if (fileName.endsWith('.json')) {
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('El archivo JSON no tiene un formato válido.');
    }

    let sampleArray: Record<string, unknown>[] = [];
    if (Array.isArray(parsed)) {
      sampleArray = parsed.slice(0, 10);
    } else if (parsed && typeof parsed === 'object') {
      const pObj = parsed as Record<string, unknown>;
      if (Array.isArray(pObj.dancers)) {
        sampleArray = (pObj.dancers as Record<string, unknown>[]).slice(0, 10);
      } else if (Array.isArray(pObj.participants)) {
        sampleArray = (pObj.participants as Record<string, unknown>[]).slice(0, 10);
      }
    }

    if (sampleArray.length === 0) {
      throw new Error('El JSON no contiene un arreglo de participantes reconocible.');
    }

    const headers = Object.keys(sampleArray[0]).filter((k) => !FORBIDDEN_OBJECT_KEYS.has(k));
    const detected = detectColumnMapping(headers);

    return {
      format: 'json',
      fileName: file.name,
      fileSizeBytes,
      headers,
      suggestedMapping: {
        bibKey: detected.bibKey,
        nameKey: detected.nameKey,
        catKey: detected.catKey,
        modKey: detected.modKey,
        studioKey: detected.studioKey,
      },
      mappingConfidence: detected.confidences,
      sampleRows: sampleArray.map((r) => {
        const out: Record<string, string> = {};
        for (const h of headers) out[h] = sanitizeImportText(r[h]);
        return out;
      }),
    };
  }

  if (fileName.endsWith('.csv') || fileName.endsWith('.tsv') || fileName.endsWith('.txt')) {
    const text = await file.text();
    const delimiter = detectCsvDelimiter(text);
    const grid = parseCsvContentRFC4180(text, delimiter);
    if (grid.length === 0) {
      throw new Error('El archivo CSV está vacío.');
    }

    const headerIdx = scoreHeaderRowIndex(grid);
    const headers = grid[headerIdx].filter((h) => !FORBIDDEN_OBJECT_KEYS.has(h));
    const detected = detectColumnMapping(headers);

    const sampleRows = grid.slice(headerIdx + 1, headerIdx + 11).map((row) => {
      const out: Record<string, string> = {};
      headers.forEach((h, col) => {
        out[h] = sanitizeImportText(row[col] ?? '');
      });
      return out;
    });

    return {
      format: fileName.endsWith('.tsv') ? 'tsv' : 'csv',
      fileName: file.name,
      fileSizeBytes,
      detectedDelimiter: delimiter,
      headers,
      suggestedMapping: {
        bibKey: detected.bibKey,
        nameKey: detected.nameKey,
        catKey: detected.catKey,
        modKey: detected.modKey,
        studioKey: detected.studioKey,
      },
      mappingConfidence: detected.confidences,
      sampleRows,
    };
  }

  // Excel (.xlsx, .xls)
  const XLSX = await loadXLSX();
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: 'array' });

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('El libro de Excel no contiene ninguna hoja.');
  }

  const sheets: SheetMetadata[] = workbook.SheetNames.map((sName) => {
    const ws = workbook.Sheets[sName];
    const rawGrid = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, range: 0, defval: '' });
    const headerRow = rawGrid[scoreHeaderRowIndex(rawGrid)] || [];
    const validHeaders = headerRow
      .map((h) => sanitizeImportText(h))
      .filter((h) => h.length > 0 && !FORBIDDEN_OBJECT_KEYS.has(h));
    return {
      name: sName,
      rowCount: Math.max(0, rawGrid.length - 1),
      previewHeaders: validHeaders,
    };
  });

  const activeSheet = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[activeSheet];
  const rawGrid = XLSX.utils.sheet_to_json<string[]>(worksheet, { header: 1, range: 0, defval: '' });
  const headerIdx = scoreHeaderRowIndex(rawGrid);
  const rawHeaders = (rawGrid[headerIdx] || [])
    .map((h) => sanitizeImportText(h))
    .filter((h) => h.length > 0 && !FORBIDDEN_OBJECT_KEYS.has(h));

  const headers = rawHeaders.length > 0 ? rawHeaders : ['Columna 1', 'Columna 2', 'Columna 3'];
  const detected = detectColumnMapping(headers);

  const sampleRows: Record<string, string>[] = [];
  for (let r = headerIdx + 1; r < Math.min(rawGrid.length, headerIdx + 11); r++) {
    const rowValues = rawGrid[r] || [];
    const rowObj: Record<string, string> = {};
    headers.forEach((h, col) => {
      rowObj[h] = sanitizeImportText(rowValues[col] ?? '');
    });
    sampleRows.push(rowObj);
  }

  return {
    format: 'xlsx',
    fileName: file.name,
    fileSizeBytes,
    sheets,
    activeSheet,
    headers,
    suggestedMapping: {
      bibKey: detected.bibKey,
      nameKey: detected.nameKey,
      catKey: detected.catKey,
      modKey: detected.modKey,
      studioKey: detected.studioKey,
    },
    mappingConfidence: detected.confidences,
    sampleRows,
  };
}

/**
 * Extrae filas brutas de un archivo estructurado aplicando la configuración de hoja y mapeo.
 */
export async function parseStructuredRows(
  file: File,
  options?: {
    sheetName?: string;
    customMapping?: ColumnMappingConfig;
  }
): Promise<RawImportRow[]> {
  assertFileWithinSizeLimit(file);
  const fileName = file.name.toLowerCase();

  if (fileName.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text);
    return parseJSONDataToRawRows(parsed, options?.customMapping);
  }

  if (fileName.endsWith('.csv') || fileName.endsWith('.tsv') || fileName.endsWith('.txt')) {
    const text = await file.text();
    const grid = parseCsvContentRFC4180(text);
    const headerIdx = scoreHeaderRowIndex(grid);
    const headers = grid[headerIdx] || [];
    const mapping = options?.customMapping || detectColumnMapping(headers);

    const rows: RawImportRow[] = [];
    for (let r = headerIdx + 1; r < grid.length; r++) {
      if (rows.length >= MAX_IMPORT_ROWS) break;
      const cells = grid[r];
      if (!cells || !cells.some((c) => c && c.trim().length > 0)) continue;

      const rawObj: Record<string, string> = Object.create(null);
      headers.forEach((h, col) => {
        if (!FORBIDDEN_OBJECT_KEYS.has(h)) {
          rawObj[h] = sanitizeImportText(cells[col] ?? '');
        }
      });

      const rawBib = mapping.bibKey ? rawObj[mapping.bibKey] : undefined;
      const bibNumber = rawBib !== undefined && rawBib !== null ? String(rawBib).trim() : '';
      const name = rawObj[mapping.nameKey] ? String(rawObj[mapping.nameKey]).trim() : '';

      // Si la fila está completamente vacía o carece de nombre, no inventar Participante X
      if (!name && !bibNumber) continue;

      rows.push({
        bibNumber,
        name,
        category: sanitizeImportText(rawObj[mapping.catKey] || 'General'),
        modality: sanitizeImportText(rawObj[mapping.modKey] || 'Solista'),
        studio: sanitizeImportText(mapping.studioKey ? rawObj[mapping.studioKey] : ''),
        raw: rawObj,
      });
    }

    return rows;
  }

  // Excel
  const XLSX = await loadXLSX();
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: 'array' });
  const sheetName = options?.sheetName || workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];

  if (!worksheet) {
    throw new Error(`La hoja "${sheetName}" no existe en el archivo.`);
  }

  const rawGrid = XLSX.utils.sheet_to_json<string[]>(worksheet, { header: 1, range: 0, defval: '' });
  if (rawGrid.length === 0) return [];

  const headerIdx = scoreHeaderRowIndex(rawGrid);
  const headers = (rawGrid[headerIdx] || []).map((h) => sanitizeImportText(h));
  const mapping = options?.customMapping || detectColumnMapping(headers);

  const rows: RawImportRow[] = [];
  for (let r = headerIdx + 1; r < rawGrid.length; r++) {
    if (rows.length >= MAX_IMPORT_ROWS) break;
    const cells = rawGrid[r];
    if (!cells || !cells.some((c) => c && String(c).trim().length > 0)) continue;

    const rawObj: Record<string, string> = Object.create(null);
    headers.forEach((h, col) => {
      if (!FORBIDDEN_OBJECT_KEYS.has(h)) {
        rawObj[h] = sanitizeImportText(cells[col] ?? '');
      }
    });

    const rawBib = mapping.bibKey ? rawObj[mapping.bibKey] : undefined;
    const bibNumber = rawBib !== undefined && rawBib !== null ? String(rawBib).trim() : '';
    const name = rawObj[mapping.nameKey] ? String(rawObj[mapping.nameKey]).trim() : '';

    if (!name && !bibNumber) continue;

    rows.push({
      bibNumber,
      name,
      category: sanitizeImportText(rawObj[mapping.catKey] || 'General'),
      modality: sanitizeImportText(rawObj[mapping.modKey] || 'Solista'),
      studio: sanitizeImportText(mapping.studioKey ? rawObj[mapping.studioKey] : ''),
      raw: rawObj,
    });
  }

  return rows;
}

/**
 * Convierte estructuras JSON a RawImportRow[]
 */
function parseJSONDataToRawRows(
  parsed: unknown,
  customMapping?: ColumnMappingConfig
): RawImportRow[] {
  const rows: RawImportRow[] = [];

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return [];
    const headers = Object.keys(parsed[0] || {}).filter((k) => !FORBIDDEN_OBJECT_KEYS.has(k));
    const mapping = customMapping || detectColumnMapping(headers);

    for (const item of parsed) {
      if (rows.length >= MAX_IMPORT_ROWS) break;
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawObj: Record<string, string> = Object.create(null);
      for (const k of headers) {
        rawObj[k] = sanitizeImportText(obj[k]);
      }

      const rawBib = mapping.bibKey ? rawObj[mapping.bibKey] : obj.bibNumber;
      const bibNumber = rawBib ? String(rawBib).trim() : '';
      const name = sanitizeImportText(rawObj[mapping.nameKey] || obj.name);
      if (!name) continue;

      rows.push({
        bibNumber,
        name,
        category: sanitizeImportText(rawObj[mapping.catKey] || obj.category || 'General'),
        modality: sanitizeImportText(rawObj[mapping.modKey] || obj.modality || 'Solista'),
        studio: sanitizeImportText(mapping.studioKey ? rawObj[mapping.studioKey] : obj.studio || ''),
        raw: rawObj,
      });
    }
  } else if (parsed && typeof parsed === 'object') {
    const root = parsed as Record<string, unknown>;
    if (Array.isArray(root.categories)) {
      for (const cat of root.categories) {
        const catName = sanitizeImportText(cat.name || 'General');
        if (Array.isArray(cat.modalities)) {
          for (const mod of cat.modalities) {
            const modName = sanitizeImportText(mod.name || 'Solista');
            if (Array.isArray(mod.dancers)) {
              for (const d of mod.dancers) {
                if (rows.length >= MAX_IMPORT_ROWS) break;
                const dName = sanitizeImportText(d.name);
                if (!dName) continue;
                rows.push({
                  bibNumber: d.bibNumber ? String(d.bibNumber).trim() : '',
                  name: dName,
                  category: catName,
                  modality: modName,
                  studio: sanitizeImportText(d.studioOrCountry || d.studio || ''),
                  raw: {
                    Nombre: dName,
                    Categoría: catName,
                    Modalidad: modName,
                    Dorsal: d.bibNumber ? String(d.bibNumber).trim() : '',
                  },
                });
              }
            }
          }
        }
      }
    }
  }

  return rows;
}

/**
 * Validador Determinista de Lote para el Centro de Importación (UX-007):
 * - Valida obligatoriedad de nombre (longitud 1..120).
 * - Evalúa isBibNumberEnabled: en Modo Salsa sin dorsal es 100% válido; en DanceSport dorsal obligatorio.
 * - Detecta duplicados intra-archivo y contra la base de datos (con resolución skip / update / error).
 * - Identifica creación de nuevas categorías o modalidades.
 */
export function validateImportBatch(
  rows: RawImportRow[],
  existingDancers: Dancer[],
  existingCategories: Category[],
  competition?: CompetitionSettings | null,
  options?: {
    allowAutoCreateCategories?: boolean;
    duplicateResolution?: 'skip' | 'update' | 'error';
  }
): {
  validatedRows: ValidatedImportRow[];
  summary: ImportValidationSummary;
} {
  const allowAutoCreate = options?.allowAutoCreateCategories ?? true;
  const globalResolution = options?.duplicateResolution ?? 'skip';

  const validatedRows: ValidatedImportRow[] = [];
  let validCount = 0;
  let warningCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;

  // Mapa de categorías existentes por nombre normalizado
  const catMap = new Map<string, Category>();
  for (const c of existingCategories) {
    catMap.set(normalizeTextForComparison(c.name), c);
  }

  // Índices para detectar duplicados intra-archivo
  const intraBatchBibTracker = new Map<string, number>(); // key: `${normMod}_bib_${bib}` -> rowNumber
  const intraBatchNameTracker = new Map<string, number>(); // key: `${normCat}_${normMod}_${normName}` -> rowNumber

  rows.forEach((row, idx) => {
    const rowNumber = idx + 1;
    const issues: ImportIssue[] = [];
    let status: ValidatedImportRow['status'] = 'valid';

    const trimmedName = sanitizeImportText(row.name, 120);
    const categoryName = sanitizeImportText(row.category || 'General', 80);
    const modalityName = sanitizeImportText(row.modality || 'Solista', 80);
    const studio = sanitizeImportText(row.studio, 120);

    const normCat = normalizeTextForComparison(categoryName);
    const normMod = normalizeTextForComparison(modalityName);
    const normName = normalizeTextForComparison(trimmedName);

    // 1. Validación de Nombre (Obligatorio)
    if (!trimmedName || trimmedName.length < 2) {
      issues.push({
        code: 'NAME_REQUIRED',
        field: 'name',
        severity: 'error',
        message: 'El nombre del participante es obligatorio (mínimo 2 caracteres).',
        blocking: true,
      });
      status = 'invalid';
    }

    // 2. Matching de Categoría y Modalidad
    const matchedCategory = catMap.get(normCat);
    const matchedModality = matchedCategory?.modalities?.find(
      (m) => normalizeTextForComparison(m.name) === normMod
    );

    const isNewCategory = !matchedCategory;
    const isNewModality = isNewCategory || !matchedModality;

    if (isNewCategory || isNewModality) {
      if (allowAutoCreate) {
        issues.push({
          code: 'TAXONOMY_AUTO_CREATE',
          field: 'category',
          severity: 'warning',
          message: isNewCategory
            ? `Se creará la nueva categoría "${categoryName}" y modalidad "${modalityName}".`
            : `Se creará la nueva modalidad "${modalityName}" en "${matchedCategory?.name}".`,
          blocking: false,
        });
        if (status !== 'invalid') status = 'warning';
      } else {
        issues.push({
          code: 'TAXONOMY_NOT_FOUND',
          field: 'category',
          severity: 'error',
          message: `La categoría o modalidad no existe en el certamen oficial y la creación automática está deshabilitada.`,
          blocking: true,
        });
        status = 'invalid';
      }
    }

    // 3. Regla de Dorsal / Bib Number (FOUNDATION-001)
    const bibEnabled = isBibNumberEnabled(competition, matchedCategory, matchedModality);
    let normalizedBib = sanitizeImportText(row.bibNumber, 20);

    if (bibEnabled) {
      // En modalidad con dorsal, el dorsal es obligatorio
      if (!normalizedBib) {
        issues.push({
          code: 'BIB_REQUIRED',
          field: 'bibNumber',
          severity: 'error',
          message: `El dorsal es obligatorio para la modalidad "${modalityName}".`,
          blocking: true,
        });
        status = 'invalid';
      } else {
        // Colisión intra-archivo de dorsal
        const bibTrackKey = `${normMod}_bib_${normalizedBib}`;
        if (intraBatchBibTracker.has(bibTrackKey)) {
          const prevRow = intraBatchBibTracker.get(bibTrackKey)!;
          issues.push({
            code: 'BIB_DUPLICATE_INTRA_FILE',
            field: 'bibNumber',
            severity: 'error',
            message: `El dorsal #${normalizedBib} ya fue asignado en la fila ${prevRow} para esta modalidad.`,
            blocking: true,
          });
          status = 'invalid';
        } else {
          intraBatchBibTracker.set(bibTrackKey, rowNumber);
        }

        // Colisión de dorsal contra base de datos
        const existingBibMatch = existingDancers.find(
          (d) =>
            d.modalityId === matchedModality?.id &&
            d.bibNumber &&
            d.bibNumber.trim().toLowerCase() === normalizedBib.toLowerCase()
        );
        if (existingBibMatch) {
          issues.push({
            code: 'BIB_DUPLICATE_DATABASE',
            field: 'bibNumber',
            severity: 'error',
            message: `El dorsal #${normalizedBib} ya pertenece a "${existingBibMatch.name}" en la base de datos.`,
            blocking: true,
          });
          status = 'invalid';
        }
      }
    } else {
      // MODO SALSA: el dorsal no se requiere ni se valida
      if (normalizedBib) {
        issues.push({
          code: 'BIB_IGNORED_SALSA',
          field: 'bibNumber',
          severity: 'info',
          message: `Dorsal #${normalizedBib} ignorado: la modalidad no utiliza dorsales reglamentarios.`,
          blocking: false,
        });
      }
      normalizedBib = ''; // Prohibido almacenar dorsales artificiales en Modo Salsa
    }

    // 4. Detección de Duplicados de Participante
    let duplicateOfDancerId: string | undefined;

    // A. Duplicado intra-archivo de nombre
    const nameTrackKey = `${normCat}_${normMod}_${normName}`;
    if (intraBatchNameTracker.has(nameTrackKey)) {
      const prevRow = intraBatchNameTracker.get(nameTrackKey)!;
      const isBlocking = globalResolution === 'error';
      issues.push({
        code: 'DUPLICATE_NAME_INTRA_FILE',
        field: 'name',
        severity: isBlocking ? 'error' : 'warning',
        message: isBlocking
          ? `Error de duplicado: fila repetida en el archivo (coincide con la fila ${prevRow}).`
          : `Fila duplicada en el archivo (coincide con la fila ${prevRow}).`,
        blocking: isBlocking,
      });
      if (status !== 'invalid') {
        status = isBlocking ? 'invalid' : 'duplicate';
      }
    } else {
      intraBatchNameTracker.set(nameTrackKey, rowNumber);
    }

    // B. Duplicado contra la base de datos
    const dbMatch = existingDancers.find(
      (d) =>
        d.modalityId === matchedModality?.id &&
        normalizeTextForComparison(d.name) === normName
    );

    if (dbMatch) {
      duplicateOfDancerId = dbMatch.id;
      const isBlocking = globalResolution === 'error';
      issues.push({
        code: 'DUPLICATE_DATABASE',
        field: 'name',
        severity: isBlocking ? 'error' : 'warning',
        message: isBlocking
          ? `Error de duplicado: el participante ya existe en el certamen (ID: ${dbMatch.id}).`
          : `El participante ya existe registrado en el certamen (ID: ${dbMatch.id}).`,
        blocking: isBlocking,
      });
      if (status !== 'invalid') {
        status = isBlocking ? 'invalid' : 'duplicate';
      }
    }

    // Tallying
    if (status === 'invalid') {
      invalidCount++;
    } else if (status === 'duplicate') {
      duplicateCount++;
    } else if (status === 'warning') {
      warningCount++;
    } else {
      validCount++;
    }

    validatedRows.push({
      rowNumber,
      originalRow: row,
      name: trimmedName,
      bibNumber: normalizedBib || undefined,
      categoryName,
      modalityName,
      studioOrCountry: studio || undefined,
      matchedCategoryId: matchedCategory?.id,
      matchedModalityId: matchedModality?.id,
      isNewCategory,
      isNewModality,
      usesBibNumber: bibEnabled,
      issues,
      status,
      duplicateOfDancerId,
      duplicateResolution: globalResolution,
    });
  });

  const canProceed = invalidCount === 0 && validatedRows.length > 0;

  return {
    validatedRows,
    summary: {
      totalRows: rows.length,
      validCount,
      warningCount,
      invalidCount,
      duplicateCount,
      canProceed,
    },
  };
}

/**
 * Funciones heredadas mantenidas para compatibilidad estricta con versiones previas y tests:
 */
export async function parseExcelFile(file: File): Promise<ParseResult> {
  const inspection = await inspectImportFile(file);
  const rows = await parseStructuredRows(file, {
    sheetName: inspection.activeSheet,
    customMapping: inspection.suggestedMapping,
  });
  return {
    rows,
    headers: inspection.headers,
    totalDetected: rows.length,
    warnings: [],
  };
}

export async function parseWordFile(file: File): Promise<ParseResult> {
  assertFileWithinSizeLimit(file);
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.convertToHtml({ arrayBuffer });
  const html = result.value;

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const table = doc.querySelector('table');

  const rows: RawImportRow[] = [];
  const headers: string[] = [];

  if (table) {
    const tableRows = Array.from(table.querySelectorAll('tr'));
    if (tableRows.length > 0) {
      const headerCells = Array.from(tableRows[0].querySelectorAll('th, td'));
      headerCells.forEach((c, i) => headers.push(c.textContent?.trim() || `Columna ${i + 1}`));

      const mapping = detectColumnMapping(headers);

      for (let i = 1; i < tableRows.length; i++) {
        if (rows.length >= MAX_IMPORT_ROWS) break;
        const cells = Array.from(tableRows[i].querySelectorAll('td'));
        if (cells.length === 0) continue;
        const rawObj: Record<string, string> = Object.create(null);
        headers.forEach((h, colIdx) => {
          if (!FORBIDDEN_OBJECT_KEYS.has(h)) {
            rawObj[h] = sanitizeImportText(cells[colIdx]?.textContent);
          }
        });

        const rawBib = mapping.bibKey ? rawObj[mapping.bibKey] : undefined;
        const bibNumber = rawBib !== undefined && rawBib !== null ? String(rawBib).trim() : '';
        const name = rawObj[mapping.nameKey] || sanitizeImportText(cells[0]?.textContent) || '';

        if (name) {
          rows.push({
            bibNumber,
            name,
            category: rawObj[mapping.catKey] || 'General',
            modality: rawObj[mapping.modKey] || 'Solista',
            studio: rawObj[mapping.studioKey] || '',
            raw: rawObj,
          });
        }
      }
    }
  }

  // Fallback si no hay tabla
  if (rows.length === 0) {
    const paragraphs = Array.from(doc.querySelectorAll('p, li'));
    for (const p of paragraphs) {
      if (rows.length >= MAX_IMPORT_ROWS) break;
      const text = p.textContent?.trim() || '';
      if (!text || text.length < 3) continue;

      const parts = text.split(/[-–|;,]/).map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 2) {
        let bib = '';
        let name = parts[0];
        let cat = 'General';
        let mod = 'Solista';
        let studio = '';

        if (/^\d+/.test(parts[0])) {
          bib = parts[0].replace(/\D/g, '');
          name = parts[1] || '';
          cat = parts[2] || 'General';
          mod = parts[3] || 'Solista';
          studio = parts[4] || '';
        } else {
          name = parts[0];
          cat = parts[1] || 'General';
          mod = parts[2] || 'Solista';
          studio = parts[3] || '';
        }

        if (name) {
          rows.push({
            bibNumber: bib,
            name,
            category: cat,
            modality: mod,
            studio,
            raw: { Texto: text },
          });
        }
      }
    }
  }

  return {
    rows,
    headers: headers.length ? headers : ['Dorsal', 'Nombre', 'Categoría', 'Modalidad', 'Academia'],
    totalDetected: rows.length,
    warnings: result.messages.map((m) => m.message),
  };
}

export function parsePastedTableText(text: string): ParseResult {
  if (text.length > MAX_PASTED_TEXT_CHARS) {
    throw new Error('El texto ingresado es demasiado extenso.');
  }

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return { rows: [], headers: [], totalDetected: 0, warnings: ['El texto está vacío.'] };
  }

  const delim = detectCsvDelimiter(text);
  const grid = parseCsvContentRFC4180(text, delim);
  if (grid.length === 0) {
    return { rows: [], headers: [], totalDetected: 0, warnings: ['El texto está vacío.'] };
  }

  const headerIdx = scoreHeaderRowIndex(grid);
  const headers = grid[headerIdx] || [];
  const mapping = detectColumnMapping(headers);

  const rows: RawImportRow[] = [];
  for (let i = headerIdx + 1; i < grid.length; i++) {
    if (rows.length >= MAX_IMPORT_ROWS) break;
    const parts = grid[i];
    if (parts.length === 0 || !parts.some((p) => p.length > 0)) continue;

    const rawObj: Record<string, string> = Object.create(null);
    headers.forEach((h, colIdx) => {
      if (!FORBIDDEN_OBJECT_KEYS.has(h)) {
        rawObj[h] = sanitizeImportText(parts[colIdx] || '');
      }
    });

    const rawBib = mapping.bibKey ? rawObj[mapping.bibKey] : undefined;
    const bibNumber = rawBib !== undefined && rawBib !== null ? String(rawBib).trim() : '';
    const name = rawObj[mapping.nameKey] || parts[1] || parts[0] || '';

    if (name) {
      rows.push({
        bibNumber,
        name,
        category: rawObj[mapping.catKey] || parts[2] || 'General',
        modality: rawObj[mapping.modKey] || parts[3] || 'Solista',
        studio: rawObj[mapping.studioKey] || parts[4] || '',
        raw: rawObj,
      });
    }
  }

  return {
    rows,
    headers,
    totalDetected: rows.length,
    warnings: [],
  };
}

export async function downloadExcelTemplate(): Promise<void> {
  const XLSX = await loadXLSX();
  const templateData = [
    {
      'Dorsal / No': '101',
      'Nombre del Artista / Grupo': 'Camila Restrepo',
      'Categoría': 'Danza Urbana / Hip Hop',
      'Modalidad': 'Solista Femenino',
      'Academia / Escuela': 'Urban Flow Academy',
    },
    {
      'Dorsal / No': '102',
      'Nombre del Artista / Grupo': 'Valentina Mendoza',
      'Categoría': 'Danza Urbana / Hip Hop',
      'Modalidad': 'Solista Femenino',
      'Academia / Escuela': 'Step Up Studio',
    },
    {
      'Dorsal / No': '201',
      'Nombre del Artista / Grupo': 'Carlos & Elena',
      'Categoría': 'Salsa & Ritmos Latinos',
      'Modalidad': 'Pareja On1 / On2',
      'Academia / Escuela': 'Sabor Latino Company',
    },
    {
      'Dorsal / No': '301',
      'Nombre del Artista / Grupo': 'Compañía Vuelo',
      'Categoría': 'Danza Contemporánea / Moderna',
      'Modalidad': 'Ensamble / Compañía',
      'Academia / Escuela': 'Centro Coreográfico Nacional',
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(templateData);
  worksheet['!cols'] = [
    { wch: 14 },
    { wch: 30 },
    { wch: 28 },
    { wch: 22 },
    { wch: 28 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Artistas_Danza');
  XLSX.writeFile(workbook, 'Plantilla_Importar_Bailarines.xlsx');
}
