/**
 * Tie Resolution Integrity (Step 3I, F-01/F-09 — AC-3I-01..09)
 *
 * Identidad MATERIAL del resultado y validez de las resoluciones humanas de empate.
 *
 * Regla de negocio aprobada (B-2): una resolución de empate es válida únicamente para
 * la versión exacta del resultado sobre la cual fue deliberada. Si el resultado cambia
 * materialmente, la resolución deja de autorizar la finalización.
 *
 * Propiedades de este módulo:
 * - PURO: sin I/O, sin mutación de estado, sin dependencia del servidor.
 * - DETERMINISTA: la misma entrada produce siempre la misma firma.
 * - La firma se calcula SIEMPRE sobre el resultado matemático, sin aplicar la
 *   resolución (ADR-3I-006): usar la salida que la resolución produjo haría la
 *   comparación circular y siempre verdadera.
 *
 * Ver `docs/PHASE 3 — STEP 3I — ARCHITECTURE CONTRACT.md` §13–§19.
 */

import type { RoundType, TieResolutionRecord } from '../types/domain.ts';
import type { TieDetectionResult } from '../utils/scoringCalculations.ts';
import type { RoundResultsSummary } from '../utils/roundResults.ts';

// ============================================================================
// ESTADOS Y MOTIVOS
// ============================================================================

/** Estado persistido de una resolución (§14). `stale` es DERIVADO y no se persiste. */
export type TieResolutionStatus = 'active' | 'superseded' | 'invalidated';

/** Motivo de la pérdida de validez. Taxonomía cerrada del contrato §13.1/§18. */
export type TieResolutionInvalidationReason =
  | 'result_changed'
  | 'round_reopened'
  | 'score_corrected'
  | 'qualification_changed'
  | 'medal_scope_changed'
  | 'legacy_mismatch';

/**
 * Motivo del rechazo de autorización (409). Incluye `superseded`, que describe el
 * estado terminal y no es un motivo MATERIAL: por eso no forma parte del campo
 * persistido `invalidatedReason` (ADR-3I-011: un campo, un significado).
 */
export type TieResolutionRejectionReason = TieResolutionInvalidationReason | 'superseded';

const VALID_STATUSES: readonly TieResolutionStatus[] = ['active', 'superseded', 'invalidated'];
const VALID_REASONS: readonly TieResolutionInvalidationReason[] = [
  'result_changed',
  'round_reopened',
  'score_corrected',
  'qualification_changed',
  'medal_scope_changed',
  'legacy_mismatch',
];

// ============================================================================
// PROYECCIÓN MATERIAL
// ============================================================================

/** Grupo de empate tal como entra en la firma (participantes + puestos + ámbito). */
export interface MaterialTieGroup {
  participantIds: string[];
  ranks: number[];
  scope: string;
  tiedScore?: number;
}

export interface MaterialAwardedEntry {
  participantId: string;
  rank: number;
  tied: boolean;
  didNotShow: boolean;
}

/**
 * Corte de clasificación. Es obligatorio en la proyección porque B-2 enumera
 * `qualification` como material: `awarded` (podio y reconocimientos) no cubre el
 * corte cuando `qualifyingSlots > lastAwardedRank` (ADR-3I-010).
 */
export interface MaterialQualificationCut {
  /** Cupos aplicados; `null` cuando la ronda no declara avance. */
  slots: number | null;
  qualifiedParticipantIds: string[];
  tieAtCut: boolean;
  /** Fila `{participantId, rank}` hasta `max(slots, lastAwardedRank)`. */
  assignmentRanks: { participantId: string; rank: number }[];
}

/**
 * Proyección material: universo CERRADO. Nada fuera de esta lista puede invalidar
 * una resolución (§13).
 */
export interface MaterialProjection {
  roundId: string;
  snapshotRef: string | null;
  roundType: RoundType | null;
  lastAwardedRank: number;
  awarded: MaterialAwardedEntry[];
  debateTieGroups: MaterialTieGroup[];
  qualificationCut: MaterialQualificationCut;
}

/** Vínculo guardado en la resolución al registrarse (§12). */
export interface TieResolutionBinding {
  resultSignature: string;
  /** Trazabilidad del ciclo de vida. NO entra en la firma ni se compara (ADR-3I-009). */
  roundVersion: number;
  snapshotRef: string | null;
  tieSet: MaterialTieGroup[];
  /** Copia de la proyección firmada: sólo diagnóstico de diferencias en auditoría. */
  projection?: MaterialProjection;
}

/**
 * Construye la proyección material a partir de resultados YA calculados sin
 * resolución aplicada y del corte de clasificación derivado.
 *
 * El llamador es responsable de calcular `results` con `applyTieResolution: false`
 * (invariante anti-recursión, §18.1).
 */
export function buildMaterialProjection(input: {
  roundId: string;
  snapshotRef: string | null;
  results: Pick<RoundResultsSummary, 'roundType' | 'lastAwardedRank' | 'rankedResults' | 'tieDetectionResult'>;
  qualification: MaterialQualificationCut;
}): MaterialProjection {
  const { roundId, snapshotRef, results, qualification } = input;
  const lastAwardedRank = Number.isFinite(results.lastAwardedRank) ? results.lastAwardedRank : 3;

  const awarded: MaterialAwardedEntry[] = (results.rankedResults || [])
    .filter((row) => row && row.dancer && !row.didNotShow && row.rank > 0 && row.rank <= lastAwardedRank)
    .map((row) => ({
      participantId: row.dancer.id,
      rank: row.rank,
      tied: row.isTied === true,
      didNotShow: row.didNotShow === true,
    }))
    .sort((a, b) => a.rank - b.rank || a.participantId.localeCompare(b.participantId));

  const debateTieGroups = collectDebateTieGroups(results.tieDetectionResult);

  return {
    roundId,
    snapshotRef: snapshotRef ?? null,
    roundType: results.roundType ?? null,
    lastAwardedRank,
    awarded,
    debateTieGroups,
    qualificationCut: {
      slots: typeof qualification.slots === 'number' ? qualification.slots : null,
      qualifiedParticipantIds: [...(qualification.qualifiedParticipantIds || [])].sort(),
      tieAtCut: qualification.tieAtCut === true,
      assignmentRanks: [...(qualification.assignmentRanks || [])]
        .filter((r) => r && typeof r.participantId === 'string' && Number.isInteger(r.rank))
        .sort((a, b) => a.rank - b.rank || a.participantId.localeCompare(b.participantId)),
    },
  };
}

/** Grupos de empate que exigen deliberación, normalizados y ordenados. */
export function collectDebateTieGroups(
  tieDetectionResult?: TieDetectionResult | null
): MaterialTieGroup[] {
  const ties = tieDetectionResult?.ties;
  if (!Array.isArray(ties)) return [];
  return ties
    .filter((tie) => tie && tie.requiresDebateNotification === true)
    .map((tie) => ({
      participantIds: [...(tie.participantIds || [])].sort(),
      ranks: [...(tie.ranks || [])].map((r) => Number(r)).sort((a, b) => a - b),
      scope: String(tie.scope ?? ''),
      tiedScore: tie.tiedScore,
    }))
    .sort((a, b) => a.ranks[0] - b.ranks[0] || a.participantIds.join('+').localeCompare(b.participantIds.join('+')));
}

// ============================================================================
// FIRMA
// ============================================================================

/**
 * Serialización canónica determinista.
 *
 * Normalización aplicada (documentada para reproducibilidad):
 * - claves en orden fijo por campo (no se serializa el objeto con `JSON.stringify`);
 * - `awarded` ordenado por `rank` y luego `participantId`;
 * - `debateTieGroups`: `participantIds` y `ranks` ordenados; grupos ordenados por
 *   primer puesto y luego por participantes;
 * - `qualifiedParticipantIds` ordenados; `assignmentRanks` ordenados por puesto;
 * - sin timestamps, sin textos libres, sin IDs aleatorios, sin `Round.version`.
 *
 * `snapshotRef` sí entra: si la configuración congelada cambia, el resultado cambió.
 */
export function computeResultSignature(projection: MaterialProjection): string {
  const parts: string[] = [];
  parts.push(`round=${projection.roundId}`);
  parts.push(`snapshot=${projection.snapshotRef ?? '-'}`);
  parts.push(`type=${projection.roundType ?? '-'}`);
  parts.push(`lastAwarded=${projection.lastAwardedRank}`);
  parts.push(
    `awarded=${projection.awarded
      .map((a) => `${a.participantId}:${a.rank}:${a.tied ? 't' : 'u'}:${a.didNotShow ? 'x' : 'p'}`)
      .sort()
      .join(',')}`
  );
  parts.push(
    `ties=${projection.debateTieGroups
      .map((g) => `${[...g.participantIds].sort().join('+')}@${[...g.ranks].sort((a, b) => a - b).join('|')}^${g.scope}`)
      .sort()
      .join(';')}`
  );
  parts.push(`q=${projection.qualificationCut.slots === null ? '-' : projection.qualificationCut.slots}`);
  parts.push(`qids=${[...projection.qualificationCut.qualifiedParticipantIds].sort().join(',')}`);
  parts.push(`tieAtCut=${projection.qualificationCut.tieAtCut ? '1' : '0'}`);
  parts.push(
    `qranks=${projection.qualificationCut.assignmentRanks
      .map((r) => `${r.participantId}:${r.rank}`)
      .sort()
      .join(',')}`
  );
  return parts.join('|');
}

// ============================================================================
// TIE SET
// ============================================================================

/** Igualdad de conjuntos de empate: participantes + puestos + ámbito. */
export function isTieSetEqual(a: MaterialTieGroup[], b: MaterialTieGroup[]): boolean {
  const key = (group: MaterialTieGroup) =>
    `${[...(group.participantIds || [])].sort().join('+')}@${[...(group.ranks || [])]
      .map((r) => Number(r))
      .sort((x, y) => x - y)
      .join('|')}^${group.scope ?? ''}`;
  const left = (a || []).map(key).sort();
  const right = (b || []).map(key).sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/**
 * Tie set implícito en un registro legacy: sólo participantes + puestos. Un registro
 * anterior a 3I no guarda `scope` y no se le inventa uno (§19 L2).
 */
export function tieSetFromResolvedRanking(record: TieResolutionRecord | null | undefined): MaterialTieGroup[] {
  const ranking = Array.isArray(record?.resolvedRanking) ? record!.resolvedRanking! : [];
  if (ranking.length === 0) return [];
  const participantIds = ranking
    .map((entry) => String(entry.participantId))
    .sort();
  const ranks = ranking
    .map((entry) => Number(entry.assignedRank))
    .sort((a, b) => a - b);
  return [{ participantIds, ranks, scope: '*' }];
}

/** Compara un registro legacy contra los empates vigentes (participantes + puestos). */
function legacyRecordMatchesCurrentTies(
  record: TieResolutionRecord,
  projection: MaterialProjection
): boolean {
  const ranking = Array.isArray(record.resolvedRanking) ? record.resolvedRanking : [];
  if (ranking.length === 0) return false;

  /*
   * Un registro anterior a 3I podía cubrir VARIOS empates de debate a la vez (el
   * endpoint validaba la unión). Se compara contra la UNIÓN de los grupos vigentes:
   * participantes y multiconjunto de puestos, sin inventar ámbitos (§19 L2).
   */
  const legacyParticipants = ranking.map((entry) => String(entry.participantId)).sort();
  const legacyRanks = ranking.map((entry) => Number(entry.assignedRank)).sort((a, b) => a - b);

  const currentParticipants = projection.debateTieGroups
    .flatMap((group) => group.participantIds)
    .sort();
  const currentRanks = projection.debateTieGroups
    .flatMap((group) => group.ranks)
    .sort((a, b) => a - b);

  if (currentParticipants.length !== legacyParticipants.length) return false;
  if (currentRanks.length !== legacyRanks.length) return false;
  return (
    currentParticipants.every((id, index) => id === legacyParticipants[index]) &&
    currentRanks.every((rank, index) => rank === legacyRanks[index])
  );
}

// ============================================================================
// NORMALIZACIÓN (fail-closed)
// ============================================================================

/**
 * Normaliza un registro de resolución leído de disco, de un backup o de SQLite.
 *
 * Política fail-closed (§17/§24):
 * - entrada que no es objeto ⇒ `undefined` (se descarta: no puede autorizar nada);
 * - `status` desconocido ⇒ se elimina (se trata como legacy sin estado);
 * - `resultBinding` malformado ⇒ se elimina el binding (el registro sobrevive como
 *   legacy y sólo podrá autorizar por igualdad de tie set);
 * - `history` que no es array ⇒ se elimina;
 * - entradas de historial se normalizan sin anidar historiales.
 *
 * Nunca muta la entrada.
 */
export function normalizeTieResolutionRecord(
  raw: unknown
): (TieResolutionRecord & Record<string, unknown>) | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;

  const normalized: Record<string, unknown> = { ...source };

  const status = source.status;
  if (typeof status === 'string' && (VALID_STATUSES as readonly string[]).includes(status)) {
    normalized.status = status;
  } else {
    delete normalized.status;
  }

  normalized.resolvedRanking = Array.isArray(source.resolvedRanking)
    ? (source.resolvedRanking as unknown[])
        .filter(
          (entry): entry is { participantId: string; assignedRank: number; notes?: string } =>
            Boolean(entry) &&
            typeof entry === 'object' &&
            typeof (entry as any).participantId === 'string' &&
            Number.isInteger((entry as any).assignedRank)
        )
        .map((entry) => ({ ...entry }))
    : [];

  const binding = source.resultBinding;
  if (
    binding &&
    typeof binding === 'object' &&
    !Array.isArray(binding) &&
    typeof (binding as any).resultSignature === 'string' &&
    (binding as any).resultSignature.length > 0
  ) {
    const candidate = binding as Record<string, unknown>;
    normalized.resultBinding = {
      resultSignature: candidate.resultSignature as string,
      roundVersion: Number.isFinite(candidate.roundVersion as number)
        ? (candidate.roundVersion as number)
        : 0,
      snapshotRef: typeof candidate.snapshotRef === 'string' ? candidate.snapshotRef : null,
      tieSet: Array.isArray(candidate.tieSet)
        ? (candidate.tieSet as unknown[])
            .filter((g): g is MaterialTieGroup => Boolean(g) && typeof g === 'object' && Array.isArray((g as any).participantIds))
            .map((g) => ({
              participantIds: [...(g.participantIds || [])].map(String).sort(),
              ranks: [...(g.ranks || [])].map((r) => Number(r)).sort((a, b) => a - b),
              scope: String((g as any).scope ?? ''),
            }))
        : [],
      /*
       * La copia de la proyección se conserva: es el diagnóstico que permite explicar
       * el motivo material del rechazo (`qualification_changed` vs `result_changed`).
       * Se guarda tal cual porque sólo viaja a mesa de control (el saneador de rol la
       * elimina antes de servirla a un juez).
       */
      ...(candidate.projection && typeof candidate.projection === 'object' && !Array.isArray(candidate.projection)
        ? { projection: { ...(candidate.projection as Record<string, unknown>) } }
        : {}),
    };
  } else {
    delete normalized.resultBinding;
  }

  const reason = source.invalidatedReason;
  if (typeof reason === 'string' && (VALID_REASONS as readonly string[]).includes(reason)) {
    normalized.invalidatedReason = reason;
  } else {
    delete normalized.invalidatedReason;
  }

  if (Array.isArray(source.history)) {
    normalized.history = (source.history as unknown[])
      .map((entry) => normalizeHistoryEntry(entry))
      .filter((entry): entry is Record<string, unknown> => Boolean(entry));
  } else {
    delete normalized.history;
  }

  return normalized as TieResolutionRecord & Record<string, unknown>;
}

function normalizeHistoryEntry(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entry = normalizeTieResolutionRecord(raw);
  if (!entry) return undefined;
  // Nunca se anidan historiales dentro del historial (§15).
  delete (entry as Record<string, unknown>).history;
  return entry as Record<string, unknown>;
}

// ============================================================================
// VALIDEZ
// ============================================================================

export type TieResolutionValidityMode = 'none' | 'bound' | 'legacy';

export interface TieResolutionValidity {
  /** Hay un registro almacenado para esta ronda. */
  recorded: boolean;
  /** Estado efectivo: `none` si no hay registro. */
  status: 'none' | TieResolutionStatus | 'legacy';
  /** `true` sólo si autoriza la finalización del resultado ACTUAL. */
  valid: boolean;
  mode: TieResolutionValidityMode;
  /** Motivo de invalidez cuando `valid === false` y `recorded === true`. */
  reason?: TieResolutionRejectionReason;
  record?: TieResolutionRecord;
}

/**
 * Evalúa si la resolución almacenada autoriza el resultado actual.
 *
 * Orden (§18):
 * 1. estados terminales ⇒ no autoriza, sin reescribirlos;
 * 2. binding ⇒ igualdad de firma Y de tie set;
 * 3. legacy sin binding ⇒ igualdad de tie set y sin reapertura posterior.
 */
export function evaluateTieResolutionValidity(input: {
  record?: TieResolutionRecord | null;
  projection?: MaterialProjection | null;
  /** `publicationHistory` de la ronda, para detectar reaperturas posteriores. */
  publicationHistory?: { supersededAt?: string }[] | null;
}): TieResolutionValidity {
  const normalized = normalizeTieResolutionRecord(input.record);
  if (!normalized) {
    return { recorded: false, status: 'none', valid: false, mode: 'none' };
  }

  const status = normalized.status as TieResolutionStatus | undefined;
  const projection = input.projection || null;

  if (status === 'superseded') {
    return {
      recorded: true,
      status: 'superseded',
      valid: false,
      mode: normalized.resultBinding ? 'bound' : 'legacy',
      /*
       * Discriminador determinista del 409 (§18, regla 1). El registro conserva su
       * motivo histórico (`round_reopened`, etc.); el `reason` del error describe por
       * qué no autoriza HOY, y para un estado terminal eso es "superseded".
       */
      reason: 'superseded',
      record: normalized,
    };
  }
  if (status === 'invalidated') {
    return {
      recorded: true,
      status: 'invalidated',
      valid: false,
      mode: normalized.resultBinding ? 'bound' : 'legacy',
      reason: normalized.invalidatedReason ?? 'result_changed',
      record: normalized,
    };
  }

  // Sin proyección no hay resultado contra el que comparar: no puede autorizar.
  if (!projection) {
    return {
      recorded: true,
      status: status || 'legacy',
      valid: false,
      mode: normalized.resultBinding ? 'bound' : 'legacy',
      reason: 'result_changed',
      record: normalized,
    };
  }

  const binding = normalized.resultBinding as TieResolutionBinding | undefined;

  if (binding) {
    const currentSignature = computeResultSignature(projection);
    const signatureMatches = binding.resultSignature === currentSignature;
    const tieSetMatches = isTieSetEqual(binding.tieSet || [], projection.debateTieGroups);
    /*
     * Un registro sin puestos asignados no puede autorizar (el endpoint exige una
     * permutación completa, pero un backup manipulado podría traerlo vacío), y la
     * resolución debe ser APLICABLE por grupo: una permutación cruzada entre dos
     * empates pasaría la firma y el motor no la aplicaría nunca.
     */
    const applicable = isResolutionApplicableToTieGroups(
      normalized.resolvedRanking as { participantId: string; assignedRank: number }[],
      projection.debateTieGroups
    );
    if (signatureMatches && tieSetMatches && applicable) {
      return {
        recorded: true,
        status: status || 'active',
        valid: true,
        mode: 'bound',
        record: normalized,
      };
    }
    return {
      recorded: true,
      status: status || 'active',
      valid: false,
      mode: 'bound',
      reason: deriveInvalidationReason(binding.projection, projection),
      record: normalized,
    };
  }

  // Legacy sin binding: sólo por igualdad de tie set e inexistencia de reapertura posterior.
  const reopenedAfter =
    normalized.resolvedAt &&
    Array.isArray(input.publicationHistory) &&
    input.publicationHistory.some(
      (entry) =>
        entry &&
        typeof entry.supersededAt === 'string' &&
        typeof normalized.resolvedAt === 'string' &&
        entry.supersededAt > normalized.resolvedAt
    );

  if (reopenedAfter) {
    return {
      recorded: true,
      status: status || 'legacy',
      valid: false,
      mode: 'legacy',
      reason: 'round_reopened',
      record: normalized,
    };
  }

  const matches =
    legacyRecordMatchesCurrentTies(normalized as TieResolutionRecord, projection) &&
    isResolutionApplicableToTieGroups(
      normalized.resolvedRanking as { participantId: string; assignedRank: number }[],
      projection.debateTieGroups
    );
  return {
    recorded: true,
    status: status || 'legacy',
    valid: matches,
    mode: 'legacy',
    ...(matches ? {} : { reason: 'legacy_mismatch' as TieResolutionInvalidationReason }),
    record: normalized,
  };
}

/**
 * Motivo de invalidación con ORDEN FIJO (§18), para que el veredicto sea reproducible:
 * ámbito premiado → clasificación → participantes → puestos → resultado congelado.
 * (`superseded` y `legacy_mismatch` se resuelven antes, en `evaluateTieResolutionValidity`.)
 */
export function deriveInvalidationReason(
  previous: MaterialProjection | undefined,
  current: MaterialProjection
): TieResolutionInvalidationReason {
  if (!previous) return 'result_changed';

  // 3. Ámbito premiado.
  if (previous.lastAwardedRank !== current.lastAwardedRank) return 'medal_scope_changed';

  // 4. Corte de clasificación (cupos, conjunto clasificado, empate en el corte y puestos).
  const qualificationChanged =
    previous.qualificationCut.slots !== current.qualificationCut.slots ||
    previous.qualificationCut.tieAtCut !== current.qualificationCut.tieAtCut ||
    previous.qualificationCut.qualifiedParticipantIds.join(',') !==
      current.qualificationCut.qualifiedParticipantIds.join(',') ||
    previous.qualificationCut.assignmentRanks
      .map((entry) => `${entry.participantId}:${entry.rank}`)
      .sort()
      .join(',') !==
      current.qualificationCut.assignmentRanks
        .map((entry) => `${entry.participantId}:${entry.rank}`)
        .sort()
        .join(',');
  if (qualificationChanged) return 'qualification_changed';

  // 5. Participantes: sujeto deliberado o conjunto premiado.
  const awardedParticipants = previous.awarded.map((entry) => entry.participantId).sort().join(',');
  const currentAwardedParticipants = current.awarded.map((entry) => entry.participantId).sort().join(',');
  const tieParticipants =
    previous.debateTieGroups.map((group) => group.participantIds.join('+')).sort().join(';') ===
    current.debateTieGroups.map((group) => group.participantIds.join('+')).sort().join(';');
  if (awardedParticipants !== currentAwardedParticipants || !tieParticipants) {
    return 'result_changed';
  }

  // 6. Mismos participantes, puestos distintos.
  const awardedRanks = previous.awarded.map((entry) => `${entry.participantId}:${entry.rank}`).sort().join(',');
  const currentAwardedRanks = current.awarded
    .map((entry) => `${entry.participantId}:${entry.rank}`)
    .sort()
    .join(',');
  const tieRanks = previous.debateTieGroups.map((group) => group.ranks.join('|')).sort().join(';');
  const currentTieRanks = current.debateTieGroups.map((group) => group.ranks.join('|')).sort().join(';');
  if (awardedRanks !== currentAwardedRanks || tieRanks !== currentTieRanks) {
    return 'score_corrected';
  }

  // 7. Configuración congelada distinta (reapertura o nueva captura).
  if (previous.snapshotRef !== current.snapshotRef) return 'round_reopened';

  return 'result_changed';
}

/**
 * ¿La resolución cubre EXACTAMENTE los grupos de empate vigentes?
 *
 * Regla por grupo (la misma que aplica el motor de resultados): un grupo con algún
 * participante en la resolución debe estar cubierto COMPLETO con los puestos exactos
 * de ese grupo; ninguna entrada puede asignar un puesto de otro grupo. Así se rechaza
 * una permutación cruzada que la validación de la UNIÓN aceptaría y que el motor
 * después no podría aplicar (publicaría un empate sin resolver).
 */
export function isResolutionApplicableToTieGroups(
  resolvedRanking: { participantId: string; assignedRank: number }[] | undefined,
  groups: MaterialTieGroup[]
): boolean {
  const entries = Array.isArray(resolvedRanking)
    ? resolvedRanking.filter(
        (entry) => entry && typeof entry.participantId === 'string' && typeof entry.assignedRank === 'number'
      )
    : [];
  if (entries.length === 0) return false;
  if (!Array.isArray(groups) || groups.length === 0) return false;

  const groupOf = (participantId: string) =>
    groups.findIndex((group) => (group.participantIds || []).includes(participantId));

  const appliedGroups = new Set<number>();
  for (const entry of entries) {
    const index = groupOf(entry.participantId);
    if (index === -1) return false; // entrada sobre alguien que ya no está empatado
    const group = groups[index];
    const rank = Number(entry.assignedRank);
    if (!(group.ranks || []).map((value) => Number(value)).includes(rank)) return false;
    appliedGroups.add(index);
  }

  for (const index of appliedGroups) {
    const group = groups[index];
    const groupParticipants = new Set(group.participantIds || []);
    const covered = entries.filter((entry) => groupParticipants.has(entry.participantId));
    if (covered.length !== groupParticipants.size) return false; // cobertura parcial
    const expectedRanks = [...(group.ranks || [])].map((value) => Number(value)).sort((a, b) => a - b);
    const assignedRanks = covered.map((entry) => Number(entry.assignedRank)).sort((a, b) => a - b);
    if (
      expectedRanks.length !== assignedRanks.length ||
      !expectedRanks.every((rank, position) => rank === assignedRanks[position])
    ) {
      return false;
    }
  }

  return appliedGroups.size > 0;
}

/** Crea la copia invalidada de un registro (sin mutar el original, §14/§15). */
export function withInvalidatedStatus(
  record: TieResolutionRecord,
  reason: TieResolutionInvalidationReason,
  at: string
): TieResolutionRecord {
  return {
    ...record,
    status: 'invalidated',
    invalidatedReason: reason,
    invalidatedAt: at,
  } as TieResolutionRecord;
}

/** Crea la copia superada de un registro (reemplazo o reapertura, §15). */
export function withSupersededStatus(
  record: TieResolutionRecord,
  reason: TieResolutionInvalidationReason | undefined,
  at: string,
  supersededByResolvedAt?: string
): TieResolutionRecord {
  /*
   * NO se escribe `invalidatedAt`: ese campo pertenece a la invalidación por cambio
   * material. El momento de la supersesión ya queda en `supersededByResolvedAt` (cuando
   * hay reemplazo) y en la auditoría (siempre). Un campo, un significado (ADR-3I-011).
   */
  void at;
  return {
    ...record,
    status: 'superseded',
    ...(reason ? { invalidatedReason: reason } : {}),
    ...(supersededByResolvedAt ? { supersededByResolvedAt } : {}),
  } as TieResolutionRecord;
}
