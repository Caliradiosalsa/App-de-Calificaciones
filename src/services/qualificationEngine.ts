/**
 * Qualification Engine (Step 3F — D2/D3, ADR-3F-002/003)
 *
 * Motor de CUALIFICACIÓN servidor-autoritativo. Deriva el avance a la siguiente
 * ronda a partir de:
 *
 *   1. `calculateRoundResults()` — ÚNICA autoridad canónica de resultados.
 *   2. La configuración CONGELADA de la ronda (`RoundSnapshot`).
 *   3. `qualifyingSlots` — MÁXIMO de participantes que avanzan.
 *   4. La regla de corte (D3): empate exactamente en la frontera → avanzan TODOS
 *      los empatados. NO existe criterio secundario (ni técnico, ni de presencia,
 *      ni antigüedad del juez, ni orden de inscripción, ni nada no aprobado).
 *
 * Reglas inviolables:
 * - El cliente NUNCA decide quién califica: solo lee la decisión del servidor.
 * - `isQualified` NO es un campo editable de la nota: es un resultado derivado a
 *   nivel de ronda. Una escritura de juez no puede mutar la clasificación.
 * - Un participante AUSENTE nunca califica y NO consume cupo (GATE-B).
 * - La clasificación es un subconjunto del ranking canónico; jamás lo reemplaza.
 * - La derivación es determinista: misma entrada (notas + snapshot + cupos + regla)
 *   produce la misma salida.
 */

import type {
  QualificationAssignment,
  QualificationRecord,
  QualificationRule,
  Round,
  RoundSnapshot,
} from '../types/domain.ts';
import type { RoundResultsSummary } from '../utils/roundResults.ts';
import { buildQualificationRule } from '../types/scoring.ts';

export interface QualificationComputation {
  /** `true` cuando la ronda declara `qualifyingSlots` y la cualificación aplica. */
  configured: boolean;
  /** Cuposapplied (máximo de avances). 0 cuando la ronda no declara avance. */
  qualifyingSlots: number;
  /** Número real de clasificados (puede superar los cupos por empate en la frontera). */
  qualifiedCount: number;
  /** `true` cuando el corte cayó dentro de un empate y ambos avanzan (D3). */
  tieAtCut: boolean;
  rule: QualificationRule;
  assignments: QualificationAssignment[];
}

/**
 * Cupos de avance efectivos: el congelado manda; si la ronda se abrió antes de
 * existir el congelado de cualificación, se usa el valor vivo de la ronda.
 * La ausencia de ambos significa "esta ronda no declara avance".
 */
export function resolveQualifyingSlots(round: Round, snapshot?: RoundSnapshot): number | undefined {
  if (snapshot && typeof snapshot.qualifyingSlots === 'number') {
    return snapshot.qualifyingSlots;
  }
  /*
   * Snapshots anteriores a Step 3F no traían `qualifyingSlots`, pero sí pueden traer
   * la regla congelada. La REGLA congelada manda sobre el valor vivo de la ronda:
   * una publicación histórica no puede cambiar porque alguien editó la ronda (GATE-C).
   */
  if (snapshot?.qualificationRule && typeof snapshot.qualificationRule.maxQualifiers === 'number') {
    return snapshot.qualificationRule.configured ? snapshot.qualificationRule.maxQualifiers : undefined;
  }
  if (typeof round.qualifyingSlots === 'number') {
    return round.qualifyingSlots;
  }
  return undefined;
}

/**
 * Deriva la cualificación a partir del ranking canónico.
 *
 * La expansión por empate en la frontera NO necesita un criterio nuevo: el
 * ranking canónico ya asigna el MISMO puesto a los empatados y salta las
 * posiciones correspondientes, de modo que `rank <= cupos` reproduce exactamente
 * la regla D3 (el grupo empatado que contiene la frontera avanza completo).
 */
export function computeQualification(input: {
  round: Round;
  snapshot?: RoundSnapshot;
  results: RoundResultsSummary;
  qualifyingSlots?: number;
  rule?: QualificationRule;
}): QualificationComputation {
  /*
   * La regla CONGELADA del snapshot es la autoridad (D5/AC-07): si existe, se usa
   * tal cual. Sin ella (ronda abierta antes de Step 3F) se reconstruye a partir de
   * los cupos efectivos, con el fallback de lectura del contrato.
   */
  const frozenRule = input.snapshot?.qualificationRule;
  const rule =
    input.rule ??
    (frozenRule
      ? frozenRule
      : buildQualificationRule(
          input.qualifyingSlots ?? resolveQualifyingSlots(input.round, input.snapshot)
        ));

  const rows = input.results?.rankedResults || [];
  const assignments: QualificationAssignment[] = rows.map((row) => ({
    dancerId: row.dancer.id,
    participantName: row.dancer.name,
    rank: row.rank,
    isQualified: false,
    didNotShow: row.didNotShow === true,
    finalNetScore: row.finalNetScore,
    judgeCount: row.judgeCount,
  }));

  if (!rule.configured) {
    return {
      configured: false,
      qualifyingSlots: 0,
      qualifiedCount: 0,
      tieAtCut: false,
      rule,
      assignments,
    };
  }

  const slots = rule.maxQualifiers;

  if (slots <= 0) {
    return {
      configured: true,
      qualifyingSlots: slots,
      qualifiedCount: 0,
      tieAtCut: false,
      rule,
      assignments,
    };
  }

  /*
   * Candidatos al avance:
   * - NO ausentes (GATE-B: ausente nunca califica y no consume cupo);
   * - con ranking canónico positivo (rank 0 = ausente o sin notas → nunca avanza).
   */
  const candidates = assignments
    .filter((a) => !a.didNotShow && a.rank > 0)
    .sort((a, b) => a.rank - b.rank || (b.finalNetScore ?? 0) - (a.finalNetScore ?? 0));

  if (candidates.length <= slots) {
    for (const candidate of candidates) {
      candidate.isQualified = true;
    }
    return {
      configured: true,
      qualifyingSlots: slots,
      qualifiedCount: candidates.length,
      tieAtCut: false,
      rule,
      assignments,
    };
  }

  const cutRank = candidates[slots - 1].rank;
  const groupAtCut = candidates.filter((c) => c.rank === cutRank);

  for (const candidate of candidates) {
    candidate.isQualified = candidate.rank <= slots;
  }

  const qualifiedCount = candidates.filter((c) => c.isQualified).length;

  /*
   * `tieAtCut` es `true` cuando el CORTE cayó DENTRO de un grupo empatado: el
   * grupo que ocupa la posición de corte tiene más participantes que cupos
   * disponibles en esa frontera, de modo que su expansión hace avanzar a los
   * empatados (D3). Equivale a `qualifiedCount > slots`, porque el ranking
   * canónico comparte el puesto entre los empatados.
   *
   * Un empate que queda ENTERO dentro de la zona de avance no es un empate en el
   * corte (nadie queda fuera por ese empate) y por eso no se marca.
   */
  const tieAtCut = groupAtCut.length > 1 && qualifiedCount > slots;

  return {
    configured: true,
    qualifyingSlots: slots,
    qualifiedCount,
    tieAtCut,
    rule,
    assignments,
  };
}

/**
 * Construye el registro congelado de cualificación de la ronda.
 *
 * Cuando la ronda ya tenía una cualificación publicada (reapertura y
 * republicación), el registro anterior NO se sobrescribe: el nuevo lo referencia
 * en `supersedes` y la publicación previa queda trazable (GATE-C).
 */
export function buildQualificationRecord(input: {
  round: Round;
  snapshot?: RoundSnapshot;
  computation: QualificationComputation;
  computedByUserId?: string;
  resultVersionRef: number;
  previous?: QualificationRecord;
}): QualificationRecord {
  const record: QualificationRecord = {
    roundId: input.round.id,
    computedAt: new Date().toISOString(),
    computedByUserId: input.computedByUserId,
    resultVersionRef: input.resultVersionRef,
    sourceSnapshotRef: input.snapshot?.roundId
      ? `${input.snapshot.roundId}@${input.snapshot.capturedAt}`
      : undefined,
    sourceSnapshotCapturedAt: input.snapshot?.capturedAt,
    qualifyingSlotsAplicado: input.computation.qualifyingSlots,
    qualifiedCount: input.computation.qualifiedCount,
    tieAtCut: input.computation.tieAtCut,
    rule: input.computation.rule,
    assignments: input.computation.assignments,
  };

  if (input.previous) {
    /*
     * La clasificación SUPERADA se conserva íntegra (quién advancing en la
     * publicación anterior). Sin esto, republicar dejaría irrecuperable quién
     * había clasificado (AC-09).
     */
    record.supersedes = {
      computedAt: input.previous.computedAt,
      computedByUserId: input.previous.computedByUserId,
      qualifiedCount: input.previous.qualifiedCount,
      tieAtCut: input.previous.tieAtCut,
      sourceSnapshotRef: input.previous.sourceSnapshotRef,
      assignments: input.previous.assignments,
    };
  }

  return record;
}
