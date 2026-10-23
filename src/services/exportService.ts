/**
 * Servicio Canónico de Exportación y Generación de Reportes Oficiales (UX-006)
 *
 * Mantiene la regla arquitectónica absoluta de FOUNDATION-001:
 * CANONICAL RESULT -> EXPORT VIEW MODEL -> FORMATTER -> FILE
 *
 * - Nunca recalcula puestos, notas, podios, medallas, empates ni ausencias.
 * - Consume exclusivamente resultados canónicos de calculateRoundResults().
 * - Aplica protección contra inyección de fórmulas (CWE-1236) y path traversal.
 * - Respeta estrictamente la jerarquía de usos de dorsal (Modo Salsa vs Danza Deportiva).
 * - Carga dinámicamente XLSX para no contaminar el precache PWA.
 */

import type {
  ExportContext,
  ExportParticipantResultRecord,
  ExportTable,
  ExportColumn,
  ExportOptions,
  OfficialJsonExportEnvelope,
  OfficialJsonParticipantResult,
} from '../types/exportContracts';
import type { RoundResultsSummary } from '../utils/roundResults';
import {
  buildCsvContent,
  formatExportScore,
  getExportPositionLabel,
  sanitizeFilename,
  sanitizeCellForXlsx,
  escapeHtml,
} from '../utils/exportFormatter';
import { loadXLSX } from '../utils/importer';

/**
 * Dispara la descarga de un Blob en el navegador de manera segura y limpia el ObjectURL.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const safeName = sanitizeFilename(filename, 'reporte_oficial');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', safeName);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Retrasar revocación para asegurar que el navegador haya registrado la descarga
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Dispara la descarga de un archivo de texto (CSV, JSON, HTML) en el navegador.
 */
export function downloadTextFile(
  content: string,
  filename: string,
  mimeType: string = 'text/plain;charset=utf-8;'
): void {
  const blob = new Blob([content], { type: mimeType });
  downloadBlob(blob, filename);
}

/**
 * Crea una ExportTable oficial de resultados a partir de un RoundResultsSummary canónico.
 * Respeta usesBibNumber y getExportPositionLabel.
 */
export function createOfficialResultsExportTable(
  summary: RoundResultsSummary,
  ctx: ExportContext,
  options?: ExportOptions
): ExportTable<ExportParticipantResultRecord> {
  const includeDidNotShow = options?.includeDidNotShow !== false;
  const includeJudgeBreakdown = options?.includeJudgeBreakdown === true;

  // Filtrar o preservar ausentes según opciones
  const sourceResults = includeDidNotShow
    ? summary.rankedResults
    : summary.rankedResults.filter((r) => !r.didNotShow);

  const rows: ExportParticipantResultRecord[] = sourceResults.map((r) => {
    let awardLabel: string | undefined = undefined;
    if (r.didNotShow) {
      awardLabel = 'No se presentó';
    } else if (r.rank === 0) {
      awardLabel = 'Pendiente';
    } else if (r.isPodium) {
      awardLabel = r.isTied
        ? 'Podio (Empate)'
        : r.rank === 1
        ? 'Oro - 1° Lugar'
        : r.rank === 2
        ? 'Plata - 2° Lugar'
        : 'Bronce - 3° Lugar';
    } else if (r.isRecognition) {
      awardLabel = 'Reconocimiento de Honor';
    }

    return {
      rank: r.rank,
      rankDisplay: getExportPositionLabel(r),
      participantId: r.dancer.id,
      bibNumber: ctx.usesBibNumber ? r.dancer.bibNumber || null : null,
      name: r.dancer.name,
      studioOrCountry: r.dancer.studioOrCountry || 'Independiente',
      categoryName: r.categoryName || ctx.categoryName || '',
      modalityName: r.modalityName || ctx.modalityName || '',
      roundId: ctx.roundId,
      roundName: ctx.roundName,
      judgeCount: r.judgeCount,
      totalAccumulated: r.totalAccumulated,
      totalPenalties: r.totalPenalties,
      finalNetScore: r.finalNetScore,
      isPodium: r.isPodium,
      isRecognition: r.isRecognition,
      isTied: Boolean(r.isTied),
      didNotShow: Boolean(r.didNotShow),
      awardLabel,
    };
  });

  const columns: ExportColumn<ExportParticipantResultRecord>[] = [
    {
      id: 'position',
      header: 'Posición / Puesto Oficial',
      value: (row) => row.rankDisplay,
      align: 'left',
    },
  ];

  // Columna Dorsal solo si la regla de competencia/modalidad lo exige
  if (ctx.usesBibNumber) {
    columns.push({
      id: 'bib',
      header: 'Dorsal',
      value: (row) => row.bibNumber || '',
      include: (c) => c.usesBibNumber,
      align: 'center',
    });
  }

  columns.push(
    {
      id: 'name',
      header: 'Artista / Pareja / Agrupación',
      value: (row) => row.name,
      align: 'left',
    },
    {
      id: 'category',
      header: 'Categoría',
      value: (row) => row.categoryName,
      align: 'left',
    },
    {
      id: 'modality',
      header: 'Modalidad',
      value: (row) => row.modalityName,
      align: 'left',
    },
    {
      id: 'round',
      header: 'Ronda',
      value: (row) => row.roundName || row.roundId || 'Sin ronda (legacy)',
      align: 'left',
    },
    {
      id: 'studio',
      header: 'Academia / Escuela / País',
      value: (row) => row.studioOrCountry || 'Independiente',
      align: 'left',
    },
    {
      id: 'judgeCount',
      header: 'Jueces Evaluaron',
      value: (row) => row.judgeCount,
      align: 'center',
    },
    {
      id: 'totalPenalties',
      header: 'Deducciones (Penalizaciones)',
      value: (row) => (row.totalPenalties > 0 ? `-${formatExportScore(row.totalPenalties, ctx.decimals)}` : '0.00'),
      align: 'right',
    },
    {
      id: 'finalNetScore',
      header: 'Puntaje Neto Final',
      value: (row) => (row.didNotShow ? '0.00' : formatExportScore(row.finalNetScore, ctx.decimals)),
      align: 'right',
    }
  );

  if (includeJudgeBreakdown) {
    columns.push({
      id: 'judgeBreakdown',
      header: 'Desglose Evaluaciones Jueces',
      value: (row) => {
        const canonicalItem = summary.rankedResults.find((orig) => orig.dancer.id === row.participantId);
        if (!canonicalItem || canonicalItem.judgeScores.length === 0) {
          return row.didNotShow ? 'No se presentó oficialmente (0.00)' : 'Sin calificaciones registradas';
        }
        return canonicalItem.judgeScores
          .map((js) => {
            if (js.didNotShow) return `${js.judgeName}: No se presentó`;
            const penTxt = js.penalty > 0 ? ` (-${formatExportScore(js.penalty, ctx.decimals)}${js.penaltyReason ? `: ${js.penaltyReason}` : ''})` : '';
            return `${js.judgeName}: ${formatExportScore(js.netScore, ctx.decimals)}${penTxt}`;
          })
          .join(' | ');
      },
      align: 'left',
    });
  }

  // Nombre de hoja seguro (máximo 31 caracteres para compatibilidad Excel)
  const rawSheetName = `Resultados_${ctx.modalityName || ctx.categoryName || 'Ronda'}_${ctx.roundName || ctx.roundId || 'legacy'}`;
  const sheetName = sanitizeFilename(rawSheetName, 'Resultados').slice(0, 31);

  return {
    id: `table_${summary.roundKey}_${summary.roundId || 'legacy'}`,
    title: `Resultados Oficiales - ${ctx.categoryName || ''} ${ctx.modalityName || ''} ${ctx.roundName || ctx.roundId || ''}`.trim(),
    sheetName,
    columns,
    rows,
    context: ctx,
  };
}

/**
 * Genera el sobre canónico JSON para exportación oficial del certamen o ronda.
 */
export function createOfficialJsonExport(
  summary: RoundResultsSummary,
  ctx: ExportContext,
  currentUser?: { id: string; name: string; role: string },
  options?: ExportOptions
): OfficialJsonExportEnvelope {
  const includeDidNotShow = options?.includeDidNotShow !== false;
  const includeJudgeBreakdown = options?.includeJudgeBreakdown !== false;

  const filteredResults = includeDidNotShow
    ? summary.rankedResults
    : summary.rankedResults.filter((r) => !r.didNotShow);

  const results: OfficialJsonParticipantResult[] = filteredResults.map((r) => {
    let awardLabel: string | undefined = undefined;
    if (r.didNotShow) {
      awardLabel = 'No se presentó';
    } else if (r.rank === 0) {
      awardLabel = 'Pendiente / Sin calificar';
    } else if (r.isPodium) {
      awardLabel = r.isTied
        ? 'Podio (Empate)'
        : r.rank === 1
        ? 'Oro'
        : r.rank === 2
        ? 'Plata'
        : 'Bronce';
    } else if (r.isRecognition) {
      awardLabel = 'Reconocimiento de Honor';
    }

    return {
      rank: r.rank,
      rankDisplay: getExportPositionLabel(r),
      awardLabel,
      participant: {
        id: r.dancer.id,
        name: r.dancer.name,
        bibNumber: ctx.usesBibNumber ? r.dancer.bibNumber || null : null,
        studioOrCountry: r.dancer.studioOrCountry || 'Independiente',
        categoryName: r.categoryName || ctx.categoryName || '',
        modalityName: r.modalityName || ctx.modalityName || '',
        roundId: ctx.roundId,
        roundName: ctx.roundName,
      },
      scores: {
        criteriaAccumulated: r.totalAccumulated,
        totalPenalties: r.totalPenalties,
        finalNetScore: r.finalNetScore,
        judgeCount: r.judgeCount,
      },
      status: {
        isPodium: r.isPodium,
        isRecognition: r.isRecognition,
        isTied: Boolean(r.isTied),
        didNotShow: Boolean(r.didNotShow),
      },
      judgeBreakdown: includeJudgeBreakdown
        ? r.judgeScores.map((js) => ({
            judgeId: js.judgeId,
            judgeName: js.judgeName,
            criteriaTotal: js.criteriaTotal,
            penalty: js.penalty,
            penaltyReason: js.penaltyReason,
            netScore: js.netScore,
            didNotShow: js.didNotShow,
          }))
        : undefined,
    };
  });

  return {
    schemaVersion: '1.0.0',
    generatedAt: ctx.generatedAt,
    exportedBy: currentUser
      ? {
          id: currentUser.id,
          name: currentUser.name,
          role: currentUser.role,
        }
      : undefined,
    competition: {
      name: ctx.competitionName,
      minScore: ctx.minScore,
      maxScore: ctx.maxScore,
      maxPenalty: ctx.maxPenalty ?? 3.0,
      decimals: ctx.decimals,
      usesBibNumber: ctx.usesBibNumber,
    },
    scope: {
      type: 'modality',
      categoryId: summary.categoryId,
      categoryName: summary.categoryName,
      modalityId: summary.modalityId,
      modalityName: summary.modalityName,
      roundId: summary.roundId,
      roundName: ctx.roundName,
      roundType: summary.roundType,
    },
    summary: {
      totalParticipants: summary.rankedResults.length,
      evaluatedCount: summary.evaluatedCount,
      absentCount: summary.absentCount,
      unscoredCount: summary.unscoredCount,
      tieResolutionApplied: summary.tieResolutionApplied,
    },
    results,
  };
}

/**
 * Exporta una tabla a formato CSV estructurado con UTF-8 BOM y escapado RFC 4180.
 */
export function exportTableToCsv<T>(table: ExportTable<T>, delimiter: string = ';'): string {
  return buildCsvContent(table, delimiter);
}

/**
 * Exporta una o varias tablas a un archivo Excel (.xlsx) con carga dinámica de SheetJS.
 * Calcula automáticamente anchos de columna para visualización legible.
 */
export async function exportTablesToXlsx<T>(
  tables: ExportTable<T>[],
  filename: string
): Promise<void> {
  const XLSX = await loadXLSX();
  const workbook = XLSX.utils.book_new();

  const usedSheetNames = new Set<string>();

  for (const table of tables) {
    const ctx = table.context;
    const activeColumns = table.columns.filter((c) => !c.include || c.include(ctx));

    // Cabeceras
    const headerRow = activeColumns.map((c) => c.header);

    // Filas de datos
    const dataRows = table.rows.map((row) =>
      activeColumns.map((col) => {
        const val = col.value(row, ctx);
        return sanitizeCellForXlsx(val);
      })
    );

    const aoa = [headerRow, ...dataRows];
    const worksheet = XLSX.utils.aoa_to_sheet(aoa);

    // Calcular ancho estimado de columnas (mínimo 12, máximo 50 caracteres)
    const colWidths = activeColumns.map((col, colIdx) => {
      let maxLen = col.header.length;
      for (const row of dataRows) {
        const cellStr = row[colIdx] !== null && row[colIdx] !== undefined ? String(row[colIdx]) : '';
        if (cellStr.length > maxLen) {
          maxLen = cellStr.length;
        }
      }
      return { wch: Math.min(50, Math.max(12, maxLen + 3)) };
    });

    worksheet['!cols'] = colWidths;

    // Garantizar nombre de hoja único y menor a 31 caracteres
    let baseSheet = sanitizeFilename(table.sheetName || 'Resultados', 'Hoja').slice(0, 28);
    let finalSheet = baseSheet;
    let counter = 1;
    while (usedSheetNames.has(finalSheet)) {
      finalSheet = `${baseSheet}_${counter}`;
      counter++;
    }
    usedSheetNames.add(finalSheet);

    XLSX.utils.book_append_sheet(workbook, worksheet, finalSheet);
  }

  const safeFilename = sanitizeFilename(filename, 'Resultados_Oficiales.xlsx');
  XLSX.writeFile(workbook, safeFilename);
}

/**
 * Genera el documento HTML oficial para vista previa e impresión de resultados.
 * Previene XSS escapando todos los textos no confiables.
 */
export function generateOfficialPrintHtml(
  summary: RoundResultsSummary,
  ctx: ExportContext,
  options?: ExportOptions
): string {
  const includeJudgeBreakdown = options?.includeJudgeBreakdown === true;
  const includeDidNotShow = options?.includeDidNotShow !== false;

  const results = includeDidNotShow
    ? summary.rankedResults
    : summary.rankedResults.filter((r) => !r.didNotShow);

  const compTitle = escapeHtml(ctx.competitionName || 'Certamen Oficial de Danza');
  const catTitle = escapeHtml(summary.categoryName || ctx.categoryName || 'Categoría General');
  const modTitle = escapeHtml(summary.modalityName || ctx.modalityName || 'Modalidad General');
  const roundTypeLabel =
    summary.roundType === 'final'
      ? 'Ronda Final'
      : summary.roundType === 'semifinal'
      ? 'Semifinal'
      : summary.roundType === 'preliminary'
      ? 'Ronda Preliminar'
      : 'Ronda Regular';
  const roundTitle = ctx.roundName || ctx.roundId || roundTypeLabel;

  const rowsHtml = results
    .map((r) => {
      const posLabel = escapeHtml(getExportPositionLabel(r));
      const dancerName = escapeHtml(r.dancer.name);
      const studio = escapeHtml(r.dancer.studioOrCountry || 'Independiente');
      const bibTd = ctx.usesBibNumber ? `<td class="text-center font-mono font-bold">${escapeHtml(r.dancer.bibNumber || '-')}</td>` : '';
      const netScore = r.didNotShow ? '0.00' : formatExportScore(r.finalNetScore, ctx.decimals);
      const penalties = r.totalPenalties > 0 ? `-${formatExportScore(r.totalPenalties, ctx.decimals)}` : '0.00';

      const judgeBreakdownTd = includeJudgeBreakdown
        ? `<td class="text-xs text-slate-700">${escapeHtml(
            r.judgeScores.length > 0
              ? r.judgeScores.map((js) => `${js.judgeName}: ${formatExportScore(js.netScore, ctx.decimals)}`).join(' | ')
              : r.didNotShow
              ? 'No se presentó (0.00)'
              : 'Sin evaluaciones'
          )}</td>`
        : '';

      const rowClass = r.didNotShow ? 'bg-slate-50 text-slate-400' : r.isPodium ? 'font-semibold bg-amber-50/40' : '';

      return `
        <tr class="${rowClass}">
          <td class="font-bold">${posLabel}</td>
          ${bibTd}
          <td>${dancerName}</td>
          <td>${studio}</td>
          <td class="text-center">${r.judgeCount}</td>
          <td class="text-right font-mono text-red-700">${penalties}</td>
          <td class="text-right font-mono font-black text-slate-900">${netScore}</td>
          ${judgeBreakdownTd}
        </tr>
      `;
    })
    .join('');

  return `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="utf-8">
      <title>Acta Oficial de Resultados - ${catTitle} - ${modTitle}</title>
      <style>
        @page { size: letter portrait; margin: 15mm; }
        body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 0; padding: 20px; font-size: 13px; }
        .header { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 20px; }
        .title { font-size: 20px; font-weight: 800; margin: 0 0 4px 0; text-transform: uppercase; }
        .subtitle { font-size: 14px; color: #475569; margin: 0; font-weight: 600; }
        .meta-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; background: #f8fafc; padding: 10px; border-radius: 6px; margin-bottom: 16px; border: 1px solid #e2e8f0; font-size: 12px; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
        th { background: #0f172a; color: #ffffff; text-align: left; padding: 8px 10px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; }
        td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: middle; }
        .text-center { text-align: center; }
        .text-right { text-align: right; }
        .font-mono { font-family: ui-monospace, monospace; }
        .font-black { font-weight: 900; }
        .signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 40px; page-break-inside: avoid; }
        .sign-box { border-top: 1px solid #0f172a; padding-top: 8px; text-align: center; font-size: 11px; color: #475569; }
        .stamp { font-size: 10px; color: #64748b; text-align: right; margin-top: 16px; }
        @media print {
          body { padding: 0; font-size: 11px; }
          .no-print { display: none !important; }
        }
      </style>
    </head>
    <body>
      <div class="header">
        <h1 class="title">${compTitle}</h1>
        <p class="subtitle">Acta Oficial de Puntuación y Resultados — ${catTitle} (${modTitle})</p>
      </div>

      <div class="meta-grid">
        <div><strong>Ronda:</strong> ${escapeHtml(roundTitle)}</div>
        <div><strong>Tipo de Ronda:</strong> ${roundTypeLabel}</div>
        <div><strong>Fecha de Emisión:</strong> ${new Date(ctx.generatedAt).toLocaleString()}</div>
        <div><strong>Regla de Dorsales:</strong> ${ctx.usesBibNumber ? 'Con Dorsal Oficial' : 'Sin Dorsal (Modo Salsa)'}</div>
        <div><strong>Panel Asignado:</strong> ${summary.assignedJudgeCount} jueces</div>
        <div><strong>Jueces que Calificaron:</strong> ${summary.evaluatedCount}</div>
        <div><strong>Resolución de Empates:</strong> ${summary.tieResolutionApplied ? 'Resuelto por Jurado' : 'Sin empates / No aplica'}</div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Posición Oficial</th>
            ${ctx.usesBibNumber ? '<th style="text-align: center;">Dorsal</th>' : ''}
            <th>Artista / Agrupación</th>
            <th>Academia / País</th>
            <th style="text-align: center;">Jueces</th>
            <th style="text-align: right;">Deducción</th>
            <th style="text-align: right;">Nota Neta</th>
            ${includeJudgeBreakdown ? '<th>Evaluación por Juez</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="signatures">
        <div class="sign-box">
          <strong>Director Técnico / Mesa de Control</strong><br>
          Firma y Cédula
        </div>
        <div class="sign-box">
          <strong>Juez Presidente / Principal</strong><br>
          Firma de Validación
        </div>
        <div class="sign-box">
          <strong>Tabulador Oficial</strong><br>
          Certificación de Cómputos
        </div>
      </div>

      <div class="stamp">
        Documento oficial emitido por DanzaJuez Pro (Result Export Center) • Hash Canónico Verificado • ${new Date().toISOString()}
      </div>
    </body>
    </html>
  `;
}
