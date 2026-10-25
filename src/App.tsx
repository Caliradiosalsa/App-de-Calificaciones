/**
 * DanzaJuez Pro - PWA Dance Scoring System
 * Main application component.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  User,
  Category,
  Criterion,
  Dancer,
  ScoreSubmission,
  PodiumVote,
  DebateMessage,
  AppDatabaseState,
  CompetitionSettings,
  getEffectiveMinScore,
  getEffectivePenaltyDefinitions,
  isDancerOfficiallyAbsent,
  ScoreReviewRequest,
} from './types/scoring';
import { FileText, Check, X, AlertTriangle, Clock } from 'lucide-react';
import { api } from './services/api';
import { resolveEffectiveRoundPanel } from './services/judgePanelEngine';
import { isLegacyDefaultRound, resolveScoringRound } from './services/roundScope';
import {
  detectProvisionalTies,
  ProvisionalTieAlertItem,
  shouldNotifyJudgeOfConvocation,
} from './utils/scoringCalculations';
import { notificationService } from './services/notifications';
import { Header } from './components/Header';
import { LoginModal } from './components/LoginModal';
import { CategoryModalitySelector } from './components/CategoryModalitySelector';
import { ScoringSheet } from './components/ScoringSheet';
import { PodiumView } from './components/PodiumView';
import { AdminPanel } from './components/AdminPanel';
import { SuperAdminPanel } from './components/SuperAdminPanel';
import { UniversalImporterModal } from './components/UniversalImporterModal';
import { NotificationToast } from './components/NotificationToast';
import { ResultsExportCenter } from './components/ResultsExportCenter';
import { calculateRoundResults } from './utils/roundResults';

export default function App() {
  const [dbState, setDbState] = useState<AppDatabaseState>(api.getState());
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  // Active view tab: 'categories' | 'scoring' | 'podium' | 'admin' | 'superadmin'
  const [activeTab, setActiveTab] = useState<'categories' | 'scoring' | 'podium' | 'admin' | 'superadmin'>('categories');

  // Currently selected round: categoryId & modalityId
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [selectedModalityId, setSelectedModalityId] = useState<string>('');

  // Importer modal
  const [isImporterOpen, setIsImporterOpen] = useState(false);

  // Results Export Center modal (UX-006)
  const [isExportCenterOpen, setIsExportCenterOpen] = useState(false);

  // Live ticker to evaluate 30-second expiry of debate request alerts
  const [currentTime, setCurrentTime] = useState<number>(Date.now());

  // Modal para atender solicitudes de revisión de calificaciones (Admin / SuperAdmin)
  const [showAdminReviewModal, setShowAdminReviewModal] = useState(false);
  const [resolvingRequestId, setResolvingRequestId] = useState<string | null>(null);
  const [resolutionNotesMap, setResolutionNotesMap] = useState<Record<string, string>>({});

  // Solicitudes de revisión de notas pendientes para Admin / SuperAdmin
  const pendingReviewRequests = useMemo(() => {
    if (!currentUser || (currentUser.role !== 'admin' && currentUser.role !== 'superadmin')) {
      return [];
    }
    return (dbState.scoreReviewRequests || []).filter((r) => r.status === 'pending');
  }, [currentUser, dbState.scoreReviewRequests]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Filter active debate requests: unapproved, under 30 seconds old, and not dismissed
  const activeDebateVotes = dbState.podiumVotes.filter((v) => {
    if (v.approved) return false;
    if (dbState.dismissedDebateVoteIds?.includes(v.id)) return false;
    if (!v.roundId) {
      const matchingRounds = (dbState.rounds || []).filter(
        (round) => `${round.categoryId || ''}_${round.modalityId}` === v.roundKey
      );
      if (
        matchingRounds.length > 0 &&
        !matchingRounds.some((round) => isLegacyDefaultRound(round, dbState.rounds))
      ) {
        return false;
      }
    }
    if (!v.timestamp) return true;
    const voteAgeMs = currentTime - new Date(v.timestamp).getTime();
    return voteAgeMs < 30000;
  });

  // Evaluate early provisional tie alerts during presentations for admin and superadmin
  const provisionalTieAlerts = useMemo(() => {
    if (!currentUser || (currentUser.role !== 'admin' && currentUser.role !== 'superadmin')) {
      return [];
    }

    const alerts: ProvisionalTieAlertItem[] = [];

    for (const cat of dbState.categories) {
      for (const mod of cat.modalities) {
        const modalityRounds = (dbState.rounds || []).filter(
          (round) =>
            round.modalityId === mod.id &&
            (!round.categoryId || round.categoryId === cat.id)
        );
        const finalRounds = modalityRounds.filter((round) => round.type === 'final');
        const resultRounds = finalRounds.length > 0
          ? finalRounds
          : mod.roundType === 'final'
            ? [undefined]
            : [];

        for (const round of resultRounds) {
          const roundPanel = round
            ? resolveEffectiveRoundPanel(round.id, dbState).panel.assignedJudgeIds
            : resolveEffectiveRoundPanel(mod.id, dbState).panel.assignedJudgeIds;
          if (!Array.isArray(roundPanel) || roundPanel.length === 0) continue;

          const assignedJudgeCount = roundPanel.length;
          const summary = calculateRoundResults({
            category: cat,
            modality: mod,
            dancers: dbState.dancers,
            scores: dbState.scores,
            competition: dbState.competition,
            judgePanel: roundPanel,
            roundId: round?.id,
            /*
             * Step 3G, AC-3G-23: ámbito premiado derivado para el juez (no configuración).
             */
            additionalMedalists: (() => {
              // P2-02: congelado primero (autoridad); derivado como fallback del juez.
              const frozen = (round as any)?.snapshot?.additionalMedalists;
              if (typeof frozen === 'number' && Number.isFinite(frozen)) return frozen;
              const scope =
                (round as any)?.medalScope ??
                (mod as any)?.medalScope ??
                (cat as any)?.medalScope;
              return typeof scope?.lastAwardedRank === 'number'
                ? Math.max(0, scope.lastAwardedRank - 3)
                : undefined;
            })(),
            roundType: round?.type ?? mod.roundType,
            options: {
              applyTieResolution: false,
              includeLegacyUnscopedScores: !round || isLegacyDefaultRound(round, dbState.rounds),
            },
          });

          const scoredDancers = summary.rankedResults
            .filter((item) => !item.didNotShow && item.judgeCount > 0)
            .map((item) => ({
              participantId: item.dancer.id,
              participantName: item.dancer.name,
              finalScore: item.finalNetScore,
              scoredJudgeCount: item.judgeCount,
              assignedJudgeCount,
            }));

          if (scoredDancers.length >= 2) {
            const roundType = round?.type || mod.roundType;
            const modAlerts = detectProvisionalTies(scoredDancers, {
              roundType,
              additionalMedalists: mod.additionalMedalists,
              roundKey: round?.id || `${cat.id}_${mod.id}`,
              categoryId: cat.id,
              categoryName: cat.name,
              modalityId: mod.id,
              modalityName: round ? `${mod.name} · ${round.name}` : mod.name,
              assignedJudgeCount,
            });
            alerts.push(...modAlerts);
          }
        }
      }
    }

    return alerts;
  }, [currentUser, dbState.categories, dbState.dancers, dbState.scores]);

  const prevAlertKeysRef = useRef<string>('');
  useEffect(() => {
    if (
      (currentUser?.role === 'admin' || currentUser?.role === 'superadmin') &&
      provisionalTieAlerts.length > 0
    ) {
      const currentKeys = provisionalTieAlerts
        .map((a) => `${a.roundKey}-${a.ranks.join(',')}-${a.tiedScore}`)
        .join('|');
      if (currentKeys !== prevAlertKeysRef.current) {
        prevAlertKeysRef.current = currentKeys;
        const first = provisionalTieAlerts[0];
        const progressDesc = first.participantProgress
          .map((p) => `${p.participantName} (${p.scoredJudgeCount}/${p.assignedJudgeCount} jueces)`)
          .join(' y ');
        notificationService.notify(
          '⚠️ Alerta Temprana Provisional',
          `Posible empate en presentaciones (${first.categoryName} - ${first.modalityName}): puestos [${first.ranks.join(', ')}] entre ${progressDesc} con ${first.tiedScore} pts. Alerta estrictamente provisional.`,
          'admin_announcement'
        );
      }
    } else {
      prevAlertKeysRef.current = '';
    }
  }, [provisionalTieAlerts, currentUser?.role]);

  // Local state for dismissing debate convocation alerts per user session
  const [dismissedConvocationMsgIds, setDismissedConvocationMsgIds] = useState<string[]>([]);

  // Active debate convocations targeting the current user if they are an assigned judge
  const activePanelConvocations = useMemo(() => {
    return dbState.debateMessages.filter((msg) =>
      shouldNotifyJudgeOfConvocation(msg, currentUser, dbState.categories, {
        now: currentTime,
        dismissedIds: dismissedConvocationMsgIds,
        rounds: dbState.rounds,
        roundSnapshots: dbState.roundSnapshots,
      })
    );
  }, [
    currentUser,
    dbState.debateMessages,
    dbState.categories,
    dbState.rounds,
    dbState.roundSnapshots,
    dismissedConvocationMsgIds,
    currentTime,
  ]);

  const notifiedConvocationIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    activePanelConvocations.forEach((conv) => {
      if (!notifiedConvocationIdsRef.current.has(conv.id)) {
        notifiedConvocationIdsRef.current.add(conv.id);
        const round = dbState.rounds?.find((item) => item.id === conv.roundId);
        const cat = dbState.categories.find(
          (item) => item.id === (round?.categoryId || dbState.categories.find((candidate) =>
            candidate.modalities.some((modality) => modality.id === round?.modalityId)
          )?.id)
        );
        const mod = cat?.modalities.find((item) => item.id === round?.modalityId);
        notificationService.notify(
          '🚨 Mesa de Debate Convocada (Panel Asignado)',
          `El Juez ${conv.userName} convoca formalmente al panel asignado para deliberar sobre el empate en ${cat?.name || ''} - ${mod?.name || ''}.`,
          'round'
        );
      }
    });
  }, [activePanelConvocations, dbState.categories, dbState.rounds]);

  // Subscribe to live state updates from ApiService
  useEffect(() => {
    const unsubscribe = api.subscribe((newState) => {
      setDbState(newState);
      // Auto-select initial category & modality if not yet selected
      if (!selectedCategoryId && newState.categories.length > 0) {
        setSelectedCategoryId(newState.categories[0].id);
        if (newState.categories[0].modalities.length > 0) {
          setSelectedModalityId(newState.categories[0].modalities[0].id);
        }
      }
    });
    return () => unsubscribe();
  }, [selectedCategoryId]);

  // Check active server session on load
  useEffect(() => {
    let isMounted = true;
    const checkSession = async () => {
      // Clear legacy storage if any exists
      sessionStorage.removeItem('danza_current_user');
      const user = await api.getCurrentUser();
      if (isMounted && user) {
        setCurrentUser(user);
        if (user.role === 'admin') setActiveTab('admin');
        else if (user.role === 'superadmin') setActiveTab('superadmin');
        else setActiveTab('categories');
      }
    };
    checkSession();
    return () => {
      isMounted = false;
    };
  }, []);

  // Escape key handler for Admin Review Modal
  useEffect(() => {
    if (!showAdminReviewModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAdminReviewModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showAdminReviewModal]);

  const handleLogin = (user: User) => {
    setCurrentUser(user);
    if (user.role === 'admin') {
      setActiveTab('admin');
    } else if (user.role === 'superadmin') {
      setActiveTab('superadmin');
    } else {
      setActiveTab('categories');
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setCurrentUser(null);
    setActiveTab('categories');
  };

  const handleSelectRound = (catId: string, modId: string) => {
    setSelectedCategoryId(catId);
    setSelectedModalityId(modId);
    if (currentUser?.role === 'judge') {
      setActiveTab('scoring');
    }
  };

  // Find active Category and Modality objects
  const activeCategory =
    dbState.categories.find((c) => c.id === selectedCategoryId) ||
    dbState.categories[0];

  const activeModality =
    activeCategory?.modalities.find((m) => m.id === selectedModalityId) ||
    activeCategory?.modalities[0];
  const activeScoringRound = activeCategory && activeModality
    ? resolveScoringRound(dbState, activeModality.id, undefined, activeCategory.id).round
    : undefined;

  // Round name label for header
  const selectedRoundName =
    activeCategory && activeModality
      ? `${activeCategory.name} - ${activeModality.name}`
      : undefined;

  // Dancers in active category and modality
  const activeDancers = dbState.dancers.filter(
    (d) => d.categoryId === activeCategory?.id && d.modalityId === activeModality?.id
  );

  // Dynamic penalties catalog and policy for active modality
  const effectivePenalties = useMemo(() => {
    return getEffectivePenaltyDefinitions(dbState, activeModality?.id);
  }, [dbState, activeModality?.id]);

  const effectiveMinPenalty = useMemo(() => {
    if (dbState.rulesetVersions && dbState.rulesetVersions.length > 0) {
      const round = dbState.rounds?.find((r) => r.modalityId === activeModality?.id);
      const rvId = round?.rulesetVersionId || dbState.editions?.[0]?.activeRulesetVersionId;
      const rv = dbState.rulesetVersions.find((r) => r.id === rvId);
      if (rv?.penaltyPolicy?.minPenalty !== undefined) {
        return rv.penaltyPolicy.minPenalty;
      }
    }
    return undefined;
  }, [dbState, activeModality?.id]);

  // Stable callback for active dancer presence
  const handleSetActiveDancer = useCallback(
    async (dancerId: string, dancerName: string, roundId?: string) => {
      if (!currentUser || !activeCategory || !activeModality) return;
      await api.setJudgeActiveDancer(
        currentUser.id,
        currentUser.name,
        dancerId,
        dancerName,
        activeCategory.id,
        activeModality.id,
        roundId
      );
    },
    [currentUser?.id, currentUser?.name, activeCategory?.id, activeModality?.id]
  );

  return (
    <div className="min-h-screen max-w-full overflow-x-hidden bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Keyboard Accessibility Skip Link (WCAG 2.4.1) */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2.5 focus:bg-amber-400 focus:text-slate-950 focus:font-black focus:rounded-xl focus:shadow-2xl focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-300 min-h-11 flex items-center"
      >
        Saltar al contenido principal
      </a>

      {/* Global In-App Notification Toast */}
      <NotificationToast />

      {/* If not logged in, show Login Modal */}
      {!currentUser && (
        <LoginModal users={dbState.users} onLogin={handleLogin} />
      )}

      {/* Main Header */}
      <Header
        currentUser={currentUser}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onLogout={handleLogout}
        selectedRoundName={selectedRoundName}
        onOpenExportCenter={() => setIsExportCenterOpen(true)}
      />

      {/* Consolidated Professional Alert Hub (No 350px gradient stacking) */}
      {currentUser &&
        (provisionalTieAlerts.length > 0 ||
          activePanelConvocations.length > 0 ||
          activeDebateVotes.length > 0 ||
          pendingReviewRequests.length > 0) && (
          <section
            role="region"
            aria-label="Avisos y Alertas de Competencia"
            className="w-full bg-slate-950 border-b border-slate-800 shadow-sm z-30"
          >
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 space-y-2">
              {/* Alert 1: Assigned Panel Debate Convocation */}
              {activePanelConvocations.length > 0 && (
                <div
                  role="alert"
                  className="bg-slate-900 border-l border-slate-700 border-y border-r border-slate-800 p-3 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm"
                >
                  <div className="flex items-start sm:items-center gap-2.5 text-xs text-white">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 shrink-0 mt-1 sm:mt-0 animate-ping" aria-hidden="true" />
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                      <span className="font-black text-red-400 uppercase tracking-wider text-[11px] shrink-0">
                        🚨 Convocatoria Panel Asignado:
                      </span>
                      {activePanelConvocations.map((cMsg) => {
                        const round = dbState.rounds?.find((item) => item.id === cMsg.roundId);
                        const cat = dbState.categories.find(
                          (item) => item.id === (round?.categoryId || dbState.categories.find((candidate) =>
                            candidate.modalities.some((modality) => modality.id === round?.modalityId)
                          )?.id)
                        );
                        const mod = cat?.modalities.find((item) => item.id === round?.modalityId);
                        return (
                          <span key={cMsg.id} className="text-xs text-slate-100 font-medium">
                            El Juez <strong className="text-amber-300 font-bold">{cMsg.userName}</strong> convoca al panel asignado para deliberar sobre el empate en{' '}
                            <strong className="text-white">{cat?.name || 'Categoría'} - {mod?.name || 'Modalidad'}</strong>.
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const first = activePanelConvocations[0];
                        if (first) {
                          const round = dbState.rounds?.find((item) => item.id === first.roundId);
                          const cat = dbState.categories.find(
                            (item) => item.id === (round?.categoryId || dbState.categories.find((candidate) =>
                              candidate.modalities.some((modality) => modality.id === round?.modalityId)
                            )?.id)
                          );
                          if (cat && round) {
                            setSelectedCategoryId(cat.id);
                            setSelectedModalityId(round.modalityId);
                          }
                        }
                        setActiveTab('podium');
                      }}
                      className="min-h-11 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition shadow-sm active:scale-95 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 flex items-center justify-center"
                    >
                      Ir a Mesa de Debate
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDismissedConvocationMsgIds((prev) => [
                          ...prev,
                          ...activePanelConvocations.map((m) => m.id),
                        ]);
                      }}
                      className="min-h-11 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition focus:outline-hidden focus-visible:ring-2 focus-visible:ring-slate-400 flex items-center justify-center"
                    >
                      Entendido
                    </button>
                  </div>
                </div>
              )}

              {/* Alert 2: Global Debate Request */}
              {activeDebateVotes.length > 0 && (
                <div
                  role="alert"
                  className="bg-slate-900 border-l border-slate-700 border-y border-r border-slate-800 p-3 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm"
                >
                  <div className="flex items-start sm:items-center gap-2.5 text-xs text-white">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0 mt-1 sm:mt-0 animate-ping" aria-hidden="true" />
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                      <span className="font-black text-rose-400 uppercase tracking-wider text-[11px] shrink-0">
                        🚨 Solicitud de Debate de Podio:
                      </span>
                      {activeDebateVotes.map((v) => {
                        const remainingSecs = v.timestamp
                          ? Math.max(0, Math.ceil((30000 - (currentTime - new Date(v.timestamp).getTime())) / 1000))
                          : 30;
                        return (
                          <span key={v.id} className="font-semibold text-xs text-slate-100 flex flex-wrap items-center gap-1.5">
                            <span>
                              El Juez <strong className="text-amber-300 font-extrabold">{v.judgeName}</strong> solicita debatir el podio final (puestos 1, 2 y 3).
                            </span>
                            {v.notes && <em className="text-slate-300 font-normal ml-1">"{v.notes}"</em>}
                            <span className="px-2 py-0.5 rounded-md bg-rose-950 border border-rose-800 text-rose-300 text-[11px] font-mono font-bold shrink-0">
                              ⏱️ {remainingSecs}s
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const activeDisagreedVote = activeDebateVotes[0];
                        if (activeDisagreedVote) {
                          const round = dbState.rounds?.find(
                            (item) => item.id === activeDisagreedVote.roundId
                          );
                          const category = dbState.categories.find((item) =>
                            round
                              ? item.id === round.categoryId ||
                                (!round.categoryId &&
                                  item.modalities.some((modality) => modality.id === round.modalityId))
                              : `${item.id}_${item.modalities.find((modality) =>
                                  activeDisagreedVote.roundKey === `${item.id}_${modality.id}`
                                )?.id}` === activeDisagreedVote.roundKey
                          );
                          if (round && category) {
                            setSelectedCategoryId(category.id);
                            setSelectedModalityId(round.modalityId);
                          }
                        }
                        setActiveTab('podium');
                      }}
                      className="min-h-11 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition shadow-sm active:scale-95 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 flex items-center justify-center"
                    >
                      Ver Mesa de Debate
                    </button>

                    {(currentUser.role === 'admin' || currentUser.role === 'superadmin') && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.clearDebateAlerts();
                        }}
                        className="min-h-11 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition shadow-sm active:scale-95 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-rose-400 flex items-center justify-center"
                        title="Remover alerta de debate para todos los jueces"
                      >
                        ✕ Remover Alerta
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Alert 3: Score Review Requests for Admin / SuperAdmin */}
              {pendingReviewRequests.length > 0 && (
                <div
                  role="alert"
                  className="bg-slate-900 border-l border-slate-700 border-y border-r border-slate-800 p-3 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm"
                >
                  <div className="flex items-start sm:items-center gap-2.5 text-xs text-white">
                    <span className="w-2.5 h-2.5 rounded-full bg-sky-400 shrink-0 mt-1 sm:mt-0 animate-ping" aria-hidden="true" />
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                      <span className="font-black text-sky-400 uppercase tracking-wider text-[11px] shrink-0 flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5 inline" aria-hidden="true" />
                        Solicitudes de Revisión Pendientes ({pendingReviewRequests.length}):
                      </span>
                      <span className="text-xs text-slate-200">
                        {pendingReviewRequests.length === 1
                          ? `El juez ${pendingReviewRequests[0].judgeName} solicitó revisión para ${pendingReviewRequests[0].dancerName} (${pendingReviewRequests[0].bibNumber ? `Dorsal #${pendingReviewRequests[0].bibNumber}` : 'Sin dorsal'}).`
                          : `Hay ${pendingReviewRequests.length} solicitudes de revisión enviadas por jueces esperando resolución.`}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowAdminReviewModal(true)}
                      className="min-h-11 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black transition shadow-sm active:scale-95 flex items-center gap-1.5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Atender Solicitudes</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Alert 4: Early Provisional Tie Alert for Admin / SuperAdmin */}
              {(currentUser?.role === 'admin' || currentUser?.role === 'superadmin') &&
                provisionalTieAlerts.length > 0 && (
                  <div
                    role="alert"
                    className="bg-slate-900 border-l border-slate-700 border-y border-r border-slate-800 p-3 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm"
                  >
                    <div className="flex items-start sm:items-center gap-2.5 text-xs text-amber-100">
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/40 font-black text-xs tracking-wider uppercase shrink-0">
                        PROVISIONAL
                      </span>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                        <span className="font-bold text-amber-300 text-xs shrink-0">
                          Alerta Temprana de Empate:
                        </span>
                        {provisionalTieAlerts.map((alt) => (
                          <div
                            key={`${alt.roundKey}_${alt.ranks.join('-')}`}
                            className="text-xs text-slate-200 font-medium flex flex-wrap items-center gap-1.5"
                          >
                            <span>
                              En <strong className="text-white">{alt.categoryName} - {alt.modalityName}</strong>: posible empate en puestos [{alt.ranks.join(', ')}] con nota de{' '}
                              <strong className="text-amber-400 font-mono">{alt.tiedScore.toFixed(2)}</strong> pts.
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {alt.participantProgress.map((p) => (
                                <span
                                  key={p.participantId}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[11px] text-amber-200"
                                >
                                  <strong>{p.participantName}</strong> ({p.scoredJudgeCount} de {p.assignedJudgeCount} jueces)
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const first = provisionalTieAlerts[0];
                          if (first) {
                            setSelectedCategoryId(first.categoryId);
                            setSelectedModalityId(first.modalityId);
                            setActiveTab('podium');
                          }
                        }}
                        className="min-h-11 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition shadow-sm active:scale-95 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 flex items-center justify-center"
                      >
                        Ver Ronda
                      </button>
                    </div>
                  </div>
                )}
            </div>
          </section>
        )}

      {/* Main View Router */}
      <main id="main-content" tabIndex={-1} className="flex-1 w-full focus:outline-hidden">
        {activeTab === 'categories' && currentUser && (
          <CategoryModalitySelector
            categories={dbState.categories}
            dancers={dbState.dancers}
            scores={dbState.scores}
            rounds={dbState.rounds}
            currentUser={currentUser}
            onSelectRound={handleSelectRound}
            selectedCategoryId={selectedCategoryId}
            selectedModalityId={selectedModalityId}
          />
        )}

        {activeTab === 'scoring' && currentUser && activeCategory && activeModality && (
          <ScoringSheet
            category={activeCategory}
            modality={activeModality}
            rounds={dbState.rounds}
            roundId={activeScoringRound?.id}
            competition={dbState.competition}
            dancers={activeDancers}
            criteria={dbState.criteria}
            penaltyDefinitions={effectivePenalties}
            effectiveMinPenalty={effectiveMinPenalty}
            currentUser={currentUser}
            existingScores={dbState.scores}
            scoreReviewRequests={dbState.scoreReviewRequests || []}
            judgeActiveDancers={dbState.judgeActiveDancers}
            isDurableStorage={api.isDurableStorage()}
            onSetActiveDancer={handleSetActiveDancer}
            onSubmitScore={async (sub) => {
              await api.submitScore(sub);
            }}
            onMarkAbsent={async (dancerId, roundId) => {
              const activeCritIds = dbState.criteria.filter((c) => c.active).map((c) => c.id);
              await api.markDancerAbsent(
                dancerId,
                currentUser.id,
                currentUser.name,
                activeCritIds,
                undefined,
                roundId
              );
            }}
            onGoToPodium={() => setActiveTab('podium')}
            onBackToCategories={() => setActiveTab('categories')}
          />
        )}

        {activeTab === 'podium' && currentUser && activeCategory && activeModality && (
          <PodiumView
            categories={dbState.categories}
            dancers={dbState.dancers}
            rounds={dbState.rounds}
            roundSnapshots={dbState.roundSnapshots}
            scores={dbState.scores}
            users={dbState.users}
            podiumVotes={dbState.podiumVotes}
            debateMessages={dbState.debateMessages}
            currentUser={currentUser}
            competition={dbState.competition}
            onVote={async (approved, notes, roundId) => {
              await api.submitPodiumVote({
                roundKey: `${activeCategory.id}_${activeModality.id}`,
                ...(roundId ? { roundId } : {}),
                judgeId: currentUser.id,
                judgeName: currentUser.name,
                approved,
                notes,
              });
            }}
            onSendMessage={async (text, isConvocation, roundId) => {
              await api.sendDebateMessage({
                roundKey: `${activeCategory.id}_${activeModality.id}`,
                ...(roundId ? { roundId } : {}),
                userId: currentUser.id,
                userName: currentUser.name,
                userRole: currentUser.role,
                message: text,
                isConvocation,
              });
            }}
            selectedCategoryId={activeCategory.id}
            selectedModalityId={activeModality.id}
            onSelectRound={(catId, modId) => {
              setSelectedCategoryId(catId);
              setSelectedModalityId(modId);
            }}
            tieResolutions={dbState.tieResolutions}
            onSaveTieResolution={async (res, roundId) => {
              await api.submitTieResolution(
                `${activeCategory.id}_${activeModality.id}`,
                res,
                roundId
              );
            }}
            onOpenExportCenter={() => setIsExportCenterOpen(true)}
          />
        )}

        {activeTab === 'admin' && (
          <AdminPanel
            categories={dbState.categories}
            criteria={dbState.criteria}
            dancers={dbState.dancers}
            scores={dbState.scores}
            users={dbState.users}
            competition={dbState.competition}
            rounds={dbState.rounds || []}
            currentUser={currentUser || undefined}
            onUpdateCategories={async (cats) => {
              try {
                await api.updateCategories(cats);
              } catch (error) {
                // P1-17: el rechazo del servidor se muestra; no se finge que se guardó.
                alert(
                  error instanceof Error
                    ? error.message
                    : 'No se pudieron guardar las categorías.'
                );
              }
            }}
            onUpdateCriteria={async (crits) => api.updateCriteria(crits)}
            onAddOrUpdateDancer={async (d) => api.addOrUpdateDancer(d)}
            onDeleteDancer={async (dId) => api.deleteDancer(dId)}
            onOpenImporter={() => setIsImporterOpen(true)}
            onOpenExportCenter={() => setIsExportCenterOpen(true)}
            onUpdateCompetition={async (settings: CompetitionSettings) => api.updateCompetition(settings)}
            onSetOfficialAbsence={async (dId, confirmed, reason) => {
              const res = await api.setOfficialAbsence(dId, confirmed, reason);
              if (!res.success) {
                alert(`Error: ${res.error}`);
              }
            }}
          />
        )}

        {activeTab === 'superadmin' && (
          <SuperAdminPanel
            users={dbState.users}
            scores={dbState.scores}
            dancers={dbState.dancers}
            categories={dbState.categories}
            fullDatabaseState={dbState}
            competition={dbState.competition}
            tieResolutions={dbState.tieResolutions}
            onUpdateUsers={async (usrs) => api.updateUsers(usrs)}
            onCreateUser={async (userData) => api.createUser(userData)}
            onUpdateScore={async (sId, updates) => api.updateScore(sId, updates)}
            onDeleteScore={async (sId) => api.deleteScore(sId)}
            onResetDatabase={async (opts) => api.resetDatabase(opts)}
            onRestoreBackup={async (state) => api.restoreBackup(state)}
            onUpdateCompetition={async (settings: CompetitionSettings) => api.updateCompetition(settings)}
            onOpenExportCenter={() => setIsExportCenterOpen(true)}
          />
        )}
      </main>

      {/* Universal Dancer Importer Modal (Excel / Word / Drive / JSON) */}
      <UniversalImporterModal
        categories={dbState.categories}
        dancers={dbState.dancers}
        competition={dbState.competition}
        isOpen={isImporterOpen}
        onClose={() => setIsImporterOpen(false)}
        onImportDancers={async (newDancers, newCategories, updateDancers) => {
          return await api.batchImportDancers(newDancers, newCategories, updateDancers);
        }}
      />

      {/* Official Results Export Center Modal (UX-006) */}
      {currentUser && (currentUser.role === 'admin' || currentUser.role === 'superadmin') && (
        <ResultsExportCenter
          isOpen={isExportCenterOpen}
          onClose={() => setIsExportCenterOpen(false)}
          categories={dbState.categories}
          dancers={dbState.dancers}
          scores={dbState.scores}
          rounds={dbState.rounds}
          roundSnapshots={dbState.roundSnapshots}
          competition={dbState.competition}
          tieResolutions={dbState.tieResolutions}
          currentUser={currentUser}
          initialCategoryId={selectedCategoryId}
          initialModalityId={selectedModalityId}
        />
      )}

      {/* Modal de Gestión Administrativa de Solicitudes de Revisión */}
      {showAdminReviewModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-reviews-title"
          className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in"
        >
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-700/80 rounded-3xl p-6 shadow-2xl text-slate-100 flex flex-col gap-4 max-h-[92vh] overflow-hidden">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-sky-400" />
                <h3 id="admin-reviews-title" className="text-base sm:text-lg font-bold text-white">
                  Solicitudes de Revisión de Calificación
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAdminReviewModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 flex items-center justify-center"
                aria-label="Cerrar modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1">
              {pendingReviewRequests.length === 0 ? (
                <div className="text-center py-12 text-slate-400 space-y-2">
                  <Clock className="w-10 h-10 mx-auto text-slate-400" />
                  <p className="font-semibold text-sm">No hay solicitudes de revisión pendientes</p>
                  <p className="text-xs text-slate-400">Todas las solicitudes han sido resueltas o atendidas.</p>
                </div>
              ) : (
                pendingReviewRequests.map((req) => {
                  const targetScore = dbState.scores.find((s) => s.id === req.scoreId);
                  const isProcessing = resolvingRequestId === req.id;
                  const currentNotes = resolutionNotesMap[req.id] || '';

                  return (
                    <div
                      key={req.id}
                      className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3 transition hover:border-slate-700"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-white text-sm">{req.dancerName}</span>
                            {req.bibNumber && (
                              <span className="px-2 py-0.5 rounded-md bg-amber-400/20 text-amber-300 font-mono text-xs font-bold">
                                Dorsal #{req.bibNumber}
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-slate-400 block mt-0.5">
                            {req.categoryName || req.categoryId} · {req.modalityName || req.modalityId}
                          </span>
                        </div>

                        <div className="text-left sm:text-right">
                          <span className="text-xs text-slate-400 uppercase tracking-wider block">Juez Solicitante</span>
                          <span className="text-xs font-bold text-amber-300 block">{req.judgeName}</span>
                          <span className="text-xs text-slate-400 font-mono block">
                            {new Date(req.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                      </div>

                      {/* Score Context */}
                      <div className="flex items-center justify-between bg-slate-900/80 px-3 py-2 rounded-xl text-xs">
                        <span className="text-slate-400">Calificación registrada:</span>
                        <span className="font-mono font-black text-white text-sm">
                          {targetScore ? targetScore.finalScore.toFixed(2) : 'No disponible'} pts
                        </span>
                      </div>

                      {/* Motivo indicado por el juez */}
                      <div className="p-3 rounded-xl bg-slate-900/50 border border-slate-800 text-xs">
                        <span className="text-xs text-slate-400 uppercase font-bold block mb-1">
                          Motivo / Justificación del Juez:
                        </span>
                        <p className="text-slate-200 whitespace-pre-wrap">{req.reason}</p>
                      </div>

                      {/* Notas de resolución administrativa */}
                      <div>
                        <label htmlFor={`resolution-notes-${req.id}`} className="block text-[11px] font-medium text-slate-400 mb-1">
                          Notas de la Mesa de Control (opcional):
                        </label>
                        <input
                          id={`resolution-notes-${req.id}`}
                          type="text"
                          value={currentNotes}
                          onChange={(e) =>
                            setResolutionNotesMap((prev) => ({
                              ...prev,
                              [req.id]: e.target.value,
                            }))
                          }
                          placeholder="Motivo de la resolución o instrucción dada al panel..."
                          className="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-100 text-xs focus:ring-1 focus:ring-sky-500 focus:outline-hidden"
                        />
                      </div>

                      {/* Acciones */}
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setShowAdminReviewModal(false);
                            if (req.categoryId && req.modalityId) {
                              setSelectedCategoryId(req.categoryId);
                              setSelectedModalityId(req.modalityId);
                            }
                            setActiveTab('scoring');
                          }}
                          className="px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-xs transition min-h-11 min-w-11 focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                          title="Ir a la mesa de calificación para editar mediante el flujo administrativo"
                        >
                          Ir a Corregir Nota
                        </button>

                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={async () => {
                            setResolvingRequestId(req.id);
                            try {
                              await api.resolveScoreReviewRequest(req.id, 'rejected', currentNotes);
                            } finally {
                              setResolvingRequestId(null);
                            }
                          }}
                          className="px-4 py-2.5 rounded-xl bg-rose-950/80 hover:bg-rose-900 text-rose-200 border border-rose-700/80 font-bold text-xs transition min-h-11 min-w-11 focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:outline-hidden flex items-center gap-1.5"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Rechazar</span>
                        </button>

                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={async () => {
                            setResolvingRequestId(req.id);
                            try {
                              await api.resolveScoreReviewRequest(req.id, 'approved', currentNotes);
                            } finally {
                              setResolvingRequestId(null);
                            }
                          }}
                          className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs transition shadow-md shadow-emerald-500/20 min-h-11 min-w-11 focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:outline-hidden flex items-center gap-1.5"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Aprobar Solicitud</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-3 border-t border-slate-800 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setShowAdminReviewModal(false)}
                className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs transition min-h-11 min-w-11 focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:outline-hidden"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
