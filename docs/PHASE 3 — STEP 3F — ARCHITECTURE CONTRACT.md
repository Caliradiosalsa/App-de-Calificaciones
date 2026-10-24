# PHASE 3 — STEP 3F — ARCHITECTURE CONTRACT

> **Documento de arquitectura. NO implementa nada.**
> Autoridad de negocio: decisiones D1–D11 aprobadas por el operador humano.
> Paso previo: `PHASE 3 — STEP 3F — BUSINESS & DOMAIN DECISION REPORT` (veredicto `DECISIONS REQUIRED`).
> Step 3E permanece `READY / CLOSED` e invariante.

---

## 1. Executive Summary

Este contrato convierte las decisiones **D1–D11 aprobadas** en un diseño técnico verificable y auditable, listo para una fase de implementación futura.

**Qué aporta Step 3F:** administración de rondas (dominio + API + UI), ciclo de vida de 7 estados con semántica real, congelado coherente del snapshot, **motor de cualificación servidor-autoritativo**, manejo de empate en la línea de corte, gobernanza de mutación/finalidad/reapertura, concurrencia optimista por ronda, política de finalidad de notas, alineación de `roundType`, persistencia/migración, seguridad, auditoría, tests, regresión y documentación.

**Qué queda diferido o fuera:**

```text
DEFERRED   heats/flights/tandas (D4) · scoring ponderado (D9) · rol penalty_judge (D11)
OUT OF SCOPE   arquitectura multi-competencia · cualquier cambio a la autoridad de panel de
               Step 3E · cualquier regla de competencia no aprobada explícitamente
```

**Hallazgo estructural que gobierna el diseño:** el repositorio contiene el patrón
**«configurable pero no ejecutado»** (`qualifyingSlots`, `isQualified`, `weight`,
`criteriaAggregation`, `penalty_judge`, estados `ready`/`deliberating`,
`RoundSnapshot.{qualifyingSlots,additionalMedalists,metadata}`). Step 3F debe decidir por
estructura **cablear o retirarla**; prohíbe mantener campos inertes que engañen al operador
(D5, D10, D11 lo exigen explícitamente).

**Deriva de precondición registrada (no destructiva):** el prompt asumía
`HEAD = ca422e47` con árbol de trabajo sucio (57 entradas). El estado real al empezar este
paso es `HEAD = e4036c6d` con árbol **limpio** (0 entradas). Causa: el commit
`e4036c6 "feat: phase 3 delivery (other agent)"` —junto a 4 commits UI/UX adicionales
(`bbe1890`, `68a439b`, `612438f`, `de02af8`)— commiteó el trabajo de Fase 3 previamente
sin commitear. **Nada fue revertido ni perdido**, `server_db.json` sigue sin trackear y con
su MD5, los 9 commits sobre `origin/main` incluyen los 4 UI/UX originales intactos, y Step 3E
conserva su veredicto (`docs/ROADMAP.md:48`, `PHASE 3 — STEP 3E.md:764`). Ninguna
prohibición de precondición fue violada.

---

## 2. Approved D1–D11 Decisions

| # | Decisión aprobada (autoridad, no reinterpretar) |
|---|---|
| **D1** | **Alcance IN:** administración de rondas, UI de administración, ciclo de vida, congelado correcto de snapshot, cualificación/avance, empate en línea de corte, integridad de mutación/finalidad/reapertura, concurrencia de ronda, finalidad/borrado de notas, alineación de `roundType`, persistencia/migración necesaria, seguridad/autorización, auditabilidad, tests, regresión, documentación. **DEFERRED:** heats, scoring ponderado. **OUT:** multi-competencia, cambios a autoridad de panel de Step 3E, regla no aprobada. |
| **D2** | La cualificación **SÍ** es parte de Step 3F. `qualifyingSlots` = **máximo** nº de participantes que avanzan automáticamente. Servidor-autoritativo; el cliente nunca la determina. Se deriva de: resultados oficiales + configuración congelada + `qualifyingSlots` + comportamiento aprobado de empate de corte. `isQualified` **DEBE** ser un valor canónico a nivel de resultado, **no** campo editable arbitrario. Cualificación ≠ ranking. |
| **D3** | Empate exactamente en la frontera de clasificación → **avanzan AMBOS**. El sistema **NO** inventa criterio secundario (técnica, presencia, creatividad, criterio concreto, antigüedad del juez, ninguna regla Cali/federación no documentada). La deliberación humana sigue siendo autoritativa para la resolución competitiva de empates. |
| **D4** | Heats/flights/tandas → **DEFERRED**. No implementar, no modelos especulativos, no APIs-placeholder. Extensión limpia permitida. |
| **D5** | Todo lo que afecta materialmente los resultados oficiales se congela al volverse autoritativa la ronda: identidad, `roundType`, panel, rúbrica, escala, penalizaciones, reglas de cualificación, `qualifyingSlots`, `additionalMedalists`, configuración de resultados, metadata. Sin campos inertes. Snapshots históricos siguen legibles. No romper Step 3E. |
| **D6** | Configuración que afecta resultados **NO** mutable tras autoritativa. Clasificar campos: mutable en DRAFT / READY / OPEN / inmutable tras OPEN / solo por procedimiento administrativo controlado. **REOPEN:** solo SUPERADMIN, motivo obligatorio, plenamente auditado. **NO borrar** `closedAt/closedBy/publishedAt/publishedBy`. Relación de superación de un resultado publicado debe representarse explícitamente. |
| **D7** | Concurrencia optimista para administración de ronda: `expectedVersion` u equivalente. Token obsoleto → respuesta de conflicto, nunca last-write-wins silencioso. Documentar contrato API y testear conflicto. |
| **D8** | Tras **CLOSED** y **PUBLISHED**: **NO** borrado destructivo de notas. Corrección administrativa es el mecanismo preferido, preservando motivo, historial de revisión, actor, timestamp y auditoría. Reutilizar/extender el mecanismo existente. Todo endpoint destructivo restante: restringir, convertir a seguro, o eliminar si demostrablemente obsoleto. Nunca descartar datos de puntuación históricos en silencio. |
| **D9** | Scoring ponderado → **DEFERRED**. Producción sigue con **media aritmética / modelo simple autoritativo**. No activar `RubricCriterion.weight`, `criteriaAggregation`, agregación ponderada de panel ni helpers dormidos. No cambiar la matemática oficial. Documentar dormidos y garantizar que no afecten resultados por accidente. |
| **D10** | Mantener los **7 estados** con semántica real y explícita: DRAFT (config construyéndose), READY (config pasó la validación requerida), OPEN (oficialmente activa), SCORING (captura/reevaluación controlada), DELIBERATING (se requiere deliberación humana para un empate/decisión aplicable), CLOSED (cierre oficial), PUBLISHED (resultados publicados). Definir transiciones permitidas/prohibidas, roles, operaciones, auditoría, persistencia, reapertura. Sin estados decorativos. |
| **D11** | `penalty_judge` → **DORMANT/DEFERRED**. Sin rol de sesión nuevo, sin flujos de autenticación, sin cambiar el modelo de autoridad de Step 3E. El sistema de penalizaciones existente sigue autoritativo: la administración configura, el juez determina la falta, la aplicación aplica la deducción configurada, la aplicación **NO** infiere faltas. Documentar dormidos y que no afecten autorización. |

---

## 3. Scope

```text
WS-A  Dominio y ciclo de vida de ronda (7 estados con semántica)
WS-B  Administración de ronda (motor + API)
WS-C  UI de gestión de ronda (cliente de la autoridad del servidor)
WS-D  Motor de cualificación/avance (servidor-autoritativo)
WS-E  Persistencia/migración (schemaVersion 3, whitelist, defaults, compat)
WS-F  Seguridad/autorización (3 roles existentes)
WS-G  Auditoría de integridad histórica
WS-H  Tests/regresión + documentación
```

## 4. Out of Scope / Deferred

```text
OUT OF SCOPE
  · Heats / flights / tandas (D4) — sin modelos, sin APIs-placeholder
  · Scoring ponderado (D9) — sin activar helpers dormidos
  · Rol penalty_judge activo (D11) — sin sesión nueva
  · Arquitectura multi-competencia
  · CUALQUIER cambio a la autoridad de panel / identidad de nota / aislamiento de Step 3E
  · Cualquier regla de competencia no aprobada en D1–D11

DEFERRED (registro explícito, ver §22)
  · Punto de extensión limpio para heats futuro (sin funcionalidad)
  · Resolución de los dormidos no cableados en D11/D9
  · DEF-01..DEF-05 heredados de Step 3E (alineación cliente de roundType, whitespace, etc.)
```

---

## 5. Domain Model

```text
Round  (src/types/domain.ts:350-382)
  + version: number                    [NUEVO] token de concurrencia por ronda (D7)
  ~ qualifyingSlots?: number           ya existe; pasa a SER consumido (D2)
  ~ status: RoundStatus (7)            ya existe; gana semántica (D10)
  ~ snapshot?: RoundSnapshot           ya existe; congelado ampliado (D5)

RoundSnapshot  (src/types/domain.ts:333-345)
  ~ qualifyingSlots?                   DECLARADO, hoy nunca poblado → DEBE poblarse (D5)
  ~ additionalMedalists?               DECLARADO, hoy nunca poblado → DEBE poblarse (D5)
  ~ metadata?                          DECLARADO, hoy nunca poblado → DEBE poblarse (D5)
  + qualificationRule?                 [NUEVO] regla de corte congelada (D2/D5)
  ~ {roundId, capturedAt, rulesetVersionId, scoringScale, penaltyDefinitions,
     rubric, judgePanel}               ya poblados y consumidos — se conservan

RoundResultRow (nivel de resultado)
  + isQualified: boolean               [NUEVO, CANÓNICO] derivado por servidor (D2)
                                       NO editable por endpoint arbitrario
                                       NO persistir en ScoreSubmission (las notas son
                                       del juez y tienen revision propia)

QualificationRecord (nivel de ronda)  [NUEVO]
  roundId, computedAt, resultVersionRef, qualifyingSlotsAplicado,
  assignments: [{dancerId, rank, isQualified}], tieAtCut, sourceSnapshotRef
```

**Cadena de dependencia obligatoria (D2/D16):**

```text
Scores
  ↓  calculateRoundResults()   ← ÚNICA autoridad canónica de resultados (D16)
Official Round Results
  ↓  + configuración congelada (RoundSnapshot) + qualifyingSlots + regla de corte (D3)
Qualification Decision        ← servidor; el cliente solo la LEE (D2)
```

---

## 6. Round State Machine

### 6.1 Transiciones AS-IS (implementadas hoy, evidencia)

| Estado | Acción/endpoint | Próximo | Roles | Guard motor | Auditoría |
|---|---|---|---|---|---|
| — | `POST /api/rounds` (`server.ts:6517`) | `draft` | admin,superadmin | `createRound` valida modalidad/panel/cuádruplo de id | `round_created` |
| ≠closed/published | `PUT /api/rounds/:id` (`:6556`) | igual | admin,superadmin | `closed\|published` → 409 (`judgePanelEngine.ts:638`) | `round_updated` |
| `draft` | `DELETE /api/rounds/:id` (`:6577`) | borrada | admin,superadmin | no-draft/snapshot/con notas → 409 (`:684-702`) | `round_deleted` |
| no-lock | `PUT /:id/panel` (`:6616`) | igual | admin,superadmin | `isRoundPanelLocked` → 409 (`:729`) | `judge_panel_updated` |
| **cualquiera** | `POST /:id/panel/lock` (`:6637`) | igual | admin,superadmin | **sin guard de estado** (`:796`) | `judge_panel_locked` |
| no-lock | `PUT /:id/quorum` (`:6676`) | igual | admin,superadmin | locked → 409 (`:823`) | `quorum_updated` |
| draft/ready/open/scoring/deliberating | `POST /:id/open` (`:6711`) | `open` | admin,superadmin | closed/published → 409; snapshot existe → 409 (doble-open `:876`); panel vacío → 400 | ⚠ emite `judge_panel_locked`, **no hay `round_opened`** |
| open/scoring/deliberating | `POST /:id/close` (`:6732`) | `closed` | admin,superadmin | draft/ready → 409 (`:1000`); quórum no satisfecho → 409 `QuorumNotSatisfiedError`; forceClose + motivo ≥10 | `round_quorum_satisfied`+`round_closed` / `quorum_override_requested`+`round_closed` / `round_close_blocked` |
| `closed` | `POST /:id/finalize` (`:6762`) | `published` | admin,superadmin | no-closed → 409 (`:1117`); quórum → 409; **ya published → 200 idempotente** (`:1106`) | `round_published` |
| `closed\|published` | `POST /:id/reopen` (`:6788`) | `scoring` | **superadmin** | motivo ≥10 (`:1167`); otro estado → 409; **borra** `closedAt/By`,`publishedAt/By`,override (`:1184-1196`); snapshot preservado | `round_reopened` |
| open/scoring/deliberating | `POST /:id/emergency-quorum-override` (`:6810`) | `closed` | admin,superadmin | delega `closeRound({forceClose:true})` | idéntico a close forzado |

**Transiciones prohibidas (AS-IS):** doble-open 409 · close sin abrir 409 · finalize sin cerrar 409 · reopen no-superadmin 403 · updateRound sobre closed/published 409 · panel/quorum bloqueados 409 · **envío de nota en closed/published → 409** (`judgePanelEngine.ts:1230-1236`).

**Deuda semántica AS-IS (motivo de D10):**
- `ready` y `deliberating` **nunca se asignan** (solo existen en el tipo `domain.ts:262,265` y en lecturas de guards `:301,:1000`).
- `scoring` **solo** lo asigna `reopenRound` (`:1183`); el camino feliz real es `draft → open → closed → published`.
- **Hueco:** no hay gate positivo de estado para calificar → se aceptan notas en `draft`/`ready`/`deliberating` (`:1230` solo bloquea closed/published). Es lo que mantiene operativas las competencias migradas (ver §20).
- `lockJudgePanel` no tiene guard de estado.
- El subsistema de empates está construido *alrededor* de `deliberating` pero es ortogonal: nada cambia `round.status`.

### 6.2 Máquina de 7 estados DISEÑADA (D10)

```text
(create) ──► DRAFT ──markReady──► READY ──open──► OPEN ──beginScoring──► SCORING
               ▲                   │                 │                      │
               │                   │                 │                      ├──enterDeliberation──► DELIBERATING
               │                   │                 │                      │                          │
               │                   │                 │                      │◄──exitDeliberation───────┘
               │                   │                 └──────────close───────┴──────────close──────────┘
               │                   └──delete (solo draft sin snapshot/notas)                        │
               │                                                                                    ▼
               └──────────────── reopen (SUPERADMIN, motivo ≥10) ◄────────── CLOSED ──publish──► PUBLISHED
                                    (regresa a SCORING; preserva closedAt/publishedAt)                 │
                                                                                                       └─reopen─► SCORING
```

| Estado | Entradas | Salidas | Roles | Operaciones permitidas | Bloqueadas | Auditoría |
|---|---|---|---|---|---|---|
| **DRAFT** | `createRound`; migración legacy (`persistence.ts:506`) | →READY, →OPEN, delete | admin,superadmin | metadata, panel, quórum, delete | close, publish, calificar* | `round_created`; `round_status_changed` |
| **READY** | `DRAFT --markReady-->` | →OPEN, →DRAFT (reedición), delete | admin,superadmin | metadata, panel, quórum, delete, open | close, publish, calificar* | `round_status_changed` |
| **OPEN** | `READY --open-->` (hoy `openRound`: lock+snapshot) | →SCORING, →CLOSED | admin,sup; jueces (notas) | envío de notas, detección de empates | editar panel/quórum (lock de snapshot), publish | `round_opened` **[evento a añadir]** + `judge_panel_locked` |
| **SCORING** | `OPEN --beginScoring-->`; `reopen` (hoy `:1183`) | →DELIBERATING, →CLOSED | admin,sup; jueces | notas, corrección administrativa, resolución de empate | editar panel/quórum | `round_status_changed`; `round_reopened` al reabrir |
| **DELIBERATING** | `SCORING/OPEN --enterDeliberation-->` | →SCORING, →CLOSED | jueces registran resolución (hoy `server.ts:2810` solo jueces); ciclo admin/sup | resolución de empate, mensajes de debate | publish (debe cerrar primero) | `round_status_changed`; `tie_resolved` existente |
| **CLOSED** | `SCORING/DELIBERATING --close-->` (gate de quórum AS-IS) | →PUBLISHED, →SCORING (reopen) | admin,sup; reopen superadmin | publish, reopen, lectura/auditoría | toda calificación, toda edición de config | `round_closed` (+`quorum_override_requested`); `round_quorum_satisfied` |
| **PUBLISHED** | `CLOSED --publish-->` | →SCORING (reopen = despublicar efectivo) | superadmin | lectura/exportación | todo lo demás | `round_published`; `round_reopened` |

**\* Gate de calificación (D6/ADR-3F-006):** el envío de notas pasa de «no closed/published» a **estado positivo permitido** = `OPEN` o `SCORING`. Con carván de compatibilidad legacy (§20).

`ARCHITECTURE DETAIL REQUIRED` (detalle técnico resuelto en ADRs, **no** regla de competencia):
- Gatillo de `OPEN→SCORING` y de entrada/salida de `DELIBERATING` → **ADR-3F-010**.
- Contenido de la validación `DRAFT→READY` → **ADR-3F-010**.

---

## 7. Qualification Model (D2)

**Semántica aprobada:** `qualifyingSlots` = **máximo** de participantes que avanzan.

1. **Cuándo se calcula:** derivación en cada lectura del endpoint de cualificación. El
   refrigerado (`freeze`) ocurre en la **publicación** (transición a `PUBLISHED`), en un
   **recálculo manual administrativo** y al **salir de REOPEN** — nunca como efecto secundario
   de una lectura (Finding D: el log append-only no debe crecer por GETs, AGENTS.md:32).
2. **Qué versión de resultado consume:** exclusivamente `calculateRoundResults()` con el panel congelado del snapshot (mismo camino que la resolución de empate canónica).
3. **Origen de `qualifyingSlots`:** `snapshot.qualifyingSlots ?? round.qualifyingSlots` (fallback de lectura, §9).
4. **Uso del valor congelado:** se interpreta como **máximo**. Si `participants < slots`, avanzan todos (prueba Top-N con menos participantes).
5. **Detección del corte:** posición del último clasificado según ranking canónico; un empate **en** la frontera se detecta comparando el puesto del primer no-clasificado con el último clasificado.
6. **Generación de `isQualified`:** `rank <= qualifyingSlots` → `true`; los empatados **exactamente en** la frontera → **ambos `true`** (D3). La clasificación es un subconjunto del ranking, jamás lo reemplaza.
7. **Persistencia:** colección de nivel de ronda `qualifications[roundId]` (refrigerada al publicar) + `isQualified` materializado en la fila de resultado. **NO** en `ScoreSubmission`.
8. **Auditoría:** `qualification_calculated` (derivación) y `qualification_resolved` (refrigerado, con `previousValue` si se recalcula) se emiten **solo en computaciones que cambian estado** — publicación, recálculo manual, salida de REOPEN. La derivación de lectura **no** audita (Finding D).
9. **Supervivencia a reload:** entrada en whitelist (§16) + `schemaVersion: 3`.
10. **Reproducibilidad histórica:** misma entrada (scores + snapshot + slots + regla) → misma salida; el registro refrigerado conserva `resultVersionRef` y `sourceSnapshotRef`.

```text
ARCHITECTURE DETAIL REQUIRED (no inventar, D3–D15):
  · ¿Visibilidad del endpoint de cualificación (juez durante la ronda / solo tras publicar)?
  · Tratamiento del participante ausente en el cómputo del corte (más allá de "no clasifica").
  · Si un round re-publicado recalcula o re-utiliza el registro refrigerado previo (→ §10, D6).
```

---

## 8. Cut-line Tie Model (D3)

```text
qualifyingSlots = 5      posiciones: 1,2,3,4,5,5,7
    ⇒ participantes en el puesto 5: AMBOS clasificados  (isQualified = true para ambos)
    ⇒ NO se inventa criterio secundario automático
    ⇒ NO se usa técnica / presencia / creatividad / total de un criterio
      / antigüedad del juez / regla Cali o federación no documentada
```

- El resultado de la clasificación **queda empatado** en el corte: el modelo lo expresa como `tieAtCut: true` en el registro refrigerado, no como una desempate silenciosa.
- **Precedencia D2/D3 explícita:** `qualifyingSlots` es el **máximo** de avance normal, pero cuando el empate está **exactamente en** la frontera, D3 (expansión de ambos empatados) prevalece sobre el máximo: el corte se expande hacia abajo sin criterio alguno, y el número real de clasificados queda registrado en el registro refrigerado (`qualifiedCount`). La expansión nunca se usa para **promover** a nadie por encima de la frontera.
- La **deliberación humana** sigue siendo autoritativa para la resolución competitiva del empate (`tieResolutions`, jueces únicamente). El sistema registra la decisión; **nunca la sustituye por algoritmo**.
- La regla de expansión en el corte está **congelada** en el snapshot (`qualificationRule`), por lo que la misma ronda reproduce siempre la misma clasificación.
- `detectTies` actual está **acotado al podio** (`lastAwardedRank = 3 + additionalMedalists`, `scoringCalculations.ts:638-640`; `requiresDebateNotification` en `:746`). **Diseño:** la detección de corte de cualificación es una comprobación **independiente** del motor de cualificación (frontera `rank <= slots`), no una ampliación de la detección de empates de podio. No se modifica el semántica de podio de Step 3E.
- Discrepancia documental a corregir: `docs/PROJECT_CONTEXT.md:38` promete empates en "podio o corte de clasificación"; hoy no existe el segundo supuesto. Queda alineado por este contrato.

---

## 9. Snapshot Model (D5)

**Congelado en `openRound` (único escritor, `openRound` → `createRoundSnapshot`, `scoring.ts:591-655`):**

| Campo | Estado actual | D5 |
|---|---|---|
| `roundId`, `capturedAt`, `rulesetVersionId`, `rulesetVersionName` | poblado | conservar |
| `scoringScale`, `penaltyDefinitions`, `rubric`, `judgePanel` | poblado y **consumido** | conservar (invariante Step 3E) |
| **`qualifyingSlots`** | declarado, **nunca poblado** (`domain.ts:342`) | **DEBE poblarse** |
| **`additionalMedalists`** | declarado, **nunca poblado** (`:343`) | **DEBE poblarse** |
| **`metadata`** | declarado, **nunca poblado** (`:344`) | **DEBE poblarse** |
| **`qualificationRule`** | no existe | **NUEVO** — regla de corte congelada (D3) |
| identidad de ronda + `roundType` | no está en el snapshot | **añadir** (D5 exige identidad y tipo congelados) |

**Compatibilidad de lectura (snapshots históricos):** todo consumidor lee
`snapshot.X ?? round.X ?? (modality|category).X ?? default`. La ausencia significa
«esta ronda se abrió antes de existir el congelado de cualificación»: es un **hecho sobre
el momento de captura, nunca un error**. El guard anti-recaptura de `openRound`
(`judgePanelEngine.ts:876-880`, T80) garantiza que snapshots viejos **nunca** se
reescriben, por lo que el fallback es permanente y no un parche transitorio.

**Prohibido (invariante Step 3E):** `snapshot.judgePanel` sigue siendo la única autoridad de
panel; nunca sustituido por el panel vivo de modalidad, incluso vacío.

---

## 10. Mutation / Finality / Reopen Model (D6, D8)

### 10.1 Clasificación de campos por estado

| Campo | DRAFT | READY | OPEN | SCORING | DELIBERATING | CLOSED | PUBLISHED |
|---|---|---|---|---|---|---|---|
| `name`, `scheduledStartTime`, `actualStartTime` | ✏️ | ✏️ | ✏️ | ✏️ | ✏️ | 🔒 | 🔒 |
| `sequenceOrder` | ✏️ | ✏️ | 🔒* | 🔒* | 🔒* | 🔒 | 🔒 |
| **`qualifyingSlots`**, regla de corte | ✏️ | ✏️ | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 |
| `judgePanel`, `quorum` | ✏️ | ✏️ | 🔒 (lock) | 🔒 | 🔒 | 🔒 | 🔒 |
| `roundType` (hoy inmutable por omisión de payload) | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 |
| snapshot, scores, resultados | — | — | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 |

`*` **Architecture detail → ADR-3F-006:** `sequenceOrder` altera el orden de exposición de resultados; clasificado como **inmutable tras OPEN** por coherencia con «no altera el significado de los resultados oficiales». `name`/horarios permanecen editables porque no alteran la matemática.

**Razón:** `qualifyingSlots` decide quién avanza → afecta resultados oficiales → **inmutable tras OPEN** (cierra el hueco AS-IS donde `updateRound` lo edita en `open/scoring`, `judgePanelEngine.ts:638,650-651`).

### 10.2 REOPEN (D6)

```text
ROL        solo SUPERADMIN (doble gate: ruta + motor, AS-IS)
MOTIVO     obligatorio, ≥ 10 caracteres (AS-IS)
AUDITORÍA  round_reopened con previousValue COMPLETO
PRESERVAR   closedAt, closedByUserId, publishedAt, publishedByUserId
            NUNCA se borran del estado; pasan a bloque de historial
SUPERACIÓN  si un nuevo resultado supera uno publicado, la relación se representa
            explícitamente: PublicationHistoryEntry { previousPublishedAt,
            previousPublishedByUserId, supersededAt, supersededByUserId, reason }
```

Diseño: `Round` conserva los marcadores originales de cierre/publicación **y** añade
`publicationHistory: PublicationHistoryEntry[]` (append-only por reapertura). El «borrado»
AS-IS (`judgePanelEngine.ts:1184-1187`) pasa a **transferir** al historial, no a destruir.

### 10.3 Finalidad de notas (D8)

```text
DELETE /api/scores/:id  (server.ts:3643-3655, AS-IS: superadmin, sin guard, SIN auditoría)
    + gate de finalidad: si la ronda resuelta (resolveScoringRound / isScoreInRound,
      NO igualdad ingenua de roundId — las notas legacy no lo tienen) está en
      CLOSED o PUBLISHED → 409 { error, conflict: { scope:'score_finality',
      roundId, roundStatus } } apuntando a corrección administrativa
    + permitido solo en OPEN/SCORING o ronda no resoluble (legacy)
    + 404 si el id no existe (hoy devuelve 200)
    + **LÍMITE INQUEBRANTABLE de D8 (Finding C):** NO existe ninguna vía destructiva
      para notas de ronda CLOSED ni PUBLISHED, bajo ninguna resolución ni rol. El escape
      hatch de §10.3 queda acotado EXCLUSIVAMENTE a rondas en OPEN/SCORING o con ronda no
      resoluble (legacy); cualquier excepción sobre CLOSED/PUBLISHED es `OUT OF SCOPE`.
```

**Corrección administrativa = mecanismo preferido (ya satisface D8):**
`PUT /api/scores/:id` (`:3147-3320`) y `POST /api/scores/administrative-correction`
(`:3323-3561`) conservan **motivo obligatorio, `revision+1`, actor, timestamp y auditoría
`score_override` con before/after**. Se **reutilizan y extienden**; no se crea un sistema
paralelo.

---

## 11. Concurrency Model (D7)

**Hueco verificado:** `Round` **no tiene campo `version`** (`domain.ts:350-382`); el `version`
devuelto hoy es el **global** `appState.version`, que cambia por mutaciones ajenas
(p.ej. enviar una nota, `server.ts:1682`) → **inutilizable como token**.

**Diseño:**

```text
Round.version: number   [NUEVO]  inicializado 0/1; opcional en el tipo por compatibilidad
  incrementado en TODA mutación: updateRound, deleteRound, updateJudgePanel,
  lockJudgePanel, updateQuorumRequirement, openRound, closeRound, finalizeRound,
  reopenRound
  devuelto como round.version en mutaciones y en payloads GET

expectedVersion: número  [OPCIONAL inicialmente, OBLIGATORIO para la UI 3F]
  aceptado en las 10 mutaciones (PUT/DELETE /:id, PUT /panel, /panel/lock,
  PUT /quorum, POST open/close/finalize/reopen/emergency-quorum-override)
  NO en POST /api/rounds (no hay versión previa), NO en GETs

Token obsoleto → HTTP 409, espejo del patrón de notas (server.ts:1583-1602):
  { error, conflict: { scope:'round_version', roundId, expectedVersion,
    currentVersion, currentRound, attemptedPatch } }
  + scope 'round_missing' para ronda inexistente (análogo a score_missing)
  + 'round_version_conflict' como `code` nuevo (convención nueva, NO reutilización)
```

**Compatibilidad:** opcional al inicio — `test/step3e…test.ts:997,1007,1064,1082` envían
mutaciones de ronda sin versión; hacerlo obligatorio rompería clientes REST existentes.
`ARCHITECTURE DETAIL REQUIRED`: semántica de re-sincronización del mismo escritor (las
notas la resuelven vía `isAdministrativeCorrection`, `server.ts:1531-1551`; las rondas no
tienen marcador equivalente por versión).

---

## 12. Score Finality

Ver §10.3. Resumen contractual:

```text
CLOSED     → borrado destructivo BLOQUEADO (409 finality) · corrección permitida
PUBLISHED  → borrado destructivo BLOQUEADO (409 finality) · corrección permitida
OPEN/SCORING → borrado permitido (superadmin) + 404 si no existe
Corrección  → SIEMPRE: motivo + revision + actor + timestamp + audit append-only
```

## 13. Results Authority

```text
Scores → calculateRoundResults() [ÚNICA autoridad, roundResults.ts:110]
      → Official Round Results
      → Qualification Decision (servidor)
```

- **Prohibido** motor de resultados competidor, ranking duplicado en React, cálculos de podio independientes.
- La cualificación **consume** resultados canónicos; jamás reimplementa ranking.
- Dormidos que deben permanecer inactivos (D9): `aggregateJudgeCriteria` (`scoringCalculations.ts:218`),
  `aggregateJudgePanelScores` (`:312`), `RubricCriterion.weight`, `criteriaAggregation`,
  `judgePanelAggregation`, `penaltyDeductionMethod`. Hoy la producción usa media aritmética
  (`server.ts:562`, `roundResults.ts:251`) — **no se cambia en Step 3F**.

---

## 14. API Contract

**17 endpoints existentes.** Clasificación:

| Endpoint | Acción | Cambio |
|---|---|---|
| GET summary, GET /api/rounds, GET /:id, GET /:id/panel, GET /:id/quorum, GET /:id/quorum/status | REUSE-AS-IS | ninguno (añadir `version`/`qualifyingSlots` en payloads no destructivo) |
| POST /api/rounds | REUSE-AS-IS | — |
| PUT /:id, DELETE /:id, PUT /panel, POST /panel/lock, PUT /quorum, POST open, close, finalize, reopen, emergency-quorum-override (10) | CONTRACT-CHANGE | +`expectedVersion` opcional (§11); gates de estado por §6.2; `lockJudgePanel` gana guard de estado |
| **`GET /api/rounds/:id/qualification`** | **NUEVO (genuinamente requerido, D2)** | servidor-autoritativo, DERIVADO de `calculateRoundResults` + snapshot; devuelve ranking con `isQualified`, `tieAtCut`, `qualifyingSlotsAplicado`, `sourceSnapshotRef` |

**Verificación:** `grep "qualif" server.ts` → **0 matches** hoy. No existe ningún endpoint de
cualificación; tampoco hay cálculo de resultados del lado del servidor para resultados (solo
la comprobación de empates dentro del endpoint de desempate, `server.ts:2920`).

**Códigos de estado:** se reutiliza la convención AS-IS (`400` dominio, `403` rol/panel,
`404` no encontrado, `409` inmutabilidad/conflicto de concurrencia/quórum, `429` límite de
debate). `JudgePanelImmutabilityError→409`, `QuorumNotSatisfiedError→409`,
`JudgePanelDomainError→400` (`judgePanelEngine.ts:55-74`).

`ARCHITECTURE DETAIL REQUIRED` (§7): visibilidad del endpoint de cualificación.

## 15. UI Architecture

Cliente puro de la autoridad del servidor — **sin lógica de negocio duplicada en React**.

```text
src/services/api.ts   + wrappers /api/rounds*   [HOY: 0 referencias a /api/rounds]
```

Componentes previstos:
- `RoundAdminPanel` — lista de rondas (filtros `modalityId`/`status`), selector, detalle.
- Controles de ciclo de vida: marcar READY, OPEN, CLOSE, FINALIZE, REOPEN (REOPEN oculto
  salvo `superadmin`, con diálogo de motivo ≥10).
- Visibilidad: panel de jueces (resuelto por el servidor), quórum, configuración,
  **cualificación**, historial/auditoría.
- **Manejo de conflicto:** ante 409 `round_version` → diálogo de superposición que muestra
  versión vigente vs intento y deja elegir al administrador (espejo de
  `ScoreConflictDialog`, sin opción preseleccionada).
- Estados de error y vacíos; límites de autorización visibles.

Selección de ronda **ya existente en modo lectura** (`PodiumView.tsx:128-144`,
`ResultsExportCenter.tsx:226-233`) — se reutiliza, no se duplica.

## 16. Persistence / Migration

```text
schemaVersion 2 → 3            + migrateStateV2ToV3 encadenado en server.ts:835
                               (hoy: return migrateStateV1ToV2(base))
WHITELIST base (server.ts:797-833) + entrada para la nueva colección `qualifications`
                               ← SIN ELLA LOS DATOS SE PIERDEN EN SILENCIO AL RELOAD
AppDatabaseState (scoring.ts:353-378) + campo tipado
createRoundSnapshot (scoring.ts:641-652) + qualifyingSlots/additionalMedalists/metadata/
                               identity+roundType/qualificationRule
Default en la síntesis V1→V2 (persistence.ts:493-522) solo para estados ya migrados
                               ← NO se reescribe el cuádruplo legacy
migrateStateV1ToV2: NO tocado (su guard es igualdad `=== 2`, p360)
SQLite: SNAPSHOT_SCHEMA_VERSION se mantiene (el blob es JSON completo);
       validateSnapshotDatabase debe conocer la nueva colección
       (los conteos ya omiten judge_active_dancers/dismissed_debate_vote_ids/
        tie_resolutions — deuda preexistente registrada)
```

**Regla de compatibilidad de snapshots:** lectura con fallback (§9). **Nunca** re-capturar.

**Decisión de forma (ADR-3F-002):** cualificación refrigerada como **colección de nivel de
ronda** (`qualifications[roundId]`), NO como campo en `ScoreSubmission` — las notas son del
juez y tienen `revision` propia: persistir `isQualified` ahí permitiría que la escritura de un
juez mutara clasificación (D2 lo prohíbe).

## 17. Security

```text
Roles de sesión:  judge | admin | superadmin     (scoring.ts:78)  — SIN cambios
Lectura de ronda: sesión autenticada (GETs)  — AS-IS
Escritura config/ciclo: admin + superadmin      — AS-IS
REOPEN + borrado destructivo: superadmin        — AS-IS
Autorización de juez: panel CONGELADO del snapshot vía
  validateJudgeScoringAuthorization (judgePanelEngine.ts:1220-1285)
  orden: closed/published→409 · panel vacío→400 · fuera de panel→403
        · modalidad/categoría ajena→403            — INVARIANTE Step 3E
penalty_judge: DORMANTE (no sesión, no endpoint)  — D11
`authorizedPenaltyJudgeIds`: almacenado, no consultado en calificación → documentar dormido
`DELETE /api/rounds/:id` admin+solo-draft (no toca datos publicados) — conservar
```

`ARCHITECTURE DETAIL REQUIRED`: ¿deben los jueces ver `qualifyingSlots` y metadatos de
todas las modalidades vía `GET /api/rounds`?

## 18. Audit

Append-only vía `appendAuditEntry` / `appendAudit` (AGENTS.md:32). **Mecanismo único, sin
paralelo.**

```text
YA EMITIDOS   round_created · round_updated · round_deleted · judge_panel_updated
              judge_panel_locked · quorum_updated · round_quorum_satisfied
              round_quorum_failed(dormant) · round_closed · round_close_blocked
              quorum_override_requested · round_published · round_reopened
              score_override · tie_resolved
A CONECTAR    round_status_changed  (declarado, nunca emitido, domain.ts:768)
              round_finalized       (declarado, nunca emitido, domain.ts:836)
A AÑADIR      round_opened (hoy openRound emite solo judge_panel_locked, engine:910)
              round_deliberation_entered / round_deliberation_exited
              round_deliberation_overridden (cierre por override sin resolver el empate;
              se emite JUNTO a round_closed y NO sustituye a quorum_override_requested,
              que es exclusivamente de cuórum)
              qualification_calculated · qualification_resolved
              score_deleted (solo si sobrevive una vía destructiva, §10.3)
              version_conflict  (registro de conflicto de concurrencia de ronda)
```

`previousValue`/`newValue` siempre; en REOPEN incluir los marcadores transferidos al
historial (hoy omite `closedAt/publishedAt`, `engine:1204-1208` → se corrige).

## 19. Testing Strategy

**Baseline documentado (NO ejecutado en este paso):** `docs/ROADMAP.md:59-60` →
`npm test 668/668 · test:all 669/669 · browser 1/1 · lint PASS · build PASS · Step 3E 52/52`,
`failures 0 · cancelled 0 · skipped 0`. Regresión obligatoria: **las 52 pruebas de
`test/step3e_judge_panel_and_quorum_engine.test.ts` deben seguir verdes.**

| Categoría | EXISTING (extender) | NEW (solo nombre) |
|---|---|---|
| Lifecycle | T17, T80 doble-open, T38/T39/T57 close, T40/T72/T81, T51 reopen, T73 | `round_lifecycle_status_transitions.test.ts`, `round_deliberating_status_transition.test.ts`, `round_invalid_transition_matrix.test.ts` |
| Snapshot | T17, T75, T78, step3d:912, step3b:1310/1569, T80 | `snapshot_freezes_qualification_config.test.ts`, `snapshot_survives_restart.test.ts`, `legacy_snapshot_read_compat.test.ts` |
| Cualificación | — (no existe) | `qualification_top_n_derivation`, `qualification_fewer_participants_than_slots`, `qualification_exact_cut`, `qualification_tie_at_cut`, `qualification_multiple_tied_at_cut`, `qualification_persistence_round_trip`, `qualification_reproducibility`, `qualification_not_arbitrarily_editable` |
| Concurrencia | `optimistic_concurrency_revision.test.ts`, `conflict_discard_local_state.test.ts` | `round_expected_version_concurrency.test.ts` |
| Finalidad | T33 notas bloqueadas, `judge_isolation…:481,510` corrección, `audit_trail` | `score_delete_finality_closed_published.test.ts`, `correction_audit_row_present.test.ts` |
| Integridad histórica | `audit_trail.test.ts` | `reopen_preserves_publication_history`, `previous_published_result_traceable`, `superseded_qualification_identifiable` |
| Seguridad | T54, T55, T32, T70, T77, B4 | `qualification_api_authorization.test.ts` |
| Regresión | step3e 52 · step3a migración/snapshot · `json_state_store` · `persistence_and_recovery` · `code_review_regressions` · `restore_credentials_regression` | `schema_v3_migration_legacy_quadruple_unchanged.test.ts` (v1→v3 produce filas byte-idénticas para rondas legacy) |

**Cubrir huecos de persistencia detectados:** hoy los fixtures de
`persistence_and_recovery.test.ts` y `json_state_store.test.ts` **no contienen `rounds`/`roundSnapshots`**
→ una regresión de la whitelist no se detectaría. Añadir round-trip de ronda+snapshot.

## 20. Backward Compatibility

**Cuádruplo legacy protegido:** `(id = round-${cat}-${mod}, legacyRoundKey, ruleset-legacy-v1,
sin snapshot)` — `persistence.ts:492-522`, predicado `isLegacyDefaultRound`
(`roundScope.ts:59-67`). **No se reescribe.**

Puntos de fricción de una máquina más estricta (diseño de compatibilidad):

| # | Conflicto | Regla de compatibilidad diseñada |
|---|---|---|
| C1 | Notas en ronda `draft` legacy (AS-IS acepta: gate solo bloquea closed/published, `:1230`) → rompería el juicio de competencias migradas | **Carván:** `isLegacyDefaultRound` en `draft` sigue siendo autorizado para calificar (equivalente a OPEN solo para el gate de notas) |
| C2 | Panel legacy vacío + validación READY estricta → ronda jamás «abierta» | READY acepta `panelSource: 'modality_fallback'` para rondas legacy, o copia `modality.assignedJudgeIds` en migración documentada |
| C3 | Notas históricas sin `roundId` bloquean el panel de la ronda legacy (`:331-335`) | Omitir/grandfather de la re-validación de panel en READY para `isLegacyDefaultRound` con notas |
| C4 | Resolución de ronda prefiere `open|scoring` (`:363-479`) → nuevos estados READY/DELIBERATING alteran «sin ronda activa» | Mantener la lista de precedencia explícita y estable ante estados nuevos |
| C5 | Identidad de desempate legacy = `${cat}_${mod}` (`server.ts:2845-2848`) | Aceptar `legacyRoundKey` en la ruta de deliberación/empate |
| C6 | Migración asigna `draft` deliberadamente (`persistence.ts:500-506`) | **No** auto-promover rondas legacy a READY/OPEN en carga |
| C7 | `deleteRound` solo-draft (`:684`) | Acoplar C1/C6 para no cambiar semántica de borrabilidad |
| C8 | Todos los predicados dependen del cuádruplo completo | Los gates nuevos se enganchan a `isLegacyDefaultRound`, **nunca** a forma de id o estado aislado |

## 21. Risks

```text
R1  Silencio de la whitelist: colección nueva no listada → datos perdidos al reinicio (server.ts:797-833)
R2  Gate positivo de calificación rompe competencias migradas si no se aplica C1
R3  `expectedVersion` opcional → la UI puede mostrar falsa seguridad si un cliente lo omite
R4  Refrigerado de cualificación vs. recálculo tras REOPEN: resultados publicados previos
    deben permanecer trazables (D6) — relation model §10.2
R5  `DELETE /api/scores/:id` es hoy destructivo, sin auditoría y sin guard — riesgo activo
    preexistente; Step 3F lo cierra, no lo amplía
R6  Añadir estados READY/DELIBERATING cambia el significado de "sin ronda activa" (C4)
R7  Activar los campos dormidos de D5/D10 sin retirar los no cableados → doble verdad
R8  Cambiar la matemática oficial por error (D9 prohíbe) — protegido por regresión
R9  Volumen de tests nuevos frente a plazo; la regresión de Step 3E es innegociable
```

## 22. Deferred Items

```text
DEFERRED-3F-01  Heats / flights / tandas (D4) — sin modelo, sin API, punto de extensión limpio
DEFERRED-3F-02  Scoring ponderado (D9) — helpers/weights/config permanecen dormidos e
                documentados; no pueden afectar resultados
DEFERRED-3F-03  Rol penalty_judge (D11) — permanece dormido; no afecta autorización
DEFERRED-3F-04  Heredados Step 3E: DEF-01 (alineación cliente de roundType),
                DEF-02 (whitespace domain.ts), DEF-03 (política de panel vacío no homogénea),
                DEF-04 (R12 sandbox), DEF-05 (cita de línea)
DEFERRED-3F-05  Deuda SQLite preexistente: conteos de validación incompletos;
                migración sobre datos reales sin ejecutar (AGENTS.md:27)
DEFERRED-3F-06  Estados `ready`/`deliberating` que D10 cablea — si la implementación decide
                no activar alguno, retirarlo explícitamente (no dejarlo decorativo)
```

## 23. ADRs

| ADR | Título | Decisión |
|---|---|---|
| **ADR-3F-001** | Step 3F Scope | Se adopta D1 íntegro: IN = administración/ciclo de vida/UI/snapshot/cualificación/corte/finalidad/concurrencia/persistencia/seguridad/auditoría/tests/docs; DEFERRED = heats + ponderado; OUT = multi-competencia + autoridad Step 3E + reglas no aprobadas. Evidencia: sin definición autoritativa previa en repo (0 hits en `ANTIGRAVITY_PROMPTS.md`). |
| **ADR-3F-002** | Qualification Model | Cualificación **servidor-autoritativa y derivada** de `calculateRoundResults` + snapshot + `qualifyingSlots` (máximo) + regla de corte. `isQualified` canónico a nivel de resultado. Refrigerado en `PUBLISHED` como colección `qualifications[roundId]` (nivel de ronda, **no** en `ScoreSubmission` para no permitir que un juez la mute). Ranking ≠ cualificación. |
| **ADR-3F-003** | Cut-line Tie Policy | Empate exactamente en la frontera → **ambos clasificados**. Sin criterio secundario automático. `tieAtCut` expuesto en el registro. Detección de corte **independiente** de la detección de empates de podio (no se toca el semántica de podio Step 3E). Regla congelada en snapshot. Deliberación humana sigue siendo autoritativa. |
| **ADR-3F-004** | Heats Deferred | Sin modelos, APIs o placeholders. Punto de extensión: la abstracción de `participantAssignment` queda fuera; si en futuro se añade, se hará en fase propia con su ADR. |
| **ADR-3F-005** | Snapshot Freeze | `openRound` sigue siendo el único congelador. Se amplía el snapshot a: identidad de ronda, `roundType`, `judgePanel`, `rubric`, `scoringScale`, `penaltyDefinitions`, `qualificationRule`, `qualifyingSlots`, `additionalMedalists`, configuración de resultados, `metadata`. Lectura con fallback `snapshot ?? round ?? modality/category` para snapshots históricos. Anti-recaptura intacto (T80). |
| **ADR-3F-006** | Round Mutation / Reopen | Clasificación por estado de §10.1: `qualifyingSlots`/regla de corte inmutables desde OPEN; `sequenceOrder` inmutable desde OPEN; `name`/horarios editables hasta CLOSED. REOPEN: superadmin + motivo ≥10 + auditoría completa; **`closedAt/By` y `publishedAt/By` se conservan** en `Round` y se añade `publicationHistory[]` con relación de superación. `lockJudgePanel` gana guard de estado. |
| **ADR-3F-007** | Round Optimistic Concurrency | `Round.version` nuevo + `expectedVersion` opcional en 10 mutaciones; 409 con `conflict.scope='round_version'` espejoando el patrón de notas; `appState.version` global **no** se usa como token. Obligatorio solo para la UI 3F. |
| **ADR-3F-008** | Score Finality | Borrado destructivo bloqueado en CLOSED/PUBLISHED (409 `score_finality`); permitido en OPEN/SCORING con 404 para id inexistente; resolución de ronda reutiliza `resolveScoringRound`/`isScoreInRound` (compat legacy). Corrección administrativa = mecanismo preferido y ya conforme (motivo+revisión+actor+timestamp+auditoría). Cualquier escape hatch destructivo requiere `ARCHITECTURE DETAIL REQUIRED` antes de existir. |
| **ADR-3F-009** | Weighted Scoring Deferred | Media aritmética sigue autoritativa (`server.ts:562`, `roundResults.ts:251`). `weight`, `criteriaAggregation`, `judgePanelAggregation`, `penaltyDeductionMethod`, `aggregateJudgeCriteria`, `aggregateJudgePanelScores` permanecen dormidos, documentados y **sin ruta de activación accidental** (ningún endpoint de notas los lee). No se altera matemática oficial en Step 3F. |
| **ADR-3F-010** | Seven-State Lifecycle | Se mantienen los 7 estados con semántica D10. Transiciones de §6.2. **Diseños:** (i) `DRAFT→READY` = validación estructural de configuración (panel resoluble — aceptando `modality_fallback` en legacy —, quórum ≤ panel, rúbrica/escala resolubles, `qualifyingSlots` ≥ 0, `modalityId` válido); (ii) `READY→OPEN` = mecanismo actual `openRound` (lock + snapshot); (iii) `OPEN→SCORING` = primer envío de nota aceptado (gatillo observable ya existente, sin regla nueva); (iv) `DELIBERATING` se entra cuando `hasDebateTies === true` al intentar cerrar (`scoringCalculations.ts:764`) y se sale registrando `tieResolutions[roundId]`; cerrar con empate aplicable sin resolver → 409 (coherente con «la deliberación es requerida»).
     **Salida de emergencia del bloqueo (Finding B):** como el quórum ya tiene `forceClose`+motivo
     ≥10 (`server.ts:6732`, `judgePanelEngine.ts:1010-1021`), el cierre bloqueado por empate no
     resuelto admite el mismo **override administrativo** `forceClose`+motivo ≥10, **solo
     admin/superadmin**, con auditoría `quorum_override_requested`/`round_closed` +
     `round_deliberation_overridden`. El override **cierra el ciclo sin resolver el empate**;
     **NO** determina clasificados: la regla de corte D3 (expansión de ambos empatados en la
     frontera) se aplica igual. Además, las rondas heredadas con empates históricos sin resolver
     se **grandfatheran** (no se bloquea su cierre retroactivamente).
     **DRAFT→OPEN permanece permitido** (Finding A): `markReady` es el camino recomendado y
     documentado, pero `DRAFT --open--> OPEN` **no se prohíbe**, y en particular **es obligatorio
     para `isLegacyDefaultRound`** porque C6 prohíbe auto-promoverlas en carga y C1 permite
     calificarlas: sin esta vía quedarían permanentemente sin cerrar ni publicar. (v) `scoring` en DELIBERATING bloquea envío de notas pero **permite** corrección administrativa y resolución de empate. Los gates de calificación pasan a positivos (`OPEN|SCORING`) con carván legacy C1. `round_status_changed` deja de estar dormido; se añade `round_opened`. |
| **ADR-3F-011** | Penalty Judge Deferred | `penalty_judge` permanece en vocabulario de dominio sin sesión, sin endpoint y sin efecto en autorización. `authorizedPenaltyJudgeIds` se documenta como dormido (solo valida a quién se puede **listar** en el panel). Política vigente: administración configura, juez determina la falta, aplicación aplica la deducción configurada, la aplicación **no infiere** faltas. |

**No hay ADR de reglas de competencia:** número de jueces, porcentajes de quórum, criterios
de desempate, pesos, valores de penalización y reglas Cali/federación **no se fijan aquí**
(AGENTS.md:7). Los que D1–D11 dejaron abiertos permanecen como
`ARCHITECTURE DETAIL REQUIRED` marcados en §7, §11, §14, §17.

## 24. Implementation Workstreams

```text
WS-A  Dominio/ciclo de vida     ADR-3F-006, ADR-3F-010 · depends: ninguno
WS-B  Motor + API de ronda      ADR-3F-007, ADR-3F-008 · depends: WS-A
WS-C  UI de gestión de ronda    §15 · depends: WS-B
WS-D  Cualificación             ADR-3F-002, ADR-3F-003 · depends: WS-A (snapshot), WS-B (endpoint)
WS-E  Persistencia/migración    §16 · depends: WS-D (forma de la colección)
WS-F  Seguridad/autorización    §17 · paralelo a WS-B
WS-G  Auditoría                 §18 · paralelo a WS-A/WS-B/WS-D
WS-H  Tests + documentación     §19 · depende de todos; Step 3E 52 debe seguir verde
Orden sugerido: WS-A → WS-B/WS-F/WS-G → WS-D → WS-E → WS-C → WS-H
```

## 25. Acceptance Criteria

```text
AC-01  D1–D11 representados sin reinterpretación
AC-02  Step 3E intacto: autoridad de panel, identidad de nota, aislamiento, 52/52 verdes
AC-03  calculateRoundResults() sigue siendo la única autoridad de resultados
AC-04  Cualificación servidor-autoritativa; cliente solo lee; isQualified no editable
AC-05  qualifyingSlots = máximo; menos participantes → todos avanzan
AC-06  Empate en la frontera → ambos clasificados; sin criterio inventado; tieAtCut visible
AC-07  Snapshot congelado completo (D5) + snapshots históricos legibles por fallback
AC-08  Matriz de mutación por estado implementada; qualifyingSlots inmutable desde OPEN
AC-09  REOPEN superadmin + motivo + auditoría; closedAt/publishedAt NO se borran;
       relación de superación explícita
AC-10  expectedVersion en 10 mutaciones; token obsoleto → 409 round_version. **LWW queda
       imposible cuando se envía `expectedVersion` (obligatorio en la UI 3F); un cliente REST
       que lo omita conserva LWW** — riesgo registrado en R3. `version_conflict` se audita
       solo cuando viaja token (Finding E).
AC-11  Borrado destructivo bloqueado en CLOSED/PUBLISHED; corrección preserva todo D8
AC-12  7 estados con transiciones/roles/auditoría reales; sin estados decorativos
AC-13  Roles = judge|admin|superadmin; penalty_judge sin efecto; panel del juez = snapshot
AC-14  schemaVersion 3 + migrateStateV2ToV3 + whitelist + defaults + cuádruplo intacto
AC-15  Auditoría append-only cubre toda operación nueva; sin mecanismo paralelo
AC-16  Matriz de tests §19 completa; 0 failures / 0 cancelled / 0 skipped
AC-17  Ningún campo "configurable no ejecutado" introducido o dejado sin decisión
AC-18  Sin reglas de competencia inventadas
AC-19  Documentación actualizada en la fase de implementación
AC-20  server_db.json intacto; sin commit/push en este paso (verificado en §28)
```

## 26. Implementation Gate

```text
ESTE PASO NO IMPLEMENTA.
Requisitos previos a escribir código:
  1. Revisión crítica de arquitectura (§27) con veredicto favorable
  2. Resolución de los ítems marcados ARCHITECTURE DETAIL REQUIRED que afecten
     comportamiento observable (§7, §11, §14, §17)
  3. Autorización humana explícita para iniciar la fase de implementación
Ninguna fase posterior se inicia automáticamente.
```

---

## 27. Architecture Critic Pass

Ejecutado como revisión independiente read-only (subagente A11) — ver `PHASE 3 — STEP 3F — ARCHITECTURE CONTRACT REPORT` para el resultado íntegro de la matriz D1–D11 y las respuestas obligatorias.

## 28. Final Verification

Verificado con comprobaciones read-only de Git antes de emitir el informe final: los cambios de árbol son **solo documentación**; `server_db.json` intacto; sin código, tests ni migraciones modificados; sin operaciones destructivas; sin commit ni push; Step 3E intacto. **No se ejecutó la suite en este paso** — la línea base 668/669/1/1 citada es evidencia documental previa (`docs/ROADMAP.md:59-60`), no una ejecución de este paso.
