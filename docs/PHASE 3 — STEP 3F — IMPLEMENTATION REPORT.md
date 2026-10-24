# PHASE 3 — STEP 3F — IMPLEMENTATION REPORT
## Judge Round Administration, Lifecycle, Qualification & Concurrency

Fecha: 2026-10-24 · Runtime: **Node.js v24.18.0**
Contrato de arquitectura: `docs/PHASE 3 — STEP 3F — ARCHITECTURE CONTRACT.md`
Estado: **implementado y verificado**. Sin commit ni push (STEP §32).

---

## 1. Baseline

| Elemento | Valor verificado |
|---|---|
| Branch | `main` |
| `HEAD` | `e4036c6db922a6ea8d8f3d67e74bd85e29aafca5` |
| `origin/main` | `eabe81712d2717355eb4472d34454ad1cc408c25` |
| Node.js | **v24.18.0** (`node:sqlite` disponible) |
| `server_db.json` MD5 (antes) | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` |
| Árbol de trabajo inicial | limpio salvo el contrato 3F sin rastrear |

Baseline de pruebas (documentado en el contrato §19 y reproducido al inicio de la fase):
`npm test` **668/668** · `test:all` **669/669** · `browser` **1/1** · `lint` PASS · `build` PASS ·
Step 3E **52/52**.

**Deriva de precondición registrada por el contrato (§1):** el prompt asumía `HEAD = ca422e47`
con 57 entradas sin commitear; el estado real era `HEAD = e4036c6` con árbol limpio porque el
commit `e4036c6` ("phase 3 delivery (other agent)") commiteó el trabajo de Fase 3. Nada se
revertió ni se perdió.

## 2. Autorización

> **AUTHORIZED: IMPLEMENT PHASE 3 — STEP 3F**

Autorización de implementación **sin** autorización de operaciones destructivas de Git,
sin commit, sin push y sin avance a Step 3G.

## 3. Seguridad del repositorio

Prohibiciones respetadas: no se ejecutó `git reset`, `git clean`, `git checkout -- .`,
`git restore .`, `git rebase`, `git commit --amend`, `git push --force` ni borrado de historial.
No se modificó `server_db.json` (MD5 idéntico antes y después). No se revirtieron los
commits de UI/UX (`ca422e4`…`de02af8`) ni trabajo ajeno.

## 4. Resumen de la implementación

Step 3F hace ejecutable el contrato aprobado: administración de rondas con ciclo de vida de
**siete estados con semántica real**, congelado ampliado del snapshot, **motor de
cualificación servidor-autoritativo** con regla de empate en la línea de corte, gobernanza de
mutación por estado, **concurrencia optimista por ronda**, finalidad de notas, reapertura
controlada con historial, persistencia `schemaVersion 3`, auditoría completa y UI de
administración de rondas.

Archivos de producción (9 modificados + 3 nuevos), además de 1 archivo de pruebas
modificado y 3 documentos actualizados:

| Archivo | Cambio |
|---|---|
| `src/services/judgePanelEngine.ts` | **+968 / −65**: ciclo de vida, `Round.version`, `expectedVersion`, matriz de mutación, snapshot, reapertura con historial, congelado de cualificación, gate de calificación positivo |
| `src/services/qualificationEngine.ts` | **nuevo** (236 líneas): motor de cualificación (D2/D3), corte por empate, ausentes, registro congelado |
| `server.ts` | **+617 / −43**: 3 rutas nuevas, `expectedVersion` en 12 rutas de mutación, 409 `round_version`, finalidad de notas, whitelist, migración V3, saneado por rol |
| `src/types/domain.ts` | `Round.version/metadata/publicationHistory`, `RoundSnapshot` ampliado, `QualificationRule`, `QualificationRecord`, `PublicationHistoryEntry`, 8 acciones de auditoría |
| `src/types/scoring.ts` | `AppDatabaseState` (V3 + `qualifications` + `qualificationHistory`), `createRoundSnapshot` ampliado, `buildQualificationRule` |
| `src/server/persistence.ts` | `migrateStateV2ToV3` (idempotente, sin reescribir el cuádruplo legacy) |
| `src/utils/roundResults.ts` | `additionalMedalists` congelado como entrada (opcional, retrocompatible) |
| `src/services/api.ts` | +274 líneas: cliente de rondas + `RoundVersionConflictError` |
| `src/components/RoundAdminPanel.tsx` | **nuevo** (668 líneas): UI de administración de rondas |
| `src/components/RoundConflictDialog.tsx` | **nuevo** (189 líneas): diálogo 409 (espejo de `ScoreConflictDialog`) |
| `src/components/AdminPanel.tsx` (+34/−1), `src/App.tsx` (+2) | pestaña "Rondas" y cableado |

## 5. Workstreams

| WS | Contenido | Estado |
|---|---|---|
| **WS-A** | Dominio y ciclo de vida de 7 estados (`markRoundReady`, `markRoundDraft`, `openRound`, `beginScoring`, `enterDeliberation`, `exitDeliberation`, `closeRound`, `finalizeRound`, `reopenRound`), matriz de mutabilidad por estado | COMPLETO |
| **WS-B** | Motor + API: `Round.version`, `expectedVersion` en 10 mutaciones, 409 `round_version`, 3 rutas nuevas, finalidad de notas | COMPLETO |
| **WS-C** | UI de gestión de ronda (panel + diálogo de conflicto + pestaña admin) | COMPLETO |
| **WS-D** | Motor de cualificación servidor-autoritativo y corte por empate | COMPLETO |
| **WS-E** | Persistencia: `schemaVersion 3`, `migrateStateV2ToV3`, whitelist, defaults | COMPLETO |
| **WS-F** | Seguridad/autorización: 3 roles, saneado por rol, gates de estado, pruebas negativas | COMPLETO |
| **WS-G** | Auditoría: 8 acciones nuevas + `round_status_changed` conectado | COMPLETO |
| **WS-H** | Tests (25 archivos nuevos, 180 pruebas) + documentación + regresión | COMPLETO |

## 6. Verificación D1–D11

| Decisión | Implementación | Evidencia |
|---|---|---|
| **D1** Alcance | Administración, ciclo de vida, snapshot, cualificación, corte, mutación/finalidad/reapertura, concurrencia, persistencia, seguridad, auditoría, tests, docs. Fuera: heats, ponderado, multi-competencia, reglas no aprobadas | §4, §17 |
| **D2** Cualificación | `qualifyingSlots` = **máximo**; el servidor la deriva de `calculateRoundResults()` + snapshot; `isQualified` es resultado a nivel de ronda (`QualificationRecord`), **nunca** campo de la nota | `src/services/qualificationEngine.ts`; `test/qualification_*` (51 pruebas) |
| **D3** Empate en la frontera | El corte usa el rango canónico (los empatados comparten puesto y saltan posiciones): el grupo que ocupa la frontera avanza completo. `tieAtCut` lo declara. **Sin criterio secundario** | `computeQualification`; `test/qualification_tie_at_cut.test.ts`, `…multiple_tied_at_cut.test.ts` |
| **D4** Heats | Deferred: sin modelo, sin API, sin placeholder | — |
| **D5** Congelado | `openRound` sigue siendo el único congelador y ahora captura identidad, `roundType`, panel, rúbrica, escala, penalizaciones, `qualifyingSlots`, `additionalMedalists`, `metadata` y `qualificationRule`. Anti-recaptura intacto | `createRoundSnapshot`; `test/snapshot_freezes_qualification_config.test.ts` |
| **D6** Mutación/finalidad/reapertura | Matriz por estado aplicada en el motor; `qualifyingSlots`/`sequenceOrder`/`metadata` inmutables desde OPEN; REOPEN solo superadmin + motivo ≥ 10 + auditoría, **conserva** `closedAt`/`publishedAt` y los traslada a `publicationHistory[]`; borrado de notas bloqueado en CLOSED/PUBLISHED (409 `score_finality`) | `src/services/judgePanelEngine.ts`; `test/round_invalid_transition_matrix.test.ts`, `test/reopen_preserves_publication_history.test.ts`, `test/score_delete_finality_closed_published.test.ts` |
| **D7** Concurrencia | `Round.version` (token por ronda) + `expectedVersion` opcional en 10 mutaciones; 409 `round_version_conflict` con versión vigente y ronda actual; auditoría `version_conflict` | `assertRoundVersion`; `test/round_expected_version_concurrency.test.ts` (16 pruebas) |
| **D8** Finalidad | No hay vía destructiva sobre notas de ronda CLOSED/PUBLISHED: borrado de nota, borrado de participante y **traslado** responden 409 `score_finality`. La corrección administrativa conserva motivo, revisión, actor, timestamp y auditoría `score_override` | `server.ts`; `test/score_delete_finality_closed_published.test.ts`, `test/correction_audit_row_present.test.ts` |
| **D9** Scoping | Media aritmética intacta; `weight`, `criteriaAggregation`, `judgePanelAggregation`, `penaltyDeductionMethod` y los agregadores dormidos siguen sin ruta de activación | `src/utils/roundResults.ts` (sin cambios en la agregación) |
| **D10** Ciclo de 7 estados | Los 7 estados son alcanzables y Auditados: `ready` (validación), `open` (congelado), `scoring` (primera nota), `deliberating` (empate que exige decisión), `closed` (quórum), `published` (oficialización), `reopen` → `scoring` | `test/round_lifecycle_status_transitions.test.ts`, `test/round_deliberating_status_transition.test.ts` |
| **D11** `penalty_judge` | Dormido: sin sesión, sin endpoint, sin efecto en autorización. `authorizedPenaltyJudgeIds` se conserva como configuración de panel. El diff de `src/types/domain.ts` (+126) es **exclusivamente** de tipos de Step 3F: no toca el vocabulario de penalización ni el rol `penalty_judge` | `src/services/judgePanelEngine.ts:276,292` (sin cambios) |

## 7. Resolución de los cuatro detalles §26 (GATES)

| Gate | Resolución adoptada | Dónde |
|---|---|---|
| **A — Visibilidad de la cualificación y de `qualifyingSlots`** | La configuración de la mesa de control **no** se expone a los jueces: `GET /api/state`, `GET /api/rounds` y `GET /api/rounds/:id` entregan al juez una ronda recortada (sin `qualifyingSlots`, `metadata`, `version`, `publicationHistory`, `judgePanel.quorum` ni los cupos/regla del snapshot), y `qualifications`/`qualificationHistory` no se vuelcan en el estado compartido. El endpoint `GET /api/rounds/:id/qualification` es admin/superadmin siempre, y para el juez **solo** si la ronda está `published` **y** es miembro del panel efectivo. `qualification` es siempre el registro **congelado** (o `null`); la derivación viva viaja aparte en `derived`. | `sanitizeRoundForRole`, `getPublicState`, ruta de cualificación; `test/qualification_api_authorization.test.ts`, `test/step3f_qualification_integrity.test.ts` |
| **B — Ausentes en el corte** | El ausente **nunca** califica y **no consume cupo**: se excluye del conjunto candidato antes de aplicar el corte (GATE-B). La ausencia se toma del flag canónico `didNotShow` de la fila de resultado (que fusiona ausencia oficial y reporte de juez). Sin notas (`rank = 0`) tampoco califica. La regla queda congelada en el snapshot (`absentPolicy: 'excluded_from_candidates'`). | `computeQualification`; `test/qualification_fewer_participants_than_slots.test.ts` |
| **C — Recálculo vs reutilización al republicar** | Al **publicar** se congela un `QualificationRecord` (derivado de resultados + snapshot + cupos). Si la ronda se reabre y se republica, el registro anterior **no se sobrescribe sin más**: se conserva en `qualificationHistory[roundId]` (append-only), el nuevo lo referencia en `supersedes` (con la clasificación anterior íntegra) y la publicación superada queda en `publicationHistory[].qualificationRef`. Una republicación nunca recalcula en silencio por cambio de configuración viva, porque el motor consume la **regla congelada** del snapshot. | `freezeRoundQualification`, `buildQualificationRecord`; `test/superseded_qualification_identifiable.test.ts`, `test/previous_published_result_traceable.test.ts` |
| **D — Re-sincronización del mismo escritor** | El servidor **nunca** acepta un `expectedVersion` obsoleto: responde 409 con la versión vigente y la ronda actual. La resincronización del mismo escritor es **explícita en la UI**: `RoundConflictDialog` muestra versión vigente frente al intento y ofrece "reaplicar mi cambio sobre la versión vigente", que es un envío nuevo con la versión vigente (el servidor vuelve a validarlo). Ninguna opción viene preseleccionada. | `assertRoundVersion`, `respondWithRoundError`, `RoundConflictDialog`; `test/round_expected_version_concurrency.test.ts` |

## 8. Matriz de aceptación AC-01…AC-20

| AC | Criterio | Resultado | Evidencia |
|---|---|---|---|
| AC-01 | D1–D11 sin reinterpretación | **PASS** | §6 |
| AC-02 | Step 3E intacto: panel, identidad de nota, aislamiento, 52/52 | **PASS** | `test/step3e_judge_panel_and_quorum_engine.test.ts` 52/52; panel del snapshot y `scoreIdentity` sin cambios |
| AC-03 | `calculateRoundResults()` es la única autoridad | **PASS** | `src/services/qualificationEngine.ts` consume el resumen canónico; no hay motor de ranking propio |
| AC-04 | Cualificación servidor-autoritativa; cliente solo lee; `isQualified` no editable | **PASS** | `test/qualification_not_arbitrarily_editable.test.ts` (la nota persistida no contiene `isQualified`) |
| AC-05 | `qualifyingSlots` = máximo; menos participantes → todos avanzan | **PASS** | `test/qualification_fewer_participants_than_slots.test.ts` |
| AC-06 | Empate en la frontera → ambos clasificados; `tieAtCut` visible | **PASS** | `test/qualification_tie_at_cut.test.ts`, `…multiple_tied_at_cut.test.ts` |
| AC-07 | Snapshot congelado completo + snapshots históricos legibles | **PASS** | `test/snapshot_freezes_qualification_config.test.ts`, `test/legacy_snapshot_read_compat.test.ts`, `test/snapshot_survives_restart.test.ts` |
| AC-08 | Matriz de mutación por estado; `qualifyingSlots` inmutable desde OPEN | **PASS** | `test/round_invalid_transition_matrix.test.ts` |
| AC-09 | REOPEN superadmin + motivo + auditoría; `closedAt`/`publishedAt` NO se borran; superación explícita | **PASS** | `test/reopen_preserves_publication_history.test.ts`, `test/superseded_qualification_identifiable.test.ts` |
| AC-10 | `expectedVersion` en 10 mutaciones; obsoleto → 409 `round_version` | **PASS** | `test/round_expected_version_concurrency.test.ts` (16/16) |
| AC-11 | Borrado destructivo bloqueado en CLOSED/PUBLISHED | **PASS** | `test/score_delete_finality_closed_published.test.ts` (nota, participante y traslado) |
| AC-12 | 7 estados con transiciones, roles y auditoría reales | **PASS** | `test/round_lifecycle_status_transitions.test.ts`, `test/round_deliberating_status_transition.test.ts` |
| AC-13 | Roles `judge|admin|superadmin`; `penalty_judge` sin efecto; panel del juez = snapshot | **PASS** | `test/round_api_security_matrix.test.ts`, `test/step3f_qualification_integrity.test.ts` |
| AC-14 | `schemaVersion 3` + `migrateStateV2ToV3` + whitelist + cuádruplo intacto | **PASS** | `test/schema_v3_migration_legacy_quadruple_unchanged.test.ts`, `test/round_snapshot_persistence_round_trip.test.ts` |
| AC-15 | Auditoría append-only cubre toda operación nueva | **PASS** | `test/step3f_qualification_integrity.test.ts` (11 acciones verificadas) |
| AC-16 | Matriz de tests completa; 0 failures / 0 cancelled / 0 skipped | **PASS** | §14 |
| AC-17 | Ningún campo "configurable no ejecutado" | **PASS** | `qualifyingSlots`, `qualificationRule`, `metadata`, `additionalMedalists`, `ready` y `deliberating` quedan cableados y CONSUMIDOS |
| AC-18 | Sin reglas de competencia inventadas | **PASS** | No hay desempate automático, ni cupos por defecto, ni quórum fijo; el corte sigue la regla D3 aprobada |
| AC-19 | Documentación actualizada en la fase | **PASS** | Este informe + `docs/ROADMAP.md` |
| AC-20 | `server_db.json` intacto; sin commit/push | **PASS** | §16, §17 |

## 9. Cambios de API

**Rutas nuevas (3):**

| Método | Ruta | Rol | Efecto |
|---|---|---|---|
| POST | `/api/rounds/:id/ready` | admin, superadmin | `draft → ready` con validación estructural |
| POST | `/api/rounds/:id/draft` | admin, superadmin | `ready → draft` (reedición) |
| GET | `/api/rounds/:id/qualification` | autenticado | Cualificación congelada/derivada, con autorización GATE-A |

**Mutaciones con `expectedVersion` (12 rutas; las 10 del contrato + las 2 nuevas):**
`PUT /:id`, `DELETE /:id`, `PUT /:id/panel`, `POST /:id/panel/lock`, `PUT /:id/quorum`,
`POST /:id/open`, `POST /:id/close`, `POST /:id/finalize`, `POST /:id/reopen`,
`POST /:id/emergency-quorum-override`, `POST /:id/ready` y `POST /:id/draft`.
Token obsoleto → **409** `{ error, code: 'round_version_conflict', conflict: { scope:'round_version', roundId, expectedVersion, currentVersion, currentRound, attemptedPatch } }`.

**Finalidad (D8):** `DELETE /api/scores/:id` → 404 (no existía) / 409 `score_finality`;
`DELETE /api/dancers/:id` → 409 `score_finality`; `POST /api/scores/transfer` → 409 `score_finality`.

**Endurecimiento:** el cuerpo de las notas se recorta de campos reservados
(`isQualified`, marcas de corrección administrativa, `revision`): la clasificación nunca
vive dentro de la nota y las marcas de corrección las escribe solo el servidor.

## 10. Cambios de persistencia

- `schemaVersion: 3` y `migrateStateV2ToV3` encadenada (`V1→V2→V3`): idempotente, crea
  `qualifications` y `qualificationHistory` si faltan y asigna `version: 0` a las rondas que
  no lo tengan, **sin reescribir el cuádruplo legacy**.
- Whitelist ampliada con `qualifications` y `qualificationHistory` (sin ellos, los datos se
  perderían en silencio al reiniciar: riesgo R1 del contrato).
- `createRoundSnapshot` congela la configuración de resultados y de cualificación.

## 11. Cambios de UI

- `RoundAdminPanel`: lista con filtro por estado, detalle de la ronda (panel, quórum, cupos,
  snapshot, versión), acciones legales por estado (marcar lista / abrir / volver a borrador /
  cerrar / cerrar con dispensa / publicar / reabrir), historial de publicaciones superadas y
  consulta de la cualificación (solo lectura, con el empate en la frontera declarado).
- `RoundConflictDialog`: espejo de `ScoreConflictDialog` (foco atrapado WCAG 2.1.2, Escape
  devuelve el foco al origen, sin opción preseleccionada).
- Nueva pestaña "Rondas" en `AdminPanel`; controles táctiles ≥ 44 px, anillo de foco visible y
  estados no dependientes solo del color (etiqueta de texto + `sr-only`).

## 12. Seguridad

- Roles sin cambios: `judge | admin | superadmin`. Sin rol nuevo.
- Gates de estado server-side en las 12 rutas de mutación de ronda (401 anónimo, 403 juez,
  403 admin en `reopen`, 409 por estado/versionado/finalidad).
- El cliente no fija estado de ronda, clasificación ni cupos: los campos reservados se
  recortan antes de persistir.
- Datos sensibles: las respuestas no exponen `passwordHash` ni sesiones.
- Matriz de seguridad verificada en `test/round_api_security_matrix.test.ts`.

## 13. Auditoría

Acciones nuevas conectadas: `round_opened`, `round_status_changed` (antes dormida),
`round_deliberation_entered`, `round_deliberation_exited`, `round_deliberation_overridden`,
`qualification_calculated`, `qualification_resolved`, `score_deleted`, `version_conflict`.
Todas append-only vía `appendAuditEntry`, con `previousValue`/`newValue`.

## 14. Pruebas

**25 archivos nuevos · 180 pruebas**, todas verdes.

| Grupo | Archivos | Pruebas |
|---|---|---|
| Cualificación | 9 (`qualification_*`) | 51 |
| Ciclo de vida y snapshot | 6 (`round_lifecycle_*`, `round_deliberating_*`, `round_invalid_*`, `snapshot_*`, `legacy_snapshot_*`) | 43 |
| Concurrencia, finalidad, reapertura, trazabilidad | 6 (`round_expected_version_*`, `score_delete_finality_*`, `correction_audit_*`, `reopen_preserves_*`, `previous_published_*`, `superseded_*`) | 53 |
| Persistencia, migración, seguridad, integridad | 4 (`schema_v3_*`, `round_snapshot_persistence_*`, `round_api_security_matrix`, `step3f_qualification_integrity`) | 33 |

Auditoría de calidad de pruebas (subagente independiente): 169 REAL / 11 DÉBIL / 1 ENGAÑOSA
detectadas en la primera pasada; **las 12 señaladas se corrigieron** (aserciones de no-mutación
tras rechazo,Snapshot real en el test GATE-A, ausencia de `isQualified` en la nota
persistida, corrección que SÍ mueve el ranking sin mover la clasificación, y retiro de
comentarios que describían defectos ya inexistentes).

### Regresión Step 3E

`test/step3e_judge_panel_and_quorum_engine.test.ts` → **52/52 PASS**. Se actualizaron 5
pruebas por cambios de comportamiento **exigidos por el contrato** (documentados en §19):
gate de calificación positivo (la ronda debe abrirse) y preservación de `closedAt` en la
reapertura. No se debilitó ninguna aserción.

## 15. Verificación final ejecutada

| Comando | Resultado | Suites | Duración | Exit |
|---|---|---|---|---|
| `npm test` | **848/848 PASS** (0 fail / 0 cancelled / 0 skipped) | 148 | ~28 s | 0 |
| `npm run test:all` | **849/849 PASS** | 149 | ~29 s | 0 |
| `npm run test:browser` | **1/1 PASS** (Chromium/IndexedDB nativo) | 1 | ~3 s | 0 |
| `npm run lint` (`tsc --noEmit`) | 0 errores | — | — | 0 |
| `npm run build` | OK (Vite + PWA; `xlsx` fuera del precache) | — | — | 0 |

## 16. `server_db.json`

| | MD5 |
|---|---|
| Antes | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` |
| Después | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` |

Sin cambios. Todas las pruebas usan bases temporales en `os.tmpdir()` y verifican el MD5 de
la base oficial al inicio y al final.

## 17. Estado de Git

- `HEAD`: `e4036c6db922a6ea8d8f3d67e74bd85e29aafca5` (sin cambios)
- `origin/main`: `eabe81712d2717355eb4472d34454ad1cc408c25` (sin cambios)
- Sin commit, sin push, sin staging.
- 12 archivos modificados (9 de producción, 1 de pruebas, 2 de documentación) y 30 sin
  rastrear (3 de producción, 25 de pruebas, 2 de documentación: el contrato 3F y este
  informe).

## 18. Defectos detectados y corregidos durante la implementación

| # | Defecto | Origen | Corrección |
|---|---|---|---|
| 1 | `PUT /api/scores/:id` leía el motivo del cuerpo YA recortado → 400 en toda corrección (rompía 18 pruebas) | Autoría propia (recorte de campos reservados) | El motivo se lee del cuerpo crudo; el recorte se aplica solo a lo persistido |
| 2 | `PUT /api/rounds/:id/quorum` era inusable (400 con cualquier cuerpo) | Preexistente | La ruta normaliza el cuerpo en `{ quorum }` |
| 3 | `finalizeRound` idempotente aceptaba un `expectedVersion` obsoleto | Revisión interna | La comprobación de versión precede a la vía idempotente |
| 4 | `closeRound`/`finalizeRound` no emitían `round_status_changed` | Revisión interna | Ambos usan `setRoundStatus` |
| 5 | `round_closed`/`round_published` sin `previousValue`/`newValue` | Revisión interna | Auditoría completa antes/después |
| 6 | Borrado de nota/participante y **traslado** sin gate de finalidad (podían alterar resultados publicados) | Crítica independiente (Critical) | 409 `score_finality` en las tres rutas, con resolución de ronda por barrido |
| 7 | La republicación **sobrescribía** el registro de cualificación anterior (se perdía quién clasificó) | Crítica independiente (Important) | Historial append-only `qualificationHistory` + `supersedes` con la clasificación anterior íntegra |
| 8 | `snapshot.qualificationRule` se escribía pero no se leía | Crítica independiente (Important) | La regla congelada gobierna la clasificación |
| 9 | `createRound` aceptaba cupos inválidos (desactivaban la cualificación en silencio) | Crítica independiente | Validación 400 al crear y al editar |
| 10 | `qualifications` y la configuración de cupos llegaban al juez por `/api/state` | Crítica independiente (GATE-A) | Recorte por rol en el estado compartido y en el snapshot |
| 11 | Una ronda legacy marcada `ready` quedaba sin poder calificar ni abrir | Crítica independiente | Carván C1 ampliado a `ready` y adopción del panel de modalidad al abrir (C2) |
| 12 | 12 pruebas nuevas eran débiles o engañosas | Auditoría de calidad de pruebas | Aserciones de no-mutación, snapshot real, ausencia de `isQualified` y comentarios corregidos |

## 19. Elementos diferidos (no implementados)

```text
DEFERRED-3F-01  heats / flights / tandas (D4)
DEFERRED-3F-02  scoring ponderado (D9)
DEFERRED-3F-03  rol penalty_judge (D11)
DEFERRED-3F-04  deuda heredada de Step 3E (DEF-01..DEF-05)
DEFERRED-3F-05  deuda SQLite preexistente (migración sobre datos reales sin ejecutar)
DEFERRED-3F-06  (no aplica: los 7 estados quedaron cableados, sin estados decorativos)
```

## 20. Limitaciones conocidas

1. `expectedVersion` es **opcional** en la API: un cliente REST que lo omita conserva el
   last-write-wins previo (riesgo R3 del contrato, aceptado por AC-10). La UI 3F siempre lo
   envía.
2. No hay UI para **crear** rondas (solo administrar las existentes): la creación sigue por
   REST, igual que antes de Step 3F.
3. La configuración de la rúbrica/escala/penalizaciones del snapshot sigue editable por las
   rutas de administración globales (fuera del alcance de Step 3F: "cualquier cambio a la
   autoridad de Step 3E" es OUT OF SCOPE).
4. El carván legacy admite calificar en `draft`/`ready` solo para la ronda sintética por
   defecto de una modalidad migrada; una ronda moderna exige `open`/`scoring`.
5. El adaptador SQLite no se ha migrado sobre datos reales (deuda preexistente).
6. `tieAtCut` marca el corte **dentro** de un empate que expande (D3); un empate que queda
   entero dentro de la zona de avance no se marca, porque nadie queda fuera por él.
7. El **Contrato de Arquitectura 3F** (documento preexistente de la fase de arquitectura)
   referencia en su encabezado un `BUSINESS & DOMAIN DECISION REPORT` que no se versionó en
   el repositorio. No se modifica el contrato aprobado: queda registrado aquí como
   referencia histórica colgante.

## 21. Veredicto final

```text
READY / CLOSED
```

Implementación completa, D1–D11 satisfechas, AC-01…AC-20 en PASS, cuatro gates §26
resueltos y documentados, 180 pruebas nuevas verdes, regresión Step 3E 52/52, suite completa
848/848 (test:all 849/849, browser 1/1), lint y build en verde, `server_db.json` intacto,
auditoría de seguridad e integridad histórica superada y defectos independientes corregidos.

**STOP.** No se inicia Step 3G ni ninguna otra fase sin autorización humana explícita.
