/**
 * Types and interfaces for Dance Scoring System
 */

export type {
  CompetitionProfile,
  Competition,
  CompetitionEdition,
  EditionStatus,
  ConfigurableParticipantType,
  Ruleset,
  RulesetVersion,
  ScoringScaleConfig,
  PenaltyPolicyConfig,
  PenaltyDefinition,
  PenaltyInstance,
  Rubric,
  RubricCriterion,
  CriteriaAggregationMethod,
  JudgePanelAggregationMethod,
  PenaltyDeductionMethod,
  PenaltyApplicationPolicy,
  PenaltyAuthorizationConfig,
  Round,
  RoundType,
  RoundStatus,
  RoundSnapshot,
  RoundJudgePanel,
  QuorumMode,
  QuorumRequirement,
  MinimumCountQuorumRequirement,
  PercentageQuorumRequirement,
  BothRequiredQuorumRequirement,
  Participant,
  ParticipantRoundStatus,
  ParticipantRegistration,
  DomainUserRole,
  CompetitionStatus,
  RulesetStatus,
  RulesetVersionStatus,
  DomainValidationResult,
  CreateCompetitionPayload,
  UpdateCompetitionPayload,
  CreateEditionPayload,
  UpdateEditionPayload,
  CreateRulesetPayload,
  UpdateRulesetPayload,
  CreateRulesetVersionPayload,
  UpdateRulesetVersionPayload,
  CreatePenaltyDefinitionPayload,
  UpdatePenaltyDefinitionPayload,
  ReorderPenaltyDefinitionsPayload,
  CreateRoundPayload,
  UpdateRoundPayload,
  UpdateJudgePanelPayload,
  UpdateQuorumPayload,
  CloseRoundPayload,
  EmergencyQuorumOverridePayload,
} from './domain.ts';

import type {
  CompetitionProfile,
  CompetitionEdition,
  Ruleset,
  RulesetVersion,
  Rubric,
  PenaltyDefinition,
  PenaltyInstance,
  Round,
  RoundSnapshot,
  ScoringScaleConfig,
  RoundJudgePanel,
  QualificationRule,
  QualificationRecord,
} from './domain.ts';

/** Identificador canónico del reglamento v1 sintetizado para compatibilidad legacy */
export const DEFAULT_LEGACY_RULESET_VERSION_ID = 'ruleset-legacy-v1';

export type UserRole = 'judge' | 'admin' | 'superadmin';

export interface User {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  judgeIndex?: number; // 1 to 10
  active?: boolean;
  status?: 'active' | 'inactive';
}

export interface GeneratedCredential {
  userId: string;
  username: string;
  initialPassword: string;
}

export interface UserUpdateResult {
  success: boolean;
  version?: number;
  generatedCredentials?: GeneratedCredential[];
  error?: string;
}

export interface Criterion {
  id: string;
  name: string;
  order: number;
  active: boolean;
}

export interface Modality {
  /** Step 3G, ADR-3G-016: ámbito premiado DERIVADO (solo perfil de juez). */
  medalScope?: { lastAwardedRank: number };
  id: string;
  categoryId: string;
  name: string;
  order: number;
  /** Tipo de ronda ('preliminary' | 'semifinal' | 'final'). Si no está configurado, no se asume ronda final. */
  roundType?: 'preliminary' | 'semifinal' | 'final';
  /** Medallistas adicionales configurados además del podio fijo de 3 puestos (entre 0 y 10). */
  additionalMedalists?: number;
  /** Identificadores de los jueces formalmente asignados al panel de esta ronda. */
  assignedJudgeIds?: string[];
  /** Escala mínima de calificación configurable (ej. 5.00 o 6.00) */
  minScore?: number;
  /** Escala máxima de calificación configurable (ej. 10.00) */
  maxScore?: number;
  /** Límite máximo de penalización configurable para la modalidad (override opcional) */
  maxPenalty?: number;
  /** Regla de competencia: indica si la modalidad utiliza dorsal (ej. Salsa normalmente false) */
  usesBibNumber?: boolean;
}

export const MAX_SUPPORTED_SCORE = 100;

export interface Category {
  /** Step 3G, ADR-3G-016: ámbito premiado DERIVADO (solo perfil de juez). */
  medalScope?: { lastAwardedRank: number };
  id: string;
  editionId?: string;
  name: string;
  order: number;
  modalities: Modality[];
  /** Medallistas adicionales configurados para la categoría (entre 0 y 10). */
  additionalMedalists?: number;
  /** Escala mínima de calificación configurable para la categoría */
  minScore?: number;
  /** Escala máxima de calificación configurable para la categoría */
  maxScore?: number;
  /** Límite máximo de penalización configurable para la categoría (override opcional) */
  maxPenalty?: number;
  /** Regla de competencia: indica si la categoría utiliza dorsal */
  usesBibNumber?: boolean;
}

export interface OfficialAbsenceHistoryEntry {
  action: 'confirmed' | 'revoked';
  userId: string;
  userName: string;
  timestamp: string;
  reason: string;
}

export interface OfficialAbsenceRecord {
  confirmed: boolean;
  confirmedByUserId: string;
  confirmedByUserName: string;
  confirmedAt: string;
  reason: string;
  history?: OfficialAbsenceHistoryEntry[];
}

export interface Dancer {
  id: string;
  bibNumber?: string; // Dorsal / Número de orden (opcional; en Salsa normalmente no se usa)
  name: string; // Nombre del bailarín, pareja o grupo
  categoryId: string;
  modalityId: string;
  studioOrCountry?: string; // Academia, compañía o país
  didNotShow?: boolean; // Compatibilidad histórica con bases previas
  officialAbsence?: OfficialAbsenceRecord; // Acción explícita y auditada de confirmación de ausencia
}

export interface CriteriaScores {
  [criterionId: string]: number; // 5.00 to 10.00
}

export interface ScoreSubmission {
  id: string;
  dancerId: string;
  /**
   * Ronda canónica a la que se atribuye la nota (Step 3E).
   *
   * Opcional por compatibilidad con notas históricas y con dispositivos que aún no
   * envían `roundId`. Cuando está presente, el quórum cuenta la nota únicamente para
   * esa ronda; cuando falta, se resuelve por modalidad del participante (legacy).
   */
  roundId?: string;
  judgeId: string;
  judgeName: string;
  criteriaScores: CriteriaScores;
  penalty: number; // Deducción reglamentaria (hasta el límite máximo configurado, o 0 si ninguna)
  penaltyReason?: string;
  penaltyDefinitionId?: string;
  penalties?: PenaltyInstance[];
  totalCriteria: number;
  finalScore: number; // totalCriteria - penalty
  timestamp: string;
  confirmed: boolean;
  didNotShow?: boolean; // Artista o Grupo no se presentó (reporte individual del juez)
  didNotShowReported?: boolean; // Observación individual explícita de inasistencia emitida por este juez
  /** Operación administrativa de corrección (mantenida explícitamente separada de las notas del panel) */
  isAdministrativeCorrection?: boolean;
  administrativeCorrectionByUserId?: string;
  administrativeCorrectionAt?: string;
  administrativeCorrectionReason?: string;
  /** Identificador único de idempotencia para sincronización durable y deduplicación */
  idempotencyKey?: string;
  /**
   * Revisión de ESTA calificación. Se incrementa cada vez que el servidor acepta un
   * cambio sobre ella.
   *
   * Es deliberadamente por nota y no el `version` global del estado: ese cambia con
   * cualquier escritura de cualquier juez en cualquier ronda, así que usarlo para
   * detectar conflictos produciría falsos positivos constantes.
   *
   * El cliente lo reenvía como `expectedRevision`; si no coincide, el servidor responde
   * 409 en vez de pisar la calificación de otro juez silenciosamente.
   */
  revision?: number;
  /** Revisión que el cliente cree tener al enviar. Solo viaja hacia el servidor. */
  expectedRevision?: number;
  /**
   * El cliente declara que esta escritura RESUELVE un conflicto 409 abierto.
   *
   * El servidor no puede deducirlo: `expectedRevision > 0` es igual en un guardado normal
   * posterior al primero que en una resolución de conflicto, así que inferirlo etiquetaba
   * como "resolvió un conflicto" a cada guardado normal y el registro quedaba inservible.
   * Solo quien ya vio el 409 debe marcarlo.
   */
  resolvesConflict?: boolean;
  /**
   * La mesa de control trasladó esta nota desde otro participante.
   *
   * Viaja con la nota para que la interfaz no atribuya a esta una corrección administrativa
   * que en realidad ocurrió sobre otro participante. El asiento `score_reassigned` de la
   * auditoría es la fuente de verdad; esto es solo contexto para la vista.
   */
  transferredFrom?: {
    dancerId: string;
    dancerName: string;
    movedByUserId: string;
    movedAt: string;
    reason: string;
  };
  /** Estado de sincronización local del dispositivo */
  syncStatus?: 'pending' | 'sending' | 'confirmed' | 'failed_terminal';
  /** Detalle del error de sincronización si la operación fue rechazada o falló */
  syncError?: {
    statusCode?: number;
    message: string;
    isTerminal: boolean;
  };
}

export interface PodiumVote {
  id: string;
  /** Canonical identity for a modern round; omitted only for legacy modality-wide votes. */
  roundId?: string;
  roundKey: string; // categoryId_modalityId
  judgeId: string;
  judgeName: string;
  approved: boolean; // true = Conforme, false = En desacuerdo / A debate
  notes?: string;
  timestamp: string;
}

export interface DebateMessage {
  id: string;
  /** Canonical identity for a modern round; omitted only for legacy modality-wide messages. */
  roundId?: string;
  roundKey: string; // categoryId_modalityId
  userId: string;
  userName: string;
  userRole: UserRole;
  message: string;
  timestamp: string;
  isConvocation?: boolean;
}

export interface JudgeActivePresence {
  judgeId: string;
  judgeName: string;
  dancerId: string;
  dancerName: string;
  categoryId: string;
  modalityId: string;
  roundId?: string;
  timestamp: string;
}

export interface TieResolutionRecord {
  roundId?: string;
  method: 'jury_deliberation' | 'tie_breaker_round';
  participatingJudgeIds: string[];
  resolvedRanking: {
    participantId: string;
    assignedRank: number;
    notes?: string;
  }[];
  justificationNotes: string;
  resolvedAt: string;
  recordedByUserId: string;
}

export interface CompetitionSettings {
  id?: string;
  name?: string;
  /** Escala mínima de calificación configurable por competencia (ej. 5.00 o 6.00) */
  minScore?: number;
  /** Escala máxima de calificación configurable por competencia (ej. 10.00) */
  maxScore?: number;
  /** Límite máximo de penalización configurable por competencia */
  maxPenalty?: number;
  stepIncrements?: number[];
  /** Regla de competencia: indica si la competencia utiliza dorsales numéricos oficiales */
  usesBibNumber?: boolean;
  /** Reglas avanzadas o capacidades de competencia */
  competitionRules?: {
    usesBibNumber?: boolean;
    [key: string]: any;
  };
}

export type ScoreReviewStatus = 'pending' | 'approved' | 'rejected';

export interface ScoreReviewRequest {
  id: string;
  scoreId: string;
  dancerId: string;
  dancerName: string;
  bibNumber?: string;
  categoryId: string;
  categoryName?: string;
  modalityId: string;
  modalityName?: string;
  judgeId: string;
  judgeName: string;
  reason: string;
  createdAt: string;
  status: ScoreReviewStatus;
  resolvedAt?: string;
  resolvedByUserId?: string;
  resolvedByUserName?: string;
  resolutionNotes?: string;
}

export interface AppDatabaseState {
  schemaVersion?: 1 | 2 | 3;
  competitions?: CompetitionProfile[];
  editions?: CompetitionEdition[];
  rulesets?: Ruleset[];
  rulesetVersions?: RulesetVersion[];
  rubrics?: Rubric[];
  penaltyDefinitions?: PenaltyDefinition[];
  rounds?: Round[];
  roundSnapshots?: Record<string, RoundSnapshot>;
  /**
   * Cualificación congelada por ronda (Step 3F, D2/ADR-3F-002).
   * Colección de nivel de RONDA: nunca dentro de `ScoreSubmission`.
   */
  qualifications?: Record<string, QualificationRecord>;
  /**
   * Historial append-only de cualificaciones congeladas por ronda (Step 3F).
   * `qualifications` apunta al registro vigente; este conserva TODOS los
   * anteriores, para que una cadena de reaperturas y republicaciones no destruya
   * ninguna decisión de clasificación previa (AC-09).
   */
  qualificationHistory?: Record<string, QualificationRecord[]>;
  auditLog?: any[];

  competition?: CompetitionSettings;
  users: User[];
  categories: Category[];
  criteria: Criterion[];
  dancers: Dancer[];
  scores: ScoreSubmission[];
  podiumVotes: PodiumVote[];
  debateMessages: DebateMessage[];
  judgeActiveDancers?: Record<string, JudgeActivePresence>;
  dismissedDebateVoteIds?: string[];
  tieResolutions?: Record<string, TieResolutionRecord>;
  scoreReviewRequests?: ScoreReviewRequest[];
  version: number;
}

/**
 * Resuelve una clave de ronda que puede ser un id canónico de Round ("round-..."),
 * un legacyRoundKey ("${catId}_${modId}") o el id de una modalidad ("mod-...").
 * Garantiza total retrocompatibilidad con clientes y rutas legacy.
 *
 * @deprecated Step 3G (ADR-3G-012) — DORMIDO. Sin llamadores en producción: las
 * escrituras resuelven la ronda con `resolveScoringRound` (`src/services/roundScope.ts`).
 * Esta función puede fabricar una ronda sintética con `status: 'open'`; no la uses para
 * decisiones de autoridad.
 */
export function resolveRoundKey(roundKeyOrId: string, state: AppDatabaseState): Round | undefined {
  if (!roundKeyOrId) return undefined;

  // 1. Búsqueda directa por id en state.rounds
  if (state.rounds) {
    const directMatch = state.rounds.find((r) => r.id === roundKeyOrId);
    if (directMatch) return directMatch;

    // 2. Búsqueda por legacyRoundKey
    const legacyKeyMatch = state.rounds.find((r) => r.legacyRoundKey === roundKeyOrId);
    if (legacyKeyMatch) return legacyKeyMatch;

    // 3. Búsqueda por "${categoryId}_${modalityId}" o modalidad directa
    const combinedMatch = state.rounds.find(
      (r) => `${r.categoryId || ''}_${r.modalityId}` === roundKeyOrId || r.modalityId === roundKeyOrId
    );
    if (combinedMatch) return combinedMatch;
  }

  // 4. Fallback sintético sobre categories y modalities si aún no se ha migrado a state.rounds
  if (state.categories) {
    for (const cat of state.categories) {
      if (cat.modalities) {
        for (const mod of cat.modalities) {
          const legacyKey = `${cat.id}_${mod.id}`;
          if (legacyKey === roundKeyOrId || mod.id === roundKeyOrId) {
            return {
              id: `round-${cat.id}-${mod.id}`,
              categoryId: cat.id,
              modalityId: mod.id,
              name: `${cat.name} - ${mod.name}`,
              type: mod.roundType || 'final',
              sequenceOrder: mod.order || 1,
              status: 'open',
              rulesetVersionId: 'ruleset-legacy-v1',
              legacyRoundKey: legacyKey,
              judgePanel: {
                roundId: `round-${cat.id}-${mod.id}`,
                assignedJudgeIds: mod.assignedJudgeIds ? [...mod.assignedJudgeIds] : [],
                quorum: {
                  mode: 'minimum_count',
                  minJudgeCount: mod.assignedJudgeIds ? mod.assignedJudgeIds.length : 1,
                },
              },
            };
          }
        }
      }
    }
  }

  return undefined;
}

/**
 * Obtiene la configuración de escala de puntuación efectiva respetando la jerarquía:
 * RoundSnapshot -> Modalidad -> Categoría -> RulesetVersion -> Competencia -> valor por defecto (5.00 a 10.00).
 */
export function getEffectiveScoringScale(
  modalityId: string | undefined,
  state: AppDatabaseState
): ScoringScaleConfig {
  if (modalityId && state.rounds) {
    const round = state.rounds.find((r) => r.modalityId === modalityId || r.id === modalityId);
    if (round?.snapshot?.scoringScale) {
      return round.snapshot.scoringScale;
    }
  }

  let matchedModality: Modality | undefined;
  let matchedCategory: Category | undefined;
  if (modalityId && state.categories) {
    for (const cat of state.categories) {
      const mod = cat.modalities?.find((m) => m.id === modalityId);
      if (mod) {
        matchedModality = mod;
        matchedCategory = cat;
        break;
      }
    }
  }

  // Resolver reglas de RulesetVersion si existe
  let rulesetScale: ScoringScaleConfig | undefined;
  if (modalityId && state.rounds) {
    const round = state.rounds.find((r) => r.modalityId === modalityId || r.id === modalityId);
    if (round?.rulesetVersionId && state.rulesetVersions) {
      const rv = state.rulesetVersions.find((v) => v.id === round.rulesetVersionId);
      if (rv?.scoringScale) {
        rulesetScale = rv.scoringScale;
      }
    }
  }
  if (!rulesetScale && state.rulesetVersions && state.rulesetVersions.length > 0) {
    const activeRvId = state.editions?.[0]?.activeRulesetVersionId;
    const rv = (activeRvId ? state.rulesetVersions.find((v) => v.id === activeRvId) : undefined) || state.rulesetVersions[0];
    if (rv?.scoringScale) {
      rulesetScale = rv.scoringScale;
    }
  }

  const min = matchedModality?.minScore ?? matchedCategory?.minScore ?? rulesetScale?.minScore ?? state.competition?.minScore ?? 5.0;
  const max = matchedModality?.maxScore ?? matchedCategory?.maxScore ?? rulesetScale?.maxScore ?? state.competition?.maxScore ?? 10.0;
  const steps = rulesetScale?.stepIncrements ?? state.competition?.stepIncrements ?? [0.25, 0.5];
  const precision = rulesetScale?.precisionDecimals ?? 2;

  return {
    minScore: min,
    maxScore: max,
    precisionDecimals: precision,
    stepIncrements: steps,
    defaultScore: min,
  };
}

/**
 * Obtiene el catálogo de faltas reglamentarias efectivo con aislamiento estricto por certamen y versión:
 * Tier 1: RoundSnapshot congelado de la ronda (inmutable)
 * Tier 2: RulesetVersion vinculada a la ronda (resuelve por penaltyDefinitionIds o rulesetVersionId)
 * Tier 3: RulesetVersion activa de la edición de certamen
 * Tier 4: state.penaltyDefinitions existentes
 * Tier 5: INITIAL_PENALTY_DEFINITIONS (semilla de arranque / bases no migradas)
 */
export function getEffectivePenaltyDefinitions(
  state: AppDatabaseState,
  roundIdOrModalityId?: string
): PenaltyDefinition[] {
  let matchedRound: Round | undefined;
  if (roundIdOrModalityId && state.rounds) {
    matchedRound = state.rounds.find(
      (r) => r.id === roundIdOrModalityId || r.modalityId === roundIdOrModalityId || r.legacyRoundKey === roundIdOrModalityId
    );
    if (matchedRound?.snapshot?.penaltyDefinitions) {
      return matchedRound.snapshot.penaltyDefinitions;
    }
  }

  // Tier 1b: Resolver si roundIdOrModalityId coincide directamente con un rulesetVersionId
  if (roundIdOrModalityId && state.rulesetVersions) {
    const directRv = state.rulesetVersions.find((r) => r.id === roundIdOrModalityId);
    if (directRv) {
      if (Array.isArray(directRv.penaltyDefinitionIds)) {
        const definitions = state.penaltyDefinitions || [];
        const penaltyIds = directRv.penaltyDefinitionIds;
        return definitions.filter((p) => penaltyIds.includes(p.id));
      }
      if (state.penaltyDefinitions) {
        return state.penaltyDefinitions.filter((p) => p.rulesetVersionId === directRv.id);
      }
      return [];
    }
  }

  // Tier 2: Resolver a partir del rulesetVersionId de la ronda
  if (matchedRound?.rulesetVersionId && state.rulesetVersions) {
    const rv = state.rulesetVersions.find((r) => r.id === matchedRound!.rulesetVersionId);
    if (rv) {
      if (Array.isArray(rv.penaltyDefinitionIds)) {
        // Si el reglamento declara explícitamente una lista (incluso vacía []), se respeta estrictamente sin fugas
        const definitions = state.penaltyDefinitions || [];
        const penaltyIds = rv.penaltyDefinitionIds;
        return definitions.filter((p) => penaltyIds.includes(p.id));
      }
      if (state.penaltyDefinitions) {
        return state.penaltyDefinitions.filter((p) => p.rulesetVersionId === rv.id);
      }
      return [];
    }
  }

  // Tier 3: Resolver a partir de la edición activa
  const activeEdition = state.editions?.[0];
  if (activeEdition?.activeRulesetVersionId && state.rulesetVersions) {
    const rv = state.rulesetVersions.find((r) => r.id === activeEdition.activeRulesetVersionId);
    if (rv) {
      if (Array.isArray(rv.penaltyDefinitionIds)) {
        const definitions = state.penaltyDefinitions || [];
        const penaltyIds = rv.penaltyDefinitionIds;
        return definitions.filter((p) => penaltyIds.includes(p.id));
      }
      if (state.penaltyDefinitions) {
        return state.penaltyDefinitions.filter((p) => p.rulesetVersionId === rv.id);
      }
      return [];
    }
  }

  // Tier 4: Catálogo general en state.penaltyDefinitions si existe
  if (state.penaltyDefinitions && state.penaltyDefinitions.length > 0) {
    return state.penaltyDefinitions;
  }

  // Tier 5: Semilla por defecto EXCLUSIVAMENTE para certámenes v1 no migrados (sin versiones de reglamento)
  if (!state.rulesetVersions || state.rulesetVersions.length === 0) {
    return INITIAL_PENALTY_DEFINITIONS;
  }

  return [];
}

/**
 * Construye la regla de corte de cualificación (Step 3F, D2/D3).
 *
 * - `qualifyingSlots` es el MÁXIMO de participantes que avanzan.
 * - Una ronda sin `qualifyingSlots` configurado NO tiene cualificación: la regla
 *   queda marcada como `configured: false` y no se inventa un avance.
 * - El empate en la frontera expande a todos los empatados; no hay criterio
 *   secundario (D3) y la deliberación humana sigue siendo autoritativa.
 */
export function buildQualificationRule(qualifyingSlots?: number): QualificationRule {
  const configured =
    typeof qualifyingSlots === 'number' &&
    Number.isInteger(qualifyingSlots) &&
    qualifyingSlots >= 0;
  return {
    mode: 'cut_line_tie_expansion',
    configured,
    maxQualifiers: configured ? (qualifyingSlots as number) : 0,
    cutLineTie: 'all_tied_qualify',
    absentPolicy: 'excluded_from_candidates',
    version: 1,
  };
}

/**
 * Captura un snapshot inmutable de configuración congelada para una ronda.
 * Realiza clonado profundo de escala de calificación, faltas reglamentarias,
 * rúbrica de criterios y panel de jueces asignado para garantizar total aislamiento
 * frente a mutaciones futuras del certamen o reglamento.
 *
 * Step 3F (D5): el congelado incluye además identidad de la ronda, `roundType`,
 * `qualifyingSlots`, `additionalMedalists`, metadatos y la REGLA de corte de
 * cualificación, de modo que el resultado histórico sea reproducible sin
 * consultar configuración viva.
 */
export function createRoundSnapshot(
  roundOrState: Round | AppDatabaseState,
  stateOrRound: AppDatabaseState | Round
): RoundSnapshot {
  const isFirstRound = roundOrState && typeof roundOrState === 'object' && 'modalityId' in roundOrState;
  const round: Round = (isFirstRound ? roundOrState : stateOrRound) as Round;
  const state: AppDatabaseState = (isFirstRound ? stateOrRound : roundOrState) as AppDatabaseState;
  const scoringScale = getEffectiveScoringScale(round.modalityId, state);
  const penaltyDefinitions = getEffectivePenaltyDefinitions(state, round.id || round.modalityId);

  const rulesetVersion = state.rulesetVersions?.find((rv) => rv.id === round.rulesetVersionId);

  let rubric: Rubric | undefined;
  let rubricSource: 'ruleset' | 'synthetic' = 'ruleset';
  if (rulesetVersion?.rubricId && state.rubrics) {
    rubric = state.rubrics.find((r) => r.id === rulesetVersion.rubricId);
  }
  if (!rubric && state.rubrics && state.rubrics.length > 0) {
    /*
     * Step 3G (WS-H, ADR-3G-011): la rúbrica SOLO puede venir del reglamento de
     * la ronda. Antes, si nada resolvía, se adoptaba `state.rubrics[0]` —la
     * rúbrica de otro reglamento— y el snapshot quedaba congelado con una
     * configuración ajena e irreproducible. Ahora se sintetiza una declarada.
     */
    rubric = state.rubrics.find((r) => r.rulesetVersionId === round.rulesetVersionId);
  }
  if (!rubric) {
    rubricSource = 'synthetic';
    const criteriaList = Array.isArray(state.criteria) ? state.criteria : [];
    rubric = {
      id: `rubric-snapshot-${round.id}`,
      rulesetVersionId: round.rulesetVersionId || DEFAULT_LEGACY_RULESET_VERSION_ID,
      name: 'Rúbrica de Ronda',
      version: 1,
      isLocked: true,
      criteria: criteriaList.map((c, idx) => ({
        id: c.id,
        rubricId: `rubric-snapshot-${round.id}`,
        name: c.name,
        description: c.name,
        weight: 1.0,
        scaleMin: scoringScale.minScore,
        scaleMax: scoringScale.maxScore,
        stepIncrements: scoringScale.stepIncrements,
        order: c.order ?? idx + 1,
        active: c.active !== false,
      })),
      criteriaAggregation: 'arithmetic_mean',
      judgePanelAggregation: 'arithmetic_mean',
      scorePrecisionDecimals: scoringScale.precisionDecimals,
      penaltyDeductionMethod: 'per_judge',
      penaltyAuthorization: {
        policy: 'judge_and_admin',
        authorizedRoles: ['judge', 'admin', 'superadmin'],
      },
    };
  }

  const snapshot: RoundSnapshot = {
    roundId: round.id,
    capturedAt: new Date().toISOString(),
    rulesetVersionId: round.rulesetVersionId || DEFAULT_LEGACY_RULESET_VERSION_ID,
    rulesetVersionName: rulesetVersion?.name,
    /*
     * Step 3G (WS-H): procedencia de la rúbrica congelada. `synthetic` significa
     * que el reglamento no resolvía una rúbrica propia y se sintetizó una: nunca
     * se adoptó la de otro reglamento.
     */
    rubricSource,
    scoringScale: JSON.parse(JSON.stringify(scoringScale)),
    penaltyDefinitions: JSON.parse(JSON.stringify(penaltyDefinitions)),
    rubric: JSON.parse(JSON.stringify(rubric)),
    judgePanel: round.judgePanel
      ? JSON.parse(JSON.stringify(round.judgePanel))
      : { roundId: round.id, assignedJudgeIds: [], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
    /* Step 3F (D5): identidad y configuración de resultados congeladas. */
    roundType: round.type,
    roundName: round.name,
    qualifyingSlots: round.qualifyingSlots,
    additionalMedalists: resolveAdditionalMedalists(round, state),
    metadata: JSON.parse(JSON.stringify(round.metadata || {})),
    qualificationRule: buildQualificationRule(round.qualifyingSlots),
  };

  return snapshot;
}

/**
 * Medallistas adicionales efectivos de la ronda (Step 3F, D5).
 * Misma jerarquía que consume el motor canónico de resultados:
 * modalidad → categoría → 0.
 */
export function resolveAdditionalMedalists(round: Round, state: AppDatabaseState): number {
  const categories = state.categories || [];
  for (const category of categories) {
    const modality = (category.modalities || []).find((m) => m.id === round.modalityId);
    if (!modality) continue;
    return modality.additionalMedalists ?? category.additionalMedalists ?? 0;
  }
  return 0;
}

/**
 * Obtiene el valor mínimo de calificación efectivo respetando la jerarquía:
 * Modalidad -> Categoría -> Competencia -> valor por defecto (5.00).
 */
export function getEffectiveMinScore(
  stateOrCompetition?: { minScore?: number; competition?: { minScore?: number } } | null,
  category?: { minScore?: number } | null,
  modality?: { minScore?: number } | null
): number {
  if (modality?.minScore !== undefined && Number.isFinite(modality.minScore)) {
    return modality.minScore;
  }
  if (category?.minScore !== undefined && Number.isFinite(category.minScore)) {
    return category.minScore;
  }
  if (stateOrCompetition?.competition?.minScore !== undefined && Number.isFinite(stateOrCompetition.competition.minScore)) {
    return stateOrCompetition.competition.minScore;
  }
  if (stateOrCompetition?.minScore !== undefined && Number.isFinite(stateOrCompetition.minScore)) {
    return stateOrCompetition.minScore;
  }
  return 5.0;
}

/**
 * Obtiene el valor máximo de calificación efectivo respetando la jerarquía:
 * Modalidad -> Categoría -> Competencia -> valor por defecto (10.00).
 */
export function getEffectiveMaxScore(
  stateOrCompetition?: { maxScore?: number; competition?: { maxScore?: number } } | null,
  category?: { maxScore?: number } | null,
  modality?: { maxScore?: number } | null
): number {
  if (modality?.maxScore !== undefined && Number.isFinite(modality.maxScore)) {
    return modality.maxScore;
  }
  if (category?.maxScore !== undefined && Number.isFinite(category.maxScore)) {
    return category.maxScore;
  }
  if (stateOrCompetition?.competition?.maxScore !== undefined && Number.isFinite(stateOrCompetition.competition.maxScore)) {
    return stateOrCompetition.competition.maxScore;
  }
  if (stateOrCompetition?.maxScore !== undefined && Number.isFinite(stateOrCompetition.maxScore)) {
    return stateOrCompetition.maxScore;
  }
  return 10.0;
}

/**
 * Determina si el uso de dorsales está activo para la competencia, categoría o modalidad dada.
 *
 * Jerarquía de resolución configurable (AGENTS.md):
 * 1. Modality.usesBibNumber (si está definido explícitamente como booleano)
 * 2. Category.usesBibNumber (si está definido explícitamente como booleano)
 * 3. CompetitionSettings.usesBibNumber (si está definido explícitamente como booleano)
 * 4. Por defecto: true (compatibilidad hacia atrás con certámenes que utilizan dorsal)
 */
export function isBibNumberEnabled(
  stateOrCompetition?: any | null,
  category?: { usesBibNumber?: boolean } | null,
  modality?: { usesBibNumber?: boolean } | null
): boolean {
  if (modality && typeof modality.usesBibNumber === 'boolean') {
    return modality.usesBibNumber;
  }
  if (category && typeof category.usesBibNumber === 'boolean') {
    return category.usesBibNumber;
  }

  const comp =
    stateOrCompetition && 'competition' in stateOrCompetition && stateOrCompetition.competition
      ? stateOrCompetition.competition
      : stateOrCompetition;

  if (comp) {
    if (comp.competitionRules && typeof comp.competitionRules.usesBibNumber === 'boolean') {
      return comp.competitionRules.usesBibNumber;
    }
    if (typeof comp.usesBibNumber === 'boolean') {
      return comp.usesBibNumber;
    }
  }

  return true;
}

export const MIN_PENALTY = 0.3;

/**
 * Valida si un número tiene a lo sumo dos decimales reales.
 */
export function hasMaxTwoDecimals(num: number): boolean {
  if (typeof num !== 'number' || !Number.isFinite(num)) return false;
  const rounded = Math.round(num * 100) / 100;
  return Math.abs(num - rounded) < 1e-9;
}

/**
 * Valida la configuración de límite máximo de penalización (maxPenalty).
 * - undefined o null: válido (hereda del nivel superior).
 * - 0.00: válido (deshabilita penalizaciones positivas).
 * - >= 0.30: válido (permite penalizaciones desde 0.30 hasta el límite).
 * - > 0 y < 0.30: inválido (la penalización mínima reglamentaria es 0.30).
 * - Negativos o más de 2 decimales: inválidos.
 */
export function validateMaxPenaltyConfig(
  val: number | null | undefined,
  minAllowed: number = MIN_PENALTY
): { valid: boolean; error?: string } {
  if (val === undefined || val === null) {
    return { valid: true };
  }
  if (typeof val !== 'number' || isNaN(val) || !Number.isFinite(val)) {
    return { valid: false, error: 'El límite máximo de penalización debe ser un número finito.' };
  }
  if (val < 0) {
    return { valid: false, error: 'El límite máximo de penalización no puede ser negativo.' };
  }
  if (!hasMaxTwoDecimals(val)) {
    return { valid: false, error: 'El límite máximo de penalización no puede tener más de dos decimales.' };
  }
  if (val > 0 && minAllowed > 0 && val < minAllowed) {
    return {
      valid: false,
      error: `El límite máximo de penalización debe ser 0.00 (deshabilitado) o al menos ${minAllowed.toFixed(2)} (penalización mínima).`,
    };
  }
  return { valid: true };
}

/**
 * Obtiene el valor máximo de penalización efectivo respetando la jerarquía:
 * Modalidad -> Categoría -> Competencia -> valor por defecto documentado (3.00).
 * Los valores válidos son >= 0.00 con máximo 2 decimales.
 */
export function getEffectiveMaxPenalty(
  stateOrCompetition?: { maxPenalty?: number | null; competition?: { maxPenalty?: number | null } } | null,
  category?: { maxPenalty?: number | null } | null,
  modality?: { maxPenalty?: number | null } | null
): number {
  if (
    modality?.maxPenalty !== undefined &&
    modality.maxPenalty !== null &&
    Number.isFinite(modality.maxPenalty) &&
    modality.maxPenalty >= 0
  ) {
    return Math.round(modality.maxPenalty * 100) / 100;
  }
  if (
    category?.maxPenalty !== undefined &&
    category.maxPenalty !== null &&
    Number.isFinite(category.maxPenalty) &&
    category.maxPenalty >= 0
  ) {
    return Math.round(category.maxPenalty * 100) / 100;
  }
  if (
    stateOrCompetition?.competition?.maxPenalty !== undefined &&
    stateOrCompetition.competition.maxPenalty !== null &&
    Number.isFinite(stateOrCompetition.competition.maxPenalty) &&
    stateOrCompetition.competition.maxPenalty >= 0
  ) {
    return Math.round(stateOrCompetition.competition.maxPenalty * 100) / 100;
  }
  if (
    stateOrCompetition?.maxPenalty !== undefined &&
    stateOrCompetition.maxPenalty !== null &&
    Number.isFinite(stateOrCompetition.maxPenalty) &&
    stateOrCompetition.maxPenalty >= 0
  ) {
    return Math.round(stateOrCompetition.maxPenalty * 100) / 100;
  }
  return 3.0;
}

/**
 * Determina si un participante tiene una ausencia oficial confirmada.
 * Regla de negocio:
 * - El reporte individual de inasistencia de un juez es solo una observación y NO confirma la ausencia oficial.
 * - Una ausencia oficial requiere la acción explícita y autorizada (officialAbsence.confirmed = true).
 * - Para compatibilidad con bases históricas sin el nuevo campo, respeta dancer.didNotShow si no existe officialAbsence.
 */
export function isDancerOfficiallyAbsent(dancer?: {
  didNotShow?: boolean;
  officialAbsence?: { confirmed?: boolean };
} | null): boolean {
  if (!dancer) return false;
  if (dancer.officialAbsence?.confirmed !== undefined) {
    return Boolean(dancer.officialAbsence.confirmed);
  }
  return Boolean(dancer.didNotShow);
}

export interface DancerResult {
  dancer: Dancer;
  categoryName: string;
  modalityName: string;
  judgeCount: number;
  judgeScores: {
    judgeId: string;
    judgeName: string;
    criteriaTotal: number;
    penalty: number;
    penaltyReason?: string;
    netScore: number;
    didNotShow?: boolean;
  }[];
  totalAccumulated: number; // Sum of all judges criteria
  totalPenalties: number;   // Sum of deductions
  finalNetScore: number;    // Net total score
  rank: number;
  isPodium: boolean;        // 1st, 2nd, 3rd
  isRecognition: boolean;   // 4th to 10th
  isTied?: boolean;
  didNotShow?: boolean;     // Artista o Grupo no se presentó
}

export const INITIAL_PENALTY_DEFINITIONS: PenaltyDefinition[] = [
  {
    id: 'pen-def-time',
    rulesetVersionId: DEFAULT_LEGACY_RULESET_VERSION_ID,
    code: 'TIME_OVERFLOW',
    name: 'Exceso de tiempo',
    description: 'Supera el límite de tiempo de pista establecido',
    deduction: 0.3,
    isQuickAction: true,
    displayOrder: 1,
    active: true,
  },
  {
    id: 'pen-def-fall-minor',
    rulesetVersionId: DEFAULT_LEGACY_RULESET_VERSION_ID,
    code: 'FALL_MINOR',
    name: 'Caída Leve',
    description: 'Pérdida de equilibrio con apoyo de manos o rodillas',
    deduction: 0.5,
    isQuickAction: true,
    displayOrder: 2,
    active: true,
  },
  {
    id: 'pen-def-fall-major',
    rulesetVersionId: DEFAULT_LEGACY_RULESET_VERSION_ID,
    code: 'FALL_MAJOR',
    name: 'Caída Grave',
    description: 'Caída completa de uno o ambos bailarines',
    deduction: 1.0,
    isQuickAction: true,
    displayOrder: 3,
    active: true,
  },
  {
    id: 'pen-def-costume',
    rulesetVersionId: DEFAULT_LEGACY_RULESET_VERSION_ID,
    code: 'COSTUME_FAIL',
    name: 'Vestuario / Caída de accesorio',
    description: 'Pérdida o desprendimiento de prendas o accesorios en tarima',
    deduction: 1.5,
    isQuickAction: true,
    displayOrder: 4,
    active: true,
  },
  {
    id: 'pen-def-acro-unauth',
    rulesetVersionId: DEFAULT_LEGACY_RULESET_VERSION_ID,
    code: 'UNAUTHORIZED_ACRO',
    name: 'Acrobacia No Permitida',
    description: 'Ejecución de elemento acrobático prohibido en la modalidad',
    deduction: 2.0,
    isQuickAction: true,
    displayOrder: 5,
    active: true,
  },
  {
    id: 'pen-def-conduct',
    rulesetVersionId: DEFAULT_LEGACY_RULESET_VERSION_ID,
    code: 'UNSPORTSMANLIKE',
    name: 'Falta Disciplinaria',
    description: 'Conducta antideportiva o desacato a la mesa técnica',
    deduction: 3.0,
    isQuickAction: true,
    displayOrder: 6,
    active: true,
  },
];

export const INITIAL_CRITERIA: Criterion[] = [
  { id: 'crit-1', name: 'Técnica y Ejecución', order: 1, active: true },
  { id: 'crit-2', name: 'Musicalidad y Ritmo', order: 2, active: true },
  { id: 'crit-3', name: 'Coreografía y Composición', order: 3, active: true },
  { id: 'crit-4', name: 'Expresión Escénica y Proyección', order: 4, active: true },
  { id: 'crit-5', name: 'Sincronización y Alineación', order: 5, active: true },
  { id: 'crit-6', name: 'Dificultad y Variedad de Pasos', order: 6, active: true },
  { id: 'crit-7', name: 'Creatividad y Originalidad', order: 7, active: true },
  { id: 'crit-8', name: 'Uso del Espacio Escénico', order: 8, active: true },
  { id: 'crit-9', name: 'Vestuario y Estética Visual', order: 9, active: true },
  { id: 'crit-10', name: 'Impacto General y Carisma', order: 10, active: true },
];

export const INITIAL_USERS: User[] = [
  { id: 'usr-admin', username: 'admin', name: 'Administrador de Torneo', role: 'admin' },
  { id: 'usr-superadmin', username: 'superadmin', name: 'Super Administrador', role: 'superadmin' },
  { id: 'usr-juez-1', username: 'juez1', name: 'Juez 1 - Técnica', role: 'judge', judgeIndex: 1 },
  { id: 'usr-juez-2', username: 'juez2', name: 'Juez 2 - Musicalidad', role: 'judge', judgeIndex: 2 },
  { id: 'usr-juez-3', username: 'juez3', name: 'Juez 3 - Interpretación', role: 'judge', judgeIndex: 3 },
  { id: 'usr-juez-4', username: 'juez4', name: 'Juez 4 - Coreografía', role: 'judge', judgeIndex: 4 },
  { id: 'usr-juez-5', username: 'juez5', name: 'Juez 5 - Dificultad', role: 'judge', judgeIndex: 5 },
  { id: 'usr-juez-6', username: 'juez6', name: 'Juez 6 - Creatividad', role: 'judge', judgeIndex: 6 },
  { id: 'usr-juez-7', username: 'juez7', name: 'Juez 7 - Sincronismo', role: 'judge', judgeIndex: 7 },
  { id: 'usr-juez-8', username: 'juez8', name: 'Juez 8 - Puesta en Escena', role: 'judge', judgeIndex: 8 },
  { id: 'usr-juez-9', username: 'juez9', name: 'Juez 9 - Estilo', role: 'judge', judgeIndex: 9 },
  { id: 'usr-juez-10', username: 'juez10', name: 'Juez 10 - Expresión', role: 'judge', judgeIndex: 10 },
];

export const INITIAL_CATEGORIES: Category[] = [
  {
    id: 'cat-urbano',
    name: 'Danza Urbana / Hip Hop',
    order: 1,
    modalities: [
      { id: 'mod-urb-1', categoryId: 'cat-urbano', name: 'Solista Femenino', order: 1 },
      { id: 'mod-urb-2', categoryId: 'cat-urbano', name: 'Solista Masculino', order: 2 },
      { id: 'mod-urb-3', categoryId: 'cat-urbano', name: 'Dúo / Pareja', order: 3 },
      { id: 'mod-urb-4', categoryId: 'cat-urbano', name: 'Trío', order: 4 },
      { id: 'mod-urb-5', categoryId: 'cat-urbano', name: 'Grupo Pequeño (4 a 9)', order: 5 },
      { id: 'mod-urb-6', categoryId: 'cat-urbano', name: 'Mega Crew (10+)', order: 6 },
    ],
  },
  {
    id: 'cat-salsa',
    name: 'Salsa & Ritmos Latinos',
    order: 2,
    modalities: [
      { id: 'mod-sal-1', categoryId: 'cat-salsa', name: 'Solista Shines Femenino', order: 1 },
      { id: 'mod-sal-2', categoryId: 'cat-salsa', name: 'Solista Shines Masculino', order: 2 },
      { id: 'mod-sal-3', categoryId: 'cat-salsa', name: 'Pareja On1 / On2', order: 3 },
      { id: 'mod-sal-4', categoryId: 'cat-salsa', name: 'Pareja Cabaret', order: 4 },
      { id: 'mod-sal-5', categoryId: 'cat-salsa', name: 'Grupo Pequeño Salsa', order: 5 },
      { id: 'mod-sal-6', categoryId: 'cat-salsa', name: 'Rueda de Casino', order: 6 },
    ],
  },
  {
    id: 'cat-contemp',
    name: 'Danza Contemporánea / Moderna',
    order: 3,
    modalities: [
      { id: 'mod-con-1', categoryId: 'cat-contemp', name: 'Solista Contemporáneo', order: 1 },
      { id: 'mod-con-2', categoryId: 'cat-contemp', name: 'Dúo Contemporáneo', order: 2 },
      { id: 'mod-con-3', categoryId: 'cat-contemp', name: 'Trío Contemporáneo', order: 3 },
      { id: 'mod-con-4', categoryId: 'cat-contemp', name: 'Ensamble / Compañía', order: 4 },
    ],
  },
  {
    id: 'cat-ballet',
    name: 'Ballet Clásico & Neoclásico',
    order: 4,
    modalities: [
      { id: 'mod-bal-1', categoryId: 'cat-ballet', name: 'Variación Solista', order: 1 },
      { id: 'mod-bal-2', categoryId: 'cat-ballet', name: 'Pas de Deux', order: 2 },
      { id: 'mod-bal-3', categoryId: 'cat-ballet', name: 'Corps de Ballet', order: 3 },
    ],
  },
  {
    id: 'cat-jazz',
    name: 'Jazz Dance & Lyrical',
    order: 5,
    modalities: [
      { id: 'mod-jaz-1', categoryId: 'cat-jazz', name: 'Solista Jazz', order: 1 },
      { id: 'mod-jaz-2', categoryId: 'cat-jazz', name: 'Dúo / Pareja Jazz', order: 2 },
      { id: 'mod-jaz-3', categoryId: 'cat-jazz', name: 'Grupo Jazz', order: 3 },
    ],
  },
  {
    id: 'cat-folclore',
    name: 'Folclore & Tradicional',
    order: 6,
    modalities: [
      { id: 'mod-fol-1', categoryId: 'cat-folclore', name: 'Solista Tradicional', order: 1 },
      { id: 'mod-fol-2', categoryId: 'cat-folclore', name: 'Pareja Folclórica', order: 2 },
      { id: 'mod-fol-3', categoryId: 'cat-folclore', name: 'Cuadro Folclórico', order: 3 },
    ],
  },
];

export const INITIAL_DANCERS: Dancer[] = [
  { id: 'dan-1', bibNumber: '101', name: 'Camila Restrepo', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Urban Flow Academy' },
  { id: 'dan-2', bibNumber: '102', name: 'Valentina Mendoza', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Step Up Studio' },
  { id: 'dan-3', bibNumber: '103', name: 'Lucía Fernández', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Elite Dance Company' },
  { id: 'dan-4', bibNumber: '104', name: 'Sofía Martínez', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Groove Nation' },
  { id: 'dan-5', bibNumber: '105', name: 'Isabella Gómez', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Beat Breakers' },
  { id: 'dan-6', bibNumber: '106', name: 'Mariana Duarte', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Kinetics Dance' },
  { id: 'dan-7', bibNumber: '107', name: 'Gabriela Silva', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Rhythm Lab' },
  { id: 'dan-8', bibNumber: '108', name: 'Natalia Torres', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Street Royalty' },
  { id: 'dan-9', bibNumber: '109', name: 'Daniela Ospina', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Vibe Dance Studio' },
  { id: 'dan-10', bibNumber: '110', name: 'Carolina Vega', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Movimiento Urbano' },
  { id: 'dan-11', bibNumber: '111', name: 'Andrea Ramírez', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Nova Crew' },
  { id: 'dan-12', bibNumber: '201', name: 'Carlos & Elena', categoryId: 'cat-salsa', modalityId: 'mod-sal-3', studioOrCountry: 'Sabor Latino' },
  { id: 'dan-13', bibNumber: '202', name: 'Mateo & Juliana', categoryId: 'cat-salsa', modalityId: 'mod-sal-3', studioOrCountry: 'Cali Rumba Dance' },
  { id: 'dan-14', bibNumber: '203', name: 'Andrés & Paulina', categoryId: 'cat-salsa', modalityId: 'mod-sal-3', studioOrCountry: 'Azúcar Compañía' },
];
