import React, { useState } from 'react';
import {
  Category,
  Dancer,
} from '../types/scoring';
import {
  parseExcelFile,
  parseWordFile,
  parsePastedTableText,
  downloadExcelTemplate,
  RawImportRow,
} from '../utils/importer';
import {
  FileSpreadsheet,
  FileText,
  Globe,
  Upload,
  Download,
  X,
  CheckCircle,
  AlertCircle,
  Sparkles,
} from 'lucide-react';

interface UniversalImporterModalProps {
  categories: Category[];
  isOpen: boolean;
  onClose: () => void;
  onImportDancers: (
    newDancers: Omit<Dancer, 'id'>[],
    newCategories?: Category[]
  ) => Promise<void>;
}

export const UniversalImporterModal: React.FC<UniversalImporterModalProps> = ({
  categories,
  isOpen,
  onClose,
  onImportDancers,
}) => {
  const [importMode, setImportMode] = useState<'excel' | 'word' | 'drive'>('excel');
  const [isLoading, setIsLoading] = useState(false);
  const [parsedRows, setParsedRows] = useState<RawImportRow[]>([]);
  const [driveUrlOrText, setDriveUrlOrText] = useState('');
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  if (!isOpen) return null;

  // Handle Excel (.xlsx, .xls, .csv) upload
  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsLoading(true);
    setStatusMessage(null);
    try {
      const res = await parseExcelFile(file);
      setParsedRows(res.rows);
      if (res.rows.length === 0) {
        setStatusMessage({ type: 'error', text: 'No se encontraron filas válidas en el archivo Excel.' });
      } else {
        setStatusMessage({
          type: 'success',
          text: `Se detectaron ${res.rows.length} artistas en la planilla de Excel.`,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error desconocido';
      setStatusMessage({ type: 'error', text: `Error al procesar archivo Excel: ${msg}` });
    } finally {
      setIsLoading(false);
    }
  };

  // Handle Word (.docx) upload
  const handleWordUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsLoading(true);
    setStatusMessage(null);
    try {
      const res = await parseWordFile(file);
      setParsedRows(res.rows);
      if (res.rows.length === 0) {
        setStatusMessage({
          type: 'error',
          text: 'No se detectaron tablas o listas de participantes en el documento Word.',
        });
      } else {
        setStatusMessage({
          type: 'success',
          text: `Se extrajeron ${res.rows.length} artistas del documento Word.`,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error desconocido';
      setStatusMessage({ type: 'error', text: `Error al leer documento Word: ${msg}` });
    } finally {
      setIsLoading(false);
    }
  };

  // Handle Google Drive / Google Sheets paste or fetch
  const handleDriveParse = async () => {
    if (!driveUrlOrText.trim()) return;

    setIsLoading(true);
    setStatusMessage(null);
    try {
      // Check if user provided a Google Sheets publish / export CSV link
      if (driveUrlOrText.includes('docs.google.com/spreadsheets')) {
        let exportUrl = driveUrlOrText;
        if (!driveUrlOrText.includes('output=csv') && !driveUrlOrText.includes('export?format=csv')) {
          // Convert sheet url to csv export url
          exportUrl = driveUrlOrText.replace(/\/edit.*$/, '/export?format=csv');
        }

        try {
          const fetchRes = await fetch(exportUrl);
          if (fetchRes.ok) {
            const csvText = await fetchRes.text();
            const res = parsePastedTableText(csvText);
            setParsedRows(res.rows);
            setStatusMessage({
              type: 'success',
              text: `Se importaron ${res.rows.length} artistas desde Google Drive.`,
            });
            setIsLoading(false);
            return;
          }
        } catch {
          // In case CORS blocks direct client fetch, fall back to parsing as text
        }
      }

      // Parse as pasted table or plain text
      const res = parsePastedTableText(driveUrlOrText);
      setParsedRows(res.rows);
      if (res.rows.length === 0) {
        setStatusMessage({
          type: 'error',
          text: 'No se pudieron extraer datos del enlace o texto pegado de Google Drive.',
        });
      } else {
        setStatusMessage({
          type: 'success',
          text: `Se detectaron ${res.rows.length} registros desde los datos de Google Drive.`,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error desconocido';
      setStatusMessage({ type: 'error', text: `Error al procesar: ${msg}` });
    } finally {
      setIsLoading(false);
    }
  };

  // Commit parsed rows into application database
  const handleCommitImport = async () => {
    if (parsedRows.length === 0) return;
    setIsLoading(true);

    try {
      const updatedCategories = [...categories];
      const newDancersToCreate: Omit<Dancer, 'id'>[] = [];

      for (const row of parsedRows) {
        const catName = row.category || 'Categoría General';
        const modName = row.modality || 'Solista';

        // Match or create Category
        let targetCategory = updatedCategories.find(
          (c) => c.name.toLowerCase().trim() === catName.toLowerCase().trim()
        );

        if (!targetCategory) {
          targetCategory = {
            id: `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: catName,
            order: updatedCategories.length + 1,
            modalities: [],
          };
          updatedCategories.push(targetCategory);
        }

        // Match or create Modality
        let targetModality = targetCategory.modalities.find(
          (m) => m.name.toLowerCase().trim() === modName.toLowerCase().trim()
        );

        if (!targetModality) {
          targetModality = {
            id: `mod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            categoryId: targetCategory.id,
            name: modName,
            order: targetCategory.modalities.length + 1,
          };
          targetCategory.modalities.push(targetModality);
        }

        newDancersToCreate.push({
          bibNumber: row.bibNumber,
          name: row.name,
          categoryId: targetCategory.id,
          modalityId: targetModality.id,
          studioOrCountry: row.studio || undefined,
        });
      }

      await onImportDancers(newDancersToCreate, updatedCategories);
      setParsedRows([]);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error desconocido';
      setStatusMessage({ type: 'error', text: `Error al guardar en el sistema: ${msg}` });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs overflow-y-auto">
      <div className="w-full max-w-3xl bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl text-slate-100 my-8">
        {/* Modal Header */}
        <div className="flex items-start justify-between pb-4 border-b border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-400" />
              <h2 className="text-xl font-bold text-white">
                Importador Masivo de Artistas y Bailarines
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Carga participantes automáticamente desde Excel, Word o Google Drive
            </p>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Source Selector Tabs */}
        <div className="grid grid-cols-3 gap-2 my-5">
          <button
            type="button"
            onClick={() => setImportMode('excel')}
            className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1.5 ${
              importMode === 'excel'
                ? 'bg-amber-400/10 border-amber-400 text-amber-300'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <FileSpreadsheet className="w-5 h-5" />
            <span className="text-xs font-bold">Planilla Excel (.xlsx, .csv)</span>
          </button>

          <button
            type="button"
            onClick={() => setImportMode('word')}
            className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1.5 ${
              importMode === 'word'
                ? 'bg-blue-400/10 border-blue-400 text-blue-300'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <FileText className="w-5 h-5" />
            <span className="text-xs font-bold">Documento Word (.docx)</span>
          </button>

          <button
            type="button"
            onClick={() => setImportMode('drive')}
            className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1.5 ${
              importMode === 'drive'
                ? 'bg-emerald-400/10 border-emerald-400 text-emerald-300'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <Globe className="w-5 h-5" />
            <span className="text-xs font-bold">Google Drive / Enlace Web</span>
          </button>
        </div>

        {/* Content depending on source */}
        <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 mb-5">
          {importMode === 'excel' && (
            <div className="text-center py-4">
              <label className="cursor-pointer inline-flex flex-col items-center justify-center border-2 border-dashed border-slate-700 hover:border-amber-400 rounded-2xl p-6 w-full transition bg-slate-900/40">
                <Upload className="w-8 h-8 text-amber-400 mb-2" />
                <span className="text-sm font-bold text-white">
                  Haz clic para seleccionar tu archivo Excel o CSV
                </span>
                <span className="text-xs text-slate-500 mt-1">
                  Formatos admitidos: .xlsx, .xls, .csv
                </span>
                <input
                  type="file"
                  accept=".xlsx, .xls, .csv"
                  onChange={handleExcelUpload}
                  className="hidden"
                />
              </label>

              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={downloadExcelTemplate}
                  className="inline-flex items-center gap-1.5 text-xs text-amber-400 hover:text-amber-300 font-semibold transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Descargar Plantilla Oficial en Excel (.xlsx)</span>
                </button>
              </div>
            </div>
          )}

          {importMode === 'word' && (
            <div className="text-center py-4">
              <label className="cursor-pointer inline-flex flex-col items-center justify-center border-2 border-dashed border-slate-700 hover:border-blue-400 rounded-2xl p-6 w-full transition bg-slate-900/40">
                <FileText className="w-8 h-8 text-blue-400 mb-2" />
                <span className="text-sm font-bold text-white">
                  Selecciona el archivo de Word (.docx)
                </span>
                <span className="text-xs text-slate-500 mt-1">
                  Extrae automáticamente tablas y listas de bailarines y escuelas
                </span>
                <input
                  type="file"
                  accept=".docx"
                  onChange={handleWordUpload}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {importMode === 'drive' && (
            <div className="space-y-3">
              <label className="text-xs font-semibold text-slate-300 block">
                Pega el enlace compartido de Google Sheets / Google Drive o copia y pega las filas de la planilla:
              </label>
              <textarea
                rows={4}
                value={driveUrlOrText}
                onChange={(e) => setDriveUrlOrText(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/... o copia y pega las columnas de nombres, categorías y dorsales..."
                className="w-full p-3 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 font-mono focus:outline-hidden focus:border-amber-400"
              />
              <button
                type="button"
                onClick={handleDriveParse}
                disabled={!driveUrlOrText.trim() || isLoading}
                className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition disabled:opacity-40"
              >
                Analizar datos de Google Drive
              </button>
            </div>
          )}
        </div>

        {/* Status Message */}
        {statusMessage && (
          <div
            className={`p-3 rounded-xl mb-4 text-xs flex items-center gap-2 ${
              statusMessage.type === 'success'
                ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800'
                : 'bg-rose-950/60 text-rose-300 border border-rose-800'
            }`}
          >
            {statusMessage.type === 'success' ? (
              <CheckCircle className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {/* Preview Table of Detected Dancers */}
        {parsedRows.length > 0 && (
          <div className="mb-6">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                Vista Previa de Registros Detectados ({parsedRows.length})
              </span>
              <span className="text-[11px] text-amber-400 font-medium">
                * Las categorías o modalidades no existentes serán creadas automáticamente
              </span>
            </div>

            <div className="max-h-60 overflow-y-auto border border-slate-800 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 sticky top-0 border-b border-slate-800">
                  <tr>
                    <th className="p-2.5">Dorsal</th>
                    <th className="p-2.5">Nombre / Artista</th>
                    <th className="p-2.5">Categoría</th>
                    <th className="p-2.5">Modalidad</th>
                    <th className="p-2.5">Academia / País</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {parsedRows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-800/40">
                      <td className="p-2.5 font-mono text-amber-400 font-bold">
                        #{row.bibNumber}
                      </td>
                      <td className="p-2.5 font-semibold text-white">{row.name}</td>
                      <td className="p-2.5 text-slate-300">{row.category}</td>
                      <td className="p-2.5 text-slate-300">{row.modality}</td>
                      <td className="p-2.5 text-slate-400">{row.studio || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Modal Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs transition"
          >
            Cancelar
          </button>

          <button
            type="button"
            disabled={parsedRows.length === 0 || isLoading}
            onClick={handleCommitImport}
            className="px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shadow-md transition disabled:opacity-40 flex items-center gap-2"
          >
            <CheckCircle className="w-4 h-4" />
            <span>
              {isLoading
                ? 'Importando...'
                : `Confirmar e Importar ${parsedRows.length} Artistas`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
