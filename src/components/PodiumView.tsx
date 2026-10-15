import React, { useState, useMemo } from 'react';
import {
  Category,
  Modality,
  Dancer,
  ScoreSubmission,
  User,
  PodiumVote,
  DebateMessage,
  DancerResult,
} from '../types/scoring';
import { formatScore } from '../utils/numberParser';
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
} from 'lucide-react';
import * as XLSX from 'xlsx';

interface PodiumViewProps {
  categories: Category[];
  dancers: Dancer[];
  scores: ScoreSubmission[];
  users: User[];
  podiumVotes: PodiumVote[];
  debateMessages: DebateMessage[];
  currentUser: User;
  onVote: (approved: boolean, notes?: string) => Promise<void>;
  onSendMessage: (text: string) => Promise<void>;
  selectedCategoryId: string;
  selectedModalityId: string;
  onSelectRound: (catId: string, modId: string) => void;
}

export const PodiumView: React.FC<PodiumViewProps> = ({
  categories,
  dancers,
  scores,
  users,
  podiumVotes,
  debateMessages,
  currentUser,
  onVote,
  onSendMessage,
  selectedCategoryId,
  selectedModalityId,
  onSelectRound,
}) => {
  const [activeTab, setActiveTab] = useState<'podium' | 'debate' | 'penalties'>('podium');
  const [chatInput, setChatInput] = useState('');
  const [voteNotes, setVoteNotes] = useState('');
  const [showNotesInput, setShowNotesInput] = useState(false);
  const [expandedDancerId, setExpandedDancerId] = useState<string | null>(null);
  const [penaltySearch, setPenaltySearch] = useState('');
  const [showAllRoundsPenalties, setShowAllRoundsPenalties] = useState(false);

  const isAdminOrSuper = currentUser.role === 'admin' || currentUser.role === 'superadmin';

  const roundKey = `${selectedCategoryId}_${selectedModalityId}`;
  const currentCategory = categories.find((c) => c.id === selectedCategoryId) || categories[0];
  const currentModality = currentCategory?.modalities.find((m) => m.id === selectedModalityId) || currentCategory?.modalities[0];

  const isSalsaMode = useMemo(() => {
    const catName = currentCategory?.name?.toLowerCase() || '';
    const modName = currentModality?.name?.toLowerCase() || '';
    const isSalsaKeyword = catName.includes('salsa') || modName.includes('salsa');
    const showDorsalPref = typeof window !== 'undefined' ? localStorage.getItem('danza_show_dorsal') === 'true' : false;
    return isSalsaKeyword || !showDorsalPref;
  }, [currentCategory, currentModality]);
  // Dancers in this round
  const roundDancers = useMemo(() => {
    if (!currentCategory || !currentModality) return [];
    return dancers.filter(
      (d) => d.categoryId === currentCategory.id && d.modalityId === currentModality.id
    );
  }, [dancers, currentCategory, currentModality]);

  // Calculate accumulated sum of all judges' submissions for each dancer
  const rankedResults: DancerResult[] = useMemo(() => {
    if (roundDancers.length === 0) return [];

    const list: DancerResult[] = roundDancers.map((dancer) => {
      // Find all scores for this dancer
      const dancerScores = scores.filter((s) => s.dancerId === dancer.id);

      const judgeBreakdown = dancerScores.map((s) => {
        // If criteriaTotal in legacy submission was > 10, normalize to scale 5.00 - 10.00
        const criteriaTotal = s.totalCriteria > 10 ? Math.round((s.totalCriteria / 10) * 100) / 100 : s.totalCriteria;
        const penalty = s.penalty;
        const netScore = s.finalScore > 10 ? Math.max(0, Math.round((criteriaTotal - penalty) * 100) / 100) : s.finalScore;

        return {
          judgeId: s.judgeId,
          judgeName: s.judgeName,
          criteriaTotal,
          penalty,
          penaltyReason: s.penaltyReason,
          netScore,
        };
      });

      const totalAccumulated = judgeBreakdown.reduce((acc, curr) => acc + curr.criteriaTotal, 0);
      const totalPenalties = judgeBreakdown.reduce((acc, curr) => acc + curr.penalty, 0);
      const judgeCount = dancerScores.length;

      const isAbsent = dancer.didNotShow || dancerScores.some((s) => s.didNotShow);

      // Net score strictly on 5.00 - 10.00 scale (average of judges' net evaluations)
      // When 1 judge scores 8.00 with 0.3 penalty, net is 7.70. Bounded to [5.00, 10.00]
      // If absent ("No se presentó"), net score is always 0.00
      const finalNetScore = isAbsent
        ? 0
        : judgeCount > 0
        ? Math.min(10.0, Math.max(5.0, Math.round(((totalAccumulated - totalPenalties) / judgeCount) * 100) / 100))
        : 0;

      return {
        dancer,
        categoryName: currentCategory?.name || '',
        modalityName: currentModality?.name || '',
        judgeCount,
        judgeScores: judgeBreakdown,
        totalAccumulated: isAbsent ? 0 : Math.round(totalAccumulated * 100) / 100,
        totalPenalties: Math.round(totalPenalties * 100) / 100,
        finalNetScore,
        rank: 0,
        isPodium: false,
        isRecognition: false,
        didNotShow: isAbsent,
      };
    });

    // Sort: absent participants always placed at the end; others descending by finalNetScore
    list.sort((a, b) => {
      if (a.didNotShow && !b.didNotShow) return 1;
      if (!a.didNotShow && b.didNotShow) return -1;
      return b.finalNetScore - a.finalNetScore;
    });

    // Assign rank (absent participants do not take podium positions)
    let validRank = 1;
    list.forEach((item) => {
      if (item.didNotShow) {
        item.rank = 0;
        item.isPodium = false;
        item.isRecognition = false;
      } else {
        item.rank = validRank;
        item.isPodium = validRank <= 3;
        item.isRecognition = validRank > 3 && validRank <= 10;
        validRank++;
      }
    });

    return list;
  }, [roundDancers, scores, currentCategory, currentModality]);

  // Votes for this round
  const roundVotes = useMemo(() => {
    return podiumVotes.filter((v) => v.roundKey === roundKey);
  }, [podiumVotes, roundKey]);

  const currentUserVote = roundVotes.find((v) => v.judgeId === currentUser.id);

  const votesSummary = useMemo(() => {
    const agreed = roundVotes.filter((v) => v.approved).length;
    const disagreed = roundVotes.filter((v) => !v.approved).length;
    return { agreed, disagreed, total: roundVotes.length };
  }, [roundVotes]);

  // Messages for this round
  const roundMessages = useMemo(() => {
    return debateMessages
      .filter((m) => m.roundKey === roundKey)
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }, [debateMessages, roundKey]);

  // Active judges count
  const judgeUsers = users.filter((u) => u.role === 'judge');

  // Detailed penalties history for admin and super admin auditing
  const penaltiesHistory = useMemo(() => {
    const roundDancerIds = new Set(roundDancers.map((d) => d.id));
    const targetScores = showAllRoundsPenalties
      ? scores.filter((s) => s.penalty > 0)
      : scores.filter((s) => roundDancerIds.has(s.dancerId) && s.penalty > 0);

    return targetScores
      .map((s) => {
        const dancer = dancers.find((d) => d.id === s.dancerId);
        const cat = categories.find((c) => c.id === dancer?.categoryId);
        const mod = cat?.modalities.find((m) => m.id === dancer?.modalityId);
        const criteriaTotal = s.totalCriteria > 10 ? Math.round((s.totalCriteria / 10) * 100) / 100 : s.totalCriteria;
        const netScore = s.finalScore > 10 ? Math.max(0, Math.round((criteriaTotal - s.penalty) * 100) / 100) : s.finalScore;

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
  }, [scores, roundDancers, dancers, categories, showAllRoundsPenalties]);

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

  const exportPenaltiesToExcel = () => {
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
      `Auditoria_Penalizaciones_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const text = chatInput.trim();
    await onSendMessage(text);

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
    await onVote(approved, notesToSave);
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

  const exportPodiumToExcel = () => {
    if (rankedResults.length === 0) return;

    const data = rankedResults.map((r) => ({
      Posición: r.rank <= 3 ? `Puesto ${r.rank} (Podio)` : `Puesto ${r.rank} (Reconocimiento)`,
      Dorsal: r.dancer.bibNumber,
      Artista: r.dancer.name,
      Categoría: r.categoryName,
      Modalidad: r.modalityName,
      Academia: r.dancer.studioOrCountry || '',
      'Jueces Evaluaron': r.judgeCount,
      'Sumatoria Criterios': r.totalAccumulated,
      'Total Deducciones': r.totalPenalties,
      'Puntaje Neto Final': r.finalNetScore,
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Resultados_Podio');
    XLSX.writeFile(
      workbook,
      `Podio_${currentCategory?.name || 'Cat'}_${currentModality?.name || 'Mod'}.xlsx`
    );
  };

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-4 py-6 pb-24 max-w-full overflow-x-hidden">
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
            className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs font-semibold text-white focus:outline-hidden focus:border-amber-400"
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
              className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs font-semibold text-amber-400 focus:outline-hidden focus:border-amber-400"
            >
              {currentCategory.modalities.map((m) => (
                <option key={m.id} value={m.id}>
                  Mod: {m.name}
                </option>
              ))}
            </select>
          )}

          {isAdminOrSuper && (
            <button
              onClick={exportPodiumToExcel}
              className="px-3 py-2 rounded-xl bg-emerald-950/80 hover:bg-emerald-900 text-emerald-300 border border-emerald-700/60 text-xs font-bold transition flex items-center gap-1.5 shrink-0 shadow-sm"
              title="EXPORTAR RESULTADOS A EXCEL"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              <span>EXPORTAR RESULTADOS A EXCEL</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs: Podium View vs Live Debate */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3 mb-6">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
          <button
            onClick={() => setActiveTab('podium')}
            className={`flex-1 sm:flex-none px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center sm:justify-start gap-1.5 shrink-0 ${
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
            className={`flex-1 sm:flex-none px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center sm:justify-start gap-1.5 relative shrink-0 ${
              activeTab === 'debate'
                ? 'bg-amber-400 text-slate-950 shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span className="truncate">Mesa de Debate</span>
            {roundMessages.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500/30 text-amber-300 text-[10px] font-bold shrink-0">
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
                <span className="px-1.5 py-0.2 rounded-full bg-rose-950 text-rose-200 text-[10px] font-mono border border-rose-800 shrink-0">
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

      {/* Prominent Active Debate Alert Banner for Admin, SuperAdmin, and Judges */}
      {roundVotes.some((v) => !v.approved) && (
        <div className="mb-6 p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-rose-950/90 via-slate-900 to-slate-900 border-2 border-rose-500 shadow-xl shadow-rose-950/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-pulse">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-500 text-slate-950 font-black flex items-center justify-center shrink-0 shadow-lg">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-rose-400 block">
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
            {currentUserVote
              ? currentUserVote.approved
                ? `Has registrado tu dictamen: Conforme con el podio final.`
                : `Has solicitado debate: El Juez ${currentUser.name} quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3.`
              : '¿Estás de acuerdo con este podio final o solicitas debate con la mesa de jueces?'}
          </p>
        </div>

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
                  <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400 block">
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
                    await onSendMessage(`🚨 Solicitud de Debate: El Juez ${currentUser.name} quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3. Motivo: "${notes}"`);
                  } else {
                    await onSendMessage(`🚨 El Juez ${currentUser.name} quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3.`);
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

      {/* Main Tab Content */}
      {activeTab === 'podium' ? (
        <div>
          {rankedResults.length === 0 ? (
            <div className="text-center py-12 bg-slate-900 border border-slate-800 rounded-3xl">
              <Layers className="w-8 h-8 text-slate-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-300">
                Aún no hay calificaciones registradas para esta modalidad.
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Los jueces deben ingresar a la pestaña "Calificar" para emitir sus puntuaciones.
              </p>
            </div>
          ) : (
            <div>
              {/* Top 3 Visual Olympic Podium Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
                {/* 2nd Place (Silver) */}
                {rankedResults[1] && (
                  <div className="order-2 md:order-1 p-5 rounded-3xl bg-slate-900 border-2 border-slate-400/40 relative flex flex-col justify-between shadow-lg">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-slate-300 bg-slate-800 px-2.5 py-1 rounded-full border border-slate-600">
                          <Medal className="w-3.5 h-3.5 text-slate-300" />
                          2° LUGAR - PLATA
                        </span>
                        {!isSalsaMode && rankedResults[1].dancer.bibNumber && (
                          <span className="text-xs font-mono font-bold text-amber-400">
                            #{rankedResults[1].dancer.bibNumber}
                          </span>
                        )}
                      </div>
                      <h3 className="text-lg font-bold text-white mt-1">
                        {rankedResults[1].dancer.name}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {rankedResults[1].dancer.studioOrCountry || 'Independiente'}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-800 flex items-end justify-between">
                      <div>
                        <span className="text-[10px] text-slate-400 block">Total de Jueces</span>
                        <span className="text-xs font-mono text-slate-300">
                          {rankedResults[1].judgeCount} jueces
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-amber-400 uppercase tracking-wider block">
                          Puntaje Neto
                        </span>
                        <span className="text-2xl font-mono font-black text-white">
                          {formatScore(rankedResults[1].finalNetScore)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* 1st Place (Gold - Hero Champion) */}
                {rankedResults[0] && (
                  <div className="order-1 md:order-2 p-6 rounded-3xl bg-gradient-to-b from-amber-500/15 via-slate-900 to-slate-900 border-2 border-amber-400 relative flex flex-col justify-between shadow-2xl shadow-amber-500/10 md:-translate-y-2">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="flex items-center gap-1.5 text-xs font-black text-slate-950 bg-amber-400 px-3 py-1 rounded-full shadow-md">
                          <Crown className="w-4 h-4 fill-slate-950" />
                          1° LUGAR - CAMPEÓN ORO
                        </span>
                        {!isSalsaMode && rankedResults[0].dancer.bibNumber && (
                          <span className="text-sm font-mono font-black text-amber-400">
                            #{rankedResults[0].dancer.bibNumber}
                          </span>
                        )}
                      </div>
                      <h3 className="text-xl sm:text-2xl font-black text-white mt-2">
                        {rankedResults[0].dancer.name}
                      </h3>
                      <p className="text-xs text-amber-200/80 font-medium">
                        {rankedResults[0].dancer.studioOrCountry || 'Independiente'}
                      </p>
                    </div>

                    <div className="mt-6 pt-4 border-t border-amber-400/20 flex items-end justify-between">
                      <div>
                        <span className="text-[10px] text-slate-400 block">Total Jueces</span>
                        <span className="text-xs font-mono text-amber-400 font-bold">
                          {rankedResults[0].judgeCount} jueces
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-amber-400 uppercase tracking-wider font-bold block">
                          Puntaje Neto Final
                        </span>
                        <span className="text-3xl font-mono font-black text-amber-400">
                          {formatScore(rankedResults[0].finalNetScore)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* 3rd Place (Bronze) */}
                {rankedResults[2] && (
                  <div className="order-3 p-5 rounded-3xl bg-slate-900 border-2 border-amber-700/50 relative flex flex-col justify-between shadow-lg">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-amber-400 bg-amber-950/60 px-2.5 py-1 rounded-full border border-amber-700/60">
                          <Medal className="w-3.5 h-3.5 text-amber-600" />
                          3° LUGAR - BRONCE
                        </span>
                        {!isSalsaMode && rankedResults[2].dancer.bibNumber && (
                          <span className="text-xs font-mono font-bold text-amber-400">
                            #{rankedResults[2].dancer.bibNumber}
                          </span>
                        )}
                      </div>
                      <h3 className="text-lg font-bold text-white mt-1">
                        {rankedResults[2].dancer.name}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {rankedResults[2].dancer.studioOrCountry || 'Independiente'}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-800 flex items-end justify-between">
                      <div>
                        <span className="text-[10px] text-slate-400 block">Total de Jueces</span>
                        <span className="text-xs font-mono text-slate-300">
                          {rankedResults[2].judgeCount} jueces
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-amber-400 uppercase tracking-wider block">
                          Puntaje Neto
                        </span>
                        <span className="text-2xl font-mono font-black text-white">
                          {formatScore(rankedResults[2].finalNetScore)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 7 Official Recognitions (Positions 4 to 10) */}
              <div className="mb-8">
                <div className="flex items-center gap-2 mb-3">
                  <Medal className="w-4 h-4 text-slate-400" />
                  <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
                    Cuadro de Honor & 7 Reconocimientos Oficiales (Top 4 al 10)
                  </h3>
                </div>

                <div className="space-y-2">
                  {rankedResults.slice(3, 10).map((item) => {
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
                            <span className="w-8 h-8 rounded-xl bg-slate-800 text-slate-300 font-mono font-bold text-sm flex items-center justify-center shrink-0">
                              #{item.rank}
                            </span>
                            <div>
                              <div className="flex items-center gap-2">
                                {!isSalsaMode && item.dancer.bibNumber && item.dancer.bibNumber.trim() !== '' && (
                                  <span className="text-xs font-mono text-amber-400">
                                    Dorsal #{item.dancer.bibNumber}
                                  </span>
                                )}
                                <h4 className="text-sm font-bold text-white">
                                  {item.dancer.name}
                                </h4>
                              </div>
                              <p className="text-[11px] text-slate-400">
                                {item.dancer.studioOrCountry || 'Independiente'} · {item.judgeCount} jueces evaluaron
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-4">
                            <div className="text-right">
                              <span className="text-[10px] text-slate-500 block uppercase">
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
                                    <span className="text-[10px] text-slate-500 font-mono">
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

                  {rankedResults.filter((r) => !r.didNotShow).length <= 3 && (
                    <div className="p-4 rounded-xl bg-slate-900/50 border border-slate-800/50 text-xs text-slate-500 text-center">
                      No hay suficientes participantes registrados para llenar las 7 posiciones de reconocimiento adicionales.
                    </div>
                  )}
                </div>
              </div>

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
              <div className="text-center py-12 text-slate-500 text-xs px-4">
                <MessageSquare className="w-8 h-8 text-slate-600 mx-auto mb-2 opacity-50" />
                <p className="font-semibold text-slate-400">No hay mensajes aún en esta deliberación.</p>
                <p className="text-slate-500 mt-1">Puedes iniciar la discusión sobre las notas del podio con los demás jueces.</p>
              </div>
            ) : (
              roundMessages.map((msg) => {
                const isMe = msg.userId === currentUser.id;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-1.5 mb-1 text-[10px] text-slate-400 px-1">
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
                <span className="text-[10px] font-bold uppercase tracking-wider bg-rose-950/60 text-rose-300 border border-rose-800/60 px-2 py-0.5 rounded-full">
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
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5 pointer-events-none" />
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
              <p className="text-xs text-slate-500 mt-1">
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
                          <span className="text-[11px] text-slate-500 block">
                            {item.dancerStudio}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span className="text-slate-300 block font-medium">
                          {item.categoryName}
                        </span>
                        <span className="text-[10px] text-amber-400/80 block">
                          {item.modalityName}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="font-semibold text-white block">
                          {item.judgeName}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono">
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
                        <span className="text-slate-600 mx-1">→</span>
                        <span className="font-bold text-amber-400">
                          {formatScore(item.finalScore)}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right text-[11px] text-slate-500 font-mono">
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
