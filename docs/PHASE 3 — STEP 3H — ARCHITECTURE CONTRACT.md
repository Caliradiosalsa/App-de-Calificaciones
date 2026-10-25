# PHASE 3 — STEP 3H — ARCHITECTURE CONTRACT
## Integrity & Security Hardening

> **Documento de arquitectura. NO implementa nada.**
> Autoridad: `PHASE 3 — STEP 3H — DISCOVERY & PRECONDITION REPORT` + decisión del operador
> (`D-1: N-1 + N-2`; `D-4: priorizar el endurecimiento antes de cualquier capacidad nueva`).
> Base publicada: `34bd1e65d857a09db8f6196d33678d6569d53ddf`.
> Step 3E / 3F / 3G permanecen `READY / CLOSED`.

---

## 1. Scope

Step 3H es un pase de **endurecimiento de integridad y seguridad**. No añade capacidades de
negocio, no cambia matemática de puntuación y no toca la persistencia.

```text
N-1  `/api/state` entrega `scoreReviewRequests` SIN filtrar al juez
     → un juez recibe las solicitudes de revisión de OTROS jueces (motivo incluido).

N-2  `sanitizeRoundForRole` no elimina los campos de dispensa/publicación
     → un juez recibe `quorumOverridden`, `overrideReason`, `overrideByUserId`,
       `closedByUserId`, `publishedByUserId`.
```

Principio rector: **información mínima**. Se oculta exactamente el dato privilegiado; no se
recortan campos no relacionados ni se sustituyen por equivalentes que revelen lo mismo.

## 2. Non-scope

```text
heats / flights / tandas · scoring ponderado · multi-competencia · cutover SQLite real ·
migración/ensayo SQLite sobre datos reales · penalty_judge · roles nuevos · analítica ·
rediseño amplio de UI · rediseño de scoring · activar escala por rulesetVersionId ·
arrastre entre rondas · cualquier regla de competencia nueva.
```

N-3 **no** forma parte automática de este pase: se clasifica explícitamente en §7.

## 3. Preconditions

```text
P-01  HEAD == origin/main == 34bd1e6 · árbol limpio · rama main
P-02  server_db.json MD5 7ea3a9cd4e475ad9a17a9b0c6e80c4f0 (intacto)
P-03  Step 3E 52/52, Step 3F 180, Step 3G 58 casos + gates, en verde
P-04  Autorización humana explícita para implementar (posterior a este contrato)
P-05  Un único editor de `server.ts`
```

## 4. Existing guarantees (inmutables)

```text
3E  identidad de nota (roundId,dancerId,judgeId) · aislamiento por ronda · autoridad de panel
    (snapshot > panel de ronda > modalidad legacy) · snapshots de penalización · permutación
    estricta de puestos · auditoría append-only · 52/52
3F  7 estados · Round.version + expectedVersion (409) · finalidad · motor de cualificación
    Top-N + empate de corte (ambos avanzan) · ausente nunca clasifica · regla congelada ·
    reapertura con historial · corrección administrativa · schemaVersion 3 · 180 tests
3G  GATE-A (config de mesa oculta; membresía + `medalScope` derivado) · GATE-C · whitelist 26 ·
    V1→V2→V3 · JSON Source of Truth · adaptador SQLite fail-closed · AC-3G-01..23
```

## 5. N-1 analysis

```text
Flujo actual:
  appState.scoreReviewRequests  (única fuente; se escribe en POST /api/scores/review-requests)
        ↓
  getPublicState(role)          server.ts:941-982
     const { processedOperations, auditLog, ...cleanState } = appState;
     return { ...cleanState, rounds, roundSnapshots, categories, editions,
              qualifications:(admin), qualificationHistory:(admin), users(mapped) }
        ↑ `scoreReviewRequests` viaja DENTRO de `...cleanState`, sin ningún filtro.
        ↓
  GET /api/state                server.ts:1321-1323  → res.json(getPublicState(role))

Endpoint dedicado (correcto desde 3F):
  GET /api/scores/review-requests  server.ts:2515-2532
     judge  → filtered.filter(r => r.judgeId === userId)
     admin/superadmin → todas
     otro rol → 403
```

**Regla de autorización existente (la que hay que igualar):** un juez ve **solo** las
solicitudes cuyo `judgeId` es el suyo; admin/superadmin ven todas.

**Defecto:** `/api/state` contradice esa regla y anula el filtrado del endpoint dedicado.
Un juez autenticado obtiene `reason`, `status`, `resolutionNotes` y `resolvedByUserName` de
solicitudes ajenas.

**Consumidores reales (verificado):**
```text
ScoringSheet.tsx:1548 y :2214 → buscan por `scoreId` de SUS propias notas
  (`r.scoreId === existingScoreForDancer.id`) ⇒ filtrar a las propias NO rompe la UI del juez.
AdminPanel / RoundAdminPanel → paneles de mesa; el admin sigue recibiendo todas.
```

**Decisión de capa:** `getPublicState` (proyección). Es el único punto que sirve el estado
compartido y ya aplica el mismo patrón a `qualifications`/`qualificationHistory`/`users`.
El endpoint dedicado **se conserva** tal cual ⇒ defensa en profundidad sin duplicar semántica
(ambos aplican la misma regla, no dos reglas distintas).

## 6. N-2 analysis

```text
Campos escritos por el motor (judgePanelEngine.ts):
  closedByUserId   :2118, :2176
  quorumOverridden :2120
  overrideReason   :2121
  overrideByUserId :2122
  publishedByUserId:2266
  (se limpian en reopen: :2379-2381)

Serialización actual (server.ts:7451-7465) — `sanitizeRoundForRole` NO los elimina:
  delete qualifyingSlots, metadata, version, publicationHistory
  judgePanel: delete quorum, headJudgeId, authorizedPenaltyJudgeIds
  snapshot: sanitizeSnapshotForRole(...)
  + medalScope derivado
```

**Por qué son privilegiados:** `overrideReason` es el texto libre con el que la mesa justificó
una dispensa de quórum; `quorumOverridden` revela que la ronda se cerró sin quórum;
`*ByUserId` identifica a los operadores. Ninguno es necesario para calificar, votar ni
deliberar.

**Consumidores (verificado):** `grep` sobre `src/components` y `src/App.tsx` → **0 usos**.
La UI de mesa no los lee; el panel los obtiene del estado completo del admin si algún día los
necesita. Por tanto ocultarlos al juez **no rompe ningún flujo**.

**Campos que NO se tocan (deliberadamente):** `status`, `type`, `sequenceOrder`, `name`,
`rulesetVersionId`, `closedAt`, `publishedAt`, `judgePanel.assignedJudgeIds`, `snapshot`
(ya saneado), `medalScope`. `closedAt`/`publishedAt` son hechos de ciclo de vida visibles en
3F y no identifican operadores.

## 7. N-3 classification

```text
Hallazgo: POST /api/podium/tie-resolution (server.ts:3092-3106) llama a calculateRoundResults
SIN `additionalMedalists`; el camino canónico sí lo pasa desde el snapshot
(judgePanelEngine.ts:1537-1538). Con la config editada tras OPEN, el ámbito de premios del
endpoint puede diferir del congelado.

Criterios (§8 del encargo):
  1. ¿Viola la autoridad de la ronda congelada?  SÍ (usa config viva, no el snapshot).
  2. ¿Puede divergir el resultado oficial?       SÍ: un empate real dentro del ámbito
     congelado puede responderse "No se detecta ningún empate relevante" (409/400).
  3. ¿A quién afecta?                            A la mesa y al jurado (registro oficial).
  4. ¿Seguridad o correctitud?                   CORRECTITUD (no es fuga de información).
  5. ¿Requiere regla de negocio nueva?           NO: reutiliza D5 (congelado) y D3
     (ambos empatados avanzan). No introduce criterio de desempate.
  6. ¿Se corrige sin cambiar el desempate?       SÍ: pasar el valor congelado existente.
  7. ¿Encaja en el endurecimiento de 3H?         Parcialmente: comparte el eje "frontera de
     información de la ronda congelada", pero NO es una corrección de seguridad.
```

**Clasificación: `A — dentro de Step 3H` como WS-C, con alcance mínimo y sin regla nueva.**
Motivo: es la misma frontera (autoridad del snapshot) que 3H está endureciendo, el cambio es
de una línea de composición (pasar `additionalMedalists` resuelto), no crea semántica y evita
una divergencia de resultado oficial. **Alternativa registrada:** si el operador prefiere no
mezclar correctitud con seguridad, se difiere como `DEFERRED-3H-01` sin bloquear N-1/N-2.

## 8. Security model

```text
Roles de sesión: judge | admin | superadmin (sin cambios)
  judge          → sus propias review requests + round sin metadatos privilegiados
  admin          → todas las review requests + round completo (operación de mesa)
  superadmin     → idéntico a admin
Autoridad: `appState` sigue siendo la única fuente; el filtrado es de PROYECCIÓN.
Ningún campo se elimina del estado persistido ni de los endpoints de administración.
```

## 9. Information boundary

```text
Juez NO recibe:  scoreReviewRequests ajenas · quorumOverridden · overrideReason ·
                 overrideByUserId · closedByUserId · publishedByUserId
                 (y sigue sin recibir: additionalMedalists, quorum, qualifyingSlots,
                  qualificationRule, metadata, version, publicationHistory, headJudgeId,
                  authorizedPenaltyJudgeIds — GATE-A intacto)
Juez SÍ recibe:  sus propias review requests · status · type · membresía del panel ·
                 snapshot (rúbrica/escala/penalizaciones) · medalScope derivado
```

## 10. API impact

```text
GET /api/state                      CONTRACT CHANGE (filtrado por rol) — mismo sobre y forma
GET /api/scores/review-requests     SIN CAMBIOS (ya correcto)
GET /api/rounds, /api/rounds/:id    CONTRACT CHANGE (round sin 5 campos para el juez)
GET /api/rounds/:id/panel|quorum    403 juez (sin cambios)
Nuevos endpoints                    NINGUNO
Nuevos campos                       NINGUNO
```

## 11. Domain impact

**Ninguno.** No se añaden, renombran ni eliminan tipos. `Round` conserva los 5 campos en el
modelo; solo se omiten en la serialización al juez. No se tocan `medalScope`, `RoundSnapshot`
ni el dominio de cualificación.

## 12. UI impact

```text
Juez (ScoringSheet)      sin cambios: busca por `scoreId` propio (verificado :1548, :2214)
Mesa (AdminPanel/RoundAdmin) sin cambios: recibe el estado completo
Ningún componente lee los 5 campos ocultos (grep 0)
Nuevos diálogos/vistas    NINGUNO
```

## 13. Persistence impact

```text
schemaVersion        SE MANTIENE EN 3  (no se requiere 4)
whitelist (26)       SIN CAMBIOS
migración            NINGUNA
JSON SoT             intacto; `appState` sigue guardando los datos íntegros
server_db.json       no se toca (md5 7ea3a9cd…)
SQLite               sin cambios (proyección ya soporta ambos campos)
```

## 14. Audit impact

**Ninguno.** Estos son caminos de **lectura**; no se emiten ni retiran eventos. `auditLog`
sigue append-only y admin-only. No se registra "quién consultó" (fuera de alcance: no existe
infraestructura de auditoría de lecturas y crearla sería un cambio de modelo).

## 15. Concurrency impact

**Ninguno.** El filtrado ocurre en la proyección de respuesta; no participa en
`expectedVersion` ni en revisiones.

## 16. Backward compatibility

```text
· El sobre de /api/state no cambia; solo el contenido de `scoreReviewRequests` y de
  `rounds[].{5 campos}` para el juez.
· Un cliente de juez que dependiera de ver solicitudes ajenas sería un defecto, no un contrato.
· Admin/superadmin: payload idéntico al actual.
· API REST externa de administración: sin cambios.
```

## 17. Test strategy

```text
Unit (proyección):
  · getPublicState('judge') → scoreReviewRequests solo propias
  · getPublicState('admin'|'superadmin') → todas
  · sanitizeRoundForRole(juez) → sin los 5 campos; con membresía y medalScope
Integración/API:
  · juez A no ve la solicitud del juez B por /api/state
  · juez A SÍ ve la suya
  · admin ve todas
  · round serializado al juez sin los 5 campos; al admin con ellos
Seguridad (par positivo/negativo por cada restricción):
  · /api/state, /api/rounds, /api/rounds/:id, /api/rounds/:id/qualification
N-3 (si incluye):
  · empate dentro del ámbito congelado se detecta aunque la config viva difiera
  · sin config congelada se conserva el comportamiento actual
Regresión: 3E 52/52 · 3F 180 · 3G (58) · browser 2/2
```

## 18. Regression gates

```text
GATE-3E   step3e_judge_panel_and_quorum_engine.test.ts = 52/52
GATE-3F   las 25 suites de 3F (180 pruebas)
GATE-3G   step3g_* (10 archivos) + browser step3g_judge_client_not_broken = PASS
GATE-DATA server_db.json md5 7ea3a9cd… antes y después, en cada suite
GATE-A    step3g_judge_information_boundary.test.ts + step3g_judge_medal_scope.test.ts
GATE-C    qualification: frozen autoritativo, derived null
```

## 19. Acceptance criteria

```text
AC-3H-01  Un juez NO recibe por GET /api/state ninguna scoreReviewRequest cuyo judgeId ≠ su id.
AC-3H-02  Un juez SÍ recibe sus propias scoreReviewRequests (misma forma y campos).
AC-3H-03  Admin y superadmin siguen recibiendo TODAS las scoreReviewRequests.
AC-3H-04  El round serializado a un juez NO incluye quorumOverridden, overrideReason,
          overrideByUserId, closedByUserId ni publishedByUserId (en /api/state,
          /api/rounds y /api/rounds/:id).
AC-3H-05  Admin/superadmin conservan esos 5 campos en la serialización.
AC-3H-06  GATE-A intacto: el juez sigue sin additionalMedalists/quorum/qualifyingSlots/
          qualificationRule/metadata/version/publicationHistory/headJudgeId/
          authorizedPenaltyJudgeIds; conserva membresía, snapshot permitido y medalScope.
AC-3H-07  GATE-C intacto (frozen autoritativo; derived null cuando hay congelado).
AC-3H-08  Step 3E 52/52, Step 3F 180 y Step 3G en verde; browser 2/2.
AC-3H-09  server_db.json md5 sin cambios; sin schemaVersion 4; whitelist sin cambios.
AC-3H-10  La UI del juez (ScoringSheet) sigue mostrando el estado de sus propias solicitudes.
AC-3H-11  (si N-3 incluido) El endpoint de desempate usa el `additionalMedalists` congelado
          cuando existe snapshot y conserva el comportamiento actual si no existe.
          (Si N-3 se difiere, este AC pasa a DEFERRED-3H-01.)
```

## 20. ADRs

| ADR | Decisión |
|---|---|
| **ADR-3H-001** | El filtrado de `scoreReviewRequests` se hace en la **proyección** (`getPublicState`), aplicando la MISMA regla que el endpoint dedicado (juez → propias; mesa → todas). Se descarta mover el dato a otro sitio o duplicar la regla. |
| **ADR-3H-002** | Los 5 campos de dispensa/publicación se omiten en **`sanitizeRoundForRole`** para el juez, no se eliminan del modelo ni del estado. Se conservan para la mesa. |
| **ADR-3H-003** | **Defensa en profundidad sin duplicar política**: la proyección y el endpoint dedicado comparten la misma regla; no se crea una segunda semántica de visibilidad. |
| **ADR-3H-004** | **Sin cambio de esquema.** N-1/N-2 son de serialización; `schemaVersion` sigue en 3 y la whitelist no cambia (verificado: ambos campos ya existen y están whitelisted). |
| **ADR-3H-005** | N-3 se incluye como **WS-C** de alcance mínimo (pasar el `additionalMedalists` congelado al endpoint de desempate), sin introducir criterio de desempate nuevo. Alternativa `DEFERRED-3H-01` registrada. |

## 21. Risks

```text
R-3H-01  Filtrar de más y romper la UI del juez (mitigado: consume por scoreId propio).
R-3H-02  Ocultar un campo que la mesa sí necesita (mitigado: solo se omite para role=judge).
R-3H-03  Divergencia silenciosa entre /api/state y el endpoint dedicado (mitigado: misma regla).
R-3H-04  N-3 amplía el pase hacia correctitud; riesgo de mezclar ámbitos (mitigado: WS-C aislado,
         sin regla nueva, con test propio y posibilidad de diferirlo).
R-3H-05  Un cliente REST externo de juez que explotara la fuga (no documentado; la fuga es el defecto).
```

## 22. Deferred items

```text
DEFERRED-3H-01  N-3 (si el operador prefiere separarlo de este pase).
DEFERRED-3H-02  Auditoría de lecturas (quién consultó qué) — no existe infraestructura; fuera de alcance.
DEFERRED-3H-03  `GET /api/competitions` (lista) sin sanitizador — latente, sin campo oculto hoy (3G P2-3).
DEFERRED-3H-04  Deuda documental de 3G: token `负责` en ROADMAP:546, ausencia de bloque de cierre de
                3G en el ROADMAP, PROJECT_CONTEXT sin 3G, cabecera del informe 3G (ADR 001..015 vs 016),
                totales documentados 887/888 vs 906/908.
DEFERRED-3H-05  `_metadata.source_hash` borrado en el primer persist (3G N-4).
DEFERRED-3H-06  Heats, ponderado, multi-competencia, cutover SQLite, penalty_judge, analítica,
                rediseño de UI, escala por rulesetVersionId, arrastre entre rondas.
```

## 23. Implementation workstreams

```text
WS-A  N-1 — filtrado de scoreReviewRequests en getPublicState
      owner único: server.ts · tests: test/step3h_review_request_visibility.test.ts
WS-B  N-2 — omisión de los 5 campos en sanitizeRoundForRole
      owner único: server.ts · tests: test/step3h_round_privileged_fields.test.ts
WS-C  N-3 (recomendado) — pasar additionalMedalists congelado al endpoint de desempate
      owner único: server.ts · tests: test/step3h_frozen_tie_scope.test.ts
WS-D  Tests de seguridad con par positivo/negativo en /api/state y /api/rounds*
      owner: archivos de test de WS-A/WS-B
WS-E  Verificación de navegador solo si WS-A/WS-B alteran el render del juez
      (evaluado: no hay cambio de render; se ejecuta la suite existente)
WS-F  Documentación: informe de implementación 3H + registro en ROADMAP
      owner: docs/

ORDEN: WS-A → WS-B → (WS-C) → WS-D → WS-F
EDITOR ÚNICO de server.ts: un solo agente para WS-A, WS-B y WS-C.
```

## 24. Hard-stop conditions

```text
HS-01  Si filtrar scoreReviewRequests rompe la UI del juez → STOP y revisar la regla.
HS-02  Si algún campo oculto resulta operativamente necesario para el juez → STOP (decisión).
HS-03  Si N-3 exige cambiar el desempate o introducir criterio → STOP (regla de negocio).
HS-04  Si se requiere schemaVersion 4 o migración → STOP (este contrato no lo contempla).
HS-05  Si aparece otra fuga con el mismo origen y tamaño distinto → reportar, no ampliar en silencio.
HS-06  Si cualquier gate 3E/3F/3G falla → STOP.
```

## 25. Final architecture verdict

```text
READY FOR IMPLEMENTATION
```

N-1 y N-2 son deterministas (capa, regla, campos, consumidores verificados); N-3 está
clasificado explícitamente como WS-C recomendado con alternativa diferida; no hay regla de
negocio nueva, no hay ambigüedad de persistencia (schemaVersion 3), la frontera de seguridad es
explícita y los criterios de aceptación son testeables. Las garantías 3E/3F/3G se preservan por
construcción (solo cambia la proyección de lectura).

```text
STOP · sin implementación · sin commit · sin push · sin Step 3I
```
