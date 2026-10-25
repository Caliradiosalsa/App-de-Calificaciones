# PHASE 3 — STEP 3G — ARCHITECTURE CONTRACT
## Integrity, Persistence & Operational Hardening

> **Documento de arquitectura. NO implementa nada.**
> Autoridad de negocio: decisiones D1–D11 de Step 3F (cerrada) + hallazgos R11-01..R11-10 de la
> discovery de Step 3G. La fuente de verdad de datos sigue siendo `server_db.json`.
> Invariantes de Step 3E y Step 3F: **PROTEGIDOS** (§7).

---

## 1. Executive Summary

**Qué es Step 3G.** Step 3G es el paso de **endurecimiento de integridad, persistencia y
operación** del sistema: cierra las brechas que la implementación de Step 3F dejó abiertas y que
la discovery de Fase 3 verificó con evidencia en el código. No añade capacidades de negocio ni
reglas de competencia: **hace que lo ya aprobado sea coherente, seguro y reversible**.

**Veredicto sobre la hipótesis de trabajo.** La hipótesis "STEP 3G — INTEGRITY, PERSISTENCE &
OPERATIONAL HARDENING" es **ACEPTADA en su contenido y CORREGIDA en su numeración**:

- El **ROADMAP menciona "Step 3G" una sola vez** (`docs/ROADMAP.md:70`) y lo hace como **puerta
  humana** ("este cierre **no** autoriza Step 3G"), **sin definir su alcance**: la persistencia
  durable es la **Etapa 4** (línea 99) y el endurecimiento preproductivo es la **Etapa 7**
  (líneas 646-652). Step 3G **no cierra** ninguna de las dos etapas: es un sub-paso de Fase 3
  que **adelanta** trabajo de ambas, y su cierre debe registrarse en el ROADMAP como *avance
  parcial verificado*, nunca como etapa completada (ADR-3G-001).
- Los 10 hallazgos R11-01..R11-10 fueron **verificados en el código** por esta fase (no se
  aceptan como reporta de terceros). Ocho son reales y en alcance; dos quedan matizados
  (§3): R11-05 (el vocabulario inerte es de 31 acciones, no 2) y R11-09 (`expectedVersion`
  opcional **no** es un defecto: es una decisión documentada y Ratificada por AC-10 de 3F).

**Decisiones materiales de este contrato:**

| # | Decisión | Efecto |
|---|---|---|
| ADR-3G-001 | 3G = endurecimiento; mapeo explícito a Etapas 4 y 7 del ROADMAP | 3G no cierra etapas |
| ADR-3G-014 | Endurecimiento de la RUTA JSON (la fuente de verdad), no solo de SQLite | Impide pérdida silenciosa en el camino real |
| ADR-3G-015 | La **membresía del panel sigue siendo visible para el juez** | Evita romper podio, votos y citaciones |
| ADR-3G-016 | El juez recibe el ámbito premiado **derivado** | Oculta la configuración y mantiene la UI de empate |
| ADR-3G-002 | Frontera de información del juez: perfil de visibilidad por endpoint y campo | Cierra R11-01 |
| ADR-3G-003 | Persistencia SQLite: **Opción C (híbrida)** con **puerta de seguridad Opción D** obligatoria hasta que el adaptador cubra el estado moderno | Cierra R11-02 sin pérdida silenciosa |
| ADR-3G-004 | Verificación de migración por **igualdad profunda**, no por conteos | Detecta pérdida silenciosa |
| ADR-3G-005 | `schemaVersion` no soportado → **fallo cerrado**, nunca degradación | Elimina la degradación v4→v2→v3 |
| ADR-3G-006 | Veto de escritura sobre la fuente de verdad JSON en `exportSqliteToJson` | Impide sobrescribir `server_db.json` |
| ADR-3G-007 | Borrado de ronda: pertenencia canónica `isScoreInRound`; 409 `round_content` | Cierra R11-07 |
| ADR-3G-008 | Recálculo manual de cualificación: **DIFERIDO** (DEFERRED-3G-01) + señal de deriva de solo lectura | Cierra R11-04 sin abrir bypass |
| ADR-3G-009 | Vocabulario de auditoría: **retirar** `round_finalized` y `round_quorum_failed` (duplicados); **cablear** la emisión de `official_absence_confirmed`; inventariar las 28 restantes | Cierra R11-05 |
| ADR-3G-010 | Documentación de riesgo SQLite: corrección literal de ROADMAP/AGENTS | Cierra R11-06 |
| ADR-3G-011 | `rulesetVersionId`: validación determinista + fin de la adopción de rúbrica ajena | Cierra R11-10 |
| ADR-3G-012 | Tipos dormidos: **documentar + marcar deprecados**, sin borrado masivo | Cierra R11-08 sin refactor amplio |

**Veredicto:** la arquitectura de 3G queda explícita y no requiere inventar semántica de negocio.
Ver §30.

---

## 2. Baseline

| Elemento | Valor verificado |
|---|---|
| Repositorio | `Caliradiosalsa/App-de-Calificaciones` |
| Branch | `main` |
| `HEAD` | `ae2d119541d296b60e3a9dc2a4b0478493f8e9ad` (Step 3F, commiteado y publicado) |
| `origin/main` | `ae2d119541d296b60e3a9dc2a4b0478493f8e9ad` |
| Árbol de trabajo | limpio |
| Node.js | v24.18.0 (`node:sqlite` disponible) |
| `server_db.json` MD5 | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` (**NUNCA tocar**) |
| `npm test` | 848/848 (148 suites) |
| `npm run test:all` | 849/849 (149 suites) |
| `npm run test:browser` | 1/1 |
| `npm run lint` / `npm run build` | PASS |
| Regresión Step 3E | 52/52 |
| Step 3F | READY / CLOSED (`docs/PHASE 3 — STEP 3F — IMPLEMENTATION REPORT.md`) |

**Fuentes de verdad de arquitectura leídas en esta fase:** `AGENTS.md` (raíz y repo),
`docs/ROADMAP.md`, `docs/PROJECT_CONTEXT.md`, `docs/PHASE 3 — STEP 3F — ARCHITECTURE CONTRACT.md`,
`docs/PHASE 3 — STEP 3F — IMPLEMENTATION REPORT.md`, `docs/AUDITORIA_FINAL_2026-10-17.md`,
`docs/PREPRODUCTION_AUDIT.md`, `docs/superpowers/plans/2026-10-17-sqlite-migration-risks.md`.

---

## 3. Discovery Evidence

Cada hallazgo fue **verificado por lectura del código** en esta fase. No se acepta ningún
hallazgo por confianza.

| ID | Severidad | Verificado | Evidencia |
|---|---|---|---|
| R11-01 | P2 | **CONFIRMADO, y peor de lo reportado** | `GET /api/rounds/:id/quorum` (`server.ts:7041-7056`) solo exige `requireAuth`: cualquier juez obtiene el quórum. `GET /api/rounds/:id/panel` (`:6976-6991`) devuelve `resolved.panel` **con quórum** a cualquier autenticado. `getPublicState` (`:919-945`) sanea `rounds` pero **NO** `roundSnapshots`: el snapshot completo (rúbrica, escala, penalizaciones, panel congelado, metadatos) llega al juez, **anulando** `sanitizeRoundForRole` (`:7277-7297`). `GET /api/rounds/:id/quorum/status` expone umbrales y `missingAssignedJudges`. |
| R11-02 | P1 | **CONFIRMADO** | `migrateJsonToSqlite` (`src/server/sqlitePersistence.ts:404-718`) solo lee 14 claves legacy; `exportSqliteToJson` (`:1066-1081`) reconstruye solo ese conjunto. Se pierden **12 claves modernas**: `schemaVersion, competitions, editions, rulesets, rulesetVersions, rubrics, penaltyDefinitions, rounds, roundSnapshots, qualifications, qualificationHistory, scoreReviewRequests`. `verifySqliteDatabase` (`:819-859`) **puede dar VERDE con esa pérdida** (los conteos se *reportan*, no se comparan; `ok` deriva de `PRAGMA integrity_check`). Peor: `SqliteStateStore` abre una base legacy vía `exportSqliteToJson` (`sqliteStateStore.ts:241-243`) y el siguiente `persist()` **canoniza el estado truncado** (`:335-342`). |
| R11-03 | P2 | **CONFIRMADO** | Los fixtures de `test/persistence_and_recovery.test.ts` y `test/json_state_store.test.ts` no contienen ninguna clave moderna; el test "model actual completo" usa un fixture **sin** rondas. Ninguna prueba puede detectar la pérdida de R11-02. |
| R11-04 | P3 | **CONFIRMADO** | No existe endpoint ni UI de recálculo: `grep -i recalcula` → 0. El contrato 3F (§7.1) lo cita como tercer punto de congelado → **regla citada sin mecanismo**. |
| R11-05 | P3 | **CONFIRMADO yAmpliado** | No son 2 acciones inertes: de las 101 acciones de `AuditActionType`, **31 nunca se emiten**. `round_finalized` es **alias semántico** de `round_published` (`judgePanelEngine.ts:1966`): emitirlo daría 3 filas para una transición. `round_quorum_failed` **no tiene hueco real**: `finalizeRound` exige `status === 'closed'` (`:1928`) y el cierre ya exige quórum o dispensa, de modo que su gate es prácticamente inalcanzable y duplicaría `round_close_blocked` (`round_close_blocked` ya cubre el gate de cierre con el detalle de cuórum). Divergencia adicional: el log real contiene `official_absence_confirmed` (`test/persistence_and_recovery.test.ts:573`) y esa acción **no está en el tipo**. |
| R11-06 | P3 | **CONFIRMADO** | `docs/ROADMAP.md:583-585` afirma que "la verificación de conteo omite `judge_active_dancers`, `dismissed_debate_vote_ids` y `tie_resolutions`": es **FALSO**, las 12 tablas están listadas y verificadas (`sqlitePersistence.ts:736-784`). Y `AGENTS.md:30` repite el mismo riesgo. El punto de "`.map()` sin diagnóstico" (`:916-1024`) sí es **VIGENTE**. |
| R11-07 | P3 | **CONFIRMADO** | `deleteRound` usa `scores.some(s => s.roundId === round.id)` (`judgePanelEngine.ts:925`): las notas legacy **sin** `roundId`, que pertenecen a la ronda legacy por defecto según `isScoreInRound` (`roundScope.ts:165`), **no bloquean** el borrado → la ronda se elimina y sus notas quedan sin contexto de ronda. |
| R11-08 | P3 | **CONFIRMADO y Ampliado** | Dos modelos divergentes del mismo concepto: `DancerRoundResult`/`RoundResult` (`domain.ts:824-862`, sin consumidor) frente a `DancerResult`/`RoundResultsSummary` (`scoring.ts:915`, vivo); `ScoreSubmission` duplicado con nombres incompatibles (`domain.ts:642` `totalCriteriaScore/netScore` vs `scoring.ts:185` `totalCriteria/finalScore`). `aggregateJudgeCriteria`/`aggregateJudgePanelScores` (`scoringCalculations.ts:218,312`) solo los usan tests, mientras `RubricCriterion.weight`, `criteriaAggregation` y `judgePanelAggregation` **se configuran y no se aplican**. `authorizedPenaltyJudgeIds` se guarda y nunca se lee para autorizar. `penalty_judge` no existe en `UserRole` (`scoring.ts:80`). |
| R11-09 | P3 | **CONFIRMADO, NO ES DEFECTO** | `expectedVersion` es opcional por decisión ratified en AC-10 del contrato 3F ("un cliente REST que lo omita conserva LWW", riesgo R3). **No se trata como defecto en 3G**; 3G solo puede endurecer el camino que ya es estricto. |
| R11-10 | P3 | **CONFIRMADO, con efecto grave** | `createRound` (`judgePanelEngine.ts:766`) no valida `rulesetVersionId`. Consecuencia: `createRoundSnapshot` (`scoring.ts:644-652`) no resuelve la versión y **adopta `state.rubrics[0]`**, una rúbrica **ajena al reglamento** (o sintetiza una con `weight:1.0`), congelando un resultado histórico no reproducible ni auditable. |

**Confirmado por discovery y por esta fase** (no se reinterpreta): las garantías de Step 3F
siguen presentes (las 20 enumeradas en §7, más los gates GATE-A y GATE-C, que §7 blinda como
G-21 y G-22); el ciclo de 7 estados, el congelado, la autoridad del panel congelado, la
cualificación servidor-autoritativa, Top-N, el empate en la frontera, la exclusión de ausentes,
la finalidad de publicación, la preservación del historial de reapertura, la corrección
administrativa, la identidad de nota y el aislamiento por ronda de Step 3E, y los snapshots
históricos de penalizaciones.

---

## 4. Step 3G Scope

```text
WS-A  Frontera de información del juez (estado público y endpoints de ronda)   [R11-01]
WS-B  Arquitectura de persistencia SQLite: sin pérdida silenciosa              [R11-02]
WS-C  Arquitectura de pruebas de persistencia: fixture V3 capaz de detectar pérdida [R11-03]
WS-D  Integridad del borrado de ronda legacy (pertenencia canónica)             [R11-07]
WS-E  Recálculo de cualificación: DIFERIDO + señal de deriva de solo lectura   [R11-04]
WS-F  Vocabulario de auditoría: sin campos contractualmente inertes            [R11-05]
WS-G  Autoridad de la documentación de persistencia (riesgo SQLite real)       [R11-06]
WS-H  Validación determinista de rulesetVersionId                               [R11-10]
WS-I  Tipos de dominio dormidos: documentar + deprecar, sin borrado masivo      [R11-08]
```

**WS-B y WS-C son un solo objetivo inseparable**: sin el fixture V3 que detecte pérdida
silenciosa (WS-C), la garantía de WS-B no es demostrable. Se implementan juntos.

**R11-09 queda explícitamente fuera de alcance** (no es un defecto; ratified en 3F).

---

## 5. Explicit Non-Scope

```text
OUT OF SCOPE (3G)
  · heats / flights / tandas
  · scoring ponderado (weight, criteriaAggregation, judgePanelAggregation, penaltyDeductionMethod,
    aggregateJudgeCriteria, aggregateJudgePanelScores) — siguen DORMIDOS y documentados
  · arquitectura multi-competencia
  · roles de juez nuevos
  · activación de penalty_judge
  · rediseño mayor de UI
  · analítica / métricas
  · refactor amplio o "limpieza" general del código
  · cutover de producción a SQLite (JSON sigue siendo la fuente de verdad)
  · reemplazo de la fuente de verdad JSON
  · reescritura amplia de tipos de dominio
  · cierre de la Etapa 4 ni de la Etapa 7 del ROADMAP (3G solo las adelanta)
  · reglas de competencia nuevas de cualquier tipo
```

---

## 6. Architectural Principles

1. **Fallar cerrado.** Ante duda, la operación se rechaza con diagnóstico; nunca se degrada en
   silencio ni se reporta éxito parcial.
2. **Sin pérdida silenciosa.** Ninguna ruta de persistencia puede descartar estado sin que el
   estado no persista o la operación falle de forma explícita.
3. **JSON es la fuente de verdad** (`server_db.json`, MD5 `7ea3a9cd…`). SQLite es adaptador y
   destino de migración opcional; no se promueve sin una decisión humana futura.
4. **Servidor autoritativo.** El cliente lee; nunca decide configuración, clasificación ni estado.
5. **Histórico append-only.** Auditoría, `publicationHistory` y `qualificationHistory` solo
   crecen.
6. **No se expone información por existir.** Un juez recibe lo que necesita para calificar y nada
   más.
7. **Evidencia sobre asunciones.** Toda regla de este contrato cita código verificable.
8. **Sin scope creep y sin refactor oportunista.** Un cambio que no esté en §4 requiere una
   decisión nueva.
9. **Preservación de invariantes 3E/3F** (§7): cualquier cambio requiere decisión de
   arquitectura **y** de negocio.
10. **Compatibilidad**: el cuádruplo legacy, el fallback de carril y la migración V2→V3 se
    preservan byte a byte donde el contrato 3F lo exige.

---

## 7. Step 3F Invariants

Las siguientes garantías **no pueden regresar**. Cambiar cualquiera exige una **nueva decisión de
arquitectura y de negocio** (no una implementación).

| # | Garantía | Código de referencia |
|---|---|---|
| G-01 | Autoridad de panel: snapshot > panel de ronda > fallback de modalidad | `judgePanelEngine.ts:525-604` |
| G-02 | El snapshot de panel es la autoridad histórica | `judgePanelEngine.ts:1266-1268` |
| G-03 | Identidad de nota `(roundId, dancerId, judgeId)` | `roundScope.ts:172-178` |
| G-04 | Aislamiento por ronda (`isScoreInRound`) | `roundScope.ts:150-166` |
| G-05 | Snapshots históricos de penalizaciones | `scoring.ts:531-533` |
| G-06 | Permutación estricta en la resolución de empate | `server.ts:3118-3131` |
| G-07 | Ciclo de vida de 7 estados | `domain.ts:260-266`, `judgePanelEngine.ts` |
| G-08 | Semántica de `expectedVersion` (opcional en API; estricto en UI 3F) | `judgePanelEngine.ts:200-238` |
| G-09 | Finalidad de publicación (409 `score_finality`) | `server.ts:3824-3890` |
| G-10 | Historial de reapertura (`publicationHistory`) | `judgePanelEngine.ts:2031-2049` |
| G-11 | Cualificación Top-N | `qualificationEngine.ts:121-162` |
| G-12 | Empate en la frontera (D3) | `qualificationEngine.ts:157-176` |
| G-13 | Exclusión de ausentes | `qualificationEngine.ts:139-141` |
| G-14 | Regla de cualificación congelada | `qualificationEngine.ts:90-97`, `scoring.ts:701` |
| G-15 | Corrección administrativa (`revision+1`, actor, motivo, auditoría) | `server.ts:3340`, `RESERVED_SCORE_FIELDS:893-902` |
| G-16 | Auditoría append-only | `server.ts:666-679`, `GET /api/audit` |
| G-17 | Esquema V3 | `scoring.ts:355-392` |
| G-18 | Comportamiento de la migración V2→V3 | `persistence.ts:552-588` |
| G-19 | Compatibilidad legacy (cuádruplo + `isLegacyDefaultRound`) | `roundScope.ts:59-67`, `persistence.ts:486-528` |
| G-20 | `calculateRoundResults()` es la única autoridad de resultados, y la paridad entre el resultado que ve el juez y el que ve el servidor | `roundResults.ts:118`, `judgePanelEngine.ts:1274` |
| G-21 | **GATE-A**: la configuración de mesa de control no se expone al juez y la clasificación congelada manda sobre la viva | `server.ts:7277-7297`, `server.ts:7359-7414` |
| G-22 | **GATE-C**: con registro congelado, la derivación viva **no** se expone como decisión oficial | `server.ts:7391-7405` |

**Riesgo de regresión por workstream** (análisis A1): WS-A puede anular G-01/G-02/G-05/G-14/G-20
si recorta el snapshot o el panel sin sustituirlo por un perfil equivalente, y puede anular
G-21/G-22 si la frontera de información se implementa recortando de más (romper al cliente) o de
menos (dejar filtrar configuración); WS-B puede anular G-16/G-17/G-18 si
no persiste las colecciones modernas; WS-D puede anular G-04/G-09 si rompe la resolución canónica
de pertenencia; WS-E puede anular G-09/G-10/G-11/G-14; WS-I puede anular G-20 si "limpia" el
modelo equivocado.

**Pruebas de regresión obligatorias en 3G** (§23): las 20 garantías exigen prueba de regresión
dedicada, con prioridad 1 (riesgo alto) en G-01..G-06, G-09..G-20 y prioridad 2 en G-07/G-08.

---

## 8. WS-A — Frontera de información del juez (R11-01)

### 8.1 Principio

Un juez recibe **exclusivamente** lo que necesita para **calificar** y lo que le concierne
personalmente. Toda la configuración de mesa de control (quórum, cupos, regla de corte,
composición del panel, metadatos logísticos, historial de publicación) es **admin-only**: no
habilita calificar, pero sí habilita inferir el resultado de otros y anticipar el corte.

**Excepciones justificadas** (visibles al juez): rúbrica, escala de puntuación, catálogo de
penalizaciones congelados (necesarios para calificar conforme al reglamento), su propia
pertenencia al panel, el estado de la ronda, el resultado de cualificación **de rondas
publicadas en las que su panel es miembro**, y el ámbito premiado **derivado**
(`medalScope.lastAwardedRank`, ADR-3G-016).

### 8.2 Perfil de visibilidad del JUEZ (campos)

**Distinción clave (ADR-3G-015):** la **membresía** del panel (la lista de identificadores de
los jueces de la ronda) **sigue siendo visible para el juez**, en sus dos formas: el panel de la
ronda (`round.judgePanel.assignedJudgeIds`, congelado o vivo) y el panel de la modalidad
(`categories[].modalities[].assignedJudgeIds`, ruta legacy). Lo que se oculta es la
**configuración** de la mesa de control: umbrales, cupos, regla de corte, metadatos y versión.

**Por qué la membresía NO puede recortarse:** el cliente la consume para funciones de
scoring, no para la mesa de control:

- `PodiumView.tsx:163-172` resuelve el panel desde el estado con
  `resolvePanelForModalityFromRounds` (`judgePanelEngine.ts:620-652`), que devuelve `[]` si
  existe un snapshot cuyo `judgePanel` fue recortado → `hasAssignedPanel = false` →
  `calculateRoundResults` no puntúa ninguna nota → **el podio del juez mostraría todos los
  valores en 0**.
- `PodiumView.tsx:216-217` usa esa misma lista para `isCurrentUserAssignedJudge` (botones de
  voto en empate, `819,829`) y para `resolutionParticipatingJudges` (`839`).
- `scoringCalculations.ts:972-1032` (`shouldNotifyJudgeOfConvocation`) decide la citación de
  debate a partir de `panel.assignedJudgeIds` → el juez dejaría de recibir citaciones
  (`App.tsx:209-247`).

Recortar la membresía **rompe la aplicación**; ocultar la configuración **no** la rompe.

| Campo / configuración | Juez | Admin | Superadmin |
|---|---|---|---|
| Estado de la ronda (`status`) | ✅ | ✅ | ✅ |
| Tipo de ronda (`type`) | ✅ | ✅ | ✅ |
| Versión de la ronda (`version`) | ❌ (token de concurrencia de la mesa) | ✅ | ✅ |
| **Membresía del panel** (`assignedJudgeIds`, en ronda y modalidad) | ✅ | ✅ | ✅ |
| `headJudgeId` | ❌ (designación interna de la mesa) | ✅ | ✅ |
| `authorizedPenaltyJudgeIds` | ❌ | ✅ | ✅ |
| Configuración de quórum (modo y umbral) | ❌ | ✅ | ✅ |
| `qualifyingSlots` | ❌ | ✅ | ✅ |
| `qualificationRule` (regla de corte) | ❌ | ✅ | ✅ |
| `additionalMedalists` | ❌ | ✅ | ✅ |
| **`medalScope.lastAwardedRank`** (valor DERIVADO — ADR-3G-016) | ✅ | ❌ (recibe la configuración completa) | ❌ (idem) |
| Metadatos congelados (`snapshot.metadata`) | ❌ | ✅ | ✅ |
| Snapshot: rúbrica, criterios, escala, penalizaciones | ✅ | ✅ | ✅ |
| Snapshot: `judgePanel.assignedJudgeIds` (membresía) | ✅ | ✅ | ✅ |
| Snapshot: `judgePanel.quorum` | ❌ | ✅ | ✅ |
| Snapshot: `judgePanel.headJudgeId` / `authorizedPenaltyJudgeIds` | ❌ | ✅ | ✅ |
| Snapshot: `capturedAt`, `roundType`, `roundName`, `rulesetVersionId` | ✅ | ✅ | ✅ |
| Resultado de cualificación de **su** ronda publicada | ✅ | ✅ | ✅ |
| Resultado de cualificación de **otras** rondas | ❌ | ✅ | ✅ |
| Historial de publicaciones superadas | ❌ | ✅ | ✅ |
| Datos de auditoría | ❌ (`GET /api/audit` ya es admin-only) | ✅ | ✅ |

**Excepción de privacidad (mínimo necesario):** el juez solo necesita saber **si** pertenece al
panel; el nombre de sus compañeros no es necesario para calificar, pero **sí** lo es para el
podio compartido y la deliberación (el juez debe saber quién delirtual). La membresía se
mantiene; la **designación** (`headJudgeId`) y los **jueces de penalización** quedan a la mesa.

### 8.3 Matriz por endpoint

| Endpoint | Anónimo | Juez | Admin / Superadmin |
|---|---|---|---|
| `GET /api/state` | 401 | Perfil §8.2 **+ `roundSnapshots` saneado con el mismo perfil** | Completo |
| `GET /api/rounds` | 401 | Perfil §8.2 | Completo |
| `GET /api/rounds/:id` | 401 | Perfil §8.2 | Completo |
| `GET /api/rounds/:id/quorum` | 401 | **403** | Completo |
| `GET /api/rounds/:id/panel` | 401 | **403** (admin-only; no tiene consumidor de cliente) | Completo |
| `GET /api/rounds/:id/quorum/status` | 401 | **Miembro del panel efectivo** → payload mínimo §8.4; fuera del panel → 403 | Completo |
| `GET /api/rounds/:id/qualification` | 401 | Regla GATE-A de 3F (403 si no publicada o si no es miembro) | Completo |
| `GET /api/competitions` | 401 | Perfil §8.2 (el tipo no declara campos de mesa) | Completo |
| `GET /api/competitions/:id`, `/api/competitions/:id/editions`, `/api/editions/:id`, `/api/competitions/:id/resolve-config` | 401 | Perfil §8.2 aplicado (sin `additionalMedalists` ni configuración de mesa) | Completo |

### 8.4 Payloads mínimos

```text
GET /api/rounds/:id/quorum/status  (miembro del panel) — SE MANTIENE EL SOBRE {quorumStatus:{…}}
{ quorumStatus: {
    quorumReached: boolean,
    evaluatedAssignedJudgeCount: number,   // SOLO jueces del panel (no el total de evaluadores)
    assignedJudgeCount: number,
    roundStatus: RoundStatus
} }
```

- El **sobre `{quorumStatus:{…}}` no se aplana**: es la forma vigente
  (`server.ts:7097`) y la consumen pruebas existentes que leen
  `body.quorumStatus.evaluatedJudgeCount` (`test/step3e_…:2034-2039`).
- La métrica es **`evaluatedAssignedJudgeCount`**, no `evaluatedJudgeCount`: la segunda incluye
  jueces NO asignados (`scoringCalculations.ts:379-380, 455-456`) y contradice la política de
  "progreso estrictamente contra los jueces asignados a esa ronda" (PROJECT_CONTEXT §2.5).
- Se **eliminan** del payload del juez: `requiredJudgeCount` y `requiredPanelPercentage`
  (el umbral es configuración de mesa), `missingAssignedJudges` (identifica a quién falta por
  calificar) y `unassignedEvaluators`.

```text
GET /api/rounds/:id/panel  →  admin/superadmin únicamente (403 para el juez)
```
El panel no tiene consumidor de cliente (`api.ts` no lo consulta; las pruebas solo usan
`PUT /panel` y `POST /panel/lock`), por lo que **no se admite excepción**: 403 simple.

### 8.5 Reglas de implementación

1. El recorte **debe aplicarse también a `roundSnapshots`** en `getPublicState`
   (`server.ts:919-945`): hoy ese mapa sale intacto y anula `sanitizeRoundForRole`.
2. `sanitizeRoundForRole` (`server.ts:7277-7297`) se amplía con:
   - del **panel vivo** de la ronda: `judgePanel.quorum` (ya), `judgePanel.headJudgeId` y
     `judgePanel.authorizedPenaltyJudgeIds` (hoy el juez los recibe);
   - del **snapshot**: `snapshot.metadata`, `snapshot.additionalMedalists`,
     `snapshot.qualificationRule`, `snapshot.judgePanel.quorum`,
     `snapshot.judgePanel.headJudgeId` y `snapshot.judgePanel.authorizedPenaltyJudgeIds`.
   **NO** se recorta `assignedJudgeIds` en ningún nivel (§8.2, ADR-3G-015).
   **SÍ se AÑADE** un único valor **derivado** para el juez: `round.medalScope =
   { lastAwardedRank: 3 + additionalMedalists }` (ADR-3G-016). Se calcula en el servidor a
   partir del estado autoritativo (snapshot → modalidad → categoría → 0) **antes** de
   recortar, y es la única representación que el runtime del cliente necesita para no
   degradar el ámbito de empate. **Divulgación residual aceptada:** al ser `lastAwardedRank = 3 + additionalMedalists` una biyección, el número de medallistas adicionales es **determinable** a partir del derivado; se acepta porque es el mínimo operativo, no revela ninguna otra configuración de mesa y el ámbito premiado es observable en tarima. La
   mesa de control **no** recibe `medalScope` (ya tiene la configuración).
3. Se define **un único perfil de visibilidad de ronda** reutilizado por `getPublicState`,
   `GET /api/rounds` y `GET /api/rounds/:id`: no puede haber dos reglas que se contradigan.
   El perfil se aplica también a **`categories`**, `modalities` y `editions`** dentro del estado
   compartido, hoy sin sanear:
   - `categories[].modalities[].assignedJudgeIds` → **se conserva** (es membresía, la misma clase
     de dato que el panel de ronda);
   - `categories[].additionalMedalists`, `categories[].modalities[].additionalMedalists` y
     `editions[].additionalMedalists` → **se recortan** (configuración de la mesa);
   - los campos de configuración restantes → **se recortan**;
   - `medalScope` se AÑADE también a **categoría y modalidad** (derivado de su
     `additionalMedalists`) para cubrir la ruta sin `Round` (ADR-3G-016), y se elimina
     cualquier `medalScope` preexistente antes de derivarlo (server-authoritative).
   Los endpoints sueltos `/api/competitions`, `/api/competitions/:id`,
   `/api/competitions/:id/editions`, `/api/editions/:id` y
   `/api/competitions/:id/resolve-config` (hoy `requireAuth` sin más) aplican **el mismo
   perfil** a su payload (§19.1).
4. `GET /api/rounds/:id/quorum` y `GET /api/rounds/:id/panel` pasan a exigir rol
   `admin|superadmin` (sin excepciones: no hay consumidor de cliente que las invoque).
5. `GET /api/rounds/:id/quorum/status` distingue: admin/superadmin → payload completo; juez
   miembro → payload mínimo §8.4; juez no miembro → **403**.
6. **No se elimina información que el cliente necesita para calificar**: la rúbrica, la escala,
   las penalizaciones congeladas **y la membresía del panel** siguen llegando al juez, en
   `/api/state` y en `/api/rounds/:id`.
7. Ninguna respuesta 403 de este workstream puede revelar la existencia de un recurso que el
   juez no debería conocer: el cuerpo del 403 no incluye configuración.

### 8.6 Efectos sobre el cliente

`src/App.tsx` y `src/components/PodiumView.tsx` consumen `round.snapshot` y **la membresía del
panel**; con el perfil de §8.2 ambos siguen funcionando sin cambios. La UI de **administración**
(`RoundAdminPanel`) es la única que necesita configuración de mesa, y se renderiza solo para
admin/superadmin (`RoundAdminPanel.tsx`, comprobación de rol ya existente).

**No aplica** la regla "la UI pide lo protegido a endpoints admin" para `/quorum` y `/panel`:
ahora son 403 para el juez y **ninguna vista de juez las invoca** (verificado: `api.ts` no tiene
llamadores de lectura; `RoundAdminPanel` usa el estado de la ronda, no esos endpoints).

**Consumo del valor derivado:** `PodiumView` y `App` pasan
`additionalMedalists: medalScope.lastAwardedRank - 3` al motor canónico; así el ámbito de
premios del juez coincide con el del **snapshot congelado** (no con la configuración viva) sin
recibir la clave `additionalMedalists`. El derivado es información de resultado operativo; por
construcción permite deducir el número de medallistas adicionales (§8.5.2), divulgación
residual aceptada por ADR-3G-016.

**Verificación obligatoria de no-regresión de cliente:** una prueba de navegador debe confirmar
que, con sesión de **juez**, el podio sigue mostrando las notas correctas (no ceros), los
botones de voto en empate siguen visibles y la citación de debate se recibe. Si alguno falla, el
recorte está mal: se corrige el recorte, **no** la prueba.

---

## 9. WS-B — Arquitectura de persistencia SQLite (R11-02)

### 9.1 Evaluación de opciones

| Criterio | A (relacional completo) | B (blob validado) | C (híbrida) | D (bloqueo) |
|---|---|---|---|---|
| Fidelidad de datos | Alta si todo se modela | Alta | Alta | N/A (no migra) |
| Seguridad de migración | Media | **Alta** | **Alta** con guardarraíl | **Alta** |
| Round-trip JSON→SQLite→JSON | Alta | **Alta** | **Alta** | N/A |
| Evolución de esquema | Baja (11+ tablas) | **Alta** | Media | Alta |
| Consultabilidad | **Alta** | Baja | Media-Alta | N/A |
| Rendimiento | Media | Media | Media | N/A |
| Complejidad operativa | Alta | **Baja** | Media | N/A |
| Testeabilidad | Media | **Alta** | **Alta** | Media |
| Retrocompatibilidad | Media | **Alta** | Media-Alta | Alta |
| Recuperación ante fallo | Media | **Alta** | **Alta** | Alta |
| Mantenibilidad | Baja | **Alta** | Media | Alta |
| Riesgo sobre JSON | Medio | Bajo | Bajo | **Ninguno** |

### 9.2 Decisión

**OPCIÓN C (híbrida)**, con la **PUERTA DE SEGURIDAD de la OPCIÓN D como condición de
activación**, no como alternativa:

```text
ORDEN OBLIGATORIO (dentro de WS-B):
  1. PRIMERO  la GUARDIA DE CLAVES: una lista exhaustiva `SUPPORTED_STATE_KEYS`
             (las 26 claves del estado de servidor, `server.ts:813-853`) más la regla
             "toda clave fuera de la lista → fallo cerrado `unsupported_state_key`".
             Ningún .sqlite se crea. Esta guardia NO se relaja nunca en 3G: es el
             equivalente permanente y útil de la Opción D (una condición que
             dependiera de "colecciones que el adaptador todavía no representa"
             sería muerta en cuanto el adaptador las cubra).
  2. DESPUÉS el adaptador C: las 12 claves modernas pasan a representarse
             (relacional donde aporte, blob validado para el resto).
  3. DESPUÉS  la verificación por igualdad profunda (§9.5).
```

**Por qué la Opción D "como puerta de activación" se sustituye por la guardia de claves:** una
condición que dependa de "lo que el adaptador aún no cubre" deja de activarse en cuanto el
adaptador lo cubre, y deja de ser una garantía (sería una condición muerta). La forma que sí es
permanente y verificable es una **whitelist exhaustiva de claves**: cualquier clave de estado
desconocida —presente o futura— hace fallar la migración en vez de descartarse en silencio.

**Motivo de la decisión (no "lo más fácil de implementar"):**

- El runtime SQLite **ya es un modelo de blob canónico**: `sqliteStateStore.ts:179` declara que
  *"la única fuente de verdad canónica en SQLite es la tabla `state_snapshot`"`. La Opción B es,
  de hecho, el modelo real; la Opción A exigiría reconstruir un motor de persistencia que nadie
  consulta, duplicando el modelo de verdad y creando dos fuentes de verdad (prohibido por §6).
- La Opción C es la única que **respeta esa realidad** (el blob es canónico) y, a la vez,
  reconstruye la consultabilidad de las 12 tablas operativas como **proyección derivada y
  reconstruible** (hoy están congeladas y obsoletas: `sqliteStateStore.ts:175-179`).
- La Opción A sería peor en mantenibilidad y crearía una segunda autoridad.
- La Opción D por sí sola **no resuelve** el problema: solo lo congela. Por eso es puerta de
  activación y no arquitectura final.

### 9.3 Representación del estado moderno

| Colección moderna | Representación en 3G | Razón |
|---|---|---|
| `rounds` | Tabla relacional `rounds` (id, categoryId, modalityId, name, type, sequenceOrder, status, version, rulesetVersionId, qualifyingSlots, metadata_json, judge_panel_json, snapshot_id, closed_at, published_at, quorum_overridden, override_reason, override_by_user_id, closed_by_user_id, published_by_user_id, publication_history_json) | Consulta por ronda y por estado; el resto del payload es JSON |
| `roundSnapshots` | Tabla `round_snapshots` (round_id PK, captured_at, ruleset_version_id, ruleset_version_name, scoring_scale_json, penalty_definitions_json, rubric_json, judge_panel_json, qualifying_slots, additional_medalists, metadata_json, round_type, round_name, qualification_rule_json) | Objeto inmutable de lectura completa; 1:1 con la ronda |
| `qualifications` | Tabla `qualifications` (round_id PK, computed_at, computed_by_user_id, result_version_ref, source_snapshot_ref, source_snapshot_captured_at, qualifying_slots_aplicado, qualified_count, tie_at_cut, rule_json, assignments_json, supersedes_json) | 1:1 con la ronda, consulta directa |
| `qualificationHistory` | Tabla `qualification_history` (round_id, computed_at, computed_by_user_id, qualified_count, tie_at_cut, rule_json, assignments_json, supersedes_json, seq) | Append-only por ronda |
| `competitions`, `editions`, `rulesets`, `rulesetVersions`, `rubrics`, `penaltyDefinitions`, `scoreReviewRequests` | Tablas relacionales equivalentes (`_id`, JSON de payload, FKs textuales) | Colecciones de catálogo; el shape vigente vive en `domain.ts` |
| `schemaVersion` | `PRAGMA user_version` **y** fila en `_metadata` (`schema_version`) | Versionado de esquema del lado SQLite, ausente hoy (0 coincidencias de `user_version`) |
| `version` (global del estado) | `_metadata.state_version` | No confundir con `schemaVersion` |

**Regla de representación y de autoridad (no negociable):**

1. El **blob canónico (`state_snapshot`) es la ÚNICA autoridad** dentro de SQLite. Es lo que lee
   el runtime (`sqliteStateStore.ts:875-895`) y lo que se escribe en cada `persist()`.
2. Las **tablas relacionales son una PROYECCIÓN DERIVADA**: se regeneran **completas** dentro de
   la misma transacción que escribe el blob, y **nunca se leen para decidir el estado**. Si
   divergen del blob, **manda el blob**. No hay una segunda fuente de verdad.
3. Cada colección tiene **una sola** fila canónica y **una sola** representación.
4. Si una clave no puede representarse fielmente, la migración **falla cerrado** (no se guarda un
   subconjunto) y la guardia de claves (§9.4.1) lo detecta antes de escribir nada.

**Correcciones de nomenclatura (verificadas en el código):**

- La clave de metadatos existente es **`_metadata.version`** (`sqlitePersistence.ts:401`, leída
  en `:904`): se reutiliza ese nombre, **no** se introduce `state_version`.
- `schemaVersion` **debe restaurarse en la exportación**: hoy no se exporta y eso hace fallar la
  igualdad profunda del §9.5 con un estado V3.
- `schema_version` significa hoy **dos cosas**: el formato del snapshot SQLite
  (`sqliteStateStore.ts:8`, valor 1) y la versión de la aplicación (3). En 3G se separan con
  nombres inequívocos: **`app_schema_version`** (la que lee el guardián de §9.4.2 y restaura la
  exportación), **`sqlite_schema_version`** + `PRAGMA user_version` (esquema de la base) y
  **`snapshot_format_version`** (columna del snapshot, antes `schema_version`).

### 9.4 Condiciones no negociables

1. **Guardia de claves (fail-closed por whitelist)**: `SUPPORTED_STATE_KEYS` = las 26 claves del
   estado de servidor (`server.ts:813-853`). Cualquier clave fuera de la lista →
   `unsupported_state_key`, **antes de crear** el `.sqlite`; no se deja `.sqlite`, `.tmp`, `-wal`
   ni `-shm`. Esta guardia es **permanente** (§9.2).
2. **`schemaVersion` no soportado → fallo cerrado, en la ENTRADA.** El guardián va **antes** de
   `migrateStateV1ToV2`, no en `migrateStateV2ToV3`: hoy el guard de `migrateStateV1ToV2`
   (`persistence.ts:360-362`) solo retorna temprano si `schemaVersion === 2`, de modo que un
   estado con versión **3 o 4** entra en la síntesis legacy y **se reescribe a 2** (re-sintetiza
   rondas, rúbrica y reglamento legacy) — el guardián posterior nunca dispararía.

   ```text
   schemaVersion ausente | 1   → V1→V2→V3
   schemaVersion 2             → V2→V3   (migrateStateV1ToV2 retorna temprano)
   schemaVersion 3             → SIN migración de esquema (ya está en V3):
                                 migrateStateV1ToV2 debe retornar temprano con
                                 schemaVersion >= 2 y NO re-sintetizar rondas/rúbrica legacy
   schemaVersion > 3           → unsupported_schema_version, sin migración
   schemaVersion no numérico   → unsupported_schema_version
   ```

   El guardián **no** puede vivir solo en `migrateStateV2ToV3`: debe ejecutarse **al inicio de
   `migrateState`** (`server.ts:754`, la función que whitelist-a y migra el estado), antes de
   cualquier síntesis (ADR-3G-005 revisado). Corolario: un estado **V3** no puede pasar por la
   síntesis legacy —hoy sí, porque el guard es `=== 2` (`persistence.ts:360`)— ni recibir
   rondas/rúbrica/reglamento inventados.
3. **Veto de escritura sobre la fuente de verdad** (ADR-3G-006), con firma explícita para que
   no haya que decidir en caliente:

   ```text
   exportSqliteToJson(sqlitePath, targetPath, {
     allowOverwriteSourceOfTruth?: boolean,   // por defecto false
     expectedSourceHash?: string                // SHA-256 hex del JSON de origen
   })
   ```

   - El hash es **SHA-256** (la función del repo, `persistence.ts:33-36`), no MD5: el código
     verifica con SHA-256 y el MD5 `7ea3a9cd…` es solo el control externo de esta fase.
   - El "JSON de origen" se identifica por el **hash registrado en `_metadata.source_hash`**
     (`sqlitePersistence.ts:403`), no por una ruta (la función de exportación no conoce el
     origen).
   - Si `targetPath` **ya existe** y su hash **coincide** con `expectedSourceHash` (o con
     `_metadata.source_hash`) → **veto** salvo `allowOverwriteSourceOfTruth: true`; y en ese
     caso se exige **respaldo verificado previo** del destino (como hace
     `persistDatabaseStateSafely`, `persistence.ts:276-283`).
   - Si `targetPath` **no existe** (destino nuevo) → permitido, **sin** respaldo (no hay nada que
     respaldar; `createDatabaseBackup` devuelve `null` si el destino no existe,
     `persistence.ts:88`).
   - Si `targetPath` **existe** pero **no hay origen verificable** (falta `_metadata.source_hash`
     —base no creada por `migrateJsonToSqlite`— y no se pasa `expectedSourceHash`) → **veto por
     defecto**: sin hash contra el que comparar, no se puede probar que el destino sea la fuente
     de verdad, y sobrescribirlo sería una escritura a ciegas.
   - Hoy la escritura es atómica (`persistence.ts:190-202`) pero **sin backup del destino** →
     puede sobrescribir la fuente de verdad con estado truncado sin dejar rastro.
4. **No migrar sobre un destino con `state_snapshot` de runtime.** El mecanismo real de la
   destrucción es el **`renameSync` sobre el destino** (`sqlitePersistence.ts:790`): la base en
   uso queda sin su tabla canónica ("no such table"). En 3G: detección **antes** de renombrar →
   error `sqlite_target_not_migratable`. **No** hay "o migración versionada": la migración
   rechaza; la evolución del esquema se resuelve con `PRAGMA user_version` (punto 7), no
   reconstruyendo la base.
5. **Reconstrucción sin `.map()` silencioso**: `exportSqliteToJson` (`:916-1024`) tiene `catch {}`
   vacíos y `.map(JSON.parse)` directos. En 3G: parseo estricto por fila con **diagnóstico que
   nombre la clave y el id**; una fila corrupta aborta la exportación con diagnóstico (nunca se
   salta en silencio).
6. **Consistencia del origen, observable:** hoy el JSON de origen se relee tres veces durante la
   migración (`sqlitePersistence.ts:206, 227, 403`) → el estado, el backup y el hash pueden
   divergir. En 3G: se lee **una vez**, se congela en memoria y de ahí salen estado, backup y
   hash. **Verificable**: `_metadata.source_hash` (SHA-256) debe coincidir con el SHA-256 de los
   bytes congelados y con el hash del respaldo creado.
7. **Esquema versionado**: `PRAGMA user_version` + `_metadata.schema_version`. Sin ella, la
   evolución del esquema SQLite no es segura.
8. **Endurecimiento de la RUTA JSON (ADR-3G-014) — la fuente de verdad también se protege.**
   El riesgo R11-02 no es solo de SQLite: la ruta JSON tiene tres pérdidas silenciosas:

   a. La whitelist de `migrateState` (`server.ts:813-853`) **descarta en silencio** toda clave
      superior fuera de su lista, y el siguiente `persist()` reescribe `server_db.json` sin ella.
      → En 3G: una clave desconocida hace que la carga **no reescriba** el archivo (fallo
      cerrado con diagnóstico), en lugar de truncar en silencio.
   b. El rollback en memoria que exige §18 existe **solo en SQLite**
      (`sqliteStateStore.ts:348-361`); en JSON, `persistDatabaseStateSafely`
      (`persistence.ts:268-289`) lanza y `appState` conserva la mutación → disco y memoria
      quedan incoherentes. → En 3G: el store JSON restaura el último estado commiteado en
      memoria cuando la escritura falla.
   c. `/api/admin/restore` (`server.ts:4690-5244`) valida 7 arrays (`:4704-4719`) y **no** valida
      `schemaVersion`, `rounds` ni `roundSnapshots`: un archivo con versión desconocida degrada y
      se persiste. → En 3G: la restauración valida el esquema con la misma guardia del punto 2.
   d. `restoreDatabaseFromBackup` (`persistence.ts:294-314`) escribe el respaldo **crudo**, sin
      validar esquema ni whitelist, e **ignora** el fallo de `createDatabaseBackup` (`:309`);
      `JsonStateStore.restoreBackup` (`stateStore.ts:168`) recarga vía `migrateState` → el
      truncamiento silencioso de (a) se repite por esta vía. → En 3G: la restauración valida
      esquema y whitelist **antes** de escribir, y un fallo al crear el respaldo **impide** la
      restauración (no se ignora).

### 9.5 Verificación de la migración (anti-pérdida silenciosa)

La verificación actual (`verifySqliteDatabase`, `:819-859`) **puede dar VERDE con pérdida
moderna**: los conteos por tabla se *reportan* sin compararse contra el origen y `ok` deriva
solo de `PRAGMA integrity_check`.

**Método obligatorio en 3G: igualdad profunda, no conteos.**

```text
1. Origen:  stateV3 = JSON de partida (con fixture NO VACÍO: al menos 1 ronda, 1 snapshot,
           1 qualification, 1 qualificationHistory, ≥2 notas, 1 publicationHistory).
2. migrate → verificar migración a SQLite.
3. export  → stateV3' = JSON reconstruido.
4. ASSERT deepStrictEqual(normalize(stateV3'), normalize(stateV3))  — con el orden de claves
   normalizado y comparando la forma serializada (JSON.parse(JSON.stringify(x))), para que
   `undefined`, `NaN` y `Date` no produzcan falsos positivos ni falsos negativos.
5. Si falla → la migración/exportación es un ERROR, no una advertencia: se borra el
   temporal y se lanza con la lista EXACTA de claves divergentes.
6. Canario POR COLECCIÓN: antes de comparar, assert.ok(stateV3.<colección>.length > 0) para
   cada colección moderna del fixture. Un canario único (solo `rounds`) dejaría pasar un
   fixture vacío en las otras 11.
7. La igualdad exige preservar el **CONJUNTO de claves**, no solo sus valores: la exportación
   debe emitir exactamente las mismas claves que el origen (presencia y ausencia). Hoy la
   exportación solo tiene flags `has_*` para 6 claves y el resto se infiere: una clave presente
   en el origen y ausente en el destino produciría una diferencia invisible para los conteos.
   La comparación usa el **conjunto de claves** del origen comoexpected set.
```

**Condición indispensable (corrige un punto ciego del método):** `exportSqliteToJson` **prefiere
la fila `state_snapshot`** si existe (`sqlitePersistence.ts:875-895`). Si la migración escribe el
blob, la comparación de §9.5 compararía **blob contra origen** (verde trivial) y **nunca leería
las tablas**: la verificación no probaría nada de la vía relacional y el caso de "fila corrupta"
(V-07) sería inalcanzable.

Por tanto, la base usada para la verificación de fidelidad **NO debe tener fila en
`state_snapshot`** (o la exportación debe admitir un flag explícito `ignoreSnapshot`), y así debe
decirlo V-02, V-07 y V-08.

**Comprobaciones adicionales obligatorias:**

| # | Comprobación | Resultado exigido |
|---|---|---|
| V-01 | Fixture V3 no vacío (canario) | El test falla si el fixture se vacía |
| V-02 | `deepStrictEqual` del round-trip completo, **sobre una base sin fila `state_snapshot`** (o con `ignoreSnapshot`), para que la vía relacional sea la que se lee | Idéntico |
| V-03 | Estado moderno no representable | **Lanza** y **no crea** `.sqlite` |
| V-04 | `schemaVersion` mayor que el soportado | **Lanza** `unsupported_schema_version` |
| V-05 | Migración dos veces sobre la misma base | Idempotente o error explícito (`sqlite_target_not_migratable`); nunca "no such table" (el `renameSync` sobre el destino queda detectado antes) |
| V-06 | `exportSqliteToJson` dirigido al JSON real | **Rechazado**; el MD5 del origen no cambia |
| V-07 | `exportSqliteToJson` con fila corrupta (base sin `state_snapshot`, para que la fila de la tabla sea la que se lee) | Error con **diagnóstico por clave e id** |
| V-08 | Apertura con `SqliteStateStore` de la base migrada | `getState()` conserva rondas, snapshots, cualificaciones e historial; y la base migrada **debe** contener la fila `state_snapshot` para ser abrible en runtime |
| V-09 | Apertura y `persist()` de una base **legacy** (sin fila `state_snapshot`) | **Falla cerrado** con `sqlite_base_not_runtime_schema` (hoy abre, repara inventando rondas legacy y canoniza el truncado: `sqliteStateStore.ts:241-243, 335-342`) |
| V-10 | Conteos por tabla (los 12 actuales) | Se mantienen como **diagnóstico**, nunca como prueba de fidelidad |

### 9.6 Autoridad de la fuente de verdad por fase

| Fase | Autoridad | Regla |
|---|---|---|
| JSON → SQLite | **JSON** | SQLite es derivado; el JSON manda |
| Runtime SQLite | `state_snapshot` (el blob canónico) | **Única autoridad dentro de SQLite**; las tablas relacionales son proyección derivada y nunca se leen para decidir. Solo si el usuario eligió SQLite explícitamente; la fuente de verdad lógica sigue siendo el JSON |
| SQLite → JSON | **SQLite, con veto** | Exportación bloqueada sobre la fuente de verdad sin flag + verificación de hash (ADR-3G-006) |
| Migración fallida | **JSON** | Nada commiteado; destino intacto |
| Migración parcial | **JSON** | Imposible con transacción; si ocurre, se revierte |
| Recuperación | **Respaldo verificado** | `restoreBackup` con verificación de hash |

**JSON no es promovido a otra cosa en 3G.** El cutover de producción a SQLite es OUT OF SCOPE
(§5) y exige decisión humana propia.

---

## 10. WS-C — Arquitectura de pruebas de persistencia (R11-03)

### 10.1 Fixture V3 canario (obligatorio)

El fixture **debe ser capaz de detectar pérdida silenciosa**. Si sus colecciones modernas están
vacías, `deepStrictEqual` pasaría trivialmente.

```text
FIXTURE V3 (mínimo, no negociable)
  schemaVersion: 3
  competitions[1] · editions[1] · rulesets[1] · rulesetVersions[1] · rubrics[1]
  penaltyDefinitions[2]
  rounds[2]
    · una ronda moderna `draft` con version, judgePanel (2 jueces), quorum,
      qualifyingSlots y metadata
    · una ronda `published` con version, publicationHistory[1] y snapshot
  roundSnapshots[2]  (id = round.id)
    · rúbrica + criterios, escala, penalizaciones, judgePanel congelado,
      qualifyingSlots, additionalMedalists, metadata, roundType, roundName,
      qualificationRule (configurada = true, maxQualifiers = 1)
  qualifications[1]        (con assignments, tieAtCut y supersedes)
  qualificationHistory[1] (con al menos 2 entradas)
  scores[3]                (con roundId, revision y criteriaScores)
  tieResolutions[1] · judgeActiveDancers[1] · dismissedDebateVoteIds[1]
  auditLog[3] · processedOperations[1] · scoreReviewRequests[1]
```

### 10.2 Verificación por clave (no solo deep-equal)

Además de la igualdad profunda, el test debe **enumerar** que cada clave moderna del origen
aparece en el destino con la misma clave y el mismo número de entradas, para que el diagnóstico
de un fallo sea accionable (`faltó: roundSnapshots (2)`).

### 10.3 Regresión obligatoria

`npm test` completo (incluye `test/step3e_*` 52/52 y las 180 pruebas de 3F), `npm run test:all`,
`npm run test:browser`, `npm run lint`, `npm run build`.

---

## 11. WS-D — Integridad del borrado de ronda legacy (R11-07)

### 11.1 Pertenencia canónica

La única fuente de verdad de pertenencia es:

```text
isScoreInRound(score, targetRound, rounds, participant)   src/services/roundScope.ts:150-166
  · score.roundId presente → pertenece solo si score.roundId === targetRound.id
  · score sin roundId     → pertenece solo a la ronda legacy por defecto
                             (isLegacyDefaultRound: id round-<cat>-<mod> + legacyRoundKey
                              <cat>_<mod> + rulesetVersionId 'ruleset-legacy-v1')
  · el participante debe coincidir en modalidad y categoría
```

`resolveScoringRound` decide **la ronda de escritura**, no la pertenencia; `findScoreIndex` /
`scoreIdentity` sirven para **identidad**, no para contar.

### 11.2 Regla de borrabilidad (reemplaza `judgePanelEngine.ts:925`)

Una ronda es borrable si y solo si:

```text
status ∈ { draft, ready }                       (gate existente, judgePanelEngine.ts:910)
∧ sin snapshot (ni round.snapshot ni state.roundSnapshots[id])   (:918)
∧ ∅ notas que le pertenezcan según isScoreInRound
```

La tercera condición **reemplaza** la igualdad ingenua `s.roundId === round.id` y **debe incluir
las ausencias** (`didNotShow`), que son notas.

**El `participant` es obligatorio** en la llamada: `isScoreInRound` solo valida modalidad y
categoría si se le pasa `participant` (`roundScope.ts:158-163`). Sin él, una nota legacy de
**otra** modalidad bloquearía rondas modernas, contradiciendo §11.3. La implementación debe
resolver `state.dancers.find(d => d.id === score.dancerId)` para cada nota.
**Caso "participante inexistente"** (nota huérfana): se trata como **bloqueante** (la nota no
tiene contexto de ronda verificable → no se puede afirmar que esté libre); se registra en el
diagnóstico (`blockingScoreIds`) para que la mesa de control pueda resolverlo.

### 11.3 Caso ambiguo resuelto

Nota legacy sin `roundId` en una modalidad con varias rondas y ninguna activa: **no es ambiguo
para el borrado**. Pertenece a la ronda legacy por defecto de su modalidad y a ninguna moderna.

| Operación | Resultado |
|---|---|
| Borrar la ronda legacy por defecto con ≥1 nota legacy de esa modalidad | **409** (si no, las notas quedan *detached*: `includeLegacyUnscopedScores` solo se activa en la ronda legacy) |
| Borrar una ronda moderna con notas legacy ajenas | Permitido (esas notas no le pertenecen) |

**Impacto operativo real (verificado sobre `server_db.json`):** la migración sintetiza 25 rondas
legacy (`persistence.ts:486-528`); la base real tiene **2 notas legacy sin `roundId`** (1
participante), de modo que **solo 1 de las 25 rondas** quedaría bloqueada; las otras 24 siguen
siendo borrables exactamente como hoy. **No hay UI de borrado** (`api.deleteRound` sin
llamadores), luego el impacto de UX es nulo.

**Camino de recuperación (§18):** una ronda legacy bloqueada **no se borra**. Las vías reales
verificadas en el código son:
(1) **Supresor** de la nota: `DELETE /api/scores/:id` (superadmin) está permitido mientras la
ronda **no** esté `closed`/`published` (`server.ts:3810+`); al borrarla, la ronda legacy deja de
tener notas propias y vuelve a ser borrable. Es la vía prevista para un estado legacy que
todavía no se ha oficializado.
(2) **Adopción en una ronda moderna**: crear la ronda, abrirla y **reenviar** las notas con su
`roundId` (no sirve `PUT /api/scores/:id`, que preserva el `roundId` de la nota existente —
`server.ts:3352` —, ni `POST /api/scores/transfer`, que traslada el participante pero **deja**
la nota original en `state.scores` — `server.ts:2301, 2316` — y seguiría bloqueando).
(3) **No borrar**: la ronda legacy es la que gobierna esas notas históricas.

No existe "borrar igual": sería justo el **detach** que D8 prohíbe.

### 11.4 Respuesta exacta

```text
HTTP 409 Conflict
{
  error: "La ronda \"X\" no puede eliminarse porque tiene N calificaciones que le pertenecen.",
  code: "round_content_conflict",
  conflict: {
    scope: "round_content",
    roundId: "<id>",
    blockingScoreCount: <n>,
    blockingScoreIds: ["<id>", ...],
    resolution: "isScoreInRound"
  }
}
```

- Nunca 400 (el conflicto es de contenido, no de forma).
- `expectedVersion`: sigue **opcional** en la API (G-08) y **obligatorio** en la UI; el chequeo
  de versión va **antes** del de contenido, de modo que un token obsoleto se informa como
  `round_version` y nunca como "tiene notas".
- `code` nuevo: el cliente debe poder distinguirlo; el mapeo equivalente al de
  `round_version_conflict` vive en `src/services/api.ts` (patrón existente).
- **UI**: hoy no existe consumidor de borrado (`api.ts` no tiene llamadores de `deleteRound`;
  `RoundAdminPanel` no ofrece la acción). Cuando exista: mostrar el 409 con el detalle y
  **nunca** una opción "borrar igual"; un 409 `round_version` se resuelve con
  `RoundConflictDialog`.

### 11.5 Auditoría

No se requiere acción nueva: `round_deleted` existe y se emite. Se enriquece su `previousValue`
con `{ round, blockingNotes, legacyNotesInModality, resolution: 'isScoreInRound' }` para que la
auditoría explique **por qué la ronda era borrable** (cuántas notas la bloqueaban: ninguna).

**El rechazo NO se audita** (mismo criterio que el resto de rechazos de estado: `round_version`,
`score_finality`, `round_close_blocked`): no se crea un evento nuevo por una negativa, y el
diagnóstico viaja en la respuesta 409. La regla es coherente en §11.5, §20.5 y §21.

### 11.6 Borrado duro, no soft-delete

El conjunto borrable no tiene snapshot, notas ni resultados oficiales. Un *soft-delete* exigiría
`deletedAt` en `Round` y filtrado en cada lector (`getModalityRounds`, `resolveEffectiveRoundPanel`,
resúmenes, exportaciones), con el riesgo de que una ronda "borrada" siga contando. Se mantiene
`state.rounds.splice` con la garantía de que nada histórico se pierde.

---

## 12. WS-E — Decisión sobre recálculo de cualificación (R11-04)

### 12.1 Decisión: **DIFERIDO** (DEFERRED-3G-01)

**Motivo exacto (con evidencia):**

1. **No hay consumidor de la clasificación.** `isQualified` se **muestra**
   (`RoundAdminPanel.tsx:493-573`); nada construye la ronda siguiente a partir de él. "Recalcular"
   no repara un sistema: reescribe un registro sin consumidor.
2. **El único caso real** es una corrección administrativa sobre ronda **publicada** (permitida
   por D8): cambia el ranking vivo, mientras el registro congelado no cambia. La divergencia hoy
   es **invisible** porque el endpoint anula `derived` cuando existe registro congelado
   (`server.ts:7391-7404`).
3. **Riesgo de bypass.** Un recálculo que cambiara quién avanza en una ronda publicada
   duplicaría la **REAPERTURA** (superadmin + motivo ≥ 10 + auditoría + `publicationHistory` +
   `supersedes`) y abriría la puerta a saltarse la finalidad de publicación (G-09) y la semántica
   de reapertura (G-10).
4. **Riesgo de regla:** el recálculo debe consumir la **regla congelada** (G-14); si resuelve
   cupos vivos reabre el hueco cerrado por ADR-3F-006.
5. **Riesgo de concurrencia:** con `expectedVersion` opcional (G-08), un recálculo sin token sería
   LWW silencioso.

### 12.2 Mitigación en 3G (solo lectura, sin escritura)

`GET /api/rounds/:id/qualification` añade, para **admin/superadmin**, un objeto **`drift`**:

```text
drift: {
  present: boolean,          // ¿la derivación viva difiere del registro congelado?
  qualifiedCountLive: number,
  qualifiedCountFrozen: number,
  differsAt: string[]        // dancerIds cuya CLASIFICACIÓN difiere
}
```

**Restricciones obligatorias (protegen GATE-C, G-22 y las regresiones de 3F):**

1. **`derived` NO se re-expone.** Con registro congelado presente, `derived` **sigue siendo
   `null`** (`server.ts:7391-7405`): el GATE-C de 3F lo anula precisamente para que nadie lea un
   cálculo vivo como decisión oficial, y 5 pruebas de regresión de 3F lo afirmar
   (`test/qualification_not_arbitrarily_editable.test.ts:337,360`,
   `test/qualification_persistence_round_trip.test.ts:372`,
   `test/previous_published_result_traceable.test.ts:468`,
   `test/snapshot_survives_restart.test.ts:360`).
2. **`drift` NO lleva `assignments` ni `isQualified`**: solo el **conjunto** de participantes
   cuya clasificación difiere y dos conteos. Es una **señal**, no una clasificación alternativa:
   si `drift` incluyera el detalle por participante, volvería a ser una vía de lectura de la
   clasificación viva y el GATE-C quedaría anulado.
3. **Definición precisa de "deriva":** diferencia en el **conjunto de clasificados**
   (`isQualified`), **no** en el ranking. Un cambio de puesto sin cambio de clasificación **no**
   es deriva (el ranking vivo puede cambiar por una corrección administrativa legítima sin que la
   clasificación deba rehacerse).
4. **El dueño de la divergencia es la mesa de control** y su vía de resolución es la
   **REAPERTURA** (superadmin + motivo ≥ 10), que ya genera un registro nuevo con `supersedes`.
   3G **no** crea una vía de escritura nueva.
5. Para el juez, el payload no cambia (GATE-A vigente): `drift` solo existe para
   admin/superadmin.

### 12.3 Corrección documental obligatoria

El contrato 3F (§7.1 y §7.8) cita un "recálculo manual administrativo" que **no existe**. En
3G se corrige esa cita a: *"el congelado ocurre al publicar y al republicar tras REOPEN"* y se
registra DEFERRED-3G-01.

### 12.4 Especificación del desbloqueo futuro (NO se implementa en 3G)

```text
POST /api/rounds/:id/qualification/recalculate
  rol: solo superadmin
  motivo: obligatorio, ≥ 10 caracteres
  expectedVersion: OBLIGATORIO (409 round_version_conflict si no coincide)
  estado: solo published
  precondición: snapshot con qualifyingSlots y qualificationRule congelada
  regla: consume SIEMPRE la regla congelada (nunca la viva)
  efecto: crea un registro append-only NUEVO en qualificationHistory[roundId] con `supersedes`;
          NO muta qualifications[roundId] mientras la ronda siga publicada
  auditoría: acción propia y distinguishable de qualification_resolved
```

**Condiciones de desbloqueo (las dos deben cumplirse):** (a) un modelo que consuma `isQualified`
para poblar la ronda siguiente (hoy no existe: eso pertenece al modelo de heats/avance, OUT OF
SCOPE); (b) un modelo de publicación superada que enlace la clasificación con la ronda
siguiente.

### 12.5 Los tres mecanismos, diferenciados

| Mecanismo | Qué muta | Quién | Auditoría |
|---|---|---|---|
| **CUALIFICACIÓN** (derivada, nivel ronda) | Registro congelado de la ronda | Servidor, al publicar/republicar | `qualification_resolved` / `qualification_calculated` |
| **CORRECCIÓN ADMINISTRATIVA** (nota) | La nota (`revision+1`, actor, motivo) | admin/superadmin | `score_override` |
| **REAPERTURA** (ronda) | El ciclo de vida de la ronda | superadmin + motivo | `round_reopened` + `publicationHistory` |

---

## 13. WS-F — Vocabulario de auditoría (R11-05)

### 13.1 Alcance mínimo (sin limpieza masiva)

De 101 acciones declaradas, 31 nunca se emiten. Retirar las 31 es un refactor amplio y **queda
fuera de alcance**. 3G actúa solo sobre lo que (a) tiene semántica duplicada o (b) tiene un hueco
real de auditoría.

### 13.2 Decisiones

| Acción | Situación | Decisión 3G |
|---|---|---|
| `round_finalized` | **Alias semántico** de `round_published` (`judgePanelEngine.ts:1966`): emitirlo daría 3 filas (`round_status_changed` + `round_published` + `round_finalized`) para una transición | **RETIRAR** del tipo `AuditActionType`. No se pierde historia: nunca se emitió |
| `round_quorum_failed` | **Duplicada y casi inalcanzable**: `finalizeRound` exige `status === 'closed'` (`judgePanelEngine.ts:1928-1932`) y el cierre ya exige cuórum o dispensa (`:1793-1850`) emitiendo `round_close_blocked` (`:1838-1844`). Su gate de publicación es prácticamente inalcanzable → emitirla crearía **una acción inerte nueva**, que es exactamente lo que WS-25 quiere evitar | **RETIRAR** (duplica `round_close_blocked`, que ya cubre el gate real con el detalle de cuórum) |
| `official_absence_confirmed` | El log real **ya contiene** esta acción (`test/persistence_and_recovery.test.ts:573`) pero **no está en el tipo**: divergencia tipo↔log | **AÑADIR** al tipo. El log histórico no se reescribe |
| Las otras 28 | Sin evento ni equivalente | **DIFERIR**: se inventarían en §26 (DEFERRED-3G-02) con su tabla de eventos reales |

### 13.3 Invariante

Tras 3G: **toda acción que el tipo declara y que el sistema puede emitir tiene semántica viva y
única**; las que se retiran nunca se emitieron (verificable en el log histórico); y el log puede
contener acciones históricas fuera del tipo, lo que **debe documentarse** para que el tipo no se
lea como un censo del log.

**Resultado de WS-F:** se retiran **2** acciones (`round_finalized`, `round_quorum_failed`) por
duplicación semántica, se añade **1** al tipo (`official_absence_confirmed`, que el log real ya
contenía) y se documentan las **28** restantes como dormidas (DEFERRED-3G-02). **Ninguna acción
nueva se emite en 3G**: el hueco de "publicación rechazada por cuórum" no es real (el gate es
inalcanzable) y no se crea una acción inerte nueva.

---

## 14. WS-G — Autoridad de la documentación de persistencia (R11-06)

### 14.1 Correcciones literales obligatorias

| Documento | Línea | Afirmación actual | Corrección |
|---|---|---|---|
| `docs/ROADMAP.md` | 583-585 | "la verificación de conteo omite `judge_active_dancers`, `dismissed_debate_vote_ids` y `tie_resolutions`" | **FALSO**: las 12 tablas están listadas y verificadas (`sqlitePersistence.ts:736-784`). Sustituir por la verificación real: **igualdad profunda del estado moderno** (WS-B §9.5) |
| `docs/ROADMAP.md` | 584 | "processedOperations se guarda como blob único en `_metadata`" | **IMPURECISO**: doble escritura (blob `:409` + tabla `processed_operations` `:656`); la exportación prefiere la tabla con fallback al blob |
| `docs/ROADMAP.md` | 585 | "`exportSqliteToJson` reconstruye con `.map()` directos sin diagnóstico" | **VIGENTE** → mantener y añadir: hoy **puede sobrescribir la fuente de verdad** sin backup del destino |
| `docs/ROADMAP.md` | 546 | token corrupto en el plan de SQLite (el adaptador «se encarga de persistir») | Corregir a español y a la nomenclatura vigente |
| `docs/ROADMAP.md` | 582-586 | falta la decisión de canónico (`state_snapshot` vs tablas) y el ensayo sobre copia | Añadir el veredicto §17 y las condiciones de ensayo |
| `AGENTS.md` (repo) | 30 | repite el riesgo de conteos omitidos | Corregir igual que ROADMAP:583-585. **No** revertir `:27-29` (fuente de verdad + copia verificada) |
| `docs/PROJECT_CONTEXT.md` | 590, 617-621 | "Migración a producción: NOT PERFORMED" | Mantener hasta que exista un ensayo real; añadir que 3G **no** hace cutover |

### 14.2 Regla de autoridad documental

La documentación de persistencia describe **lo que el código hace**, verificado con el mismo
criterio que el código: si el código cambia, la documentación cambia en el mismo trabajo
(`AGENTS.md`).

---

## 15. WS-H — Validación de `rulesetVersionId` (R11-10)

### 15.1 Problema

`createRound` (`judgePanelEngine.ts:766`) acepta cualquier `rulesetVersionId`. Consecuencia en
`createRoundSnapshot` (`scoring.ts:644-652`): si la versión no resuelve, se adopta
`state.rubrics[0]` — una rúbrica **ajena al reglamento** — o se sintetiza una con `weight:1.0`.
El snapshot queda congelado con una configuración no reproducible ni auditable.

### 15.2 Regla de validación (determinista)

`RulesetVersion.status` es **opcional** (`domain.ts:171`) y admite
`'draft' | 'active' | 'locked' | 'archived'` (`domain.ts:163`); la migración crea
`ruleset-legacy-v1` **sin `status`** (`persistence.ts:421-447`). Y `modality.rulesetVersionId`
**no existe en el tipo vivo** (`src/types/scoring.ts:112-131`; en `judgePanelEngine.ts:766` se
lee como `any`). Por eso los casos deben apoyarse en la **existencia** de la versión, no en su
estado, y la cadena de resolución debe ser explícita.

La cadena de resolución debe ser **determinista y ligada a la categoría de la ronda** (tomar
"la primera edición" sería no determinista y podría ligar la ronda al reglamento de otra
edición):

```text
requested =
    payload.rulesetVersionId?.trim()
  || category.editionId                                  → edition.activeRulesetVersionId
  || state.rulesetVersions?.find(rv => rv.isLocked)?.id?.trim()   // último recurso
  || undefined

CASO 0  requested existe y NO tiene status, o status ∈ { active, locked }  → ACEPTA
CASO 1  requested existe con status ∈ { draft, archived }  → 409 ruleset_version_not_usable
CASO 2  requested NO existe y state.rulesetVersions NO está vacío
                                                   → 422 ruleset_version_not_found
CASO 3  requested vacío y state.rulesetVersions NO está vacío
                                                   → 422 ruleset_version_required
CASO 4  requested vacío y state.rulesetVersions está vacío
                                                   → ACEPTA con 'ruleset-legacy-v1' (LEGACY)
CASO 5  payload.rulesetVersionId === 'ruleset-legacy-v1' explícito
        y existe en el estado                       → ACEPTA
        y el estado tiene versiones pero no la legacy → 422 ruleset_version_not_found
```

**Por qué el caso 4 (legacy) es alcanzable y necessary:** la migración **siempre** aplica
`migrateState` (`server.ts:855`), que crea `rulesetVersions` con `ruleset-legacy-v1`; por eso
`state.rulesetVersions` **nunca está vacío** en un estado migrado y el caso "sin versiones" solo
se da en un estado construido a mano. El caso 4 se mantiene para ese escenario, pero **no es el
camino normal**: el camino normal de un estado migrado es `requested` resuelto por la cadena
anterior (edición activa o versión bloqueada) o, en su defecto, `'ruleset-legacy-v1'` **como
valor explícito y existente en el estado** (CASO 5). Por eso el caso 3 (`required`) **no puede**
dispararse sobre un estado migrado: `ruleset-legacy-v1` siempre existe allí.

**El caso 5 es el único que degrada a `ruleset-legacy-v1`, y solo cuando el estado no tiene
versiones**: es el caso de las rondas legacy migradas (`persistence.ts:423,467`), que deben
seguir funcionando. En un estado versionado, el fallback legacy es una **degradación
silenciosa** y no se permite.

### 15.3 Fin de la adopción de rúbrica ajena

`createRoundSnapshot` (`scoring.ts:651`) **debe eliminar** el `|| state.rubrics[0]`: si el
reglamento no resuelve una rúbrica, se **sintetiza** una (como ya hace la rama de fallback) y se
declara en la auditoría del snapshot (`rubricSource: 'synthetic'`). Nunca se adopta la rúbrica de
otro reglamento.

**Alcance temporal:** el cambio se aplica **solo a capturas nuevas**. Los snapshots ya
existentes conservan la rúbrica que adoptaron en su día: reescribirlos alteraría el resultado
histórico y violaría G-05/G-20. La corrección es prospectiva y **debe documentarse** en el
informe de implementación de 3G.

**Alcance de código:** el mismo `|| state.rubrics[0]` aparece en
`src/services/competitionEngine.ts:1405`; entra también en el alcance de WS-H.

**Fuera de alcance (DEFERRED-3G-08):** la resolución de la **escala** y del **catálogo de
penalizaciones** congelados sigue por la jerarquía de modalidad/categoría/competencia
(`getEffectiveScoringScale`, `getEffectivePenaltyDefinitions`), no por
`round.rulesetVersionId`. Cambiarla alteraría **qué escala se aplica** a una modalidad: es una
regla de competencia y exige decisión de negocio explícita (AGENTS.md), no un endurecimiento
técnico. 3G lo documenta, no lo cambia.

### 15.4 Compatibilidad

- `Round.rulesetVersionId` ya es inmutable tras la creación (`updateRound` no lo toca) → **sin
  migración**.
- Las rondas legacy migradas conservan `ruleset-legacy-v1` → sin cambios.
- Los errores usan el patrón de dominio existente (`JudgePanelDomainError` con `statusCode`),
  con `code` estable para el cliente: `ruleset_version_not_found` (422),
  `ruleset_version_not_usable` (409), `ruleset_version_required` (422).

### 15.5 Requisito de prueba

Test de integración (HTTP) para los 6 casos, más una prueba de regresión de que
`createRoundSnapshot` **nunca** adopta una rúbrica de otro reglamento, y otra de que la ronda
legacy con `ruleset-legacy-v1` sigue abriéndose y publicándose.

---

## 16. WS-I — Tipos de dominio dormidos (R11-08)

### 16.1 Principio

**No hay borrado masivo.** Acción mínima: **documentar + marcar como deprecados**. Solo se actúa
sobre los que constituyen una **trampa de implementación relevante para 3G**.

### 16.2 Clasificación

| Tipo / campo | Situación | Riesgo en 3G | Acción mínima |
|---|---|---|---|
| `DancerRoundResult` / `RoundResult` (`domain.ts:824-862`) | Dos modelos del mismo concepto; el vivo es `DancerResult`/`RoundResultsSummary` (`scoring.ts:915`); el de `domain.ts` solo se reexporta (`types/index.ts:46-47`) | **Alto**: quien implemente el contrato de cualificación podría usar el modelo inerte y duplicar el ranking | Marcar `@deprecated` con puntero al modelo vivo. **No** borrar (reexportado) |
| `ScoreSubmission` de `domain.ts:642` | Duplicado con nombres incompatibles (`totalCriteriaScore/netScore` vs `totalCriteria/finalScore`); todos los consumidores usan `scoring.ts` | **Alto**: los gates de finalidad de WS-D tocan notas; un developer podría usar el tipo equivocado | Marcar `@deprecated` + nota de que el modelo persistido es el de `scoring.ts`. **No** borrar |
| `aggregateJudgeCriteria` / `aggregateJudgePanelScores` (`scoringCalculations.ts:218,312`) | Solo los usan tests; el motor vivo promedia fijo | Medio: parecen activables | Marcar `@deprecated` + nota: "scoring ponderado diferido (DEFERRED-3F-02); no usar" |
| `RubricCriterion.weight`, `criteriaAggregation`, `judgePanelAggregation`, `penaltyDeductionMethod` | **Se configuran y no se aplican** (el "configurable pero no ejecutado") | Medio: un admin configura pesos que el resultado oficial ignora | Documentar explícitamente como **dormidos** (no se activan en 3G). Sin cambio de código |
| `authorizedPenaltyJudgeIds`, `Rubric.penaltyAuthorization.requirePanelAssignment` | Se guardan, nunca se leen para autorizar | Bajo | Documentar como dormidos (penalty_judge diferido, DEFERRED-3F-03) |
| `penalty_judge` en `domain.ts:41,547,702` | Rol inexistente en `UserRole` (`scoring.ts:80`) | Bajo | Documentar como dormido; **no** retirar (vocabulario de dominio, DEFERRED-3F-03) |
| `RoundSnapshot.metadata` | Escrito (`scoring.ts:700`), nunca leído | Bajo | **Documentado**; se expone en auditoría/export si WS-G lo hace; no se elimina |
| `Participant*` (`domain.ts:585-620`), `penaltyDeductionMethod` (default en `competitionEngine.ts:1313`) | Reexportados sin uso | Nulo | **Diferidos** |
| `isDancerOfficiallyAbsent` (`scoring.ts:904`) | Firma laxa: cae a `didNotShow` histórico | Bajo | Diferido; no lo usa 3G |

### 16.3 Entregable

Una **tabla de tipos dormidos** en la documentación de arquitectura (este contrato §16 más el
informe de implementación de 3G) que declare, para cada uno: estado (dormido / deprecado /
diferido), consumidor real (o ninguno) y la decisión que lo desbloquearía. **Ninguna eliminación
de código en 3G.**

---

## 17. Source of Truth

```text
FUENTE DE VERDAD DE DATOS: server_db.json (MD5 7ea3a9cd4e475ad9a17a9b0c6e80c4f0)
  · NUNCA se modifica en 3G.
  · El adaptador SQLite es DERIVADO y opcional.
  · SQLite NO es promovido a fuente de verdad en 3G (ni en ninguna decisión de 3G).
  · Cutover de producción a SQLite = OUT OF SCOPE (§5) → requiere decisión humana propia.
```

Matriz de autoridad por fase: §9.6.

---

## 18. Migration / Recovery Contract

| Situación | Comportamiento exigido | Estado resultante | Recuperación |
|---|---|---|---|
| Fallo de la migración JSON→SQLite | **Falla cerrado**; sin transacción commiteada; sin `.sqlite`/`.tmp`/`-wal`/`-shm` residuales | Destino intacto; JSON intacto | Reintentar tras corregir la causa (diagnóstico con clave) |
| Migración parcial | Imposible (transacción); si se detecta, **se revierte** | Nada commiteado | Reintentar |
| Estado SQLite malformado (fila corrupta) | **Falla cerrado** al abrir (`SqliteStateStore.readCanonicalSnapshot` ya lanza) | No abre; no sobrescribe | `restoreBackup` verificado |
| `schemaVersion` no soportado (mayor que 3) | **Falla cerrado** con `unsupported_schema_version` | No se migra; JSON intacto | Decisión humana (no degradación automática) |
| Colección moderna ausente | **Falla cerrado** en la migración/exportación (nunca se canoniza un truncado) | Estado previo intacto | Reintentar con adaptador completo |
| Snapshot corrupto | **Falla cerrado** con diagnóstico por clave e id | No abre | `restoreBackup` |
| Fallo de exportación | Escritura atómica: el destino previo queda intacto | JSON previo intacto | Reintentar |
| Fallo de escritura atómica en runtime | **Falla cerrado** + rollback en memoria al último estado commiteado | Disco y memoria coherentes | Reintentar `persist()` |
| `/api/admin/restore` con `schemaVersion` desconocido | **Rechazada** con la misma guardia de §9.4.2 | Estado vigente intacto | — |
| `/api/admin/restore` o `restoreDatabaseFromBackup` con una clave de estado desconocida | **Rechazada** (whitelist) y **no** se escribe el archivo | Estado vigente intacto | Corregir el archivo de origen |
| Restauración cuyo respaldo no pudo verificarse | **Rechazada** (no se ignora el fallo del respaldo) | Estado vigente intacto | Generar otro respaldo |
| Exportación sobre un destino existente sin origen verificable | **Veto por defecto** | Destino intacto | — |
| Respaldo inválido | **Falla cerrado** en `createBackup`/`restoreBackup` | Estado vigente intacto | Otro respaldo verificado |
| Exportación dirigida a la fuente de verdad | **Rechazada** por veto (ADR-3G-006) salvo flag explícito + verificación de hash | `server_db.json` intacto | — |
| Migración sobre base con `state_snapshot` de runtime | **Rechazada** (`sqlite_target_not_migratable`) | Base en uso intacta | — |
| Escritura con `expectedVersion` obsoleto | 409 `round_version_conflict`; **la mutación no se aplica** | Ronda sin cambios | Reconciliación explícita en la UI (GATE-D de 3F) |
| Acceso no autorizado | 401/403 según rol; **sin datos en el cuerpo del error** | Estado sin cambios | — |
| Ronda legacy con notas | Borrado → 409 `round_content_conflict`; notas intactas | Ronda intacta | Corrección administrativa en lugar de borrar |
| Recálculo de cualificación | **No existe en 3G** (DEFERRED-3G-01) | — | — |

**Invariante de este contrato:** ninguna operación puede reportar **éxito parcial**. Un fallo
debe ser un fallo, con diagnóstico, y el estado previo debe quedar intacto.

---

## 19. API Contract

### 19.1 Endpoints con cambio de contrato

| Método | Ruta | Cambio | Respuesta de error |
|---|---|---|---|
| GET | `/api/state` | `roundSnapshots` **saneado** con el perfil §8.2; `rounds` con el perfil ampliado (§8.5.2) | 401 |
| GET | `/api/rounds` | Perfil §8.2 aplicado | 401 |
| GET | `/api/rounds/:id` | Perfil §8.2 aplicado | 401 / 404 |
| GET | `/api/rounds/:id/quorum` | **admin/superadmin** | 401 / 403 |
| GET | `/api/rounds/:id/panel` | **admin/superadmin** únicamente (403 para el juez) | 401 / 403 |
| GET | `/api/rounds/:id/quorum/status` | Juez miembro → payload mínimo; no miembro → 403; admin → completo | 401 / 403 |
| GET | `/api/rounds/:id/qualification` | Admin/superadmin: añade **`drift`** (sin `assignments`, sin `isQualified`; `derived` sigue anulado si hay registro congelado, §12.2). Juez: sin cambios (GATE-A) | 401 / 403 / 404 |
| DELETE | `/api/rounds/:id` | Gate de contenido por `isScoreInRound` (§11.2) | 401 / 403 / 409 `round_content_conflict` |
| POST | `/api/rounds` | Validación de `rulesetVersionId` (§15.2) | 401 / 403 / 422 / 409 |

### 19.2 Endpoints nuevos

Ninguno. 3G **no añade endpoints**: endurece los existentes. (El recálculo de cualificación
queda diferido; su especificación futura está en §12.4 y **no** se implementa.)

### 19.3 Formato de error

Se reutiliza el patrón vigente: `{ error, code?, conflict? }`. `code` es estable y diferenciable
por el cliente: `round_version_conflict`, `round_content_conflict`,
`ruleset_version_not_found`, `ruleset_version_not_usable`, `ruleset_version_required`.

---

## 20. Security Contract

1. **Roles sin cambios**: `judge | admin | superadmin`. Ningún rol nuevo.
2. **Frontera de información** (§8): tabla de visibilidad por endpoint y campo, verificada por
   pruebas negativas **con su par positivo** (un rechazo que ocultara información necesaria para
   calificar también falla el test).
3. **El cuerpo de un 403 no contiene configuración**: no revela umbrales, cupos ni panelists.
4. **Ningún endpoint 3G acepta datos del cliente para decidir configuración o clasificación.**
5. **Auditoría**: toda operación sensible de 3G (rechazo de borrado por contenido, rechazo de
   publicación por cuórum, recargo de evento de auditoría) deja traza según §21.
6. **`server_db.json`**: no se lee ni escribe en 3G salvo en base temporal de prueba; cualquier
   prueba que lo toque debe usar copia verificada.
7. **La exportación a la fuente de verdad** está vetada por defecto (§9.4.3).
8. **No se exponen datos sensibles** (`passwordHash`, sesiones, tokens) por los endpoints de 3G;
   `GET /api/audit` sigue siendo admin/superadmin.

---

## 21. Audit Contract

| Evento | Momento | Acción | previousValue/newValue |
|---|---|---|---|
| Publicación rechazada por cuórum | `finalizeRound` (`:1936`) | **Sin evento**: el gate es prácticamente inalcanzable (exige `closed`, que ya exige cuórum o dispensa) y `round_close_blocked` cubre el gate real con el detalle de cuórum | — |
| Borrado de ronda rechazado por contenido | `deleteRound` detecta notas propias | **No se audita** el rechazo (igual que `round_version`, `score_finality`); se enriquece `round_deleted` | `previousValue` de `round_deleted` incluye `blockingNotes` |
| Confirmación de ausencia oficial | `POST /api/dancers/:id/official-absence` (`server.ts:3994-4070`) | `official_absence_confirmed` — **3G cablea la emisión** (hoy el handler no llama a `appendAuditEntry`) y añade la acción al tipo (§13.2) | `previousValue`/`newValue` con el estado de ausencia antes/después |
| Publicación de ronda | `finalizeRound` | `round_published` (existente) | Ya completo |
| Apertura de ronda | `openRound` | `round_opened` + `round_status_changed` (existentes) | Ya completo |

**Invariante:** la auditoría es append-only; ninguna entrada se edita ni se borra; toda entrada
identifica actor, momento, ronda (cuando aplica) y la transición con antes/después.

---

## 22. Compatibility Contract

1. **Cuádruplo legacy** (`id = round-<cat>-<mod>`, `legacyRoundKey`, `ruleset-legacy-v1`, sin
   snapshot): **byte a byte idéntico** tras V2→V3 y tras cualquier operación 3G.
2. **Migración V2→V3** (`persistence.ts:552-588`): sin cambios de comportamiento. La **guarda de
   `schemaVersion` no soportado** (§9.4.2) se ubica al inicio de `migrateState`
   (`server.ts:754`) y afecta solo a estados con versión **mayor** que 3 (hoy inexistentes) →
   sin impacto en datos reales; además evita que un estado **V3** vuelva a pasar por la síntesis
   legacy (que hoy sí ocurre porque el guard es `=== 2`).
3. **Notas legacy sin `roundId`**: siguen resolviéndose por la ronda legacy por defecto
   (G-04); 3G **no cambia** `isScoreInRound`, solo lo usa donde hoy se usa igualdad ingenua.
4. **Rondas legacy en `draft`**: siguen calificables por el carván de 3F.
5. **Clientes REST**: los cambios de 3G son restrictivos salvo una sustitución explícita (ADR-3G-016): `additionalMedalists` desaparece para el juez y llega el derivado `medalScope.lastAwardedRank`.
   El cliente UI 3F se adapta en el mismo trabajo (verificación de navegador obligatoria).
6. **API pública**: no se elimina ningún endpoint ni campo que la UI vigente consuma; si un
   campo desaparece para un rol, es porque ese rol no lo usaba (verificado por prueba).

---

## 23. Test Contract

### 23.1 Tipos de prueba por criterio

| AC | Unidad | Integración (HTTP) | Seguridad (negativa + par positivo) | Migración | Navegador | Regresión |
|---|---|---|---|---|---|---|
| AC-3G-01 | — | ✅ | ✅ | — | ✅ (UI de juez) | 3E/3F |
| AC-3G-02 | — | ✅ | ✅ | — | — | — |
| AC-3G-03 | — | ✅ | ✅ | — | ✅ | — |
| AC-3G-04 | — | ✅ | ✅ (par positivo) | — | ✅ (UI admin) | — |
| AC-3G-05 | ✅ | — | — | ✅ | — | — |
| AC-3G-06 | — | — | — | ✅ | — | — |
| AC-3G-07 | — | — | — | ✅ | — | — |
| AC-3G-08 | — | — | — | ✅ | — | — |
| AC-3G-09 | — | — | — | ✅ | — | — |
| AC-3G-10 | ✅ | — | — | ✅ | — | — |
| AC-3G-11 | ✅ | ✅ | — | — | — | 3E |
| AC-3G-12 | ✅ | ✅ | — | — | ✅ | — |
| AC-3G-13 | ✅ | ✅ | — | — | — | 3B/3F |
| AC-3G-14 | ✅ (estático) | — | — | — | — | `audit_trail` |
| AC-3G-15 | — | — | — | — | — | — |
| AC-3G-16 | — | — | — | — | ✅ | **toda la suite** |
| AC-3G-17 | ✅ | ✅ | ✅ | — | — | 3F (congelado) |
| AC-3G-18 | ✅ | — | — | ✅ | — | — |
| AC-3G-19 | — | — | — | — | — | — (documental) |
| AC-3G-20 | — | — | — | — | — | — (documental) |
| AC-3G-21 | ✅ | ✅ | ✅ | ✅ | — | `persistence_and_recovery` |
| AC-3G-22 | ✅ | — | ✅ | ✅ | — | — |
| AC-3G-23 | — | ✅ | — | — | ✅ | 3F (podio, votos, citaciones) |

### 23.2 Ficheros de prueba propuestos

| Fichero | Cubre | Fichero existente asociado |
|---|---|---|
| `test/step3g_judge_information_boundary.test.ts` | AC-3G-01..04 | — (nuevo) |
| `test/step3g_sqlite_v3_fixture_no_silent_loss.test.ts` | AC-3G-05..09 | `test/sqlite_state_store.test.ts` |
| `test/step3g_sqlite_migration_fail_closed.test.ts` | AC-3G-05, AC-3G-10 | `test/persistence_and_recovery.test.ts` |
| `test/step3g_legacy_round_delete_scope.test.ts` | AC-3G-11, AC-3G-12 | `test/step3e_judge_panel_and_quorum_engine.test.ts` |
| `test/step3g_audit_vocabulary.test.ts` | AC-3G-14 | `test/audit_trail.test.ts` |
| `test/step3g_ruleset_version_id_validation.test.ts` | AC-3G-13 | `test/step3b_competition_edition_ruleset_engine.test.ts` |
| `test/step3g_documentation_authority.test.ts` | AC-3G-15 | — (comprobación documental) |
| `test/step3g_regression_invariants.test.ts` | AC-3G-16 (G-01..G-22) | — (nuevo) |
| `test/step3g_judge_medal_scope.test.ts` | AC-3G-23 | — (nuevo, equivalencia del derivado) |
| `test/step3g_json_route_integrity.test.ts` | AC-3G-21 | — (nuevo, ruta JSON fail-closed) |
| `test/browser/step3g_judge_client_not_broken.test.ts` | AC-3G-01/03/04 (navegador) + AC-3G-23 | `test/browser/real_browser_indexeddb.test.ts` (infraestructura Playwright + `createApp`) |

### 23.3 Anti-"verde por omisión"

1. Cada archivo construye su fixture en `beforeEach`: Node ejecuta un archivo por proceso
   (`scripts/run-tests.mjs`), no hay estado compartido entre archivos pero sí dentro.
2. **Canario de fixture**: antes de comparar, `assert.ok(fixture.rounds.length > 0)` — si el
   fixture se vacía, la igualdad profunda pasaría trivialmente.
3. Cada prueba de seguridad tiene **par positivo**: un rechazo que ocultara información
   necesaria para calificar también falla el test.
4. Ningún `skip` sin motivo escrito; el diferido de WS-E (si se materializa como skip) es
   visible y justificado.
5. Las comparaciones de persistencia usan **igualdad profunda** y **diagnóstico por clave**, no
   conteos.

### 23.4 Regresión obligatoria (G-01..G-22)

Pruebas existentes que deben seguir verdes: `test/step3e_*` (52/52), las 180 pruebas de 3F,
`test/step3d_*`, `test/persistence_and_recovery.test.ts`, `test/json_state_store.test.ts`,
`test/optimistic_concurrency_revision.test.ts`, `test/audit_trail.test.ts`,
`test/score_transfer.test.ts`, `test/tie_integration_and_debate.test.ts`,
`test/two_clients_local_integration.test.ts`, `test/offline_queue_and_idempotency.test.ts`,
`test/code_review_regressions.test.ts`, `test/restore_credentials_regression.test.ts`.

Pruebas **nuevas** obligatorias (una por garantía de riesgo alto): G-01/G-02 (panel congelado
sigue siendo la autoridad tras cualquier operación 3G), G-03/G-04 (identidad y aislamiento), G-05
(penalizaciones históricas), G-06 (permutación de empate), G-09 (finalidad), G-10/G-11/G-12/G-13/G-14
(cualificación y reapertura), G-15 (corrección), G-16 (auditoría), G-17/G-18/G-19 (esquema,
migración y legacy), G-20 (autoridad de resultados y paridad juez/servidor), **G-21/G-22**
(GATE-A y GATE-C intactos: el recorte de WS-A no debe abrir ni la configuración ni la
clasificación viva).

---

## 24. Acceptance Criteria

```text
AC-3G-01  Un juez NO recibe en GET /api/state ni en GET /api/rounds* ninguna clave de mesa de
          control: qualifyingSlots, qualificationRule, additionalMedalists, metadata, version,
          publicationHistory, quorum (modo y umbral), headJudgeId y authorizedPenaltyJudgeIds —
          y el snapshot llega recortado con el mismo perfil. LA MEMBRESÍA DEL PANEL
          (assignedJudgeIds, en ronda y modalidad) SIGUE SIENDO VISIBLE: es necesaria para
          calificar y para el podio compartido (§8.2, ADR-3G-015).
          (R11-01) · Evidencia: test/step3g_judge_information_boundary.test.ts

AC-3G-02  Un juez NO puede obtener la configuración de cuórum: GET /api/rounds/:id/quorum → 403;
          GET /api/rounds/:id/quorum/status devuelve el payload mínimo sin umbral ni
          missingAssignedJudges; GET /api/rounds/:id/panel no devuelve el quórum.
          (R11-01) · Evidencia: test/step3g_judge_information_boundary.test.ts

AC-3G-03  Un juez NO puede obtener el snapshot completo de una ronda: no recibe
          snapshot.judgePanel completo, ni snapshot.metadata, ni snapshot.qualificationRule,
          ni snapshot.qualifyingSlots, ni snapshot.additionalMedalists; sí recibe rúbrica,
          escala y penalizaciones congeladas (necesarias para calificar).
          (R11-01) · Evidencia: test/step3g_judge_information_boundary.test.ts

AC-3G-04  Admin y Superadmin conservan la visibilidad completa de configuración: rondas,
          snapshots, quórum, panel, cupos, regla, historial de publicaciones, cualificación e
          historial de cualificación. (R11-01) · Evidencia: mismo test (par positivo)

AC-3G-05  La migración JSON→SQLite NO puede perder estado moderno en silencio: si una clave
          moderna no es representable, falla cerrado y no crea ningún .sqlite; la verificación
          no puede dar verde con pérdida. (R11-02) · Evidencia:
          test/step3g_sqlite_migration_fail_closed.test.ts

AC-3G-06  El round-trip JSON→SQLite→JSON preserva el estado moderno completo con igualdad
          profunda (no conteos) sobre un fixture V3 no vacío. (R11-02/R11-03) · Evidencia:
          test/step3g_sqlite_v3_fixture_no_silent_loss.test.ts

AC-3G-07  Los snapshots de ronda (panel congelado, rúbrica, escala, penalizaciones, cupos y
          regla de corte) sobreviven al round-trip de persistencia sin alteración. (R11-03)

AC-3G-08  `qualifications` y `qualificationHistory` (con `supersedes` y `assignments`) sobreviven
          al round-trip de persistencia, y la apertura con SqliteStateStore no los canoniza
          fuera. (R11-03)

AC-3G-09  La migración es idempotente: aplicarla dos veces no destruye la base ni la tabla
          canónica de runtime, y produce el mismo estado. (R11-02)

AC-3G-10  Toda migración insegura falla cerrado: schemaVersion no soportado, destino con
          state_snapshot de runtime, exportación dirigida a la fuente de verdad JSON, o fila
          corrupta → error explícito, sin estado parcial y sin sobrescribir el origen.
          (R11-02)

AC-3G-11  deleteRound respeta la pertenencia canónica (isScoreInRound): una ronda con notas
          propias —incluidas notas legacy sin roundId que pertenecen a la ronda legacy por
          defecto— no es borrable. (R11-07) · Evidencia:
          test/step3g_legacy_round_delete_scope.test.ts

AC-3G-12  Ninguna operación puede separar notas de su contexto histórico: el borrado de una
          ronda no puede dejar notas huérfanas; el borrado de un participante con notas de ronda
          cerrada/publicada sigue bloqueado; el traslado sigue bloqueado en CLOSED/PUBLISHED.
          (R11-07) · Evidencia: mismo test + regresión de Step 3F

AC-3G-13  La validación de rulesetVersionId es determinista y documentada (6 casos): 422
          not_found, 409 not_usable, 422 required, y el fallback legacy solo cuando el estado no
          tiene versiones; createRoundSnapshot nunca adopta la rúbrica de otro reglamento.
          (R11-10) · Evidencia: test/step3g_ruleset_version_id_validation.test.ts

AC-3G-14  El vocabulario de auditoría no contiene campos contractualmente inertes sin
          explicación: `round_finalized` retirado por duplicar `round_published`;
          `round_quorum_failed` retirado por duplicar `round_close_blocked`;
          `official_absence_confirmed` añadido al tipo (el log real ya lo contenía); el resto
          inventariado como dormido en la documentación. (R11-05) · Evidencia:
          test/step3g_audit_vocabulary.test.ts

AC-3G-15  La documentación (ROADMAP, AGENTS, PROJECT_CONTEXT) refleja la arquitectura de
          persistencia REAL: verificación por igualdad profunda, riesgo de sobrescritura de la
          fuente de verdad, canónico elegido, y la afirmación falsa sobre los conteos
          corregida. (R11-06) · Evidencia: test/step3g_documentation_authority.test.ts

AC-3G-16  Toda la regresión de Step 3E (52/52) y de Step 3F (180 pruebas) sigue verde; npm test,
          test:all, browser, lint y build en verde; server_db.json con MD5
          7ea3a9cd4e475ad9a17a9b0c6e80c4f0. (G-01..G-22) · Evidencia:
          test/step3g_regression_invariants.test.ts + suite completa

AC-3G-17  La señal de deriva de cualificación es de SOLO LECTURA y NO expone la clasificación
          viva: con registro congelado, `derived` SIGUE siendo null (GATE-C) y `drift` solo
          contiene el conjunto de dancerIds cuya clasificación difiere y dos conteos, sin
          `assignments` ni `isQualified`; el juez no la ve; ninguna ruta escribe ni muta una
          clasificación. (R11-04 mitigación) · Evidencia:
          test/step3g_judge_information_boundary.test.ts + invariantes de congelado

AC-3G-18  La migración a SQLite no degrada un schemaVersion desconocido: un estado con
          versión mayor que la soportada se rechaza, no se reescribe a V3.
          (R11-02/ADR-3G-005) · Evidencia: test/step3g_sqlite_migration_fail_closed.test.ts

AC-3G-19  Los tipos dormidos están documentados y marcados como deprecados; NO se elimina
          código de tipos en 3G; ningún helper de scoring ponderado queda activable por
          accidente. (R11-08) · Evidencia: test/step3g_documentation_authority.test.ts

AC-3G-20  La implementación de 3G se documenta en
          docs/PHASE 3 — STEP 3G — IMPLEMENTATION REPORT.md con el mismo formato de 3F
          (baseline, workstreams, gates, matriz AC, API, persistencia, UI, seguridad, auditoría,
          tests, regresión, migración, diferidos, limitaciones, ficheros, estado Git y veredicto).

AC-3G-21  La RUTA JSON (la fuente de verdad) queda endurecida: una clave de estado
          desconocida impide reescribir server_db.json; un fallo de escritura restaura el
          último estado commiteado en memoria; /api/admin/restore y
          restoreDatabaseFromBackup rechazan un esquema o una clave desconocidos.
          (ADR-3G-014) · Evidencia: test/step3g_json_route_integrity.test.ts

AC-3G-22  La exportación a la fuente de verdad está vetada por defecto y con firma
          explícita (allowOverwriteSourceOfTruth / expectedSourceHash en SHA-256); un destino
          existente sin origen verificable también se veta; un destino nuevo se permite sin
          respaldo. (R11-02/ADR-3G-006) · Evidencia:
          test/step3g_sqlite_migration_fail_closed.test.ts

AC-3G-23  El recorte de WS-A NO degrada la aplicación para el juez: con sesión de juez, el
          podio muestra las notas correctas (no ceros), los botones de voto en empate siguen
          visibles y la citación de debate se recibe. (ADR-3G-015 + ADR-3G-016: el juez recibe
          el derivado `medalScope.lastAwardedRank`, no `additionalMedalists`) · Evidencia:
          test/browser/step3g_judge_client_not_broken.test.ts (Playwright + createApp) y
          test/step3g_judge_medal_scope.test.ts (equivalencia funcional)
```

---

## 25. Risks

```text
R3G-01  El recorte de información rompe una vista del cliente que usa un campo protegido.
        → Mitigación: par positivo obligatorio en cada prueba de seguridad + verificación de
        navegador; cuando el dato es imprescindible para operar (ámbito de premios) se expone un
        valor DERIVADO server-side (ADR-3G-016), nunca la configuración.
R3G-02  Un recorte demasiado agresivo elimina al juez la rúbrica/escala/penalizaciones que
        necesita para calificar →snapshot ilegible en la ronda.
        → Mitigación: AC-3G-03 define explícitamente lo que el juez SÍ conserva.
R3G-03  La migración SQLite cubre 12 colecciones nuevas y algo queda fuera → pérdida silenciosa
        reintroducida.
        → Mitigación: puerta D permanente ("si no se puede representar, se falla cerrado") +
        igualdad profunda + canario de fixture + diagnóstico por clave.
R3G-04  `exportSqliteToJson` con veto puede romper un flujo legítimo de exportación.
        → Mitigación: el veto aplica a la ruta de la fuente de verdad; la exportación a un
        destino nuevo sigue permitida, con backup verificado del destino.
R3G-05  La guarda de schemaVersion no soportado bloquea una base legítima con `schemaVersion`
        ausente en un contexto heredado.
        → Mitigación: la guarda solo aplica a versiones MAYORES que la soportada; ausencia, 1, 2
        y 3 siguen migrando.
R3G-06  El gate de contenido de deleteRound bloquea borrados que la operación consideraba
        válidos (notas legacy en una modalidad con varias rondas).
        → Mitigación: la pertenencia canónica es la MISMA que usa el resto del sistema
        (isScoreInRound); una ronda moderna no se ve afectada por notas legacy ajenas.
R3G-07  Retirar `round_finalized` del tipo rompe código que lo consuma.
        → Mitigación: la acción nunca se emitió (verificable en el log histórico); el cambio es
        de tipo, no de datos.
R3G-08  Validar `rulesetVersionId` rompe la creación de rondas en estados legacy.
        → Mitigación: caso 5 (estado sin versiones → legacy) y prueba de regresión con ronda
        legacy migrada.
R3G-09  El recálculo diferido deja una divergencia viva entre ranking y clasificación
        congelada.
        → Mitigación: la señal de deriva (§12.2) la hace visible para la mesa de control sin
        abrir vías de escritura.
R3G-10  El contrato 3F cita un mecanismo inexistente (recálculo manual).
        → Mitigación: corrección documental obligatoria (§12.3).
R3G-11  El endpoint de cuórum pasa a ser admin-only y alguna vista de juez lo usa.
        → Mitigación: verificación de consumidor antes del cambio + par positivo.
R3G-12  3G se interprete como cierre de la Etapa 4 o 7 del ROADMAP.
R3G-13  El recorte de WS-A vuelve a implementarse "recortando de más" y rompe al cliente de
        juez (podio en ceros, votos y citaciones) — el modo de fallo detectado en la revisión.
        → Mitigación: ADR-3G-015 (la membresía NO se recorta), ADR-3G-016 (ámbito de premios
        como valor derivado), AC-3G-23 (prueba de navegador con par positivo) y §8.6
        (verificación de no-regresión de cliente).
R3G-14  La re-exposición de `derived` para mostrar la deriva rompe GATE-C y 5 regresiones de 3F.
        → Mitigación: §12.2 (restricciones 1-2) y AC-3G-17.
R3G-15  La puerta D sustituida por la guardia de whitelist deja de ser una condición viva.
        → Mitigación: la guardia es una whitelist **exhaustiva y permanente**
        (`SUPPORTED_STATE_KEYS`), verificable con un test que inyecta una clave desconocida.
R3G-16  La verificación por igualdad profunda compara el blob contra el origen (verde trivial)
        y no lee nunca las tablas.
        → Mitigación: §9.5 (la base de verificación no debe tener fila `state_snapshot`) y
        V-02/V-07/V-08 lo declaran explícitamente.
R3G-17  La guarda de `schemaVersion` se implementa aguas abajo de la síntesis y no dispara.
        → Mitigación: §9.4.2 (guardia al inicio de `migrateState`, con tabla de casos) y
        AC-3G-18.
R3G-18  El veto de exportación se implementa con una heurística (ruta) en vez del hash.
        → Mitigación: §9.4.3 (firma explícita + SHA-256 + `_metadata.source_hash`) y veto por
        defecto cuando el origen no es verificable.
R3G-19  La validación de `rulesetVersionId` bloquea la creación de rondas en estados migrados.
        → Mitigación: §15.2 (CASO 0 con `status` ausente y CASO 4/5 legacy) + prueba de
        regresión con la ronda legacy migrada (AC-3G-16).
R3G-20  El endurecimiento de la ruta JSON (ADR-3G-014) altera el arranque con bases que hoy
        tienen claves extra no persistidas.
        → Mitigación: la guardia de clave desconocida **no reescribe** el archivo (falla cerrado
        con diagnóstico) y la base real se verifica antes y después por MD5.
R3G-21  El documento contiene dos contratos incompatibles (la revisión de la ronda 1 detectó
        precisamente que las correcciones no se propagaron a §19, §20, §21, §24 y §27).
        → Mitigación: la ronda 2 de revisión crítica (§30) verificó la coherencia global; la
        implementación debe además releer el contrato completo antes de codificar.
R3G-22  La verificación de fidelidad compara el blob contra el origen (verde trivial) y nunca
        lee las tablas.
        → Mitigación: §9.5 (base de verificación sin fila `state_snapshot`) y V-02/V-07/V-08.
R3G-23  La validación de `rulesetVersionId` liga la ronda al reglamento de otra edición.
        → Mitigación: §15.2 (cadena `payload → category.editionId → edition.activeRulesetVersionId
        → rulesetVersions.find(isLocked)`) y DEFERRED-3G-08 para la escala.
R3G-24  El borde de la frontera de información se recorre: cada endpoint nuevo puede filtrar
        configuración sin que nadie lo note.
        → Mitigación: AC-3G-01..04 con par positivo + §23.3 (canario de fixture) y la revisión
        independiente de la ronda 2.
        → Mitigación: ADR-3G-001 y §1: 3G es avance parcial verificado, no cierre de etapa.
```

---

## 26. Deferred Work

```text
DEFERRED-3G-01  Recálculo administrativo de cualificación (§12.4). Desbloqueo: (a) modelo que
                consuma isQualified para poblar la ronda siguiente; (b) modelo de publicación
                superada que enlace clasificación y ronda siguiente. While: señal de deriva de
                solo lectura.

DEFERRED-3G-02  Las 28 acciones de auditoría restantes sin evento real (§13.2): inventariar
                evento por evento antes de tocar el tipo. Motivo: los cambios de vocabulario de
                auditoría exige decisión de negocio (qué es "evento" en el modelo oficial).

DEFERRED-3G-03  Eliminación física de tipos dormidos (§16): solo documentar y deprecar en 3G.
                Desbloqueo: una fase de limpieza con decisión explícita de qué modelo es
                canónico (RoundResult vs RoundResultsSummary; ScoreSubmission duplicado).

DEFERRED-3G-04  Cutover de producción a SQLite: JSON sigue siendo la fuente de verdad. Requiere
                decisión humana propia (operación, respaldo, reversión, coste de la LAN sin
                internet).

DEFERRED-3G-05  Ensayo de la migración SQLite sobre datos reales: exige copia verificada de
                server_db.json, apertura por SqliteStateStore y restauración probada. 3G solo
                define el contrato; el ensayo requiere una fase con backup.

DEFERRED-3G-06  Cierre de la Etapa 4 (persistencia durable) y de la Etapa 7 (preproducción) del
                ROADMAP: 3G solo las adelanta (§4, ADR-3G-001).

DEFERRED-3G-07  Cableado de la emisión de `official_absence_confirmed`: 3G lo cablea (§13.2,
                ADR-3G-009) porque la acción ya existe en el log histórico; queda pendiente
                inventariar si algún otro endpoint sensible escribe en el log sin acción.

DEFERRED-3G-08  Resolución de la **escala de puntuación** y del **catálogo de penalizaciones**
                por `round.rulesetVersionId` (hoy se resuelven por modalidad/categoría/
                competencia). Cambiarla altera qué escala se aplica a una modalidad: es una
                REGLA DE COMPETICIO y exige decisión de negocio explícita, no un
                endurecimiento técnico. 3G lo documenta (§15.3).
```

---

## 27. Architecture Decision Records

| ADR | Título | Decisión |
|---|---|---|
| **ADR-3G-001** | Identidad y numeración de 3G | 3G = "Integridad, Persistencia y Endurecimiento Operativo". El ROADMAP no conoce "3G": la persistencia es la Etapa 4 y el endurecimiento la Etapa 7; 3G es un sub-paso de Fase 3 que **adelanta** ambas y **no cierra ninguna**. El ROADMAP debe registrar el avance como parcial verificado. |
| **ADR-3G-002** | Frontera de información del juez | Perfil de visibilidad único por endpoint y campo (§8). Un juez recibe lo necesario para calificar y nada más. `GET /api/rounds/:id/quorum` y `/panel` pasan a admin/superadmin sin excepción; el payload mínimo del miembro del panel aplica solo a `/quorum/status`. `getPublicState` sanea también `roundSnapshots`. R11-01 cerrado. |
| **ADR-3G-003** | Arquitectura de persistencia SQLite | **Opción C (híbrida)**: el blob canónico sigue siendo la verdad en SQLite y las colecciones modernas se representan en tablas relacionales (rondas, snapshots, cualificaciones e historial) sin crear una segunda autoridad. La **Opción D funciona como puerta de activación obligatoria** y **permanece como invariente** ("si una clave no se puede representar, se falla cerrado"). R11-02 cerrado. |
| **ADR-3G-004** | Verificación de migración por igualdad profunda | La verificación de migración pasa de conteos a **igualdad profunda** sobre un fixture V3 **no vacío**, con canario previo y diagnóstico por clave. Los conteos se conservan como diagnóstico, nunca como prueba. |
| **ADR-3G-005** | `schemaVersion` no soportado falla cerrado | Un estado con `schemaVersion` mayor que el soportado se rechaza (`unsupported_schema_version`); hoy degrada v4→v2→v3 con reescritura silenciosa. Ausencia/1/2/3 siguen migrando. |
| **ADR-3G-006** | Veto de escritura sobre la fuente de verdad | `exportSqliteToJson` no puede escribir sobre `server_db.json` ni sobre el JSON de origen sin flag explícito + verificación de hash previa; toda exportación a un destino existente crea respaldo verificado. |
| **ADR-3G-007** | Borrado de ronda por pertenencia canónica | `deleteRound` usa `isScoreInRound` (no igualdad ingenua de `roundId`); las notas legacy sin `roundId` que pertenecen a la ronda legacy bloquean el borrado; respuesta 409 con `conflict.scope='round_content'` y `code='round_content_conflict'`; se mantiene el borrado duro. R11-07 cerrado. |
| **ADR-3G-008** | Recálculo de cualificación diferido | No se implementa en 3G. El contrato 3F se corrige (el congelado ocurre al publicar y al republicar tras REOPEN) y se registra DEFERRED-3G-01 con sus condiciones de desbloqueo. Mitigación de solo lectura: señal `drift` para admin/superadmin. R11-04 cerrado. |
| **ADR-3G-009** | Vocabulario de auditoría sin inertes | `round_finalized` **y** `round_quorum_failed` se **retiran** (duplican `round_published` y `round_close_blocked`; el gate de publicación es prácticamente inalcanzable, de modo que emitirlas crearía una acción inerte nueva). `official_absence_confirmed` se **cablea** (la acción ya existe en el log histórico; el endpoint `POST /api/dancers/:id/official-absence` no la emitía) y se añade al tipo. Las 28 restantes quedan inventariadas y diferidas (DEFERRED-3G-02). Sin reescritura del log histórico. R11-05 cerrado. |
| **ADR-3G-010** | Autoridad de la documentación de persistencia | ROADMAP:583-585 y AGENTS.md:30 se corrigen (la afirmación de los conteos omitidos es falsa; la de `.map()` sin diagnóstico es vigente) y se añade el riesgo de sobrescritura de la fuente de verdad y la elección de canónico. R11-06 cerrado. |
| **ADR-3G-011** | Validación determinista de `rulesetVersionId` | 6 casos (§15.2) con códigos estables; el fallback a `ruleset-legacy-v1` solo es válido si el estado no tiene versiones; `createRoundSnapshot` deja de adoptar `state.rubrics[0]` y sintetiza la rúbrica declarándolo en la auditoría. R11-10 cerrado. |
| **ADR-3G-012** | Tipos dormidos: documentar y deprecar | Sin eliminación de código en 3G. Se marcan como `@deprecated` los modelos duplicados (`DancerRoundResult`/`RoundResult`, `ScoreSubmission` de `domain.ts`) y los helpers de scoring ponderado, y se documenta el conjunto dormido. R11-08 cerrado. |
| **ADR-3G-013** | `expectedVersion` no es un defecto en 3G | R11-09 no se trata como defecto (ratified en AC-10 de 3F). 3G no cambia su semántica; solo puede endurecer el camino ya estricto (el chequeo de versión precede al de contenido en `deleteRound`). |
| **ADR-3G-014** | Endurecimiento de la RUTA JSON (la fuente de verdad) | El riesgo de pérdida silenciosa no es exclusivo de SQLite: la whitelist de `migrateState` descarta claves desconocidas en silencio y el siguiente `persist()` reescribe `server_db.json` sin ellas; el rollback en memoria existe solo en SQLite; `/api/admin/restore` y `restoreDatabaseFromBackup` no validan el esquema. 3G cierra las cuatro vías en la ruta JSON (fallo cerrado sin reescribir, rollback en memoria, validación de esquema y de whitelist en la restauración, y respaldo no ignorable). |
| **ADR-3G-015** | La membresía del panel sigue visible para el juez | Recortar `assignedJudgeIds` **rompe la aplicación**: `resolvePanelForModalityFromRounds` devuelve `[]` si el snapshot no trae panel → el podio del juez puntúa 0; desaparecen los votos de empate y las citaciones de debate. Lo oculto es la **configuración** (quórum, cupos, regla, metadatos, versión, designaciones), no la **membresía**. |
| **ADR-3G-016** | El juez recibe un valor **DERIVADO** del ámbito de premios | `additionalMedalists` es configuración de la mesa y sigue oculta (§8.2). Pero el ámbito de empate depende de ella (`roundResults.ts:164-166` → `scoringCalculations.ts:647,754` → `PodiumView.tsx:790,1385`): con `additionalMedalists > 0` el juez perdía botones de voto y cuadro de honor (rompía AC-23). Se expone **solo** `round.medalScope.lastAwardedRank`, calculado en servidor desde el estado autoritativo antes de recortar, y también a nivel de modalidad/categoría para la ruta sin `Round`. **Divulgación residual aceptada:** al ser `lastAwardedRank - 3` el número de medallistas adicionales, ese valor es determinable; no se revela ninguna otra configuración de mesa. La mesa recibe la configuración completa y **no** recibe `medalScope`. |

---

## 28. Implementation Workstreams

```text
WS-A  Frontera de información del juez        ADR-3G-002 · depende: ninguno
WS-B  Persistencia SQLite (arquitectura)      ADR-3G-003..006 · depende: ninguno
WS-C  Fixture y pruebas de persistencia       ADR-3G-004 · depende: WS-B (se jointly)
WS-D  Borrado de ronda legacy                 ADR-3G-007 · depende: ninguno
WS-E  Recálculo (diferido) + señal de deriva  ADR-3G-008 · depende: WS-A (perfil de visibilidad)
WS-F  Vocabulario de auditoría                ADR-3G-009 · depende: ninguno
WS-G  Documentación de persistencia          ADR-3G-010 · depende: WS-B
WS-H  Validación de rulesetVersionId          ADR-3G-011 · depende: ninguno
WS-I  Tipos dormidos (documentar/deprecar)    ADR-3G-012 · depende: ninguno

ORDEN SUGERIDO: WS-A + WS-D + WS-F + WS-H + WS-I (independientes, paralelizables)
               → WS-B + WS-C (conjunto inseparable: puerta D primero, luego adaptador, luego verificación)
               → WS-E (señal de deriva, tras WS-A)
               → WS-G (documentación, tras WS-B)

REGLAS DE EJECUCIÓN
  · Un solo propietario por fichero en cada momento (nada de ediciones simultáneas).
  · Cada workstream: implementar → pruebas enfocadas → auditar diff → registrar en el informe.
  · WS-B y WS-C NUNCA se separan: sin el fixture canario no hay garantía de no-pérdida.
  · Ningún workstream puede tocar `server_db.json` (salvo base temporal).
  · La puerta D se implementa ANTES que el adaptador y NO se relaja en 3G.
```

---

## 29. Preconditions

```text
P-01  Autorización humana explícita para implementar Step 3G.
P-02  Base verificada: HEAD = ae2d119541d296b60e3a9dc2a4b0478493f8e9ad, árbol limpio,
      origin/main = HEAD.
P-03  server_db.json con MD5 7ea3a9cd4e475ad9a17a9b0c6e80c4f0 verificado al inicio y al final.
P-04  Línea base verde: npm test, npm run test:all, npm run test:browser, npm run lint,
      npm run build; Step3E 52/52.
P-05  Node.js 24.18.0 (node:sqlite disponible) para las pruebas de persistencia SQLite.
P-06  Copia verificada de cualquier base sobre la que se ensaye la migración (nunca el
      `server_db.json` real).
P-07  Sin commit ni push sin autorización separada (igual que en 3F).
```

---

## 30. Final Decision

```text
READY FOR IMPLEMENTATION
```

**Justificación:**

1. Los 10 hallazgos de discovery están **verificados en el código** (§3) y cada uno tiene una
   decisión explícita, con ADR y criterios de aceptación.
2. **No queda ninguna decisión de negocio abierta** para 3G: el único candidato abierto (recálculo
   de cualificación) se resuelve por diferimiento documentado, con mitigación de solo lectura y
   condiciones de desbloqueo (ADR-3G-008, DEFERRED-3G-01). El modelo que consume `isQualified`
   para poblar la ronda siguiente pertenece a un paso futuro y queda fuera de alcance (§5).
3. **No queda ninguna elección técnica material abierta**: la arquitectura de persistencia está
   decidida (Opción C con la proyección derivada y la guardia de whitelist), el guardián de
   `schemaVersion` tiene su sitio y su tabla de casos, la verificación de fidelidad tiene su
   método (igualdad profunda con canario por colección y base sin fila `state_snapshot`), el veto
   de exportación tiene su firma, el contrato de visibilidad es una tabla cerrada, el borrado
   legacy tiene su regla canónica, la validación de reglamento tiene sus casos y el vocabulario de
   auditoría tiene sus tres decisiones.
4. La implementación **no necesita inventar semántica**: cada AC-3G-01..AC-3G-23 es verificable con
   un tipo de prueba especificado (§23), con par positivo en cada prueba de seguridad y con canario
   en el fixture de persistencia.
5. Las garantías de Step 3E/3F quedan blindadas (§7: G-01..G-22, incluidos GATE-A y GATE-C) con
   regresión obligatoria, y **el recorte de WS-A no puede romper al cliente de juez**
   (ADR-3G-015, AC-3G-23).
6. **No hay pérdida silenciosa posible**: la guardia de whitelist es permanente y exhaustiva, la
   verificación es por igualdad profunda sobre fixture canario, el guardián de esquema falla
   cerrado en la entrada, la ruta JSON queda endurecida (ADR-3G-014) y la exportación a la fuente
   de verdad está vetada por defecto.

**Condiciones no bloqueantes para la implementación** (se cumplen DURANTE la fase):

- C-1 La guardia de whitelist de claves se implementa **antes** que el adaptador SQLite y **no se
  relaja** en 3G.
- C-2 El fixture V3 canario se construye en WS-C **antes** de dar por buena WS-B, y la base de
  verificación **no** debe tener fila `state_snapshot`.
- C-3 Toda prueba de seguridad tiene **par positivo**, y AC-3G-23 (navegador) es obligatoria.
- C-4 La corrección documental de WS-G se aplica **en el mismo trabajo** que WS-B.
- C-5 `server_db.json` no se toca; toda prueba usa base temporal o copia verificada.
- C-6 El guardián de `schemaVersion` se ubica **antes** de `migrateStateV1ToV2`.

**Bucle de revisión crítica (§17) ejecutado:**

| Ronda | Críticos | Resultado | Correcciones incorporadas |
|---|---|---|---|
| 1 | Persistencia/pérdida de datos · Seguridad/semántica de negocio | 3 Critical + 3 Important + 1 Critical + 3 Important + menores | §8 (membresía del panel visible: se evitaba **romper la app**), §9 (autoridad del blob, base de verificación sin fila `state_snapshot`, guardián en la entrada, veto con firma SHA-256, endurecimiento de la ruta JSON), §11 (participant obligatorio, camino de recuperación), §12 (la deriva no re-expone `derived`), §13 (se retira `round_quorum_failed`), §15 (casos deterministas), §18 (filas de fallo nuevas), §24 (AC-3G-21..23), §27 (ADR-3G-014/015) |
| 2 | Persistencia/pérdida de datos · Seguridad/semántica de negocio | 2 Critical + 7 Important (persistencia) y 3 Critical + 7 Important (seguridad) — **todos por no propagar las correcciones de la ronda 1** a §19, §20, §21, §24 y §27 | Propagación a AC-3G-01/03/14/17, §19.1, §20.5, §21 y ADR-3G-009 (contratos incompatibles eliminados); §9.4.2 (tabla de `schemaVersion`: un estado V3 ya no re-sintetiza legacy); §9.4.3 (veto sin origen verificable); §9.3 (nombres `app_schema_version` / `sqlite_schema_version` / `snapshot_format_version`); §9.5 (conjunto de claves en la igualdad profunda); §9.4.8.d (rutas de restauración); §15.2 (cadena por `category.editionId`); §11.3 (camino de recuperación real: supresión por superadmin); §8.5 (panel vivo y categorías/ediciones); §24 (AC-3G-21..23 definidos) y §23.1/§23.2 (matriz y ficheros) |
| 3 | Coherencia global del documento | Verificación por coincidencia de identificadores y búsqueda de las frases contradictorias: **AC-3G-01..AC-3G-23 definidos**, **ADR-3G-001..ADR-3G-016 definidos**, sin coincidencias residuales de "emitir `round_quorum_failed`", "añade `derived` y `drift`" ni "panel completo (assignedJudgeIds" | — |

**STOP.** Este documento es un contrato de arquitectura. **No implementa nada.** No se stagea, no
se commitea, no se empuja y no se inicia ningún workstream sin una autorización humana nueva.
