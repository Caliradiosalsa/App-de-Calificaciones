import React, { useState, useEffect } from 'react';
import {
  User,
  UserRole,
  UserUpdateResult,
  ScoreSubmission,
  Dancer,
  Category,
  AppDatabaseState,
  CompetitionSettings,
  TieResolutionRecord,
  isBibNumberEnabled,
  getEffectiveMinScore,
  getEffectiveMaxScore,
  getEffectiveMaxPenalty,
  isDancerOfficiallyAbsent,
  MAX_SUPPORTED_SCORE,
} from '../types/scoring';
import { isTieResolutionAuthoritative } from '../utils/tieResolutionApplicability';
import {
  formatScore,
  parseFlexibleDecimal,
  parsePenaltyDecimal,
  validateMaxPenaltyConfig,
} from '../utils/numberParser';
import { buildCsvContent, sanitizeFilename, getExportPositionLabel } from '../utils/exportFormatter';
import { calculateRoundResults } from '../utils/roundResults';
import { resolveRoundAdditionalMedalists } from '../utils/roundMedalScope';
import { resolveEffectiveRoundPanel } from '../services/judgePanelEngine';
import { isLegacyDefaultRound } from '../services/roundScope';
import type { Round } from '../types/domain';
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
  Copy,
  UserPlus,
  Sliders,
} from 'lucide-react';
import { loadXLSX } from '../utils/importer';
import { PenaltyAuditLog } from './PenaltyAuditLog';

interface SuperAdminPanelProps {
  users: User[];
  scores: ScoreSubmission[];
  dancers: Dancer[];
  categories: Category[];
  fullDatabaseState: AppDatabaseState;
  competition?: CompetitionSettings;
  tieResolutions?: Record<string, TieResolutionRecord>;
  onUpdateUsers: (users: (User & { newPassword?: string })[]) => Promise<UserUpdateResult | void>;
  onCreateUser?: (userData: {
    name: string;
    username: string;
    role: UserRole;
    judgeIndex?: number;
    password?: string;
  }) => Promise<{ success: boolean; user?: User; initialPassword?: string; error?: string }>;
  onUpdateScore: (scoreId: string, updates: Partial<ScoreSubmission>) => Promise<void>;
  onDeleteScore: (scoreId: string) => Promise<void>;
  onResetDatabase: (options: {
    keepConfig?: boolean;
    forceReset?: boolean;
    reason?: string;
  }) => Promise<{ forced: boolean; affectedRounds: Array<{ roundId: string; name: string; status: string }> }>;
  onRestoreBackup: (state: AppDatabaseState) => Promise<void>;
  onUpdateCompetition?: (settings: CompetitionSettings) => Promise<CompetitionSettings | void>;
  onOpenExportCenter?: () => void;
}

export const SuperAdminPanel: React.FC<SuperAdminPanelProps> = ({
  users,
  scores,
  dancers,
  categories,
  fullDatabaseState,
  competition,
  tieResolutions,
  onUpdateUsers,
  onCreateUser,
  onUpdateScore,
  onDeleteScore,
  onResetDatabase,
  onRestoreBackup,
  onUpdateCompetition,
  onOpenExportCenter,
}) => {
  const [subTab, setSubTab] = useState<'judges' | 'scores' | 'penalties' | 'database' | 'competition'>('judges');

  // One-time credential display alert (strictly in-memory, never stored in localStorage/sessionStorage)
  const [showCredentialsAlert, setShowCredentialsAlert] = useState<{
    username: string;
    initialPassword: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Create Judge form state
  const [isCreatingJudge, setIsCreatingJudge] = useState(false);
  const [newJudgeName, setNewJudgeName] = useState('');
  const [newJudgeUsername, setNewJudgeUsername] = useState('');
  const [newJudgeIndex, setNewJudgeIndex] = useState<number>(() => {
    return users.filter((u) => u.role === 'judge').length + 1;
  });
  const [newJudgePassword, setNewJudgePassword] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [isSubmittingUser, setIsSubmittingUser] = useState(false);

  // Edit user state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserUsername, setEditUserUsername] = useState('');
  const [editUserPassword, setEditUserPassword] = useState('');

  /*
   * Step 3I — F-04 (AC-3I-18): aviso del reset. El servidor puede rechazar la
   * operación con `409 reset_finality` cuando dejaría rondas oficializadas sin notas;
   * antes ese rechazo se perdía y la mesa creía que el reset había funcionado.
   */
  const [resetNotice, setResetNotice] = useState<{ tone: 'info' | 'error'; message: string } | null>(
    null
  );

  const handleResetDatabase = async (options: { keepConfig?: boolean }) => {
    setResetNotice(null);
    try {
      const result = await onResetDatabase(options);
      setResetNotice({
        tone: 'info',
        message: result.forced
          ? `Reset forzado ejecutado. Rondas oficializadas afectadas: ${result.affectedRounds.length}. Las actas anteriores quedan en el historial.`
          : 'Reset ejecutado. Se conservaron rondas, cualificaciones y resoluciones de empate.',
      });
    } catch (error: any) {
      if (error?.code === 'reset_finality') {
        const rounds = Array.isArray(error.affectedRounds) ? error.affectedRounds : [];
        const listing = rounds.map((r: any) => `• ${r.name} (${r.status})`).join('\n');
        const proceed = window.confirm(
          `El reset eliminará las calificaciones de rondas ya oficializadas:\n${listing}\n\n` +
            'Los resultados publicados quedarán sin acta reproducible. ¿Continuar de todos modos?'
        );
        if (!proceed) {
          setResetNotice({ tone: 'error', message: 'Reset cancelado. No se modificó ningún dato.' });
          return;
        }
        const reason = window.prompt(
          'Motivo formal del reset forzado (mínimo 10 caracteres). Quedará en la auditoría:'
        );
        if (!reason || reason.trim().length < 10) {
          setResetNotice({
            tone: 'error',
            message: 'Motivo insuficiente. El reset forzado exige al menos 10 caracteres.',
          });
          return;
        }
        try {
          const forced = await onResetDatabase({ ...options, forceReset: true, reason: reason.trim() });
          setResetNotice({
            tone: 'info',
            message: `Reset forzado ejecutado y auditado. Rondas oficializadas afectadas: ${forced.affectedRounds.length}.`,
          });
        } catch (forcedError: any) {
          setResetNotice({
            tone: 'error',
            message: forcedError?.message || 'No se pudo ejecutar el reset forzado.',
          });
        }
        return;
      }
      setResetNotice({
        tone: 'error',
        message: error?.message || 'No se pudo reiniciar la base de datos.',
      });
    }
  };

  // Edit score state
  const [editingScoreId, setEditingScoreId] = useState<string | null>(null);
  const [editScoreFinal, setEditScoreFinal] = useState<string>('');
  const [editScorePenalty, setEditScorePenalty] = useState<string>('');
  const [editScorePenaltyReason, setEditScorePenaltyReason] = useState<string>('');

  // Competition settings state & effective scores
  const compSettings = competition || fullDatabaseState.competition;
  const effectiveMinScore = getEffectiveMinScore(fullDatabaseState);
  const effectiveMaxScore = getEffectiveMaxScore(fullDatabaseState);

  const [minScoreInput, setMinScoreInput] = useState<string>(() =>
    (compSettings?.minScore ?? 5.0).toFixed(2)
  );
  const [maxScoreInput, setMaxScoreInput] = useState<string>(() =>
    (compSettings?.maxScore ?? 10.0).toFixed(2)
  );
  const [maxPenaltyInput, setMaxPenaltyInput] = useState<string>(() =>
    compSettings?.maxPenalty !== undefined ? compSettings.maxPenalty.toFixed(2) : ''
  );
  const [compNameInput, setCompNameInput] = useState<string>(() =>
    compSettings?.name || ''
  );
  const [isSavingComp, setIsSavingComp] = useState(false);
  const [compSuccess, setCompSuccess] = useState(false);
  const [compError, setCompError] = useState<string | null>(null);

  useEffect(() => {
    if (compSettings?.minScore !== undefined) {
      setMinScoreInput(compSettings.minScore.toFixed(2));
    }
    if (compSettings?.maxScore !== undefined) {
      setMaxScoreInput(compSettings.maxScore.toFixed(2));
    }
    if (compSettings?.maxPenalty !== undefined) {
      setMaxPenaltyInput(compSettings.maxPenalty.toFixed(2));
    } else {
      setMaxPenaltyInput('');
    }
    if (compSettings?.name !== undefined) {
      setCompNameInput(compSettings.name);
    }
  }, [compSettings]);

  const handleSaveCompetition = async () => {
    if (!onUpdateCompetition) return;
    const minVal = parseFlexibleDecimal(minScoreInput);
    const maxVal = parseFlexibleDecimal(maxScoreInput);

    if (minVal === null || minVal < 0 || minVal > MAX_SUPPORTED_SCORE) {
      setCompError(`La calificación mínima debe ser un número finito entre 0 y ${MAX_SUPPORTED_SCORE}.`);
      return;
    }
    if (maxVal === null || maxVal <= 0 || maxVal > MAX_SUPPORTED_SCORE) {
      setCompError(`La calificación máxima debe ser un número finito mayor que 0 y hasta ${MAX_SUPPORTED_SCORE}.`);
      return;
    }
    if (minVal >= maxVal) {
      setCompError('La calificación mínima debe ser inferior a la calificación máxima.');
      return;
    }

    let maxPenaltyVal: number | undefined = undefined;
    if (maxPenaltyInput.trim() !== '') {
      const parsedPen = parsePenaltyDecimal(maxPenaltyInput);
      if (parsedPen.error || parsedPen.value === null) {
        setCompError(parsedPen.error || 'La penalización máxima debe ser un número válido.');
        return;
      }
      const validation = validateMaxPenaltyConfig(parsedPen.value);
      if (!validation.valid) {
        setCompError(validation.error!);
        return;
      }
      maxPenaltyVal = parsedPen.value;
    }

    setIsSavingComp(true);
    setCompError(null);
    try {
      await onUpdateCompetition({
        ...(compSettings || {}),
        name: compNameInput.trim() || undefined,
        minScore: minVal,
        maxScore: maxVal,
        maxPenalty: maxPenaltyVal,
      });
      setCompSuccess(true);
      setTimeout(() => setCompSuccess(false), 3000);
    } catch (err: any) {
      setCompError(err.message || 'Error al guardar la configuración de competencia');
    } finally {
      setIsSavingComp(false);
    }
  };

  // Handle User Edit
  const handleStartEditUser = (user: User) => {
    setEditingUserId(user.id);
    setEditUserName(user.name);
    setEditUserUsername(user.username);
    setEditUserPassword('');
  };

  const handleSaveUser = async (userId: string) => {
    if (!editUserName.trim() || !editUserUsername.trim()) return;
    const updated = users.map((u) => {
      if (u.id === userId) {
        return {
          ...u,
          name: editUserName.trim(),
          username: editUserUsername.trim(),
          ...(editUserPassword.trim() ? { newPassword: editUserPassword.trim() } : {}),
        };
      }
      return u;
    });
    const result = await onUpdateUsers(updated);
    if (result && result.generatedCredentials && result.generatedCredentials.length > 0) {
      const first = result.generatedCredentials[0];
      setShowCredentialsAlert({
        username: first.username,
        initialPassword: first.initialPassword,
      });
    }
    setEditingUserId(null);
  };

  const handleCopyCredentials = () => {
    if (!showCredentialsAlert) return;
    navigator.clipboard.writeText(showCredentialsAlert.initialPassword);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCreateJudge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newJudgeName.trim() || !newJudgeUsername.trim()) return;
    setCreateError(null);
    setIsSubmittingUser(true);

    try {
      if (onCreateUser) {
        const res = await onCreateUser({
          name: newJudgeName.trim(),
          username: newJudgeUsername.trim().toLowerCase(),
          role: 'judge',
          judgeIndex: newJudgeIndex || (users.filter((u) => u.role === 'judge').length + 1),
          password: newJudgePassword.trim() || undefined,
        });

        if (res.success && res.initialPassword) {
          setShowCredentialsAlert({
            username: res.user?.username || newJudgeUsername.trim().toLowerCase(),
            initialPassword: res.initialPassword,
          });
          setIsCreatingJudge(false);
          setNewJudgeName('');
          setNewJudgeUsername('');
          setNewJudgePassword('');
        } else if (!res.success) {
          setCreateError(res.error || 'Error al crear la cuenta del juez.');
        }
      }
    } finally {
      setIsSubmittingUser(false);
    }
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
    const parsedPen = parsePenaltyDecimal(editScorePenalty);
    if (isNaN(finalVal) || parsedPen.error || parsedPen.value === null) {
      alert(parsedPen.error || 'Valores de calificación o penalización inválidos.');
      return;
    }
    const penVal = parsedPen.value;

    const reason = editScorePenaltyReason.trim();
    if (!reason) {
      alert('El motivo de la corrección administrativa es obligatorio.');
      return;
    }

    const score = scores.find((s) => s.id === scoreId);
    const dancer = dancers.find((d) => d.id === score?.dancerId);
    const category = categories.find((c) => c.id === dancer?.categoryId);
    const modality = category?.modalities.find((m) => m.id === dancer?.modalityId);
    const minScore = getEffectiveMinScore(fullDatabaseState, category, modality);
    const effectiveMaxPen = getEffectiveMaxPenalty(fullDatabaseState, category, modality);
    const baseCrit = score?.totalCriteria ?? Math.round((finalVal + penVal) * 100) / 100;
    const net = Math.round((baseCrit - penVal) * 100) / 100;

    if (penVal > effectiveMaxPen) {
      alert(
        `La penalización (${penVal.toFixed(2)}) supera el límite máximo permitido (${effectiveMaxPen.toFixed(2)}). Penalización rechazada.`
      );
      return;
    }

    if (penVal > 0 && net < minScore) {
      alert(
        `La penalización (${penVal.toFixed(2)}) reduce la nota a ${net.toFixed(2)}, por debajo del mínimo permitido (${minScore.toFixed(2)}). Penalización rechazada.`
      );
      return;
    }

    await onUpdateScore(scoreId, {
      finalScore: net,
      penalty: Math.round(penVal * 100) / 100,
      penaltyReason: reason,
      administrativeCorrectionReason: reason,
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

  // Export final results table and rankings to a downloadable CSV using canonical engine
  const handleExportFinalResultsCSV = () => {
    const activeCompetition = competition || fullDatabaseState.competition;
    const hasAnyBib = categories.some((cat) =>
      cat.modalities.some((mod) => isBibNumberEnabled(activeCompetition, cat, mod))
    );

    const headers = [
      'Posición',
      ...(hasAnyBib ? ['Dorsal'] : []),
      'Artista / Grupo',
      'Categoría',
      'Modalidad',
      'Ronda',
      'Academia / Procedencia',
      'Jueces que Evaluaron',
      'Promedio Criterios Base',
      'Total Deducciones',
      'Puntaje Neto Final',
      'Sumatoria Total Puntos',
      'Detalle por Juez (Puntaje y Penalización)',
    ];

    const rows: string[][] = [];
    const allTieResolutions = tieResolutions || fullDatabaseState.tieResolutions;
    /*
     * Step 3I (AC-3I-19): el acta administrativa no puede aplicar una resolución
     * revocada. La autoridad es la validez DERIVADA que sirve el servidor en
     * `round.deliberation.resolutionValid`; el `status` persistido es sólo el fallback.
     */
    const isAuthoritativeForRound = (record: any, round?: Round) =>
      isTieResolutionAuthoritative(record, round);

    categories.forEach((cat) => {
      cat.modalities.forEach((mod) => {
        const roundKey = `${cat.id}_${mod.id}`;
        const modalityRounds = (fullDatabaseState.rounds || []).filter(
          (round) =>
            round.modalityId === mod.id &&
            (!round.categoryId || round.categoryId === cat.id)
        );
        const resultRounds: Array<Round | undefined> =
          modalityRounds.length > 0 ? modalityRounds : [undefined];

        resultRounds.forEach((round) => {
          const summary = calculateRoundResults({
            category: cat,
            modality: mod,
            dancers,
            scores,
            competition: activeCompetition,
            judgePanel: resolveEffectiveRoundPanel(
              round?.id || mod.id,
              fullDatabaseState
            ).panel.assignedJudgeIds,
            roundId: round?.id,
            roundType: round?.type ?? mod.roundType,
            /*
             * Step 3I — F-02 (AC-3I-13/16): el acta administrativa debe usar el ámbito
             * premiado CONGELADO. Antes caía a la configuración viva y, tras editar la
             * mesa los medallistas adicionales, el export etiquetaba reconocimientos con
             * un ámbito distinto del resultado oficial publicado.
             */
            additionalMedalists: resolveRoundAdditionalMedalists(
              round,
              fullDatabaseState.categories,
              fullDatabaseState.roundSnapshots
            ),
            tieResolution: (() => {
              const stored =
                (round ? allTieResolutions?.[round.id] : undefined) ||
                (!round || isLegacyDefaultRound(round, fullDatabaseState.rounds)
                  ? allTieResolutions?.[roundKey]
                  : undefined);
              return isAuthoritativeForRound(stored, round) ? stored : undefined;
            })(),
            options: {
              includeUnassignedScoresIfNoPanel: true,
              applyTieResolution: true,
              includeLegacyUnscopedScores:
                !round || isLegacyDefaultRound(round, fullDatabaseState.rounds),
            },
          });

          if (summary.rankedResults.length === 0) return;
          const usesBibForRound = isBibNumberEnabled(activeCompetition, cat, mod);
          summary.rankedResults.forEach((r) => {
          const posText = getExportPositionLabel(r);

          const judgeBreakdown =
            r.judgeScores.length > 0
              ? r.judgeScores
                  .map((s) => {
                    if (s.didNotShow) {
                      return `${s.judgeName}: No se presentó (reporte individual de juez)`;
                    }
                    return `${s.judgeName}: ${formatScore(s.netScore)}${s.penalty > 0 ? ` (-${formatScore(s.penalty)} pts: ${s.penaltyReason || 'Falta'})` : ''}`;
                  })
                  .join(' | ')
              : r.didNotShow
              ? 'No se presentó oficialmente (0 pts)'
              : 'Sin evaluaciones registradas';

          const criteriaBaseAvg = r.judgeCount > 0 ? formatScore(r.totalAccumulated / r.judgeCount) : '0.00';

          const rowData = [
            posText,
            ...(hasAnyBib ? [usesBibForRound ? (r.dancer.bibNumber || '') : ''] : []),
            r.dancer.name,
            r.categoryName,
            r.modalityName,
            round?.name || round?.id || 'Sin ronda (legacy)',
            r.dancer.studioOrCountry || 'Independiente',
            r.judgeCount.toString(),
            criteriaBaseAvg,
            formatScore(r.totalPenalties),
            formatScore(r.finalNetScore),
            formatScore(r.totalAccumulated),
            judgeBreakdown,
          ];

          rows.push(rowData);
          });
        });
      });
    });

    const csvContent = buildCsvContent(headers, rows);

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', sanitizeFilename(`Informe_Resultados_Finales_Danza_${new Date().toISOString().slice(0, 10)}.csv`));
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
      'Ronda',
      'Total Criterios',
      'Penalización',
      'Motivo de Falta',
      'Puntaje Neto Final',
    ];

    const rows = scores.map((s) => {
      const dancer = dancers.find((d) => d.id === s.dancerId);
      const cat = categories.find((c) => c.id === dancer?.categoryId);
      const mod = cat?.modalities.find((m) => m.id === dancer?.modalityId);
      const roundName = fullDatabaseState.rounds?.find((round) => round.id === s.roundId)?.name;

      return [
        s.id,
        new Date(s.timestamp).toLocaleString(),
        s.judgeName,
        dancer?.bibNumber || '',
        dancer?.name || '',
        cat?.name || '',
        mod?.name || '',
        roundName || s.roundId || 'Sin ronda (legacy)',
        formatScore(s.totalCriteria),
        formatScore(s.penalty),
        s.penaltyReason || '',
        formatScore(s.finalScore),
      ];
    });

    const csvContent = buildCsvContent(headers, rows);

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', sanitizeFilename(`Auditoria_Puntajes_Danza_${new Date().toISOString().slice(0, 10)}.csv`));
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  // Export all scores to master Excel
  const handleExportMasterExcel = async () => {
    const XLSX = await loadXLSX();
    const masterData = scores.map((s) => {
      const dancer = dancers.find((d) => d.id === s.dancerId);
      const cat = categories.find((c) => c.id === dancer?.categoryId);
      const mod = cat?.modalities.find((m) => m.id === dancer?.modalityId);
      const roundName = fullDatabaseState.rounds?.find((round) => round.id === s.roundId)?.name;

      return {
        'ID Calificación': s.id,
        Fecha: new Date(s.timestamp).toLocaleString(),
        Juez: s.judgeName,
        Dorsal: dancer?.bibNumber || '',
        Bailarín: dancer?.name || '',
        Categoría: cat?.name || '',
        Modalidad: mod?.name || '',
        Ronda: roundName || s.roundId || 'Sin ronda (legacy)',
        'Total Criterios': s.totalCriteria,
        'Penalización / Deducción': s.penalty,
        'Motivo Falta': s.penaltyReason || '',
        'Nota Neta Final': s.finalScore,
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(masterData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Todas_Las_Calificaciones');
    XLSX.writeFile(workbook, sanitizeFilename(`Planilla_Maestra_Calificaciones_${new Date().toISOString().slice(0, 10)}.xlsx`));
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
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 pb-24 overflow-x-hidden">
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
          {onOpenExportCenter && (
            <button
              type="button"
              onClick={onOpenExportCenter}
              className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black flex items-center gap-1.5 shadow-md transition active:scale-95 min-h-[44px] focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
              title="Abrir Centro Oficial de Exportación de Resultados"
            >
              <Download className="w-4 h-4" />
              <span>Centro de Exportación</span>
            </button>
          )}

          <button
            onClick={handleExportFinalResultsCSV}
            className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 shadow-md transition active:scale-95 min-h-[44px]"
            title="Exportar informe de resultados finales a CSV"
          >
            <Download className="w-4 h-4" />
            <span>Exportar Resultados (CSV)</span>
          </button>

          <button
            onClick={handleExportMasterExcel}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 border border-slate-700 transition min-h-[44px]"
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

        <button
          onClick={() => setSubTab('competition')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
            subTab === 'competition'
              ? 'bg-purple-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Sliders className="w-4 h-4" />
          <span>Configuración de Competencia</span>
        </button>
      </div>

      {/* Subtab: Judges credentials */}
      {subTab === 'judges' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-purple-950/20 border border-purple-500/30 text-xs text-purple-200">
            Aquí puedes registrar y editar las cuentas de los jueces de la competencia.
            Cada juez debe tener su acceso independiente para calificar.
          </div>

          {showCredentialsAlert && (
            <div className="p-4 rounded-2xl bg-amber-500/10 border-2 border-amber-500/50 text-amber-200 space-y-2 shadow-lg">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Key className="w-5 h-5 text-amber-400" />
                  <span className="font-bold text-sm text-amber-300">
                    Credenciales Iniciales Generadas (Mostrar una sola vez)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCredentialsAlert(null)}
                  className="p-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/40 text-amber-300 text-xs"
                  title="Cerrar aviso"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-300">
                Esta clave solo se muestra en este momento y <strong className="text-amber-300">no se almacena en el cliente</strong> ni volverá a ser visible. Cópiala y entrégala al juez por un canal seguro.
              </p>
              <div className="flex flex-wrap items-center gap-4 p-3 bg-slate-950/80 rounded-xl border border-amber-500/30 font-mono text-sm">
                <div>
                  <span className="text-slate-400 text-xs mr-2">Usuario:</span>
                  <span className="text-white font-bold">{showCredentialsAlert.username}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-slate-400 text-xs mr-2">Contraseña inicial:</span>
                  <span className="text-amber-400 font-bold bg-amber-950/60 px-2 py-0.5 rounded border border-amber-500/40">
                    {showCredentialsAlert.initialPassword}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCredentials}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? '¡Copiada!' : 'Copiar'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Key className="w-4 h-4 text-purple-400" />
              <span>Cuentas de Acceso y Jueces</span>
            </h3>
            <button
              type="button"
              onClick={() => {
                setIsCreatingJudge(!isCreatingJudge);
                setCreateError(null);
                setNewJudgeIndex(users.filter((u) => u.role === 'judge').length + 1);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow transition active:scale-95"
            >
              <UserPlus className="w-4 h-4" />
              <span>{isCreatingJudge ? 'Cancelar' : '+ Registrar Cuenta de Juez'}</span>
            </button>
          </div>

          {isCreatingJudge && (
            <form onSubmit={handleCreateJudge} className="p-4 bg-slate-900 border border-purple-500/30 rounded-2xl space-y-3">
              <h4 className="text-xs font-bold text-purple-300">Registrar Nuevo Juez</h4>
              {createError && (
                <div className="p-2.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-xs text-rose-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{createError}</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Nombre en Pantalla</label>
                  <input
                    type="text"
                    required
                    placeholder="Ej. Juez Carlos Ruiz"
                    value={newJudgeName}
                    onChange={(e) => setNewJudgeName(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white focus:border-purple-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Usuario (Login)</label>
                  <input
                    type="text"
                    required
                    placeholder="Ej. juez1"
                    value={newJudgeUsername}
                    onChange={(e) => setNewJudgeUsername(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white font-mono focus:border-purple-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Número de Juez (#)</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={newJudgeIndex}
                    onChange={(e) => setNewJudgeIndex(parseInt(e.target.value, 10) || 1)}
                    className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white font-mono focus:border-purple-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Contraseña Inicial <span className="text-slate-400">(opcional)</span>
                  </label>
                  <input
                    type="password"
                    placeholder="Vacío = Auto-generada segura"
                    value={newJudgePassword}
                    onChange={(e) => setNewJudgePassword(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white font-mono focus:border-purple-400"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-slate-400">
                  Si no indicas contraseña, se generará una clave aleatoria segura de un solo uso.
                </span>
                <button
                  type="submit"
                  disabled={isSubmittingUser}
                  className="px-4 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 transition"
                >
                  {isSubmittingUser ? (
                    <span>Creando...</span>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Guardar Juez</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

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
                            type="password"
                            value={editUserPassword}
                            onChange={(e) => setEditUserPassword(e.target.value)}
                            placeholder="Nueva clave"
                            className="px-2.5 py-1 bg-slate-950 border border-purple-400 rounded-lg text-xs text-amber-300 font-mono"
                          />
                        ) : (
                          <span className="text-slate-400 font-mono text-xs">••••••</span>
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
                      <td className="p-3 text-[11px] text-slate-400 font-mono">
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
                              className="p-1 text-slate-400 hover:text-rose-400"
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

            {resetNotice && (
              <div
                role="status"
                aria-live="polite"
                className={`mb-4 rounded-2xl border px-4 py-3 text-xs font-bold ${
                  resetNotice.tone === 'error'
                    ? 'bg-rose-950/60 border-rose-700 text-rose-200'
                    : 'bg-slate-900 border-emerald-700/60 text-emerald-200'
                }`}
              >
                {resetNotice.message}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => {
                  if (confirm('¿Vaciar todas las calificaciones y votos para empezar una nueva ronda? Las categorías y bailarines se mantendrán.')) {
                    void handleResetDatabase({ keepConfig: true });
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
                    void handleResetDatabase({ keepConfig: false });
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

      {/* Subtab: Competition settings & rules */}
      {subTab === 'competition' && (
        <div className="space-y-6">
          <div className="p-6 rounded-3xl bg-slate-900 border border-slate-800">
            <div className="flex items-center gap-3 mb-4">
              <Sliders className="w-5 h-5 text-purple-400" />
              <div>
                <h2 className="text-lg font-bold text-white">
                  Configuración de Competencia y Escala Oficial (Superadmin)
                </h2>
                <p className="text-xs text-slate-400">
                  Ajusta la configuración global de puntuaciones y límites del torneo.
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-purple-500/10 border border-purple-500/20 text-xs text-purple-200 mb-6">
              <strong>Prioridad reglamentaria:</strong> Modalidad &rarr; Categoría &rarr; Competencia &rarr; 5.00 por defecto.
              Los jueces del panel tienen estrictamente restringido registrar notas inferiores al mínimo efectivo resultante.
            </div>

            <div className="space-y-4 max-w-xl">
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">
                  Nombre del Torneo / Competencia
                </label>
                <input
                  type="text"
                  value={compNameInput}
                  onChange={(e) => setCompNameInput(e.target.value)}
                  placeholder="Ej: Salsa Open Championship"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:border-purple-400 focus:outline-hidden"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">
                    Nota Mínima General (ej. 5.00 o 6.00)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={minScoreInput}
                    onChange={(e) => setMinScoreInput(e.target.value)}
                    placeholder="5.00"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white font-mono focus:border-purple-400 focus:outline-hidden"
                  />
                  <span className="text-xs text-slate-400 mt-1 block">
                    Escala mínima obligatoria aplicada en la validación y cálculo de podio.
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">
                    Nota Máxima General (ej. 10.00)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={maxScoreInput}
                    onChange={(e) => setMaxScoreInput(e.target.value)}
                    placeholder="10.00"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white font-mono focus:border-purple-400 focus:outline-hidden"
                  />
                  <span className="text-xs text-slate-400 mt-1 block">
                    Límite máximo general por criterio.
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">
                    Penalización Máxima (ej. 3.00)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={maxPenaltyInput}
                    onChange={(e) => setMaxPenaltyInput(e.target.value)}
                    placeholder="3.00 (predeterminado)"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white font-mono focus:border-purple-400 focus:outline-hidden"
                  />
                  <span className="text-xs text-slate-400 mt-1 block">
                    Límite de deducción. Vacío hereda el valor por defecto (3.00).
                  </span>
                </div>
              </div>

              {compSuccess && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Configuración de competencia guardada exitosamente.</span>
                </div>
              )}

              {compError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <X className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{compError}</span>
                </div>
              )}

              {onUpdateCompetition && (
                <button
                  type="button"
                  onClick={handleSaveCompetition}
                  disabled={isSavingComp}
                  className="px-6 py-2.5 rounded-xl bg-purple-500 hover:bg-purple-400 text-slate-950 font-bold text-xs transition active:scale-95 disabled:opacity-50 flex items-center gap-2"
                >
                  <Sliders className="w-4 h-4" />
                  <span>{isSavingComp ? 'Guardando...' : 'Guardar Configuración'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
