# Contexto del proyecto

> [!IMPORTANT]
> **ESTADO DE ESTE DOCUMENTO: BORRADOR REVISABLE DE CONTRATO DE DOMINIO**  
> Ninguna regla oficial de puntuación, desempate, ausencia o cálculo ha sido aprobada todavía. Todas las estructuras, fórmulas y valores numéricos mencionados en los ejemplos son estrictamente ilustrativos o provisionales para discusión técnica con los comités organizadores.

---

## 1. Objetivo

Crear un sistema de calificación para competencias de baile y artes escénicas que funcione de manera flexible con múltiples organizaciones, festivales y ritmos (salsa, urbano/hip hop, contemporáneo, ballet, folclore, tango, bachata, ballroom, etc.). La salsa y el Festival Mundial de Salsa de Cali se utilizan únicamente como caso de uso de referencia inicial para pruebas de modelado, **no como el límite del producto ni como plantilla obligatoria**.

Las competencias se realizan de forma periódica y el sistema debe soportar tres entornos de despliegue:
1. **Nube / Servidor central con conexión a internet.**
2. **Servidor local en red de área local (LAN) sin salida a internet** (servidor en una laptop o mini-PC compartida en el recinto del evento).
3. **Dispositivo aislado sin red compartida** (captura local con sincronización o importación/exportación manual con resolución explícita de conflictos).

---

## 2. Requisitos Confirmados del Sistema (Fundamentos Arquitectónicos)

Estos requisitos representan acuerdos arquitectónicos confirmados del sistema, independientes de las reglas particulares de cada festival:

1. **Jerarquía Multicompetencia y Multiedición:** El sistema debe soportar la gestión de múltiples organizaciones/festivales y sus respectivas ediciones anuales o periódicas de manera aislada.
2. **Estructura Organizativa Agnóstica (Sin Taxonomía Rígida Impuesta):**
   - El sistema proporciona tres niveles jerárquicos configurables: **Categoría**, **Subcategoría** (opcional) y **Modalidad**.
   - **No se impone un significado fijo a estos niveles:** Una organización puede usar *Categoría* para estilo/ritmo (ej. Salsa), otra para división de edad/trayectoria (ej. Infantil, Senior, Amateur, Profesional), y otra para división geográfica o de liga.
   - De igual forma, *Subcategoría* y *Modalidad* se adaptan libremente a la taxonomía de cada evento (formato de participantes, solistas, parejas, grupos, divisiones de tiempo o dificultad) sin asumir conceptos predefinidos.
3. **Rondas y Etapas de Competencia:** Cada división o modalidad se compite a través de rondas (ej. Eliminatoria, Semifinal, Final, Desempate). Cada ronda posee su propio estado (`draft`, `ready`, `open`, `scoring`, `deliberating`, `closed`, `published`), fecha/hora, orden de presentaciones y cupos de clasificación.
4. **Rúbricas Versionadas y Criterios Ponderados:** Las rúbricas se configuran y versionan. Al abrir o evaluar una ronda, su rúbrica queda congelada (`isLocked: true`). Cada criterio define su escala (mín/máx), peso o factor de ponderación, y ayudas de incremento rápido configurables (ej. 0.25, 0.50) sin impedir la entrada manual libre con hasta dos decimales.
5. **Panel de Jueces Variable por Ronda y Quórum Dinámico:**
   - La cantidad de jueces **no es fija en el sistema** ni se asume una cantidad global de 10 jueces.
   - Cada ronda define su panel específico de jueces asignados (`assignedJudgeIds`). Como ejemplos ilustrativos, una categoría amateur podría usar de 3 a 5 jueces y una profesional o élite hasta 10; **estos números no son límites mínimos ni máximos del sistema**.
   - **Evaluación integral:** Todos los jueces asignados a una ronda califican a cada participante con **todos los criterios** configurados para esa ronda. **No se asignan jueces por criterio individual**.
   - El progreso, la cobertura y el quórum se calculan **estrictamente contra los jueces asignados a esa ronda**, nunca contra el total de usuarios registrados en la base de datos.
6. **Manejo Riguroso de Ausencias:** La ausencia de un participante no puede ser declarada de forma global ni definitiva por un único juez desde su planilla individual. Requiere un flujo con verificación y confirmación oficial autorizada (mesa de control o administrador).
7. **Detección de Empates y Deliberación:**
   - El sistema detecta empates matemáticos con precisión de dos decimales en puestos relevantes (podio o corte de clasificación).
   - La detección del **corte de clasificación** (cualificación / avance a la siguiente ronda) es **independiente** de la del podio: se aplica sobre el ranking canónico de la ronda y, cuando el corte cae dentro de un empate, **avanzan todos los empatados** — sin criterio secundario automático (ni técnico, ni de presencia, ni antigüedad del juez, ni orden de inscripción). La deliberación humana sigue siendo autoritativa para resolver el empate competitivo.
   - Anuncia el empate a todos los jueces asignados a la ronda.
   - Soporta procedimientos formales de deliberación: votos de conformidad/desacuerdo (`approved: boolean`), notas explicativas y chat/mensajes de debate.
   - El descarte visual de una alerta nunca altera el sentido del voto emitido por un juez.
   - **Validez de la resolución humana (Step 3I, regla de negocio `3I-BR-02` — antes `B-2` — aprobada por el operador):** una resolución
     de empate sólo autoriza el resultado sobre el que se deliberó. Se vincula a una **firma
     material** del resultado (`roundId`, snapshot, tipo de ronda, ámbito premiado, podio y
     reconocimientos entregados, grupos de empate y corte de clasificación), calculada **sin**
     aplicar la propia resolución. Si una corrección de notas, penalización, participación o
     clasificación cambia esa firma, la resolución queda `INVALIDATED` y no puede publicar; el
     jurado debe deliberar de nuevo. Los registros no se borran: pasan a `SUPERSEDED` o
     `INVALIDATED` con su motivo y su historial. *(Los valores persistidos van en minúscula:
     `active` · `superseded` · `invalidated`; el estado **derivado** que consume la interfaz añade
     `stale` · `legacy_valid` · `legacy_stale` · `none`.)*
   - **Integridad del tie set:** la resolución registrada debe ser una permutación exacta **por grupo
     de empate**; una permutación cruzada entre dos empates se rechaza en la escritura (400) y la
     aplicación de `resolvedRanking` es por grupo y sin parciales.
   - **Ronda publicada:** no admite resoluciones nuevas ni reemplazos (`409 round_not_mutable`);
     re-oficializar exige reapertura formal.
   - **Reset administrativo:** `POST /api/admin/reset` responde `409 reset_finality` cuando hay
     rondas cerradas o publicadas con notas propias; `forceReset` exige motivo, queda auditado y
     nunca borra rondas, snapshots, cualificaciones ni resoluciones.
   - **Frontera de rol:** el estado servido a un juez no contiene `resultSignature`,
     `resultBinding`, `snapshotRef` ni `qualifiedParticipantIds`. La validez se expone como estado
     derivado `round.deliberation` (`required` · `hasDebateTies` · `resolutionRecorded` ·
     `resolutionStatus` · `resolutionValid`) para que la interfaz no tenga que deducirla.
   - **Reapertura:** siempre retira la autorización vigente, aunque el resultado vuelva a ser
     idéntico después; se exige una nueva deliberación. La publicación anterior, la cualificación
     congelada y la resolución quedan en historiales append-only.
   - **Indulto legacy:** sólo aplica a rondas heredadas que nunca fueron abiertas ni reabiertas
     bajo el ciclo moderno (sin snapshot y sin historial de publicaciones). Un registro anterior a
     Step 3I sin vínculo material autoriza únicamente si coincide exactamente con el empate
     vigente; si no, se invalida.
   - **Riesgo residual y política ratificada (Step 3J):** la corrección administrativa posterior a
     la publicación sigue sin guarda en el código vigente (`DEFERRED-3I-08`). Step 3I la hace
     visible —estado derivado y drift de clasificación—. `HG-3J-02 = APPROVED` ratificó que 3J la
     cierre por **supersesión controlada** (reapertura formal + nueva versión de resultado), y
     amplió el diferido a `POST /api/scores/administrative-correction`, la ausencia oficial y
     `POST /api/admin/restore`. La implementación de esa política está **pendiente**; hasta que se
     ejecute, el comportamiento del código no cambia. Diseño en
     `docs/PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT.md` §9.
8. **Seguridad y Control de Acceso en el Servidor:**
   - Roles definidos: `superadmin`, `admin`, `judge`.
   - Autenticación segura en el servidor mediante cookies HttpOnly de sesión única (`danza_session`), sin exponer hashes ni tokens en respuestas JSON.
   - Bootstrap del primer superadministrador protegido con autorización externa exclusiva en cabecera `X-Bootstrap-Secret` y validado en tiempo constante.
   - Prohibición de cuentas o contraseñas de demostración en entornos de producción.
   - Política obligatoria de fortaleza de contraseñas (mínimo 8 caracteres, combinación de letras y números, no coincidir con username ni ser claves conocidas).
9. **Auditoría y Transparencia:** Trazabilidad de quién calificó, corrigió, penalizó, aprobó desempate o cerró y publicó los resultados oficiales.
10. **Importación Rápida de Participantes:** Los roles `admin` y `superadmin`, dentro de sus competencias autorizadas, pueden importar participantes para una categoría y/o modalidad desde Excel/CSV o tablas de documentos Word. La importación permitirá mapear columnas a campos como nombres, apellidos, escuela/academia y dorsal; previsualizar y validar campos requeridos, duplicados y errores antes de guardar; y mostrar un resumen de filas aceptadas y rechazadas. La plantilla y los campos adicionales se definirán durante la etapa de operación.
11. **Límite Máximo de Penalización Configurable y Jerárquico:**
    - El tope de deducción o penalización no es un valor universal fijo (como el límite histórico de 3.00 puntos).
    - Es configurable a nivel de competencia, admitiendo *overrides* opcionales por categoría y modalidad.
    - **Precedencia estricta:** `modalidad → categoría → competencia → valor predeterminado documentado (3.00)`.
    - **Valores de configuración admitidos:**
      - `0.00`: deshabilita penalizaciones positivas (solo se admite penalización `0.00` sin deducción).
      - `>= 0.30`: habilita penalizaciones desde `0.30` (penalización mínima reglamentaria) hasta el máximo configurado.
      - Valores entre `0.01` y `0.29`: son rechazados como configuración inválida en cliente y servidor para evitar inconsistencias de escala.
      - Limpieza de un override (`null` o vacío): restablece la herencia del nivel superior.
    - **Parsing estricto sin redondeo silencioso:** el parser de penalizaciones (`parsePenaltyDecimal`) admite coma y punto decimal (`0,35` o `0.35`), pero rechaza explícitamente entradas con más de dos decimales (ej. `0.345`) en lugar de redondearlas silenciosamente a un valor válido.
    - El servidor valida estrictamente y rechaza con HTTP 400 cualquier valor fuera de rango, negativo o con más de dos decimales (sin recortes silenciosos con `Math.min`).
    - **Regla de nota neta:** se rechaza toda penalización que reduzca la nota neta por debajo del puntaje mínimo permitido (`minScore`); si la nota resultante es exactamente `minScore` y no supera el límite efectivo, es admitida.
    - Las ausencias oficiales permanecen conceptual y técnicamente separadas del régimen de deducciones numéricas.

---

## 3. Modelo de Dominio Propuesto (Borrador Técnico de Tipos)

```mermaid
erDiagram
    Competition ||--o{ CompetitionEdition : "organiza"
    CompetitionEdition ||--o{ Category : "agrupa"
    Category ||--o{ Subcategory : "subdivide"
    Category ||--o{ Modality : "contiene"
    Subcategory ||--o{ Modality : "aplica_a"
    Modality ||--o{ Round : "se_compite_en"
    Round ||--o{ RoundJudgePanel : "asigna_panel_propio"
    Round ||--o{ ParticipantRegistration : "programa"
    CompetitionEdition ||--o{ Rubric : "define"
    Rubric ||--o{ RubricCriterion : "contiene"
    Rubric ||--o{ Round : "congelada_en"
    ParticipantRegistration ||--o{ ScoreSubmission : "recibe"
    RoundJudgePanel ||--o{ ScoreSubmission : "emite"
    ScoreSubmission ||--o{ CriteriaScoreItem : "detalla"
    Round ||--o{ PenaltyRecord : "registra"
    Round ||--o{ DeliberationSession : "abre_en_empate"
    DeliberationSession ||--o{ PodiumVote : "recopila"
    DeliberationSession ||--o{ DebateMessage : "comunica"
    Round ||--o{ RoundResult : "publica"
```

### 3.1. Definición de Entidades en TypeScript (Borrador Revisable)

```typescript
// --- 1. ORGANIZACIÓN, EDICIONES Y USUARIOS ---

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

/** Formato o tipo de participante configurable por competencia (sin lista fija universal) */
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
  participantTypes?: ConfigurableParticipantType[];
  defaultScaleMin?: number; // Configurable (ej: 5.00 o 1.00 o 0)
  defaultScaleMax?: number; // Configurable (ej: 10.00 o 100.00)
  defaultIncrementSteps?: number[]; // Ej: [0.25, 0.50]
  maxPenalty?: number; // Límite máximo de penalización configurable por defecto para la competencia (ej. 3.00)
}

// --- 2. DIVISIONES ORGANIZATIVAS FLEXIBLES (Agnósticas a la taxonomía) ---

export interface Subcategory {
  id: string;
  categoryId: string;
  name: string; // Etiqueta libre configurada por la organización
  order: number;
  metadata?: Record<string, unknown>;
}

export interface Modality {
  id: string;
  categoryId: string;
  subcategoryId?: string; // Opcional si la modalidad depende de una subcategoría
  name: string; // Etiqueta libre de la división/formato
  participantTypeCode?: string; // Código del tipo de participante configurado
  minParticipants?: number;
  maxParticipants?: number;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  order: number;
  maxPenalty?: number; // Override opcional del límite máximo de penalización para esta modalidad
  metadata?: Record<string, unknown>;
}

export interface Category {
  id: string;
  editionId: string;
  name: string; // Etiqueta libre configurada por la organización
  order: number;
  subcategories?: Subcategory[];
  modalities?: Modality[];
  maxPenalty?: number; // Override opcional del límite máximo de penalización para esta categoría
  metadata?: Record<string, unknown>;
}

// --- 3. RONDAS, PANELES DE JUECES Y QUÓRUM ESTRUCTURADO ---

export type RoundType = 'preliminary' | 'quarterfinal' | 'semifinal' | 'final' | 'tie_breaker';
export type RoundStatus = 'draft' | 'ready' | 'open' | 'scoring' | 'deliberating' | 'closed' | 'published';

export type QuorumMode = 'minimum_count' | 'percentage' | 'both_required';

export interface MinimumCountQuorumRequirement {
  mode: 'minimum_count';
  minJudgeCount: number; // Exigido
}

export interface PercentageQuorumRequirement {
  mode: 'percentage';
  minPanelPercentage: number; // Exigido (0 a 100)
}

export interface BothRequiredQuorumRequirement {
  mode: 'both_required';
  minJudgeCount: number; // Exigido
  minPanelPercentage: number; // Exigido
}

/** Unión discriminada según `mode`: exige minJudgeCount, minPanelPercentage o ambos */
export type QuorumRequirement =
  | MinimumCountQuorumRequirement
  | PercentageQuorumRequirement
  | BothRequiredQuorumRequirement;

export interface RoundJudgePanel {
  roundId: string;
  assignedJudgeIds: string[]; // Jueces asignados a calificar criterios
  authorizedPenaltyJudgeIds?: string[]; // Usuarios con rol especializado autorizados para penalizar
  quorum: QuorumRequirement; // Regla estructurada que distingue cantidad mínima de porcentaje
  headJudgeId?: string;
}

export interface Round {
  id: string;
  modalityId: string;
  name: string; // Ej: "Ronda Final", "Filtro Eliminatorio"
  type: RoundType;
  sequenceOrder: number;
  status: RoundStatus;
  rubricVersionId: string; // Rúbrica congelada para esta ronda
  judgePanel: RoundJudgePanel;
  qualifyingSlots?: number;
  scheduledStartTime?: string;
  actualStartTime?: string;
  closedAt?: string;
  publishedAt?: string;
}

// --- 4. RÚBRICAS VERSIONADAS, CRITERIOS Y AGREGACIÓN SEPARADA ---

export interface RubricCriterion {
  id: string;
  rubricId: string;
  name: string;
  description?: string;
  weight: number; // Factor de ponderación
  scaleMin: number;
  scaleMax: number;
  stepIncrements: number[]; // Ej: [0.25, 0.50]
  order: number;
}

/** Método de agregación ENTRE CRITERIOS para calcular el puntaje de un solo juez */
export type CriteriaAggregationMethod =
  | 'sum'                      // Sumatoria directa de notas de criterios
  | 'weighted_average'         // Promedio ponderado por peso de criterio
  | 'arithmetic_mean';         // Promedio aritmético simple entre criterios

/** Método de agregación ENTRE JUECES para consolidar las notas del panel en la ronda */
export type JudgePanelAggregationMethod =
  | 'arithmetic_mean'          // Promedio simple entre los jueces del panel
  | 'trimmed_olympic_mean'     // Descarte de nota mayor y menor del panel
  | 'total_sum'                // Sumatoria de notas de todos los jueces
  | 'median';                  // Mediana de las evaluaciones del panel

export type PenaltyDeductionMethod =
  | 'per_judge'               // Descontado en cada planilla de jurado
  | 'off_final_average';       // Descontado de la nota promedio final

export type PenaltyApplicationPolicy =
  | 'judge_and_admin'         // Jueces individuales y mesa técnica pueden registrar deducciones
  | 'admin_only'              // Exclusivo de mesa técnica / director de jurado
  | 'penalty_judge_only'       // Exclusivo del rol especializado de juez de faltas
  | 'authorized_roles_only';   // Restringido a los roles formalmente configurados

export interface PenaltyAuthorizationConfig {
  policy: PenaltyApplicationPolicy;
  authorizedRoles: DomainUserRole[];
  requirePanelAssignment?: boolean;
}

export interface Rubric {
  id: string;
  editionId: string;
  name: string;
  version: number;
  isLocked: boolean; // Congelada si ya fue evaluada en una ronda activa
  criteria: RubricCriterion[];
  criteriaAggregation: CriteriaAggregationMethod;      // Agregación entre criterios (por juez)
  judgePanelAggregation: JudgePanelAggregationMethod;  // Agregación entre jueces (panel)
  scorePrecisionDecimals: number; // 2 decimales
  penaltyDeductionMethod: PenaltyDeductionMethod;
  penaltyAuthorization: PenaltyAuthorizationConfig;    // Autorización explícita de penalizaciones
}

// --- 5. PARTICIPANTES Y ESTADO EN RONDA ---

export type ParticipantRoundStatus = 'scheduled' | 'checked_in' | 'on_stage' | 'evaluated' | 'absent' | 'disqualified';

export interface Participant {
  id: string;
  editionId: string;
  bibNumber: string;
  name: string;
  type: string; // Tipo configurable por competencia (sin lista fija universal)
  membersCount: number;
  studioOrCountry?: string;
  categoryId: string;
  subcategoryId?: string;
  modalityId: string;
  metadata?: Record<string, unknown>;
}

export interface ParticipantRegistration {
  id: string;
  roundId: string;
  participantId: string;
  orderNumber: number;
  status: ParticipantRoundStatus;
  confirmedAbsent: boolean; // Solo verdadero tras verificación oficial autorizada
  absentConfirmedByUserId?: string;
  absentConfirmedAt?: string;
  absentReason?: string;
  rawLegacyDidNotShow?: boolean; // Preservación del dato histórico previo a la verificación
}

// --- 6. CALIFICACIONES Y PENALIZACIONES ---

export interface CriteriaScoreItem {
  criterionId: string;
  rawScore: number; // Precisión de 2 decimales
}

export interface ScoreSubmission {
  id: string;
  roundId: string;
  participantId: string;
  judgeId: string;
  judgeName: string;
  rubricVersionId: string;
  criteriaScores: Record<string, number>;
  criteriaScoreItems?: CriteriaScoreItem[];
  totalCriteriaScore: number;
  penalty: number;
  penaltyReason?: string;
  netScore: number;
  didNotShowReported: boolean; // Reporte preliminar emitido por este juez
  isConfirmed: boolean;
  submittedAt: string;
  updatedBySuperAdminAt?: string;
  superAdminOverrideReason?: string;
}

export interface PenaltyRecord {
  id: string;
  roundId: string;
  participantId: string;
  appliedByUserId: string;
  appliedByRole: DomainUserRole;
  authorizationType: 'panel_judge' | 'specialized_penalty_judge' | 'technical_admin' | 'superadmin';
  deductionPoints: number;
  reason: string;
  timestamp: string;
}

// --- 7. EMPATES, DELIBERACIÓN Y PODIO ---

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

export interface TieDetection {
  id: string;
  roundId: string;
  tiedScore: number;
  tiedParticipantIds: string[];
  tiedRanks: number[];
  status: TieStatus;
  requiresDebateNotification: boolean;
  resolution?: TieResolutionRecord;
}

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

/** Descarte visual de alertas asociado individualmente al usuario que lo realizó */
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
  dismissedAlerts?: DismissedDebateAlert[]; // Cada descarte asocia voteId con userId
}

// --- 8. RESULTADOS DE LA RONDA Y PUBLICACIÓN ---

export interface DancerRoundResult {
  participantId: string;
  bibNumber: string;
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
  finalNetScore: number;
  rank: number;
  isPodium: boolean;
  isQualified: boolean;
  isAbsent: boolean;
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

// --- 9. AUDITORÍA Y TRAZABILIDAD OFICIAL ---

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
  | 'rubric_locked';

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
```

> **Nota Step 3J (diseño, no implementado):** el `RoundResult` anterior es una vista histórica
> dormida y **no** es la autoridad de resultado. El contrato 3J define un artefacto canónico
> con el mismo nombre conceptual; en código se llamará `CanonicalRoundResult` para evitar la
> colisión (ADR-3J-018). No se renombra en esta ejecución.

---

## 4. Diferencia entre Requisitos Confirmados y Decisiones por Organización

| Dimensión | Requisito Confirmado del Sistema | Decisión Pendiente por Organización (NO APROBADA) |
| :--- | :--- | :--- |
| **Panel de Jueces y Quórum** | Cada ronda tiene su propio panel. Quórum estructurado que distingue cantidad mínima de jueces (`minJudgeCount`) de porcentaje del panel (`minPanelPercentage`). Todos los jueces asignados califican todos los criterios del participante. El progreso se mide contra los asignados a esa ronda. | Cantidad exacta de jueces por ronda. Política de quórum requerida (modo de conteo mínimo vs porcentaje) para declarar válida la ronda. |
| **Escala de Puntuación** | Exactitud a 2 decimales con redondeo matemático consistente (`Round Half Up`). Admite incrementos rápidos (ej. 0.25, 0.50) y entrada manual. | Rango numérico oficial: 5.00 a 10.00, 1.00 a 10.00, o 0 a 100 puntos. |
| **Agregación de Criterios y Jueces** | Separación formal en la rúbrica entre agregación entre criterios por juez (`CriteriaAggregationMethod`: sumatoria, promedio ponderado, promedio simple) y agregación entre jueces del panel (`JudgePanelAggregationMethod`: promedio simple, olímpico, mediana, sumatoria). | Fórmula oficial seleccionada para criterios y para panel de jueces. |
| **Ponderación de Criterios** | Cada criterio almacena su propio factor de peso en la rúbrica versionada. | Distribución de pesos: pesos unitarios iguales (1.0) vs porcentajes diferenciados por criterio. |
| **Penalizaciones y Autorización** | Deducciones auditables separadas del puntaje base. Límite máximo configurable jerárquicamente (`modalidad → categoría → competencia → default 3.00`) resuelto mediante `getEffectiveMaxPenalty` con validación estricta en servidor (HTTP 400 si excede el límite, es negativo o supera 2 decimales; sin recortes silenciosos con `Math.min`). Regla de nota neta: `totalCriteriaScore - penalty >= minScore`. Autorización explícita del rol especializado (`penalty_judge`), administradores o jueces configurada en la rúbrica y asignada a la ronda. | Tabla oficial de faltas reglamentarias y asignación concreta de roles autorizados. |
| **Tipos de Participante** | Tipos configurables por certamen (`ConfigurableParticipantType`), sin restringirse a una lista fija universal. | Catálogo específico de tipos y límites de integrantes admitidos en cada categoría. |
| **Tratamiento de Ausencias** | Un juez no puede eliminar por sí solo al competidor de todo el evento (`didNotShowReported` vs `confirmedAbsent`). Requiere verificación oficial. | Consecuencia reglamentaria: nota 0.00 en la ronda, exclusión de la ronda sin afectar promedios, o descalificación general. |
| **Empates y Deliberación** | Detección de empates a un máximo de 2 decimales; notificación obligatoria únicamente en la ronda final explícita para puestos premiados (podio fijo de 3 puestos y de 0 a 10 medallistas adicionales o cruce de frontera); registro documental de la resolución humana adoptada por los jueces (deliberación o ronda de desempate en vivo). El sistema NUNCA desempata automáticamente ni elige un ganador. Si falta el tipo de ronda o la ronda no es final, no se generan avisos de debate. Descarte de alertas asociado individualmente por usuario sin modificar votos. | Procedimiento formal para registrar la decisión humana de los jueces (deliberación o presentación de desempate en vivo) y puestos asignados. |
| **Rondas y Clasificación** | Jerarquía de rondas con cupos de corte. | Política de arrastre: si la final empieza de cero o si acumula puntuaciones de rondas previas. |

### 4.1. Ejemplos Ilustrativos de Configuración (NO REGLAS FIJAS)
- **Ejemplo A (Inspirado en Cali):** Panel de hasta 10 jueces en categorías élite; escala de 5.00 a 10.00; 10 criterios de igual peso; deliberación obligatoria en empates de podio.
- **Ejemplo B (Inspirado en Danza Urbana):** Panel de 3 jueces en filtros y 5 en finales; escala de 1.00 a 10.00; 4 criterios con pesos diferenciados (30%, 30%, 25%, 15%); resolución de empates mediante ronda de desempate en vivo evaluada por el jurado.

---

## 5. Ruta de Migración Incremental desde los Datos Actuales (Estrategia Provisional)

> [!CAUTION]
> **AVISO DE VALORES PROVISIONALES DE MIGRACIÓN**  
> Todos los valores predeterminados descritos a continuación son **ESTRICTAMENTE PROVISIONALES** y sirven únicamente como adaptador de compatibilidad para no romper los datos de prueba actuales. **No representan decisiones de negocio aprobadas** y deberán ser reconfigurados por los organizadores antes de cualquier uso oficial.

1. **Entidades Raíz Provisionales:**
   - Crear una `Competition` provisional (*"Competencia en Migración"*) y una `CompetitionEdition` provisional (*"Edición Migrada 2026"*).
2. **Asociación de Categorías y Modalidades Existentes:**
   - Vincular las categorías y modalidades de `server_db.json` a la edición provisional, manteniendo sus IDs intactos.
3. **Generación de Rondas Provisionales:**
   - Para cada modalidad que contenga evaluaciones, generar una `Round` provisional (*"Ronda Única / Final Provisional"*, `sequenceOrder: 1`, `type: "final"`).
4. **Rúbrica Provisional:**
   - Generar una `Rubric` v1 provisional basada en `INITIAL_CRITERIA` con escala provisional 5.00–10.00 y promedio aritmético simple, asignándola a las rondas generadas.
5. **Asignación Provisional de Jueces y Quórum:**
   - **Estrategia inicial exclusiva de compatibilidad:** Asignar todos los usuarios con rol `judge` existentes al panel de las rondas generadas con quórum provisional del 100%.
   - **Aclaración crítica:** Esta asignación masiva es **únicamente un puente técnico transitorio**. En el sistema real, cada ronda debe configurar su propio panel independiente (ej. 3, 5, 7 jueces) y su quórum propio.
6. **Preservación y No Conversión Automática de Ausencias:**
   - Si un registro histórico contiene `didNotShow: true`, **NO se convertirá automáticamente en ausencia confirmada (`confirmedAbsent: true`)**.
   - El dato original se preservará en un campo de auditoría `rawLegacyDidNotShow: true`, dejando `confirmedAbsent: false` hasta que un administrador verifique su significado real.
7. **Migración de Calificaciones y Deliberaciones:**
   - Asociar `scores`, `podiumVotes` y `debateMessages` al `roundId` provisional correspondiente, conservando `dismissedDebateVoteIds`.
8. **Respaldo Obligatorio:**
   - Toda migración física en disco creará previamente un archivo timestamped de respaldo (`<archivo>.backup-<timestamp>.json`) mediante `createDatabaseBackup`.
9. **Utilidades de Migración Bidireccional JSON ↔ SQLite (src/server/persistence.ts):**
   - Se encuentran verificadas y cubren el 100% de `ServerDatabaseState` (`auditLog`, `processedOperations`, `users` con `passwordHash`, `scores` con `criteriaScores`, `podiumVotes`, `debateMessages`, etc.) con garantías de atomicidad transaccional y rollback.
   - Preservación exacta del orden ordinal de arreglos mediante la columna indexada `insertion_order` (sin alterar el orden relativo de categorías ni auditoría).
   - Rutas separadas y documentadas para calificaciones:
     * **Ruta A (`ScoreSubmission`):** Validación exhaustiva de campos obligatorios (`id`, `dancerId`, `judgeId`, `judgeName`, `criteriaScores`, `penalty`, `totalCriteria`, `finalScore`, `timestamp`, `confirmed`). Se persisten `total_criteria`, `penalty` y `final_score` como campos obligatorios (no NULL). Si `revision` está ausente, persiste `NULL`; si está presente, exige número finito y rechaza tipos inválidos o no finitos. `timestamp` debe ser fecha ISO 8601 válida y calendáricamente posible (validada con `isValidIsoDateString`).
     * **Ruta B (Registros Históricos):** Detección por `criterionId` / `criterion_id`. Validación obligatoria de identificadores y `score`. Conserva `NULL` en `total_criteria`, `penalty` y `revision` porque el contrato histórico no define dichos conceptos.
   - No fabricación de valores por defecto: registros incompletos persisten `NULL` en columnas opcionales donde el contrato lo permite y mantienen intacto el objeto en `raw_json`, rechazando con error explícito omisiones en campos requeridos.
   - Nota técnica: Si bien `PRAGMA foreign_keys = ON;` está activo a nivel de conexión, el esquema transicional actual no declara cláusulas `FOREIGN KEY (...) REFERENCES ...` para permitir la migración aislada de fixtures históricos; la integridad referencial se formalizará en la fase de esquema relacional definitivo.
   - El almacenamiento activo del servidor continúa siendo `server_db.json` hasta que se planifique el cambio de motor en ejecución.
10. **Abstracción StateStore y JsonStateStore (Etapa 1 de persistencia):**
   - Contrato `StateStore` en `src/server/stateStore.ts` desacopla el servidor HTTP del almacenamiento subyacente.
   - Implementación `JsonStateStore` preserva la semántica sincrónica y atómica de `server_db.json` con respaldos verificados por SHA-256 y detección estricta de corrupción (`DatabaseCorruptError`).
   - `createApp()` admite inyección de `store` preservando compatibilidad retrocompatible y predeterminada con `server_db.json`.
11. **Adaptador Optativo de Persistencia SQLite (SqliteStateStore - Puente de Instantánea Completa):**
   - **Naturaleza del adaptador:** Es una etapa inicial de persistencia SQLite concebida estrictamente como un **puente de persistencia de instantánea completa** (`SqliteStateStore` en `src/server/sqliteStateStore.ts`), implementando el contrato `StateStore`. **No es un repositorio SQL por entidad ni una migración terminada a un modelo relacional en ejecución.**
   - **Mantenimiento del estado mutable de runtime:** Las rutas HTTP de `server.ts` continúan leyendo y modificando `appState` directamente en memoria. `SqliteStateStore` expone una referencia mutable requerida por dichas rutas y persiste la instantánea completa dentro de una transacción SQLite.
   - **Representación canónica y versionada en SQLite:**
     * Se define la tabla canónica `state_snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), schema_version INTEGER NOT NULL, state_json TEXT NOT NULL, updated_at TEXT NOT NULL)`.
     * Preserva con exactitud la totalidad de los 14 campos de `ServerDatabaseState`: campos opcionales (`competition`, `judgeActiveDancers`, `dismissedDebateVoteIds`, `tieResolutions`, `processedOperations`, `auditLog`), el orden ordinal estricto de arreglos, `passwordHash`, números de versión e idempotencia.
     * **Desacoplamiento de las tablas relacionales de migración:** Las 12 tablas relacionales generadas por `migrateJsonToSqlite` (`users`, `categories`, `criteria`, `dancers`, `scores`, `podium_votes`, `debate_messages`, `judge_active_dancers`, `dismissed_debate_vote_ids`, `tie_resolutions`, `processed_operations`, `audit_log`, `_metadata`) pertenecen exclusivamente a las utilidades de migración y exportación en `src/server/sqlitePersistence.ts`. **Dichas tablas relacionales NO se mantienen como fuente de verdad de runtime en esta etapa ni se sincronizan en cada `persist()`**. Si se abre una base de datos proveniente de `migrateJsonToSqlite`, `SqliteStateStore` la lee como formato legado de importación (`exportSqliteToJson`) y canoniza su estado en `state_snapshot` en el primer `persist()`.
   - **Transaccionalidad inmediata y rollback en memoria:**
     * La persistencia en disco se ejecuta bajo una transacción inmediata (`BEGIN IMMEDIATE; ... COMMIT;`).
     * Ante cualquier fallo de serialización o escritura SQL, se invoca `ROLLBACK;` y se restablece en el mismo objeto mutable en memoria el último estado confirmado (`lastCommittedState`), impidiendo que un cambio no persistido quede visible para peticiones posteriores o se presente como confirmado o durable.
   - **Respaldo y restauración seguros:**
     * Respaldo consistente sin copias directas de archivos en caliente mientras el modo WAL está activo: se emplea `VACUUM INTO` hacia un archivo temporal nuevo (`.tmp-*`), seguido de validación rigurosa de integridad (`PRAGMA integrity_check`) y tamaño (> 512 bytes) antes de consolidar el respaldo (`fs.renameSync`). La ruta Node `backup()` no se asume disponible en Node 22.13.
     * Restauración validada: comprueba la integridad y el snapshot del archivo de respaldo antes de alterar el estado vigente, preserva las credenciales (`passwordHash`) de los usuarios activos si el archivo de respaldo proviene de una exportación saneada sin hashes, genera un respaldo previo de seguridad de la base activa y revierte memoria y disco ante fallos.
   - **Cierre limpio:** Al cerrarse el servidor (`server.on('close')`), se libera la conexión SQLite (`store.close()`) y los bloqueos WAL, sin alterar el ciclo de vida del modo predeterminado JSON (donde `close()` es una operación sin efecto).
   - **Compatibilidad y configuración optativa:**
     * `server_db.json` y `JsonStateStore` continúan siendo la configuración predeterminada inalterada. No se activa SQLite por variable implícita ni se tocan datos reales.
     * El servidor JSON arranca en Node.js 20.19+ sin cargar `node:sqlite`.
     * El modo SQLite requiere Node.js 22.13 o posterior y rechaza explícitamente versiones incompatibles con un mensaje descriptivo claro.
   - **Ruta para migrar a operaciones SQL por entidad (Pasos futuros requeridos):**
     * Descomponer el objeto monolítico `appState` en repositorios de dominio por entidad (`UserRepository`, `ScoreRepository`, `AuditRepository`, etc.).
     * Refactorizar las rutas HTTP en `server.ts` para que dejen de mutar objetos globales en memoria y ejecuten transacciones SQL parametrizadas granulares (`INSERT`, `SELECT ... FOR UPDATE`, `UPDATE`).
     * Declarar claves foráneas formales e integridad referencial a nivel de base de datos (`FOREIGN KEY (...) REFERENCES ... ON DELETE CASCADE/RESTRICT`).
   - **Cierre formal del adaptador (READY WITH WARNINGS):**
     * Implementación cerrada y verificada (50 test suites, 275 tests, 0 failures, lint PASS, build PASS).
     * `SqliteStateStore` es un adaptador OPCIONAL; `server_db.json` sigue siendo la fuente de verdad predeterminada.
     * Migración a producción: **NOT PERFORMED**.
     * Warnings conocidos: verificación física en runtime Node 20 pendiente (ejecutado bajo Node 24.18.0), limitación de proceso único en SQLite y escalabilidad de serialización de snapshot completo.

---

## 6. Decisiones Pendientes que Bloquean el Cálculo Oficial y la Publicación

La implementación del motor de cálculo final, la validación del podio y la publicación oficial están **estrictamente bloqueadas** hasta que el comité organizador de la competencia resuelva formalmente:

1. **Escala Oficial de Calificación:** ¿Cuál es el rango numérico permitido (ej. 5.00–10.00 con límite inferior forzado en 5.00 vs 1.00–10.00 vs 0–100)?
2. **Ponderaciones por Criterio:** ¿Todos los criterios aportan el mismo peso (1.0) o existen porcentajes específicos por criterio?
3. **Fórmula de Agregación de Jueces:** ¿Se aplica media aritmética simple, media ponderada, descarte de extremos (olímpico) o suma directa?
4. **Mínimo de Jueces y Quórum por Ronda:** ¿Cuál es el tamaño oficial del panel para cada tipo de ronda y qué quórum mínimo valida la ronda si falta un juez por fuerza mayor?
5. **Protocolo Organizativo de Desempate:** En caso de empate en puestos premiados de la ronda final: ¿cuál es el procedimiento humano que aplicará el panel (deliberación de jurados o ronda de desempate en vivo) y cómo se documentará el acta oficial de resolución? (El sistema nunca resuelve un empate de forma automática ni elige ganadores; los empates en rondas no finales no generan avisos de debate).
6. **Régimen de Penalizaciones:** ¿Cuáles son las deducciones reglamentarias oficiales, qué faltas las causan y qué rol tiene atribución de registrarlas?
7. **Protocolo y Tratamiento de Ausencias:** ¿Qué consecuencia oficial tiene un competidor que no se presenta (nota 0.00 en la ronda, exclusión sin penalizar al promedio de la ronda o descalificación general)?
8. **Cierre de Ronda y Política de Correcciones:** ¿Quién autoriza el cierre y publicación definitiva, y bajo qué acta de auditoría se admitiría una reapertura o corrección posterior?

**Nota de estado (no es una decisión de negocio):** las ocho decisiones anteriores siguen abiertas.
La *semántica de sistema* de la resolución de empate está aprobada y codificada (Step 3I,
`3I-BR-02`; ver §2.7), pero eso no aprueba ninguna de las ocho reglas de competencia. La etapa
siguiente (Step 3J) tiene su alcance **aprobado** (`HG-3J-01 = APPROVED`) y su Architecture
Contract **remediado** en `docs/PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT.md`; la
**implementación sigue bloqueada** hasta una autorización humana independiente y un nuevo
Implementation Authorization Gate. El contrato define autoridad de resultado (`RoundResult`),
finalidad, roster y configuración congelados, frontera de información del juez y cierre de
pruebas/CI. La corrección D3 ratificada por `HG-3J-11` establece que la membresía de
cualificación se calcula con el ranking matemático sin resolución: un empate en la frontera
hace avanzar a todos los empatados, y el orden resuelto solo se usa para presentación. La
decisión 8 conecta además con el diferido `DEFERRED-3I-08`, cuya ampliación y política de
supersesión quedaron ratificadas en `HG-3J-02`; su implementación también está pendiente.

---

## 7. Archivos Afectados en las Siguientes Etapas del Roadmap

| Etapa del Roadmap | Archivos Afectados | Naturaleza del Cambio |
| :--- | :--- | :--- |
| **Etapa 1: Dominio y Tipos** | `src/types/scoring.ts`<br>`src/types/domain.ts` *(nuevo)* | Declaración del contrato de tipos sin alterar la interfaz actual. |
| **Etapa 2: Servidor y Seguridad** *(Completada)* | `server.ts`<br>`src/server/auth.ts`<br>`test/security_and_concurrency.test.ts` | Autenticación HttpOnly, bootstrap protegido por cabecera, migración de cuentas demo y validación de contraseñas. |
| **Etapa 3: Cálculos, Rúbricas y Empates** | `src/utils/scoringCalculations.ts` *(nuevo)*<br>`src/components/PodiumView.tsx`<br>`src/components/JudgeScoringView.tsx`<br>`server.ts` | Funciones puras de cálculo parametrizadas por rúbrica; quórum relativo al panel asignado; desempates por regla de competencia. |
| **Etapa 4: Persistencia y Offline** | `server.ts`<br>`src/services/api.ts`<br>`src/services/storage.ts` *(nuevo)*<br>`src/services/syncQueue.ts` *(nuevo)* | Cola de sincronización durable; idempotencia; soporte LAN sin WAN y almacenamiento local. |
| **Etapa 5: Configuración de Competencias** | `src/components/SuperAdminPanel.tsx`<br>`src/components/AdminPanel.tsx`<br>`src/App.tsx` | UI para crear competencias, rondas, paneles variables de jueces y rúbricas versionadas. |
| **Etapa 6: PWA y Adaptabilidad** | `vite.config.ts`<br>`src/index.html`<br>`src/components/Header.tsx` | Service worker offline, manifiesto PWA e indicadores de estado de red. |
| **Etapa 7: Verificación Preproductiva** | `test/` | Pruebas integrales de cálculos, concurrencia de jurados y recuperación ante caídas. |
