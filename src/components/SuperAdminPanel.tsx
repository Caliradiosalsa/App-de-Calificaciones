import React, { useState } from 'react';
import {
  User,
  ScoreSubmission,
  Dancer,
  Category,
  AppDatabaseState,
} from '../types/scoring';
import { formatScore } from '../utils/numberParser';
import {
  Shield,
  Key,
  Database,
  Trash2,
  Edit2,
  Download,
  Upload,
  AlertTriangle,
  RotateCcw,
  Check,
  X,
  FileSpreadsheet,
  ShieldAlert,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { PenaltyAuditLog } from './PenaltyAuditLog';

interface SuperAdminPanelProps {
  users: User[];
  scores: ScoreSubmission[];
  dancers: Dancer[];
  categories: Category[];
  fullDatabaseState: AppDatabaseState;
  onUpdateUsers: (users: User[]) => Promise<void>;
  onUpdateScore: (scoreId: string, updates: Partial<ScoreSubmission>) => Promise<void>;
  onDeleteScore: (scoreId: string) => Promise<void>;
  onResetDatabase: (options: { keepConfig?: boolean }) => Promise<void>;
  onRestoreBackup: (state: AppDatabaseState) => Promise<void>;
}

export const SuperAdminPanel: React.FC<SuperAdminPanelProps> = ({
  users,
  scores,
  dancers,
  categories,
  fullDatabaseState,
  onUpdateUsers,
  onUpdateScore,
  onDeleteScore,
  onResetDatabase,
  onRestoreBackup,
}) => {
  const [subTab, setSubTab] = useState<'judges' | 'scores' | 'penalties' | 'database'>('judges');

  // Edit user state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserUsername, setEditUserUsername] = useState('');
  const [editUserPassword, setEditUserPassword] = useState('');

  // Edit score state
  const [editingScoreId, setEditingScoreId] = useState<string | null>(null);
  const [editScoreFinal, setEditScoreFinal] = useState<string>('');
  const [editScorePenalty, setEditScorePenalty] = useState<string>('');
  const [editScorePenaltyReason, setEditScorePenaltyReason] = useState<string>('');

  // Handle User Edit
  const handleStartEditUser = (user: User) => {
    setEditingUserId(user.id);
    setEditUserName(user.name);
    setEditUserUsername(user.username);
    setEditUserPassword(user.password || '');
  };

  const handleSaveUser = async (userId: string) => {
    if (!editUserName.trim() || !editUserUsername.trim()) return;
    const updated = users.map((u) => {
      if (u.id === userId) {
        return {
          ...u,
          name: editUserName.trim(),
          username: editUserUsername.trim(),
          password: editUserPassword.trim() || u.password,
        };
      }
      return u;
    });
    await onUpdateUsers(updated);
    setEditingUserId(null);
  };

  // Handle Score Override
  const handleStartEditScore = (score: ScoreSubmission) => {
    setEditingScoreId(score.id);
    setEditScoreFinal(formatScore(score.finalScore));
    setEditScorePenalty(formatScore(score.penalty));
    setEditScorePenaltyReason(score.penaltyReason || '');
  };

  const handleSaveScore = async (scoreId: string) => {
    const finalVal = parseFloat(editScoreFinal.replace(/,/g, '.'));
    const penVal = parseFloat(editScorePenalty.replace(/,/g, '.'));
    if (isNaN(finalVal) || isNaN(penVal)) return;

    await onUpdateScore(scoreId, {
      finalScore: Math.round(finalVal * 100) / 100,
      penalty: Math.round(penVal * 100) / 100,
      penaltyReason: editScorePenaltyReason.trim() || undefined,
    });
    setEditingScoreId(null);
  };

  // Export full DB backup as JSON
  const handleExportJsonBackup = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(fullDatabaseState, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `DanzaJuez_Respaldo_Completo_${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  // Export final results table and rankings to a downloadable CSV
  const handleExportFinalResultsCSV = () => {
    const headers = [
      'Posición',
      'Dorsal',
      'Artista / Grupo',
      'Categoría',
      'Modalidad',
      'Academia / Procedencia',
      'Jueces que Evaluaron',
      'Promedio Criterios Base',
      'Total Deducciones',
      'Puntaje Neto Final (Escala 5.00 - 10.00)',
      'Sumatoria Total Puntos',
      'Detalle por Juez (Puntaje y Penalización)',
    ];

    const rows: string[][] = [];

    categories.forEach((cat) => {
      cat.modalities.forEach((mod) => {
        const modDancers = dancers.filter(
          (d) => d.categoryId === cat.id && d.modalityId === mod.id
        );
        if (modDancers.length === 0) return;

        const results = modDancers.map((dancer) => {
          const dancerScores = scores.filter((s) => s.dancerId === dancer.id);
          const judgeCount = dancerScores.length;
          const isAbsent = dancer.didNotShow || dancerScores.some((s) => s.didNotShow);

          const criteriaSum = dancerScores.reduce((acc, s) => {
            const val = s.totalCriteria > 10 ? Math.round((s.totalCriteria / 10) * 100) / 100 : s.totalCriteria;
            return acc + val;
          }, 0);
          const penaltySum = dancerScores.reduce((acc, s) => acc + s.penalty, 0);

          // Net average strictly clamped on 5.00 - 10.00 scale
          const finalNet = isAbsent
            ? 0
            : judgeCount > 0
            ? Math.min(10.0, Math.max(5.0, Math.round(((criteriaSum - penaltySum) / judgeCount) * 100) / 100))
            : 0;

          const totalAccumulatedNet = isAbsent ? 0 : Math.max(0, Math.round((criteriaSum - penaltySum) * 100) / 100);

          const judgeBreakdown = dancerScores
            .map((s) => {
              const crit = s.totalCriteria > 10 ? Math.round((s.totalCriteria / 10) * 100) / 100 : s.totalCriteria;
              const net = s.finalScore > 10 ? Math.max(0, Math.round((crit - s.penalty) * 100) / 100) : s.finalScore;
              return `${s.judgeName}: ${formatScore(net)}${s.penalty > 0 ? ` (-${formatScore(s.penalty)} pts: ${s.penaltyReason || 'Falta'})` : ''}`;
            })
            .join(' | ');

          return {
            dancer,
            catName: cat.name,
            modName: mod.name,
            judgeCount,
            criteriaBaseAvg: isAbsent ? 0 : judgeCount > 0 ? Math.round((criteriaSum / judgeCount) * 100) / 100 : 0,
            penaltySum: Math.round(penaltySum * 100) / 100,
            finalNet: isAbsent ? 0 : finalNet,
            totalAccumulatedNet: isAbsent ? 0 : totalAccumulatedNet,
            judgeBreakdown: isAbsent ? 'No se presentó (0 pts)' : (judgeBreakdown || 'Sin evaluaciones registradas'),
            isAbsent,
          };
        });

        // Sort: absent at the end, then descending by final net score
        results.sort((a, b) => {
          if (a.isAbsent && !b.isAbsent) return 1;
          if (!a.isAbsent && b.isAbsent) return -1;
          return b.finalNet - a.finalNet;
        });

        let currentRank = 1;
        results.forEach((r) => {
          let posText = `Puesto ${currentRank}`;
          if (r.isAbsent) {
            posText = 'Artista o Grupo no se presentó';
          } else {
            if (currentRank === 1) posText = '1° Lugar (Oro - Podio)';
            else if (currentRank === 2) posText = '2° Lugar (Plata - Podio)';
            else if (currentRank === 3) posText = '3° Lugar (Bronce - Podio)';
            else if (currentRank <= 10) posText = `${currentRank}° Lugar (Reconocimiento de Honor)`;
            currentRank++;
          }

          rows.push([
            posText,
            r.dancer.bibNumber,
            r.dancer.name,
            r.catName,
            r.modName,
            r.dancer.studioOrCountry || 'Independiente',
            r.judgeCount.toString(),
            formatScore(r.criteriaBaseAvg),
            formatScore(r.penaltySum),
            formatScore(r.finalNet),
            formatScore(r.totalAccumulatedNet),
            r.judgeBreakdown,
          ]);
        });
      });
    });

    const escapeCsv = (str: string) => {
      if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes(';')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    // Use semicolon delimiter and UTF-8 BOM for full Excel/Sheets compatibility
    const csvContent = '\uFEFF' + [
      headers.map(escapeCsv).join(';'),
      ...rows.map((row) => row.map(escapeCsv).join(';')),
    ].join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Informe_Resultados_Finales_Danza_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  // Export raw score submissions log to CSV
  const handleExportScoresCSV = () => {
    const headers = [
      'ID Calificación',
      'Fecha y Hora',
      'Juez Evaluador',
      'Dorsal',
      'Artista / Bailarín',
      'Categoría',
      'Modalidad',
      'Total Criterios',
      'Penalización',
      'Motivo de Falta',
      'Puntaje Neto Final',
    ];

    const rows = scores.map((s) => {
      const dancer = dancers.find((d) => d.id === s.dancerId);
      const cat = categories.find((c) => c.id === dancer?.categoryId);
      const mod = cat?.modalities.find((m) => m.id === dancer?.modalityId);

      return [
        s.id,
        new Date(s.timestamp).toLocaleString(),
        s.judgeName,
        dancer?.bibNumber || '',
        dancer?.name || '',
        cat?.name || '',
        mod?.name || '',
        formatScore(s.totalCriteria),
        formatScore(s.penalty),
        s.penaltyReason || '',
        formatScore(s.finalScore),
      ];
    });

    const escapeCsv = (str: string) => {
      if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes(';')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csvContent = '\uFEFF' + [
      headers.map(escapeCsv).join(';'),
      ...rows.map((row) => row.map(escapeCsv).join(';')),
    ].join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Auditoria_Puntajes_Danza_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  // Export all scores to master Excel
  const handleExportMasterExcel = () => {
    const masterData = scores.map((s) => {
      const dancer = dancers.find((d) => d.id === s.dancerId);
      const cat = categories.find((c) => c.id === dancer?.categoryId);
      const mod = cat?.modalities.find((m) => m.id === dancer?.modalityId);

      return {
        'ID Calificación': s.id,
        Fecha: new Date(s.timestamp).toLocaleString(),
        Juez: s.judgeName,
        Dorsal: dancer?.bibNumber || '',
        Bailarín: dancer?.name || '',
        Categoría: cat?.name || '',
        Modalidad: mod?.name || '',
        'Total Criterios': s.totalCriteria,
        'Penalización / Deducción': s.penalty,
        'Motivo Falta': s.penaltyReason || '',
        'Nota Neta Final': s.finalScore,
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(masterData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Todas_Las_Calificaciones');
    XLSX.writeFile(workbook, `Planilla_Maestra_Calificaciones_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // Restore JSON backup
  const handleImportJsonBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (parsed && Array.isArray(parsed.categories) && Array.isArray(parsed.users)) {
          if (confirm('¿Restaurar esta copia de seguridad? Se reemplazarán los datos actuales.')) {
            await onRestoreBackup(parsed);
            alert('¡Copia de seguridad restaurada con éxito!');
          }
        } else {
          alert('El archivo no tiene el formato de respaldo de DanzaJuez.');
        }
      } catch {
        alert('Error al leer el archivo JSON.');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-4 py-6 pb-24 max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2">
            <Shield className="w-6 h-6 text-purple-400" />
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Consola del Superadministrador
            </h1>
          </div>
          <p className="text-xs text-purple-300/80 mt-1">
            Control absoluto: claves de los 10 jueces, corrección de notas, auditoría y base de datos completa
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleExportFinalResultsCSV}
            className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 shadow-md transition active:scale-95"
            title="Exportar informe de resultados finales a CSV"
          >
            <Download className="w-4 h-4" />
            <span>Exportar Resultados (CSV)</span>
          </button>

          <button
            onClick={handleExportMasterExcel}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 border border-slate-700 transition"
            title="Exportar planilla maestra a Excel"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            <span>Excel Maestro</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800 pb-3 mb-6">
        <button
          onClick={() => setSubTab('judges')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
            subTab === 'judges'
              ? 'bg-purple-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Key className="w-4 h-4" />
          <span>Credenciales de los 10 Jueces & Admins</span>
        </button>

        <button
          onClick={() => setSubTab('scores')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
            subTab === 'scores'
              ? 'bg-purple-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Edit2 className="w-4 h-4" />
          <span>Auditoría & Anulación ({scores.length})</span>
        </button>

        <button
          onClick={() => setSubTab('penalties')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
            subTab === 'penalties'
              ? 'bg-purple-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <ShieldAlert className="w-4 h-4" />
          <span>Log de Penalizaciones ({scores.filter((s) => s.penalty > 0).length})</span>
        </button>

        <button
          onClick={() => setSubTab('database')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
            subTab === 'database'
              ? 'bg-purple-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Database className="w-4 h-4" />
          <span>Base de Datos & Reseteos</span>
        </button>
      </div>

      {/* Subtab: Judges credentials */}
      {subTab === 'judges' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-purple-950/20 border border-purple-500/30 text-xs text-purple-200">
            Aquí puedes editar el nombre de cada juez, su nombre de usuario de inicio de sesión y su contraseña.
            Cada uno de los 10 jueces debe tener su acceso independiente.
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-2xl bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="p-3">Rol / N°</th>
                  <th className="p-3">Nombre en Pantalla</th>
                  <th className="p-3">Usuario (Login)</th>
                  <th className="p-3">Contraseña Actual</th>
                  <th className="p-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {users.map((u) => {
                  const isEditing = editingUserId === u.id;
                  const isJudge = u.role === 'judge';

                  return (
                    <tr key={u.id} className="hover:bg-slate-850">
                      <td className="p-3 font-mono font-bold text-amber-400">
                        {isJudge ? `JUEZ #${u.judgeIndex}` : u.role.toUpperCase()}
                      </td>

                      <td className="p-3">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editUserName}
                            onChange={(e) => setEditUserName(e.target.value)}
                            className="px-2.5 py-1 bg-slate-950 border border-purple-400 rounded-lg text-xs text-white"
                          />
                        ) : (
                          <span className="font-semibold text-white">{u.name}</span>
                        )}
                      </td>

                      <td className="p-3 font-mono text-slate-300">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editUserUsername}
                            onChange={(e) => setEditUserUsername(e.target.value)}
                            className="px-2.5 py-1 bg-slate-950 border border-purple-400 rounded-lg text-xs text-white font-mono"
                          />
                        ) : (
                          u.username
                        )}
                      </td>

                      <td className="p-3 font-mono text-amber-400">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editUserPassword}
                            onChange={(e) => setEditUserPassword(e.target.value)}
                            className="px-2.5 py-1 bg-slate-950 border border-purple-400 rounded-lg text-xs text-amber-300 font-mono"
                          />
                        ) : (
                          u.password || '••••••'
                        )}
                      </td>

                      <td className="p-3 text-right">
                        {isEditing ? (
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => handleSaveUser(u.id)}
                              className="p-1 rounded-md bg-emerald-500 text-slate-950"
                              title="Guardar"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => setEditingUserId(null)}
                              className="p-1 rounded-md bg-slate-800 text-slate-300"
                              title="Cancelar"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => handleStartEditUser(u)}
                            className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-purple-300 text-xs font-semibold"
                          >
                            Editar
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Subtab: Scores Audit & Override */}
      {subTab === 'scores' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div>
              <span className="text-slate-300 font-semibold block">
                Total de evaluaciones emitidas por los jueces: <strong className="text-white">{scores.length}</strong>
              </span>
              <span className="text-amber-400 text-[11px]">
                * Como Superadministrador puedes corregir o anular cualquier nota errónea.
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleExportFinalResultsCSV}
                className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-sm transition active:scale-95"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Resultados Finales (CSV)</span>
              </button>
              <button
                onClick={handleExportScoresCSV}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs flex items-center gap-1.5 transition"
              >
                <Download className="w-3.5 h-3.5 text-purple-400" />
                <span>Auditoría de Notas (CSV)</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-2xl bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="p-3">Juez</th>
                  <th className="p-3">Dorsal / Artista</th>
                  <th className="p-3">Sumatoria Criterios</th>
                  <th className="p-3">Penalización</th>
                  <th className="p-3">Nota Neta Final</th>
                  <th className="p-3">Fecha/Hora</th>
                  <th className="p-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {scores.map((s) => {
                  const dancer = dancers.find((d) => d.id === s.dancerId);
                  const isEditing = editingScoreId === s.id;

                  return (
                    <tr key={s.id} className="hover:bg-slate-850">
                      <td className="p-3 font-semibold text-amber-400">{s.judgeName}</td>
                      <td className="p-3 text-white">
                        #{dancer?.bibNumber} {dancer?.name}
                      </td>
                      <td className="p-3 font-mono text-slate-300">
                        {formatScore(s.totalCriteria)}
                      </td>
                      <td className="p-3 font-mono text-rose-400">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editScorePenalty}
                            onChange={(e) => setEditScorePenalty(e.target.value)}
                            className="w-16 px-1.5 py-0.5 bg-slate-950 border border-amber-400 rounded-md font-mono text-xs text-white"
                          />
                        ) : (
                          s.penalty > 0 ? `-${formatScore(s.penalty)}` : '0.00'
                        )}
                      </td>
                      <td className="p-3 font-mono font-bold text-white">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editScoreFinal}
                            onChange={(e) => setEditScoreFinal(e.target.value)}
                            className="w-16 px-1.5 py-0.5 bg-slate-950 border border-amber-400 rounded-md font-mono text-xs text-amber-400 font-bold"
                          />
                        ) : (
                          formatScore(s.finalScore)
                        )}
                      </td>
                      <td className="p-3 text-[11px] text-slate-500 font-mono">
                        {new Date(s.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="p-3 text-right">
                        {isEditing ? (
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => handleSaveScore(s.id)}
                              className="p-1 rounded-md bg-emerald-500 text-slate-950"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setEditingScoreId(null)}
                              className="p-1 rounded-md bg-slate-800 text-slate-300"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => handleStartEditScore(s)}
                              className="p-1 text-slate-400 hover:text-amber-400"
                              title="Corregir puntuación"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => {
                                if (confirm('¿Eliminar esta puntuación?')) onDeleteScore(s.id);
                              }}
                              className="p-1 text-slate-500 hover:text-rose-400"
                              title="Eliminar puntuación"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Subtab: Penalties Audit Log */}
      {subTab === 'penalties' && (
        <PenaltyAuditLog
          scores={scores}
          dancers={dancers}
          categories={categories}
          users={users}
        />
      )}

      {/* Subtab: Database & Backups */}
      {subTab === 'database' && (
        <div className="space-y-6">
          {/* Official Competition Reports (CSV & Excel) */}
          <div className="p-5 rounded-3xl bg-slate-900 border border-slate-800">
            <div className="flex items-center gap-2 mb-1">
              <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
              <h3 className="text-base font-bold text-white">
                Informes Oficiales de Competencia (CSV & Excel)
              </h3>
            </div>
            <p className="text-xs text-slate-400 mb-4">
              Genera y descarga informes tabulares de resultados finales, clasificaciones y auditoría de notas para entregar a delegaciones, jueces o prensa.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={handleExportFinalResultsCSV}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-md transition active:scale-95"
              >
                <Download className="w-4 h-4" />
                <span>Exportar Resultados Finales (CSV)</span>
              </button>

              <button
                onClick={handleExportScoresCSV}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs flex items-center gap-2 transition"
              >
                <Download className="w-4 h-4 text-purple-400" />
                <span>Auditoría de Evaluaciones (CSV)</span>
              </button>

              <button
                onClick={handleExportMasterExcel}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-emerald-500/30 font-bold text-xs flex items-center gap-2 transition"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Planilla Maestra en Excel (.xlsx)</span>
              </button>
            </div>
          </div>

          {/* Backup card */}
          <div className="p-5 rounded-3xl bg-slate-900 border border-slate-800">
            <h3 className="text-base font-bold text-white mb-1">
              Copias de Seguridad (Backup & Restore)
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Descarga una copia completa de toda la base de datos o restaura un torneo previo.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={handleExportJsonBackup}
                className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center gap-2 transition"
              >
                <Download className="w-4 h-4" />
                <span>Exportar Copia de Seguridad JSON</span>
              </button>

              <label className="cursor-pointer px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center gap-2 transition border border-slate-700">
                <Upload className="w-4 h-4 text-purple-400" />
                <span>Restaurar Copia JSON</span>
                <input
                  type="file"
                  accept=".json"
                  onChange={handleImportJsonBackup}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Danger zone / Reset card */}
          <div className="p-5 rounded-3xl bg-rose-950/20 border border-rose-900/40">
            <div className="flex items-center gap-2 mb-2 text-rose-400">
              <AlertTriangle className="w-5 h-5" />
              <h3 className="text-base font-bold">Zona de Peligro & Reseteo del Sistema</h3>
            </div>
            <p className="text-xs text-rose-200/80 mb-5 leading-relaxed">
              Utiliza estas opciones para reiniciar el torneo. Esta acción eliminará los registros de calificaciones.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => {
                  if (confirm('¿Vaciar todas las calificaciones y votos para empezar una nueva ronda? Las categorías y bailarines se mantendrán.')) {
                    onResetDatabase({ keepConfig: true });
                  }
                }}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-rose-950 text-rose-300 border border-rose-800/60 font-bold text-xs flex items-center gap-2 transition"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Borrar Solo Calificaciones (Nuevo Torneo)</span>
              </button>

              <button
                onClick={() => {
                  if (confirm('¡PELIGRO! ¿Restablecer toda la base de datos a los valores de fábrica? Se reiniciarán categorías, bailarines y usuarios.')) {
                    onResetDatabase({ keepConfig: false });
                  }
                }}
                className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs flex items-center gap-2 transition shadow-lg shadow-rose-900/30"
              >
                <Trash2 className="w-4 h-4" />
                <span>Restablecimiento Total de Fábrica</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
