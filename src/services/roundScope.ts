/**
 * Round Scope — identidad canónica de la calificación (Step 3E-FIX, B1/B2)
 *
 * Un solo lugar decide tres cosas que antes estaban dispersas y se contradecían:
 *
 * 1. Qué ronda gobierna una escritura de nota cuando el cliente no la declara.
 * 2. Si una nota pertenece o no a una ronda concreta.
 * 3. Cuál es la identidad efectiva de una nota: `(roundId, dancerId, judgeId)`.
 *
 * Reglas (documentadas en PHASE 3 — STEP 3E.md):
 * - Ruta moderna: si existe una ronda, la nota lleva su `roundId` y solo compite
 *   contra otra nota con el mismo `roundId`, participante y juez.
 * - Ruta legacy: una modalidad sin rondas conserva la identidad
 *   `(dancerId, judgeId)` y no se le inventa una ronda.
 * - Una nota sin `roundId` (dato histórico previo a Step 3E) solo se atribuye a la
 *   ronda legacy por defecto de su modalidad, nunca a todas las rondas. Así deja de
 *   contaminar quórum y resultados de otras rondas sin desaparecer del historial.
 */

import type { AppDatabaseState, ScoreSubmission } from '../types/scoring.ts';
import type { Round } from '../types/domain.ts';

/** Estados en los que una ronda acepta calificaciones. */
const ACTIVE_ROUND_STATUSES = ['open', 'scoring'];

function compareRounds(a: Round, b: Round): number {
  const order = (a.sequenceOrder ?? 0) - (b.sequenceOrder ?? 0);
  if (order !== 0) return order;
  return String(a.id).localeCompare(String(b.id));
}

/**
 * Rondas de una modalidad, ordenadas por secuencia. Si se declara categoría, solo
 * se consideran las rondas de esa categoría (o las que no la declaran, por
 * compatibilidad con rondas previas a Step 3A).
 */
export function getModalityRounds(
  rounds: Round[] | undefined,
  modalityId: string,
  categoryId?: string
): Round[] {
  if (!Array.isArray(rounds) || !modalityId) return [];
  return rounds
    .filter(
      (r) =>
        r &&
        r.modalityId === modalityId &&
        (!categoryId || !r.categoryId || r.categoryId === categoryId)
    )
    .sort(compareRounds);
}

/**
 * Ronda a la que pertenecen las notas históricas sin `roundId`.
 *
 * Es únicamente la ronda sintética canónica creada por la migración. Las rondas
 * modernas no reciben `legacyRoundKey`, aunque sean la única ronda de la modalidad.
 */
export function isLegacyDefaultRound(round: Round | undefined, rounds: Round[] | undefined): boolean {
  if (!round) return false;
  const legacyKey = `${round.categoryId || ''}_${round.modalityId}`;
  return (
    round.id === `round-${round.categoryId}-${round.modalityId}` &&
    round.legacyRoundKey === legacyKey &&
    round.rulesetVersionId === 'ruleset-legacy-v1'
  );
}

export interface RoundResolution {
  round?: Round;
  /** Motivo del rechazo cuando la ronda no puede resolverse de forma determinista. */
  error?: string;
  statusCode?: number;
}

/**
 * Resuelve la ronda que gobierna una escritura de nota.
 *
 * - `explicitRoundId` manda, pero debe pertenecer a la modalidad del participante.
 * - Sin `roundId`: se acepta una única ronda activa (open/scoring), o una única
 *   ronda existente. Varias rondas sin una activa inequívoca es ambiguo: se exige
 *   `roundId` en vez de inventar una atribución.
 * - Sin rondas: ruta legacy, `round` queda indefinido.
 */
export function resolveScoringRound(
  state: AppDatabaseState,
  modalityId: string,
  explicitRoundId?: string,
  categoryId?: string
): RoundResolution {
  const rounds = getModalityRounds(state.rounds, modalityId, categoryId);

  // Un cliente legacy puede enviar el id de la modalidad como "ronda".
  const declared =
    typeof explicitRoundId === 'string' && explicitRoundId.trim() && explicitRoundId !== modalityId
      ? explicitRoundId.trim()
      : undefined;

  if (rounds.length === 0) {
    if (declared) {
      return {
        error: `La ronda "${declared}" no existe para esta modalidad.`,
        statusCode: 404,
      };
    }
    return {};
  }

  if (declared) {
    const round =
      rounds.find((r) => r.id === declared) || rounds.find((r) => r.legacyRoundKey === declared);
    if (!round) {
      return {
        error: `La ronda "${declared}" pertenece a otra modalidad o no pertenece a la modalidad del participante.`,
        statusCode: 403,
      };
    }
    return { round };
  }

  const active = rounds.filter((r) => ACTIVE_ROUND_STATUSES.includes(r.status));
  if (active.length === 1) return { round: active[0] };
  if (active.length > 1) {
    return {
      error:
        'Hay varias rondas activas para esta modalidad. Envíe roundId para indicar a cuál ' +
        'pertenece la calificación.',
      statusCode: 400,
    };
  }

  if (rounds.length === 1) return { round: rounds[0] };

  return {
    error:
      'No se puede determinar la ronda de la calificación: la modalidad tiene varias rondas ' +
      'y ninguna está activa. Envíe roundId.',
    statusCode: 400,
  };
}

/**
 * ¿La nota pertenece a la ronda indicada?
 *
 * - Con `roundId`: pertenece solo si coincide exactamente.
 * - Sin `roundId`: solo se atribuye a la ronda legacy por defecto de su modalidad
 *   (ver `isLegacyDefaultRound`).
 * - Sin ronda objetivo (ruta legacy del cálculo): se acepta todo, como antes.
 */
export function isScoreInRound(
  score: Pick<ScoreSubmission, 'roundId'> | undefined,
  targetRound: Round | undefined,
  rounds: Round[] | undefined,
  participant?: { modalityId?: string; categoryId?: string }
): boolean {
  if (!targetRound) return true;
  if (!score) return false;
  if (
    (participant?.modalityId && participant.modalityId !== targetRound.modalityId) ||
    (participant?.categoryId && targetRound.categoryId && participant.categoryId !== targetRound.categoryId)
  ) {
    return false;
  }
  if (score.roundId) return score.roundId === targetRound.id;
  return isLegacyDefaultRound(targetRound, rounds);
}

/**
 * Identidad efectiva de una nota: `(roundId, dancerId, judgeId)`.
 * La ausencia de `roundId` es una identidad legacy distinta de cualquier ronda.
 */
export function scoreIdentity(score: {
  roundId?: string;
  dancerId?: string;
  judgeId?: string;
}): string {
  return `${score.roundId || ''}\u0000${score.dancerId || ''}\u0000${score.judgeId || ''}`;
}

/**
 * Índice de la nota con la MISMA identidad. Una escritura en una ronda nunca
 * encuentra la nota de otra ronda, ni la de la ruta legacy sin ronda.
 */
export function findScoreIndex(
  scores: ScoreSubmission[] | undefined,
  identity: { roundId?: string; dancerId: string; judgeId: string },
  rounds?: Round[],
  categoryId?: string
): number {
  if (!Array.isArray(scores)) return -1;
  const wanted = scoreIdentity(identity);
  const exactIndex = scores.findIndex((s) => scoreIdentity(s) === wanted);
  if (exactIndex >= 0 || !identity.roundId) return exactIndex;

  const targetRound = rounds?.find((round) => round.id === identity.roundId);
  if (!isLegacyDefaultRound(targetRound, rounds)) return -1;

  return scores.findIndex(
    (score) =>
      !score.roundId &&
      score.dancerId === identity.dancerId &&
      score.judgeId === identity.judgeId
  );
}
