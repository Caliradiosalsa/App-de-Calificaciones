import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Criterion,
  Dancer,
  ScoreSubmission,
  User,
  Category,
  Modality,
  JudgeActivePresence,
  CompetitionSettings,
  getEffectiveMinScore,
  getEffectiveMaxScore,
  getEffectiveMaxPenalty,
  isDancerOfficiallyAbsent,
  isBibNumberEnabled,
  ScoreReviewRequest,
  PenaltyDefinition,
  INITIAL_PENALTY_DEFINITIONS,
} from '../types/scoring';
import {
  parseFlexibleDecimal,
  parsePenaltyDecimal,
  formatScore,
  validateScore,
  validatePenalty,
  deriveDefaultCriterionScore,
  roundToPrecision,
  MIN_SCORE,
  MAX_SCORE,
  MIN_PENALTY,
} from '../utils/numberParser';
import {
  AlertTriangle,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Send,
  Sparkles,
  Info,
  RotateCcw,
  Eye,
  EyeOff,
  Search,
  Users,
  FileSpreadsheet,
  Edit3,
  X,
  ChevronDown,
  UserX,
  Check,
  FileText,
  CheckCheck,
  ShieldAlert,
  Clock,
} from 'lucide-react';
import { loadXLSX } from '../utils/importer';
import { api, ScoreConflictError, type ScoreConflictPayload } from '../services/api';
import { ScoreConflictDialog } from './ScoreConflictDialog';
import { QuickDancerDropdown } from './QuickDancerDropdown';
import { sanitizeFilename } from '../utils/exportFormatter';
import { findScoreIndex, isScoreInRound } from '../services/roundScope';
import type { Round } from '../types/domain';

interface ScoringSheetProps {
  category: Category;
  modality: Modality;
  rounds?: Round[];
  roundId?: string;
  competition?: CompetitionSettings;
  dancers: Dancer[];
  criteria: Criterion[];
  penaltyDefinitions?: PenaltyDefinition[];
  effectiveMinPenalty?: number;
  currentUser: User;
  existingScores: ScoreSubmission[];
  scoreReviewRequests?: ScoreReviewRequest[];
  judgeActiveDancers?: Record<string, JudgeActivePresence>;
  isDurableStorage?: boolean;
  onSetActiveDancer?: (dancerId: string, dancerName: string, roundId?: string) => Promise<void>;
  onSubmitScore: (submission: {
    dancerId: string;
    roundId?: string;
    judgeId: string;
    judgeName: string;
    criteriaScores: Record<string, number>;
    penalty: number;
    penaltyReason?: string;
    totalCriteria: number;
    finalScore: number;
    didNotShow?: boolean;
    expectedRevision?: number;
    resolvesConflict?: boolean;
  }) => Promise<void>;
  onMarkAbsent?: (dancerId: string, roundId?: string) => Promise<void>;
  onGoToPodium: () => void;
  onBackToCategories: () => void;
}

export interface QuickIncrementOption {
  label: string;
  val: number;
}

export const CRITERION_QUICK_INCREMENTS: readonly QuickIncrementOption[] = [
  { label: '+0.05', val: 0.05 },
  { label: '+0.10', val: 0.1 },
  { label: '+0.20', val: 0.2 },
  { label: '+0.25', val: 0.25 },
  { label: '+0.30', val: 0.3 },
  { label: '+0.40', val: 0.4 },
  { label: '+0.50', val: 0.5 },
  { label: '+0.60', val: 0.6 },
  { label: '+0.75', val: 0.75 },
];

export const ScoringSheet: React.FC<ScoringSheetProps> = ({
  category,
  modality,
  rounds,
  roundId,
  competition,
  dancers,
  criteria,
  penaltyDefinitions,
  effectiveMinPenalty,
  currentUser,
  existingScores,
  scoreReviewRequests = [],
  judgeActiveDancers,
  isDurableStorage = true,
  onSetActiveDancer,
  onSubmitScore,
  onMarkAbsent,
  onGoToPodium,
  onBackToCategories,
}) => {
  const currentRound = rounds?.find((round) => round.id === roundId);
  const scoreMatchesCurrentRound = (score: ScoreSubmission) =>
    roundId
      ? isScoreInRound(score, currentRound, rounds)
      : !score.roundId;
  const findCurrentRoundScore = (scores: ScoreSubmission[], dancerId: string, judgeId: string) => {
    const index = findScoreIndex(
      scores,
      { roundId, dancerId, judgeId },
      rounds,
      category.id
    );
    return index >= 0 ? scores[index] : undefined;
  };

  const activeCriteria = useMemo(() => criteria.filter((c) => c.active), [criteria]);

  const isBibAllowed = useMemo(() => {
    return isBibNumberEnabled(competition, category, modality);
  }, [competition, category, modality]);

  // Dorsal visibility toggle: si la regla oficial de la competencia desactiva el dorsal (ej. Modo Salsa),
  // se fuerza a false. Si está permitido, se respeta la preferencia local del juez.
  const [showDorsalPreference, setShowDorsalPreference] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('danza_show_dorsal');
      return saved !== null ? saved === 'true' : false;
    }
    return false;
  });

  const showDorsal = isBibAllowed && showDorsalPreference;

  const toggleDorsal = () => {
    if (!isBibAllowed) return;
    setShowDorsalPreference((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem('danza_show_dorsal', String(next));
      }
      return next;
    });
  };

  // Current dancer selected
  const [selectedDancerIndex, setSelectedDancerIndex] = useState(0);
  const currentDancer = dancers[selectedDancerIndex] || null;

  // Track loaded dancer ID to prevent polling overwrite
  const lastLoadedDancerIdRef = useRef<string | null>(null);

  // Form input states
  const [rawScores, setRawScores] = useState<Record<string, string>>({});
  const [rawPenalty, setRawPenalty] = useState<string>('');
  const [penaltyReason, setPenaltyReason] = useState<string>('');
  const [activeReasonPreset, setActiveReasonPreset] = useState<string>('');

  // Modals & Panels
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showUpcomingModal, setShowUpcomingModal] = useState(false);
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const [showDancerPicker, setShowDancerPicker] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Conflicto de concurrencia (HTTP 409). El servidor entrega ambas versiones; el juez
  // decide. No hay opción por defecto.
  const [scoreConflict, setScoreConflict] = useState<ScoreConflictPayload | null>(null);
  const [isResolvingConflict, setIsResolvingConflict] = useState(false);
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  // Aviso no bloqueante para cuando la acción se completó a medias: el servidor no
  // respondió y no se puede afirmar nada sobre lo que hay guardado.
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [absentNotification, setAbsentNotification] = useState<string | null>(null);

  // Solicitud de revisión de calificación (Juez solicita intervención de Admin)
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [reviewTargetScore, setReviewTargetScore] = useState<ScoreSubmission | null>(null);
  const [reviewTargetDancer, setReviewTargetDancer] = useState<Dancer | null>(null);
  const [reviewReason, setReviewReason] = useState<string>('');
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSuccessToast, setReviewSuccessToast] = useState<string | null>(null);

  const handleOpenReviewModal = (row: { dancer: Dancer; score?: ScoreSubmission | null; turnIndex?: number }) => {
    if (!row.score) return;
    setReviewTargetScore(row.score);
    setReviewTargetDancer(row.dancer);
    setReviewReason('');
    setReviewError(null);
    setShowReviewModal(true);
  };

  const handleSubmitReviewRequest = async () => {
    if (!reviewTargetScore || !reviewTargetDancer) return;
    const trimmed = reviewReason.trim();
    if (!trimmed) {
      setReviewError('El motivo de la solicitud es obligatorio y no puede estar vacío.');
      return;
    }

    setIsSubmittingReview(true);
    setReviewError(null);

    try {
      const result = await api.createScoreReviewRequest({
        scoreId: reviewTargetScore.id,
        reason: trimmed,
      });

      if (result.success) {
        setShowReviewModal(false);
        setReviewReason('');
        setReviewSuccessToast('Solicitud de revisión enviada a la mesa de control con éxito.');
        setTimeout(() => setReviewSuccessToast(null), 3500);
      } else {
        setReviewError(result.error || 'Error al enviar la solicitud de revisión.');
      }
    } catch (err: any) {
      setReviewError(err?.message || 'Error de conexión al enviar la solicitud.');
    } finally {
      setIsSubmittingReview(false);
    }
  };

  // Search & Filter in Dancer Picker
  const [dancerSearch, setDancerSearch] = useState('');
  const [summarySearch, setSummarySearch] = useState('');
  const [summaryFilter, setSummaryFilter] = useState<'all' | 'scored' | 'pending' | 'absent'>('all');

  // Check if current dancer has already been scored by this judge
  const existingScoreForDancer = useMemo(() => {
    if (!currentDancer) return null;
    return findCurrentRoundScore(existingScores, currentDancer.id, currentUser.id) || null;
  }, [currentDancer, existingScores, currentUser.id, roundId, rounds, category.id]);

  // --- DOBLE SEGURO ANTI-ERRORES: CONSENSO EN TIEMPO REAL ENTRE JUECES ---
  // Evaluaciones de los demás jueces para el artista actualmente en pantalla
  const otherJudgesScoresForCurrent = useMemo(() => {
    if (!currentDancer) return [];
    return existingScores.filter(
      (s) =>
        s.dancerId === currentDancer.id &&
        s.judgeId !== currentUser.id &&
        scoreMatchesCurrentRound(s)
    );
  }, [existingScores, currentDancer, currentUser.id, roundId, currentRound, rounds]);

  // Jueces que ya marcaron a este participante como "NO SE PRESENTÓ"
  const otherJudgesWhoMarkedAbsent = useMemo(() => {
    return otherJudgesScoresForCurrent.filter((s) => s.didNotShow);
  }, [otherJudgesScoresForCurrent]);

  // Jueces que ya otorgaron puntuaciones válidas a este participante
  const otherJudgesWhoScoredValid = useMemo(() => {
    return otherJudgesScoresForCurrent.filter((s) => !s.didNotShow && s.finalScore > 0);
  }, [otherJudgesScoresForCurrent]);

  // Broadcast active dancer presence to central API
  const onSetActiveDancerRef = useRef(onSetActiveDancer);
  useEffect(() => {
    onSetActiveDancerRef.current = onSetActiveDancer;
  });

  const lastBroadcastDancerIdRef = useRef<string | null>(null);

  useEffect(() => {
    const presenceKey = currentDancer ? `${roundId || 'legacy'}:${currentDancer.id}` : null;
    if (currentDancer && presenceKey !== lastBroadcastDancerIdRef.current) {
      lastBroadcastDancerIdRef.current = presenceKey;
      if (onSetActiveDancerRef.current) {
        onSetActiveDancerRef.current(currentDancer.id, currentDancer.name, roundId).catch(() => {});
      }
    }
  }, [currentDancer?.id, roundId]);

  // Estado del Modal de Alerta Doble Seguro
  const [doubleSafetyAlert, setDoubleSafetyAlert] = useState<{
    isOpen: boolean;
    type: 'absent_conflict_on_score' | 'score_conflict_on_absent' | 'different_dancer_on_change' | 'confirm_absent_submission';
    targetDancer: Dancer;
    targetDancerIndex: number;
    consensusDancer?: Dancer;
    consensusDancerIndex?: number;
    conflictingJudges: { judgeName: string; didNotShow?: boolean; score?: number; activeDancerName?: string }[];
  } | null>(null);

  // Configurable minimum and maximum scores for this round respecting competition hierarchy
  const minScore = useMemo(() => {
    return getEffectiveMinScore(competition, category, modality);
  }, [competition, category, modality]);

  const maxScore = useMemo(() => {
    return getEffectiveMaxScore(competition, category, modality);
  }, [competition, category, modality]);

  const effectiveMaxPenalty = useMemo(() => {
    return getEffectiveMaxPenalty(competition, category, modality);
  }, [competition, category, modality]);

  const defaultScore = useMemo(() => {
    return deriveDefaultCriterionScore(minScore, maxScore);
  }, [minScore, maxScore]);

  /**
   * Vuelca una nota en los campos del formulario.
   *
   * Se usa al cambiar de participante y también cuando el juez resuelve un conflicto
   * Adoptando la versión del servidor: en ese segundo caso el participante NO cambia, así
   * que el efecto de carga no se dispara y sin esto los campos seguirían mostrando la
   * nota que se descartó.
   */
  const applyScoreToForm = (score: ScoreSubmission | null | undefined) => {
    const initialMap: Record<string, string> = {};
    const defaultStr = formatScore(defaultScore);
    activeCriteria.forEach((c) => {
      const val = score?.criteriaScores?.[c.id];
      // Sin nota cargada se propone la nota por defecto derivada de la escala como línea base rápida.
      initialMap[c.id] = val !== undefined ? formatScore(val) : defaultStr;
    });
    setRawScores(initialMap);
    setRawPenalty(score && score.penalty > 0 ? formatScore(score.penalty) : '');
    setPenaltyReason(score?.penaltyReason || '');
    setActiveReasonPreset('');
  };

  // Load existing score or default to scale-derived value ONLY when switching dancers
  useEffect(() => {
    if (!currentDancer) return;

    if (currentDancer.id !== lastLoadedDancerIdRef.current) {
      lastLoadedDancerIdRef.current = currentDancer.id;
      applyScoreToForm(existingScoreForDancer);
    }
  }, [currentDancer?.id]); // Strictly isolated to current dancer ID change so background polls NEVER revert edits!

  // Parse numerical values & calculate total in real-time
  const parsedScores = useMemo(() => {
    const scoresMap: Record<string, number> = {};
    const errorsMap: Record<string, string> = {};

    activeCriteria.forEach((c) => {
      const str = rawScores[c.id] ?? '';
      const parsed = parseFlexibleDecimal(str);
      const validation = validateScore(parsed, minScore, maxScore);

      if (!validation.valid && str.trim().length > 0) {
        errorsMap[c.id] = validation.error || 'Inválido';
      }
      scoresMap[c.id] = parsed ?? 0;
    });

    return { scoresMap, errorsMap };
  }, [activeCriteria, rawScores, minScore, maxScore]);

  // Calculate sum and average of active criteria
  const { totalCriteriaSum, criteriaAverage } = useMemo(() => {
    let sum = 0;
    activeCriteria.forEach((c) => {
      sum += parsedScores.scoresMap[c.id] || 0;
    });
    const avg = activeCriteria.length > 0 ? sum / activeCriteria.length : 0;
    return {
      totalCriteriaSum: Math.round(sum * 100) / 100,
      criteriaAverage: Math.round(avg * 100) / 100,
    };
  }, [activeCriteria, parsedScores.scoresMap]);

  // Parse numerical penalty and validate against minimum score
  const parsedPenalty = useMemo(() => {
    if (rawPenalty.trim() === '') {
      return { val: 0, valid: true, error: null };
    }
    const parsed = parsePenaltyDecimal(rawPenalty);
    if (parsed.error || parsed.value === null) {
      return {
        val: 0,
        valid: false,
        error: parsed.error || 'Penalización inválida',
      };
    }

    const val = parsed.value;
    const minP = effectiveMinPenalty !== undefined ? effectiveMinPenalty : MIN_PENALTY;
    const validation = validatePenalty(val, effectiveMaxPenalty, minP);
    if (!validation.valid) {
      return {
        val,
        valid: false,
        error: validation.error || 'Penalización inválida',
      };
    }

    // Si restar la penalización deja la nota por debajo del mínimo, se rechaza
    // Una nota neta exactamente igual al mínimo sí es válida
    if (val > 0 && criteriaAverage > 0) {
      const net = Math.round((criteriaAverage - val) * 100) / 100;
      if (net < minScore) {
        return {
          val,
          valid: false,
          error: `La penalización (${val.toFixed(2)}) reduce la nota a ${net.toFixed(2)}, por debajo del mínimo permitido (${minScore.toFixed(2)}). Penalización rechazada.`,
        };
      }
    }

    return {
      val,
      valid: true,
      error: null,
    };
  }, [rawPenalty, criteriaAverage, minScore, effectiveMaxPenalty, effectiveMinPenalty]);

  // Preajustes rápidos de penalización derivados dinámicamente del catálogo efectivo
  const quickPenalties = useMemo(() => {
    const catalog = penaltyDefinitions !== undefined ? penaltyDefinitions : INITIAL_PENALTY_DEFINITIONS;
    return catalog
      .filter((p) => p.active !== false && (p.isQuickAction || p.quickApply) && p.deduction <= effectiveMaxPenalty)
      .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
  }, [penaltyDefinitions, effectiveMaxPenalty]);

  // Net final score strictly based on criteriaAverage - penalty (not artificially elevated)
  const finalNetScore = useMemo(() => {
    const penaltyVal = parsedPenalty.valid ? parsedPenalty.val : 0;
    const net = Math.round((criteriaAverage - penaltyVal) * 100) / 100;
    return net;
  }, [criteriaAverage, parsedPenalty]);

  // Form validity check
  const isFormValid = useMemo(() => {
    for (const c of activeCriteria) {
      const val = parsedScores.scoresMap[c.id];
      if (val === undefined || val < minScore || val > maxScore) {
        return false;
      }
    }
    if (!parsedPenalty.valid) {
      return false;
    }
    const penaltyVal = parsedPenalty.val;
    const net = Math.round((criteriaAverage - penaltyVal) * 100) / 100;
    if (penaltyVal > 0 && net < minScore) {
      return false;
    }
    return true;
  }, [activeCriteria, parsedScores.scoresMap, parsedPenalty, criteriaAverage, minScore, maxScore]);

  // Helper to adjust score by a delta (e.g. +0.1, -0.1, +0.5, -0.5, +1.0, -1.0)
  const adjustScore = (criterionId: string, delta: number) => {
    const current = parseFlexibleDecimal(rawScores[criterionId] ?? minScore.toFixed(2)) ?? minScore;
    const adjusted = Math.min(maxScore, Math.max(minScore, current + delta));
    setRawScores((prev) => ({
      ...prev,
      [criterionId]: formatScore(Math.round(adjusted * 100) / 100),
    }));
  };

  // Helper to adjust penalty incrementally (+0.1, -0.1, +0.5, -0.5, +1.0, -1.0)
  const adjustPenalty = (delta: number) => {
    const parsed = parsePenaltyDecimal(rawPenalty);
    const current = (parsed.value !== null && !parsed.error) ? parsed.value : 0;
    const next = Math.max(0, Math.min(effectiveMaxPenalty, Math.round((current + delta) * 100) / 100));
    setRawPenalty(next === 0 ? '' : formatScore(next));
    if (next === 0) {
      setPenaltyReason('');
      setActiveReasonPreset('');
    }
  };

  // Helper to directly set score from preset buttons
  const setDirectScore = (criterionId: string, val: number) => {
    setRawScores((prev) => ({
      ...prev,
      [criterionId]: formatScore(val),
    }));
  };

  // Quick preset penalties
  const setQuickPenalty = (val: number, reason: string) => {
    setRawPenalty(formatScore(val));
    setPenaltyReason(reason);
    setActiveReasonPreset(reason);
  };

  const handleClearPenalty = () => {
    setRawPenalty('');
    setPenaltyReason('');
    setActiveReasonPreset('');
  };

  // Handle final submission confirmation
  const handleConfirmSubmit = async () => {
    if (!currentDancer || !isFormValid) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmitScore({
        dancerId: currentDancer.id,
        roundId,
        judgeId: currentUser.id,
        judgeName: currentUser.name,
        criteriaScores: parsedScores.scoresMap,
        penalty: parsedPenalty.valid ? parsedPenalty.val : 0,
        penaltyReason: penaltyReason.trim() || undefined,
        totalCriteria: criteriaAverage,
        finalScore: finalNetScore,
        didNotShow: false,
      });

      setShowConfirmModal(false);
      setShowSuccessToast(true);
      setTimeout(() => setShowSuccessToast(false), 2500);

      // Open popup with the NEXT 5 dancers as requested!
      setShowUpcomingModal(true);
    } catch (err: any) {
      if (err instanceof ScoreConflictError) {
        // Conflicto de concurrencia: se abre el comparativo. No se pierde la nota del juez.
        setScoreConflict(err.conflict);
        setShowConfirmModal(false);
        setSubmitError(null);
      } else {
        setSubmitError(err?.message || 'Error al guardar la calificación');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * El juez descarta su versión y adopta la que ya está en el servidor.
   *
   * No basta con recargar el estado: la nota rechazada sigue en la cola local marcada como
   * `failed_terminal` y, sin retirarla, el siguiente sondeo volvería a ponerla por encima de
   * la versión vigente (por ejemplo, una corrección de la mesa de control). Por eso la
   * operación retira el ítem rechazado y recarga en un solo paso, y solo entonces vuelca en
   * los campos lo que el servidor tiene.
   */
  const handleKeepServerVersion = async () => {
    setIsResolvingConflict(true);
    try {
      const targetDancerId = scoreConflict?.dancerId || currentDancer?.id;
      if (!targetDancerId) return;

      await api.discardRejectedScore(targetDancerId, currentUser.id, scoreConflict?.roundId || roundId);

      const serverScore =
        api
          .getState()
          .scores.find(
            (s) =>
              s.dancerId === targetDancerId &&
              s.judgeId === currentUser.id &&
              scoreMatchesCurrentRound(s)
          ) || null;

      // Los campos se rellenan con lo que responde el servidor, no con lo que había
      // escrito el juez: es justamente eso lo que se acaba de descartar.
      applyScoreToForm(serverScore);

      setScoreConflict(null);
      setSubmitError(null);

      if (serverScore || api.isServerReachable()) {
        setShowSuccessToast(true);
        setTimeout(() => setShowSuccessToast(false), 2000);
      } else {
        // No se anuncia éxito si no hubo respuesta: los campos vacíos NO son la versión
        // del servidor, son la ausencia de respuesta. Decir lo contrario haría creer al
        // juez que este participante está sin calificar.
        setSyncWarning(
          'Se descartó tu nota, pero no se pudo consultar al servidor. Vuelve a conectarte para ver la versión vigente.'
        );
        setTimeout(() => setSyncWarning(null), 9000);
      }
    } catch {
      setSubmitError('No se pudo recargar el estado del servidor. Revise la conexión.');
    } finally {
      setIsResolvingConflict(false);
    }
  };

  /**
   * El juez decide que su nota prevalece. Se reenvía con la revisión ACTUAL del servidor
   * (no con la obsoleta), de modo que esta vez el servidor la acepte y registre quién
   * resolvió el conflicto.
   */
  const handleOverwriteWithMine = async () => {
    if (!scoreConflict || !currentDancer) return;
    setIsResolvingConflict(true);
    try {
      await onSubmitScore({
        dancerId: currentDancer.id,
        roundId,
        judgeId: currentUser.id,
        judgeName: currentUser.name,
        criteriaScores: parsedScores.scoresMap,
        penalty: parsedPenalty.valid ? parsedPenalty.val : 0,
        penaltyReason: penaltyReason.trim() || undefined,
        totalCriteria: criteriaAverage,
        finalScore: finalNetScore,
        didNotShow: false,
        expectedRevision: scoreConflict.currentRevision,
        // Marca explicita: el servidor no puede deducir que esto resuelve un 409,
        // porque un guardado normal posterior al primero lleva el mismo expectedRevision.
        resolvesConflict: true,
      });
      setScoreConflict(null);
      setSubmitError(null);
      setShowSuccessToast(true);
      setTimeout(() => setShowSuccessToast(false), 2500);
    } catch (err: any) {
      setScoreConflict(null);
      setSubmitError(err?.message || 'No se pudo resolver el conflicto.');
    } finally {
      setIsResolvingConflict(false);
    }
  };

  // Direct execution of marking a dancer absent with 0.00 pts
  const executeMarkAbsent = async (dancerId: string) => {
    const targetDancer = dancers.find((d) => d.id === dancerId);
    if (!targetDancer) return;

    try {
      if (onMarkAbsent) {
        await onMarkAbsent(dancerId, roundId);
      } else {
        const zeroScores: Record<string, number> = {};
        activeCriteria.forEach((c) => {
          zeroScores[c.id] = 0;
        });
        await onSubmitScore({
          dancerId,
          roundId,
          judgeId: currentUser.id,
          judgeName: currentUser.name,
          criteriaScores: zeroScores,
          penalty: 0,
          penaltyReason: 'Artista o Grupo no se presentó',
          totalCriteria: 0,
          finalScore: 0,
          didNotShow: true,
        });
      }

      setAbsentNotification(`"${targetDancer.name}" marcado como "No se presentó" (0.00 pts).`);
      setTimeout(() => setAbsentNotification(null), 3500);
    } catch (err: any) {
      setAbsentNotification(`Error al reportar inasistencia: ${err?.message || 'Rechazo del servidor'}`);
      setTimeout(() => setAbsentNotification(null), 5000);
    }
  };

  // Safe handler for marking absent that checks for conflicts with other judges & compares active presence
  const handleMarkDidNotShowWithSafety = async (dancerId: string) => {
    const targetDancer = dancers.find((d) => d.id === dancerId);
    if (!targetDancer) return;
    const targetIndex = dancers.findIndex((d) => d.id === dancerId);

    // Conflict Check: did other judges give valid scores (> 0) to this dancer?
    const otherValidScores = existingScores.filter(
      (s) =>
        s.dancerId === dancerId &&
        s.judgeId !== currentUser.id &&
        scoreMatchesCurrentRound(s) &&
        !s.didNotShow &&
        s.finalScore > 0
    );

    if (otherValidScores.length > 0) {
      setDoubleSafetyAlert({
        isOpen: true,
        type: 'score_conflict_on_absent',
        targetDancer,
        targetDancerIndex: targetIndex,
        conflictingJudges: otherValidScores.map((s) => ({
          judgeName: s.judgeName,
          didNotShow: false,
          score: s.finalScore,
        })),
      });
      return;
    }

    // Other judges who marked absent
    const otherAbsentScores = existingScores.filter(
      (s) =>
        s.dancerId === dancerId &&
        s.judgeId !== currentUser.id &&
        scoreMatchesCurrentRound(s) &&
        s.didNotShow
    );

    // Active other judges in this round
    const activeOtherPresences = Object.values(judgeActiveDancers || {}).filter(
      (p) =>
        p.judgeId !== currentUser.id &&
        p.categoryId === category.id &&
        p.modalityId === modality.id &&
        Date.now() - new Date(p.timestamp).getTime() < 30 * 60 * 1000
    );

    // ALWAYS open Double Safety Confirmation Modal before marking absent!
    setDoubleSafetyAlert({
      isOpen: true,
      type: 'confirm_absent_submission',
      targetDancer,
      targetDancerIndex: targetIndex,
      conflictingJudges: [
        ...otherAbsentScores.map((s) => ({ judgeName: s.judgeName, didNotShow: true })),
        ...activeOtherPresences.map((p) => ({ judgeName: p.judgeName, activeDancerName: p.dancerName })),
      ],
    });
  };

  // Safe submission handler checking if other judges marked absent
  const handleInitiateSubmit = () => {
    if (!currentDancer || !isFormValid) return;

    // Conflict Check: did other judges mark this dancer as absent?
    if (otherJudgesWhoMarkedAbsent.length > 0) {
      setDoubleSafetyAlert({
        isOpen: true,
        type: 'absent_conflict_on_score',
        targetDancer: currentDancer,
        targetDancerIndex: selectedDancerIndex,
        conflictingJudges: otherJudgesWhoMarkedAbsent.map((s) => ({
          judgeName: s.judgeName,
          didNotShow: true,
        })),
      });
      return;
    }

    // No conflict: proceed to standard confirmation modal
    setShowConfirmModal(true);
  };

  // Resolution 1: Judge accepts error, marks absent with 0 pts, and advances to the dancer actually on stage
  const handleCorrectToAbsentAndAdvance = async () => {
    if (!doubleSafetyAlert) return;
    const { targetDancer, targetDancerIndex } = doubleSafetyAlert;
    setDoubleSafetyAlert(null);
    await executeMarkAbsent(targetDancer.id);
    if (targetDancerIndex < dancers.length - 1) {
      setSelectedDancerIndex(targetDancerIndex + 1);
    }
  };

  // Resolution 2: Judge confirms that the dancer DID perform on stage (overrides warning)
  const handleForceValidScoreSubmission = () => {
    setDoubleSafetyAlert(null);
    setShowConfirmModal(true);
  };

  // Resolution 3: Judge re-confirms that dancer did not show even though others scored
  const handleForceAbsentSubmission = async () => {
    if (!doubleSafetyAlert) return;
    const { targetDancer } = doubleSafetyAlert;
    setDoubleSafetyAlert(null);
    await executeMarkAbsent(targetDancer.id);
  };

  // Handler for requesting a dancer change with Double Validation
  const requestChangeDancer = (newIndex: number) => {
    if (newIndex < 0 || newIndex >= dancers.length) return;
    if (newIndex === selectedDancerIndex) return;

    const target = dancers[newIndex];
    if (!target) return;

    // 1. Check if other judges active in this category & modality are currently evaluating a DIFFERENT dancer
    const activeOtherPresences = Object.values(judgeActiveDancers || {}).filter(
      (p) =>
        p.judgeId !== currentUser.id &&
        p.categoryId === category.id &&
        p.modalityId === modality.id &&
        Date.now() - new Date(p.timestamp).getTime() < 30 * 60 * 1000
    );

    const differingJudges = activeOtherPresences.filter((p) => p.dancerId !== target.id);

    if (activeOtherPresences.length > 0 && differingJudges.length > 0) {
      const consensusDancerId = differingJudges[0].dancerId;
      const consensusIdx = dancers.findIndex((d) => d.id === consensusDancerId);
      const consensusDancerObj = consensusIdx !== -1 ? dancers[consensusIdx] : undefined;

      if (consensusDancerObj && consensusDancerObj.id !== target.id) {
        setDoubleSafetyAlert({
          isOpen: true,
          type: 'different_dancer_on_change',
          targetDancer: target,
          targetDancerIndex: newIndex,
          consensusDancer: consensusDancerObj,
          consensusDancerIndex: consensusIdx,
          conflictingJudges: differingJudges.map((j) => ({
            judgeName: j.judgeName,
            activeDancerName: j.dancerName,
          })),
        });
        return;
      }
    }

    // 2. Check if other judges already marked target as "No se presentó"
    const othersMarkedTargetAbsent = existingScores.filter(
      (s) =>
        s.dancerId === target.id &&
        s.judgeId !== currentUser.id &&
        scoreMatchesCurrentRound(s) &&
        s.didNotShow
    );

    if (othersMarkedTargetAbsent.length > 0) {
      setDoubleSafetyAlert({
        isOpen: true,
        type: 'absent_conflict_on_score',
        targetDancer: target,
        targetDancerIndex: newIndex,
        conflictingJudges: othersMarkedTargetAbsent.map((s) => ({
          judgeName: s.judgeName,
          didNotShow: true,
        })),
      });
      return;
    }

    // No conflict: select directly
    setSelectedDancerIndex(newIndex);
  };

  // Resolution for different dancer on change: Go to what other judges are evaluating
  const handleGoToConsensusDancer = () => {
    if (!doubleSafetyAlert || doubleSafetyAlert.consensusDancerIndex === undefined) return;
    const targetIdx = doubleSafetyAlert.consensusDancerIndex;
    setDoubleSafetyAlert(null);
    setSelectedDancerIndex(targetIdx);
  };

  // Resolution for different dancer on change: Mark target as absent and go to consensus
  const handleMarkTargetAbsentAndGoToConsensus = async () => {
    if (!doubleSafetyAlert) return;
    const { targetDancer, consensusDancerIndex } = doubleSafetyAlert;
    setDoubleSafetyAlert(null);
    await executeMarkAbsent(targetDancer.id);
    if (consensusDancerIndex !== undefined) {
      setSelectedDancerIndex(consensusDancerIndex);
    }
  };

  // Resolution for different dancer on change: Force selection of target dancer
  const handleConfirmTargetDancer = () => {
    if (!doubleSafetyAlert) return;
    const { targetDancerIndex } = doubleSafetyAlert;
    setDoubleSafetyAlert(null);
    setSelectedDancerIndex(targetDancerIndex);
  };

  // The 5 upcoming dancers in sequence after the currently selected dancer
  const upcomingFiveDancers = useMemo(() => {
    const startIdx = selectedDancerIndex + 1;
    return dancers.slice(startIdx, startIdx + 5);
  }, [dancers, selectedDancerIndex]);

  // Count how many dancers in this round are scored
  const scoredDancerIds = useMemo(() => {
    return new Set(
      existingScores
        .filter((s) => s.judgeId === currentUser.id && scoreMatchesCurrentRound(s))
        .map((s) => s.dancerId)
    );
  }, [existingScores, currentUser.id, roundId, currentRound, rounds]);

  const totalScoredByJudge = dancers.filter((d) => scoredDancerIds.has(d.id)).length;
  const totalAbsentByJudge = dancers.filter((d) => {
    const s = findCurrentRoundScore(existingScores, d.id, currentUser.id);
    return isDancerOfficiallyAbsent(d) || Boolean(s?.didNotShow);
  }).length;

  // Filtered dancers for the quick selector
  const filteredPickerDancers = useMemo(() => {
    if (!dancerSearch.trim()) return dancers;
    const q = dancerSearch.toLowerCase();
    return dancers.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.studioOrCountry && d.studioOrCountry.toLowerCase().includes(q)) ||
        (Boolean(d.bibNumber) && d.bibNumber!.includes(q))
    );
  }, [dancers, dancerSearch]);

  // Dancers list for the Summary Board
  const summaryDancerRows = useMemo(() => {
    return dancers
      .map((d, index) => {
        const score = findCurrentRoundScore(existingScores, d.id, currentUser.id);
        const isAbsent = isDancerOfficiallyAbsent(d) || Boolean(score?.didNotShow);
        const isScored = !isAbsent && score !== undefined;
        return {
          dancer: d,
          turnIndex: index + 1,
          score,
          isAbsent,
          isScored,
        };
      })
      .filter((row) => {
        if (summaryFilter === 'scored') return row.isScored;
        if (summaryFilter === 'pending') return !row.isScored && !row.isAbsent;
        if (summaryFilter === 'absent') return row.isAbsent;
        return true;
      })
      .filter((row) => {
        if (!summarySearch.trim()) return true;
        const q = summarySearch.toLowerCase();
        return (
          row.dancer.name.toLowerCase().includes(q) ||
          (row.dancer.studioOrCountry && row.dancer.studioOrCountry.toLowerCase().includes(q))
        );
      });
  }, [dancers, existingScores, currentUser.id, summaryFilter, summarySearch, roundId, rounds, category.id]);

  // Export judge summary to Excel
  const exportJudgeSummaryToExcel = async () => {
    const rows = dancers.map((d, idx) => {
      const score = findCurrentRoundScore(existingScores, d.id, currentUser.id);
      const isAbsent = isDancerOfficiallyAbsent(d) || Boolean(score?.didNotShow);

      const rowData: Record<string, any> = {
        'Turno': idx + 1,
        'Ronda': roundId || 'Sin ronda (legacy)',
        'Artista / Grupo': d.name,
        'Academia / Escuela': d.studioOrCountry || 'Independiente',
        'Estado': isAbsent
          ? 'Artista o Grupo no se presentó'
          : score
          ? 'Calificado'
          : 'Pendiente',
      };

      if (showDorsal) {
        rowData['Dorsal'] = d.bibNumber;
      }

      // Add criteria
      activeCriteria.forEach((c) => {
        const cScore = isAbsent ? 0 : score?.criteriaScores[c.id];
        rowData[c.name] = cScore !== undefined ? formatScore(cScore) : '-';
      });

      rowData['Deducción Penalización'] = isAbsent ? '0.00' : score?.penalty ? `-${formatScore(score.penalty)}` : '0.00';
      rowData['Motivo Falta'] = score?.penaltyReason || '-';
      rowData['Puntaje Neto Final'] = isAbsent ? '0.00' : score ? formatScore(score.finalScore) : '-';

      return rowData;
    });

    const XLSX = await loadXLSX();
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Resumen Juez');
    XLSX.writeFile(
      wb,
      sanitizeFilename(
        `Resumen_Juez_${currentUser.name.replace(/\s+/g, '_')}_${category.name}_${modality.name}.xlsx`
      )
    );
  };

  if (!currentDancer) {
    return (
      <div className="max-w-md mx-auto p-8 text-center text-slate-300">
        <p>No hay bailarines inscritos en esta modalidad.</p>
        <button
          onClick={onBackToCategories}
          className="mt-4 px-4 py-2 bg-slate-800 rounded-xl text-white font-medium text-xs"
        >
          Volver a Categorías
        </button>
      </div>
    );
  }

  const previousDancer = selectedDancerIndex > 0 ? dancers[selectedDancerIndex - 1] : null;
  const nextDancer = selectedDancerIndex < dancers.length - 1 ? dancers[selectedDancerIndex + 1] : null;

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 pb-44 overflow-x-hidden">
      {!isDurableStorage && (
        <div className="mb-3 p-3 rounded-2xl bg-amber-950/80 border-2 border-amber-600/70 text-amber-200 text-xs flex items-center gap-2.5 shadow-lg">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
          <div>
            <strong className="font-bold">Almacenamiento no duradero (memoria):</strong> No se guardarán calificaciones sin conexión si se recarga la página o se cierra el navegador. Se requiere IndexedDB para persistencia segura.
          </div>
        </div>
      )}

      {/* Top Navigation & Round Info Bar - Fully Responsive Stacked on Mobile, Single Row on Desktop */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 mb-4 text-xs bg-slate-900/60 border border-slate-800/80 rounded-2xl p-2.5 sm:p-3">
        {/* Row 1: Breadcrumb Navigation & Category Name */}
        <div className="flex items-center justify-between gap-2 min-w-0 w-full md:w-auto">
          <button
            onClick={onBackToCategories}
            className="text-amber-400 hover:text-amber-300 flex items-center gap-1 font-bold transition py-1 shrink-0"
            title="Volver a la selección de categorías"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            <span className="text-xs">Categorías</span>
          </button>

          <div className="text-center truncate px-2 min-w-0 flex-1">
            <span className="text-slate-400 font-medium text-xs">
              {category.name} <span className="text-slate-400">/</span>{' '}
            </span>
            <span className="text-white font-bold text-xs truncate">
              {modality.name}
            </span>
          </div>

          <button
            onClick={onGoToPodium}
            className="md:hidden text-amber-400 hover:text-amber-300 font-bold text-xs flex items-center gap-0.5 transition py-1 shrink-0"
            title="Ir al Podio y Mesa de Debate"
          >
            <span>Podio</span>
            <ChevronRight className="w-4 h-4 shrink-0" />
          </button>
        </div>

        {/* Row 2: Action Buttons (Resumen Progress Badge, Dorsal Toggle, & Podio on Desktop) */}
        <div className="flex items-center justify-between md:justify-end gap-2 w-full md:w-auto pt-2 md:pt-0 border-t md:border-t-0 border-slate-800/60 min-w-0">
          {/* Quick Resumen Button */}
          <button
            onClick={() => setShowSummaryModal(true)}
            className="flex-1 md:flex-none px-2.5 py-1.5 rounded-xl bg-amber-400/10 hover:bg-amber-400/20 text-amber-300 border border-amber-500/30 text-xs font-bold flex items-center justify-center gap-1.5 transition min-w-0 truncate"
            title="Ver resumen completo de calificaciones de la ronda"
          >
            <FileText className="w-3.5 h-3.5 shrink-0 text-amber-400" />
            <span className="truncate">Resumen</span>
            <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-xs font-black shrink-0">
              {totalScoredByJudge}/{dancers.length}
            </span>
          </button>

          {/* Dorsal Visibility Toggle (Salsa Mode) */}
          <button
            onClick={toggleDorsal}
            className={`flex-1 md:flex-none px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition border min-w-0 truncate ${
              showDorsal
                ? 'bg-slate-800 text-slate-200 border-slate-700'
                : 'bg-emerald-950/60 text-emerald-300 border-emerald-800/60'
            }`}
            title={showDorsal ? 'Ocultar dorsales (Modo Salsa)' : 'Mostrar dorsales'}
          >
            {showDorsal ? <Eye className="w-3.5 h-3.5 shrink-0" /> : <EyeOff className="w-3.5 h-3.5 shrink-0 text-emerald-400" />}
            <span className="truncate">{showDorsal ? 'Dorsal Visible' : 'Modo Salsa'}</span>
          </button>

          {/* Desktop Podio Button */}
          <button
            onClick={onGoToPodium}
            className="hidden md:flex text-amber-400 hover:text-amber-300 font-bold text-xs items-center gap-1 transition py-1 shrink-0 ml-1"
            title="Ir al Podio y Mesa de Debate"
          >
            <span>Podio</span>
            <ChevronRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </div>

      {/* Main Dancer Header - Centered Name & School */}
      <div className="p-4 sm:p-6 rounded-3xl bg-slate-900 border border-slate-800 shadow-xl mb-4 relative z-30">
        {/* Background glow isolated with overflow-hidden */}
        <div className="absolute inset-0 overflow-hidden rounded-3xl pointer-events-none">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-64 h-24 bg-amber-500/10 blur-3xl rounded-full" />
        </div>

        {/* Quick Search Dropdown Component without Dorsals, with Pending Counter and 'No se presentó' state */}
        <QuickDancerDropdown
          dancers={dancers}
          selectedIndex={selectedDancerIndex}
          onSelectDancer={requestChangeDancer}
          existingScores={existingScores}
          rounds={rounds}
          roundId={roundId}
          currentUserId={currentUser.id}
          onMarkAbsent={handleMarkDidNotShowWithSafety}
          showDorsal={showDorsal}
        />

        {/* Centered Artist Name & Centered School Name */}
        <div className="text-center py-2 px-2">
          {showDorsal && currentDancer.bibNumber && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400 text-slate-950 font-black text-xs mb-2 shadow-sm">
              <span>Dorsal #{currentDancer.bibNumber}</span>
            </div>
          )}

          <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight leading-tight">
            {currentDancer.name}
          </h2>

          {currentDancer.studioOrCountry ? (
            <p className="text-sm sm:text-base font-semibold text-amber-400 mt-1">
              {currentDancer.studioOrCountry}
            </p>
          ) : (
            <p className="text-xs text-slate-400 mt-1 italic">
              Artista Independiente / Sin Escuela registrada
            </p>
          )}

          <div className="mt-3 flex flex-col items-center justify-center gap-2 text-xs w-full text-center">
            <span className="px-3.5 py-1 rounded-full bg-slate-800 text-slate-300 font-mono inline-block">
              Turno {selectedDancerIndex + 1} de {dancers.length}
            </span>

            {existingScoreForDancer && (
              <div className="flex items-center justify-center w-full mt-1">
                <span
                  className={`px-4 py-1.5 rounded-full font-bold flex items-center justify-center gap-2 text-xs shadow-md mx-auto ${
                    existingScoreForDancer.syncStatus === 'failed_terminal'
                      ? 'bg-rose-950/90 text-rose-300 border-2 border-rose-700/80 shadow-rose-950/50'
                      : !existingScoreForDancer.confirmed
                      ? 'bg-amber-950/90 text-amber-300 border-2 border-amber-700/80'
                      : existingScoreForDancer.didNotShow
                      ? 'bg-rose-950/90 text-rose-300 border-2 border-rose-700/80 shadow-rose-950/50'
                      : 'bg-emerald-950/90 text-emerald-300 border-2 border-emerald-700/80'
                  }`}
                >
                  {existingScoreForDancer.syncStatus === 'failed_terminal' ? (
                    <>
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>Rechazado por el servidor: {existingScoreForDancer.syncError?.message || 'Error'}</span>
                    </>
                  ) : !existingScoreForDancer.confirmed ? (
                    !isDurableStorage ? (
                      <>
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>Almacenamiento no duradero (En memoria - no recuperable offline)</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="w-4 h-4 text-amber-400 shrink-0 animate-spin" />
                        <span>Guardado local (Pendiente de sincronizar)</span>
                      </>
                    )
                  ) : existingScoreForDancer.didNotShow ? (
                    <>
                      <UserX className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>No se presentó (0.00 pts)</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Ya calificado ({formatScore(existingScoreForDancer.finalScore)} pts)</span>
                    </>
                  )}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Previous and Next Navigation Bar with Artist Name Previews */}
        <div className="flex items-center justify-between gap-2 mt-4 pt-4 border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => requestChangeDancer(selectedDancerIndex - 1)}
            disabled={selectedDancerIndex === 0}
            className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-750 disabled:opacity-30 disabled:cursor-not-allowed text-slate-300 text-xs font-semibold transition flex items-center justify-start gap-1.5 truncate"
            title="Participante anterior"
          >
            <ChevronLeft className="w-4 h-4 shrink-0 text-amber-400" />
            <span className="truncate">
              {previousDancer ? previousDancer.name : 'Inicio'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowDancerPicker(true)}
            className="px-3 py-2 rounded-xl bg-slate-800/60 hover:bg-slate-800 text-slate-400 hover:text-white text-xs font-mono transition shrink-0"
            title="Ver lista completa de participantes"
          >
            {selectedDancerIndex + 1}/{dancers.length}
          </button>

          <button
            type="button"
            onClick={() => requestChangeDancer(selectedDancerIndex + 1)}
            disabled={selectedDancerIndex === dancers.length - 1}
            className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-750 disabled:opacity-30 disabled:cursor-not-allowed text-slate-300 text-xs font-semibold transition flex items-center justify-end gap-1.5 truncate"
            title="Siguiente participante"
          >
            <span className="truncate">
              {nextDancer ? nextDancer.name : 'Fin'}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0 text-amber-400" />
          </button>
        </div>
      </div>

      {/* LIVE CROSS-JUDGE CONSENSUS WARNING BANNER (SEGURO EN VIVO) */}
      {otherJudgesWhoMarkedAbsent.length > 0 && !existingScoreForDancer && (
        <div className="p-4 rounded-3xl bg-amber-950/40 border-2 border-amber-500/60 text-amber-200 mb-4 shadow-xl animate-in fade-in">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0 mt-0.5 sm:mt-0 shadow-md">
                <AlertTriangle className="w-5 h-5 text-amber-400 animate-pulse" />
              </div>
              <div>
                <h4 className="font-black text-white text-xs sm:text-sm flex items-center gap-2">
                  <span>¡Alerta de Jurado! Otros jueces marcaron: NO SE PRESENTÓ</span>
                  <span className="px-2 py-0.5 rounded-full bg-rose-950 text-rose-300 border border-rose-800 text-xs font-bold">
                    {otherJudgesWhoMarkedAbsent.length} {otherJudgesWhoMarkedAbsent.length === 1 ? 'juez' : 'jueces'}
                  </span>
                </h4>
                <p className="text-[11px] sm:text-xs text-amber-300/90 mt-0.5">
                  {otherJudgesWhoMarkedAbsent.map((s) => s.judgeName).join(', ')} ya registraron que este participante no salió a pista.
                  Si estás evaluando a quien baila ahora, verifica si corresponde al siguiente artista ({nextDancer?.name || 'siguiente en orden'}).
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto self-end sm:self-center shrink-0">
              <button
                type="button"
                onClick={() => handleMarkDidNotShowWithSafety(currentDancer.id)}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs shadow-md transition flex items-center justify-center gap-1.5 active:scale-95"
              >
                <UserX className="w-3.5 h-3.5" />
                <span>Marcar "No se presentó" (0 pts)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rules Notice & Progress */}
      <div className="mb-4 flex items-center justify-between text-[11px] text-slate-400 bg-slate-900/60 border border-slate-800 px-3.5 py-2.5 rounded-2xl">
        <span className="flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          Puntuación por criterio: <strong>{minScore.toFixed(2)} a {maxScore.toFixed(2)}</strong> (soporta punto y coma decimal).
        </span>
        <button
          onClick={() => setShowSummaryModal(true)}
          className="text-amber-400 hover:text-amber-300 font-mono font-bold underline"
        >
          {totalScoredByJudge}/{dancers.length} calificados
        </button>
      </div>

      {/* Criteria Scoring Form (With expanded -2, -1, -0.5, -0.25, -0.1 and presets) */}
      <div className="space-y-3.5 mb-6">
        {activeCriteria.map((criterion, index) => {
          const currentValStr = rawScores[criterion.id] ?? '';
          const currentValNum = parsedScores.scoresMap[criterion.id] ?? 8.0;
          const error = parsedScores.errorsMap[criterion.id];

          return (
            <div
              key={criterion.id}
              className={`p-4 rounded-3xl bg-slate-900 border transition-all ${
                error
                  ? 'border-rose-500/80 bg-rose-950/20'
                  : 'border-slate-800 hover:border-slate-700 shadow-md'
              }`}
            >
              <div className="flex items-center justify-between gap-3 mb-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="w-6 h-6 rounded-full bg-slate-800 text-amber-400 text-xs font-black flex items-center justify-center font-mono shrink-0">
                    {index + 1}
                  </span>
                  <label
                    htmlFor={`crit-input-${criterion.id}`}
                    className="text-xs sm:text-sm font-bold text-white leading-tight"
                  >
                    {criterion.name}
                  </label>
                </div>

                {/* Score Input Box accepting . and , */}
                <div className="flex items-center gap-1 shrink-0">
                  <input
                    id={`crit-input-${criterion.id}`}
                    type="text"
                    inputMode="decimal"
                    value={currentValStr}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRawScores((prev) => ({ ...prev, [criterion.id]: val }));
                    }}
                    placeholder={formatScore(defaultScore)}
                    className={`w-20 text-center py-1.5 px-2 font-mono font-black text-base rounded-xl border focus:outline-hidden transition ${
                      error
                        ? 'border-rose-500 text-rose-300 bg-rose-950/40'
                        : 'border-slate-700 bg-slate-950 text-amber-400 focus:border-amber-400 focus:ring-1 focus:ring-amber-400'
                    }`}
                  />
                  <span className="text-xs text-slate-400 font-mono">pts</span>
                </div>
              </div>

              {/* Direct Quick Presets Bar */}
              <div className="flex items-center gap-1 overflow-x-auto py-1 scrollbar-none mb-2">
                <span className="text-xs text-slate-400 mr-1 shrink-0 font-medium">Nota rápida:</span>
                {(maxScore <= 10
                  ? [5.0, 5.5, 6.0, 6.5, 7.0, 7.5, 8.0, 8.5, 9.0, 9.5, 10.0]
                  : [
                      minScore,
                      roundToPrecision(minScore + (maxScore - minScore) * 0.25, 1),
                      roundToPrecision(minScore + (maxScore - minScore) * 0.5, 1),
                      roundToPrecision(minScore + (maxScore - minScore) * 0.75, 1),
                      roundToPrecision(maxScore * 0.8, 1),
                      roundToPrecision(minScore + (maxScore - minScore) * 0.9, 1),
                      maxScore,
                    ]
                )
                  .filter((val, idx, arr) => val >= minScore && val <= maxScore && arr.indexOf(val) === idx)
                  .map((presetVal) => {
                  const isActive = currentValStr === formatScore(presetVal);
                  return (
                    <button
                      key={presetVal}
                      type="button"
                      onClick={() => setDirectScore(criterion.id, presetVal)}
                      className={`h-6 px-2 rounded-md text-[11px] font-mono font-semibold transition shrink-0 ${
                        isActive
                          ? 'bg-amber-400 text-slate-950 font-black'
                          : 'bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800'
                      }`}
                    >
                      {presetVal.toFixed(1)}
                    </button>
                  );
                })}
              </div>

              {/* Touch Stepper Addition-Only Options (+0.05, +0.10, +0.20, +0.25, +0.30, +0.40, +0.50, +0.60, +0.75) */}
              <div className="pt-2 border-t border-slate-800/60">
                <div className="grid grid-cols-5 sm:grid-cols-9 gap-1 py-1 w-full">
                  {CRITERION_QUICK_INCREMENTS.map((step) => (
                    <button
                      key={step.label}
                      type="button"
                      onClick={() => adjustScore(criterion.id, step.val)}
                      className="w-full h-11 min-h-[44px] px-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-400 text-xs sm:text-[11px] font-mono font-bold transition active:scale-95 border border-slate-700/80 flex items-center justify-center focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                      title={`Sumar ${step.val.toFixed(2)} puntos`}
                      aria-label={`Sumar ${step.val.toFixed(2)} puntos a ${criterion.name}`}
                    >
                      {step.label}
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <p className="text-[11px] text-rose-400 mt-2 font-medium">
                  {error}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Penalty Box / Cajón de Penalización (0.3 a 3.0) */}
      <div className="p-4 sm:p-5 rounded-3xl bg-amber-950/20 border border-amber-500/30 mb-8">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm sm:text-base font-bold text-amber-300">
                Cajón de Penalización / Deducción
              </h3>
            </div>
            <p className="text-xs text-amber-200/70 mt-0.5">
              {effectiveMaxPenalty > 0 ? (
                <>
                  Rango reglamentario de <strong>{(effectiveMinPenalty !== undefined ? effectiveMinPenalty : MIN_PENALTY).toFixed(2)} a {effectiveMaxPenalty.toFixed(2)}</strong> (admite punto o coma). Se descuenta de la nota final.
                </>
              ) : (
                <>Penalizaciones deshabilitadas para esta ronda (límite máximo 0.00).</>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-3">
          <div className="relative w-full sm:w-44">
            <input
              type="text"
              inputMode="decimal"
              value={rawPenalty}
              onChange={(e) => setRawPenalty(e.target.value)}
              placeholder="0.00"
              className={`w-full py-2 px-3 font-mono font-black text-lg text-center rounded-2xl border focus:outline-hidden transition ${
                !parsedPenalty.valid
                  ? 'border-rose-500 bg-rose-950/40 text-rose-300'
                  : rawPenalty.trim() !== ''
                  ? 'border-amber-400 bg-amber-950/40 text-amber-300 font-bold'
                  : 'border-slate-700 bg-slate-950 text-slate-300 focus:border-amber-400'
              }`}
            />
            <span className="absolute right-3 top-2.5 text-xs text-slate-400 font-mono">
              pts
            </span>
          </div>

          <input
            type="text"
            value={penaltyReason}
            onChange={(e) => setPenaltyReason(e.target.value)}
            placeholder="Motivo de la falta (opcional)..."
            className="flex-1 py-2 px-3 bg-slate-950 border border-slate-700 rounded-2xl text-xs text-slate-200 placeholder-slate-500 focus:outline-hidden focus:border-amber-400"
          />

          <button
            type="button"
            onClick={handleClearPenalty}
            disabled={rawPenalty.trim() === '' && penaltyReason.trim() === ''}
            className="h-11 min-h-[44px] min-w-[44px] px-4 rounded-2xl font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition active:scale-95 focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0"
            title="Borrar penalización y motivo"
            aria-label="Borrar penalización"
          >
            <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>BORRAR</span>
          </button>
        </div>

        {!parsedPenalty.valid && (
          <p className="text-xs text-rose-400 mb-3 font-medium">
            {parsedPenalty.error}
          </p>
        )}

        {/* Quick Penalty Presets */}
        {quickPenalties.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-amber-500/20">
            <span className="text-[11px] text-amber-400/80 mr-1 font-medium">Preajustes reglamentarios:</span>
            {quickPenalties.map((preset) => (
              <button
                key={preset.id || preset.code}
                type="button"
                onClick={() => setQuickPenalty(preset.deduction, preset.description || preset.name)}
                className={`px-2.5 py-1 text-xs font-mono font-medium rounded-xl transition active:scale-95 ${
                  rawPenalty === formatScore(preset.deduction)
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'bg-slate-900 hover:bg-slate-800 text-amber-300 border border-amber-500/30'
                }`}
              >
                -{formatScore(preset.deduction)} ({preset.name})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Sticky Bottom Summary Bar & Action */}
      <div className="fixed bottom-0 left-0 right-0 z-30 bg-slate-950/95 backdrop-blur-md border-t border-slate-800 p-2 sm:p-3.5 shadow-2xl max-w-full overflow-hidden">
        <div className="max-w-4xl mx-auto flex flex-col gap-2 min-w-0 w-full">
          {/* Top Row: Live Score Metrics (Promedio Base, Deducción & Puntaje Neto Final) */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-4 bg-slate-900/90 border border-slate-800/90 rounded-2xl px-2.5 py-2 sm:px-4 sm:py-2.5 shadow-inner min-w-0 w-full">
            <div className="flex items-center gap-2 sm:gap-5 min-w-0 truncate">
              <div className="min-w-0 truncate">
                <span className="text-xs sm:text-xs text-slate-400 uppercase tracking-wider font-semibold block truncate">
                  Promedio Base ({activeCriteria.length})
                </span>
                <span className="text-xs sm:text-lg font-mono font-bold text-slate-200 block">
                  {formatScore(criteriaAverage)}
                </span>
              </div>

              {parsedPenalty.valid && parsedPenalty.val > 0 && (
                <div className="pl-2 sm:pl-3 border-l border-slate-800 min-w-0 truncate">
                  <span className="text-xs sm:text-xs text-amber-400 uppercase tracking-wider font-semibold block truncate">
                    Deducción
                  </span>
                  <span className="text-xs sm:text-lg font-mono font-bold text-amber-400 block">
                    -{formatScore(parsedPenalty.val)}
                  </span>
                </div>
              )}
            </div>

            <div className="pl-2 sm:pl-3 border-l-2 border-amber-400/80 text-right shrink-0">
              <span className="text-xs sm:text-xs text-amber-400 uppercase tracking-wider font-black block truncate">
                Puntaje Neto Final
              </span>
              <span className="text-base sm:text-2xl font-mono font-black text-white leading-tight block">
                {formatScore(finalNetScore)}
              </span>
            </div>
          </div>

          {/* Bottom Row: Actions (Resumen de Calificación & Enviar / Actualizar Nota) */}
          <div className="grid grid-cols-2 gap-2 w-full min-w-0">
            <button
              type="button"
              onClick={() => setShowSummaryModal(true)}
              className="h-11 sm:h-12 px-2 sm:px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/80 font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-95 w-full min-w-0"
              title="Abrir resumen de calificaciones de la ronda"
            >
              <FileText className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate sm:hidden">Resumen</span>
              <span className="truncate hidden sm:inline">Resumen de Calificación</span>
            </button>

            {existingScoreForDancer && currentUser.role === 'judge' ? (
              (() => {
                const pendingReviewForCurrent = (scoreReviewRequests || api.getState().scoreReviewRequests || []).find(
                  (r) => r.scoreId === existingScoreForDancer.id && r.status === 'pending'
                );
                if (pendingReviewForCurrent) {
                  return (
                    <button
                      type="button"
                      disabled
                      className="h-11 sm:h-12 px-2 sm:px-4 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 cursor-not-allowed opacity-80 w-full min-w-0"
                      title="Ya existe una solicitud de revisión pendiente enviada a la mesa de control"
                    >
                      <Clock className="w-4 h-4 shrink-0 text-amber-400" />
                      <span className="truncate">Revisión solicitada</span>
                    </button>
                  );
                }
                return (
                  <button
                    type="button"
                    onClick={() => {
                      if (currentDancer) {
                        handleOpenReviewModal({
                          dancer: currentDancer,
                          score: existingScoreForDancer,
                          turnIndex: selectedDancerIndex + 1,
                        });
                      }
                    }}
                    className="h-11 sm:h-12 px-2 sm:px-4 rounded-2xl bg-sky-600 hover:bg-sky-500 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-sky-600/20 active:scale-95 transition w-full min-w-0"
                    title="Esta calificación ya fue enviada. Pulsa para solicitar revisión a la mesa de control"
                  >
                    <FileText className="w-4 h-4 shrink-0" />
                    <span className="truncate sm:hidden">Solicitar rev.</span>
                    <span className="truncate hidden sm:inline">Solicitar revisión</span>
                  </button>
                );
              })()
            ) : (
              <button
                type="button"
                disabled={!isFormValid || isSubmitting}
                onClick={handleInitiateSubmit}
                className="h-11 sm:h-12 px-2 sm:px-5 rounded-2xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-amber-500/20 active:scale-95 transition w-full min-w-0"
              >
                <Send className="w-4 h-4 shrink-0" />
                <span className="truncate sm:hidden">
                  {existingScoreForDancer ? 'Actualizar' : 'Enviar'}
                </span>
                <span className="truncate hidden sm:inline">
                  {existingScoreForDancer ? 'Actualizar Nota' : 'Enviar Calificación'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      {showConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs overflow-y-auto"
        >
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl text-slate-100 max-h-[90vh] overflow-y-auto my-auto">
            {/* NIVEL 1 — Acción */}
            <div className="flex items-center gap-2 mb-4 pb-3 border-b border-slate-800">
              <Sparkles className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
              <h3 id="confirm-modal-title" className="text-lg font-bold text-white tracking-tight">
                Confirmar Envío de Calificación
              </h3>
            </div>

            {submitError && (
              <div role="alert" className="mb-4 p-3 rounded-2xl bg-rose-950/90 border border-rose-800 text-rose-300 text-xs flex items-start gap-2 shadow-inner">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex-1">
                  <p className="font-bold text-rose-200">Rechazo del Servidor</p>
                  <p>{submitError}</p>
                </div>
              </div>
            )}

            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 mb-4 space-y-3">
              {/* NIVEL 2 — Participante */}
              <div className="text-center py-1">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                  Participante
                </span>
                <span className="text-lg sm:text-xl font-black text-white block leading-snug break-words">
                  {currentDancer.name}
                </span>
                {currentDancer.studioOrCountry && (
                  <span className="text-xs text-slate-300 font-medium block mt-0.5 break-words">
                    {currentDancer.studioOrCountry}
                  </span>
                )}
                {showDorsal && (
                  <span className="inline-block text-xs text-slate-400 font-mono mt-1 px-2 py-0.5 rounded bg-slate-900 border border-slate-800">
                    Dorsal #{currentDancer.bibNumber}
                  </span>
                )}
              </div>

              {/* NIVEL 3 — Datos de la evaluación */}
              <div className="pt-3 border-t border-slate-800/80 space-y-2 text-xs">
                <div className="flex justify-between items-start gap-2">
                  <span className="text-slate-400 shrink-0">Categoría / Modalidad:</span>
                  <span className="text-slate-200 font-medium text-right break-words">
                    {category.name} / {modality.name}
                  </span>
                </div>
                <div className="flex justify-between items-center gap-2">
                  <span className="text-slate-400 shrink-0">Juez evaluador:</span>
                  <span className="font-semibold text-slate-100">{currentUser.name}</span>
                </div>
                <div className="flex justify-between items-center gap-2">
                  <span className="text-slate-400 shrink-0">Promedio Criterios Base:</span>
                  <span className="font-mono font-semibold text-slate-200">
                    {formatScore(criteriaAverage)} pts
                  </span>
                </div>

                {/* NIVEL 4 — PENALIZACIÓN */}
                {parsedPenalty.valid && parsedPenalty.val > 0 && (
                  <div className="pt-2.5 pb-2.5 px-3 rounded-xl bg-amber-950/20 border border-amber-500/30 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="text-xs font-bold text-amber-300 block">
                        Deducción por penalización
                      </span>
                      <span className="text-[11px] text-amber-200/80 italic block truncate mt-0.5">
                        {penaltyReason || 'Falta reglamentaria'}
                      </span>
                    </div>
                    <span className="text-base font-mono font-bold text-amber-300 shrink-0">
                      -{formatScore(parsedPenalty.val)} pts
                    </span>
                  </div>
                )}

                {/* NIVEL 5 — RESULTADO FINAL */}
                <div className="flex justify-between items-center pt-3 border-t border-slate-800 text-white">
                  <div>
                    <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-100 block">
                      Puntaje Neto Final:
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-2xl sm:text-3xl font-mono text-amber-400 font-black tracking-tight">
                      {formatScore(finalNetScore)}
                    </span>
                    <span className="text-xs font-bold text-amber-300 ml-1">pts</span>
                  </div>
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-300/90 mb-5 leading-relaxed">
              Al confirmar, tu nota quedará registrada en el sistema. A continuación podrás elegir al siguiente artista o marcar inasistencias.
            </p>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="flex-1 min-h-[44px] py-3 px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 active:bg-slate-750 text-slate-200 hover:text-white font-bold text-xs tracking-wide transition border border-slate-700/60 focus:outline-hidden focus:ring-2 focus:ring-slate-400"
              >
                Volver a Revisar
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirmSubmit}
                className="flex-1 min-h-[44px] py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 active:bg-amber-500 text-slate-950 font-black text-xs sm:text-sm tracking-wide shadow-md transition flex items-center justify-center gap-1.5 focus:outline-hidden focus:ring-2 focus:ring-amber-300 focus:ring-offset-2 focus:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CheckCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{isSubmitting ? 'Guardando...' : 'Confirmar Envío'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* POPUP CON LOS 5 PRÓXIMOS ARTISTAS O GRUPOS (Con opción de selección o 'No se presenta') */}
      {showUpcomingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl text-slate-100 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3">
              <div className="flex items-center gap-2">
                <CheckCircle className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="text-base sm:text-lg font-black text-white leading-tight">
                    ¡Calificación Guardada! Próximos en Tarima
                  </h3>
                  <p className="text-xs text-slate-400">
                    Listado de los siguientes participantes en orden de presentación
                  </p>
                </div>
              </div>

              <button
                onClick={() => setShowUpcomingModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-amber-300/90 bg-amber-950/30 border border-amber-500/20 px-3 py-2 rounded-xl mb-3">
              Selecciona el siguiente artista a calificar o marca <strong>"No se presenta"</strong> si no asistió (el sistema le asignará 0 automáticamente).
            </p>

            {/* List of the Next 5 Artists */}
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 mb-4">
              {upcomingFiveDancers.length === 0 ? (
                <div className="p-6 text-center bg-slate-950 rounded-2xl border border-slate-800 text-slate-400 text-xs">
                  <Sparkles className="w-6 h-6 text-amber-400 mx-auto mb-2" />
                  <p className="font-bold text-white">¡Has llegado al final de la ronda!</p>
                  <p className="text-slate-400 mt-1">
                    No hay más participantes posteriores en esta modalidad. Puedes revisar el resumen completo o ir al podio.
                  </p>
                </div>
              ) : (
                upcomingFiveDancers.map((dancer, relativeIdx) => {
                  const absoluteIdx = selectedDancerIndex + 1 + relativeIdx;
                  const dancerScore = findCurrentRoundScore(existingScores, dancer.id, currentUser.id);
                  const isAbsent = isDancerOfficiallyAbsent(dancer) || Boolean(dancerScore?.didNotShow);
                  const isScored = !isAbsent && dancerScore !== undefined;

                  return (
                    <div
                      key={dancer.id}
                      className={`p-3.5 rounded-2xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isAbsent
                          ? 'bg-rose-950/20 border-rose-900/40 opacity-75'
                          : isScored
                          ? 'bg-emerald-950/20 border-emerald-800/40'
                          : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-8 h-8 rounded-xl bg-slate-800 text-slate-300 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                          #{absoluteIdx + 1}
                        </span>

                        <div className="truncate">
                          <h4 className="text-sm font-black text-white truncate">
                            {dancer.name}
                          </h4>
                          <p className="text-xs text-amber-400 font-medium truncate">
                            {dancer.studioOrCountry || 'Artista Independiente'}
                          </p>
                          {showDorsal && (
                            <span className="text-xs text-slate-400 font-mono">
                              Dorsal #{dancer.bibNumber}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Status & Actions */}
                      <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                        {isAbsent ? (
                          <span className="px-3 py-1 rounded-full bg-rose-950 text-rose-300 border border-rose-800 text-xs font-bold flex items-center gap-1">
                            <UserX className="w-3.5 h-3.5" />
                            <span>No se presentó (0 pts)</span>
                          </span>
                        ) : isScored ? (
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-950 text-emerald-300 border border-emerald-800 text-xs font-bold font-mono">
                              {formatScore(dancerScore.finalScore)} pts
                            </span>
                            <button
                              onClick={() => {
                                requestChangeDancer(absoluteIdx);
                                setShowUpcomingModal(false);
                              }}
                              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition"
                            >
                              Editar
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleMarkDidNotShowWithSafety(dancer.id)}
                              className="px-2.5 py-1.5 rounded-xl bg-rose-950/70 hover:bg-rose-900 text-rose-300 border border-rose-800/80 text-xs font-bold flex items-center gap-1 transition active:scale-95"
                              title="Marcar como inasistencia y asignar 0 puntos automáticamente"
                            >
                              <UserX className="w-3.5 h-3.5" />
                              <span>No se presenta</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                requestChangeDancer(absoluteIdx);
                                setShowUpcomingModal(false);
                              }}
                              className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black shadow-md flex items-center gap-1 transition active:scale-95"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Calificar</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="pt-3 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setShowUpcomingModal(false);
                  setShowSummaryModal(true);
                }}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold transition flex items-center justify-center gap-1.5"
              >
                <FileText className="w-4 h-4 text-amber-400" />
                <span>Ver Resumen de Calificaciones</span>
              </button>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setShowUpcomingModal(false)}
                  className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-400 hover:text-white font-semibold transition"
                >
                  Cerrar
                </button>

                {nextDancer && (
                  <button
                    type="button"
                    onClick={() => {
                      requestChangeDancer(selectedDancerIndex + 1);
                      setShowUpcomingModal(false);
                    }}
                    className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black transition flex items-center justify-center gap-1"
                  >
                    <span>Siguiente en orden</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* QUICK DANCER PICKER DRAWER / MODAL */}
      {showDancerPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-2xl text-slate-100 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold text-white">
                  Seleccionar Artista o Grupo
                </h3>
              </div>
              <button
                onClick={() => setShowDancerPicker(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search Input */}
            <div className="relative mb-3">
              <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar por nombre o academia..."
                value={dancerSearch}
                onChange={(e) => setDancerSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-amber-400"
              />
            </div>

            {/* Dancers List */}
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {filteredPickerDancers.map((d) => {
                const globalIndex = dancers.findIndex((orig) => orig.id === d.id);
                const score = findCurrentRoundScore(existingScores, d.id, currentUser.id);
                const isCurrent = globalIndex === selectedDancerIndex;
                const isAbsent = isDancerOfficiallyAbsent(d) || Boolean(score?.didNotShow);
                const isScored = !isAbsent && score !== undefined;

                return (
                  <button
                    key={d.id}
                    onClick={() => {
                      requestChangeDancer(globalIndex);
                      setShowDancerPicker(false);
                    }}
                    className={`w-full text-left p-3 rounded-2xl border transition flex items-center justify-between gap-3 ${
                      isCurrent
                        ? 'bg-amber-400/10 border-amber-400 ring-1 ring-amber-400'
                        : isAbsent
                        ? 'bg-rose-950/20 border-rose-900/40 hover:border-rose-700'
                        : isScored
                        ? 'bg-emerald-950/20 border-emerald-800/40 hover:border-emerald-700'
                        : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <span className="w-7 h-7 rounded-xl bg-slate-800 text-slate-300 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                        {globalIndex + 1}
                      </span>
                      <div className="truncate">
                        <span className="font-bold text-white text-xs block truncate">
                          {d.name}
                        </span>
                        <span className="text-[11px] text-amber-400 font-medium block truncate">
                          {d.studioOrCountry || 'Independiente'}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-1.5">
                      {isAbsent ? (
                        <span className="text-xs font-bold text-rose-400 bg-rose-950 px-2 py-0.5 rounded-full border border-rose-800">
                          No se presentó
                        </span>
                      ) : isScored ? (
                        <span className="text-xs font-mono font-bold text-emerald-400 bg-emerald-950 px-2 py-0.5 rounded-full border border-emerald-800">
                          {formatScore(score.finalScore)} pts
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-slate-400 bg-slate-800 px-2 py-0.5 rounded-full">
                          Pendiente
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* FULL RESUMEN DE CALIFICACIONES MODAL (Allows quick edits before final submission) */}
      {showSummaryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/90 backdrop-blur-md">
          <div className="w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl text-slate-100 max-h-[92vh] flex flex-col">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-800 mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <FileText className="w-5 h-5 text-amber-400" />
                  <h3 className="text-lg sm:text-xl font-black text-white">
                    Resumen de Calificaciones de la Ronda
                  </h3>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {category.name} <span className="text-slate-400">/</span> {modality.name} · Evaluador:{' '}
                  <span className="text-amber-400 font-semibold">{currentUser.name}</span>
                </p>
              </div>

              <div className="flex items-center gap-2">
                {(currentUser.role === 'admin' || currentUser.role === 'superadmin') && (
                  <button
                    type="button"
                    onClick={exportJudgeSummaryToExcel}
                    className="px-3 py-1.5 rounded-xl bg-emerald-950/60 hover:bg-emerald-900 text-emerald-300 border border-emerald-800 text-xs font-bold flex items-center gap-1.5 transition"
                    title="Descargar este resumen a Excel"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span className="hidden sm:inline">Exportar Excel</span>
                  </button>
                )}

                <button
                  onClick={() => setShowSummaryModal(false)}
                  className="p-1.5 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Quick Stats & Progress */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
              <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 text-center">
                <span className="text-xs text-slate-400 uppercase tracking-wider block">
                  Total Artistas
                </span>
                <span className="text-lg font-black text-white font-mono">
                  {dancers.length}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-emerald-950/30 border border-emerald-800/40 text-center">
                <span className="text-xs text-emerald-400 uppercase tracking-wider block">
                  Calificados
                </span>
                <span className="text-lg font-black text-emerald-300 font-mono">
                  {totalScoredByJudge}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-amber-950/30 border border-amber-800/40 text-center">
                <span className="text-xs text-amber-400 uppercase tracking-wider block">
                  Pendientes
                </span>
                <span className="text-lg font-black text-amber-300 font-mono">
                  {dancers.length - totalScoredByJudge - totalAbsentByJudge}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-rose-950/30 border border-rose-800/40 text-center">
                <span className="text-xs text-rose-400 uppercase tracking-wider block">
                  No se presentaron
                </span>
                <span className="text-lg font-black text-rose-300 font-mono">
                  {totalAbsentByJudge}
                </span>
              </div>
            </div>

            {/* Filters Bar - 2x2 Responsive Grid to Prevent Overflow & Ugly Scrollbars */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 mb-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 w-full sm:w-auto text-xs">
                {(['all', 'scored', 'pending', 'absent'] as const).map((filterKey) => {
                  const labels = {
                    all: 'Todos',
                    scored: 'Calificados',
                    pending: 'Pendientes',
                    absent: 'No asistieron',
                  };
                  return (
                    <button
                      key={filterKey}
                      type="button"
                      onClick={() => setSummaryFilter(filterKey)}
                      className={`w-full px-2.5 py-1.5 rounded-xl font-bold transition text-xs flex items-center justify-center shrink-0 ${
                        summaryFilter === filterKey
                          ? 'bg-amber-400 text-slate-950 shadow-sm'
                          : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
                      }`}
                    >
                      {labels[filterKey]}
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar participante..."
                  value={summarySearch}
                  onChange={(e) => setSummarySearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-amber-400"
                />
              </div>
            </div>

            {/* Summary Table Container - Clean Overflow */}
            <div className="flex-1 overflow-x-auto overflow-y-auto border border-slate-800 rounded-2xl mb-4 bg-slate-950/50 max-w-full scrollbar-none">
              <table className="w-full text-left text-xs border-collapse min-w-[480px]">
                <thead className="bg-slate-950 sticky top-0 z-10 border-b border-slate-800 text-[11px] text-slate-400 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">Turno</th>
                    <th className="py-2.5 px-3">Artista o Grupo / Escuela</th>
                    <th className="py-2.5 px-3 text-center">Promedio Base</th>
                    <th className="py-2.5 px-3 text-center">Deducción</th>
                    <th className="py-2.5 px-3 text-right">Nota Neta</th>
                    <th className="py-2.5 px-3 text-center">Estado</th>
                    <th className="py-2.5 px-3 text-right">Acción Rápida</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {summaryDancerRows.map((row) => (
                    <tr
                      key={row.dancer.id}
                      className="hover:bg-slate-900/60 transition"
                    >
                      <td className="py-3 px-3 font-mono font-bold text-slate-400">
                        #{row.turnIndex}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-bold text-white text-xs">
                          {row.dancer.name}
                        </div>
                        <div className="text-[11px] text-amber-400 font-medium">
                          {row.dancer.studioOrCountry || 'Independiente'}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-center font-mono text-slate-300">
                        {row.isAbsent
                          ? '0.00'
                          : row.score
                          ? formatScore(row.score.totalCriteria)
                          : '-'}
                      </td>

                      <td className="py-3 px-3 text-center font-mono">
                        {row.isAbsent ? (
                          <span className="text-slate-400">-</span>
                        ) : row.score && row.score.penalty > 0 ? (
                          <span className="text-amber-400 font-bold">
                            -{formatScore(row.score.penalty)}
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right font-mono font-black text-sm">
                        {row.isAbsent ? (
                          <span className="text-rose-400">0.00</span>
                        ) : row.score ? (
                          <span className="text-white">
                            {formatScore(row.score.finalScore)}
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-center">
                        {row.isAbsent ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-950 text-rose-300 border border-rose-800 text-xs font-bold">
                            <UserX className="w-3 h-3" />
                            No se presentó
                          </span>
                        ) : row.score ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-800 text-xs font-bold">
                            <Check className="w-3 h-3" />
                            Calificado
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-xs font-medium">
                            Pendiente
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {!row.isAbsent && !row.score && (
                            <button
                              type="button"
                              onClick={() => handleMarkDidNotShowWithSafety(row.dancer.id)}
                              className="px-2 py-1 rounded-lg bg-rose-950/60 hover:bg-rose-900 text-rose-300 text-[11px] font-semibold border border-rose-800/60 transition"
                              title="Marcar como no se presentó"
                            >
                              No asistió
                            </button>
                          )}

                          {row.score ? (
                            currentUser.role === 'judge' ? (
                              (() => {
                                const pendingReview = (scoreReviewRequests || api.getState().scoreReviewRequests || []).find(
                                  (r) => r.scoreId === row.score?.id && r.status === 'pending'
                                );
                                if (pendingReview) {
                                  return (
                                    <span
                                      className="px-2 py-1 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[11px] font-semibold flex items-center gap-1 shadow-sm"
                                      title={`Solicitud de revisión pendiente: ${pendingReview.reason}`}
                                    >
                                      <Clock className="w-3 h-3 text-amber-400 shrink-0" />
                                      <span>Revisión solicitada</span>
                                    </span>
                                  );
                                }
                                return (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenReviewModal(row)}
                                    className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-[11px] transition flex items-center gap-1 shadow-sm min-h-11 min-w-11 sm:min-h-0 sm:min-w-0"
                                    title="Solicitar a la mesa de control que revise o permita corregir esta calificación"
                                  >
                                    <FileText className="w-3 h-3 text-sky-200 shrink-0" />
                                    <span>Solicitar revisión</span>
                                  </button>
                                );
                              })()
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  requestChangeDancer(row.turnIndex - 1);
                                  setShowSummaryModal(false);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-[11px] transition flex items-center gap-1 shadow-sm min-h-11 min-w-11 sm:min-h-0 sm:min-w-0"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Editar</span>
                              </button>
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                requestChangeDancer(row.turnIndex - 1);
                                setShowSummaryModal(false);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[11px] transition flex items-center gap-1 shadow-sm min-h-11 min-w-11 sm:min-h-0 sm:min-w-0"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Evaluar</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Modal Bottom Actions */}
            <div className="pt-3 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
              <p className="text-slate-400 text-[11px] text-center sm:text-left">
                {currentUser.role === 'judge'
                  ? 'Las calificaciones enviadas no pueden ser modificadas directamente. Usa "Solicitar revisión" si necesitas corrección de la mesa de control.'
                  : 'Mesa de control: puedes editar calificaciones o revisar solicitudes enviadas por los jueces.'}
              </p>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setShowSummaryModal(false)}
                  className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold transition"
                >
                  Volver a Calificar
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowSummaryModal(false);
                    onGoToPodium();
                  }}
                  className="flex-1 sm:flex-none px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black shadow-md transition flex items-center justify-center gap-1.5"
                >
                  <CheckCheck className="w-4 h-4" />
                  <span>Ir al Podio y Votar</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE DOBLE SEGURO ANTI-ERRORES DE JURADO (CONSENSUS CONFLICT MODAL) */}
      {doubleSafetyAlert && doubleSafetyAlert.isOpen && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in">
          <div className="w-full max-w-lg bg-slate-900 border-2 border-amber-500/60 rounded-3xl p-6 shadow-2xl text-slate-100 max-h-[92vh] flex flex-col ring-2 ring-amber-400/20">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-md ${
                  doubleSafetyAlert.type === 'absent_conflict_on_score'
                    ? 'bg-amber-500/20 border border-amber-500/40 text-amber-400'
                    : doubleSafetyAlert.type === 'different_dancer_on_change'
                    ? 'bg-amber-500/20 border border-amber-500/40 text-amber-400'
                    : 'bg-rose-500/20 border border-rose-500/40 text-rose-400'
                }`}>
                  <ShieldAlert className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-400 block">
                    Doble Validación de Participante
                  </span>
                  <h3 className="text-base sm:text-lg font-black text-white leading-tight">
                    {doubleSafetyAlert.type === 'confirm_absent_submission'
                      ? `¿Estás seguro/a que ${doubleSafetyAlert.targetDancer.name} no se presenta?`
                      : doubleSafetyAlert.type === 'different_dancer_on_change'
                      ? '¿Estás evaluando al artista correcto en tarima?'
                      : doubleSafetyAlert.type === 'absent_conflict_on_score'
                      ? '¿Este artista realmente se presentó a bailar?'
                      : '¡Cuidado! Otros jueces ya calificaron a este artista'}
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDoubleSafetyAlert(null)}
                className="p-1 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Target Dancer Info Box */}
            <div className="p-3.5 my-3 rounded-2xl bg-slate-950 border border-slate-800 text-center">
              <span className="text-xs text-slate-400 uppercase tracking-wider block">
                Participante a marcar como NO SE PRESENTÓ:
              </span>
              <span className="text-base sm:text-lg font-black text-rose-400 block mt-0.5">
                {doubleSafetyAlert.targetDancer.name}
              </span>
              <span className="text-xs text-amber-400 font-semibold">
                {doubleSafetyAlert.targetDancer.studioOrCountry || 'Artista Independiente'}
              </span>
              <span className="text-[11px] text-slate-400 font-mono block mt-0.5">
                Turno #{doubleSafetyAlert.targetDancerIndex + 1} de {dancers.length}
              </span>
            </div>

            {/* Conflict & Synchronization Details */}
            <div className="space-y-3 mb-5 overflow-y-auto">
              {doubleSafetyAlert.type === 'confirm_absent_submission' ? (
                <>
                  <div className="p-3.5 rounded-2xl bg-rose-950/30 border border-rose-800/60 text-xs text-rose-200 space-y-2">
                    <p className="font-bold text-white text-sm text-center">
                      ¿ESTÁS SEGURO QUE LA ARTISTA O GRUPO <span className="text-amber-300 font-black">"{doubleSafetyAlert.targetDancer.name}"</span> ES LA QUE NO SE PRESENTA EN TARIMA?
                    </p>
                    <p className="text-[11px] text-rose-300/90 text-center">
                      Al confirmar, se le asignará un puntaje automático de <strong>0.00 pts</strong> para este turno.
                    </p>
                  </div>

                  {/* Active Judges Sync Comparison */}
                  <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 text-xs text-slate-300 space-y-2">
                    <span className="font-bold text-white block flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-amber-400" />
                      <span>Comparativo y Sincronización en Tiempo Real con los Demás Jueces:</span>
                    </span>

                    {doubleSafetyAlert.conflictingJudges.length === 0 ? (
                      <p className="text-slate-400 text-[11px] italic">
                        No hay otros registros cargados aún por parte de los demás jueces para este participante.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {doubleSafetyAlert.conflictingJudges.map((j, idx) => (
                          <div
                            key={idx}
                            className="p-2 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between text-[11px]"
                          >
                            <span className="font-semibold text-slate-200">{j.judgeName}</span>
                            <span className="font-mono text-amber-400 font-bold">
                              {j.didNotShow
                                ? 'Coincide: Marcó No se presentó'
                                : j.activeDancerName
                                ? `Está en: ${j.activeDancerName}`
                                : 'Pendiente / En espera'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : doubleSafetyAlert.type === 'different_dancer_on_change' ? (
                <>
                  <div className="p-3.5 rounded-2xl bg-amber-950/20 border border-amber-500/40 text-xs text-amber-200 space-y-2">
                    <span className="font-bold text-white block flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                      <span>Los demás jueces están evaluando a otro artista:</span>
                    </span>

                    {doubleSafetyAlert.consensusDancer && (
                      <div className="p-2.5 rounded-xl bg-slate-900 border border-amber-500/30 flex items-center justify-between gap-2">
                        <div>
                          <span className="text-xs text-slate-400 block">Artista que evalúan los demás:</span>
                          <span className="font-black text-white text-sm block">
                            {doubleSafetyAlert.consensusDancer.name}
                          </span>
                          <span className="text-xs text-amber-400">
                            {doubleSafetyAlert.consensusDancer.studioOrCountry || 'Independiente'}
                          </span>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-mono font-bold text-xs">
                          Turno #{(doubleSafetyAlert.consensusDancerIndex ?? 0) + 1}
                        </span>
                      </div>
                    )}

                    <div className="text-[11px] text-amber-300/90 pt-1">
                      Jueces en tarima:{' '}
                      <span className="font-semibold text-white">
                        {doubleSafetyAlert.conflictingJudges.map((j) => j.judgeName).join(', ')}
                      </span>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 text-xs text-slate-300 space-y-1.5">
                    <p className="font-semibold text-white">
                      💡 ¿Hubo inasistencia o salto de turno en tarima?
                    </p>
                    <p className="text-slate-400 leading-relaxed">
                      Si el participante <strong className="text-white">{doubleSafetyAlert.targetDancer.name}</strong> no salió a bailar,
                      debes marcarlo como <strong className="text-rose-400">"NO SE PRESENTÓ" (0.00 pts)</strong> para avanzar directamente al artista que está en escena.
                    </p>
                  </div>
                </>
              ) : (
                <div className="p-3.5 rounded-2xl bg-amber-950/20 border border-amber-500/30 text-xs text-amber-200">
                  <span className="font-bold text-white block mb-1.5 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    <span>Detección con los demás jueces:</span>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {doubleSafetyAlert.conflictingJudges.map((j, i) => (
                      <span
                        key={i}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl font-bold text-xs border ${
                          j.didNotShow
                            ? 'bg-rose-950 text-rose-300 border-rose-800'
                            : 'bg-emerald-950 text-emerald-300 border-emerald-800'
                        }`}
                      >
                        <span>{j.judgeName}:</span>
                        <span>{j.didNotShow ? 'No se presentó (0 pts)' : `${formatScore(j.score ?? 0)} pts`}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {doubleSafetyAlert.type === 'absent_conflict_on_score' && (
                <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 text-xs text-slate-300 space-y-1.5">
                  <p className="font-semibold text-white">
                    💡 ¿Qué suele suceder en competencias de salsa en vivo?
                  </p>
                  <p className="text-slate-400 leading-relaxed">
                    A veces un artista no se presenta y la pista llama directamente al siguiente grupo.
                    Si estás calificando a la persona que ves en escenario, lo más probable es que sea el <strong className="text-amber-300">{nextDancer?.name || 'siguiente artista en lista'}</strong> y debas presionar <strong className="text-rose-400">"NO SE PRESENTA"</strong> para este turno.
                  </p>
                </div>
              )}

              {doubleSafetyAlert.type === 'score_conflict_on_absent' && (
                <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 text-xs text-slate-300 space-y-1.5">
                  <p className="font-semibold text-white">
                    ⛔ Riesgo de Descalificación Accidental
                  </p>
                  <p className="text-slate-400 leading-relaxed">
                    Los demás jueces ya otorgaron notas a este participante porque sí realizó su presentación. Si presionas "No se presentó", se le aplicará un 0.00 automático que alterará el podio.
                  </p>
                </div>
              )}
            </div>

            {/* Actions according to conflict type */}
            {doubleSafetyAlert.type === 'confirm_absent_submission' ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={async () => {
                    const targetId = doubleSafetyAlert.targetDancer.id;
                    setDoubleSafetyAlert(null);
                    await executeMarkAbsent(targetId);
                  }}
                  className="w-full py-3.5 px-4 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs sm:text-sm shadow-lg transition flex items-center justify-center gap-2 active:scale-95"
                >
                  <UserX className="w-4 h-4" />
                  <span>SÍ, CONFIRMAR INASISTENCIA (0.00 PTS)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDoubleSafetyAlert(null)}
                  className="w-full py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs transition"
                >
                  Cancelar (Verificar Artista en Tarima)
                </button>
              </div>
            ) : doubleSafetyAlert.type === 'different_dancer_on_change' ? (
              <div className="space-y-2">
                {doubleSafetyAlert.consensusDancer && (
                  <button
                    type="button"
                    onClick={handleGoToConsensusDancer}
                    className="w-full py-3.5 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs sm:text-sm shadow-lg transition flex items-center justify-center gap-2 active:scale-95"
                  >
                    <Check className="w-4 h-4 stroke-[3]" />
                    <span>Ir a: {doubleSafetyAlert.consensusDancer.name} (Artista de los demás jueces)</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleMarkTargetAbsentAndGoToConsensus}
                  className="w-full py-2.5 px-3 rounded-xl bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-800 font-bold text-xs transition flex items-center justify-center gap-1.5"
                >
                  <UserX className="w-3.5 h-3.5" />
                  <span>Marcar "{doubleSafetyAlert.targetDancer.name}" como NO SE PRESENTÓ (0 pts)</span>
                </button>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setDoubleSafetyAlert(null)}
                    className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 text-xs font-semibold transition"
                  >
                    Cancelar
                  </button>

                  <button
                    type="button"
                    onClick={handleConfirmTargetDancer}
                    className="flex-1 py-2 px-3 rounded-xl bg-slate-800/60 hover:bg-slate-800 text-slate-400 hover:text-white font-medium text-xs transition truncate"
                    title="Forzar calificación para este participante"
                  >
                    <span>Confirmar {doubleSafetyAlert.targetDancer.name}</span>
                  </button>
                </div>
              </div>
            ) : doubleSafetyAlert.type === 'absent_conflict_on_score' ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleCorrectToAbsentAndAdvance}
                  className="w-full py-3.5 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs sm:text-sm shadow-lg transition flex items-center justify-center gap-2 active:scale-95"
                >
                  <Check className="w-4 h-4 stroke-[3]" />
                  <span>Corregir: Marcar "NO SE PRESENTÓ" (0 pts) y Pasar al Siguiente</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDoubleSafetyAlert(null);
                      setShowDancerPicker(true);
                    }}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs transition flex items-center justify-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5 text-amber-400" />
                    <span>Buscar Artista en Escenario</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleForceValidScoreSubmission}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-slate-800/60 hover:bg-slate-800 text-slate-400 hover:text-white font-medium text-xs transition"
                    title="Forzar calificación si estás seguro de que el bailarín sí se presentó"
                  >
                    <span>Forzar Calificación Válida</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDoubleSafetyAlert(null)}
                  className="flex-1 py-3 px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs shadow-md transition flex items-center justify-center gap-1.5 active:scale-95"
                >
                  <Check className="w-4 h-4 stroke-[3]" />
                  <span>Cancelar (Evitar Error)</span>
                </button>

                <button
                  type="button"
                  onClick={handleForceAbsentSubmission}
                  className="py-3 px-4 rounded-2xl bg-rose-950 hover:bg-rose-900 text-rose-300 border border-rose-800 font-bold text-xs transition"
                >
                  <span>Reconfirmar Inasistencia (0 pts)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Success feedback toast */}
      {showSuccessToast && (
        <div className="fixed top-16 right-4 z-50 bg-emerald-500 text-slate-950 font-bold px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 animate-in fade-in slide-in-from-top-2 duration-300 text-xs">
          <CheckCircle className="w-4 h-4" />
          <span>¡Calificación enviada y confirmada con éxito!</span>
        </div>
      )}

      {/*
        Aviso de sincronización inconcluso. Va en `role="status"` para que un lector de
        pantalla lo anuncie: aquí la ausencia de datos también es información.
      */}
      {syncWarning && (
        <div
          role="status"
          className="fixed top-16 right-4 z-50 bg-amber-400 text-slate-950 font-bold px-4 py-2.5 rounded-2xl shadow-xl flex items-start gap-2 text-xs animate-in slide-in-from-top"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="max-w-[18rem]">{syncWarning}</span>
        </div>
      )}

      {/* Absent Notification Toast */}
      {absentNotification && (
        <div className="fixed top-16 right-4 z-50 bg-rose-500 text-white font-bold px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 text-xs animate-in slide-in-from-top">
          <UserX className="w-4 h-4" />
          <span>{absentNotification}</span>
        </div>
      )}

      {/* Diálogo de conflicto de concurrencia (HTTP 409) */}
      {scoreConflict && currentDancer && (
        <ScoreConflictDialog
          conflict={scoreConflict}
          dancerName={`${currentDancer.name}${currentDancer.bibNumber ? ` · Dorsal ${currentDancer.bibNumber}` : ''}`}
          criteria={activeCriteria}
          formatScore={formatScore}
          isResolving={isResolvingConflict}
          onKeepServer={handleKeepServerVersion}
          onOverwrite={handleOverwriteWithMine}
          onCancel={() => {
            setScoreConflict(null);
            setSubmitError(null);
            // El mensaje anterior decía que la nota seguía en la cola local marcada como
            // rechazada e invitaba a reabrir el participante para compararla. Tras el
            // arreglo, la nota rechazada ya no se muestra como vigente: lo que se ve es la
            // versión del servidor. Va como aviso visible, no como error del modal de
            // confirmación, que a esta altura está cerrado.
            setSyncWarning(
              'No se guardó tu nota: el servidor la rechazó porque hay otra versión vigente de esta ' +
                'calificación. Aquí se muestra esa versión y tu intento quedó registrado en el historial ' +
                'del servidor. Si prefieres que tu nota prevalezca, vuelve a guardarla.'
            );
            setTimeout(() => setSyncWarning(null), 12000);
          }}
        />
      )}

      {/* Review Request Feedback Toast */}
      {reviewSuccessToast && (
        <div className="fixed top-16 right-4 z-50 bg-sky-500 text-white font-bold px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 animate-in slide-in-from-top text-xs">
          <CheckCircle className="w-4 h-4 text-white" />
          <span>{reviewSuccessToast}</span>
        </div>
      )}

      {/* Modal de Solicitud de Revisión de Calificación (para jueces) */}
      {showReviewModal && reviewTargetScore && reviewTargetDancer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-modal-title"
          className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-in fade-in"
        >
          <div className="w-full max-w-lg bg-slate-900 border border-slate-700/80 rounded-3xl p-6 shadow-2xl text-slate-100 flex flex-col gap-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-sky-400" />
                <h3 id="review-modal-title" className="text-base sm:text-lg font-bold text-white">
                  Solicitar Revisión de Calificación
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowReviewModal(false);
                  setReviewError(null);
                }}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 flex items-center justify-center"
                aria-label="Cerrar modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              Esta solicitud será enviada a la mesa de control (Admin / Super Admin). La calificación actual no se modificará hasta que la administración evalúe y atienda la solicitud.
            </p>

            {/* Context Details Grid */}
            <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2 pb-2 border-b border-slate-800/80">
                <div>
                  <span className="text-xs text-slate-400 uppercase font-semibold block">Participante</span>
                  <span className="font-bold text-white text-sm block truncate">{reviewTargetDancer.name}</span>
                  {reviewTargetDancer.bibNumber && (
                    <span className="text-[11px] text-amber-400 font-mono font-bold block">
                      Dorsal #{reviewTargetDancer.bibNumber}
                    </span>
                  )}
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-400 uppercase font-semibold block">Calificación Actual</span>
                  <span className="font-mono font-black text-amber-400 text-base block">
                    {formatScore(reviewTargetScore.finalScore)} pts
                  </span>
                  {reviewTargetScore.penalty > 0 && (
                    <span className="text-xs text-rose-400 font-mono block">
                      (Deducción: -{formatScore(reviewTargetScore.penalty)})
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300">
                <div>
                  <span className="text-slate-400">Categoría:</span> <strong className="text-white">{category.name}</strong>
                </div>
                <div>
                  <span className="text-slate-400">Modalidad:</span> <strong className="text-white">{modality.name}</strong>
                </div>
                <div>
                  <span className="text-slate-400">Juez:</span> <strong className="text-white">{currentUser.name}</strong>
                </div>
                <div>
                  <span className="text-slate-400">Fecha/Hora:</span>{' '}
                  <span className="font-mono text-slate-400">
                    {new Date(reviewTargetScore.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              </div>
            </div>

            {/* Reason Textarea */}
            <div>
              <label htmlFor="review-reason-input" className="block text-xs font-bold text-slate-300 mb-1.5">
                Motivo / Justificación de la solicitud <span className="text-rose-400">*</span>
              </label>
              <textarea
                id="review-reason-input"
                rows={3}
                value={reviewReason}
                onChange={(e) => {
                  setReviewReason(e.target.value);
                  if (reviewError) setReviewError(null);
                }}
                placeholder="Explica qué criterio o valor requiere corrección y la justificación correspondiente..."
                className="w-full px-3 py-2.5 rounded-2xl bg-slate-950 border border-slate-700 text-slate-100 text-xs placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-sky-500 focus:border-sky-500 resize-none transition"
              />
              <span className="text-xs text-slate-400 block mt-1">
                Campo obligatorio. La mesa de control leerá este motivo antes de autorizar o rechazar la revisión.
              </span>
            </div>

            {/* Error banner */}
            {reviewError && (
              <div className="p-3 rounded-2xl bg-rose-950/90 border border-rose-800 text-rose-300 text-xs flex items-start gap-2 shadow-inner">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span className="flex-1">{reviewError}</span>
              </div>
            )}

            {/* Dialog Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setShowReviewModal(false);
                  setReviewError(null);
                }}
                disabled={isSubmittingReview}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition min-h-11 min-w-11 flex items-center justify-center"
              >
                Cancelar
              </button>

              <button
                type="button"
                onClick={handleSubmitReviewRequest}
                disabled={isSubmittingReview || !reviewReason.trim()}
                className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black text-xs transition shadow-md shadow-sky-600/30 flex items-center justify-center gap-1.5 min-h-11 min-w-11"
              >
                {isSubmittingReview ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin shrink-0" />
                    <span>Enviando...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5 shrink-0" />
                    <span>Enviar Solicitud</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
