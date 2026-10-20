import React, { useState, useEffect, useRef, useId } from 'react';
import { Category, Dancer, CompetitionSettings, isBibNumberEnabled } from '../types/scoring';
import {
  inspectImportFile,
  parseStructuredRows,
  parseWordFile,
  parsePastedTableText,
  validateImportBatch,
  downloadExcelTemplate,
  sanitizeImportText,
} from '../utils/importer';
import {
  ColumnMappingConfig,
  ImportInspectionResult,
  RawImportRow,
  SystemTargetField,
  ValidatedImportRow,
  ImportValidationSummary,
} from '../types/importContracts';
import {
  FileSpreadsheet,
  FileText,
  Globe,
  Code2,
  Upload,
  Download,
  X,
  CheckCircle2,
  AlertTriangle,
  AlertOctagon,
  Copy,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  RefreshCw,
  Info,
} from 'lucide-react';

export interface UniversalImporterModalProps {
  categories: Category[];
  dancers?: Dancer[];
  competition?: CompetitionSettings | null;
  isOpen: boolean;
  onClose: () => void;
  onImportDancers: (
    newDancers: Omit<Dancer, 'id'>[],
    newCategories?: Category[],
    updateDancers?: Array<Partial<Dancer> & { id: string }>
  ) => Promise<{ success: boolean; count: number; createdDancersCount: number; updatedDancersCount?: number } | void>;
}

type ImportStep =
  | 'SELECT_FILE'
  | 'ANALYZE'
  | 'COLUMN_MAPPING'
  | 'PREVIEW_VALIDATION'
  | 'CONFIRMATION_IMPORT'
  | 'RESULT';

export const UniversalImporterModal: React.FC<UniversalImporterModalProps> = ({
  categories,
  dancers = [],
  competition = null,
  isOpen,
  onClose,
  onImportDancers,
}) => {
  const dialogId = useId();
  const modalRef = useRef<HTMLDivElement>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);

  // FSM Step
  const [currentStep, setCurrentStep] = useState<ImportStep>('SELECT_FILE');
  const [sourceMode, setSourceMode] = useState<'excel' | 'word' | 'drive' | 'json'>('excel');

  // File & Inspection state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectionResult, setInspectionResult] = useState<ImportInspectionResult | null>(null);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [pastedText, setPastedText] = useState<string>('');

  // Column Mapping state
  const [columnMapping, setColumnMapping] = useState<ColumnMappingConfig>({
    bibKey: '',
    nameKey: '',
    catKey: '',
    modKey: '',
    studioKey: '',
  });

  // Validation state
  const [rawRows, setRawRows] = useState<RawImportRow[]>([]);
  const [validatedRows, setValidatedRows] = useState<ValidatedImportRow[]>([]);
  const [validationSummary, setValidationSummary] = useState<ImportValidationSummary | null>(null);
  const [filterTab, setFilterTab] = useState<'all' | 'valid' | 'warning' | 'invalid' | 'duplicate'>('all');
  const [allowAutoCreate, setAllowAutoCreate] = useState<boolean>(true);
  const [duplicateResolution, setDuplicateResolution] = useState<'skip' | 'update' | 'error'>('skip');

  // Loading, progress & error state
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [srAnnouncement, setSrAnnouncement] = useState<string>('');
  const [importResults, setImportResults] = useState<{
    createdCount: number;
    updatedCount: number;
    categoriesCount: number;
  } | null>(null);

  // Focus trap & Escape key management (WCAG 2.1.2)
  useEffect(() => {
    if (isOpen) {
      previousActiveElementRef.current = document.activeElement as HTMLElement;
      setSrAnnouncement('Centro de Importación de Participantes abierto.');

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          if (!isLoading) {
            onClose();
          }
        } else if (e.key === 'Tab' && modalRef.current) {
          const focusable = modalRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          );
          if (focusable.length === 0) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };

      document.addEventListener('keydown', handleKeyDown);
      return () => {
        document.removeEventListener('keydown', handleKeyDown);
        if (previousActiveElementRef.current) {
          previousActiveElementRef.current.focus();
        }
      };
    }
  }, [isOpen, isLoading, onClose]);

  // Reset internal state when modal closes
  useEffect(() => {
    if (!isOpen) {
      setCurrentStep('SELECT_FILE');
      setSelectedFile(null);
      setInspectionResult(null);
      setSelectedSheet('');
      setPastedText('');
      setRawRows([]);
      setValidatedRows([]);
      setValidationSummary(null);
      setErrorMessage(null);
      setImportResults(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  // 1. Manejo de subida de archivo (Excel, CSV, JSON)
  const handleFileUpload = async (file: File) => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      setSelectedFile(file);
      const inspection = await inspectImportFile(file);
      setInspectionResult(inspection);
      setSelectedSheet(inspection.activeSheet || inspection.sheets?.[0]?.name || '');
      setColumnMapping(inspection.suggestedMapping);

      setSrAnnouncement(`Archivo ${file.name} analizado correctamente.`);
      if (inspection.sheets && inspection.sheets.length > 1) {
        setCurrentStep('ANALYZE');
      } else {
        setCurrentStep('COLUMN_MAPPING');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error desconocido al analizar el archivo.';
      setErrorMessage(msg);
      setSrAnnouncement(`Error: ${msg}`);
    } finally {
      setIsLoading(false);
    }
  };

  // 2. Manejo de documento Word (.docx)
  const handleWordUpload = async (file: File) => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      setSelectedFile(file);
      const res = await parseWordFile(file);
      if (res.rows.length === 0) {
        throw new Error('No se detectaron tablas ni listas de bailarines en el documento Word.');
      }
      setRawRows(res.rows);
      executeValidation(res.rows, allowAutoCreate, duplicateResolution);
      setCurrentStep('PREVIEW_VALIDATION');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al procesar el archivo Word.';
      setErrorMessage(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // 3. Manejo de texto pegado o URL Google Drive
  const handlePastedTextParse = async () => {
    if (!pastedText.trim()) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      let textToParse = pastedText;
      if (pastedText.includes('docs.google.com/spreadsheets')) {
        let exportUrl = pastedText;
        if (!pastedText.includes('output=csv') && !pastedText.includes('export?format=csv')) {
          exportUrl = pastedText.replace(/\/edit.*$/, '/export?format=csv');
        }
        try {
          const fetchRes = await fetch(exportUrl);
          if (fetchRes.ok) {
            textToParse = await fetchRes.text();
          }
        } catch {
          // Si CORS bloquea el fetch directo, continuar con el texto en bruto
        }
      }

      const res = parsePastedTableText(textToParse);
      if (res.rows.length === 0) {
        throw new Error('No se detectaron filas tabulares válidas en el texto proporcionado.');
      }
      setRawRows(res.rows);
      executeValidation(res.rows, allowAutoCreate, duplicateResolution);
      setCurrentStep('PREVIEW_VALIDATION');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al analizar los datos pegados.';
      setErrorMessage(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // 4. Pasar de mapeo de columnas a validación
  const handleProceedToValidation = async () => {
    if (!selectedFile) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const rows = await parseStructuredRows(selectedFile, {
        sheetName: selectedSheet,
        customMapping: columnMapping,
      });

      if (rows.length === 0) {
        throw new Error('No se encontraron filas con participantes en la hoja y mapeo seleccionados.');
      }

      setRawRows(rows);
      executeValidation(rows, allowAutoCreate, duplicateResolution);
      setCurrentStep('PREVIEW_VALIDATION');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al extraer los registros.';
      setErrorMessage(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // 5. Ejecutar motor de validación determinista
  const executeValidation = (
    rows: RawImportRow[],
    autoCreate: boolean,
    dupResolution: 'skip' | 'update' | 'error'
  ) => {
    const res = validateImportBatch(rows, dancers, categories, competition, {
      allowAutoCreateCategories: autoCreate,
      duplicateResolution: dupResolution,
    });
    setValidatedRows(res.validatedRows);
    setValidationSummary(res.summary);
    setSrAnnouncement(
      `Validación completada: ${res.summary.validCount} válidos, ${res.summary.warningCount} advertencias, ${res.summary.invalidCount} errores.`
    );
  };

  // 6. Confirmar e importar por lote de forma atómica en el servidor
  const handleCommitBatchImport = async () => {
    if (!validationSummary?.canProceed && validationSummary?.invalidCount !== 0) return;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const updatedCategories: Category[] = JSON.parse(JSON.stringify(categories));
      const newDancersToCreate: Omit<Dancer, 'id'>[] = [];
      const updateDancersPayload: Array<Partial<Dancer> & { id: string }> = [];

      for (const row of validatedRows) {
        if (row.status === 'invalid') continue;

        if (row.status === 'duplicate') {
          if (row.duplicateResolution === 'skip' || row.duplicateResolution === 'error') continue;
          if (row.duplicateResolution === 'update' && row.duplicateOfDancerId) {
            updateDancersPayload.push({
              id: row.duplicateOfDancerId,
              name: row.name,
              bibNumber: row.bibNumber,
              studioOrCountry: row.studioOrCountry,
            });
            continue;
          }
        }

        // Asegurar categoría
        let targetCategory = updatedCategories.find(
          (c) => c.name.toLowerCase().trim() === row.categoryName.toLowerCase().trim()
        );

        if (!targetCategory) {
          targetCategory = {
            id: `cat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: row.categoryName,
            order: updatedCategories.length + 1,
            modalities: [],
          };
          updatedCategories.push(targetCategory);
        }

        // Asegurar modalidad
        let targetModality = targetCategory.modalities.find(
          (m) => m.name.toLowerCase().trim() === row.modalityName.toLowerCase().trim()
        );

        if (!targetModality) {
          targetModality = {
            id: `mod-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            categoryId: targetCategory.id,
            name: row.modalityName,
            order: targetCategory.modalities.length + 1,
          };
          targetCategory.modalities.push(targetModality);
        }

        newDancersToCreate.push({
          name: row.name,
          categoryId: targetCategory.id,
          modalityId: targetModality.id,
          bibNumber: row.bibNumber,
          studioOrCountry: row.studioOrCountry,
        });
      }

      const res = await onImportDancers(newDancersToCreate, updatedCategories, updateDancersPayload);

      setImportResults({
        createdCount: res && typeof res === 'object' ? res.createdDancersCount : newDancersToCreate.length,
        updatedCount: res && typeof res === 'object' ? res.updatedDancersCount || 0 : updateDancersPayload.length,
        categoriesCount: updatedCategories.length,
      });

      setCurrentStep('RESULT');
      setSrAnnouncement('¡Importación masiva completada exitosamente!');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error inesperado al guardar los registros en el servidor.';
      setErrorMessage(msg);
      setSrAnnouncement(`Error al importar: ${msg}`);
    } finally {
      setIsLoading(false);
    }
  };

  // 7. Descargar reporte de errores en CSV
  const handleDownloadErrorReport = () => {
    const errorRows = validatedRows.filter((r) => r.status === 'invalid' || r.issues.length > 0);
    if (errorRows.length === 0) return;

    const csvLines = [
      'Fila,Nombre,Categoría,Modalidad,Dorsal,Estado,Problemas_Detectados',
      ...errorRows.map((r) => {
        const issuesText = r.issues.map((i) => `[${i.severity.toUpperCase()}] ${i.message}`).join(' | ');
        return `"${r.rowNumber}","${r.name}","${r.categoryName}","${r.modalityName}","${r.bibNumber || ''}","${r.status}","${issuesText.replace(/"/g, '""')}"`;
      }),
    ];

    const blob = new Blob([csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Reporte_Errores_Importacion_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Filtrado de filas en la tabla previa
  const displayedRows = validatedRows.filter((row) => {
    if (filterTab === 'all') return true;
    return row.status === filterTab;
  });

  const salsaModeDetected = !isBibNumberEnabled(competition);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${dialogId}-title`}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto animate-in fade-in"
    >
      {/* Hidden screen reader announcer */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {srAnnouncement}
      </div>

      <div
        ref={modalRef}
        className="w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 shadow-2xl text-slate-100 my-auto flex flex-col max-h-[92vh] focus-visible:outline-hidden"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between pb-4 border-b border-slate-800 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
              <h2 id={`${dialogId}-title`} className="text-lg sm:text-xl font-bold text-white">
                Centro de Importación de Participantes
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Ingesta estructurada, validación determinista y alta oficial en el certamen
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="min-h-[44px] min-w-[44px] p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden flex items-center justify-center"
            aria-label="Cerrar importador"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Indicator Bar */}
        <nav aria-label="Progreso de importación" className="my-4 shrink-0 overflow-x-auto">
          <ol className="flex items-center gap-1 sm:gap-2 text-[11px] font-semibold text-slate-400 min-w-max">
            {[
              { id: 'SELECT_FILE', label: '1. Origen' },
              { id: 'ANALYZE', label: '2. Hoja' },
              { id: 'COLUMN_MAPPING', label: '3. Columnas' },
              { id: 'PREVIEW_VALIDATION', label: '4. Validación' },
              { id: 'CONFIRMATION_IMPORT', label: '5. Confirmar' },
              { id: 'RESULT', label: '6. Resultado' },
            ].map((st, i, arr) => {
              const isActive = currentStep === st.id;
              return (
                <li key={st.id} className="flex items-center gap-1 sm:gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-lg transition ${
                      isActive
                        ? 'bg-amber-400 text-slate-950 font-bold shadow-xs'
                        : 'bg-slate-950 border border-slate-800 text-slate-400'
                    }`}
                  >
                    {st.label}
                  </span>
                  {i < arr.length - 1 && <ChevronRight className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Error Banner */}
        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl mb-4 bg-rose-950/70 border border-rose-800 text-rose-200 text-xs flex items-start gap-2.5 shrink-0"
          >
            <AlertOctagon className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" aria-hidden="true" />
            <div>
              <span className="font-bold">Error:</span> {errorMessage}
            </div>
          </div>
        )}

        {/* Main Step Content Area */}
        <div className="flex-1 overflow-y-auto pr-1">
          {/* STEP 1: SELECT FILE */}
          {currentStep === 'SELECT_FILE' && (
            <div className="space-y-4">
              {/* Source Selector Tabs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => setSourceMode('excel')}
                  className={`min-h-[44px] p-3 rounded-2xl border text-center transition flex flex-col items-center justify-center gap-1.5 focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    sourceMode === 'excel'
                      ? 'bg-amber-400/10 border-amber-400 text-amber-300 font-bold'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <FileSpreadsheet className="w-5 h-5 text-amber-400" aria-hidden="true" />
                  <span className="text-xs">Excel / CSV</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSourceMode('word')}
                  className={`min-h-[44px] p-3 rounded-2xl border text-center transition flex flex-col items-center justify-center gap-1.5 focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    sourceMode === 'word'
                      ? 'bg-blue-400/10 border-blue-400 text-blue-300 font-bold'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <FileText className="w-5 h-5 text-blue-400" aria-hidden="true" />
                  <span className="text-xs">Word (.docx)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSourceMode('drive')}
                  className={`min-h-[44px] p-3 rounded-2xl border text-center transition flex flex-col items-center justify-center gap-1.5 focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    sourceMode === 'drive'
                      ? 'bg-emerald-400/10 border-emerald-400 text-emerald-300 font-bold'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <Globe className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                  <span className="text-xs">Pegar / Drive</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSourceMode('json')}
                  className={`min-h-[44px] p-3 rounded-2xl border text-center transition flex flex-col items-center justify-center gap-1.5 focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    sourceMode === 'json'
                      ? 'bg-purple-400/10 border-purple-400 text-purple-300 font-bold'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <Code2 className="w-5 h-5 text-purple-400" aria-hidden="true" />
                  <span className="text-xs">JSON Estructurado</span>
                </button>
              </div>

              {/* Excel / CSV Dropzone */}
              {sourceMode === 'excel' && (
                <div className="p-6 rounded-3xl bg-slate-950 border border-slate-800 text-center">
                  <label className="cursor-pointer inline-flex flex-col items-center justify-center border-2 border-dashed border-slate-700 hover:border-amber-400 rounded-2xl p-8 w-full transition bg-slate-900/40 focus-within:ring-2 focus-within:ring-amber-400">
                    <Upload className="w-9 h-9 text-amber-400 mb-2" aria-hidden="true" />
                    <span className="text-sm font-bold text-white">
                      Haz clic para seleccionar tu planilla de Excel o CSV
                    </span>
                    <span className="text-xs text-slate-400 mt-1">
                      Formatos compatibles: .xlsx, .xls, .csv, .tsv (máx. 5 MB)
                    </span>
                    <input
                      type="file"
                      accept=".xlsx, .xls, .csv, .tsv"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleFileUpload(file);
                      }}
                      className="sr-only"
                    />
                  </label>

                  <div className="mt-4 flex items-center justify-center">
                    <button
                      type="button"
                      onClick={() => void downloadExcelTemplate()}
                      className="min-h-[44px] inline-flex items-center gap-2 text-xs text-amber-400 hover:text-amber-300 font-bold transition focus-visible:ring-2 focus-visible:ring-amber-400 p-2 rounded-xl"
                    >
                      <Download className="w-4 h-4" aria-hidden="true" />
                      <span>Descargar Plantilla Oficial Excel (.xlsx)</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Word Dropzone */}
              {sourceMode === 'word' && (
                <div className="p-6 rounded-3xl bg-slate-950 border border-slate-800 text-center">
                  <label className="cursor-pointer inline-flex flex-col items-center justify-center border-2 border-dashed border-slate-700 hover:border-blue-400 rounded-2xl p-8 w-full transition bg-slate-900/40 focus-within:ring-2 focus-within:ring-blue-400">
                    <FileText className="w-9 h-9 text-blue-400 mb-2" aria-hidden="true" />
                    <span className="text-sm font-bold text-white">
                      Selecciona documento Word (.docx)
                    </span>
                    <span className="text-xs text-slate-400 mt-1">
                      Extrae automáticamente tablas y listas de participantes
                    </span>
                    <input
                      type="file"
                      accept=".docx"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleWordUpload(file);
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
              )}

              {/* Google Drive / Pasted Text */}
              {sourceMode === 'drive' && (
                <div className="p-5 rounded-3xl bg-slate-950 border border-slate-800 space-y-3">
                  <label htmlFor="pasted-text-input" className="text-xs font-semibold text-slate-300 block">
                    Pega el enlace web de Google Sheets o copia y pega las filas de la planilla:
                  </label>
                  <textarea
                    id="pasted-text-input"
                    rows={5}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/... o copia y pega las columnas de nombres, categorías y dorsales..."
                    className="w-full p-3 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 font-mono focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!pastedText.trim() || isLoading}
                      onClick={handlePastedTextParse}
                      className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition disabled:opacity-40 flex items-center gap-2"
                    >
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      <span>Analizar Registros Pegados</span>
                    </button>
                  </div>
                </div>
              )}

              {/* JSON Dropzone */}
              {sourceMode === 'json' && (
                <div className="p-6 rounded-3xl bg-slate-950 border border-slate-800 text-center">
                  <label className="cursor-pointer inline-flex flex-col items-center justify-center border-2 border-dashed border-slate-700 hover:border-purple-400 rounded-2xl p-8 w-full transition bg-slate-900/40 focus-within:ring-2 focus-within:ring-purple-400">
                    <Code2 className="w-9 h-9 text-purple-400 mb-2" aria-hidden="true" />
                    <span className="text-sm font-bold text-white">
                      Selecciona un archivo JSON estructurado
                    </span>
                    <span className="text-xs text-slate-400 mt-1">
                      Formatos admitidos: Arreglo de participantes o export oficial
                    </span>
                    <input
                      type="file"
                      accept=".json"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleFileUpload(file);
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: ANALYZE SHEET */}
          {currentStep === 'ANALYZE' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-xs text-slate-400 block">Archivo cargado</span>
                  <span className="text-sm font-bold text-white">{inspectionResult?.fileName}</span>
                </div>
                <span className="text-xs bg-slate-800 px-3 py-1 rounded-full text-amber-300">
                  {inspectionResult?.sheets?.length} hojas detectadas
                </span>
              </div>

              <div className="space-y-2">
                <label htmlFor="sheet-selector" className="text-xs font-semibold text-slate-300 block">
                  Selecciona la hoja que contiene la lista oficial de bailarines:
                </label>
                <select
                  id="sheet-selector"
                  value={selectedSheet}
                  onChange={(e) => setSelectedSheet(e.target.value)}
                  className="min-h-[44px] w-full p-3 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                >
                  {inspectionResult?.sheets?.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} ({s.rowCount} filas estimadas)
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-between items-center pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCurrentStep('SELECT_FILE')}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition flex items-center gap-2"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Cambiar Archivo</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCurrentStep('COLUMN_MAPPING')}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition flex items-center gap-2"
                >
                  <span>Continuar al Mapeo de Columnas</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: COLUMN MAPPING */}
          {currentStep === 'COLUMN_MAPPING' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800">
                <h3 className="text-sm font-bold text-white mb-1">Mapeo de Columnas del Archivo</h3>
                <p className="text-xs text-slate-400">
                  Verifica o ajusta qué columnas de tu planilla corresponden a los campos de DanzaJuez PRO.
                </p>
                {salsaModeDetected && (
                  <div className="mt-3 p-2.5 rounded-xl bg-amber-950/40 border border-amber-800 text-amber-300 text-xs flex items-center gap-2">
                    <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong>Modo Salsa / Sin Dorsal detectado:</strong> El dorsal no es requerido. Si el archivo no tiene columna de dorsal, se importará sin generar números artificiales.
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                {[
                  {
                    key: 'nameKey' as const,
                    field: 'name' as const,
                    label: 'Nombre del Artista / Pareja / Grupo',
                    required: true,
                    desc: 'Identificador del participante para la planilla de los jueces',
                  },
                  {
                    key: 'catKey' as const,
                    field: 'category' as const,
                    label: 'Categoría',
                    required: true,
                    desc: 'Ritmo o nivel (ej. Salsa On1, Danza Urbana)',
                  },
                  {
                    key: 'modKey' as const,
                    field: 'modality' as const,
                    label: 'Modalidad',
                    required: true,
                    desc: 'Formato de ronda (ej. Solista, Pareja, Grupo)',
                  },
                  {
                    key: 'bibKey' as const,
                    field: 'bibNumber' as const,
                    label: 'Dorsal / Número Oficial',
                    required: !salsaModeDetected,
                    desc: salsaModeDetected
                      ? 'Opcional en certámenes de Salsa'
                      : 'Requerido para rondas con dorsal (DanceSport / Urbano)',
                  },
                  {
                    key: 'studioKey' as const,
                    field: 'studio' as const,
                    label: 'Academia / Escuela / Procedencia',
                    required: false,
                    desc: 'Opcional para acreditación y programas oficiales',
                  },
                ].map((f) => {
                  const availableHeaders = inspectionResult?.headers || [];
                  return (
                    <div
                      key={f.key}
                      className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white">{f.label}</span>
                          {f.required ? (
                            <span className="text-[10px] bg-rose-950 text-rose-300 border border-rose-800 px-2 py-0.5 rounded-full font-bold">
                              Obligatorio
                            </span>
                          ) : (
                            <span className="text-[10px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded-full">
                              Opcional
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">{f.desc}</p>
                      </div>

                      <select
                        aria-label={`Asociar columna para ${f.label}`}
                        value={columnMapping[f.key] || ''}
                        onChange={(e) =>
                          setColumnMapping((prev) => ({
                            ...prev,
                            [f.key]: e.target.value,
                          }))
                        }
                        className="min-h-[44px] min-w-[220px] p-2.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                      >
                        <option value="">(No mapear / Ninguno)</option>
                        {availableHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-between items-center pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCurrentStep(inspectionResult?.sheets?.length && inspectionResult.sheets.length > 1 ? 'ANALYZE' : 'SELECT_FILE')}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition flex items-center gap-2"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Atrás</span>
                </button>

                <button
                  type="button"
                  disabled={!columnMapping.nameKey || !columnMapping.catKey || !columnMapping.modKey || isLoading}
                  onClick={handleProceedToValidation}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition disabled:opacity-40 flex items-center gap-2"
                >
                  <span>Previsualizar y Validar Datos</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: PREVIEW & VALIDATION */}
          {currentStep === 'PREVIEW_VALIDATION' && (
            <div className="space-y-4">
              {/* Validation Summary Bar */}
              {validationSummary && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <button
                    type="button"
                    onClick={() => setFilterTab('all')}
                    className={`min-h-[44px] p-2.5 rounded-xl border text-center transition flex flex-col items-center justify-center ${
                      filterTab === 'all'
                        ? 'bg-slate-800 border-amber-400 text-white font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <span className="text-[11px]">Todos</span>
                    <span className="text-sm font-bold text-white">{validationSummary.totalRows}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFilterTab('valid')}
                    className={`min-h-[44px] p-2.5 rounded-xl border text-center transition flex flex-col items-center justify-center ${
                      filterTab === 'valid'
                        ? 'bg-emerald-950/80 border-emerald-400 text-emerald-200 font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <span className="text-[11px] flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-emerald-400" aria-hidden="true" /> Válidos
                    </span>
                    <span className="text-sm font-bold text-emerald-400">{validationSummary.validCount}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFilterTab('warning')}
                    className={`min-h-[44px] p-2.5 rounded-xl border text-center transition flex flex-col items-center justify-center ${
                      filterTab === 'warning'
                        ? 'bg-amber-950/80 border-amber-400 text-amber-200 font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <span className="text-[11px] flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 text-amber-400" aria-hidden="true" /> Avisos
                    </span>
                    <span className="text-sm font-bold text-amber-400">{validationSummary.warningCount}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFilterTab('invalid')}
                    className={`min-h-[44px] p-2.5 rounded-xl border text-center transition flex flex-col items-center justify-center ${
                      filterTab === 'invalid'
                        ? 'bg-rose-950/80 border-rose-400 text-rose-200 font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <span className="text-[11px] flex items-center gap-1">
                      <AlertOctagon className="w-3 h-3 text-rose-400" aria-hidden="true" /> Errores
                    </span>
                    <span className="text-sm font-bold text-rose-400">{validationSummary.invalidCount}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFilterTab('duplicate')}
                    className={`min-h-[44px] p-2.5 rounded-xl border text-center transition flex flex-col items-center justify-center ${
                      filterTab === 'duplicate'
                        ? 'bg-purple-950/80 border-purple-400 text-purple-200 font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <span className="text-[11px] flex items-center gap-1">
                      <Copy className="w-3 h-3 text-purple-400" aria-hidden="true" /> Duplicados
                    </span>
                    <span className="text-sm font-bold text-purple-400">{validationSummary.duplicateCount}</span>
                  </button>
                </div>
              )}

              {/* Resolution Controls */}
              <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={allowAutoCreate}
                    onChange={(e) => {
                      setAllowAutoCreate(e.target.checked);
                      executeValidation(rawRows, e.target.checked, duplicateResolution);
                    }}
                    className="w-4 h-4 rounded-md border-slate-700 text-amber-400 focus-visible:ring-2 focus-visible:ring-amber-400"
                  />
                  <span>Crear categorías y modalidades faltantes automáticamente</span>
                </label>

                <div className="flex items-center gap-2">
                  <span className="text-slate-400">Si el participante ya existe:</span>
                  <select
                    value={duplicateResolution}
                    onChange={(e) => {
                      const res = e.target.value as 'skip' | 'update' | 'error';
                      setDuplicateResolution(res);
                      executeValidation(rawRows, allowAutoCreate, res);
                    }}
                    className="p-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                  >
                    <option value="skip">Omitir (Skip)</option>
                    <option value="update">Actualizar datos</option>
                    <option value="error">Marcar como error</option>
                  </select>
                </div>
              </div>

              {/* Preview Table (Desktop) / Cards (Mobile) */}
              <div className="max-h-72 overflow-y-auto border border-slate-800 rounded-2xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-950 text-slate-400 sticky top-0 border-b border-slate-800 z-10">
                    <tr>
                      <th className="p-2.5">Fila</th>
                      <th className="p-2.5">Estado</th>
                      <th className="p-2.5">Dorsal</th>
                      <th className="p-2.5">Participante / Artista</th>
                      <th className="p-2.5">Categoría / Modalidad</th>
                      <th className="p-2.5">Diagnóstico</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {displayedRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-slate-500">
                          No hay registros que coincidan con el filtro seleccionado.
                        </td>
                      </tr>
                    ) : (
                      displayedRows.map((r) => {
                        let statusBadge = (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-950 text-emerald-300 border border-emerald-800">
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                            <span>Válido</span>
                          </span>
                        );
                        if (r.status === 'invalid') {
                          statusBadge = (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-950 text-rose-300 border border-rose-800">
                              <AlertOctagon className="w-3 h-3" aria-hidden="true" />
                              <span>Error</span>
                            </span>
                          );
                        } else if (r.status === 'duplicate') {
                          statusBadge = (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-950 text-purple-300 border border-purple-800">
                              <Copy className="w-3 h-3" aria-hidden="true" />
                              <span>Duplicado</span>
                            </span>
                          );
                        } else if (r.status === 'warning') {
                          statusBadge = (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-950 text-amber-300 border border-amber-800">
                              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                              <span>Aviso</span>
                            </span>
                          );
                        }

                        return (
                          <tr
                            key={r.rowNumber}
                            className={`hover:bg-slate-800/40 ${
                              r.status === 'invalid' ? 'bg-rose-950/20' : ''
                            }`}
                          >
                            <td className="p-2.5 font-mono text-slate-500 font-bold">{r.rowNumber}</td>
                            <td className="p-2.5">{statusBadge}</td>
                            <td className="p-2.5 font-mono text-amber-400 font-bold">
                              {r.bibNumber ? `#${r.bibNumber}` : <span className="text-slate-500 font-normal">-</span>}
                            </td>
                            <td className="p-2.5 font-semibold text-white">
                              {r.name}
                              {r.studioOrCountry && (
                                <span className="text-[11px] text-slate-400 block font-normal">
                                  {r.studioOrCountry}
                                </span>
                              )}
                            </td>
                            <td className="p-2.5 text-slate-300">
                              <span className="block font-medium">{r.categoryName}</span>
                              <span className="text-[11px] text-slate-400">{r.modalityName}</span>
                            </td>
                            <td className="p-2.5 text-[11px]">
                              {r.issues.length > 0 ? (
                                <div className="space-y-0.5">
                                  {r.issues.map((iss, i) => (
                                    <div
                                      key={i}
                                      className={
                                        iss.severity === 'error'
                                          ? 'text-rose-400'
                                          : iss.severity === 'warning'
                                          ? 'text-amber-300'
                                          : 'text-cyan-300'
                                      }
                                    >
                                      • {iss.message}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-500">Sin observaciones</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Navigation Bar */}
              <div className="flex justify-between items-center pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCurrentStep('COLUMN_MAPPING')}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition flex items-center gap-2"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Modificar Mapeo</span>
                </button>

                <div className="flex items-center gap-2">
                  {validationSummary && validationSummary.invalidCount > 0 && (
                    <button
                      type="button"
                      onClick={handleDownloadErrorReport}
                      className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-rose-300 text-xs font-bold transition flex items-center gap-1.5"
                    >
                      <Download className="w-4 h-4" aria-hidden="true" />
                      <span>Descargar Errores (.csv)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!validationSummary || validationSummary.invalidCount > 0 || isLoading}
                    onClick={() => setCurrentStep('CONFIRMATION_IMPORT')}
                    className="min-h-[44px] px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition disabled:opacity-40 flex items-center gap-2"
                  >
                    <span>Proceder a la Confirmación</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 5: CONFIRMATION & PROGRESS */}
          {currentStep === 'CONFIRMATION_IMPORT' && (
            <div className="space-y-5 text-center py-4">
              <div className="p-5 rounded-3xl bg-slate-950 border border-slate-800 text-left max-w-xl mx-auto space-y-4">
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-amber-400" aria-hidden="true" />
                  <span>Resumen de la Importación Masiva</span>
                </h3>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-slate-400 block text-[11px]">Nuevos participantes a crear:</span>
                    <span className="text-lg font-bold text-amber-400">
                      {validatedRows.filter((r) => r.status === 'valid' || r.status === 'warning').length}
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-slate-400 block text-[11px]">Registros a actualizar:</span>
                    <span className="text-lg font-bold text-cyan-400">
                      {duplicateResolution === 'update'
                        ? validatedRows.filter((r) => r.status === 'duplicate').length
                        : 0}
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-800/80 text-amber-300 text-xs">
                  <strong>Aviso de Auditoría Oficial:</strong> Esta operación será registrada en el registro inmutable de auditoría con tu nombre de usuario, rol y fecha exacta.
                </div>
              </div>

              {isLoading && (
                <div className="max-w-xl mx-auto space-y-2">
                  <div className="flex items-center justify-center gap-2 text-xs text-amber-400 font-bold">
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Guardando registros en el servidor... Por favor no cierres la ventana.</span>
                  </div>
                  <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-800">
                    <div className="bg-amber-400 h-full rounded-full animate-pulse w-full"></div>
                  </div>
                </div>
              )}

              <div className="flex justify-between items-center pt-4 border-t border-slate-800 max-w-xl mx-auto">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => setCurrentStep('PREVIEW_VALIDATION')}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition flex items-center gap-2"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Volver a Revisar</span>
                </button>

                <button
                  type="button"
                  disabled={isLoading}
                  onClick={handleCommitBatchImport}
                  className="min-h-[44px] px-8 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shadow-lg transition flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>{isLoading ? 'Importando...' : 'Confirmar e Inscribir en Certamen'}</span>
                </button>
              </div>
            </div>
          )}

          {/* STEP 6: RESULT */}
          {currentStep === 'RESULT' && (
            <div className="space-y-6 text-center py-6 max-w-lg mx-auto">
              <div className="w-16 h-16 rounded-full bg-emerald-950/80 border border-emerald-500 text-emerald-400 flex items-center justify-center mx-auto shadow-xl">
                <CheckCircle2 className="w-8 h-8" aria-hidden="true" />
              </div>

              <div>
                <h3 className="text-xl font-bold text-white">¡Importación Exitosa!</h3>
                <p className="text-xs text-slate-400 mt-1">
                  Los participantes han sido incorporados a la competencia y ya están disponibles para evaluación.
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 text-left space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">Participantes creados:</span>
                  <span className="font-bold text-amber-400">{importResults?.createdCount ?? 0}</span>
                </div>
                {importResults?.updatedCount ? (
                  <div className="flex justify-between">
                    <span className="text-slate-400">Participantes actualizados:</span>
                    <span className="font-bold text-cyan-400">{importResults.updatedCount}</span>
                  </div>
                ) : null}
                <div className="flex justify-between">
                  <span className="text-slate-400">Total categorías en competencia:</span>
                  <span className="font-bold text-white">{importResults?.categoriesCount ?? categories.length}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] w-full py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shadow-md transition"
              >
                Cerrar y Ver Participantes
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
