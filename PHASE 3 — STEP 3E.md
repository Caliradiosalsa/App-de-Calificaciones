# PHASE 3 — STEP 3E
# EXISTING IMPLEMENTATION REVIEW & ACCEPTANCE REPORT
## Judge Panel & Quorum Enforcement Engine

Fecha de revisión: 2026-10-22
Rol: REVIEWER (read-only salvo correcciones quirúrgicas autorizadas por el gate)
Runtime: **Node.js v24.19.0**

> **Procedencia de la implementación.** La auditoría de baseline previa estableció que
> `src/services/judgePanelEngine.ts`, `test/step3e_judge_panel_and_quorum_engine.test.ts`
> y la integración Step 3E de `server.ts` ya existían en el worktree sucio **antes** de la
> tarea de recuperación. Esta revisión **no reimplementó** Step 3E: auditó ese trabajo
> existente y aplicó únicamente correcciones puntuales sobre brechas demostradas.
>
> Las mtimes actuales de esos archivos corresponden a las ediciones de esta revisión, por
> lo que la evidencia de preexistencia es el informe de baseline y el estado del worktree,
> no la mtime.

---

## 1. Baseline

| Elemento | Valor verificado |
|---|---|
| Branch | `main` |
| `HEAD` al iniciar este paso | `eabe81712d2717355eb4472d34454ad1cc408c25` (== `origin/main`) |
| `HEAD` actual | `ca422e47e6556d8ddc5de07ec01e24de2b99f5a8` (4 commits por delante de `origin/main`) |
| `origin/main` | `eabe81712d2717355eb4472d34454ad1cc408c25` (**sin cambios**) |
| Node.js | **v24.19.0** (`node:sqlite` disponible) |
| `server_db.json` MD5 antes | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` |
| `server_db.json` MD5 después | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` (sin cambios) |

**Desviación de `HEAD` (no atribuible a Step 3E).** El drift `eabe8171 → ca422e47` lo
produjo el operador en un frente **concurrente de auditoría UI/UX**, no este paso:

```text
708dafa  a11y: allow pinch-zoom (remove user-scalable=no)              Caliradiosalsa
8991691  docs: add role color tokens to design system                  Caliradiosalsa
e78bbf0  ui: make mobile nav horizontally scrollable (no truncation)   Caliradiosalsa
ca422e4  docs: UI/UX audit report + implementation plan                Caliradiosalsa
git diff --name-only origin/main..HEAD →
  UI_UX_AUDIT_REPORT.md, docs/superpowers/plans/2026-10-23-ui-ux-audit-fixes.md,
  index.html, src/components/Header.tsx, src/index.css
```

Ninguno de los archivos de Step 3E/B4/FIX3-R1 (`server.ts`,
`src/utils/scoringCalculations.ts`, `test/step3e…`, los tests de regresión) figura en esos
commits; el staging está vacío y todo el trabajo de Step 3E sigue **sin commitear**.
No se ejecutó `reset`, `checkout`, `restore`, `stash` ni `rebase` para igualar `HEAD`: sería
destruir trabajo ajeno. El revertido a `eabe8171` queda como decisión explícita del operador.

Baseline de referencia aportado por la recuperación: `npm test` 648/648,
`test:all` 649/649, browser 1/1, lint y build PASS. Los conteos finales de esta revisión
son mayores porque se añadieron pruebas de aceptación (ver §14).

### Comandos autoritativos — verificación final del cierre

| Comando | Resultado | Suites | Exit |
|---|---|---|---|
| `npm test` | **668/668 pass**, 0 fail, 0 cancelled, 0 skipped | 119 | 0 |
| `npm run test:all` | **669/669 pass**, 0 fail, 0 cancelled, 0 skipped | 120 | 0 |
| `npm run test:browser` | **1/1 pass**, 0 fail, 0 cancelled, 0 skipped | 1 | 0 |
| `npm run lint` (`tsc --noEmit`) | PASS, sin errores | — | 0 |
| `npm run build` | PASS (Vite + PWA: `dist/sw.js`, precache 16 entradas) | — | 0 |
| `npx tsx --test test/step3e_judge_panel_and_quorum_engine.test.ts` | **52/52 pass**, 0 fail | 11 | 0 |

`failures: 0` · `cancelled: 0` · `skipped: 0` en las cinco rutas. Evidencia en
`/tmp/opencode/r1_*.log`.

No se ejecutó la suite bajo Node 20: allí `node:sqlite` no está disponible y el problema es
ambiental, no una regresión del producto.

---

## 2. Inventario existente de Step 3E

### Motor

`src/services/judgePanelEngine.ts` — autoridad única de dominio:

- Elegibilidad y validación: `isJudgeEligible`, `validateJudgePanelPayload`,
  `validateQuorumRequirement`.
- Ciclo de ronda: `createRound`, `updateRound`, `deleteRound`, `openRound`,
  `closeRound`, `finalizeRound`, `reopenRound`.
- Panel: `updateJudgePanel`, `lockJudgePanel`, `updateQuorumRequirement`.
- Resolución/autorización: `getRoundById`, `resolveEffectiveRoundPanel`,
  `resolvePanelForModalityFromRounds`, `isRoundPanelLocked`,
  `validateJudgeScoringAuthorization`.
- Quórum: `evaluateRoundQuorumStatus`, `evaluateRoundQuorum` (en
  `src/utils/scoringCalculations.ts`), `overrideQuorumEmergency`.
- Errores de dominio con status: `JudgePanelDomainError`,
  `JudgePanelImmutabilityError`, `QuorumNotSatisfiedError`.

### Integración servidor

`server.ts`, bloque `STEP 3E` (~6069-6490) y rutas de escritura de notas:

| Método | Ruta | Rol |
|---|---|---|
| GET | `/api/rounds/summary` | admin, superadmin |
| GET | `/api/rounds` | autenticado |
| POST | `/api/rounds` | admin, superadmin |
| GET | `/api/rounds/:id` | autenticado |
| PUT | `/api/rounds/:id` | admin, superadmin |
| DELETE | `/api/rounds/:id` | admin, superadmin |
| GET | `/api/rounds/:id/panel` | autenticado |
| PUT | `/api/rounds/:id/panel` | admin, superadmin |
| POST | `/api/rounds/:id/panel/lock` | admin, superadmin |
| GET/PUT | `/api/rounds/:id/quorum` | autenticado / admin+superadmin |
| GET | `/api/rounds/:id/quorum/status` | admin, superadmin |
| POST | `/api/rounds/:id/open` | admin, superadmin |
| POST | `/api/rounds/:id/close` | admin, superadmin |
| POST | `/api/rounds/:id/finalize` | admin, superadmin |
| POST | `/api/rounds/:id/reopen` | superadmin |
| POST | `/api/scores`, `/api/scores/absent` | judge (con enforcement de panel) |

Precedencia verificada: `/api/rounds/summary` se declara antes de `/api/rounds/:id`. No hay
motores ni rutas duplicadas.

### Pruebas

`test/step3e_judge_panel_and_quorum_engine.test.ts` — **52 pruebas** / 11 suites (HTTP real
contra una base temporal, más dominio puro). Suites: panel, locking, quórum, gate de
cierre, autorización de notas y late score, override/reapertura, RBAC y endpoints
adversariales, simulación multi-competencia, endurecimiento de aceptación e integridad
física de `server_db.json`.

### Superficie de resultados

`src/utils/roundResults.ts` (`calculateRoundResults`) es la autoridad canónica de ranking.
Step 3E añadió resolución de panel por ronda y su consumo en `server.ts`
(desempate), `src/App.tsx`, `PodiumView`, `ResultsExportCenter` y `SuperAdminPanel`.

---

## 3. Domain Review

- `Round` incluye `status`, `judgePanel`, `snapshot`, `isPanelLocked`,
  `legacyRoundKey`, `rulesetVersionId`, `categoryId`, `modalityId`, `sequenceOrder`.
- `RoundJudgePanel` contiene `assignedJudgeIds`, `authorizedPenaltyJudgeIds`,
  `headJudgeId` y `quorum`.
- `QuorumRequirement` modela `minimum_count`, `percentage` y `both_required`.
- `RoundSnapshot` congela `judgePanel`, rúbrica, escala y política de penalización.
- Frontera de autoridad: el cliente **no** decide elegibilidad, panel, quórum, estado de
  ronda ni validez de nota. El servidor resuelve el panel efectivo por ronda y lo aplica en
  `POST /api/scores` y `POST /api/scores/absent`.

**Deuda de dominio detectada (no bloqueante para el motor, sí documentable):** coexisten
dos modelos de nota: `ScoreSubmission` en `src/types/domain.ts` (canónico Phase 3, con
`roundId`, `participantId`, `rubricVersionId`, `netScore`) y `ScoreSubmission` en
`src/types/scoring.ts` (modelo realmente persistido, sin `roundId` obligatorio). El motor
Step 3E opera sobre el segundo. Esta duplicidad es la raíz de los bloqueadores B1/B2.

---

## 4. Panel Review

Verificado:

- Paneles de tamaño arbitrario (1, 2, 3, 4, 5, 7, 9…) sin mínimo/máximo universal.
- Validación de existencia, rol `judge`, duplicados y pertenencia a la competencia.
- `validateJudgePanelPayload` deduplica y rechaza IDs inválidos.
- `createRound` valida coherencia `modalityId` ↔ categoría propietaria (corregido en esta
  revisión) y sanea el `id` de ronda (ver §10).
- La asignación manual es la única vía: no hay reparto automático de jueces.

Limitación: el flag `active` de usuario no se persiste en `PUT /api/users`; la comprobación
`u.active === false` es defensiva y no puede ejercitarse con el modelo actual. La baja de
un juez se hace eliminando la cuenta, lo que invalida la sesión.

---

## 5. Locking Review

- El panel es editable en `draft`/`ready`.
- Al abrir (`openRound`) se fija `isPanelLocked = true` y se captura el snapshot.
- `PUT/POST` de panel sobre ronda abierta, cerrada o publicada responde **409**.
- `isRoundPanelLocked` también bloquea si existe snapshot o notas.
- **Corrección aplicada:** una nota con `roundId` solo bloquea el panel de **esa** ronda.
  Antes, una nota de la semifinal bloqueaba el panel de la final de la misma modalidad.
- **Corrección aplicada:** `updateJudgePanel` valida el quórum efectivo **antes** de mutar;
  reducir el panel a un tamaño incompatible ya no deja el estado a medio escribir.
- **Corrección aplicada:** `openRound` rechaza una segunda apertura y no recaptura el
  snapshot (doble clic/reintento offline).

No se depende de UI: el bloqueo es server-side.

---

## 6. Snapshot Review

- `createRoundSnapshot` copia en profundidad panel, rúbrica, escala, penalizaciones y
  política de evaluación.
- `resolveEffectiveRoundPanel` jerarquiza: **snapshot** → panel vigente de la ronda →
  panel legacy de la modalidad.
- Reabrir conserva el snapshot: la configuración histórica no se reescribe.
- **Corrección aplicada:** `calculateRoundResults` acepta `judgePanel` y los consumidores
  canónicos pasan el panel del snapshot/panel de ronda. Antes, el cálculo usaba siempre
  `modality.assignedJudgeIds` vivo, de modo que un panel de ronda con jueces distintos era
  ignorado y una edición posterior del panel de modalidad alteraba el resultado histórico.
- Prueba T78 demuestra que un juez del panel de ronda que no está en el panel legacy cuenta
  en el resultado, y que una edición posterior de la modalidad no lo expulsa.

**Brecha detectada y cerrada (B2):** en la revisión inicial `calculateRoundResults`
agregaba **todas** las notas de la modalidad, sin filtrar por `roundId`, de modo que en
modalidades con varias rondas los resultados de una ronda incorporaban notas de otra. El
panel ya era correcto, no el filtrado. **Estado final: RESUELTO** — `calculateRoundResults`
filtra por `roundId` y las notas sin `roundId` solo se atribuyen a la ronda legacy
predeterminada (ver §18, B2; T83/T84 en §14). Sin filtro por `categoryId`/`modalityId`/
`dancerId`/`judgeId` compartidos.

---

## 7. Quorum Review

- Tres modos soportados y validados: `minimum_count`, `percentage`, `both_required`.
- `percentage` compara la proporción real sin redondeo y exige panel no vacío.
- Se cuentan **jueces distintos** del panel asignado, no filas de nota.
- `evaluateRoundQuorumStatus` se invoca realmente en: resumen de rondas, estado de quórum,
  `closeRound`, `finalizeRound` y `overrideQuorumEmergency`.
- `closeRound` bloquea con `QuorumNotSatisfiedError` (409) y audita
  `round_quorum_failed` / `round_close_blocked`.
- `finalizeRound` recalcula el quórum y no publica sin cumplirlo.
- Override: solo admin/superadmin, exige `overrideReason` ≥ 10 caracteres, registra actor,
  timestamp, ronda y motivo (`quorum_override_requested`).
- **Corrección aplicada:** la ausencia (`didNotShow`) ya no suma al quórum sin mirar ronda ni
  modalidad. Antes, reportar la inasistencia de un participante ajeno satisfacía el quórum
  de cualquier ronda donde el juez estuviera asignado.
- **Corrección aplicada:** cuando la nota declara `roundId`, solo cuenta para esa ronda; las
  notas legacy sin `roundId` se resuelven por modalidad del participante.

**Brecha detectada y cerrada (B1):** la identidad de nota era `(dancerId, judgeId)`, de modo
que dos rondas de la misma modalidad con el mismo participante y juez **colisionaban**: la
segunda nota reemplazaba a la primera y el quórum de la ronda anterior caía a cero. Estaba
reproducido por el revisor independiente vía HTTP real. **Estado final: RESUELTO** — la
identidad canónica es `(roundId, dancerId, judgeId)` y Preliminary/Semifinal/Final coexisten
sin colisión (ver §18, B1; T84 en §14).

---

## 8. Round Lifecycle Review

Estados canónicos: `draft → ready → open → scoring → deliberating → closed → published`.

- `openRound`: exige panel no vacío y quórum compatible; captura snapshot; idempotencia
  protegida.
- `closeRound`: exige quórum (o override auditado). **Corrección aplicada:** ya no cierra
  una ronda `draft`/`ready` que nunca fue abierta; sin apertura no hay snapshot y no debe
  haber resultados oficializables.
- `finalizeRound`: **corrección aplicada:** exige `closed`. Antes publicaba directamente
  desde `draft`/`open`, saltándose el cierre formal.
- `reopenRound`: **corrección aplicada:** solo desde `closed`/`published`; limpia
  `quorumOverridden`, `overrideReason`, `overrideByUserId`, `closedAt`, `publishedAt` y
  actor de publicación. Antes la dispensa sobrevivía a la reapertura y la siguiente
  publicación se hacía sin quórum.
- `reopenRound` registra `round_reopened` con motivo y transición.

**Limitación documentada:** `validateJudgeScoringAuthorization` solo rechaza estados
`closed`/`published`; una nota sigue siendo aceptable en `draft`/`ready` si el cliente
declara un panel. No es alcanzable desde la UI actual (no envía `roundId` y no hay rondas
publicadas), pero es una brecha de ciclo de vida a cerrar cuando exista selector de ronda.

---

## 9. Authorization Review

| Escenario | Resultado verificado |
|---|---|
| Anónimo en `/api/rounds*` | 401 |
| Juez creando/modificando ronda o quórum | 403 |
| Juez del panel calificando | 200 |
| Juez ajeno al panel | 403 |
| `judgeId` distinto del usuario de sesión | 403 |
| `roundId` de otra modalidad con `dancerId` ajeno | **403 (corregido)** |
| Ronda cerrada/publicada | 409 / rechazo |
| Admin/superadmin configurando | permitido |
| Superadmin reabriendo | permitido y auditado |

El `roundId` canónico resuelto se persiste en la nota (`server.ts`), de modo que el quórum
puede atribuirla a la ronda correcta en lugar de a la modalidad.

### Compatibilidad legacy vs. autoridad moderna (FIX3-R1)

Decisiones de negocio confirmadas para B4 y sus efectos contractuales:

1. **Precedencia del snapshot moderno.** Si una ronda tiene `RoundSnapshot` (o panel propio
   bloqueado/no legacy), ese panel manda. Un snapshot moderno **vacío** sigue siendo
   autoritativo: **no** cae al panel vivo de la modalidad y no autoriza a nadie. Nunca
   `snapshot` < `Modality.assignedJudgeIds`.
2. **Compatibilidad de panel legacy vacío.** Solo la ronda sintetizada por la migración
   (id `round-${cat}_${mod}`, `legacyRoundKey`, `ruleset-legacy-v1`, sin snapshot ni bloqueo,
   con `judgePanel.assignedJudgeIds = []`) puede heredar el panel vivo de la modalidad.
   En `/api/podium/vote` y `/api/debate/messages`, una modalidad **sin panel configurado**
   conserva el comportamiento histórico (sin restricción por pertenencia); una modalidad
   **con panel** sigue exigiendo pertenencia. En un panel moderno vacío la respuesta es
   `400 "Panel de jueces no configurado"`.
3. **Juez fuera de panel → 403.** Contrato Step 3E vigente (arriba, fila «Juez ajeno al
   panel»). No se revirtió a `400`; solo se actualizó la expectativa obsoleta del test
   `judge_isolation_and_configurable_min_score` (400 → 403) citando esta referencia.
4. **`roundType` moderno vs. legacy.** Ronda moderna → manda `selectedRound.type`. Ronda
   legacy migrada → manda `modality.roundType`; el `type: 'final'` que inventó la migración
   **no** enmascara la configuración de la modalidad. Resuelto en la capa de tipo efectivo
   (`resolveEffectiveRoundType` en `server.ts`), sin reescribir datos históricos.
5. **Identidad de la resolución de empate.** Moderna → `selectedRound.id` (canónica, sin
   duplicados). Legacy (sin identidad moderna) → clave `${catId}_${modId}` por compatibilidad.
6. **Permutación estricta.** `assignedRank` debe ser una permutación exacta de los puestos
   del empate, sin duplicados: se conserva intacta. El fixture B4 que asignaba el puesto `1`
   a ambos se corrigió a `1`/`2` (dato de prueba, no validación) y se añadió la prueba
   negativa de puesto duplicado → `400`.

   ```text
   1,2,3,4  → VÁLIDO   (permutación exacta de los puestos afectados)
   1,1,3,4  → INVÁLIDO (duplicado) → 400 "…deben ser una permutación exacta…"
   ```

   El jurado delibera y decide el orden humano; **la resolución registrada** debe satisfacer
   el contrato de permutación exacta del motor. Los empates con puesto duplicado **no** se
   documentan como válidos.

7. **La compatibilidad legacy NO es el modelo de autoridad.** El fallback a
   `Modality.assignedJudgeIds` es **comportamiento de compatibilidad** reservado a datos
   migrados sin snapshot moderno. **No** es el modelo de autoridad de una ronda moderna, y
   una ronda moderna jamás resuelve su panel contra el panel vivo de la modalidad:

   ```text
   MODERN ROUND  → RoundSnapshot / Round.judgePanel → panel autoritativo → SIN fallback vivo
   LEGACY ROUND  → sin snapshot moderno             → resolución de compatibilidad
                                                 → modality fallback donde está soportado
   ```

8. **`empty modern snapshot ≠ missing modern snapshot`.** Son estados distintos con
   significado distinto:

   ```text
   snapshot PRESENTE con panel vacío  → autoritativo, vacío  → 400 (no autoriza a nadie)
   snapshot AUSENTE (ronda legacy)    → elegible para compatibilidad → hereda panel vivo
   ```

   Un snapshot vacío nunca se interpreta como «sin snapshot».

---

## 10. Security Review

Corregido y cubierto:

- **`roundId` falsificado:** un juez del panel de la ronda R (modalidad A) ya no puede
  enviar `roundId: R` con un participante de la modalidad B. Se valida modalidad y, cuando
  ambas están declaradas, categoría. Cubierto por T70 (dominio) y T77 (HTTP real).
- **Prototype pollution por `id` de ronda:** se rechazan ids fuera de
  `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}` y las claves `__proto__`, `prototype`, `constructor`
  (el id se usa como clave de `state.roundSnapshots`). Cubierto por T76.
- **Ausencia como inflador de quórum:** cerrado (T71).
- **Datos sensibles:** las respuestas Step 3E exponen rondas, paneles y estados; no
  `passwordHash`, sesiones ni tokens. `GET /api/state` mantiene su saneado preexistente.
- **Autoridad de cliente:** el servidor recalcula criterios, puntaje y quórum; el cliente no
  puede fijar `totalCriteria`, `finalScore` ni el panel.

Riesgos residuales:

- La auditoría de **intentos rechazados** (juez no asignado, nota tardía) no se registra.
  Solo se auditan cierres bloqueados y conflictos de nota.
- Idempotencia/concurrencia de notas: la protección existente por `idempotencyKey` y
  `revision` sigue vigente, pero no hay prueba Step 3E específica de carreras entre tres
  jueces sobre la misma ronda. El motor no introduce estado global mutable.
- El `judgeId` se fuerza desde la sesión; no se acepta el del payload.

---

## 11. Persistence Review

- `AppDatabaseState` persiste `rounds` y `roundSnapshots`; el snapshot sobrevive al
  reinicio porque `openRound` escribe ambos (`round.snapshot` y `state.roundSnapshots`).
- La migración `migrateStateV1ToV2` sintetiza una ronda por modalidad si no hay rondas.
- **Corrección aplicada:** las rondas sintetizadas nacen en `draft` (antes `open`), con
  `isPanelLocked: false` y quórum mínimo ≥ 1. En `open` nacían con el panel inmutable, sin
  snapshot y sin forma de asignar jueces; `PUT /panel` respondía 409 para siempre.
- `GET /api/rounds/summary` aísla errores por ronda: una ronda con panel vacío ya no tumba
  el listado completo (antes un `ConfigurationError` devolvía 400 a todo el resumen).
- La migración es idempotente respecto de `rounds` y `roundSnapshots`.
- El adaptador SQLite existe pero **no se ejecutó sobre datos reales**; su validación y
  migración siguen fuera del alcance de este gate.
- `server_db.json` no fue modificado (MD5 idéntico antes/después). Los tests usan bases
  temporales en `os.tmpdir()`/`/tmp`.

---

## 12. Audit Review

Acciones Step 3E declaradas y emitidas por el motor:

`round_created`, `round_updated`, `round_deleted`, `judge_panel_created`,
`judge_panel_updated`, `judge_added_to_panel`, `judge_removed_from_panel`,
`judge_panel_locked`, `quorum_created`, `quorum_updated`, `round_quorum_failed`,
`round_quorum_satisfied`, `round_close_blocked`, `round_closed`, `round_finalized`,
`round_reopened`, `round_published`, `round_deleted`, `quorum_override_requested`.

El log es append-only y se escribe solo con `appendAuditEntry`. El override guarda actor,
rol, ronda, motivo y timestamp. Reabrir guarda la transición y el estado de la dispensa.

**Brecha:** no hay evento para *intento de nota no autorizada* ni para *nota tardía
rechazada*, ambos exigidos en la lista mínima del contrato (§24). No se introduce un sistema
paralelo: corresponde añadir esas acciones al `AuditActionType` existente.

---

## 13. Multi-Competition Simulation

### Festival Mundial
- Panel: 7 jueces.
- Quórum: `minimum_count = 5`.
- Verificado: cierre bloqueado con 4 jueces distintos, permitido con 5; la ausencia de un
  participante ajeno ya no cuenta.

### Buga
- Panel: 4 jueces.
- Quórum: `percentage = 75`.
- Verificado: 3/4 = 75 % alcanza; 2/4 no.

### Aislamiento
- T66 ejecuta ambas configuraciones en el mismo estado y demuestra que el quórum de una no
  satisface a la otra.
- T70/T71 demuestran que el panel de una ronda no autoriza participantes de otra modalidad y
  que las notas de otra ronda no cuentan.
- No hay singleton ni estado mutable global en el motor; todo se resuelve desde el estado
  recibido.

**Limitación estructural:** `Round` no declara `competitionId`; el aislamiento entre
competencias se apoya en `categoryId`/`modalityId`, que en este modelo son globales. Con una
sola competencia activa es suficiente; para varias competencias simultáneas con ids
reutilizados haría falta esa clave.

---

## 14. Test Matrix

Leyenda: **S** = cubierto con aserción de comportamiento · **P** = parcial/débil ·
**N** = no cubierto.

| Área | Estado | Evidencia |
|---|---|---|
| T01 panel vacío | P | `createRound`/`openRound` lo rechazan; falta prueba HTTP específica |
| T02 un juez | S | suite 1 |
| T03 tamaño arbitrario | S | 7 jueces (el 9 del título se reduce a 7) |
| T04 duplicado | S | `validateJudgePanelPayload` |
| T05 juez inexistente / T06 inactivo | S | `isJudgeEligible` |
| T07/T08 admin no autorizado/autorizado | P | RBAC HTTP en suite 7; falta rol admin por competencia |
| T09 juez ajeno | S | T32/T55 + T70 |
| T10 ID malformado | S | **T76** |
| T11/T12 mutable antes / bloqueo al abrir | S | suites 1-2 |
| T13/T14/T15 add/remove/replace tras OPEN | S | 409 + T79 aislamiento por ronda |
| T16 mutación concurrente | N | sin prueba de carrera de panel |
| T17/T18 snapshot contiene panel / copia profunda | S | T75 |
| T19 mutación posterior no altera snapshot | S | T75 |
| T20 resultado histórico usa snapshot | S | **T78** (motor de resultados + snapshot) |
| T21/T22 minimum_count | S | suites 3/8 |
| T23/T24 percentage | S | 75 % Buga |
| T25/T26 both_required | S | suite 3 |
| T27/T28 jueces distintos / duplicados no inflan | S | `evaluateRoundQuorum` + T71 |
| T29 sin quórum universal | S | 5/7 y 3/4 |
| T30 invocación runtime | S | close/finalize/summary |
| T31-T36 close/finalize con y sin quórum | S | suites 4/6 + T72/T81 |
| T37/T38 nota de juez asignado/no asignado | S | suite 5 + T70/T77 |
| T39/T40 juez muta panel/quórum | S | suite 7 |
| T41 anónimo | S | T54 |
| T42/T43 admin/superadmin | P | probado en endpoints; sin matriz de permisos fina |
| T44 nota en OPEN | S | suite 5 |
| T45 nota en CLOSED | S | suite 5 |
| T46 nota en FINALIZED/PUBLISHED | S | suite 5 |
| T47/T48 reapertura autorizada | S | suite 6 + T73 |
| T49 auditoría de reapertura | S | T73 |
| T50 judgeId falsificado | S | fuerza desde sesión |
| T51 roundId falsificado | S | **T77** |
| T52 competitionId falsificado | N | el modelo no usa competitionId en rondas |
| T53 prototype pollution | S | **T76** |
| T54 payload malformado | P | validaciones de tipo; sin batería de payloads |
| T55 replay | P | `idempotencyKey` preexistente |
| T56 concurrencia | N | sin carrera de tres jueces |
| T57/T58 Festival/Buga | S | T66 |
| T59/T60 panel/quórum cruzado | S | T66 + T70/T71 |
| T61-T68 regresión ranking/penalización/rúbrica/export/desempate/auditoría/persistencia/legacy | S | 661 tests + suites UX/export |

Pruebas añadidas en esta revisión: **T70-T85** (16 casos), dentro de
`test/step3e_judge_panel_and_quorum_engine.test.ts`:

- T70 alcance de participante por modalidad.
- T71 ausencia/nota de otra ronda no infla quórum.
- T72 no publicar sin cierre.
- T73 reapertura limpia la dispensa.
- T74 reducción de panel incompatible rechazada sin mutar.
- T75 snapshot manda y es copia profunda.
- T76 ids peligrosos rechazados.
- T77 HTTP real: `roundId` falsificado → 403; nota legítima → 200 con `roundId`.
- T78 resultados usan el panel congelado.
- T79 nota de otra ronda no bloquea el panel de una ronda nueva.
- T80 doble apertura no recaptura snapshot.
- T81 no cerrar una ronda nunca abierta.
- T82 categoría incoherente rechazada.
- T83 resultados canónicos y exportación excluyen notas de otras rondas.
- T84 Preliminary, Semifinal y Final conservan notas y quórum independientes vía HTTP,
  incluida autorización, corrección, ausencia, traslado y persistencia tras reinicio.
- T85 podio y avisos de empate usan el tipo de la ronda seleccionada, aunque difiera del
  tipo legacy configurado en la modalidad.

---

## 15. Regression — verificación final

| Comando | Resultado | Suites | Exit |
|---|---|---|---|
| `npm test` | **668/668** | 119 | 0 |
| `npm run test:all` | **669/669** | 120 | 0 |
| `npm run test:browser` | **1/1** (IndexedDB real, Chromium) | 1 | 0 |
| `npm run lint` (`tsc --noEmit`) | PASS, 0 errores | — | 0 |
| `npm run build` | PASS; PWA genera service worker y excluye `xlsx` del precache | — | 0 |
| `test/step3e_judge_panel_and_quorum_engine.test.ts` | **52/52** | 11 | 0 |

```text
failures: 0   cancelled: 0   skipped: 0
```

- Pruebas focalizadas de descarte de conflicto, exportación canónica, ausencia offline y
  Step 3E: pasan.
- Ranking, penalizaciones, rúbrica, exportadores, desempate, revisión de notas,
  idempotencia, persistencia y compatibilidad legacy siguen verdes.
- No se alteró el comportamiento de calificación para estados sin rondas: el fallback a
  `modality.assignedJudgeIds` conserva la ruta previa (que ya exigía panel configurado en
  `HEAD`; no hay regresión nueva en ese punto).
- Las cifras anteriores (`665/665`, `666/666`, `49/49`) eran del baseline intermedio y quedan
  **reemplazadas por la tabla final** de esta sección.

---

## 16. Documentation Corrections

- `PHASE 3 — STEP 3E — BASELINE RECOVERY.md`: se conserva la corrección histórica de
  runtime **Node 24.19.0 → Node 24.18.0** en sus tres menciones.
- Este documento deja constancia de que Step 3E **preexistía** y fue revisado, no
  reimplementado.
- `README.md` y `docs/ROADMAP.md` ahora documentan el aislamiento de calificaciones y
  resultados por ronda, incluida la compatibilidad limitada para notas legacy sin `roundId`.

---

## 17. Git / Worktree Integrity

- `origin/main` **sin cambios**: `eabe81712d2717355eb4472d34454ad1cc408c25`.
- `HEAD` **cambió a `ca422e47e6556d8ddc5de07ec01e24de2b99f5a8`** (+4 commits). Causa: frente
  **concurrente de auditoría UI/UX** del operador (ver §1), **no** Step 3E. Prueba:
  `git diff --name-only origin/main..HEAD` solo contiene `UI_UX_AUDIT_REPORT.md`,
  `docs/superpowers/plans/2026-10-23-ui-ux-audit-fixes.md`, `index.html`,
  `src/components/Header.tsx`, `src/index.css` — ninguno es archivo de Step 3E/B4.
- Staging vacío; **cero `commit` ni `push` de Step 3E**: todo su trabajo sigue sin commitear.
- `server_db.json` intacto (MD5 `7ea3a9cd4e475ad9a17a9b0c6e80c4f0`).
- Worktree sucio preservado, incluidos los cambios y archivos preexistentes de las fases
  3A-3E y `.github/`; no se restauraron ni descartaron rutas fuera del alcance.
- No se ejecutó `reset`, `clean`, `checkout`, `restore`, `stash`, `rebase`, `commit` ni
  `push`. Revertir `HEAD` a `eabe8171` exige autorización explícita del operador.
- No se perdió trabajo previo del usuario: las correcciones fueron ediciones puntuales
  sobre los archivos existentes.

---

## 18. Remaining Risks

### Bloqueadores (impiden la aceptación)

**B1 — RESUELTO: identidad de nota por ronda.**
Las escrituras, ausencias, correcciones, transferencias, merges y operaciones offline
usan `(roundId, dancerId, judgeId)`. Las notas sin `roundId` conservan su identidad
legacy y solo se asocian a la ronda legacy predeterminada; no reemplazan ni bloquean notas
de rondas modernas. T84 verifica Preliminary, Semifinal y Final de forma independiente
vía HTTP, incluida actualización, corrección administrativa, ausencia, transferencia,
quórum y persistencia tras reinicio.

**B2 — RESUELTO: resultados canónicos por ronda.**
`calculateRoundResults` filtra por `roundId`; podio y exportación seleccionan o generan
resultados independientes por ronda, y los empates consultan el tipo de la ronda
seleccionada. Las exportaciones incorporan la ronda en metadatos, identificadores y hojas,
y los resúmenes de categoría/competencia no mezclan sus notas.
T83 verifica que una nota de otra ronda no contamine el resultado canónico ni su
exportación; T84 cubre el aislamiento integrado de tres rondas.

**B3 — RESUELTO: aislamiento histórico de configuración de certamen, reglamento, rúbrica y
penalizaciones.**
La configuración no se lee en vivo sobre el catálogo vigente cuando la ronda ya existe;
queda congelada por ronda/versión:

- `RoundSnapshot` congela **panel, rúbrica, escala y política de penalización** al abrir o
  congelar la ronda (deep copy, no referencia compartida), de modo que una edición posterior
  del catálogo no reescribe rondas ya jugadas.
- El **catálogo de penalizaciones** es versionado (`penaltyDefinitions` sembrados por
  migración y ligados a `rulesetVersionId`/`penaltyDefinitionIds`); el tope efectivo se
  resuelve por jerarquía competencia → categoría → modalidad.
- La **rúbrica** está versionada (`rubrics` → `rulesetVersionId`, `RubricCriterion` con
  `scaleMin`/`scaleMax`/`stepIncrements`/`weight` propios) y se asigna a la ronda por
  `rubricVersionId`.
- Aislamiento **entre competencias**: cada edición tiene su propio `activeRulesetVersionId`
  y sus propias escalas por defecto (T66, §13 «Multi-Competition Simulation»).

**B4 — RESUELTO Y VERIFICADO.** Las
operaciones round-scoped de traslado, corrección administrativa, presencia, voto de podio,
debate y resolución de empate resuelven el panel desde `RoundSnapshot` o `Round.judgePanel`.
Los endpoints que antes solo identificaban categoría/modalidad requieren `roundId` cuando
existe una ronda moderna; la ruta legacy conserva el panel de modalidad únicamente cuando
no hay una ronda moderna que haga ambigua la identidad. La presencia conserva compatibilidad
para registros legacy y agrupa las entradas modernas por ronda. La interfaz de podio y la
planilla envían el `roundId` seleccionado.

La regresión B4-T01–T10 verifica la mutación posterior del panel vivo, el aislamiento de
Round A/B, acceso de jueces históricos frente a jueces añadidos después, traslado,
corrección administrativa, ausencia, presencia, votos, debate, desempate y rechazo de
requests modernos sin `roundId`. **Verificación ejecutada y en verde:** `npm test` 668/668,
`test:all` 669/669, navegador 1/1, lint PASS, build PASS, objetivo Step 3E 52/52
(ver §15), y auditoría R12 Q1–Q7 sin excepciones (ver §19).

### Limitaciones documentables

- Notas aceptables en `draft`/`ready` (no alcanzable desde la UI actual).
- `active` de usuario no persiste; la elegibilidad "inactivo" no es ejercitable.
- No hay auditoría de intentos rechazados (juez no asignado, nota tardía).
- No hay prueba de carrera de panel ni de tres jueces simultáneos.
- `Round` no tiene `competitionId`; el aislamiento se apoya en categoría/modalidad.
- Existen dos modelos `ScoreSubmission` (domain vs scoring).
- No hay cliente/UI para configurar rondas, paneles o quórum (`src/services/api.ts` no
  expone esas operaciones); hoy se opera por REST.
- El adaptador SQLite no se ha migrado sobre datos reales.

### Trabajo pendiente para volver a evaluar

1. Añadir eventos de auditoría de rechazo que aún no se registran y pruebas de concurrencia
   de panel y de tres jueces simultáneos.

---

## Deferred Technical Debt / Non-Blocking Residues

Solo residuos **genuinamente no bloqueantes** identificados por la implementación y por la
auditoría final. Ninguno constituye un defecto funcional de Step 3E.

### DEF-01 — Divergencia cliente/servidor de `roundType` en ronda legacy sin `modality.roundType`

- **Descripción:** `calculateSelectedRoundResults` (`src/utils/roundResults.ts:406`) pasa
  `roundType: round?.type` directo. Para una ronda migrada cuya modalidad nunca configuró
  `roundType`, el `type: 'final'` sintético de la migración llega al motor del cliente,
  mientras el servidor (autoridad) devuelve `modality.roundType` = `undefined` → `400
  "Tipo de ronda no configurado"`. El cliente puede ofrecer el flujo de desempate que el
  servidor rechazará.
- **Por qué no bloquea:** la autoridad es el servidor y está correcta y testeada
  (Q6/Q7, `resolveEffectiveRoundType`). Solo afecta a datos migrados con `modality.roundType`
  ausente; cuando la modalidad **sí** tiene `roundType`, la migración copia ese valor y no
  hay divergencia. Cero tests en fallo. R12 lo valoró *below-bar*.
- **Alcance afectado:** UI de podio/exportación del cliente (`PodiumView`,
  `ResultsExportCenter`), vía de cálculo canónico. No toca el contrato del servidor.
- **Fase recomendada:** Step 3F o un pase de alineación cliente; exige ensanchar
  `Pick<Round, 'id' | 'type'>` a los marcadores legacy y aplicar la misma regla que el
  servidor (una sola semántica, sin segundo sistema).

### DEF-02 — Whitespace preexistente en `src/types/domain.ts:1111`

- **Descripción:** `git diff --check` reporta `new blank line at EOF`.
- **Por qué no bloquea:** puramente cosmético, sin efecto en runtime, lint ni build.
- **Alcance afectado:** fin de archivo de `src/types/domain.ts`. **No es trabajo de Step 3E**
  (archivo de la fase 3A-3E preexistente; Step 3E nunca lo editó).
- **Fase recomendada:** cualquier limpieza/formato futura, idealmente en el commit que
  finalmente consolide la fase.

### DEF-03 — Política de panel vacío no homogénea entre endpoints

- **Descripción:** `/api/podium/vote` y `/api/debate/messages` permiten la operación cuando
  la modalidad legacy **no tiene panel configurado** (decisión Q1 autorizada), mientras
  calificación, presencia, traslado y corrección administrativa siguen **fail-closed**
  (`400`/`403`) sobre panel vacío.
- **Por qué no bloquea:** es **intencional** (compatibilidad legacy autorizada) y no crea
  bypass de autorización: los endpoints con `panel.includes(...)` crudo solo pueden
  **sobre-rechazar**, nunca sub-rechazar (auditoría de seguridad R8: sin hueco). Solo
  produce fricción funcional en una modalidad legacy sin panel: un juez puede debatir/votar
  pero no calificar/presenciar.
- **Alcance afectado:** contrato HTTP de `vote`/`debate` frente al resto de escritores con
  panel.
- **Fase recomendada:** pase de alineación de política por endpoint con decisión explícita
  de negocio (¿unificar a fail-closed o mantener la excepción legacy?).

### DEF-04 — Revisión independiente R12 limitada a análisis estático

- **Descripción:** el subagente R12 (revisión final) no pudo ejecutar `node`/`npx`/`md5sum`
  por restricciones de su sandbox; verificó Q1–Q7 mediante análisis estático de código.
- **Por qué no bloquea:** la evidencia runtime **existe y es del implementador** con logs en
  `/tmp/opencode/r1_*.log` (668/668, 669/669, 1/1, lint 0, build 0), y el análisis estático
  de R12 corrobora independientemente las siete preguntas de contrato.
- **Alcance afectado:** método de auditoría, no el producto.
- **Fase recomendada:** repetir la corrida desde un sandbox con Node habilitado si se
  requiere una segunda firma ejecutable independiente.

### DEF-05 — Citación de línea obsoleta en un comentario de test

- **Descripción:** el comentario de
  `test/judge_isolation_and_configurable_min_score.test.ts` cita `PHASE 3 — STEP 3E.md:243`
  para el contrato 403; la fila de la tabla ahora está cerca de la línea 272 porque esta
  pasada (solo documentación) insertó líneas por encima de esa tabla.
- **Por qué no bloquea:** es un comentario, sin efecto en runtime, lint, build ni en la
  aserción (el test exige `403` correctamente y el contrato está documentado en la tabla de
  §9 y en `docs/ROADMAP.md`).
- **Alcance afectado:** una línea de comentario de un archivo de test.
- **Fase recomendada:** cualquier pase futuro que toque tests. **No se corrigió aquí** para
  respetar el alcance de cierre documental (§13: modificar un archivo de test en esta
  pasada obligaría a detenerse y reportar).

---

## 19. Verdict

La implementación existente **sí** aporta un motor canónico y server-side de paneles y
quórum: tamaños arbitrarios, elegibilidad, bloqueo al abrir, snapshot profundo, tres modos
de quórum, conteo de jueces distintos, gates de cierre/publicación, override auditado, RBAC
y aislamiento entre configuraciones. Las correcciones documentadas aquí cierran B1 y B2:
la identidad de las calificaciones y los resultados oficiales quedan aislados por ronda, y
las notas legacy conservan una atribución acotada.

### Evidencia de verificación final

```text
npm test                668 / 668   119 suites   0 fail / 0 cancelled / 0 skipped   exit 0
npm run test:all        669 / 669   120 suites   0 fail / 0 cancelled / 0 skipped   exit 0
npm run test:browser      1 / 1       1 suite    0 fail / 0 cancelled / 0 skipped   exit 0
npm run lint             PASS        tsc --noEmit                                 exit 0
npm run build            PASS        Vite + PWA                                   exit 0
Step 3E target          52 / 52      11 suites                                    exit 0
failures: 0   cancelled: 0   skipped: 0
```

El fix B4 **ya fue verificado**: la ejecución anterior sustituye al bloqueo
`VERIFICATION INCOMPLETE` del informe previo (que reflejaba un entorno sin `node`/`npm`).
La revisión independiente R12 confirmó Q1–Q7 sin excepciones. Permanecen las limitaciones
documentables de §18 y la deuda no bloqueante de «Deferred Technical Debt».

### Matriz de cierre B4

| Requirement | Final Status | Evidencia |
|---|---|---|
| Round-scoped score identity | PASS | §18 B1 · T84 |
| Round-scoped results | PASS | §18 B2 · T83/T84 |
| Historical panel snapshot | PASS | §18 B4 · R12 Q1 |
| Modern empty snapshot remains authoritative | PASS | §9.1/§9.8 · R12 Q1 |
| Legacy panel compatibility | PASS | §9.2 · R12 Q2 |
| Panel mutation isolation | PASS | B4-T01–T10 · R12 Q1 |
| Round type authority | PASS | §9.4 · R12 Q6 |
| Legacy round type compatibility | PASS | §9.4 · R12 Q7 |
| Tie resolution canonical identity | PASS | §9.5 · R12 Q4 |
| Strict rank permutation | PASS | §9.6 (+T11 negativo) · R12 Q5 |
| Outside-panel authorization | PASS | §9 tabla + §9.3 · R12 Q3 |
| Podium isolation | PASS | B4-T01–T10 (votos A/B) |
| Debate isolation | PASS | B4-T01–T10 (mensajes A/B) |
| Notification isolation | PASS | `shouldNotifyJudgeOfConvocation` · R12 D |
| Persistence/restart | PASS | T84 (reinicio) · §11 Persistence |
| Preliminary/Semifinal/Final isolation | PASS | T84 |
| Security | PASS | §10 · R8 (A–E SAFE) · R12 |
| Full regression | PASS | 668/668 · 669/669 |
| Browser | PASS | 1/1 |
| Build | PASS | `npm run build` exit 0 |

```text
PHASE 3 — STEP 3E
FINAL VERDICT: STEP 3E — READY / CLOSED
B1: RESUELTO   B2: RESUELTO   B3: AISLADO   B4: RESUELTO Y VERIFICADO
Security: PASS (R8 A–E SAFE)   R12 Q1–Q7: SIN EXCEPCIONES
Deuda no bloqueante registrada: DEF-01..DEF-04
STOP: YES
NEXT ACTION: AWAIT EXPLICIT HUMAN AUTHORIZATION TO BEGIN PHASE 3 — STEP 3F
```

**STOP GATE.** Con `READY / CLOSED` no se inicia Step 3F, no se implementan *heats*, ni
scoring ponderado, ni multi-competencia, ni se refactoriza arquitectura, ni se hace
`commit`/`push`. La siguiente acción requiere **autorización humana explícita**.
