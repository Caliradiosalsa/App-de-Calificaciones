import React, { useState, useMemo } from 'react';
import { ScoreSubmission, Dancer, Category, User } from '../types/scoring';
import { formatScore } from '../utils/numberParser';
import {
  AlertTriangle,
  Search,
  Filter,
  Download,
  FileSpreadsheet,
  Calendar,
  UserCheck,
  Award,
  ShieldAlert,
  ArrowUpDown,
  CheckCircle2,
  HelpCircle,
} from 'lucide-react';
import * as XLSX from 'xlsx';

interface PenaltyAuditLogProps {
  scores: ScoreSubmission[];
  dancers: Dancer[];
  categories: Category[];
  users?: User[];
}

export const PenaltyAuditLog: React.FC<PenaltyAuditLogProps> = ({
  scores,
  dancers,
  categories,
  users = [],
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedJudge, setSelectedJudge] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [filterType, setFilterType] = useState<'penalties_only' | 'all_scores' | 'severe'>('penalties_only');
  const [sortBy, setSortBy] = useState<'timestamp_desc' | 'penalty_desc' | 'dancer_asc'>('timestamp_desc');

  // Build unified log entries
  const logEntries = useMemo(() => {
    return scores.map((s) => {
      const dancer = dancers.find((d) => d.id === s.dancerId);
      const category = categories.find((c) => c.id === dancer?.categoryId);
      const modality = category?.modalities.find((m) => m.id === dancer?.modalityId);
      const judgeUser = users.find((u) => u.id === s.judgeId);

      const penaltyVal = typeof s.penalty === 'number' ? s.penalty : 0;
      const isAbsent = s.didNotShow || dancer?.didNotShow;

      return {
        id: s.id,
        timestamp: s.timestamp ? new Date(s.timestamp) : new Date(),
        rawTimestamp: s.timestamp,
        judgeId: s.judgeId,
        judgeName: s.judgeName || judgeUser?.name || 'Juez no especificado',
        dancerId: s.dancerId,
        dancerName: dancer?.name || 'Bailarín no encontrado',
        bibNumber: dancer?.bibNumber || '',
        studioOrCountry: dancer?.studioOrCountry || 'Independiente',
        categoryName: category?.name || 'Sin Categoría',
        modalityName: modality?.name || 'Sin Modalidad',
        totalCriteria: s.totalCriteria,
        penalty: penaltyVal,
        penaltyReason: s.penaltyReason || (penaltyVal > 0 ? 'Falta técnica reglamentaria' : '-'),
        finalScore: s.finalScore,
        isAbsent,
      };
    });
  }, [scores, dancers, categories, users]);

  // Unique judges list for dropdown
  const uniqueJudges = useMemo(() => {
    const map = new Map<string, string>();
    logEntries.forEach((e) => {
      if (e.judgeId && e.judgeName) {
        map.set(e.judgeId, e.judgeName);
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [logEntries]);

  // Compute metrics
  const metrics = useMemo(() => {
    const penaltiesOnly = logEntries.filter((e) => e.penalty > 0 && !e.isAbsent);
    const totalDeductionsSum = penaltiesOnly.reduce((acc, curr) => acc + curr.penalty, 0);
    const avgDeduction = penaltiesOnly.length > 0 ? totalDeductionsSum / penaltiesOnly.length : 0;

    // Judge with most penalties
    const judgeCounts: Record<string, { name: string; count: number; totalSum: number }> = {};
    penaltiesOnly.forEach((e) => {
      if (!judgeCounts[e.judgeId]) {
        judgeCounts[e.judgeId] = { name: e.judgeName, count: 0, totalSum: 0 };
      }
      judgeCounts[e.judgeId].count += 1;
      judgeCounts[e.judgeId].totalSum += e.penalty;
    });

    let topJudge = { name: 'Ninguno', count: 0, totalSum: 0 };
    Object.values(judgeCounts).forEach((j) => {
      if (j.count > topJudge.count) {
        topJudge = j;
      }
    });

    return {
      totalPenaltiesCount: penaltiesOnly.length,
      totalDeductionsSum: Math.round(totalDeductionsSum * 100) / 100,
      avgDeduction: Math.round(avgDeduction * 100) / 100,
      topJudge,
    };
  }, [logEntries]);

  // Filtered entries
  const filteredEntries = useMemo(() => {
    return logEntries
      .filter((e) => {
        // Filter type
        if (filterType === 'penalties_only') {
          return e.penalty > 0 && !e.isAbsent;
        }
        if (filterType === 'severe') {
          return e.penalty >= 1.0 && !e.isAbsent;
        }
        return true; // all_scores
      })
      .filter((e) => {
        // Judge filter
        if (selectedJudge !== 'all' && e.judgeId !== selectedJudge) {
          return false;
        }
        // Category filter
        if (selectedCategory !== 'all' && e.categoryName !== selectedCategory) {
          return false;
        }
        // Search term
        if (!searchTerm.trim()) return true;
        const q = searchTerm.toLowerCase();
        return (
          e.dancerName.toLowerCase().includes(q) ||
          e.studioOrCountry.toLowerCase().includes(q) ||
          e.judgeName.toLowerCase().includes(q) ||
          e.penaltyReason.toLowerCase().includes(q) ||
          e.bibNumber.includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'timestamp_desc') {
          return b.timestamp.getTime() - a.timestamp.getTime();
        }
        if (sortBy === 'penalty_desc') {
          return b.penalty - a.penalty;
        }
        if (sortBy === 'dancer_asc') {
          return a.dancerName.localeCompare(b.dancerName);
        }
        return 0;
      });
  }, [logEntries, filterType, selectedJudge, selectedCategory, searchTerm, sortBy]);

  // Export to Excel
  const handleExportExcel = () => {
    const rows = filteredEntries.map((e) => ({
      'ID Calificación': e.id,
      'Fecha y Hora': e.timestamp.toLocaleString(),
      'Juez Evaluador': e.judgeName,
      'Participante / Artista': e.dancerName,
      'Dorsal': e.bibNumber || 'N/A',
      'Academia / Escuela': e.studioOrCountry,
      'Categoría': e.categoryName,
      'Modalidad': e.modalityName,
      'Promedio Criterios Base': formatScore(e.totalCriteria),
      'Penalización Aplicada': e.penalty > 0 ? `-${formatScore(e.penalty)}` : '0.00',
      'Motivo de Falta / Infracción': e.penaltyReason,
      'Puntaje Neto Resultante': formatScore(e.finalScore),
      'Estado': e.isAbsent ? 'No se presentó' : 'Calificado',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Log de Penalizaciones');
    XLSX.writeFile(
      wb,
      `Auditoria_Penalizaciones_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  // Export to CSV
  const handleExportCSV = () => {
    const headers = [
      'Fecha y Hora',
      'Juez Evaluador',
      'Participante',
      'Dorsal',
      'Escuela / Academia',
      'Categoría',
      'Modalidad',
      'Base Criterios',
      'Deducción',
      'Motivo Infracción',
      'Puntaje Neto',
    ];

    const rows = filteredEntries.map((e) => [
      e.timestamp.toLocaleString(),
      e.judgeName,
      e.dancerName,
      e.bibNumber || '',
      e.studioOrCountry,
      e.categoryName,
      e.modalityName,
      formatScore(e.totalCriteria),
      e.penalty > 0 ? `-${formatScore(e.penalty)}` : '0.00',
      e.penaltyReason,
      formatScore(e.finalScore),
    ]);

    const escapeCsv = (str: string) => {
      if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes(';')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csvContent =
      '\uFEFF' +
      [
        headers.map(escapeCsv).join(';'),
        ...rows.map((row) => row.map(escapeCsv).join(';')),
      ].join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Log_Penalizaciones_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner / Transparency Header */}
      <div className="p-4 sm:p-5 rounded-3xl bg-slate-900 border border-slate-800 shadow-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-400/10 border border-amber-400/30 flex items-center justify-center text-amber-400 shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-black text-white tracking-tight flex items-center gap-2">
              <span>Auditoría y Log de Penalizaciones</span>
              <span className="px-2 py-0.5 rounded-full bg-rose-950/70 text-rose-300 border border-rose-800/80 text-[10px] font-bold">
                Exclusivo Admin & SuperAdmin
              </span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Transparencia total de cada descuento: qué juez aplicó la falta, a qué artista y el monto exacto
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={handleExportExcel}
            className="flex-1 sm:flex-none px-3.5 py-2 rounded-xl bg-emerald-950/60 hover:bg-emerald-900 text-emerald-300 border border-emerald-800 text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 shadow-sm"
            title="Exportar tabla completa a Excel"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            <span>Excel</span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            className="flex-1 sm:flex-none px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 shadow-sm"
            title="Exportar a CSV compatible"
          >
            <Download className="w-4 h-4 text-amber-400" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
            Penalizaciones Aplicadas
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-amber-400 font-mono">
              {metrics.totalPenaltiesCount}
            </span>
            <span className="text-xs text-slate-500 font-medium">infracciones</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
            Puntos Totales Deducidos
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-rose-400 font-mono">
              -{formatScore(metrics.totalDeductionsSum)}
            </span>
            <span className="text-xs text-slate-500 font-medium">pts descontados</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
            Deducción Promedio
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-white font-mono">
              -{formatScore(metrics.avgDeduction)}
            </span>
            <span className="text-xs text-slate-500 font-medium">pts / infracción</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
            Juez con más Deducciones
          </span>
          <div className="truncate">
            <span className="text-sm font-bold text-amber-300 block truncate">
              {metrics.topJudge.name}
            </span>
            <span className="text-xs text-slate-400 font-mono">
              {metrics.topJudge.count} faltas (-{formatScore(metrics.topJudge.totalSum)} pts)
            </span>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar por artista, escuela, juez o motivo de penalización..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-amber-400"
            />
          </div>

          {/* Judge Filter */}
          <div className="flex items-center gap-2">
            <select
              value={selectedJudge}
              onChange={(e) => setSelectedJudge(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-hidden focus:border-amber-400 font-medium"
            >
              <option value="all">Todos los Jueces ({uniqueJudges.length})</option>
              {uniqueJudges.map((j) => (
                <option key={j.id} value={j.id}>
                  Juez: {j.name}
                </option>
              ))}
            </select>

            {/* Category Filter */}
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-hidden focus:border-amber-400 font-medium"
            >
              <option value="all">Todas las Categorías</option>
              {categories.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>

            {/* Sort order */}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-hidden focus:border-amber-400 font-medium"
            >
              <option value="timestamp_desc">Más recientes primero</option>
              <option value="penalty_desc">Mayor descuento primero</option>
              <option value="dancer_asc">Bailarín (A-Z)</option>
            </select>
          </div>
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-2 pt-1 border-t border-slate-800/60 overflow-x-auto text-xs">
          <span className="text-slate-500 font-medium text-[11px] flex items-center gap-1 shrink-0">
            <Filter className="w-3 h-3" />
            <span>Mostrar:</span>
          </span>

          <button
            type="button"
            onClick={() => setFilterType('penalties_only')}
            className={`px-3 py-1 rounded-xl font-bold transition whitespace-nowrap ${
              filterType === 'penalties_only'
                ? 'bg-amber-400 text-slate-950'
                : 'bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            Solo con Penalizaciones ({metrics.totalPenaltiesCount})
          </button>

          <button
            type="button"
            onClick={() => setFilterType('severe')}
            className={`px-3 py-1 rounded-xl font-bold transition whitespace-nowrap ${
              filterType === 'severe'
                ? 'bg-rose-500 text-white'
                : 'bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            Faltas Severas (&ge; 1.00 pts)
          </button>

          <button
            type="button"
            onClick={() => setFilterType('all_scores')}
            className={`px-3 py-1 rounded-xl font-bold transition whitespace-nowrap ${
              filterType === 'all_scores'
                ? 'bg-slate-700 text-white'
                : 'bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            Todas las Evaluaciones ({logEntries.length})
          </button>

          <div className="ml-auto text-[11px] text-slate-500 font-mono">
            {filteredEntries.length} registros encontrados
          </div>
        </div>
      </div>

      {/* Main Table */}
      <div className="overflow-x-auto border border-slate-800 rounded-3xl bg-slate-900 shadow-xl">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="bg-slate-950 border-b border-slate-800 text-[11px] text-slate-400 font-semibold uppercase tracking-wider">
            <tr>
              <th className="py-3 px-4">Fecha / Hora</th>
              <th className="py-3 px-4">Juez Evaluador</th>
              <th className="py-3 px-4">Bailarín o Grupo / Escuela</th>
              <th className="py-3 px-4">Categoría y Modalidad</th>
              <th className="py-3 px-4 text-center">Nota Base</th>
              <th className="py-3 px-4 text-center">Deducción Aplicada</th>
              <th className="py-3 px-4">Motivo / Causa de la Falta</th>
              <th className="py-3 px-4 text-right">Nota Neta Final</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {filteredEntries.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-12 text-center text-slate-500">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <CheckCircle2 className="w-8 h-8 text-emerald-400/40" />
                    <p className="text-sm font-semibold text-slate-400">
                      No se encontraron penalizaciones con los filtros actuales
                    </p>
                    <p className="text-xs text-slate-600">
                      Las penalizaciones aplicadas por cualquier juez aparecerán registradas aquí automáticamente.
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              filteredEntries.map((entry) => (
                <tr
                  key={entry.id}
                  className="hover:bg-slate-850/60 transition group"
                >
                  {/* Timestamp */}
                  <td className="py-3.5 px-4 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-500" />
                      <span>{entry.timestamp.toLocaleDateString()}</span>
                      <span className="text-slate-600">{entry.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                    </div>
                  </td>

                  {/* Judge Name */}
                  <td className="py-3.5 px-4 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-lg bg-purple-950 border border-purple-800/80 text-purple-300 font-black text-[10px] flex items-center justify-center">
                        J
                      </div>
                      <span className="font-bold text-white text-xs">
                        {entry.judgeName}
                      </span>
                    </div>
                  </td>

                  {/* Dancer & School */}
                  <td className="py-3.5 px-4">
                    <div className="font-bold text-white text-xs">
                      {entry.dancerName}
                    </div>
                    <div className="text-[11px] text-amber-400 font-medium">
                      {entry.studioOrCountry}
                    </div>
                  </td>

                  {/* Category & Modality */}
                  <td className="py-3.5 px-4 whitespace-nowrap text-slate-300">
                    <div className="text-xs font-semibold">{entry.categoryName}</div>
                    <div className="text-[11px] text-slate-500">{entry.modalityName}</div>
                  </td>

                  {/* Base Criteria Average */}
                  <td className="py-3.5 px-4 text-center font-mono text-slate-300">
                    {formatScore(entry.totalCriteria)}
                  </td>

                  {/* Applied Penalty Badge */}
                  <td className="py-3.5 px-4 text-center whitespace-nowrap">
                    {entry.penalty > 0 ? (
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono font-bold text-xs shadow-xs ${
                        entry.penalty >= 1.0
                          ? 'bg-rose-950 text-rose-300 border border-rose-700 font-black'
                          : 'bg-amber-950 text-amber-300 border border-amber-700'
                      }`}>
                        <AlertTriangle className="w-3 h-3" />
                        <span>-{formatScore(entry.penalty)} pts</span>
                      </span>
                    ) : (
                      <span className="text-slate-600 font-mono text-xs">0.00</span>
                    )}
                  </td>

                  {/* Penalty Reason */}
                  <td className="py-3.5 px-4">
                    {entry.penalty > 0 ? (
                      <span className="text-xs font-semibold text-rose-200/90 bg-rose-950/30 px-2 py-0.5 rounded-lg border border-rose-900/40 inline-block max-w-xs truncate">
                        {entry.penaltyReason}
                      </span>
                    ) : (
                      <span className="text-slate-600 text-xs italic">Sin faltas</span>
                    )}
                  </td>

                  {/* Final Net Score */}
                  <td className="py-3.5 px-4 text-right font-mono font-black text-sm whitespace-nowrap">
                    <span className={entry.penalty > 0 ? 'text-amber-300' : 'text-white'}>
                      {formatScore(entry.finalScore)}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Footer Note */}
      <div className="p-3 rounded-2xl bg-slate-900/60 border border-slate-800 text-[11px] text-slate-500 flex items-center justify-between">
        <span>
          ℹ️ Este registro es inmutable para los jueces y audita todas las reducciones para resolución de empates, actas del jurado y apelaciones.
        </span>
        <span className="font-mono text-slate-400">
          Total registros: {filteredEntries.length}
        </span>
      </div>
    </div>
  );
};
