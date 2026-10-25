/**
 * Motor Canónico de Resultados de Ronda y Podio (DanzaJuez PRO - FOUNDATION-001)
 *
 * Fuente Única de Verdad para el cálculo, consolidación, agregación y desempates de rondas.
 * Utilizado de manera homogénea por la Vista de Podio, Exportadores, Reportes y validación en Servidor.
 *
 * Reglas de diseño (AGENTS.md):
 * - Precisión matemática a dos decimales con redondeo Round-Half-Up consistente.
 * - Soporte de escalas dinámicas según jerarquía (minScore, maxScore, maxPenalty).
 * - Ausencias oficiales aisladas con nota 0.00 y colocadas al fondo (rank: 0, no empatan).
 * - Participantes sin calificar quedan con rank: 0 y no empatan artificialmente en 0.00.
 * - Filtro estricto por panel asignado (assignedJudgeIds).
 * - Soporte para aplicación de resolución humana de empates (TieResolutionRecord).
 */

import {
  Category,
  Modality,
  Dancer,
  ScoreSubmission,
  CompetitionSettings,
  TieResolutionRecord,
  DancerResult,
  getEffectiveMinScore,
  getEffectiveMaxScore,
  isDancerOfficiallyAbsent,
} from '../types/scoring';
import type { Round, RoundType } from '../types/domain.ts';
import {
  detectTies,
  TieDetectionResult,
  roundToPrecision,
} from './scoringCalculations';

export interface CalculateRoundResultsInput {
  category: Category;
  modality: Modality;
  dancers: Dancer[];
  scores: ScoreSubmission[];
  competition?: CompetitionSettings | null;
  tieResolution?: TieResolutionRecord | null;
  /**
   * Panel autoritativo de la ronda (Step 3E).
   *
   * Debe ser el panel congelado del `RoundSnapshot` cuando exista; si no, el panel
   * vigente de la ronda. Sin este dato el motor cae al panel de la modalidad, lo que
   * ignoraba los paneles por ronda e impedía reconstruir un resultado histórico con
   * el panel que realmente calificó.
   */
  judgePanel?: string[];
  /**
   * Ronda canónica cuyos resultados se calculan (Step 3E-FIX, B2).
   *
   * Cuando está presente, SOLO se consumen notas cuya identidad de ronda coincida.
   * Es la forma de impedir que preliminary, semifinal y final se contaminen entre sí.
   * Si se omite, se conserva el comportamiento legacy (todas las notas de la
   * modalidad) para no romper llamadas históricas ni datos sin rondas.
   */
  roundId?: string;
  /** Tipo de la ronda seleccionada; prevalece sobre la configuración legacy de modalidad. */
  roundType?: RoundType;
  /**
   * Medallistas adicionales CONGELADOS de la ronda (Step 3F, D5).
   *
   * Cuando la ronda tiene snapshot, el valor congelado es el que gobierna el
   * alcance de podio y la detección de empates. Sin este dato se usa el valor
   * vivo de modalidad/categoría (comportamiento previo).
   */
  additionalMedalists?: number;
  options?: {
    decimals?: number;
    applyTieResolution?: boolean;
    includeUnassignedScoresIfNoPanel?: boolean;
    /**
     * Incluye notas sin `roundId` (previas a Step 3E) en el cálculo.
     *
     * Solo debe activarse cuando `roundId` apunta a la ronda legacy por defecto de
     * la modalidad (`isLegacyDefaultRound`). Activarlo en una ronda moderna
     * reintroduciría la contaminación que B2 corrige.
     */
    includeLegacyUnscopedScores?: boolean;
  };
}

export interface CalculateSelectedRoundResultsInput
  extends Omit<CalculateRoundResultsInput, 'roundId' | 'roundType'> {
  round?: Pick<Round, 'id' | 'type'>;
}

export interface RoundResultsSummary {
  /** Ronda calculada; `undefined` en la ruta legacy sin rondas. */
  roundId?: string;
  roundKey: string;
  categoryId: string;
  categoryName: string;
  modalityId: string;
  modalityName: string;
  roundType?: RoundType;
  hasAssignedPanel: boolean;
  assignedJudgeIds: string[];
  assignedJudgeCount: number;
  minScore: number;
  maxScore: number;
  podiumLimit: number;
  additionalMedalists: number;
  lastAwardedRank: number;
  rankedResults: DancerResult[];
  tieDetectionResult: TieDetectionResult;
  evaluatedCount: number;
  absentCount: number;
  unscoredCount: number;
  tieResolutionApplied: boolean;
}

/**
 * Calcula de manera canónica los resultados oficiales de una ronda.
 */
export function calculateRoundResults(input: CalculateRoundResultsInput): RoundResultsSummary {
  const { category, modality, dancers, scores, competition, tieResolution, options } = input;
  const decimals = options?.decimals ?? 2;
  const applyTieResolution = options?.applyTieResolution !== false;
  const includeUnassigned = options?.includeUnassignedScoresIfNoPanel ?? false;

  const categoryId = category?.id || '';
  const modalityId = modality?.id || '';
  const roundKey = `${categoryId}_${modalityId}`;
  const roundId = typeof input.roundId === 'string' && input.roundId.trim() ? input.roundId.trim() : undefined;
  const includeLegacyUnscoped = options?.includeLegacyUnscopedScores === true;

  /*
   * Filtro de ronda (B2). Antes esta función agregaba todas las notas de la
   * modalidad y una nota de semifinal sumaba en la final. Con `roundId` la
   * pertenencia es explícita: la nota debe declarar esa ronda o, si es histórica
   * sin ronda, solo cuenta cuando el cálculo apunta a la ronda legacy por defecto
   * y el llamador lo autorizó.
   */
  const scopedScores = roundId
    ? (scores || []).filter((s) => s.roundId === roundId || (includeLegacyUnscoped && !s.roundId))
    : scores;
  const scoresInScope = scopedScores || [];
  const categoryName = category?.name || '';
  const modalityName = modality?.name || '';
  const roundType = input.roundType ?? modality?.roundType;

  // Filtrar participantes que pertenecen a esta categoría y modalidad
  const roundDancers = (dancers || []).filter(
    (d) => d.categoryId === categoryId && d.modalityId === modalityId
  );

  const explicitPanel = Array.isArray(input.judgePanel)
    ? input.judgePanel.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  const assignedJudgeIds = Array.isArray(input.judgePanel)
    ? explicitPanel
    : Array.isArray(modality?.assignedJudgeIds)
    ? modality.assignedJudgeIds
    : [];
  const hasAssignedPanel = assignedJudgeIds.length > 0;
  const assignedJudgeCount = assignedJudgeIds.length;

  const minScore = getEffectiveMinScore(competition, category, modality);
  const maxScore = getEffectiveMaxScore(competition, category, modality);
  const podiumLimit = 3;
  const additionalMedalists =
    input.additionalMedalists ?? modality?.additionalMedalists ?? category?.additionalMedalists ?? 0;
  const lastAwardedRank = podiumLimit + additionalMedalists;

  if (roundDancers.length === 0) {
    const emptyTieResult = detectTies([], {
      roundType,
      additionalMedalists,
      decimals,
    });
    return {
      roundId,
      roundKey,
      categoryId,
      categoryName,
      modalityId,
      modalityName,
      roundType,
      hasAssignedPanel,
      assignedJudgeIds,
      assignedJudgeCount,
      minScore,
      maxScore,
      podiumLimit,
      additionalMedalists,
      lastAwardedRank,
      rankedResults: [],
      tieDetectionResult: emptyTieResult,
      evaluatedCount: 0,
      absentCount: 0,
      unscoredCount: 0,
      tieResolutionApplied: false,
    };
  }

  let absentCount = 0;
  let evaluatedCount = 0;
  let unscoredCount = 0;

  const rawList: DancerResult[] = roundDancers.map((dancer) => {
    // Si no hay panel asignado y no se solicita explícitamente incluir jueces no asignados, no se computan notas
    const dancerScores = hasAssignedPanel
      ? scoresInScope.filter((s) => s.dancerId === dancer.id && assignedJudgeIds.includes(s.judgeId))
      : includeUnassigned
      ? scoresInScope.filter((s) => s.dancerId === dancer.id)
      : [];

    const judgeBreakdown = dancerScores.map((s) => {
      /*
       * REG-01: se respeta la escala configurada. Antes había una normalización mágica
       * `/10` en cuanto `totalCriteria > 10`, que solo tenía sentido para la escala de
       * 100 puntos mal interpretada: aplastaba cualquier competencia de 100 a 10 y hacía
       * que la nota guardada, el podio y las exportaciones discreparan.
       */
      const criteriaTotal = s.totalCriteria;
      const penalty = s.penalty;
      const netScore = s.finalScore;

      return {
        judgeId: s.judgeId,
        judgeName: s.judgeName,
        criteriaTotal,
        penalty,
        penaltyReason: s.penaltyReason,
        netScore,
        didNotShow: s.didNotShow,
      };
    });

    const evaluatedScores = dancerScores.filter((s) => !s.didNotShow);
    const hasOnlyDidNotShowScores = dancerScores.length > 0 && evaluatedScores.length === 0;
    const isAbsent = isDancerOfficiallyAbsent(dancer) || hasOnlyDidNotShowScores;

    // Suma en la escala configurada, sin conversiones implícitas (REG-01).
    const totalAccumulated = evaluatedScores.reduce((acc, curr) => {
      return acc + curr.totalCriteria;
    }, 0);
    const totalPenalties = roundToPrecision(
      evaluatedScores.reduce((acc, curr) => acc + curr.penalty, 0),
      decimals
    );
    const judgeCount = evaluatedScores.length;

    let finalNetScore = 0;
    if (isAbsent) {
      absentCount++;
      finalNetScore = 0;
    } else if (judgeCount > 0) {
      evaluatedCount++;
      // Nota neta promedio de los jueces con Round-Half-Up determinista.
      //
      // NO se acota a [minScore, maxScore]: el mínimo configurado es un umbral de
      // aceptación, no un valor a fabricar. Elevar una nota real de 3.00 a 5.00 producía
      // un resultado oficial que ningún juez emitió. La validación del umbral ocurre al
      // registrar la nota (server.ts), donde sí se puede rechazar; aquí solo se reporta
      // el valor real redondeado.
      const rawAvgNet = (totalAccumulated - totalPenalties) / judgeCount;
      finalNetScore = roundToPrecision(rawAvgNet, decimals);
    } else {
      unscoredCount++;
      finalNetScore = 0;
    }

    return {
      dancer,
      categoryName,
      modalityName,
      judgeCount,
      judgeScores: judgeBreakdown,
      totalAccumulated: isAbsent ? 0 : roundToPrecision(totalAccumulated, decimals),
      totalPenalties: roundToPrecision(totalPenalties, decimals),
      finalNetScore,
      rank: 0,
      isPodium: false,
      isRecognition: false,
      isTied: false,
      didNotShow: isAbsent,
    };
  });

  // Ordenamiento canónico inicial por nota neta:
  // 1. Participantes ausentes van siempre al final de la tabla
  // 2. Entre presentes, se ordenan de mayor a menor nota neta final
  rawList.sort((a, b) => {
    if (a.didNotShow && !b.didNotShow) return 1;
    if (!a.didNotShow && b.didNotShow) return -1;
    return b.finalNetScore - a.finalNetScore;
  });

  // Solo se pasan a detectTies los participantes que no están ausentes Y que tienen al menos una evaluación
  // Esto previene que participantes no calificados aún (0.00) empaten artificialmente entre sí
  const participantsToRank = rawList
    .filter((item) => !item.didNotShow && item.judgeCount > 0)
    .map((item) => ({
      participantId: item.dancer.id,
      finalScore: item.finalNetScore,
    }));

  const tieDetectionResult: TieDetectionResult = (hasAssignedPanel || includeUnassigned)
    ? detectTies(participantsToRank, {
        roundType,
        additionalMedalists,
        decimals,
      })
    : {
        hasTies: false,
        hasDebateTies: false,
        podiumLimit,
        additionalMedalists,
        lastAwardedRank,
        isFinalRound: roundType === 'final',
        roundType,
        ties: [],
        rankedParticipants: [],
      };

  // Mapa de resoluciones oficiales de empate del jurado humano si aplican
  const resolvedRankMap = new Map<string, number>();
  let tieResolutionApplied = false;

  if (applyTieResolution && tieResolution && Array.isArray(tieResolution.resolvedRanking)) {
    /*
     * Step 3I (AC-3I-07): defensa en profundidad, POR GRUPO y sin aplicación parcial.
     *
     * Un empate de debate se resuelve completo: se aplican los puestos del grupo sólo
     * si la resolución cubre TODOS sus participantes y sus puestos coinciden
     * exactamente con los del grupo. Antes se aplicaba a ciegas: una resolución vieja
     * escribía rangos sobre participantes que ya no estaban empatados (o sobre otro
     * empate) y el resultado publicado mentía.
     *
     * Se evalúa grupo por grupo para que una ronda con DOS empates de debate
     * (p. ej. 1–2 y 4–5) aplique ambos, que es lo que el endpoint acepta.
     */
    const detectedTies = Array.isArray(tieDetectionResult.ties) ? tieDetectionResult.ties : [];
    const resolvedEntries = tieResolution.resolvedRanking.filter(
      (entry) => entry && typeof entry.participantId === 'string' && typeof entry.assignedRank === 'number'
    );

    for (const tie of detectedTies) {
      const tieParticipantIds = Array.isArray(tie.participantIds) ? tie.participantIds : [];
      const groupEntries = resolvedEntries.filter((entry) => tieParticipantIds.includes(entry.participantId));
      if (groupEntries.length === 0) continue;

      const coveredParticipantIds = new Set(groupEntries.map((entry) => entry.participantId));
      if (coveredParticipantIds.size !== tieParticipantIds.length) continue;

      const tieRanks = (Array.isArray(tie.ranks) ? tie.ranks : [])
        .map((rank: number) => Number(rank))
        .sort((a: number, b: number) => a - b);
      const groupRanks = groupEntries
        .map((entry) => Number(entry.assignedRank))
        .sort((a: number, b: number) => a - b);
      const ranksMatch =
        groupRanks.length === tieRanks.length && groupRanks.every((rank, index) => rank === tieRanks[index]);
      if (!ranksMatch) continue;

      for (const entry of groupEntries) {
        resolvedRankMap.set(entry.participantId, entry.assignedRank);
      }
    }

    tieResolutionApplied = resolvedRankMap.size > 0;
  }

  // Asignar rangos, banderas de podio y empates
  rawList.forEach((item) => {
    if (item.didNotShow || item.judgeCount === 0) {
      item.rank = 0;
      item.isPodium = false;
      item.isRecognition = false;
      item.isTied = false;
    } else {
      const rankedItem = tieDetectionResult.rankedParticipants.find(
        (p) => p.participantId === item.dancer.id
      );
      if (rankedItem) {
        if (resolvedRankMap.has(item.dancer.id)) {
          const resRank = resolvedRankMap.get(item.dancer.id)!;
          item.rank = resRank;
          item.isTied = false; // El empate humano ya fue resuelto oficialmente
          item.isPodium = resRank <= podiumLimit;
          item.isRecognition = resRank > podiumLimit && resRank <= lastAwardedRank;
        } else {
          item.rank = rankedItem.rank;
          item.isTied = rankedItem.isTied;
          item.isPodium = rankedItem.rank <= podiumLimit;
          item.isRecognition = rankedItem.rank > podiumLimit && rankedItem.rank <= lastAwardedRank;
        }
      }
    }
  });

  // Re-ordenamiento canónico definitivo tras asignar puestos oficiales y desempates:
  // 1. Participantes ausentes van estrictamente al fondo
  // 2. Participantes no calificados (judgeCount === 0) antes de ausentes pero tras calificados
  // 3. Participantes calificados ordenados ascendentemente por su puesto oficial (rank: 1, 2, 3...)
  // 4. Si dos participantes conservan el mismo rango (empate matemático no resuelto), desempatar por nota final descendente
  rawList.sort((a, b) => {
    if (a.didNotShow && !b.didNotShow) return 1;
    if (!a.didNotShow && b.didNotShow) return -1;
    if (a.judgeCount === 0 && b.judgeCount > 0) return 1;
    if (a.judgeCount > 0 && b.judgeCount === 0) return -1;
    if (a.rank > 0 && b.rank > 0 && a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    return b.finalNetScore - a.finalNetScore;
  });

  return {
    roundId,
    roundKey,
    categoryId,
    categoryName,
    modalityId,
    modalityName,
    roundType,
    hasAssignedPanel,
    assignedJudgeIds,
    assignedJudgeCount,
    minScore,
    maxScore,
    podiumLimit,
    additionalMedalists,
    lastAwardedRank,
    rankedResults: rawList,
    tieDetectionResult,
    evaluatedCount,
    absentCount,
    unscoredCount,
    tieResolutionApplied,
  };
}

/**
 * Adapts the selected domain round to the canonical results engine so its identity
 * and type stay in sync for both ranking and round-specific tie rules.
 */
export function calculateSelectedRoundResults(
  input: CalculateSelectedRoundResultsInput
): RoundResultsSummary {
  const { round, ...resultsInput } = input;
  return calculateRoundResults({
    ...resultsInput,
    roundId: round?.id,
    roundType: round?.type,
  });
}
