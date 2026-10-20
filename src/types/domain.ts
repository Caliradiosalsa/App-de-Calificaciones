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
}

export interface Competition {
  id: string;
  name: string;
  slug: string;
  description?: string;
  country: string;
  city: string;
  createdAt: string;
  updatedAt: string;
}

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
  id: string;
  categoryId: string;
  subcategoryId?: string; // Opcional si la modalidad aplica a una subcategoría específica
  name: string; // Ej: "Solista", "Pareja Cabaret", "Grupo Pequeño", "Mega Crew"
  participantTypeCode?: string; // Vinculación opcional al tipo de participante configurado
  minParticipants?: number;
  maxParticipants?: number;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  order: number;
  metadata?: Record<string, unknown>;
}

/**
 * Primer nivel de división organizativa.
 * La organización define su semántica (ej. estilo, ritmo, división principal, etc.).
 */
export interface Category {
  id: string;
  editionId: string;
  name: string; // Etiqueta libre configurada por la organización
  order: number;
  subcategories?: Subcategory[];
  modalities?: Modality[];
  /** Cantidad de medallistas adicionales configurados para esta categoría (0 a 10) */
  additionalMedalists?: number;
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
 * Ronda de competencia para una modalidad.
 */
export interface Round {
  id: string;
  modalityId: string;
  name: string; // Ej: "Ronda Final", "Filtro Eliminatorio"
  type: RoundType;
  sequenceOrder: number;
  status: RoundStatus;
  /** Rúbrica versionada e inmutable asignada a esta ronda */
  rubricVersionId: string;
  /** Panel de jueces específico y quórum configurado para esta ronda */
  judgePanel: RoundJudgePanel;
  /** Cantidad de cupos de clasificación a la siguiente ronda (si aplica) */
  qualifyingSlots?: number;
  scheduledStartTime?: string;
  actualStartTime?: string;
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
  editionId: string;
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
 * Deducción reglamentaria auditada con autorización explícita.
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

/**
 * Registro documental de la resolución humana tomada por los jueces ante un empate.
 * Documenta los jueces participantes y el resultado sin imponer reglas predeterminadas.
 */
export interface TieResolutionRecord {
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
  judgeId: string;
  judgeName: string;
  approved: boolean; // true = Conforme, false = En desacuerdo / A debate
  notes?: string;
  timestamp: string;
}

export interface DebateMessage {
  id: string;
  roundId: string;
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
  | 'penalty_applied'
  | 'penalty_removed'
  | 'tie_detected'
  | 'tie_resolved'
  | 'deliberation_opened'
  | 'deliberation_closed'
  | 'podium_vote_cast'
  | 'debate_alert_dismissed'
  | 'round_status_changed'
  | 'round_published'
  | 'rubric_locked'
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
  | 'participant_batch_imported';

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
