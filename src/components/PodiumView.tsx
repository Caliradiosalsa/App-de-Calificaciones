import React, { useState, useMemo, useEffect } from 'react';
import {
  Category,
  Modality,
  Dancer,
  ScoreSubmission,
  User,
  PodiumVote,
  DebateMessage,
  DancerResult,
  TieResolutionRecord,
  CompetitionSettings,
  getEffectiveMinScore,
  getEffectiveMaxScore,
  isDancerOfficiallyAbsent,
  isBibNumberEnabled,
} from '../types/scoring';
import type { Round, RoundSnapshot } from '../types/domain';
import { resolvePanelForModalityFromRounds } from '../services/judgePanelEngine';
import { isLegacyDefaultRound, isScoreInRound } from '../services/roundScope';
import { formatScore } from '../utils/numberParser';
import {
  detectTies,
  DetectedTie,
  TieDetectionResult,
} from '../utils/scoringCalculations';
import { calculateSelectedRoundResults } from '../utils/roundResults';
import {
  isTieResolutionAuthoritative,
  describeRevokedTieResolution,
} from '../utils/tieResolutionApplicability';
import { sanitizeFilename, getExportPositionLabel } from '../utils/exportFormatter';
import {
  Award,
  Crown,
  Medal,
  MessageSquare,
  ThumbsUp,
  ThumbsDown,
  Send,
  Users,
  CheckCircle,
  FileSpreadsheet,
  Layers,
  AlertTriangle,
  ShieldAlert,
  Search,
  XCircle,
  X,
  Scale,
  FileCheck,
  Info,
  Download,
} from 'lucide-react';
import { loadXLSX } from '../utils/importer';

interface PodiumViewProps {
  categories: Category[];
  dancers: Dancer[];
  scores: ScoreSubmission[];
  /** Rondas canónicas: su panel congelado es la autoridad histórica (Step 3E). */
  rounds?: Round[];
  roundSnapshots?: Record<string, RoundSnapshot>;
  users: User[];
  podiumVotes: PodiumVote[];
  debateMessages: DebateMessage[];
  currentUser: User;
  onVote: (approved: boolean, notes?: string, roundId?: string) => Promise<void>;
  onSendMessage: (text: string, isConvocation?: boolean, roundId?: string) => Promise<void>;
  selectedCategoryId: string;
  selectedModalityId: string;
  onSelectRound: (catId: string, modId: string) => void;
  tieResolutions?: Record<string, TieResolutionRecord>;
  onSaveTieResolution?: (resolution: TieResolutionRecord, roundId?: string) => Promise<void>;
  competition?: CompetitionSettings;
  onOpenExportCenter?: () => void;
}

export const PodiumView: React.FC<PodiumViewProps> = ({
  categories,
  dancers,
  scores,
  rounds,
  roundSnapshots,
  users,
  podiumVotes,
  debateMessages,
  currentUser,
  onVote,
  onSendMessage,
  selectedCategoryId,
  selectedModalityId,
  onSelectRound,
  tieResolutions,
  onSaveTieResolution,
  competition,
  onOpenExportCenter,
}) => {
  const [activeTab, setActiveTab] = useState<'podium' | 'debate' | 'penalties'>('podium');
  const [chatInput, setChatInput] = useState('');
  const [voteNotes, setVoteNotes] = useState('');
  const [showNotesInput, setShowNotesInput] = useState(false);
  const [expandedDancerId, setExpandedDancerId] = useState<string | null>(null);
  const [penaltySearch, setPenaltySearch] = useState('');
  const [showAllRoundsPenalties, setShowAllRoundsPenalties] = useState(false);

  // Per-user local dismissal of tie alerts (never affects other users or mutates votes)
  const [userDismissedTieIds, setUserDismissedTieIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const stored = localStorage.getItem(`danza_dismissed_ties_${currentUser.id}`);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  // Human resolution modal state
  const [showTieResolutionModal, setShowTieResolutionModal] = useState(false);
  const [resolutionMethod, setResolutionMethod] = useState<'jury_deliberation' | 'tie_breaker_round'>('jury_deliberation');
  const [resolutionParticipatingJudges, setResolutionParticipatingJudges] = useState<string[]>([]);
  const [resolutionJustification, setResolutionJustification] = useState('');
  const [resolutionCustomRanks, setResolutionCustomRanks] = useState<Record<string, number>>({});
  const [resolutionError, setResolutionError] = useState<string | null>(null);
  const [savingResolution, setSavingResolution] = useState(false);

  const isAdminOrSuper = currentUser.role === 'admin' || currentUser.role === 'superadmin';

  const roundKey = `${selectedCategoryId}_${selectedModalityId}`;
  const currentCategory = categories.find((c) => c.id === selectedCategoryId) || categories[0];
  const currentModality = currentCategory?.modalities.find((m) => m.id === selectedModalityId) || currentCategory?.modalities[0];
  const availableRounds = (rounds || []).filter(
    (round) =>
      round.modalityId === currentModality?.id &&
      (!round.categoryId || round.categoryId === currentCategory?.id)
  );
  const [selectedRoundId, setSelectedRoundId] = useState('');
  useEffect(() => {
    if (availableRounds.some((round) => round.id === selectedRoundId)) return;
    const activeRound = availableRounds.find(
      (round) => round.status === 'open' || round.status === 'scoring'
    );
    setSelectedRoundId(activeRound?.id || availableRounds[0]?.id || '');
  }, [availableRounds, selectedRoundId]);
  const selectedRound =
    availableRounds.find((round) => round.id === selectedRoundId) ||
    availableRounds.find((round) => round.status === 'open' || round.status === 'scoring') ||
    availableRounds[0];

  /*
   * REG-03: una sola regla de dorsal. Antes esta vista deducía el modo por la palabra
   * «salsa» del nombre y por `localStorage.danza_show_dorsal`, mientras la hoja de
   * puntuación, el panel y las exportaciones usaban `isBibNumberEnabled`. El podio podía
   * ocultar el dorsal que el CSV/XLSX sí exportaba.
   */
  const usesBibNumber = isBibNumberEnabled(competition, currentCategory, currentModality);
  // Dancers in this round
  const roundDancers = useMemo(() => {
    if (!currentCategory || !currentModality) return [];
    return dancers.filter(
      (d) => d.categoryId === currentCategory.id && d.modalityId === currentModality.id
    );
  }, [dancers, currentCategory, currentModality]);

  // Panel autoritativo: snapshot/panel de la ronda y, si no existe, panel legacy
  // de la modalidad. Es el mismo panel con el que el servidor autorizó las notas.
  const effectiveJudgePanel = useMemo(
    () =>
      (selectedRound
        ? resolvePanelForModalityFromRounds(currentModality?.id || '', rounds, selectedRound.id, roundSnapshots)
        : resolvePanelForModalityFromRounds(currentModality?.id || '', rounds, undefined, roundSnapshots)) ??
      currentModality?.assignedJudgeIds,
    [currentModality?.id, currentModality?.assignedJudgeIds, rounds, roundSnapshots, selectedRound]
  );
  const assignedJudgeIds = effectiveJudgePanel;
  const hasAssignedPanel = Array.isArray(assignedJudgeIds) && assignedJudgeIds.length > 0;
  const storedTieResolution =
    tieResolutions?.[selectedRound?.id || ''] ||
    (!selectedRound || isLegacyDefaultRound(selectedRound, rounds)
      ? tieResolutions?.[roundKey]
      : undefined);
  /*
   * Step 3I (AC-3I-15/19): una resolución SUPERSEEDED o INVALIDATED ya no autoriza.
   * No puede tratarse como vigente ni aplicarse al ranking; el empate vuelve a estar
   * pendiente de deliberación humana. El motor además descarta entradas cuyo
   * participante o puesto no pertenezcan al empate actual (defensa en profundidad).
   */
  const isStoredTieResolutionAuthoritative = isTieResolutionAuthoritative(
    storedTieResolution,
    selectedRound
  );
  const currentTieResolution = isStoredTieResolutionAuthoritative ? storedTieResolution : undefined;
  const hasRevokedTieResolution = Boolean(storedTieResolution) && !isStoredTieResolutionAuthoritative;
  const revokedTieResolutionReason = describeRevokedTieResolution(storedTieResolution, selectedRound);

  // Motor canónico de resultados de ronda y podio (FOUNDATION-001)
  const roundResultsSummary = useMemo(() => {
    return calculateSelectedRoundResults({
      category: currentCategory,
      modality: currentModality,
      dancers,
      scores,
      competition,
      judgePanel: assignedJudgeIds,
      round: selectedRound,
      /*
       * Step 3G, AC-3G-23/ADR-3G-016: el juez NO recibe `additionalMedalists`; recibe el
       * techo premiado DERIVADO. Sin esto, un empate en el último puesto con medalla se
       * clasificaría como "fuera de premios" y desaparecerían los botones de voto.
       */
      additionalMedalists: (() => {
        /*
         * P2-02: la mesa debe ver el valor CONGELADO (autoridad del resultado), no la
         * configuración viva. El juez no recibe el snapshot completo, así que usa el
         * derivado `medalScope`; ambos convergen al ámbito del snapshot.
         */
        const frozen = (selectedRound as any)?.snapshot?.additionalMedalists;
        if (typeof frozen === 'number' && Number.isFinite(frozen)) return frozen;
        const scope =
          selectedRound?.medalScope ??
          (currentModality as any)?.medalScope ??
          (currentCategory as any)?.medalScope;
        return typeof scope?.lastAwardedRank === 'number'
          ? Math.max(0, scope.lastAwardedRank - 3)
          : undefined;
      })(),
      tieResolution: currentTieResolution,
      options: {
        applyTieResolution: true, // Aplica la resolución humana canónica si existe registrada
        includeLegacyUnscopedScores: !selectedRound || isLegacyDefaultRound(selectedRound, rounds),
      },
    });
  }, [
    currentCategory,
    currentModality,
    dancers,
    scores,
    competition,
    currentTieResolution,
    assignedJudgeIds,
    selectedRound,
    rounds,
  ]);

  const rankedResults: DancerResult[] = roundResultsSummary.rankedResults;
  const tieDetectionResult: TieDetectionResult = roundResultsSummary.tieDetectionResult;

  // Judge panel for this round
  const assignedJudges = useMemo(() => {
    if (!hasAssignedPanel || !assignedJudgeIds) return [];
    return users.filter((u) => assignedJudgeIds.includes(u.id));
  }, [hasAssignedPanel, assignedJudgeIds, users]);

  const isCurrentUserAssignedJudge =
    currentUser.role === 'judge' && Boolean(assignedJudgeIds?.includes(currentUser.id));

  const effectiveRoundType = selectedRound?.type ?? currentModality?.roundType;
  const isExplicitFinalRound = effectiveRoundType === 'final';
  const hasRoundTypeConfigured = effectiveRoundType !== undefined;
  const tieAlertDismissalKey = selectedRound?.id || roundKey;

  // Votes for this round
  const roundVotes = useMemo(() => {
    return podiumVotes.filter((vote) =>
      selectedRound
        ? vote.roundId === selectedRound.id ||
          (!vote.roundId &&
            isLegacyDefaultRound(selectedRound, rounds) &&
            vote.roundKey === roundKey)
        : !vote.roundId && vote.roundKey === roundKey
    );
  }, [podiumVotes, roundKey, selectedRound, availableRounds.length]);

  const currentUserVote = roundVotes.find((v) => v.judgeId === currentUser.id);

  const votesSummary = useMemo(() => {
    const agreed = roundVotes.filter((v) => v.approved).length;
    const disagreed = roundVotes.filter((v) => !v.approved).length;
    return { agreed, disagreed, total: roundVotes.length };
  }, [roundVotes]);

  // Messages for this round
  const roundMessages = useMemo(() => {
    return debateMessages
      .filter((message) =>
        selectedRound
          ? message.roundId === selectedRound.id ||
            (!message.roundId &&
              isLegacyDefaultRound(selectedRound, rounds) &&
              message.roundKey === roundKey)
          : !message.roundId && message.roundKey === roundKey
      )
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }, [debateMessages, roundKey, selectedRound, availableRounds.length]);

  // Active judges in panel (or all judges if panel not assigned yet)
  const judgeUsers = hasAssignedPanel ? assignedJudges : users.filter((u) => u.role === 'judge');

  // Detailed penalties history for admin and super admin auditing
  const penaltiesHistory = useMemo(() => {
    const roundDancerIds = new Set(roundDancers.map((d) => d.id));
    const targetScores = showAllRoundsPenalties
      ? scores.filter((s) => s.penalty > 0)
      : scores.filter(
          (s) =>
            roundDancerIds.has(s.dancerId) &&
            s.penalty > 0 &&
            (selectedRound
              ? isScoreInRound(s, selectedRound, rounds)
              : !s.roundId)
        );

    return targetScores
      .map((s) => {
        const dancer = dancers.find((d) => d.id === s.dancerId);
        const cat = categories.find((c) => c.id === dancer?.categoryId);
        const mod = cat?.modalities.find((m) => m.id === dancer?.modalityId);
        const criteriaTotal = s.totalCriteria;
        const netScore = s.finalScore;

        return {
          id: s.id,
          dancerName: dancer?.name || 'Desconocido',
          dancerBib: dancer?.bibNumber || '',
          dancerStudio: dancer?.studioOrCountry || '',
          categoryName: cat?.name || 'Categoría',
          modalityName: mod?.name || 'Modalidad',
          judgeId: s.judgeId,
          judgeName: s.judgeName,
          penalty: s.penalty,
          penaltyReason: s.penaltyReason || 'Falta reglamentaria',
          timestamp: s.timestamp,
          criteriaTotal,
          finalScore: netScore,
        };
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [
    scores,
    roundDancers,
    dancers,
    categories,
    showAllRoundsPenalties,
    selectedRound,
    rounds,
  ]);

  const filteredPenalties = useMemo(() => {
    if (!penaltySearch.trim()) return penaltiesHistory;
    const q = penaltySearch.toLowerCase().trim();
    return penaltiesHistory.filter(
      (p) =>
        p.dancerName.toLowerCase().includes(q) ||
        p.dancerBib.toLowerCase().includes(q) ||
        p.judgeName.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q) ||
        p.modalityName.toLowerCase().includes(q) ||
        p.penaltyReason.toLowerCase().includes(q)
    );
  }, [penaltiesHistory, penaltySearch]);

  const exportPenaltiesToExcel = async () => {
    const XLSX = await loadXLSX();
    if (filteredPenalties.length === 0) return;

    const data = filteredPenalties.map((p) => ({
      Dorsal: p.dancerBib,
      Bailarín: p.dancerName,
      Academia: p.dancerStudio,
      Categoría: p.categoryName,
      Modalidad: p.modalityName,
      'Juez que Penalizó': p.judgeName,
      'Deducción (pts)': p.penalty,
      'Motivo de la Falta': p.penaltyReason,
      'Nota Base Criterios': formatScore(p.criteriaTotal),
      'Nota Final con Deducción': formatScore(p.finalScore),
      'Fecha y Hora': new Date(p.timestamp).toLocaleString(),
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Auditoria_Penalizaciones');
    XLSX.writeFile(
      workbook,
      sanitizeFilename(`Auditoria_Penalizaciones_${new Date().toISOString().slice(0, 10)}.xlsx`)
    );
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const text = chatInput.trim();
    await onSendMessage(text, false, selectedRound?.id);

    // If an administrator posts, trigger push notification alert
    if (isAdminOrSuper) {
      const { notificationService } = await import('../services/notifications');
      notificationService.notify(
        `Comunicado de ${currentUser.name}`,
        text,
        'admin_announcement'
      );
    }

    setChatInput('');
  };

  const handleVoteSubmit = async (approved: boolean, customNotes?: string) => {
    const notesToSave = customNotes !== undefined ? customNotes : (voteNotes.trim() || undefined);
    await onVote(approved, notesToSave, selectedRound?.id);
    setVoteNotes('');
    setShowNotesInput(false);

    // Alert judges with push notification
    const { notificationService } = await import('../services/notifications');
    const notifBody = approved
      ? `El Juez ${currentUser.name} está conforme con el podio final de calificación`
      : `El Juez ${currentUser.name} quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3`;
    notificationService.notify(
      'Votación de Deliberación Registrada',
      notifBody,
      'vote'
    );
  };

  const handleDismissTieAlert = (key: string) => {
    const updated = Array.from(new Set([...userDismissedTieIds, key]));
    setUserDismissedTieIds(updated);
    try {
      localStorage.setItem(`danza_dismissed_ties_${currentUser.id}`, JSON.stringify(updated));
    } catch {
      // storage unavailable
    }
  };

  const handleConvokeDebate = async () => {
    // Only assigned judges can formally convoke the panel for debate
    if (!isCurrentUserAssignedJudge) return;

    const tieDetails = tieDetectionResult.ties
      .filter((t) => t.requiresDebateNotification)
      .map((t) => `puestos [${t.ranks.join(', ')}] con nota ${formatScore(t.tiedScore)} pts`)
      .join('; ');

    // Send formal alert message to debate chat without mutating or creating any PodiumVote
    await onSendMessage(
      `🚨 Convocatoria formal de debate: El Juez ${currentUser.name} convoca al panel asignado para deliberar sobre el empate detectado en: ${tieDetails}.`,
      true,
      selectedRound?.id
    );

    const { notificationService } = await import('../services/notifications');
    notificationService.notify(
      'Mesa de Debate Convocada por Empate',
      `El Juez ${currentUser.name} ha convocado formalmente al panel asignado para deliberar sobre el empate en puestos premiados.`,
      'admin_announcement'
    );

    setActiveTab('debate');
  };

  const handleSaveResolution = async () => {
    if (!resolutionJustification.trim()) return;
    if (resolutionParticipatingJudges.length === 0) return;
    if (!onSaveTieResolution) return;

    const tiedParticipantIds = Array.from(
      new Set(tieDetectionResult.ties.flatMap((t) => t.participantIds))
    );

    const resolvedRanking = tiedParticipantIds.map((pId) => ({
      participantId: pId,
      assignedRank: resolutionCustomRanks[pId] || 1,
      notes: 'Resuelto por decisión oficial del jurado',
    }));

    const newRecord: TieResolutionRecord & { expectedResolvedAt?: string } = {
      method: resolutionMethod,
      participatingJudgeIds: resolutionParticipatingJudges,
      resolvedRanking,
      justificationNotes: resolutionJustification.trim(),
      resolvedAt: new Date().toISOString(),
      recordedByUserId: currentUser.id,
      // P1-10: al re-resolver, el cliente declara qué versión vio. El servidor rechaza el
      // reemplazo silencioso si hay otra resolución vigente.
      //
      // Step 3I: tras una reapertura la resolución queda SUPERSEDED (histórica) y el
      // juez debe poder registrar una nueva. Se declara la versión realmente almacenada,
      // no la "aplicable": si no, el servidor rechazaría el reemplazo por falta de token.
      expectedResolvedAt: (storedTieResolution as any)?.resolvedAt,
    };

    setResolutionError(null);
    setSavingResolution(true);
    try {
      await onSaveTieResolution(newRecord, selectedRound?.id);
    } catch (error) {
      setResolutionError(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar la resolución oficial. Intente de nuevo.'
      );
      setSavingResolution(false);
      return;
    }
    setSavingResolution(false);

    const judgeNames = users
      .filter((u) => resolutionParticipatingJudges.includes(u.id))
      .map((u) => u.name)
      .join(', ');

    const methodName =
      resolutionMethod === 'jury_deliberation'
        ? 'Deliberación y Consenso del Jurado'
        : 'Ronda de Desempate en Tarima';

    // El mensaje de «registrada» solo se envía después de que el servidor confirmó.
    await onSendMessage(
      `📋 Resolución Oficial de Empate Registrada: El jurado resolvió el empate mediante ${methodName}. Jueces participantes: ${judgeNames}. Justificación técnica: "${resolutionJustification.trim()}".`,
      false,
      selectedRound?.id
    );

    setShowTieResolutionModal(false);
    setResolutionJustification('');
  };

  const exportPodiumToExcel = async () => {
    const XLSX = await loadXLSX();
    if (rankedResults.length === 0) return;

    const usesBib = isBibNumberEnabled(competition, currentCategory, currentModality);

    const data = rankedResults.map((r) => {
      const posicionLabel = getExportPositionLabel(r);

      const row: Record<string, any> = {
        Posición: posicionLabel,
      };

      if (usesBib) {
        row['Dorsal'] = r.dancer.bibNumber || '';
      }

      row['Artista'] = r.dancer.name;
      row['Categoría'] = r.categoryName;
      row['Modalidad'] = r.modalityName;
      row['Academia'] = r.dancer.studioOrCountry || '';
      row['Jueces Evaluaron'] = r.judgeCount;
      row['Sumatoria Criterios'] = r.totalAccumulated;
      row['Total Deducciones'] = r.totalPenalties;
      row['Puntaje Neto Final'] = r.finalNetScore;

      return row;
    });

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Resultados_Podio');
    XLSX.writeFile(
      workbook,
      sanitizeFilename(`Podio_${currentCategory?.name || 'Cat'}_${currentModality?.name || 'Mod'}.xlsx`)
    );
  };

  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 pb-24 overflow-x-hidden">
      {/* Header and Round Selector */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2">
            <Award className="w-6 h-6 text-amber-400" />
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Podio Oficial & Deliberación
            </h1>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Top 3 de Podio y 7 Reconocimientos de honor según sumatoria de todos los jueces
          </p>
        </div>

        {/* Round Switcher Dropdown */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={currentCategory?.id}
            onChange={(e) => {
              const cat = categories.find((c) => c.id === e.target.value);
              if (cat && cat.modalities.length > 0) {
                onSelectRound(cat.id, cat.modalities[0].id);
              }
            }}
            aria-label="Categoría"
            className="min-h-11 w-full sm:w-auto px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs font-semibold text-white focus:outline-2 focus:outline-offset-2 focus:outline-amber-400"
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                Cat: {c.name}
              </option>
            ))}
          </select>

          {currentCategory && (
            <select
              value={currentModality?.id}
              onChange={(e) => onSelectRound(currentCategory.id, e.target.value)}
              aria-label="Modalidad"
              className="min-h-11 w-full sm:w-auto px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs font-semibold text-amber-400 focus:outline-2 focus:outline-offset-2 focus:outline-amber-400"
            >
              {currentCategory.modalities.map((m) => (
                <option key={m.id} value={m.id}>
                  Mod: {m.name}
                </option>
              ))}
            </select>
          )}

          {availableRounds.length > 0 && (
            <select
              value={selectedRound?.id || ''}
              onChange={(event) => setSelectedRoundId(event.target.value)}
              aria-label="Ronda"
              className="min-h-11 w-full sm:w-auto px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs font-semibold text-emerald-300 focus:outline-2 focus:outline-offset-2 focus:outline-amber-400"
            >
              {availableRounds.map((round) => (
                <option key={round.id} value={round.id}>
                  Ronda: {round.name}
                </option>
              ))}
            </select>
          )}

          {isAdminOrSuper && (
            <div className="flex items-center gap-2 flex-wrap">
              {onOpenExportCenter && (
                <button
                  type="button"
                  onClick={onOpenExportCenter}
                  className="px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition flex items-center gap-1.5 shrink-0 shadow-sm min-h-[44px] focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                  title="Abrir Centro Oficial de Exportación de Resultados"
                >
                  <Download className="w-4 h-4" />
                  <span>Centro de Exportación</span>
                </button>
              )}
              <button
                type="button"
                onClick={exportPodiumToExcel}
                className="px-3 py-2 rounded-xl bg-emerald-950/80 hover:bg-emerald-900 text-emerald-300 border border-emerald-700/60 text-xs font-bold transition flex items-center gap-1.5 shrink-0 shadow-sm min-h-[44px]"
                title="EXPORTAR RESULTADOS A EXCEL"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                <span>Excel Rápido</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Tabs: Podium View vs Live Debate */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3 mb-6">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
          <button
            onClick={() => setActiveTab('podium')}
            className={`flex-1 sm:flex-none min-h-11 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center sm:justify-start gap-1.5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
              activeTab === 'podium'
                ? 'bg-amber-400 text-slate-950 shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Crown className="w-4 h-4 shrink-0" />
            <span className="truncate">Podio & Reconocimientos ({rankedResults.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('debate')}
            className={`flex-1 sm:flex-none min-h-11 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center sm:justify-start gap-1.5 relative shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
              activeTab === 'debate'
                ? 'bg-amber-400 text-slate-950 shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span className="truncate">Mesa de Debate</span>
            {roundMessages.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500/30 text-amber-300 text-xs font-bold shrink-0">
                {roundMessages.length}
              </span>
            )}
          </button>

          {isAdminOrSuper && (
            <button
              onClick={() => setActiveTab('penalties')}
              className={`w-full sm:w-auto px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center sm:justify-start gap-1.5 shrink-0 ${
                activeTab === 'penalties'
                  ? 'bg-rose-500 text-white shadow-sm ring-1 ring-rose-400'
                  : 'bg-slate-900 text-rose-300 hover:text-white border border-rose-900/40'
              }`}
            >
              <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
              <span>Historial de Penalizaciones</span>
              {penaltiesHistory.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-950 text-rose-200 text-xs font-mono border border-rose-800 shrink-0">
                  {penaltiesHistory.length}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Voting Conformity summary badge */}
        <div className="flex items-center gap-2 text-xs self-start sm:self-auto">
          <span className="text-slate-400 text-[11px]">Votación Jueces:</span>
          <span className="px-2 py-0.5 rounded-md bg-emerald-950/60 text-emerald-400 border border-emerald-800/40 font-mono font-bold text-[11px]">
            {votesSummary.agreed} Conformes
          </span>
          {votesSummary.disagreed > 0 && (
            <span className="px-2 py-0.5 rounded-md bg-rose-950/60 text-rose-400 border border-rose-800/40 font-mono font-bold text-[11px]">
              {votesSummary.disagreed} En desacuerdo
            </span>
          )}
        </div>
      </div>

      {/* Missing configuration notice: Round Type */}
      {!hasRoundTypeConfigured && (
        <div className="mb-4 p-4 rounded-2xl bg-slate-900 border border-slate-800 flex items-start gap-3">
          <Info className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
          <div>
            <span className="text-xs font-bold text-slate-300 block">
              Configuración de Ronda Pendiente
            </span>
            <p className="text-xs text-slate-400 mt-0.5">
              Esta modalidad no tiene configurado explícitamente su tipo de ronda (preliminar, semifinal o final). Según el reglamento oficial, las alertas y debates de desempate aplican <strong>únicamente a la ronda final</strong>.
            </p>
          </div>
        </div>
      )}

      {/* Non-final round notice */}
      {hasRoundTypeConfigured && !isExplicitFinalRound && (
        <div className="mb-4 p-4 rounded-2xl bg-slate-900 border border-slate-800 flex items-start gap-3">
          <Info className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
          <div>
            <span className="text-xs font-bold text-sky-300 block">
              Ronda Clasificatoria ({effectiveRoundType})
            </span>
            <p className="text-xs text-slate-400 mt-0.5">
              Según el reglamento del torneo, los empates en rondas clasificatorias se muestran de forma informativa y no generan avisos de debate ni desempates formales.
            </p>
          </div>
        </div>
      )}

      {/* Missing configuration notice: Assigned Judge Panel */}
      {!hasAssignedPanel && (
        <div className="mb-4 p-4 rounded-2xl bg-amber-950/30 border border-amber-800/40 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <span className="text-xs font-bold text-amber-300 block">
              Panel de Jueces no asignado
            </span>
            <p className="text-xs text-amber-200/80 mt-0.5">
              No se ha asignado un panel de jurados formal para esta ronda. El sistema no asume jueces predeterminados. Para habilitar quórum y la convocatoria formal de debate por parte del jurado, asigne los jueces de la ronda en administración.
            </p>
          </div>
        </div>
      )}

      {/* Not assigned judge notice */}
      {currentUser.role === 'judge' && hasAssignedPanel && !isCurrentUserAssignedJudge && (
        <div className="mb-4 p-4 rounded-2xl bg-slate-900 border border-slate-800 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
          <div>
            <span className="text-xs font-bold text-slate-300 block">
              Jurado no asignado a esta ronda
            </span>
            <p className="text-xs text-slate-400 mt-0.5">
              Usted está autenticado como juez ({currentUser.name}), pero no forma parte del panel asignado para calificar esta ronda.
            </p>
          </div>
        </div>
      )}

      {/* Step 3I: resolución revocada por reapertura o por resultado cambiado */}
      {hasRevokedTieResolution && (
        <div className="mb-6 p-4 sm:p-5 rounded-2xl bg-slate-900 border-2 border-amber-600/60">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0 border border-amber-500/40">
              <Scale className="w-6 h-6" />
            </div>
            <div className="flex-1">
              <span className="text-xs font-black uppercase tracking-widest text-amber-300 block">
                Resolución Anterior No Vigente
              </span>
              <p className="text-xs sm:text-sm text-slate-200 mt-1 leading-relaxed">
                La resolución de empate registrada{' '}
                {revokedTieResolutionReason || 'ya no corresponde al resultado vigente'}. No se
                aplica al ranking oficial y no autoriza la publicación. Se requiere una nueva
                deliberación humana para el empate vigente.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Official Human Jury Resolution Card (if resolved) */}
      {currentTieResolution && (
        <div className="mb-6 p-4 sm:p-5 rounded-2xl bg-slate-900 border-2 border-emerald-500/60 shadow-xl shadow-emerald-950/30">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/40 shadow-sm">
              <CheckCircle className="w-6 h-6" />
            </div>
            <div className="flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-widest text-emerald-400 block">
                  🏛️ Acta Oficial de Resolución Humana de Empate
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  {new Date(currentTieResolution.resolvedAt).toLocaleString()}
                </span>
              </div>
              <p className="text-xs sm:text-sm font-bold text-white mt-1">
                Método adoptado: {currentTieResolution.method === 'jury_deliberation' ? 'Deliberación y Consenso del Jurado' : 'Ronda de Desempate en Tarima'}
              </p>
              <p className="text-xs text-slate-300 mt-1">
                <strong className="text-amber-300">Justificación Técnica:</strong> "{currentTieResolution.justificationNotes}"
              </p>
              <div className="mt-2 pt-2 border-t border-slate-800 flex flex-wrap items-center gap-4 text-xs text-slate-400">
                <span>
                  <strong>Jueces Participantes:</strong>{' '}
                  {users
                    .filter((u) => currentTieResolution.participatingJudgeIds.includes(u.id))
                    .map((u) => u.name)
                    .join(', ') || currentTieResolution.participatingJudgeIds.join(', ')}
                </span>
                <span>
                  <strong>Puestos Asignados:</strong>{' '}
                  {currentTieResolution.resolvedRanking
                    .map((r) => {
                      const d = dancers.find((dn) => dn.id === r.participantId);
                      return `${d?.name || r.participantId} -> Puesto ${r.assignedRank}`;
                    })
                    .join(' | ')}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Automatic Tie Detection Banner (Final Round Awarded Positions) */}
      {isExplicitFinalRound && hasAssignedPanel && tieDetectionResult.hasDebateTies && !roundResultsSummary.tieResolutionApplied && !currentTieResolution && !userDismissedTieIds.includes(tieAlertDismissalKey) && (
        <div className="mb-6 p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-amber-950/80 via-slate-900 to-slate-900 border-2 border-amber-500 shadow-xl shadow-amber-950/40 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500 text-slate-950 font-black flex items-center justify-center shrink-0 shadow-lg">
              <Scale className="w-6 h-6" />
            </div>
            <div>
              <span className="text-xs font-black uppercase tracking-widest text-amber-400 block">
                ⚖️ Aviso de Empate en Puestos Premiados (Ronda Final)
              </span>
              <div className="space-y-1 mt-1">
                {tieDetectionResult.ties.filter((t) => t.requiresDebateNotification).map((t) => (
                  <p key={t.id} className="text-xs sm:text-sm font-bold text-white leading-tight">
                    Empate en {t.ranks.length > 2 ? 'los puestos' : 'el puesto'} {t.ranks.join(', ')} con calificación de <span className="text-amber-300 font-mono">{formatScore(t.tiedScore)}</span> pts.
                    {t.isLastMedalBoundaryTie && (
                      <span className="block text-[11px] font-normal text-amber-200/90 italic">
                        (Afecta el corte de la última medalla: puestos premiados 1 a {tieDetectionResult.lastAwardedRank})
                      </span>
                    )}
                  </p>
                ))}
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                ℹ️ Esta alerta es estrictamente informativa: no inicia ni resuelve el debate automáticamente. Cualquier juez asignado puede convocar al debate y los jueces deciden el desempate.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto shrink-0">
            {isCurrentUserAssignedJudge && (
              <button
                onClick={handleConvokeDebate}
                className="flex-1 md:flex-none px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs transition flex items-center justify-center gap-1.5 shadow-md"
              >
                <MessageSquare className="w-4 h-4 fill-slate-950" />
                <span>Convocar Mesa de Debate</span>
              </button>
            )}

            {isCurrentUserAssignedJudge && (
              <button
                onClick={() => {
                  const initialRanks: Record<string, number> = {};
                  tieDetectionResult.ties.forEach((t) => {
                    t.participantIds.forEach((pId, idx) => {
                      initialRanks[pId] = t.ranks[idx] || t.ranks[0];
                    });
                  });
                  setResolutionCustomRanks(initialRanks);
                  setResolutionParticipatingJudges(assignedJudges.map((u) => u.id));
                  setShowTieResolutionModal(true);
                }}
                className="flex-1 md:flex-none px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs transition flex items-center justify-center gap-1.5 shadow-md"
              >
                <FileCheck className="w-4 h-4" />
                <span>Registrar Resolución Humana</span>
              </button>
            )}

            <button
              onClick={() => handleDismissTieAlert(tieAlertDismissalKey)}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 text-xs font-semibold transition"
              title="Ocultar aviso para este usuario (no altera votos ni afecta a otros jurados)"
            >
              Descartar para mí
            </button>
          </div>
        </div>
      )}

      {/* Prominent Active Debate Alert Banner for Admin, SuperAdmin, and Judges */}
      {roundVotes.some((v) => !v.approved) && (
        <div className="mb-6 p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-rose-950/90 via-slate-900 to-slate-900 border-2 border-rose-500 shadow-xl shadow-rose-950/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-pulse">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-500 text-slate-950 font-black flex items-center justify-center shrink-0 shadow-lg">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <span className="text-xs font-black uppercase tracking-widest text-rose-400 block">
                🚨 Solicitud de Debate Activa
              </span>
              <div className="space-y-1.5 mt-1">
                {roundVotes
                  .filter((v) => !v.approved)
                  .map((v) => (
                    <p key={v.id} className="text-xs sm:text-sm font-bold text-white leading-tight">
                      El Juez <span className="text-amber-300 font-black">{v.judgeName}</span> quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3.
                      {v.notes && <span className="block text-xs font-normal text-slate-300 italic mt-0.5">"{v.notes}"</span>}
                    </p>
                  ))}
              </div>
            </div>
          </div>

          <button
            onClick={() => setActiveTab('debate')}
            className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-slate-950 font-black text-xs transition flex items-center justify-center gap-1.5 shrink-0 shadow-lg"
          >
            <MessageSquare className="w-4 h-4 fill-slate-950" />
            <span>Ir a la Mesa de Debate</span>
          </button>
        </div>
      )}

      {/* Conformity Voting Action Banner for Judges */}
      <div className="p-4 sm:p-5 rounded-2xl bg-slate-900 border border-slate-800 mb-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold text-amber-400 uppercase tracking-wider block">
            Dictamen del Jurado
          </span>
          <p className="text-xs text-slate-300 mt-0.5">
            {currentUser.role === 'judge' && hasAssignedPanel && !isCurrentUserAssignedJudge
              ? `Usted no forma parte del panel asignado para calificar esta ronda.`
              : !hasAssignedPanel && currentUser.role === 'judge'
              ? `Panel de jueces no configurado para esta ronda.`
              : currentUserVote
              ? currentUserVote.approved
                ? `Has registrado tu dictamen: Conforme con el podio final.`
                : `Has solicitado debate: El Juez ${currentUser.name} quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3.`
              : '¿Estás de acuerdo con este podio final o solicitas debate con la mesa de jueces?'}
          </p>
        </div>

        {((currentUser.role === 'judge' && isCurrentUserAssignedJudge) || isAdminOrSuper) && (
          <div className="flex items-center gap-2 w-full md:w-auto">
            <button
              onClick={() => handleVoteSubmit(true)}
              className={`flex-1 md:flex-none px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                currentUserVote?.approved
                  ? 'bg-emerald-500 text-slate-950 ring-2 ring-emerald-400 font-black'
                  : 'bg-emerald-950/60 hover:bg-emerald-900/60 text-emerald-300 border border-emerald-700/50'
              }`}
            >
              <ThumbsUp className="w-3.5 h-3.5" />
              <span>Estoy Conforme</span>
            </button>

            <button
              onClick={() => setShowNotesInput(true)}
              className={`flex-1 md:flex-none px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                currentUserVote && !currentUserVote.approved
                  ? 'bg-rose-500 text-slate-950 ring-2 ring-rose-400 font-black'
                  : 'bg-rose-950/60 hover:bg-rose-900/60 text-rose-300 border border-rose-700/50'
              }`}
            >
              <ThumbsDown className="w-3.5 h-3.5" />
              <span>En Desacuerdo / Debate</span>
            </button>
          </div>
        )}
      </div>

      {/* Centered Modal: Solicitar Debate sobre el Podio Final (Puestos 1, 2 y 3) */}
      {showNotesInput && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
          <div className="relative w-full max-w-lg mx-auto my-auto bg-slate-900 border-2 border-rose-500/50 rounded-3xl p-4 sm:p-6 shadow-2xl text-slate-100 flex flex-col ring-2 ring-rose-500/20 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 border border-rose-500/40 text-rose-400 flex items-center justify-center shrink-0 shadow-md">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-rose-400 block">
                    Mesa de Deliberación del Jurado
                  </span>
                  <h3 className="text-base sm:text-lg font-black text-white leading-tight">
                    Solicitud de Debate sobre el Podio
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowNotesInput(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 my-3 rounded-2xl bg-slate-950 border border-slate-800 text-xs space-y-1.5">
              <p className="font-bold text-amber-300">
                El Juez {currentUser.name} quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3
              </p>
              <p className="text-slate-400 leading-relaxed">
                Ronda: <strong className="text-white">{currentCategory?.name} / {currentModality?.name}</strong>.
                Indica tus argumentos o discrepancias técnicas para que los demás jueces y el administrador puedan deliberar en vivo:
              </p>
            </div>

            <div className="mb-4">
              <textarea
                value={voteNotes}
                onChange={(e) => setVoteNotes(e.target.value)}
                placeholder="Escribe aquí las observaciones o discrepancias (ej. notas muy reñidas, revisión de penalizaciones entre 1° y 2° lugar)..."
                rows={4}
                className="w-full p-3 bg-slate-950 border border-slate-700 rounded-2xl text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-rose-400 resize-none"
              />
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-2">
              <button
                type="button"
                onClick={() => setShowNotesInput(false)}
                className="w-full sm:flex-1 py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 font-bold text-xs transition"
              >
                Cancelar
              </button>

              <button
                type="button"
                onClick={async () => {
                  const notes = voteNotes.trim();
                  await handleVoteSubmit(false, notes);
                  if (notes) {
                    await onSendMessage(`🚨 Solicitud de Debate: El Juez ${currentUser.name} quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3. Motivo: "${notes}"`, false, selectedRound?.id);
                  } else {
                    await onSendMessage(`🚨 El Juez ${currentUser.name} quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3.`, false, selectedRound?.id);
                  }
                  setActiveTab('debate');
                }}
                className="w-full sm:flex-1 py-3 px-4 rounded-xl bg-rose-500 hover:bg-rose-400 text-slate-950 font-black text-xs shadow-lg transition flex items-center justify-center gap-1.5 active:scale-95"
              >
                <MessageSquare className="w-4 h-4 fill-slate-950" />
                <span>Confirmar y Abrir Debate</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Centered Modal: Registrar Resolución Humana del Jurado */}
      {showTieResolutionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
          <div className="relative w-full max-w-lg mx-auto my-auto bg-slate-900 border-2 border-emerald-500/50 rounded-3xl p-4 sm:p-6 shadow-2xl text-slate-100 flex flex-col ring-2 ring-emerald-500/20 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center shrink-0 shadow-md">
                  <FileCheck className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-400 block">
                    Acta Oficial del Jurado
                  </span>
                  <h3 className="text-base sm:text-lg font-black text-white leading-tight">
                    Registrar Resolución Humana de Empate
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowTieResolutionModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="my-3 space-y-3">
              {/* Method selection */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1.5">
                  Método de Resolución Adoptado por los Jueces:
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setResolutionMethod('jury_deliberation')}
                    className={`p-3 rounded-xl text-left border text-xs font-bold transition ${
                      resolutionMethod === 'jury_deliberation'
                        ? 'bg-emerald-950/80 border-emerald-500 text-emerald-200 ring-1 ring-emerald-400'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <span>Deliberación por Consenso</span>
                    <span className="block text-xs font-normal text-slate-400 mt-0.5">
                      Acuerdo técnico entre los jurados del panel
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setResolutionMethod('tie_breaker_round')}
                    className={`p-3 rounded-xl text-left border text-xs font-bold transition ${
                      resolutionMethod === 'tie_breaker_round'
                        ? 'bg-emerald-950/80 border-emerald-500 text-emerald-200 ring-1 ring-emerald-400'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <span>Ronda de Desempate en Tarima</span>
                    <span className="block text-xs font-normal text-slate-400 mt-0.5">
                      Evaluación de presentación en vivo
                    </span>
                  </button>
                </div>
              </div>

              {/* Participating judges selection */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">
                  Jueces Participantes en la Decisión:
                </label>
                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 max-h-32 overflow-y-auto space-y-1.5">
                  {(hasAssignedPanel ? assignedJudges : users.filter((u) => u.role === 'judge')).map((j) => {
                    const isChecked = resolutionParticipatingJudges.includes(j.id);
                    return (
                      <label key={j.id} className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setResolutionParticipatingJudges([...resolutionParticipatingJudges, j.id]);
                            } else {
                              setResolutionParticipatingJudges(resolutionParticipatingJudges.filter((id) => id !== j.id));
                            }
                          }}
                          className="rounded-sm border-slate-700 bg-slate-900 text-emerald-500 focus:ring-0"
                        />
                        <span>{j.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Ranking assignments for tied dancers */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">
                  Puestos Resueltos por el Jurado para los Participantes Empatados:
                </label>
                <div className="space-y-2">
                  {Array.from(new Set(tieDetectionResult.ties.flatMap((t) => t.participantIds))).map((pId) => {
                    const dancer = dancers.find((d) => d.id === pId);
                    return (
                      <div key={pId} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                        <span className="font-bold text-white truncate max-w-[220px]">
                          {dancer?.name || pId}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400 text-[11px]">Puesto asignado:</span>
                          <select
                            value={resolutionCustomRanks[pId] || 1}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              setResolutionCustomRanks({ ...resolutionCustomRanks, [pId]: val });
                            }}
                            className="px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-xs font-mono font-bold text-amber-300"
                          >
                            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => (
                              <option key={num} value={num}>
                                {num}°
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Justification text */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">
                  Justificación Técnica y Observaciones del Jurado:
                </label>
                <textarea
                  value={resolutionJustification}
                  onChange={(e) => setResolutionJustification(e.target.value)}
                  placeholder="Documente aquí la justificación de la decisión tomada por el jurado en tarima (ej. mayor dominio rítmico observado en la deliberación)..."
                  rows={3}
                  className="w-full p-3 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-emerald-400 resize-none"
                />
              </div>

              {resolutionError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-950/60 border border-red-800 text-xs text-red-200"
                >
                  {resolutionError}
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setShowTieResolutionModal(false)}
                className="w-full sm:flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 font-bold text-xs transition"
              >
                Cancelar
              </button>

              <button
                type="button"
                disabled={
                  savingResolution ||
                  !resolutionJustification.trim() ||
                  resolutionParticipatingJudges.length === 0
                }
                onClick={handleSaveResolution}
                className="w-full sm:flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-black text-xs transition shadow-lg"
              >
                {savingResolution ? 'Guardando…' : 'Guardar Resolución Oficial'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Tab Content */}
      {activeTab === 'podium' ? (
        <div>
          {rankedResults.length === 0 || roundResultsSummary.evaluatedCount === 0 || !hasAssignedPanel ? (
            <div className="text-center py-12 bg-slate-900 border border-slate-800 rounded-3xl">
              <Layers className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-300">
                {!hasAssignedPanel
                  ? 'No hay un panel de jueces asignado a esta modalidad.'
                  : 'Aún no hay calificaciones registradas para esta modalidad.'}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                {!hasAssignedPanel
                  ? 'Asigne jueces a la modalidad en la configuración para computar el podio oficial.'
                  : 'Los jueces deben ingresar a la pestaña "Calificar" para emitir sus puntuaciones.'}
              </p>
            </div>
          ) : (
            <div>
              {/* Top 3 Visual Olympic Podium Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
                {/* 2nd Place (Silver) */}
                {rankedResults[1] && rankedResults[1].rank > 0 && rankedResults[1].isPodium ? (
                  <div className="order-2 md:order-1 p-5 rounded-3xl bg-slate-900 border-2 border-slate-400/40 relative flex flex-col justify-between shadow-lg">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-slate-300 bg-slate-800 px-2.5 py-1 rounded-full border border-slate-600">
                          <Medal className="w-3.5 h-3.5 text-slate-300" />
                          {rankedResults[1].isTied ? `PUESTO ${rankedResults[1].rank} (EMPATE)` : '2° LUGAR - PLATA'}
                        </span>
                        {usesBibNumber && rankedResults[1].dancer.bibNumber && (
                          <span className="text-xs font-mono font-bold text-amber-400">
                            #{rankedResults[1].dancer.bibNumber}
                          </span>
                        )}
                      </div>
                      <h3 className="text-lg font-bold text-white mt-1">
                        {rankedResults[1].dancer.name}
                        {rankedResults[1].isTied && (
                          <span className="ml-2 text-xs font-bold text-amber-400 bg-amber-950/80 px-2 py-0.5 rounded-md border border-amber-700/60 inline-block align-middle">
                            Empatado
                          </span>
                        )}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {rankedResults[1].dancer.studioOrCountry || 'Independiente'}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-800 flex items-end justify-between">
                      <div>
                        <span className="text-xs text-slate-400 block">Total de Jueces</span>
                        <span className="text-xs font-mono text-slate-300">
                          {rankedResults[1].judgeCount} jueces
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-xs text-amber-400 uppercase tracking-wider block">
                          Puntaje Neto
                        </span>
                        <span className="text-2xl font-mono font-black text-white">
                          {formatScore(rankedResults[1].finalNetScore)}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="order-2 md:order-1 p-5 rounded-3xl bg-slate-900/40 border border-dashed border-slate-800 relative flex flex-col items-center justify-center text-center min-h-[220px]">
                    <Medal className="w-8 h-8 text-slate-400 mb-2 opacity-50" />
                    <span className="text-xs font-bold text-slate-400">2° Lugar - Plata</span>
                    <span className="text-[11px] text-slate-400 mt-1">Pendiente de calificación</span>
                  </div>
                )}

                {/* 1st Place (Gold - Hero Champion) */}
                {rankedResults[0] && rankedResults[0].rank > 0 && rankedResults[0].isPodium ? (
                  <div className="order-1 md:order-2 p-6 rounded-3xl bg-gradient-to-b from-amber-500/15 via-slate-900 to-slate-900 border-2 border-amber-400 relative flex flex-col justify-between shadow-2xl shadow-amber-500/10 md:-translate-y-2">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="flex items-center gap-1.5 text-xs font-black text-slate-950 bg-amber-400 px-3 py-1 rounded-full shadow-md">
                          <Crown className="w-4 h-4 fill-slate-950" />
                          {rankedResults[0].isTied ? `PUESTO ${rankedResults[0].rank} (EMPATE)` : '1° LUGAR - CAMPEÓN ORO'}
                        </span>
                        {usesBibNumber && rankedResults[0].dancer.bibNumber && (
                          <span className="text-sm font-mono font-black text-amber-400">
                            #{rankedResults[0].dancer.bibNumber}
                          </span>
                        )}
                      </div>
                      <h3 className="text-xl sm:text-2xl font-black text-white mt-2">
                        {rankedResults[0].dancer.name}
                        {rankedResults[0].isTied && (
                          <span className="ml-2 text-xs font-bold text-amber-400 bg-amber-950/80 px-2 py-0.5 rounded-md border border-amber-700/60 inline-block align-middle">
                            Empatado
                          </span>
                        )}
                      </h3>
                      <p className="text-xs text-amber-200/80 font-medium">
                        {rankedResults[0].dancer.studioOrCountry || 'Independiente'}
                      </p>
                    </div>

                    <div className="mt-6 pt-4 border-t border-amber-400/20 flex items-end justify-between">
                      <div>
                        <span className="text-xs text-slate-400 block">Total Jueces</span>
                        <span className="text-xs font-mono text-amber-400 font-bold">
                          {rankedResults[0].judgeCount} jueces
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-xs text-amber-400 uppercase tracking-wider font-bold block">
                          Puntaje Neto Final
                        </span>
                        <span className="text-3xl font-mono font-black text-amber-400">
                          {formatScore(rankedResults[0].finalNetScore)}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="order-1 md:order-2 p-6 rounded-3xl bg-slate-900/40 border border-dashed border-amber-500/30 relative flex flex-col items-center justify-center text-center min-h-[240px]">
                    <Crown className="w-10 h-10 text-amber-500/40 mb-2" />
                    <span className="text-sm font-black text-amber-400/70">1° Lugar - Campeón Oro</span>
                    <span className="text-xs text-slate-400 mt-1">Pendiente de calificación</span>
                  </div>
                )}

                {/* 3rd Place (Bronze) */}
                {rankedResults[2] && rankedResults[2].rank > 0 && rankedResults[2].isPodium ? (
                  <div className="order-3 p-5 rounded-3xl bg-slate-900 border-2 border-amber-700/50 relative flex flex-col justify-between shadow-lg">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-amber-400 bg-amber-950/60 px-2.5 py-1 rounded-full border border-amber-700/60">
                          <Medal className="w-3.5 h-3.5 text-amber-600" />
                          {rankedResults[2].isTied ? `PUESTO ${rankedResults[2].rank} (EMPATE)` : '3° LUGAR - BRONCE'}
                        </span>
                        {usesBibNumber && rankedResults[2].dancer.bibNumber && (
                          <span className="text-xs font-mono font-bold text-amber-400">
                            #{rankedResults[2].dancer.bibNumber}
                          </span>
                        )}
                      </div>
                      <h3 className="text-lg font-bold text-white mt-1">
                        {rankedResults[2].dancer.name}
                        {rankedResults[2].isTied && (
                          <span className="ml-2 text-xs font-bold text-amber-400 bg-amber-950/80 px-2 py-0.5 rounded-md border border-amber-700/60 inline-block align-middle">
                            Empatado
                          </span>
                        )}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {rankedResults[2].dancer.studioOrCountry || 'Independiente'}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-800 flex items-end justify-between">
                      <div>
                        <span className="text-xs text-slate-400 block">Total de Jueces</span>
                        <span className="text-xs font-mono text-slate-300">
                          {rankedResults[2].judgeCount} jueces
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-xs text-amber-400 uppercase tracking-wider block">
                          Puntaje Neto
                        </span>
                        <span className="text-2xl font-mono font-black text-white">
                          {formatScore(rankedResults[2].finalNetScore)}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="order-3 p-5 rounded-3xl bg-slate-900/40 border border-dashed border-slate-800 relative flex flex-col items-center justify-center text-center min-h-[220px]">
                    <Medal className="w-8 h-8 text-amber-800/40 mb-2" />
                    <span className="text-xs font-bold text-amber-600/70">3° Lugar - Bronce</span>
                    <span className="text-[11px] text-slate-400 mt-1">Pendiente de calificación</span>
                  </div>
                )}
              </div>

              {/* Official Recognitions (Positions 4 to lastAwardedRank) */}
              {tieDetectionResult.lastAwardedRank > 3 && (
                <div className="mb-8">
                <div className="flex items-center gap-2 mb-3">
                  <Medal className="w-4 h-4 text-slate-400" />
                  <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
                    Cuadro de Honor & Reconocimientos Oficiales (Top 4 al {tieDetectionResult.lastAwardedRank > 10 ? tieDetectionResult.lastAwardedRank : 10})
                  </h3>
                </div>

                <div className="space-y-2">
                  {rankedResults
                    .filter((item) => !item.didNotShow && item.rank > 3 && item.isRecognition)
                    .map((item) => {
                    const isExpanded = expandedDancerId === item.dancer.id;

                    return (
                      <div
                        key={item.dancer.id}
                        className="rounded-2xl bg-slate-900 border border-slate-800 p-4 hover:border-slate-700 transition"
                      >
                        <div
                          className="flex items-center justify-between cursor-pointer"
                          onClick={() => setExpandedDancerId(isExpanded ? null : item.dancer.id)}
                        >
                          <div className="flex items-center gap-3">
                            <span className="min-w-8 h-8 px-1.5 rounded-xl bg-slate-800 text-slate-300 font-mono font-bold text-sm flex items-center justify-center shrink-0">
                              #{item.rank}
                            </span>
                            <div>
                              <div className="flex items-center gap-2">
                                {usesBibNumber && item.dancer.bibNumber && item.dancer.bibNumber.trim() !== '' && (
                                  <span className="text-xs font-mono text-amber-400">
                                    Dorsal #{item.dancer.bibNumber}
                                  </span>
                                )}
                                <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                  <span>{item.dancer.name}</span>
                                  {item.isTied && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-950 border border-amber-700/60 text-amber-300 text-xs font-bold">
                                      Empatado
                                    </span>
                                  )}
                                </h4>
                              </div>
                              <p className="text-[11px] text-slate-400">
                                {item.dancer.studioOrCountry || 'Independiente'} · {item.judgeCount} jueces evaluaron
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-4">
                            <div className="text-right">
                              <span className="text-xs text-slate-400 block uppercase">
                                Puntaje Neto
                              </span>
                              <span className="text-base sm:text-lg font-mono font-bold text-white">
                                {formatScore(item.finalNetScore)}
                              </span>
                            </div>
                            <span className="text-xs text-amber-400 font-semibold">
                              {isExpanded ? 'Ocultar' : 'Ver detalle'}
                            </span>
                          </div>
                        </div>

                        {/* Expandable Judge-by-Judge breakdown */}
                        {isExpanded && (
                          <div className="mt-3 pt-3 border-t border-slate-800 text-xs">
                            <span className="text-[11px] text-slate-400 font-semibold block mb-2">
                              Desglose de notas por juez:
                            </span>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {item.judgeScores.map((js, idx) => (
                                <div
                                  key={idx}
                                  className="p-2.5 rounded-xl bg-slate-950 border border-slate-800/80 flex items-center justify-between"
                                >
                                  <div>
                                    <span className="font-semibold text-slate-200 block">
                                      {js.judgeName}
                                    </span>
                                    <span className="text-xs text-slate-400 font-mono">
                                      Criterios: {formatScore(js.criteriaTotal)}
                                      {js.penalty > 0 && ` | Deducción: -${formatScore(js.penalty)}`}
                                    </span>
                                  </div>
                                  <span className="font-mono font-bold text-amber-400">
                                    {formatScore(js.netScore)} pts
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {rankedResults.filter((item) => !item.didNotShow && item.rank > 3 && item.isRecognition).length === 0 && (
                    <div className="p-4 rounded-xl bg-slate-900/50 border border-slate-800/50 text-xs text-slate-400 text-center">
                      No hay participantes adicionales en el cuadro de honor para esta ronda.
                    </div>
                  )}
                </div>
              </div>
            )}

              {/* Participantes en espera de calificación */}
              {rankedResults.some((r) => !r.didNotShow && r.judgeCount === 0) && (
                <div className="mb-8 pt-4 border-t border-slate-800">
                  <div className="flex items-center gap-2 mb-3">
                    <Layers className="w-4 h-4 text-slate-400" />
                    <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
                      Participantes pendientes de calificación ({rankedResults.filter((r) => !r.didNotShow && r.judgeCount === 0).length})
                    </h3>
                  </div>
                  <div className="space-y-2">
                    {rankedResults
                      .filter((item) => !item.didNotShow && item.judgeCount === 0)
                      .map((item) => (
                        <div
                          key={item.dancer.id}
                          className="rounded-2xl bg-slate-900/60 border border-slate-800 p-4 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3">
                            <span className="w-8 h-8 rounded-xl bg-slate-800 text-slate-400 font-mono text-xs flex items-center justify-center shrink-0">
                              -
                            </span>
                            <div>
                              <div className="flex items-center gap-2">
                                {usesBibNumber && item.dancer.bibNumber && item.dancer.bibNumber.trim() !== '' && (
                                  <span className="text-xs font-mono text-slate-400">
                                    Dorsal #{item.dancer.bibNumber}
                                  </span>
                                )}
                                <h4 className="text-sm font-bold text-slate-300">
                                  {item.dancer.name}
                                </h4>
                              </div>
                              <p className="text-[11px] text-slate-400">
                                {item.dancer.studioOrCountry || 'Independiente'}
                              </p>
                            </div>
                          </div>
                          <span className="px-3 py-1 rounded-full bg-slate-800 text-slate-400 text-xs font-medium">
                            En espera del jurado
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* Participants that did not show up (Puntaje 0 - No se presentó) */}
              {rankedResults.some((r) => r.didNotShow) && (
                <div className="mt-8 pt-6 border-t border-slate-800">
                  <div className="flex items-center gap-2 mb-3">
                    <XCircle className="w-4 h-4 text-rose-400" />
                    <h3 className="text-sm font-bold text-rose-300 uppercase tracking-wider">
                      Participantes que no se presentaron en tarima ({rankedResults.filter((r) => r.didNotShow).length})
                    </h3>
                  </div>

                  <div className="space-y-2">
                    {rankedResults
                      .filter((item) => item.didNotShow)
                      .map((item) => (
                        <div
                          key={item.dancer.id}
                          className="rounded-2xl bg-rose-950/20 border border-rose-900/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3">
                            <span className="w-8 h-8 rounded-xl bg-rose-950 border border-rose-800/80 text-rose-300 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                              0.00
                            </span>
                            <div>
                              <div className="flex items-center gap-2">
                                <h4 className="text-sm font-bold text-white">
                                  {item.dancer.name}
                                </h4>
                              </div>
                              <p className="text-[11px] text-slate-400">
                                {item.dancer.studioOrCountry || 'Artista Independiente'}
                              </p>
                            </div>
                          </div>

                          <span className="px-3 py-1 rounded-full bg-rose-950/80 text-rose-300 border border-rose-800 text-xs font-bold flex items-center gap-1.5 self-start sm:self-center">
                            <XCircle className="w-3.5 h-3.5 text-rose-400" />
                            <span>Artista o Grupo no se presentó</span>
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : activeTab === 'debate' ? (
        /* Live Debate and Deliberation Feed - Centered & Fully Responsive on Mobile & Tablets */
        <div className="max-w-3xl mx-auto w-full bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 shadow-xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800 mb-4">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Mesa de Debate & Deliberación en Vivo</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Canal exclusivo para que los {judgeUsers.length} jueces y la administración debatan resultados
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-400 bg-slate-950 px-3 py-1 rounded-full border border-slate-800 self-start sm:self-auto shrink-0">
              <Users className="w-3.5 h-3.5 text-amber-400" />
              <span>{judgeUsers.length} jueces activos</span>
            </div>
          </div>

          {/* Messages list */}
          <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1 sm:pr-2 mb-4">
            {roundMessages.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-xs px-4">
                <MessageSquare className="w-8 h-8 text-slate-400 mx-auto mb-2 opacity-50" />
                <p className="font-semibold text-slate-400">No hay mensajes aún en esta deliberación.</p>
                <p className="text-slate-400 mt-1">Puedes iniciar la discusión sobre las notas del podio con los demás jueces.</p>
              </div>
            ) : (
              roundMessages.map((msg) => {
                const isMe = msg.userId === currentUser.id;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-1.5 mb-1 text-xs text-slate-400 px-1">
                      <span className="font-bold text-slate-300">{msg.userName}</span>
                      <span>·</span>
                      <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div
                      className={`max-w-[88%] sm:max-w-md p-3 rounded-2xl text-xs leading-relaxed break-words shadow-sm ${
                        isMe
                          ? 'bg-amber-400 text-slate-950 font-medium rounded-tr-xs'
                          : 'bg-slate-950 text-slate-200 border border-slate-800 rounded-tl-xs'
                      }`}
                    >
                      {msg.message}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Message input */}
          <form onSubmit={handleSendChat} className="flex items-center gap-2 pt-3 border-t border-slate-800">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={`Escribe un mensaje como ${currentUser.name}...`}
              className="flex-1 min-w-0 px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={!chatInput.trim()}
              className="px-3.5 sm:px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shrink-0 shadow-sm"
            >
              <Send className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Enviar</span>
            </button>
          </form>
        </div>
      ) : (
        /* Detailed Penalties Audit Table (Visible to Admin and Super Admin) */
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800 mb-5">
            <div>
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-rose-400" />
                <h3 className="text-base font-bold text-white">
                  Auditoría e Historial de Penalizaciones
                </h3>
                <span className="text-xs font-bold uppercase tracking-wider bg-rose-950/60 text-rose-300 border border-rose-800/60 px-2 py-0.5 rounded-full">
                  Exclusivo Admin & SuperAdmin
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Visualización detallada de qué juez aplicó cada deducción para máxima transparencia durante el debate
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={exportPenaltiesToExcel}
                disabled={filteredPenalties.length === 0}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-emerald-400 flex items-center gap-1.5 transition"
                title="Exportar auditoría a Excel"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Exportar Excel</span>
              </button>
            </div>
          </div>

          {/* Scope Filters & Search Controls */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowAllRoundsPenalties(false)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  !showAllRoundsPenalties
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                Esta Ronda ({currentCategory?.name.slice(0, 15)}...)
              </button>
              <button
                onClick={() => setShowAllRoundsPenalties(true)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  showAllRoundsPenalties
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                Todas las Rondas
              </button>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={penaltySearch}
                onChange={(e) => setPenaltySearch(e.target.value)}
                placeholder="Buscar por juez, bailarín, dorsal..."
                className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-rose-400"
              />
            </div>
          </div>

          {/* Penalties Table */}
          {filteredPenalties.length === 0 ? (
            <div className="text-center py-12 bg-slate-950/50 rounded-2xl border border-slate-800/60">
              <CheckCircle className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-300">
                No se registran penalizaciones en este criterio de búsqueda.
              </p>
              <p className="text-xs text-slate-400 mt-1">
                {showAllRoundsPenalties
                  ? 'Ningún juez ha aplicado penalizaciones en toda la competencia.'
                  : 'Ningún juez ha aplicado penalizaciones en esta categoría y modalidad.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto max-w-full rounded-2xl border border-slate-800">
              <table className="w-full min-w-[640px] text-left text-xs text-slate-200">
                <thead className="bg-slate-950 text-slate-400 font-semibold border-b border-slate-800">
                  <tr>
                    <th className="py-3 px-3">Bailarín / Dorsal</th>
                    <th className="py-3 px-3">Categoría & Modalidad</th>
                    <th className="py-3 px-3">Juez que Penalizó</th>
                    <th className="py-3 px-3 text-center">Deducción</th>
                    <th className="py-3 px-3">Motivo de la Falta</th>
                    <th className="py-3 px-3 text-right">Nota Base → Neta</th>
                    <th className="py-3 px-3 text-right">Hora</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredPenalties.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-850/60 transition">
                      <td className="py-3 px-3">
                        <div className="font-bold text-white flex items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 font-mono text-[11px] font-bold">
                            #{item.dancerBib}
                          </span>
                          <span>{item.dancerName}</span>
                        </div>
                        {item.dancerStudio && (
                          <span className="text-[11px] text-slate-400 block">
                            {item.dancerStudio}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span className="text-slate-300 block font-medium">
                          {item.categoryName}
                        </span>
                        <span className="text-xs text-amber-400/80 block">
                          {item.modalityName}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="font-semibold text-white block">
                          {item.judgeName}
                        </span>
                        <span className="text-xs text-slate-400 font-mono">
                          ID: {item.judgeId}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span className="px-2.5 py-1 rounded-lg bg-rose-950/80 text-rose-300 border border-rose-800/60 font-mono font-bold text-xs inline-block">
                          -{formatScore(item.penalty)} pts
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="p-1 px-2 rounded-md bg-slate-950 text-slate-300 border border-slate-800 text-[11px] font-medium inline-block max-w-xs truncate">
                          {item.penaltyReason}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono">
                        <span className="text-slate-400 text-[11px]">
                          {formatScore(item.criteriaTotal)}
                        </span>
                        <span className="text-slate-400 mx-1">→</span>
                        <span className="font-bold text-amber-400">
                          {formatScore(item.finalScore)}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right text-[11px] text-slate-400 font-mono">
                        {new Date(item.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
