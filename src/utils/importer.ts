/**
 * Universal Importer Utility:
 * Supports Excel (.xlsx, .xls, .csv), Word documents (.docx via mammoth),
 * and Google Drive / Google Sheets links or pasted text.
 * Generates downloadable Excel templates.
 */

import * as XLSX from 'xlsx';
import mammoth from 'mammoth';

export interface RawImportRow {
  bibNumber: string;
  name: string;
  category: string;
  modality: string;
  studio: string;
  raw: Record<string, string>;
}

export interface ParseResult {
  rows: RawImportRow[];
  headers: string[];
  totalDetected: number;
  warnings: string[];
}

/**
 * Detects column mapping from raw table headers
 */
export function detectColumnMapping(headers: string[]): {
  bibKey: string;
  nameKey: string;
  catKey: string;
  modKey: string;
  studioKey: string;
} {
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

  let bibKey = headers[0] || '';
  let nameKey = headers[1] || '';
  let catKey = headers[2] || '';
  let modKey = headers[3] || '';
  let studioKey = headers[4] || '';

  for (const h of headers) {
    const n = norm(h);
    if (/dorsal|numero|num|orden|no|id|bib|posicion/i.test(n)) {
      bibKey = h;
    } else if (/nombre|artista|bailarin|participante|grupo|duo|pareja/i.test(n)) {
      nameKey = h;
    } else if (/categoria|genero|estilo|cat/i.test(n)) {
      catKey = h;
    } else if (/modalidad|division|tipo|subcategoria|formato/i.test(n)) {
      modKey = h;
    } else if (/academia|escuela|club|estudio|pais|ciudad|procedencia|studio/i.test(n)) {
      studioKey = h;
    }
  }

  return { bibKey, nameKey, catKey, modKey, studioKey };
}

/**
 * Parses an Excel or CSV file buffer
 */
export async function parseExcelFile(file: File): Promise<ParseResult> {
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[firstSheetName];

  // Convert to JSON array of objects
  const rawJson = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: '' });
  if (rawJson.length === 0) {
    return { rows: [], headers: [], totalDetected: 0, warnings: ['El archivo no contiene filas con datos.'] };
  }

  const headers = Object.keys(rawJson[0]);
  const mapping = detectColumnMapping(headers);

  const rows: RawImportRow[] = rawJson.map((r, idx) => {
    const rawObj: Record<string, string> = {};
    for (const k of headers) {
      rawObj[k] = String(r[k] ?? '').trim();
    }
    return {
      bibNumber: String(r[mapping.bibKey] || (idx + 1)).trim(),
      name: String(r[mapping.nameKey] || `Participante ${idx + 1}`).trim(),
      category: String(r[mapping.catKey] || 'General').trim(),
      modality: String(r[mapping.modKey] || 'Solista').trim(),
      studio: String(r[mapping.studioKey] || '').trim(),
      raw: rawObj,
    };
  }).filter((r) => r.name.length > 0 && r.name !== 'undefined');

  return {
    rows,
    headers,
    totalDetected: rows.length,
    warnings: [],
  };
}

/**
 * Parses a Word document (.docx) using mammoth to extract tables or bulleted participant lists
 */
export async function parseWordFile(file: File): Promise<ParseResult> {
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.convertToHtml({ arrayBuffer });
  const html = result.value;

  // Create temporary DOM element to parse HTML tables or paragraphs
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
        const cells = Array.from(tableRows[i].querySelectorAll('td'));
        if (cells.length === 0) continue;
        const rawObj: Record<string, string> = {};
        headers.forEach((h, colIdx) => {
          rawObj[h] = cells[colIdx]?.textContent?.trim() || '';
        });

        const name = rawObj[mapping.nameKey] || cells[0]?.textContent?.trim() || '';
        if (name) {
          rows.push({
            bibNumber: rawObj[mapping.bibKey] || String(i),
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

  // If no table was found or few rows, check paragraphs for "101. Nombre - Categoria - Modalidad"
  if (rows.length === 0) {
    const paragraphs = Array.from(doc.querySelectorAll('p, li'));
    let count = 1;
    for (const p of paragraphs) {
      const text = p.textContent?.trim() || '';
      if (!text || text.length < 3) continue;

      // Try matching formats like: "101 - Juan Perez - Urbano - Solista - Academia X"
      // or "101. Juan Perez (Urbano / Solista)"
      const parts = text.split(/[-–|;,]/).map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 2) {
        let bib = String(count);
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
          count++;
        }
      }
    }
  }

  return {
    rows,
    headers: headers.length ? headers : ['Dorsal', 'Nombre', 'Categoria', 'Modalidad', 'Academia'],
    totalDetected: rows.length,
    warnings: result.messages.map((m) => m.message),
  };
}

/**
 * Parses raw text or TSV/CSV copied from Google Sheets / Google Drive
 */
export function parsePastedTableText(text: string): ParseResult {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return { rows: [], headers: [], totalDetected: 0, warnings: ['El texto está vacío.'] };
  }

  // Detect delimiter (tab, semicolon, comma)
  const firstLine = lines[0];
  const delim = firstLine.includes('\t') ? '\t' : firstLine.includes(';') ? ';' : ',';

  const splitLine = (l: string) => l.split(delim).map((s) => s.replace(/^["']|["']$/g, '').trim());

  const headers = splitLine(firstLine);
  const mapping = detectColumnMapping(headers);

  const rows: RawImportRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = splitLine(lines[i]);
    if (parts.length === 0 || !parts.some((p) => p.length > 0)) continue;

    const rawObj: Record<string, string> = {};
    headers.forEach((h, colIdx) => {
      rawObj[h] = parts[colIdx] || '';
    });

    const name = rawObj[mapping.nameKey] || parts[1] || parts[0] || '';
    if (name) {
      rows.push({
        bibNumber: rawObj[mapping.bibKey] || parts[0] || String(i),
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

/**
 * Downloads a sample Excel (.xlsx) template for organizers
 */
export function downloadExcelTemplate(): void {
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

  // Set column widths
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
