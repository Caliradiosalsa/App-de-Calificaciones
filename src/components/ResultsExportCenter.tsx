import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Category,
  Modality,
  Dancer,
  ScoreSubmission,
  User,
  CompetitionSettings,
  TieResolutionRecord,
  isBibNumberEnabled,
  getEffectiveMinScore,
  getEffectiveMaxScore,
  getEffectiveMaxPenalty,
} from '../types/scoring';
import type { Round, RoundSnapshot } from '../types/domain';
import type {
  ExportFormat,
  ExportScope,
  ExportOptions,
  ExportTable,
  ExportParticipantResultRecord,
} from '../types/exportContracts';
import { calculateSelectedRoundResults, RoundResultsSummary } from '../utils/roundResults';
import { resolveRoundAdditionalMedalists, hasFrozenAwardedScope } from '../utils/roundMedalScope';
import { isTieResolutionAuthoritative } from '../utils/tieResolutionApplicability';
import { isLegacyDefaultRound } from '../services/roundScope';
import { resolvePanelForModalityFromRounds } from '../services/judgePanelEngine';
import {
  formatExportScore,
  getExportPositionLabel,
  sanitizeFilename,
} from '../utils/exportFormatter';
import {
  createOfficialResultsExportTable,
  createOfficialJsonExport,
  exportTableToCsv,
  exportTablesToXlsx,
  downloadTextFile,
  generateOfficialPrintHtml,
} from '../services/exportService';
import {
  FileSpreadsheet,
  FileText,
  FileJson,
  Printer,
  Download,
  CheckCircle2,
  AlertCircle,
  X,
  Filter,
  Check,
  Scale,
  Award,
  Layers,
  Users,
  Eye,
  Info,
  ChevronRight,
  ShieldAlert,
} from 'lucide-react';

export type ExportCenterState =
  | 'EMPTY'
  | 'READY'
  | 'LOADING_RESULTS'
  | 'READY_TO_EXPORT'
  | 'GENERATING'
  | 'SUCCESS'
  | 'ERROR';

interface ResultsExportCenterProps {
  isOpen: boolean;
  onClose: () => void;
  categories: Category[];
  dancers: Dancer[];
  scores: ScoreSubmission[];
  /** Rondas canónicas: el panel del snapshot manda sobre el de la modalidad. */
  rounds?: Round[];
  roundSnapshots?: Record<string, RoundSnapshot>;
  competition?: CompetitionSettings;
  tieResolutions?: Record<string, TieResolutionRecord>;
  currentUser: User;
  initialCategoryId?: string;
  initialModalityId?: string;
}

export const ResultsExportCenter: React.FC<ResultsExportCenterProps> = ({
  isOpen,
  onClose,
  categories,
  dancers,
  scores,
  rounds,
  roundSnapshots,
  competition,
  tieResolutions,
  currentUser,
  initialCategoryId,
  initialModalityId,
}) => {
  // Modal focus trap & accessibility
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  // Filtros y Ámbito de exportación
  const [scope, setScope] = useState<ExportScope>('modality');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(
    initialCategoryId || categories[0]?.id || ''
  );
  const [selectedModalityId, setSelectedModalityId] = useState<string>(
    initialModalityId || categories[0]?.modalities[0]?.id || ''
  );
  const [selectedRoundId, setSelectedRoundId] = useState('');

  // Formato seleccionado
  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('xlsx');

  // Opciones de exportación
  const [includeJudgeBreakdown, setIncludeJudgeBreakdown] = useState<boolean>(true);
  const [includePenaltiesDetail, setIncludePenaltiesDetail] = useState<boolean>(true);
  const [includeDidNotShow, setIncludeDidNotShow] = useState<boolean>(true);
  const [applyTieResolutions, setApplyTieResolutions] = useState<boolean>(true);
  const [csvDelimiter, setCsvDelimiter] = useState<string>(';');

  // Máquina de estados FSM
  const [status, setStatus] = useState<ExportCenterState>('READY');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [successDetails, setSuccessDetails] = useState<{
    filename: string;
    recordCount: number;
    format: string;
    scopeLabel: string;
  } | null>(null);

  const FOCUSABLE =
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  // Recordar trigger al abrir y enfocar primer elemento interactivo
  useEffect(() => {
    if (isOpen) {
      triggerRef.current = document.activeElement as HTMLElement;
      setStatus('READY');
      setErrorMessage('');
      setSuccessDetails(null);
      const timer = setTimeout(() => {
        if (dialogRef.current) {
          const first = dialogRef.current.querySelector<HTMLElement>(FOCUSABLE);
          first?.focus();
        }
      }, 50);
      return () => clearTimeout(timer);
    } else if (triggerRef.current) {
      triggerRef.current.focus();
    }
  }, [isOpen]);

  // Manejo de teclado: Escape cierra, Tab queda atrapado dentro del modal (WCAG 2.1.2)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (e.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;

      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
      if (items.length === 0) return;

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (e.shiftKey && (active === first || !root.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Mantener categoría y modalidad válidas si cambian las listas
  useEffect(() => {
    if (!categories.find((c) => c.id === selectedCategoryId) && categories[0]) {
      setSelectedCategoryId(categories[0].id);
    }
  }, [categories, selectedCategoryId]);

  const currentCategory = useMemo(() => {
    return categories.find((c) => c.id === selectedCategoryId) || categories[0];
  }, [categories, selectedCategoryId]);

  useEffect(() => {
    if (currentCategory) {
      const modExists = currentCategory.modalities.some((m) => m.id === selectedModalityId);
      if (!modExists && currentCategory.modalities[0]) {
        setSelectedModalityId(currentCategory.modalities[0].id);
      }
    }
  }, [currentCategory, selectedModalityId]);

  const currentModality = useMemo(() => {
    return currentCategory?.modalities.find((m) => m.id === selectedModalityId) || currentCategory?.modalities[0];
  }, [currentCategory, selectedModalityId]);
  const selectedModalityRounds = useMemo(
    () =>
      (rounds || []).filter(
        (round) =>
          round.modalityId === currentModality?.id &&
          (!round.categoryId || round.categoryId === currentCategory?.id)
      ),
    [rounds, currentModality?.id, currentCategory?.id]
  );
  useEffect(() => {
    if (selectedModalityRounds.some((round) => round.id === selectedRoundId)) return;
    const active = selectedModalityRounds.find(
      (round) => round.status === 'open' || round.status === 'scoring'
    );
    setSelectedRoundId(active?.id || selectedModalityRounds[0]?.id || '');
  }, [selectedModalityRounds, selectedRoundId]);
  const selectedRound =
    selectedModalityRounds.find((round) => round.id === selectedRoundId) ||
    selectedModalityRounds.find(
      (round) => round.status === 'open' || round.status === 'scoring'
    ) ||
    selectedModalityRounds[0];

  // Regla canónica de dorsal para la selección activa
  const usesBib = useMemo(() => {
    return isBibNumberEnabled(competition, currentCategory, currentModality);
  }, [competition, currentCategory, currentModality]);

  // Cálculo de resultados canónicos para la vista previa y exportación
  const summariesInScope = useMemo<RoundResultsSummary[]>(() => {
    if (categories.length === 0) return [];

    const calculateForModality = (
      cat: Category,
      mod: Modality,
      round?: Round
    ): RoundResultsSummary => {
      const roundKey = `${cat.id}_${mod.id}`;
      const storedResolution =
        (round ? tieResolutions?.[round.id] : undefined) ||
        (!round || isLegacyDefaultRound(round, rounds)
          ? tieResolutions?.[roundKey]
          : undefined);
      return calculateSelectedRoundResults({
        category: cat,
        modality: mod,
        dancers,
        scores,
        competition,
        round,
        judgePanel: resolvePanelForModalityFromRounds(mod.id, rounds, round?.id, roundSnapshots),
        /* Step 3I: una resolución revocada no se aplica como si estuviera vigente. */
        tieResolution:
          storedResolution && isTieResolutionAuthoritative(storedResolution, round)
            ? storedResolution
            : undefined,
        /*
         * Step 3I — F-02 (AC-3I-13/16): ámbito premiado CONGELADO. Sin este dato el
         * motor caía a la configuración viva y el acta podía etiquetar reconocimientos
         * con un ámbito distinto del resultado oficial publicado.
         */
        additionalMedalists: resolveRoundAdditionalMedalists(round, categories, roundSnapshots),
        options: {
          applyTieResolution: applyTieResolutions,
          includeUnassignedScoresIfNoPanel: true, // Para administradores en exportación
          includeLegacyUnscopedScores: !round || isLegacyDefaultRound(round, rounds),
        },
      });
    };

    if (scope === 'modality') {
      if (!currentCategory || !currentModality) return [];
      return [calculateForModality(currentCategory, currentModality, selectedRound)];
    }

    if (scope === 'category') {
      if (!currentCategory) return [];
      return currentCategory.modalities.flatMap((mod) => {
        const modalityRounds = (rounds || []).filter(
          (round) =>
            round.modalityId === mod.id &&
            (!round.categoryId || round.categoryId === currentCategory.id)
        );
        return modalityRounds.length > 0
          ? modalityRounds.map((round) => calculateForModality(currentCategory, mod, round))
          : [calculateForModality(currentCategory, mod)];
      });
    }

    if (scope === 'competition') {
      const all: RoundResultsSummary[] = [];
      for (const cat of categories) {
        for (const mod of cat.modalities) {
          const modalityRounds = (rounds || []).filter(
            (round) =>
              round.modalityId === mod.id &&
              (!round.categoryId || round.categoryId === cat.id)
          );
          if (modalityRounds.length > 0) {
            all.push(...modalityRounds.map((round) => calculateForModality(cat, mod, round)));
          } else {
            all.push(calculateForModality(cat, mod));
          }
        }
      }
      return all;
    }

    return [];
  }, [
    scope,
    currentCategory,
    currentModality,
    categories,
    dancers,
    scores,
    rounds,
    competition,
    tieResolutions,
    applyTieResolutions,
    selectedRound,
  ]);

  // Resumen principal para vista previa
  const primarySummary = summariesInScope[0] || null;

  const totalDancersInScope = useMemo(() => {
    return summariesInScope.reduce((acc, s) => acc + s.rankedResults.length, 0);
  }, [summariesInScope]);

  // Generar y descargar el archivo
  const handleExecuteExport = async () => {
    if (summariesInScope.length === 0 || totalDancersInScope === 0) {
      setErrorMessage('No hay datos ni participantes en el ámbito seleccionado para exportar.');
      setStatus('ERROR');
      return;
    }

    setStatus('GENERATING');
    setStatusMessage('Generando reporte oficial según contratos canónicos...');
    setErrorMessage('');

    try {
      const generatedAt = new Date().toISOString();
      const datePart = generatedAt.slice(0, 10);
      const compName = competition?.name || 'Certamen';

      // Configuración de contexto exportador
      const getContext = (summary: RoundResultsSummary) => {
        const cat = categories.find((c) => c.id === summary.categoryId) || null;
        const mod = cat?.modalities.find((m) => m.id === summary.modalityId) || null;
        return {
          generatedAt,
          competitionName: compName,
          categoryName: summary.categoryName,
          modalityName: summary.modalityName,
          roundId: summary.roundId,
          roundName: rounds?.find((round) => round.id === summary.roundId)?.name,
          roundType: summary.roundType,
          usesBibNumber: isBibNumberEnabled(competition, cat, mod),
          minScore: getEffectiveMinScore(competition, cat, mod),
          maxScore: getEffectiveMaxScore(competition, cat, mod),
          maxPenalty: getEffectiveMaxPenalty(competition, cat, mod),
          decimals: 2,
        };
      };

      const exportOptions: ExportOptions = {
        includeJudgeBreakdown,
        includePenaltiesDetail,
        includeDidNotShow,
        applyTieResolutions,
        csvDelimiter,
      };

      let outputFilename = '';

      if (selectedFormat === 'csv') {
        if (scope === 'modality' && primarySummary) {
          const ctx = getContext(primarySummary);
          const table = createOfficialResultsExportTable(primarySummary, ctx, exportOptions);
          const csvContent = exportTableToCsv(table, csvDelimiter);
          outputFilename = sanitizeFilename(
            `Resultados_${compName}_${primarySummary.categoryName}_${primarySummary.modalityName}_${datePart}.csv`
          );
          downloadTextFile(csvContent, outputFilename, 'text/csv;charset=utf-8;');
        } else {
          // Consolidar todas las tablas en un solo archivo CSV
          const tables = summariesInScope.map((s) =>
            createOfficialResultsExportTable(s, getContext(s), exportOptions)
          );
          // Concatenar tablas separadas por línea en blanco, asegurando que solo la primera tenga UTF-8 BOM
          const csvBlocks = tables.map((t, idx) => {
            const content = exportTableToCsv(t, csvDelimiter);
            return idx === 0 ? content : content.replace(/^\uFEFF/, '');
          });
          const fullCsv = csvBlocks.join('\r\n\r\n');
          const scopeLabel = scope === 'category' ? primarySummary?.categoryName || 'Categoria' : 'Torneo_Completo';
          outputFilename = sanitizeFilename(`Resultados_${compName}_${scopeLabel}_${datePart}.csv`);
          downloadTextFile(fullCsv, outputFilename, 'text/csv;charset=utf-8;');
        }
      } else if (selectedFormat === 'xlsx') {
        const tables: ExportTable<ExportParticipantResultRecord>[] = summariesInScope.map((s) =>
          createOfficialResultsExportTable(s, getContext(s), exportOptions)
        );

        const scopeLabel =
          scope === 'modality'
            ? `${primarySummary?.categoryName}_${primarySummary?.modalityName}`
            : scope === 'category'
            ? primarySummary?.categoryName || 'Categoria'
            : 'Torneo_Completo';

        outputFilename = sanitizeFilename(`Resultados_${compName}_${scopeLabel}_${datePart}.xlsx`);
        await exportTablesToXlsx(tables, outputFilename);
      } else if (selectedFormat === 'json') {
        if (scope === 'modality' && primarySummary) {
          const ctx = getContext(primarySummary);
          const envelope = createOfficialJsonExport(primarySummary, ctx, currentUser, exportOptions);
          const jsonContent = JSON.stringify(envelope, null, 2);
          outputFilename = sanitizeFilename(
            `Resultados_${compName}_${primarySummary.categoryName}_${primarySummary.modalityName}_${datePart}.json`
          );
          downloadTextFile(jsonContent, outputFilename, 'application/json;charset=utf-8;');
        } else {
          // Multi-ronda en formato sobre JSON
          const envelopes = summariesInScope.map((s) =>
            createOfficialJsonExport(s, getContext(s), currentUser, exportOptions)
          );
          const masterJson = {
            schemaVersion: '1.0.0',
            generatedAt,
            competition: {
              name: compName,
              scope,
            },
            rounds: envelopes,
          };
          const scopeLabel = scope === 'category' ? primarySummary?.categoryName || 'Categoria' : 'Torneo_Completo';
          outputFilename = sanitizeFilename(`Resultados_${compName}_${scopeLabel}_${datePart}.json`);
          downloadTextFile(JSON.stringify(masterJson, null, 2), outputFilename, 'application/json;charset=utf-8;');
        }
      } else if (selectedFormat === 'html' || selectedFormat === 'print') {
        if (!primarySummary) throw new Error('No hay ronda seleccionada para imprimir');
        const ctx = getContext(primarySummary);
        const html = generateOfficialPrintHtml(primarySummary, ctx, exportOptions);

        if (selectedFormat === 'print') {
          const printWindow = window.open('', '_blank');
          if (printWindow) {
            printWindow.document.open();
            printWindow.document.write(html);
            printWindow.document.close();
            printWindow.focus();
            setTimeout(() => {
              printWindow.print();
            }, 350);
          } else {
            // Si el bloqueador de popups interceptó la ventana, descargar como archivo HTML
            outputFilename = sanitizeFilename(
              `Acta_Resultados_${compName}_${primarySummary.categoryName}_${primarySummary.modalityName}_${datePart}.html`
            );
            downloadTextFile(html, outputFilename, 'text/html;charset=utf-8;');
          }
        } else {
          outputFilename = sanitizeFilename(
            `Acta_Resultados_${compName}_${primarySummary.categoryName}_${primarySummary.modalityName}_${datePart}.html`
          );
          downloadTextFile(html, outputFilename, 'text/html;charset=utf-8;');
        }
      }

      setSuccessDetails({
        filename: outputFilename,
        recordCount: totalDancersInScope,
        format: selectedFormat.toUpperCase(),
        scopeLabel:
          scope === 'modality'
            ? `${primarySummary?.categoryName} - ${primarySummary?.modalityName}`
            : scope === 'category'
            ? `Categoría: ${primarySummary?.categoryName}`
            : 'Certamen Completo',
      });
      setStatus('SUCCESS');
      setStatusMessage('Exportación generada exitosamente.');
    } catch (err: any) {
      console.error('Error al generar exportación:', err);
      setErrorMessage(err?.message || 'Error inesperado durante la generación del archivo.');
      setStatus('ERROR');
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-center-title"
      aria-describedby="export-center-desc"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 md:p-6 bg-black/80 backdrop-blur-sm animate-in fade-in overflow-y-auto"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-5xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden text-slate-100 focus:outline-hidden"
      >
        {/* Cabecera del Centro de Exportación */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-400/10 border border-amber-400/20 flex items-center justify-center text-amber-400">
              <Download className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="export-center-title" className="text-lg sm:text-xl font-black text-white tracking-tight flex items-center gap-2">
                Centro Oficial de Exportación
                <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 font-bold uppercase tracking-wider">
                  UX-006
                </span>
              </h2>
              <p id="export-center-desc" className="text-xs text-slate-400">
                Generación y distribución de resultados oficiales con autoridad canónica inmutable.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
            aria-label="Cerrar Centro de Exportación"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Notificación de estado ARIA Live */}
        <div role="status" aria-live="polite" className="sr-only">
          {statusMessage}
        </div>

        {/* Cuerpo Principal */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {/* Banner de Éxito */}
          {status === 'SUCCESS' && successDetails && (
            <div className="p-4 rounded-2xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-in fade-in">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-bold text-white">Archivo generado correctamente</h3>
                  <p className="text-xs text-emerald-300/90 font-mono mt-0.5">
                    {successDetails.filename} • {successDetails.recordCount} registros • {successDetails.format}
                  </p>
                  <p className="text-[11px] text-emerald-400/80 mt-0.5">
                    Ámbito: {successDetails.scopeLabel}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-auto">
                <button
                  type="button"
                  onClick={handleExecuteExport}
                  className="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-bold text-xs min-h-[44px] transition flex items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:outline-hidden"
                >
                  <Download className="w-4 h-4" />
                  Descargar de nuevo
                </button>
              </div>
            </div>
          )}

          {/* Banner de Error */}
          {status === 'ERROR' && errorMessage && (
            <div className="p-4 rounded-2xl bg-rose-950/60 border border-rose-500/40 text-rose-200 flex items-start gap-3 animate-in fade-in" role="alert">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex-1">
                <h3 className="text-sm font-bold text-white">Error en la exportación</h3>
                <p className="text-xs text-rose-300/90 mt-0.5">{errorMessage}</p>
              </div>
            </div>
          )}

          {/* Grid de Configuración: Ámbito y Formato */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Columna Izquierda: Ámbito y Filtros */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 pb-1.5 border-b border-slate-800">
                <Filter className="w-4 h-4 text-amber-400" aria-hidden="true" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  1. Ámbito y Selección de Ronda
                </h3>
              </div>

              {/* Selector de Ámbito (Scope) */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-300">
                  Nivel de Cobertura
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'modality', label: 'Por Modalidad' },
                    { id: 'category', label: 'Categoría' },
                    { id: 'competition', label: 'Certamen Todo' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setScope(item.id as ExportScope)}
                      className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center border text-center ${
                        scope === item.id
                          ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm'
                          : 'bg-slate-800/80 text-slate-300 border-slate-700/60 hover:bg-slate-700 hover:text-white'
                      } focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Selector de Categoría (si aplica) */}
              {scope !== 'competition' && (
                <div className="space-y-1.5">
                  <label htmlFor="export-category-select" className="block text-xs font-medium text-slate-300">
                    Categoría
                  </label>
                  <select
                    id="export-category-select"
                    value={selectedCategoryId}
                    onChange={(e) => setSelectedCategoryId(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-slate-100 text-sm focus:ring-2 focus:ring-amber-400 focus:outline-hidden"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.modalities.length} modalidades)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Selector de Modalidad (si aplica) */}
              {scope === 'modality' && currentCategory && (
                <div className="space-y-1.5">
                  <label htmlFor="export-modality-select" className="block text-xs font-medium text-slate-300">
                    Modalidad / Ronda
                  </label>
                  <select
                    id="export-modality-select"
                    value={selectedModalityId}
                    onChange={(e) => setSelectedModalityId(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-slate-100 text-sm focus:ring-2 focus:ring-amber-400 focus:outline-hidden"
                  >
                    {currentCategory.modalities.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} {m.roundType ? `(${m.roundType})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {scope === 'modality' && selectedModalityRounds.length > 0 && (
                <div className="space-y-1.5">
                  <label htmlFor="export-round-select" className="block text-xs font-medium text-slate-300">
                    Ronda
                  </label>
                  <select
                    id="export-round-select"
                    value={selectedRound?.id || ''}
                    onChange={(event) => setSelectedRoundId(event.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-slate-100 text-sm focus:ring-2 focus:ring-amber-400 focus:outline-hidden"
                  >
                    {selectedModalityRounds.map((round) => (
                      <option key={round.id} value={round.id}>
                        {round.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Badge Informativo de Regla de Dorsales */}
              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-400">Regla Oficial de Dorsales:</span>
                {usesBib ? (
                  <span className="font-bold text-amber-300 flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-emerald-400" /> Con Dorsal Oficial
                  </span>
                ) : (
                  <span className="font-bold text-sky-300 flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-sky-400" /> Modo Salsa (Sin Dorsal)
                  </span>
                )}
              </div>

              {/*
                Step 3I — AC-3I-16: si la ronda no tiene configuración congelada, el
                preview usa la configuración VIVA. Debe declararse, no silenciarse.
              */}
              {selectedRound && !hasFrozenAwardedScope(selectedRound, roundSnapshots) && (
                <div
                  role="status"
                  className="p-3 rounded-xl bg-amber-950/30 border border-amber-800/40 text-xs text-amber-200 leading-relaxed"
                >
                  <strong className="text-amber-300">Sin configuración congelada:</strong> esta
                  ronda no tiene snapshot de premios. El acta usa la configuración vigente de la
                  modalidad, que puede diferir de un resultado histórico.
                </div>
              )}
            </div>

            {/* Columna Derecha: Selección de Formato */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 pb-1.5 border-b border-slate-800">
                <FileSpreadsheet className="w-4 h-4 text-amber-400" aria-hidden="true" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  2. Formato de Salida
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {[
                  {
                    id: 'xlsx',
                    title: 'Excel (.xlsx)',
                    desc: 'Libro estructurado multi-hoja con columnas calculadas.',
                    icon: FileSpreadsheet,
                    color: 'text-emerald-400',
                  },
                  {
                    id: 'csv',
                    title: 'CSV (RFC 4180)',
                    desc: 'Valores delimitados con UTF-8 BOM e inyección protegida.',
                    icon: FileText,
                    color: 'text-amber-400',
                  },
                  {
                    id: 'json',
                    title: 'JSON Oficial',
                    desc: 'Sobre estructurado e inmutable para sistemas o actas.',
                    icon: FileJson,
                    color: 'text-sky-400',
                  },
                  {
                    id: 'print',
                    title: 'Acta / Impresión',
                    desc: 'Vista oficial para firmas físicas o guardar como PDF.',
                    icon: Printer,
                    color: 'text-purple-400',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  const isSelected = selectedFormat === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedFormat(item.id as ExportFormat)}
                      className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between min-h-[88px] ${
                        isSelected
                          ? 'bg-amber-400/10 border-amber-400 text-white ring-1 ring-amber-400/50'
                          : 'bg-slate-800/50 border-slate-700/60 text-slate-300 hover:bg-slate-800 hover:border-slate-600'
                      } focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden`}
                    >
                      <div className="flex items-center justify-between w-full mb-1">
                        <div className="flex items-center gap-2">
                          <Icon className={`w-4 h-4 ${item.color}`} aria-hidden="true" />
                          <span className="font-bold text-xs">{item.title}</span>
                        </div>
                        {isSelected && (
                          <span className="w-2 h-2 rounded-full bg-amber-400" />
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 leading-tight">
                        {item.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Opciones Avanzadas */}
              <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800/80 space-y-2.5">
                <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">
                  Opciones y Metadatos de la Tabla
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <label className="flex items-center gap-2 min-h-[32px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeJudgeBreakdown}
                      onChange={(e) => setIncludeJudgeBreakdown(e.target.checked)}
                      className="w-4 h-4 rounded text-amber-400 bg-slate-800 border-slate-700 focus:ring-amber-400"
                    />
                    <span className="text-slate-300">Desglose de cada juez</span>
                  </label>

                  <label className="flex items-center gap-2 min-h-[32px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeDidNotShow}
                      onChange={(e) => setIncludeDidNotShow(e.target.checked)}
                      className="w-4 h-4 rounded text-amber-400 bg-slate-800 border-slate-700 focus:ring-amber-400"
                    />
                    <span className="text-slate-300">Incluir participantes ausentes</span>
                  </label>

                  <label className="flex items-center gap-2 min-h-[32px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyTieResolutions}
                      onChange={(e) => setApplyTieResolutions(e.target.checked)}
                      className="w-4 h-4 rounded text-amber-400 bg-slate-800 border-slate-700 focus:ring-amber-400"
                    />
                    <span className="text-slate-300">Aplicar desempates del jurado</span>
                  </label>

                  {selectedFormat === 'csv' && (
                    <div className="flex items-center gap-2 min-h-[32px]">
                      <label htmlFor="csv-delimiter-select" className="text-slate-400 text-xs">
                        Delimitador CSV:
                      </label>
                      <select
                        id="csv-delimiter-select"
                        value={csvDelimiter}
                        onChange={(e) => setCsvDelimiter(e.target.value)}
                        className="px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-white text-xs"
                      >
                        <option value=";">Punto y coma (;)</option>
                        <option value=",">Coma (,)</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Sección de Vista Previa Resumida */}
          <div className="space-y-3 pt-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1.5 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-amber-400" aria-hidden="true" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  3. Vista Previa Canónica ({totalDancersInScope} registros encontrados)
                </h3>
              </div>

              {primarySummary && (
                <div className="flex items-center gap-3 text-xs text-slate-400">
                  <span>
                    Jueces Asignados: <strong className="text-white">{primarySummary.assignedJudgeCount}</strong>
                  </span>
                  <span>
                    Evaluados: <strong className="text-emerald-400">{primarySummary.evaluatedCount}</strong>
                  </span>
                  {primarySummary.tieResolutionApplied && (
                    <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 font-bold text-xs">
                      Desempate Aplicado
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Tabla de Preview */}
            <div className="border border-slate-800 rounded-2xl bg-slate-950/60 overflow-hidden">
              <div className="max-h-56 overflow-y-auto overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-900 border-b border-slate-800 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    <tr>
                      <th className="py-2.5 px-3">Puesto / Posición</th>
                      {usesBib && <th className="py-2.5 px-3 text-center">Dorsal</th>}
                      <th className="py-2.5 px-3">Artista / Agrupación</th>
                      <th className="py-2.5 px-3">Modalidad</th>
                      <th className="py-2.5 px-3 text-center">Jueces</th>
                      <th className="py-2.5 px-3 text-right">Deducción</th>
                      <th className="py-2.5 px-3 text-right">Nota Neta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-850">
                    {primarySummary && primarySummary.rankedResults.length > 0 ? (
                      primarySummary.rankedResults.slice(0, 10).map((r) => {
                        const posLabel = getExportPositionLabel(r);
                        return (
                          <tr
                            key={r.dancer.id}
                            className={`transition hover:bg-slate-900/40 ${
                              r.didNotShow ? 'text-slate-400 bg-slate-950/30' : r.isPodium ? 'text-white' : 'text-slate-300'
                            }`}
                          >
                            <td className="py-2.5 px-3 font-semibold">
                              <span className="flex items-center gap-1.5">
                                {r.isPodium && !r.didNotShow && <Award className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                                {posLabel}
                              </span>
                            </td>
                            {usesBib && (
                              <td className="py-2.5 px-3 text-center font-mono font-bold text-amber-300">
                                {r.dancer.bibNumber || '-'}
                              </td>
                            )}
                            <td className="py-2.5 px-3 font-medium">
                              <div>{r.dancer.name}</div>
                              <div className="text-xs text-slate-400">
                                {r.dancer.studioOrCountry || 'Independiente'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-slate-400">
                              {r.modalityName}
                            </td>
                            <td className="py-2.5 px-3 text-center text-slate-400">
                              {r.judgeCount}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-red-400">
                              {r.totalPenalties > 0 ? `-${formatExportScore(r.totalPenalties)}` : '0.00'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-black text-sm text-white">
                              {r.didNotShow ? '0.00' : formatExportScore(r.finalNetScore)}
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={usesBib ? 7 : 6} className="py-8 text-center text-slate-400">
                          No hay participantes calificados en esta selección.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {primarySummary && primarySummary.rankedResults.length > 10 && (
                <div className="px-4 py-2 bg-slate-900/60 border-t border-slate-800 text-[11px] text-slate-400 flex items-center justify-between">
                  <span>Mostrando los primeros 10 registros de {primarySummary.rankedResults.length}</span>
                  <span className="text-amber-400 font-semibold">El archivo exportado incluirá la totalidad de registros</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer / Barra de Acciones */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-6 py-4 border-t border-slate-800 bg-slate-950 shrink-0">
          <div className="text-xs text-slate-400 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>calculateRoundResults() verificado como Autoridad Única</span>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 font-bold text-xs transition min-h-[44px] min-w-[80px] focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
            >
              Cerrar
            </button>

            <button
              type="button"
              disabled={status === 'GENERATING' || totalDancersInScope === 0}
              onClick={handleExecuteExport}
              className="flex-1 sm:flex-none px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs transition min-h-[44px] flex items-center justify-center gap-2 shadow-lg shadow-amber-400/20 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {status === 'GENERATING'
                  ? 'Generando Archivo...'
                  : `Exportar a ${selectedFormat.toUpperCase()}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
