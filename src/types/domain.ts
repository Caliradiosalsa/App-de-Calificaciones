/**
 * Modelo de Dominio Configurable para Competencias de Baile y Artes Escénicas.
 *
 * @remarks
 * CONTRATO DE DOMINIO REVISABLE (Etapa 1 del Roadmap).
 *
 * Principios de diseño:
 * 1. Multicompetencia y multiedición aisladas.
 * 2. Taxonomía organizativa agnóstica: Categoría, Subcategoría y Modalidad son divisiones
 *    configurables por cada organización (no se impone que Categoría signifique 'ritmo'
 *    ni que Subcategoría signifique 'edad o nivel').
 * 3. Tipos de participante configurables por competencia (solista, pareja, grupo, crew, etc.),
 *    sin restringirse a una lista fija universal.
 * 4. Paneles de jueces y quórum configurados independientemente por ronda, distinguiendo
 *    cantidad mínima absoluta de porcentaje del panel.
 * 5. Evaluación integral: todos los jueces asignados a una ronda califican a cada participante
 *    con todos los criterios de la ronda (no hay división de jueces por criterio).
 * 6. Cobertura y quórum calculados estrictamente contra el panel asignado a cada ronda.
 * 7. Separación formal entre la agregación de criterios (evaluación de un juez) y la agregación
 *    del panel de jueces (resultado del participante en la ronda).
 * 8. Precisión de hasta dos decimales como requisito del sistema, sin predeterminar
 *    fórmulas oficiales mientras estén pendientes de aprobación.
 * 9. Autorización explícita y auditable del rol especializado para registrar penalizaciones
 *    (juez de faltas / veedor reglamentario).
 * 10. Separación formal entre el reporte individual de ausencia del juez (didNotShowReported)
 *     y la confirmación oficial de ausencia por la mesa técnica (confirmedAbsent).
 * 11. Descarte visual de alertas asociado individualmente al usuario que lo ejecutó,
 *     estrictamente desacoplado del registro formal del voto de deliberación (approved).
 * 12. Auditoría y trazabilidad integral de eventos técnicos y extraordinarios.
 * 13. REGLA INVIOLABLE: El sistema jamás resuelve un empate ni elige un ganador por sí solo.
 *     Solo detecta y notifica empates a dos decimales, y registra la decisión humana adoptada
 *     por los jueces según lo observado en tarima (por deliberación o presentación de desempate en vivo).
 */

// ============================================================================
// 1. ORGANIZACIÓN, EDICIONES Y USUARIOS
// ============================================================================

export type DomainUserRole =
  | 'judge'            // Jurado calificador de criterios
  | 'penalty_judge'    // Rol especializado autorizado para registrar penalizaciones y faltas
  | 'admin'            // Administrador de competencia / mesa de control
  | 'superadmin';      // Superadministrador del sistema

export interface DomainUser {
  id: string;
  username: string;
  name: string;
  role: DomainUserRole;
  editionIds?: string[];
  judgeIndex?: number;
  active?: boolean;
  status?: 'active' | 'inactive';
}

export type CompetitionStatus = 'active' | 'inactive' | 'archived';

export interface CompetitionProfile {
  id: string;
  name: string;
  slug: string;
  description?: string;
  country: string;
  city: string;
  status?: CompetitionStatus;
  activeEditionId?: string;
  createdAt: string;
  updatedAt: string;
}

export type Competition = CompetitionProfile;

export type EditionStatus = 'draft' | 'registration' | 'in_progress' | 'completed' | 'archived';

/**
 * Formato o tipo de participante configurable a nivel de competencia o edición.
 * Permite que cada certamen defina sus propios tipos (ej. "Solista", "Pareja", "Grupo Pequeño",
 * "Mega Crew", "Compañía Élite", "Rueda de Casino", etc.) sin listas fijas codificadas.
 */
export interface ConfigurableParticipantType {
  id: string;
  code: string; // Ej: "solo", "couple", "trio", "small_group", "megacrew", "custom"
  name: string; // Ej: "Solista", "Pareja Shines", "Grupo Élite"
  minMembers: number;
  maxMembers?: number;
  description?: string;
}

export interface CompetitionEdition {
  id: string;
  competitionId: string;
  name: string; // Ej: "Festival Mundial 2026 - Edición 21"
  year: number;
  startDate: string;
  endDate: string;
  status: EditionStatus;
  activeRulesetVersionId?: string;
  /** Catálogo de tipos de participantes configurados para esta edición */
  participantTypes?: ConfigurableParticipantType[];
  // Parámetros numéricos por defecto de la edición (configurables por la organización)
  defaultScaleMin?: number; // Ej: 5.00, 1.00, 0 (pendiente de definición oficial)
  defaultScaleMax?: number; // Ej: 10.00, 100.00 (pendiente de definición oficial)
  defaultIncrementSteps?: number[]; // Ej: [0.25, 0.50]
  /** Cantidad de medallistas adicionales más allá del podio de 3 puestos (entre 0 y 10) */
  additionalMedalists?: number;
  /** Regla de competencia: indica si los participantes utilizan dorsal/número oficial (en Salsa normalmente no se usa) */
  usesBibNumber?: boolean;
  metadata?: Record<string, unknown>;
}

// ============================================================================
// 1.1 REGLAMENTOS VERSIONADOS Y POLÍTICAS DE PENALIZACIÓN
// ============================================================================

export type RulesetStatus = 'active' | 'inactive' | 'archived';

export interface Ruleset {
  id: string;
  competitionId: string;
  name: string;
  description?: string;
  status?: RulesetStatus;
  activeVersionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScoringScaleConfig {
  minScore: number;
  maxScore: number;
  precisionDecimals: number; // Por defecto 2 decimales
  stepIncrements: number[]; // Ej: [0.25, 0.50]
  defaultScore?: number;
}

export interface PenaltyPolicyConfig {
  minPenalty?: number; // Ej: 0.01 o 0.10 (piso dinámico)
  maxPenalty?: number; // Límite superior de deducción
  signConvention: 'deduction_positive'; // Convención canónica: valor positivo restado del total de criterios
  deductionMethod: PenaltyDeductionMethod;
  authorizationPolicy?: PenaltyApplicationPolicy;
  authorizedRoles?: DomainUserRole[];
}

export interface PenaltyDefinition {
  id: string;
  rulesetVersionId: string; // Vínculo canónico obligatorio al reglamento: RulesetVersion -> PenaltyDefinition
  competitionId?: string; // Opcional por compatibilidad organizacional
  code: string; // Ej: "FALL", "TIME_OVERFLOW", "COSTUME_FAIL"
  name: string; // Nombre visible en interfaz y exportes
  description?: string;
  deduction: number; // Magnitud positiva que se resta del subtotal
  isQuickAction: boolean; // Si aparece como botón rápido en ScoringSheet
  quickApply?: boolean; // Alias interoperable con isQuickAction
  displayOrder: number;
  active: boolean; // Soft-delete / deshabilitación
  status?: 'draft' | 'active' | 'deactivated' | 'archived';
  metadata?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

export type RulesetVersionStatus = 'draft' | 'active' | 'locked' | 'archived';

export interface RulesetVersion {
  id: string;
  rulesetId: string;
  versionNumber: number;
  name: string;
  description?: string;
  status?: RulesetVersionStatus;
  isLocked: boolean; // Congelado una vez en uso por una ronda activa
  scoringScale: ScoringScaleConfig;
  penaltyPolicy: PenaltyPolicyConfig;
  rubricId?: string;
  penaltyDefinitionIds?: string[];
  createdAt: string;
  lockedAt?: string;
  archivedAt?: string;
}

// ============================================================================
// 2. DIVISIONES ORGANIZATIVAS FLEXIBLES (Agnósticas a la taxonomía)
// ============================================================================

/**
 * Segundo nivel de división organizativa (opcional).
 * La organización define su semántica (ej. división de edad, nivel de trayectoria, liga, etc.).
 */
export interface Subcategory {
  id: string;
  categoryId: string;
  name: string; // Etiqueta libre configurada por la organización
  order: number;
  metadata?: Record<string, unknown>;
}

/**
 * Tercer nivel organizativo / formato de presentación.
 * Configura los parámetros de conformación del grupo y tiempos de pista.
 */
export interface Modality {
  /** Step 3G, ADR-3G-016: ámbito premiado DERIVADO (solo perfil de juez). */
  medalScope?: { lastAwardedRank: number };
  id: string;
  categoryId: string;
  subcategoryId?: string; // Opcional si la modalidad aplica a una subcategoría específica
  name: string; // Ej: "Solista", "Pareja Cabaret", "Grupo Pequeño", "Mega Crew"
  order: number;
  /** Tipo de ronda ('preliminary' | 'semifinal' | 'final'). Si no está configurado, no se asume ronda final. */
  roundType?: RoundType;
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
  participantTypeCode?: string; // Vinculación opcional al tipo de participante configurado
  minParticipants?: number;
  maxParticipants?: number;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  metadata?: Record<string, unknown>;
}

/**
 * Primer nivel de división organizativa.
 * La organización define su semántica (ej. estilo, ritmo, división principal, etc.).
 */
export interface Category {
  /** Step 3G, ADR-3G-016: ámbito premiado DERIVADO (solo perfil de juez). */
  medalScope?: { lastAwardedRank: number };
  id: string;
  editionId?: string;
  name: string; // Etiqueta libre configurada por la organización
  order: number;
  modalities: Modality[];
  subcategories?: Subcategory[];
  /** Cantidad de medallistas adicionales configurados para esta categoría (0 a 10) */
  additionalMedalists?: number;
  /** Escala mínima de calificación configurable para la categoría */
  minScore?: number;
  /** Escala máxima de calificación configurable para la categoría */
  maxScore?: number;
  /** Límite máximo de penalización configurable para la categoría (override opcional) */
  maxPenalty?: number;
  /** Regla de competencia: indica si la categoría utiliza dorsal */
  usesBibNumber?: boolean;
  metadata?: Record<string, unknown>;
}

// ============================================================================
// 3. RONDAS, PANELES DE JUECES Y QUÓRUM
// ============================================================================

export type RoundType = 'preliminary' | 'quarterfinal' | 'semifinal' | 'final' | 'tie_breaker';

export type RoundStatus =
  | 'draft'          // Configuración inicial
  | 'ready'          // Programada y lista para iniciar
  | 'open'           // Participantes en tarima
  | 'scoring'        // Calificaciones en proceso de captura
  | 'deliberating'   // Empate detectado o deliberación de podio activa
  | 'closed'         // Evaluaciones cerradas, quórum alcanzado
  | 'published';     // Resultados oficiales visibles

/**
 * Modo de validación del quórum de una ronda.
 */
export type QuorumMode = 'minimum_count' | 'percentage' | 'both_required';

/** Quórum basado exclusivamente en cantidad mínima de jueces */
export interface MinimumCountQuorumRequirement {
  mode: 'minimum_count';
  /** Cantidad mínima absoluta de jueces requeridos para dar por válida la ronda */
  minJudgeCount: number;
}

/** Quórum basado exclusivamente en porcentaje del panel asignado */
export interface PercentageQuorumRequirement {
  mode: 'percentage';
  /** Porcentaje mínimo del panel asignado requerido (valor entre 1 y 100, ej: 75 = 75%) */
  minPanelPercentage: number;
}

/** Quórum que exige cumplir simultáneamente cantidad mínima Y porcentaje del panel */
export interface BothRequiredQuorumRequirement {
  mode: 'both_required';
  /** Cantidad mínima absoluta de jueces requeridos para dar por válida la ronda */
  minJudgeCount: number;
  /** Porcentaje mínimo del panel asignado requerido (valor entre 1 y 100, ej: 75 = 75%) */
  minPanelPercentage: number;
}

/**
 * Requerimiento de quórum como unión discriminada según `mode`:
 * - 'minimum_count': exige minJudgeCount.
 * - 'percentage': exige minPanelPercentage.
 * - 'both_required': exige ambos (minJudgeCount y minPanelPercentage).
 */
export type QuorumRequirement =
  | MinimumCountQuorumRequirement
  | PercentageQuorumRequirement
  | BothRequiredQuorumRequirement;

/**
 * Panel de jurados asignado de forma independiente a una ronda.
 * No asume una cantidad fija de jueces: cada ronda puede tener cualquier N cantidad de jueces.
 */
export interface RoundJudgePanel {
  roundId: string;
  /** Lista explícita de identificadores de usuarios jueces asignados a calificar criterios */
  assignedJudgeIds: string[];
  /**
   * Identificadores de usuarios autorizados específicamente para aplicar penalizaciones
   * reglamentarias en esta ronda (rol especializado 'penalty_judge' o mesa técnica autorizada).
   */
  authorizedPenaltyJudgeIds?: string[];
  /** Regla explícita de quórum para declarar válida la ronda */
  quorum: QuorumRequirement;
  /** Identificador opcional del juez principal, veedor o director de jurado */
  headJudgeId?: string;
}

/**
 * Snapshot inmutable de configuración congelada para una ronda.
 * Preserva las reglas, rúbrica, catálogo de deducciones y panel asignado
 * para que ediciones administrativas posteriores a nivel global no alteren
 * retroactivamente rondas concluidas o en curso.
 */
export interface RoundSnapshot {
  roundId: string;
  capturedAt: string;
  rulesetVersionId: string;
  rulesetVersionName?: string;
  /**
   * Procedencia de la rúbrica congelada (Step 3G, ADR-3G-011).
   * `synthetic` = el reglamento no resolvía rúbrica propia y se sintetizó una;
   * nunca se adopta la rúbrica de otro reglamento.
   */
  rubricSource?: 'ruleset' | 'synthetic';
  scoringScale: ScoringScaleConfig;
  penaltyDefinitions: PenaltyDefinition[];
  rubric: Rubric;
  judgePanel: RoundJudgePanel;
  qualifyingSlots?: number;
  additionalMedalists?: number;
  metadata?: Record<string, unknown>;
  /** Identidad congelada de la ronda (Step 3F, D5). */
  roundType?: RoundType;
  roundName?: string;
  /**
   * Regla de corte de cualificación congelada (Step 3F, D2/D3/D5).
   * Reproduce siempre la misma clasificación histórica.
   */
  qualificationRule?: QualificationRule;
}

/**
 * Regla de corte de cualificación congelada en el snapshot (Step 3F, D2/D3).
 *
 * - `maxQualifiers`: MÁXIMO de participantes que avanzan (`qualifyingSlots`).
 * - `cutLineTie`: empate exactamente en la frontera → avanzan TODOS los empatados.
 *   No existe criterio secundario: la deliberación humana sigue siendo autoritativa.
 * - `absentPolicy`: un participante ausente nunca avanza y no consume cupo.
 */
export interface QualificationRule {
  mode: 'cut_line_tie_expansion';
  /** `true` cuando la ronda declara `qualifyingSlots` y la cualificación aplica. */
  configured: boolean;
  maxQualifiers: number;
  cutLineTie: 'all_tied_qualify';
  absentPolicy: 'excluded_from_candidates';
  /** Versión de la regla, para reproducibilidad histórica. */
  version: 1;
}

/**
 * Entrada del historial de publicaciones de una ronda (Step 3F, D6).
 *
 * Una reapertura NO borra `closedAt`/`publishedAt`: los traslada a este bloque
 * append-only, de modo que la publicación anterior siempre es reconstruible.
 */
export interface PublicationHistoryEntry {
  previousPublishedAt?: string;
  previousPublishedByUserId?: string;
  previousClosedAt?: string;
  previousClosedByUserId?: string;
  supersededAt: string;
  supersededByUserId: string;
  reason?: string;
  /** Cualificación congelada que regía la publicación superada. */
  qualificationRef?: {
    computedAt: string;
    qualifiedCount: number;
    sourceSnapshotRef?: string;
  };
}

/**
 * Asignación de cualificación de un participante (Step 3F, D2).
 * Es un resultado DERIVADO por el servidor: nunca un campo editable por el cliente.
 */
export interface QualificationAssignment {
  dancerId: string;
  participantName: string;
  rank: number;
  isQualified: boolean;
  didNotShow?: boolean;
  finalNetScore?: number;
  judgeCount?: number;
}

/**
 * Registro congelado de la cualificación de una ronda (Step 3F, D2/ADR-3F-002).
 *
 * Vive a nivel de RONDA (`qualifications[roundId]`), nunca dentro de
 * `ScoreSubmission`: las notas son del juez y una escritura de juez no puede
 * mutar la clasificación.
 */
export interface QualificationRecord {
  roundId: string;
  computedAt: string;
  computedByUserId?: string;
  /** Versión global del estado al congelar el registro (trazabilidad). */
  resultVersionRef: number;
  /** Snapshot del que se derivó la clasificación. */
  sourceSnapshotRef?: string;
  sourceSnapshotCapturedAt?: string;
  qualifyingSlotsAplicado: number;
  qualifiedCount: number;
  /** `true` cuando el corte cayó dentro de un empate y ambos avanzan (D3). */
  tieAtCut: boolean;
  rule: QualificationRule;
  assignments: QualificationAssignment[];
  /**
   * Registro anterior superado por este (republicación tras reapertura).
   *
   * Conserva la clasificación anterior COMPLETA: tras reabrir y republicar, quién
   * había clasificado en la publicación anterior debe seguir siendo recuperable.
   */
  supersedes?: {
    computedAt: string;
    computedByUserId?: string;
    qualifiedCount: number;
    tieAtCut: boolean;
    sourceSnapshotRef?: string;
    assignments: QualificationAssignment[];
  };
}

/**
 * Ronda de competencia para una modalidad.
 */
export interface Round {
  id: string;
  categoryId?: string; // Identificador canónico de categoría (o derivado para compatibilidad)
  modalityId: string;
  name: string; // Ej: "Ronda Final", "Filtro Eliminatorio"
  type: RoundType;
  sequenceOrder: number;
  status: RoundStatus;
  /** Reglamento versionado e inmutable asociado a la ronda */
  rulesetVersionId: string;
  /** Rúbrica versionada asignada a esta ronda (compatibilidad) */
  rubricVersionId?: string;
  /** Panel de jueces específico y quórum configurado para esta ronda */
  judgePanel: RoundJudgePanel;
  /** Snapshot inmutable de configuración capturado al abrir o congelar la ronda */
  snapshot?: RoundSnapshot;
  /** Clave de resolución legacy para compatibilidad con rutas "${catId}_${modId}" */
  legacyRoundKey?: string;
  /** Cantidad de cupos de clasificación a la siguiente ronda (si aplica) */
  qualifyingSlots?: number;
  /**
   * Ámbito de puestos premiados DERIVADO (Step 3G, AC-3G-23/ADR-3G-016).
   *
   * Solo llega a un JUEZ: el servidor oculta `additionalMedalists` (configuración de
   * la mesa) pero entrega el techo de puestos premiados que su cliente necesita para
   * no clasificar un empate con medalla como "fuera de premios". La mesa recibe la
   * configuración completa y no este campo.
   */
  medalScope?: { lastAwardedRank: number };
  /**
   * Estado DERIVADO de la deliberación de empate (Step 3I, §22).
   *
   * Se calcula en el servidor y se sirve a todos los roles: la UI no puede deducir si
   * una resolución sigue autorizando el resultado vigente sin la firma material, y la
   * firma nunca se le entrega a un juez. `resolutionStatus` puede ser `active`,
   * `superseded`, `invalidated`, `legacy` o `none`.
   */
  deliberation?: {
    required: boolean;
    hasDebateTies: boolean;
    resolutionRecorded: boolean;
    /** `active` | `superseded` | `invalidated` | `stale` | `legacy_valid` | `legacy_stale` | `none`. */
    resolutionStatus: string;
    resolutionValid: boolean;
  };
  /**
   * Token de concurrencia optimista de la ronda (Step 3F, D7).
   * Se incrementa en toda mutación de la ronda. `expectedVersion` obsoleto → 409.
   */
  version?: number;
  /** Metadatos administrativos de la ronda; se congelan en el snapshot al abrir. */
  metadata?: Record<string, unknown>;
  /**
   * Historial append-only de publicaciones superadas por reapertura (Step 3F, D6).
   * Nunca se borran `closedAt`/`publishedAt`: se trasladan aquí.
   */
  publicationHistory?: PublicationHistoryEntry[];
  scheduledStartTime?: string;
  actualStartTime?: string;
  /** Indica si el panel de jueces ha sido congelado/bloqueado explícitamente o por inicio de calificación */
  isPanelLocked?: boolean;
  /** Indica si el cierre se ejecutó mediante dispensa/override administrativo de quórum */
  quorumOverridden?: boolean;
  overrideReason?: string;
  overrideByUserId?: string;
  closedByUserId?: string;
  publishedByUserId?: string;
  closedAt?: string;
  publishedAt?: string;
}

// ============================================================================
// 4. RÚBRICAS VERSIONADAS, CRITERIOS Y AGREGACIÓN SEPARADA
// ============================================================================

export interface RubricCriterion {
  id: string;
  rubricId: string;
  name: string;
  description?: string;
  /** Factor de ponderación (definido por la organización, ej. 1.0 o porcentaje) */
  weight: number;
  /** Escala mínima permitida para este criterio (precisión a 2 decimales) */
  scaleMin: number;
  /** Escala máxima permitida para este criterio (precisión a 2 decimales) */
  scaleMax: number;
  /** Ayudas de incremento rápido para el juez (ej. 0.25, 0.50) sin impedir entrada manual */
  stepIncrements: number[];
  order: number;
  /** Estado activo / habilitado del criterio */
  active?: boolean;
}

/**
 * Método de agregación ENTRE CRITERIOS para calcular el puntaje de UN solo juez.
 */
export type CriteriaAggregationMethod =
  | 'sum'                      // Sumatoria directa de las notas de los criterios
  | 'weighted_average'         // Promedio ponderado según los pesos de los criterios
  | 'arithmetic_mean';         // Promedio aritmético simple entre los criterios

/**
 * Método de agregación ENTRE JUECES para calcular la nota consolidada del panel en la ronda.
 */
export type JudgePanelAggregationMethod =
  | 'arithmetic_mean'          // Media aritmética simple de los jueces
  | 'trimmed_olympic_mean'     // Descarte de nota mayor y menor del panel antes de promediar
  | 'total_sum'                // Sumatoria de las notas de todos los jueces
  | 'median';                  // Mediana de las evaluaciones del panel

/** Política de aplicación de deducciones reglamentarias */
export type PenaltyDeductionMethod =
  | 'per_judge'                // Descontado individualmente en la planilla de cada juez
  | 'off_final_average';        // Descontado de la nota promedio neta final de la ronda

/**
 * Política de atribución para aplicar penalizaciones reglamentarias.
 */
export type PenaltyApplicationPolicy =
  | 'judge_and_admin'          // Jueces del panel y mesa técnica
  | 'admin_only'               // Exclusivo de administradores / mesa de control central
  | 'penalty_judge_only'       // Exclusivo del rol especializado 'penalty_judge'
  | 'authorized_roles_only';   // Restringido a los roles formalmente configurados

/**
 * Configuración explícita de autorización para registrar penalizaciones.
 */
export interface PenaltyAuthorizationConfig {
  policy: PenaltyApplicationPolicy;
  /** Roles formalmente autorizados a registrar penalizaciones bajo esta rúbrica */
  authorizedRoles: DomainUserRole[];
  /** Si es true, exige que el usuario esté listado en authorizedPenaltyJudgeIds de la ronda */
  requirePanelAssignment?: boolean;
}

export interface Rubric {
  id: string;
  rulesetVersionId: string; // Vínculo canónico: RulesetVersion -> Rubric -> Criteria
  editionId?: string; // Opcional por compatibilidad organizacional legacy
  name: string;
  version: number;
  /** Una vez utilizada en una ronda activa, queda congelada para preservar la integridad histórica */
  isLocked: boolean;
  criteria: RubricCriterion[];
  /** Método de agregación entre los criterios evaluados por un solo juez */
  criteriaAggregation: CriteriaAggregationMethod;
  /** Método de agregación entre los múltiples jueces del panel */
  judgePanelAggregation: JudgePanelAggregationMethod;
  /** Precisión requerida en decimales (requisito del sistema: 2 decimales) */
  scorePrecisionDecimals: number;
  penaltyDeductionMethod: PenaltyDeductionMethod;
  /** Configuración explícita de roles autorizados para deducciones */
  penaltyAuthorization: PenaltyAuthorizationConfig;
}

// ============================================================================
// 5. PARTICIPANTES Y ESTADO EN RONDA
// ============================================================================

export type ParticipantRoundStatus =
  | 'scheduled'      // Registrado en la planilla
  | 'checked_in'     // Presente en backstage / acreditado
  | 'on_stage'       // Presentándose en este momento
  | 'evaluated'      // Evaluación completada por el panel
  | 'absent'         // Ausencia oficial confirmada por la mesa de control
  | 'disqualified';  // Descalificado por falta reglamentaria

/**
 * @deprecated Step 3G (ADR-3G-012) — DORMIDO. No es la autoridad en ejecución: el
 * participante persistido y usado por el motor es `Dancer` de `src/types/scoring.ts`.
 * Este tipo es vocabulario aspiracional de multi-competencia; no lo uses en runtime.
 */
export interface Participant {
  id: string;
  editionId: string;
  bibNumber?: string | null; // Dorsal oficial (opcional, ausente si usesBibNumber es falso)
  name: string; // Nombre artístico, pareja o agrupación
  /** Tipo de participante configurable por competencia (código o nombre libre configurado) */
  type: string;
  membersCount: number;
  studioOrCountry?: string;
  categoryId: string;
  subcategoryId?: string;
  modalityId: string;
  metadata?: Record<string, unknown>;
}

/**
 * Registro de un participante en una ronda específica.
 */
/**
 * @deprecated Step 3G (ADR-3G-012) — DORMIDO. Sin consumidor en runtime; la pertenencia a
 * ronda se resuelve por `Dancer.categoryId/modalityId` y `roundId`, no por este registro.
 */
export interface ParticipantRegistration {
  id: string;
  roundId: string;
  participantId: string;
  orderNumber: number; // Orden de salida al escenario
  status: ParticipantRoundStatus;
  /**
   * Confirmación oficial de ausencia emitida por la mesa de control o administrador.
   * Un juez individual NO puede marcar una ausencia global definitiva.
   */
  confirmedAbsent: boolean;
  absentConfirmedByUserId?: string;
  absentConfirmedAt?: string;
  absentReason?: string;
  /** Preservación del dato histórico legacy previo a cualquier verificación formal */
  rawLegacyDidNotShow?: boolean;
}

// ============================================================================
// 6. CALIFICACIONES Y PENALIZACIONES
// ============================================================================

export interface CriteriaScoreItem {
  criterionId: string;
  rawScore: number; // Precisión con hasta 2 decimales
}

/**
 * Evaluación individual emitida por un juez asignado a la ronda.
 * Regla: Cada juez califica todos los criterios de la rúbrica de la ronda.
 */
/**
 * @deprecated Step 3G (ADR-3G-012) — DORMIDO Y DIVERGENTE. La forma persistida y validada
 * es `ScoreSubmission` de `src/types/scoring.ts` (`dancerId`, `totalCriteria`, `finalScore`,
 * `confirmed`). Este contrato de dominio no es el que se guarda; importar este tipo para
 * runtime produce un objeto que ninguna fila satisface.
 */
export interface ScoreSubmission {
  id: string;
  roundId: string;
  participantId: string;
  judgeId: string;
  judgeName: string;
  rubricVersionId: string;
  /** Calificación por criterio (clave = criterionId, valor numérico con hasta 2 decimales) */
  criteriaScores: Record<string, number>;
  /** Detalle opcional estructurado por criterio */
  criteriaScoreItems?: CriteriaScoreItem[];
  /** Subtotal base calculado según Rubric.criteriaAggregation */
  totalCriteriaScore: number;
  /** Deducción individual aplicada por este juez (si el reglamento lo faculta) */
  penalty: number;
  penaltyReason?: string;
  penaltyDefinitionId?: string;
  penalties?: PenaltyInstance[];
  /** Puntaje neto resultante de este juez */
  netScore: number;
  /**
   * Reporte preliminar emitido por este juez indicando que el artista no salió a tarima.
   * Esto NO constituye una ausencia confirmada para el resto del panel.
   */
  didNotShowReported: boolean;
  isConfirmed: boolean;
  submittedAt: string;
  /** Trazabilidad de modificaciones administrativas extraordinarias */
  updatedBySuperAdminAt?: string;
  superAdminOverrideReason?: string;
}

/**
 * Instancia de penalización aplicada por un juez o autoridad a un participante en una ronda.
 * Preserva información histórica inmutable (nombre, código y deducción al momento de calificar).
 */
export interface PenaltyInstance {
  id: string;
  roundId?: string;
  participantId?: string;
  judgeId?: string;
  penaltyDefinitionId?: string;
  code?: string;
  name: string;
  deduction: number; // Magnitud positiva que se resta del total
  reason?: string;
  appliedAt: string;
  metadata?: Record<string, unknown>;
}

/**
 * Deducción reglamentaria auditada con autorización explícita.
 */
/**
 * @deprecated Step 3G (ADR-3G-012) — DORMIDO. Sin emisor ni lector en runtime; las
 * penalizaciones aplicadas viven en `ScoreSubmission.penalties` (`src/types/scoring.ts`).
 */
export interface PenaltyRecord {
  id: string;
  roundId: string;
  participantId: string;
  appliedByUserId: string;
  appliedByRole: DomainUserRole;
  /** Constancia de autorización formal del rol especializado o administrativo */
  authorizationType: 'panel_judge' | 'specialized_penalty_judge' | 'technical_admin' | 'superadmin';
  deductionPoints: number; // Precisión a 2 decimales
  reason: string;
  timestamp: string;
}

// ============================================================================
// 7. EMPATES, DELIBERACIÓN Y PODIO
// ============================================================================

/**
 * Estado del empate detectado.
 * REGLA DEL TORNEO: Solo la ronda final y los puestos premiados generan avisos de debate.
 * Los empates en rondas no finales o fuera de puestos premiados se registran de forma informativa y NUNCA activan debates.
 */
export type TieStatus =
  | 'none'
  | 'detected_podium'                // Empate que afecta el podio (puestos 1 a 3 en ronda final; genera aviso de debate)
  | 'detected_additional_medalists'   // Empate en medallistas adicionales o cruce de frontera de última medalla en ronda final (genera aviso de debate)
  | 'detected_non_awarded'           // Empate fuera de puestos premiados o en ronda no final (estrictamente informativo; NUNCA activa debate)
  | 'resolved';                      // Resuelto por decisión humana del jurado debidamente documentada

/**
 * Métodos de resolución humana adoptados por el jurado ante un empate detectado.
 * REGLA INVIOLABLE: El sistema jamás resuelve un empate ni elige un ganador por sí solo.
 * Solo registra la decisión tomada por los jueces según lo observado en tarima.
 */
export type TieResolutionMethod =
  | 'jury_deliberation'       // Consenso o acuerdo de deliberación humana del panel de jueces
  | 'tie_breaker_round';      // Nueva presentación de desempate en vivo evaluada por los jueces

/** Estados de una resolución de empate (Step 3I, AC-3I-05..08). `stale` es derivado. */
export type TieResolutionStatus = 'active' | 'superseded' | 'invalidated';

/**
 * Motivo de la pérdida de validez de una resolución (Step 3I, §13.1).
 * Taxonomía cerrada: nunca se reutiliza para dos significados distintos.
 */
export type TieResolutionInvalidationReason =
  | 'result_changed'
  | 'round_reopened'
  | 'score_corrected'
  | 'qualification_changed'
  | 'medal_scope_changed'
  | 'legacy_mismatch';

/** Grupo de empate tal como se firma en la identidad material del resultado (Step 3I). */
export interface TieResolutionBindingTieGroup {
  participantIds: string[];
  ranks: number[];
  scope: string;
  tiedScore?: number;
}

/**
 * Vínculo entre una resolución y el resultado exacto sobre el que se deliberó (Step 3I).
 *
 * `resultSignature` es la ÚNICA autoridad de validez. `roundVersion` es trazabilidad y
 * no se compara (el flujo normal lo incrementa dos veces antes de finalizar).
 */
export interface TieResolutionBindingRecord {
  resultSignature: string;
  roundVersion: number;
  snapshotRef: string | null;
  tieSet: TieResolutionBindingTieGroup[];
  /** Copia de la proyección firmada: sólo diagnóstico de diferencias en auditoría. */
  projection?: Record<string, unknown>;
}

/**
 * Registro documental de la resolución humana tomada por los jueces ante un empate.
 * Documenta los jueces participantes y el resultado sin imponer reglas predeterminadas.
 *
 * Step 3I: la resolución deja de ser una autorización permanente. Sólo un registro
 * `ACTIVE` cuyo binding coincida con el resultado VIGENTE autoriza finalizar.
 */
export interface TieResolutionRecord {
  /** Identidad de la ronda canónica; omitida en registros legacy por modalidad. */
  roundId?: string;
  method: TieResolutionMethod;
  /** Identificadores de los jueces del panel que participaron en la decisión */
  participatingJudgeIds: string[];
  /** Asignación oficial de puestos resuelta por los jueces para los participantes empatados */
  resolvedRanking: {
    participantId: string;
    assignedRank: number;
    notes?: string;
  }[];
  justificationNotes: string;
  resolvedAt: string;
  recordedByUserId: string;
  /** Estado persistido. Ausente ⇒ se lee como activo sin binding (registro legacy). */
  status?: TieResolutionStatus;
  /** Identidad material del resultado deliberado (sólo registros posteriores a Step 3I). */
  resultBinding?: TieResolutionBindingRecord;
  /** Registro que la reemplazó (supersesión por reemplazo). */
  supersededByResolvedAt?: string;
  invalidatedAt?: string;
  invalidatedReason?: TieResolutionInvalidationReason;
  /** Historial append-only plano: los registros anteriores, del más viejo al más nuevo. */
  history?: TieResolutionRecord[];
}

export interface TieDetection {
  id: string;
  roundId: string;
  tiedScore: number;
  tiedParticipantIds: string[];
  tiedRanks: number[]; // Posiciones que comparten (ej: [1, 2] en empate de 1.º puesto)
  status: TieStatus;
  /** Indica si este empate genera aviso de desempate/debate formal según la regla de ronda final y puestos premiados */
  requiresDebateNotification: boolean;
  /** Constancia documental de la resolución humana cuando status === 'resolved' */
  resolution?: TieResolutionRecord;
}

/**
 * Voto de deliberación de un juez respecto al podio o resolución de empate.
 * Nota crítica: El descarte visual de una alerta nunca debe alterar este voto.
 */
export interface PodiumVote {
  id: string;
  roundId: string;
  roundKey?: string;
  judgeId: string;
  judgeName: string;
  approved: boolean; // true = Conforme, false = En desacuerdo / A debate
  notes?: string;
  timestamp: string;
}

export interface DebateMessage {
  id: string;
  roundId: string;
  roundKey?: string;
  userId: string;
  userName: string;
  userRole: DomainUserRole;
  message: string;
  timestamp: string;
}

/**
 * Descarte visual de notificaciones/alertas de debate por usuario.
 * Asociado individualmente al usuario que lo realizó; nunca es una lista global de votos.
 * Estrictamente separado del registro formal del voto (PodiumVote.approved).
 */
export interface DismissedDebateAlert {
  id: string;
  roundId: string;
  voteId: string;
  userId: string;
  dismissedAt: string;
}

export interface DeliberationSession {
  roundId: string;
  isOpen: boolean;
  openedAt?: string;
  openedByUserId?: string;
  closedAt?: string;
  closedByUserId?: string;
  votes: PodiumVote[];
  messages: DebateMessage[];
  /**
   * Registro individual de alertas descartadas por usuario.
   * Cada registro asocia el voteId con el userId que realizó el descarte.
   */
  dismissedAlerts?: DismissedDebateAlert[];
}

// ============================================================================
// 8. RESULTADOS DE LA RONDA Y PUBLICACIÓN
// ============================================================================

/**
 * @deprecated Step 3G (ADR-3G-012) — DORMIDO. El resultado canónico es `DancerResult`
 * (`src/types/scoring.ts`), producido por `calculateRoundResults`. La clasificación canónica
 * vive en `QualificationAssignment.isQualified`, no aquí.
 */
export interface DancerRoundResult {
  participantId: string;
  bibNumber?: string | null;
  participantName: string;
  studioOrCountry?: string;
  assignedJudgesCount: number;
  evaluatedJudgesCount: number;
  coveragePercentage: number;
  judgeBreakdown: {
    judgeId: string;
    judgeName: string;
    rawScore: number;
    penalty: number;
    netScore: number;
  }[];
  totalPenalties: number;
  rawAverage: number;
  finalNetScore: number; // Precisión de 2 decimales
  rank: number;
  isPodium: boolean; // Puestos de podio (ej. 1°, 2°, 3°)
  isQualified: boolean; // Pasa a la siguiente etapa
  isAbsent: boolean; // Consecuencia oficial de ausencia aplicada
}

/**
 * @deprecated Step 3G (ADR-3G-012) — DORMIDO. Se reexporta por compatibilidad de tipos, pero
 * ningún servicio lo instancia; la autoridad es `RoundResultsSummary` (`roundResults.ts`).
 */
export interface RoundResult {
  roundId: string;
  modalityName: string;
  categoryName: string;
  isComplete: boolean;
  quorumReached: boolean;
  assignedJudges: number;
  completedJudges: number;
  hasUnresolvedTies: boolean;
  ties?: TieDetection[];
  published: boolean;
  publishedAt?: string;
  publishedByUserId?: string;
  rankings: DancerRoundResult[];
}

// ============================================================================
// 9. AUDITORÍA Y TRAZABILIDAD OFICIAL
// ============================================================================

export type AuditActionType =
  | 'score_submission'
  | 'score_override'
  | 'absence_reported'
  | 'absence_confirmed'
  /**
   * Step 3G (ADR-3G-009): confirmación o revocación de la ausencia OFICIAL de un
   * participante. El log histórico ya contenía esta acción fuera del tipo; 3G la
   * declara y cablea su emisión en `POST /api/dancers/:id/official-absence`.
   */
  | 'official_absence_confirmed'
  | 'penalty_applied'
  | 'penalty_removed'
  | 'tie_detected'
  | 'tie_resolved'
  /**
   * Step 3I (F-01): una resolución de empate dejó de autorizar. `superseded` cubre el
   * reemplazo y la reapertura; `invalidated` cubre el resultado materialmente distinto.
   */
  | 'tie_resolution_superseded'
  | 'tie_resolution_invalidated'
  | 'deliberation_opened'
  | 'deliberation_closed'
  | 'podium_vote_cast'
  | 'debate_alert_dismissed'
  | 'round_status_changed'
  | 'round_published'
  /** STEP 3F: ciclo de vida de siete estados,Snapshot, concurrencia y cualificación */
  | 'round_opened'
  | 'round_deliberation_entered'
  | 'round_deliberation_exited'
  | 'round_deliberation_overridden'
  | 'qualification_calculated'
  | 'qualification_resolved'
  | 'score_deleted'
  | 'version_conflict'
  | 'rubric_locked'
  /** Eventos de gestión de configuración de certámenes (Paso 3B) */
  | 'competition_created'
  | 'competition_updated'
  | 'competition_deactivated'
  | 'competition_deleted'
  | 'edition_created'
  | 'edition_updated'
  | 'edition_activated'
  | 'edition_deactivated'
  | 'edition_archived'
  | 'edition_deleted'
  | 'ruleset_created'
  | 'ruleset_updated'
  | 'ruleset_archived'
  | 'ruleset_deleted'
  | 'ruleset_version_created'
  | 'ruleset_version_updated'
  | 'ruleset_version_activated'
  | 'ruleset_version_locked'
  | 'ruleset_version_archived'
  | 'ruleset_version_cloned'
  | 'ruleset_version_deleted'
  /** Eventos de gestión de rúbricas y criterios (Paso 3C) */
  | 'rubric_created'
  | 'rubric_updated'
  | 'rubric_activated'
  | 'rubric_deactivated'
  | 'rubric_archived'
  | 'rubric_deleted'
  | 'rubric_cloned'
  | 'rubric_criterion_created'
  | 'rubric_criterion_updated'
  | 'rubric_criterion_activated'
  | 'rubric_criterion_deactivated'
  | 'rubric_criterion_deleted'
  | 'rubric_criteria_reordered'
  /** Eventos de gestión de penalizaciones y catálogo de faltas (Paso 3D) */
  | 'penalty_created'
  | 'penalty_updated'
  | 'penalty_activated'
  | 'penalty_deactivated'
  | 'penalty_archived'
  | 'penalty_deleted'
  | 'penalty_reordered'
  | 'penalty_definition_created'
  | 'penalty_definition_updated'
  | 'penalty_definition_activated'
  | 'penalty_definition_deactivated'
  | 'penalty_definition_archived'
  | 'penalty_definition_deleted'
  | 'penalty_definitions_reordered'
  | 'penalty_policy_updated'
  // STEP 3E: PANELES DE JUECES, RONDAS Y QUÓRUM
  | 'judge_panel_created'
  | 'judge_panel_updated'
  | 'judge_added_to_panel'
  | 'judge_removed_from_panel'
  | 'judge_panel_locked'
  | 'quorum_created'
  | 'quorum_updated'
  | 'quorum_override_requested'
  | 'round_quorum_satisfied'
  | 'round_close_blocked'
  | 'round_closed'
  | 'round_reopened'
  | 'round_published'
  | 'round_created'
  | 'round_updated'
  | 'round_deleted'
  /**
   * El juez recibió un 409 porque la mesa de control había corregido su nota después de
   * que la cargara. La entrada registra qué se quiso guardar y qué había vigente, para
   * que la decisión posterior sea reconstruible.
   */
  | 'score_conflict_detected'
  /** El juez resolvió el conflicto: conservó la del servidor o reinscribió la suya. */
  | 'score_conflict_resolved'
  /** Recepción de un bundle de calificaciones firmado desde un dispositivo aislado. */
  | 'bundle_imported'
  | 'bundle_score_accepted'
  | 'bundle_score_rejected'
  /** Emisión o revocación de una clave pública de juez para firma offline. */
  | 'judge_key_registered'
  | 'judge_key_revoked'
  /**
   * La mesa de control trasladó una calificación de un juez a otro participante. La nota
   * conserva su autoría (el juez), pero cambia a quién se atribuye.
   */
  | 'score_reassigned'
  /** Solicitud de un juez para que la mesa de control revise una calificación enviada. */
  | 'score_review_request_created'
  /** Aprobación administrativa de una solicitud de revisión de calificación. */
  | 'score_review_request_resolved'
  /** Rechazo administrativo de una solicitud de revisión de calificación. */
  | 'score_review_request_rejected'
  /** Ingesta masiva de participantes y configuración de categorías (UX-007). */
  | 'participant_batch_imported'
  /**
   * Step 3I (F-04): reset administrativo de la base. La auditoría es obligatoria porque
   * la operación elimina notas y puede dejar rondas oficializadas sin resultado
   * reproducible. Registra `keepConfig`, los conteos y el forzado con su motivo.
   */
  | 'admin_reset';

export interface AuditLogEntry {
  id: string;
  competitionId?: string;
  editionId?: string;
  roundId?: string;
  participantId?: string;
  userId: string;
  userName: string;
  userRole: DomainUserRole;
  action: AuditActionType;
  details: string;
  previousValue?: unknown;
  newValue?: unknown;
  timestamp: string;
}

// ============================================================================
// 10. DTOs Y RESULTADOS DE VALIDACIÓN PARA CONFIGURACIÓN (Paso 3B)
// ============================================================================

export type DomainValidationResult<T = void> =
  | { valid: true; data?: T }
  | { valid: false; errors: string[]; error: string };

export interface CreateCompetitionPayload {
  id?: string;
  name: string;
  slug: string;
  description?: string;
  country: string;
  city: string;
  activeEditionId?: string;
}

export interface UpdateCompetitionPayload {
  name?: string;
  slug?: string;
  description?: string;
  country?: string;
  city?: string;
  activeEditionId?: string;
  status?: CompetitionStatus;
}

export interface CreateEditionPayload {
  id?: string;
  name: string;
  year: number;
  startDate: string;
  endDate: string;
  status?: EditionStatus;
  activeRulesetVersionId?: string;
  participantTypes?: ConfigurableParticipantType[];
  defaultScaleMin?: number;
  defaultScaleMax?: number;
  defaultIncrementSteps?: number[];
  additionalMedalists?: number;
  usesBibNumber?: boolean;
  metadata?: Record<string, unknown>;
}

export interface UpdateEditionPayload {
  name?: string;
  year?: number;
  startDate?: string;
  endDate?: string;
  status?: EditionStatus;
  activeRulesetVersionId?: string;
  participantTypes?: ConfigurableParticipantType[];
  defaultScaleMin?: number;
  defaultScaleMax?: number;
  defaultIncrementSteps?: number[];
  additionalMedalists?: number;
  usesBibNumber?: boolean;
  metadata?: Record<string, unknown>;
}

export interface CreateRulesetPayload {
  id?: string;
  name: string;
  description?: string;
  activeVersionId?: string;
}

export interface UpdateRulesetPayload {
  name?: string;
  description?: string;
  status?: RulesetStatus;
  activeVersionId?: string;
}

export interface CreateRulesetVersionPayload {
  id?: string;
  versionNumber?: number;
  name: string;
  description?: string;
  scoringScale: ScoringScaleConfig;
  penaltyPolicy?: PenaltyPolicyConfig;
  rubricId?: string;
  penaltyDefinitionIds?: string[];
  cloneFromVersionId?: string;
}

export interface UpdateRulesetVersionPayload {
  name?: string;
  description?: string;
  scoringScale?: ScoringScaleConfig;
  penaltyPolicy?: PenaltyPolicyConfig;
  rubricId?: string;
  penaltyDefinitionIds?: string[];
}

export interface CreateRubricPayload {
  id?: string;
  rulesetVersionId: string;
  editionId?: string;
  name: string;
  criteriaAggregation?: CriteriaAggregationMethod;
  judgePanelAggregation?: JudgePanelAggregationMethod;
  scorePrecisionDecimals?: number;
  penaltyDeductionMethod?: PenaltyDeductionMethod;
  penaltyAuthorization?: PenaltyAuthorizationConfig;
  criteria?: CreateRubricCriterionPayload[];
}

export interface UpdateRubricPayload {
  name?: string;
  criteriaAggregation?: CriteriaAggregationMethod;
  judgePanelAggregation?: JudgePanelAggregationMethod;
  scorePrecisionDecimals?: number;
  penaltyDeductionMethod?: PenaltyDeductionMethod;
  penaltyAuthorization?: PenaltyAuthorizationConfig;
}

export interface CreateRubricCriterionPayload {
  id?: string;
  name: string;
  description?: string;
  weight?: number;
  scaleMin?: number;
  scaleMax?: number;
  stepIncrements?: number[];
  order?: number;
  active?: boolean;
}

export interface UpdateRubricCriterionPayload {
  name?: string;
  description?: string;
  weight?: number;
  scaleMin?: number;
  scaleMax?: number;
  stepIncrements?: number[];
  order?: number;
  active?: boolean;
}

// ============================================================================
// STEP 3D: DTOs PARA GESTIÓN DE PENALIZACIONES
// ============================================================================

export interface CreatePenaltyDefinitionPayload {
  id?: string;
  rulesetVersionId: string;
  competitionId?: string;
  code: string;
  name: string;
  description?: string;
  deduction: number;
  isQuickAction?: boolean;
  quickApply?: boolean;
  displayOrder?: number;
  active?: boolean;
  status?: 'draft' | 'active' | 'deactivated' | 'archived';
  metadata?: Record<string, unknown>;
}

export interface UpdatePenaltyDefinitionPayload {
  code?: string;
  name?: string;
  description?: string;
  deduction?: number;
  isQuickAction?: boolean;
  quickApply?: boolean;
  displayOrder?: number;
  active?: boolean;
  status?: 'draft' | 'active' | 'deactivated' | 'archived';
  metadata?: Record<string, unknown>;
}

export interface ReorderPenaltyDefinitionsPayload {
  rulesetVersionId: string;
  penaltyDefinitionIds: string[];
}

// ============================================================================
// STEP 3E: DTOs PARA GESTIÓN DE PANELES DE JUECES, RONDAS Y QUÓRUM
// ============================================================================

export interface CreateRoundPayload {
  id?: string;
  categoryId?: string;
  modalityId: string;
  name: string;
  type?: RoundType;
  sequenceOrder?: number;
  rulesetVersionId?: string;
  rubricVersionId?: string;
  qualifyingSlots?: number;
  /** Metadatos administrativos de la ronda; se congelan al abrir. */
  metadata?: Record<string, unknown>;
  judgePanel?: Partial<RoundJudgePanel>;
}

export interface UpdateRoundPayload {
  name?: string;
  sequenceOrder?: number;
  qualifyingSlots?: number;
  scheduledStartTime?: string;
  actualStartTime?: string;
  /** Metadatos administrativos; editables solo antes de OPEN (inmutables tras abrir). */
  metadata?: Record<string, unknown>;
}

export interface UpdateJudgePanelPayload {
  assignedJudgeIds?: string[];
  authorizedPenaltyJudgeIds?: string[];
  headJudgeId?: string;
  quorum?: QuorumRequirement;
}

export interface UpdateQuorumPayload {
  quorum: QuorumRequirement;
}

export interface CloseRoundPayload {
  forceClose?: boolean;
  overrideReason?: string;
}

export interface EmergencyQuorumOverridePayload {
  reason: string;
  adjustedQuorum?: QuorumRequirement;
}



