# PHASE 3 — STEP 3I — ARCHITECTURE CONTRACT

**STEP 3I — TIE RESOLUTION INVALIDATION & RESULT INTEGRITY**

| Campo | Valor |
|---|---|
| Estado | `IMPLEMENTED` · verificación PASS · **cerrado en Git** (`87692645e59fc7c137e13904f8e527dbd43d04db`, `HEAD == origin/main`) |
| Baseline | `6dbb0c877a459fdf87f13bf6d85f2a07225ac3f7` (`feat(3h): complete integrity and security hardening`) |
| Rama | `main`, staging vacío, árbol de trabajo limpio; `HEAD == origin/main` en `87692645e59fc7c137e13904f8e527dbd43d04db` |
| `server_db.json` MD5 | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` (intacto; no es insumo ni producto de 3I) |
| Decisión humana | `OPTION 1` — F-01 (P1) + F-09; F-02 y F-04 subordinados |
| Implementación | **EJECUTADA** bajo HG-3I-01..06 (ratificados por el operador); cerrada en Git en `87692645e59fc7c137e13904f8e527dbd43d04db` |
| Alcance documental | Contrato 3I (este archivo) + `docs/PHASE 3 — STEP 3I — IMPLEMENTATION REPORT.md`; el resto de artefactos de 3I son código (inventario en el informe §4) |

---

## 1. Executive Summary

El sistema registra resoluciones humanas de empate (`tieResolutions`) y las trata como
autorización permanente. Nada las vincula al resultado sobre el que se deliberó, nada las
invalida cuando ese resultado cambia y el motor las aplica a los participantes que hoy
conservan esos identificadores. Consecuencia real: tras una corrección administrativa de
notas, una ronda puede publicarse con un empate nuevo sin deliberación, o con rangos viejos
sobrescribiendo los nuevos.

Step 3I introduce una **identidad material del resultado** (proyección canónica + firma
determinista), vincula cada resolución nueva a esa identidad, distingue los estados
`ACTIVE` / `SUPERSEDED` / `INVALIDATED` sin borrar historial, y coloca una **guarda de
finalización** que impide que una autorización obsoleta oficialice un resultado distinto.

Regla de negocio aprobada (B-2): *una resolución de empate es válida únicamente para la
versión exacta del resultado sobre la cual fue deliberada.*

No se introduce ninguna regla nueva de desempate, ningún criterio automático de decisión y
ningún cambio en la detección de empates. El sistema sigue sin elegir ganadores.

---

## 2. Baseline

```text
HEAD              6dbb0c877a459fdf87f13bf6d85f2a07225ac3f7
origin/main       6dbb0c877a459fdf87f13bf6d85f2a07225ac3f7
branch            main
staging           EMPTY
untracked         docs/PHASE 3 — STEP 3I — ARCHITECTURE CONTRACT.md  (este documento)
server_db.json    7ea3a9cd4e475ad9a17a9b0c6e80c4f0
```

> **Instantánea de apertura de 3I (histórico, no reescribir).** El estado vigente tras el cierre
> Git está en §39 y en §41 del informe de implementación. Este bloque se conserva como evidencia
> del punto de partida.

Steps cerrados: 3A–3D, 3E (52/52), 3F (180), 3G (58), 3H (7).
Suite documentada al cierre 3H: `npm test` 913/913 · `test:all` 915/915 · browser 2/2.

El MD5 anterior es un dato de verificación puntual del operador al abrir 3I. **No** es
fixture, ni aserción, ni criterio de aceptación de la suite de 3I (AC-3I-12).

Documentos normativos vigentes: contratos 3E/3F/3G/3H y sus informes. `docs/ROADMAP.md:46-71`
y `docs/PROJECT_CONTEXT.md` ya registran el cierre y la semántica de 3I; **este** contrato sigue
siendo la autoridad de diseño. La Discovery 3I no está versionada en el repositorio (no existe
informe de Discovery de ninguna etapa en el árbol): su resultado vive como prosa en §3, §4, §5 y
§33 de este documento, y la decisión de alcance es humana y está registrada en el encabezado y en
§37.

---

## 3. Problem Statement

F-01 (P1, reproducido en Discovery 3I) es un defecto de **integridad competitiva**, no de
autorización. Tiene tres componentes independientes que se refuerzan:

1. **Requisito de deliberación basado en existencia.** `evaluateRoundDeliberationRequirement`
   considera resuelto el empate si hay *cualquier* registro con `resolvedRanking` no vacío.
   No compara participantes, puestos, versión ni resultado.
2. **Finalización sin re-verificación.** `finalizeRound` comprueba versión de ronda, estado
   `closed`, quórum y nada más. No vuelve a evaluar empates ni coherencia de la resolución.
3. **Aplicación ciega de rangos.** `calculateRoundResults` construye un `Map` con
   `resolvedRanking` y lo aplica a los participantes que hoy llevan esos IDs, sin comprobar
   que sigan formando el mismo empate.

Reproducción mínima (3 pasos):

```text
1. Ronda final cerrada con empate A,B en puestos 1–2 + resolución humana (A→1, B→2).
2. PUT /api/scores/:id (corrección administrativa, sin guarda de estado de ronda)
   → el resultado material pasa a empate A,C en puestos 1–2.
3. finalizeRound → publica; el motor aplica A→1, B→2 sobre un empate A,C.
```

El paso 2 es posible porque la corrección administrativa solo exige motivo, no estado
mutable; el paso 3 es posible porque nadie compara la resolución con el resultado vigente.

---

## 4. F-01 Evidence

> **Nota de lectura.** La tabla E1–E14 y las referencias `archivo:línea` de las §§10, 15, 20, 21,
> 23, 25, 26 y 28.1 describen el estado **BASELINE** (pre-3I, `6dbb0c8`) en el que se detectó el
> defecto. Tras la implementación, esas mismas líneas apuntan a otro código. No se reescriben:
> son la evidencia histórica del defecto. Las ubicaciones vigentes están en §39 y en el informe de
> implementación.

| # | Evidencia | Archivo:línea | Qué prueba |
|---|---|---|---|
| E1 | `resolved` = existencia de `resolvedRanking` con longitud > 0 | `src/services/judgePanelEngine.ts:1951-1956` | La validez no depende del resultado |
| E2 | `required = hasDebateTies && !resolved && !grandfathered` | `src/services/judgePanelEngine.ts:1960-1965` | Basta un registro histórico para saltar la deliberación |
| E3 | `closeRound` solo consulta ese predicado | `src/services/judgePanelEngine.ts:2081-2102` | El cierre no re-valida la resolución |
| E4 | `finalizeRound`: versión → idempotencia → estado → quórum → publicar | `src/services/judgePanelEngine.ts:2229-2294` | No existe comprobación de empates |
| E5 | `resolvedRankMap` construido y aplicado sin condición | `src/utils/roundResults.ts:321-333, 347-352` | Rangos viejos se aplican a IDs actuales |
| E6 | `applyTieResolution: true` incondicional | `src/services/judgePanelEngine.ts:1533-1536` | El camino canónico siempre aplica la resolución |
| E7 | Banner de empate oculto si existe resolución | `src/components/PodiumView.tsx:811` | La UI no permite detectar un empate nuevo |
| E8 | Corrección administrativa sin guarda de estado | `server.ts:3357` (`PUT /api/scores/:id`) | Un cambio material es posible tras el cierre |
| E9 | Borrado de nota sí bloqueado en `closed`/`published` | `server.ts:3920-3943` | El sistema ya reconoce el concepto de finalidad, pero solo al borrar |
| E10 | Resolución guardada como objeto único por ronda, sin estado | `server.ts:3221-3232` | No hay modelo de invalidación |

Escrituras de versión de ronda: `bumpRoundVersion` se invoca en transiciones de estado y en
mutaciones administrativas de la ronda — metadatos, panel y quórum
(`judgePanelEngine.ts:390-394`; llamadas en `456, 1097, 1247, 1291, 1332`). **Ninguna
escritura, corrección ni borrado de nota incrementa `Round.version`.** Ésa es la razón por la
que `Round.version` no puede ser por sí sola la autoridad de validez de la resolución; y
también la razón por la que la versión **no** puede formar parte de la firma material: el
propio flujo normal (resolver → `exitDeliberation` → cerrar → finalizar) la incrementa dos
veces y toda resolución legítima nacería obsoleta.

---

## 5. F-09 Evidence

| # | Evidencia | Archivo:línea | Qué prueba |
|---|---|---|---|
| E11 | `isLegacyDefaultRound` = id sintético + `legacyRoundKey` + `ruleset-legacy-v1` | `src/services/roundScope.ts:59-67` | El predicado no mira estado ni snapshot |
| E12 | `grandfathered = isLegacyDefaultRound(...)` sin más condición | `src/services/judgePanelEngine.ts:1958` | Abrir una ronda legacy no retira el indulto |
| E13 | `openRound` captura snapshot en `round.snapshot` y `state.roundSnapshots[id]`; `computeRoundCanonicalResults` lo prefiere | `judgePanelEngine.ts:1443-1451, 1507-1517` | Existe una señal fiable de "ronda abierta bajo ciclo moderno" |
| E14 | **`reopenRound` NO captura snapshot**: solo `openRound` lo hace, y `openRound` rechaza estados no iniciales | `judgePanelEngine.ts:1375, 1443-1451, 2299-2408` | "Sin snapshot" no basta por sí solo: una legacy reabierta seguiría sin snapshot |
| E14 | El indulto existe para cierres retroactivos de datos heredados | `judgePanelEngine.ts:1937-1943` | El propósito original no era eximir deliberaciones futuras |

Consecuencia: cualquier empate **nuevo** dentro de una ronda legacy abierta se cierra sin
deliberación. F-09 se corrige con un predicado verificable (§19), no con una regla nueva.

---

## 6. Scope

Incluido:

```text
W1  Identidad material del resultado + modelo de estado/historial de la resolución
W2  Guarda de finalización, requisito de deliberación y aplicación condicionada de rangos
W3  F-02 — exportación/preview administrativa con autoridad congelada  (subordinado)
W4  F-04 — POST /api/admin/reset coherente y auditado                  (subordinado)
W5  Contrato de documentación y cierre
```

W1 y W2 son el objetivo. W3 y W4 son separables: si el operador los retira, F-01 sigue
completo y verificable.

## 7. Non-Scope

```text
heats · weighted scoring · multi-competition · penalty_judge · analytics
SQLite production cutover · rediseño de UI · escala por ruleset · carryover
3I-B-03 scaleMin · 3I-B-04 maxQualifiers visible al juez · 3I-B-05 ocho reglas oficiales
3I-D-01 round_version_conflict → currentRound
3I-F-03 · 3I-F-05 · 3I-F-06 · 3I-F-07 · 3I-F-08 · 3I-F-10
```

> Los `3I-F-xx` / `3I-B-xx` / `3I-D-xx` de este documento son hallazgos de la Discovery 3I. **No**
> son los `F-xx` de Fase 2B/2D (`server.ts`, `src/services/api.ts`) ni los `F-xx` de caso de
> prueba de borrado (`test/score_delete_finality_closed_published.test.ts`). Ver "Registro de
> identificadores" en `docs/ROADMAP.md`.

Ninguno se resuelve silenciosamente ni se convierte en requisito implícito de 3I.

---

## 8. Approved Business Rule B-2

Texto aprobado (fuente de autoridad de este contrato):

> Una resolución de empate es válida únicamente para la versión exacta del
> resultado/ronda sobre la cual fue deliberada. Si una corrección, reapertura o
> modificación autorizada cambia cualquier dato material que pueda alterar ranking,
> empate, participantes empatados, posiciones, qualification, medal scope o resultado
> oficial, la resolución anterior queda `INVALID`/`SUPERSEDED` y no puede reutilizarse
> para finalizar/publicar. Cuando vuelva a existir un empate que requiera deliberación,
> se exige una nueva deliberación humana.

Codificación de la regla en este contrato:

- La validez se decide comparando **proyección material** (§13) contra la firma guardada.
- "Cambio material" se define operacionalmente en §13; no se infiere de intención ni de
  autoría del cambio.
- La invalidación nunca destruye el registro (§15).
- Reabrir retira la autorización activa siempre (§16), aunque el cambio posterior sea nulo.

No se introduce ninguna regla sobre *cómo* deliberan los jueces ni *qué* criterio usan.

---

## 9. Terminology

| Término | Definición en este contrato |
|---|---|
| **Resolución** | `TieResolutionRecord` registrado por un juez del panel en `tieResolutions[clave]` |
| **Proyección material** | Vista canónica y mínima del resultado que puede afectar premios o deliberación (§13) |
| **Firma del resultado** | Serialización determinista de la proyección material (`resultSignature`, string) |
| **Binding** | Vínculo guardado en la resolución: firma + `roundVersion` + `snapshotRef` + tie set |
| **ACTIVE** | Registro vigente y vinculado al resultado actual |
| **SUPERSEDED** | Registro sustituido por otro más reciente o superado por reapertura; histórico válido como evidencia, no como autorización |
| **INVALIDATED** | Registro que ya no corresponde al resultado; nunca autoriza |
| **STALE** | Estado *derivado* de un registro `ACTIVE` cuya firma ya no coincide con el resultado vigente, aún no materializado |
| **Legacy unbound** | Registro sin binding (anterior a 3I): autoriza solo por igualdad de tie set (§19) |
| **Tie set** | Conjunto de grupos `{participantIds, ranks, scope}` con `requiresDebateNotification` |
| **Empate de debate** | Empate cuyo `requiresDebateNotification` es `true` según `detectTies` |
| **Guarda de finalización** | Verificación previa a publicar que rechaza autorizaciones obsoletas (§18) |

---

## 10. Current Architecture

```text
scores ──┐
snapshot ─┼─► computeRoundCanonicalResults ─► calculateRoundResults ─► detectTies
panel ────┘            │                              │
                       │                              └─► resolvedRankMap (ciego)
                       └─ tieResolution: tieResolutions[round.id] || [cat_mod]

tieResolutions[clave] = { method, participatingJudgeIds, resolvedRanking,
                          justificationNotes, resolvedAt, recordedByUserId,
                          roundId?, supersedesResolvedAt? }        ← sin estado

closeRound    ─► evaluateRoundDeliberationRequirement (existencia) ─► publi/409
finalizeRound ─► espera → estado → quórum → published → freezeRoundQualification
reopenRound   ─► publicationHistory.push → scoring → quorumOverridden=false
```

Propiedades observadas y preservadas:

- `calculateRoundResults` es la única autoridad de ranking (`judgePanelEngine.ts:1501-1505`).
- El panel y el ámbito de premios efectivos salen del snapshot (3E / 3H-ADR-005).
- La cualificación se congela al publicar y su historial es append-only (3F).
- La escritura de la resolución valida pertenencia al panel, tipo de ronda final y
  permutación exacta de puestos contra el empate detectado (`server.ts:3065-3193`).

El defecto no está en esas validaciones: está en que se ejecutan **una sola vez**, en el
momento de escribir, y nunca se vuelven a comprobar.

---

## 11. Tie Resolution Lifecycle

```text
                         ┌─────────────────────────┐
   (empate detectado) ──►│  deliberación humana    │
                         └───────────┬─────────────┘
                                     │ POST /api/podium/tie-resolution
                                     ▼
                          ┌──────────────────────┐
                          │ ACTIVE (binding)     │
                          └────┬────────────┬────┘
        nueva resolución       │            │  reapertura (§16)      cambio material + rechazo de guarda
        para la misma ronda    │            │                        (§18)
                 ┌─────────────┘            │                              │
                 ▼                          ▼                              ▼
        ┌────────────────┐        ┌──────────────────┐          ┌──────────────────┐
        │ SUPERSEDED     │        │ SUPERSEDED       │          │ INVALIDATED      │
        │ (histórico)    │        │ round_reopened   │          │ (motivo material)│
        └────────────────┘        └──────────────────┘          └──────────────────┘
                 │                          │                              │
                 └──────────► nueva deliberación ◄──────────────────────────┘
```

Un cambio material **no escribe** nada por sí mismo: sólo el rechazo de la guarda materializa
`INVALIDATED` (§14). La reapertura sí escribe: es una decisión administrativa formal.

Reglas del ciclo:

1. Solo un `judge` del panel asignado registra resoluciones (sin cambios).
2. Registrar una resolución nueva sobre una existente exige `expectedResolvedAt` (ya
   implementado, `server.ts:3199-3219`) y mueve la anterior a `SUPERSEDED`.
3. `SUPERSEDED` e `INVALIDATED` son terminales: no vuelven a `ACTIVE` y **no se convierten
   entre sí**. Reactivar sería reescribir una decisión humana, y no existe ni existirá
   endpoint para ello.
4. Un registro `ACTIVE` puede volverse `STALE` de forma derivada sin que nadie escriba: la
   validez es una función del resultado, no un campo que el cliente controle.

---

## 12. Version Authority

**Decisión: la autoridad de validez es la firma de la proyección material (`resultSignature`),
no `Round.version`.**

Justificación (evidencia E1–E10): `Round.version` cuenta mutaciones de ciclo de vida y
**no** se incrementa al escribir, corregir o borrar notas. Si se usara como única autoridad:

- una corrección de nota no invalidaría nada (falso negativo: el bug persiste);
- o habría que incrementarla en cada escritura de nota, lo que produciría `409` espurios
  entre jueces que califican en paralelo y un administrador que edita el panel.

`Round.version` conserva **exactamente** su función actual (token de concurrencia de la
ronda y `expectedVersion`, Step 3F). No se crea un segundo sistema de versionado: la firma
no es un contador, no se compara para concurrencia, no se expone como token y no puede
provocar `409` por carrera.

Componentes del binding (semántica obligatoria; nombres definitivos en W1):

| Componente | Origen | Función |
|---|---|---|
| `resultSignature` | derivado (§13) | Igualdad material resultado ↔ deliberación. **Única autoridad de validez** |
| `roundVersion` | `Round.version` | Metadato de trazabilidad. **No entra en la firma y no se compara** (el flujo normal resolver → `exitDeliberation` → cerrar → finalizar lo incrementa dos veces) |
| `snapshotRef` | `${round.id}@${snapshot.capturedAt}` (convención de 3F) | Identidad de la configuración congelada; **sí** forma parte de la firma |
| `tieSet` | `detectTies(...)` sin resolución aplicada | Sujeto deliberado; **sí** forma parte de la firma |

La regla que la arquitectura debe impedir y ahora impide:

```text
resolución de la versión N  +  finalización del resultado N+1 (materialmente distinto)
= rechazo determinista
```

---

## 13. Material Change Definition

**Proyección material** de una ronda (universo cerrado; nada fuera de esta lista puede
invalidar):

```text
{
  roundId,
  snapshotRef,                 // o null si no hay snapshot
  roundType,                   // tipo efectivo de ronda
  lastAwardedRank,             // 3 + additionalMedalists CONGELADO
  awarded: [ { participantId, rank, tied, didNotShow } ]      // rank 1..lastAwardedRank
  debateTieGroups: [ { participantIds[], ranks[], tiedScore, scope } ]
  qualificationCut: {          // obligatorio; cubre B-2 "qualification"
    slots,                     // cupos aplicados (o null si no aplica)
    qualifiedParticipantIds[],
    tieAtCut,                  // true si el corte cae dentro de un empate
    assignmentRanks[]          // { participantId, rank } hasta max(slots, lastAwardedRank)
  }
}
```

Sin `roundVersion` (ADR-3I-009): la versión de ronda se incrementa en el propio flujo que
autoriza la resolución, así que incluirla haría que toda resolución legítima naciera
obsoleta. Se guarda en el binding como metadato, nunca se compara.

`awarded` cubre el podio y los reconocimientos; `qualificationCut` cubre el corte de avance
cuando `qualifyingSlots > lastAwardedRank`. Sin el segundo, una permuta entre los puestos 5 y
6 con 6 cupos cambiaría la clasificación oficial sin alterar la firma — B-2 enumera
`qualification` como material.

Procedencia fijada (evita firmas que cambian sin cambios de datos):
`snapshot.qualificationRule` → `snapshot.qualifyingSlots` → `round.qualifyingSlots` → sin
corte. Es la misma precedencia que usa `qualificationEngine`.

`resultSignature` = serialización canónica determinista de esa proyección (claves y arrays
ordenados; sin timestamps variables, sin textos, sin IDs aleatorios; `snapshotRef` es estable
porque deriva de `capturedAt`, que no cambia). Se guarda el string canónico, no un hash:
permite diagnosticar la diferencia exacta en la auditoría y no añade dependencias.

La proyección se calcula **siempre sobre el resultado matemático**, sin aplicar ninguna
resolución (invariante de §18.1). Describe el insumo que el jurado vio antes de decidir, no
la salida que produjo su decisión; usar la salida haría la comparación circular y siempre
verdadera. El conjunto de clasificados es invariante a la resolución porque la regla de corte
es `cut_line_tie_expansion` (todos los empatados avanzan), así que la firma no depende del
orden humano.

### 13.1 Cambios materiales (dejan la resolución sin validez)

**No escriben estado.** Un cambio material no marca nada por sí mismo: hace que la firma
vigente difiera de la guardada. El estado se materializa solo en los tres puntos durables de
§14.

| Categoría | Cambio | Motivo registrado |
|---|---|---|
| Scoring | nota creada/corregida/borrada que altera `awarded`, `debateTieGroups` o `qualificationCut` | `score_corrected` |
| Scoring | penalización aplicada/corregida con el mismo efecto | `score_corrected` |
| Participantes | inclusión/exclusión/ausencia oficial que altera `awarded` o `qualificationCut` | `result_changed` |
| Configuración congelada | `additionalMedalists` congelado distinto → `lastAwardedRank` distinto | `medal_scope_changed` |
| Configuración congelada | corte de clasificación distinto (`qualifiedParticipantIds`/`tieAtCut`) | `qualification_changed` |
| Configuración congelada | snapshot distinto (`snapshotRef`) | `round_reopened` |
| Ronda | reapertura (siempre; §16) | `round_reopened` |

### 13.2 Cambios NO materiales (no invalidan)

- Textos: `justificationNotes`, notas libres, mensajes de debate, motivos de auditoría.
- Operación: descartes de alertas, `scoreReviewRequests` (su estado), presencia de jueces.
- Timestamps, `resolvedAt`, `recordedByUserId`, `version` global del estado.
- Notas o penalizaciones de participantes cuyo puesto queda **fuera** de `awarded` y que no
  forman ni cruzan un empate de debate: no pueden alterar premios ni el sujeto deliberado.
- Cambios de configuración **viva** posteriores a la apertura: el snapshot manda (3E/3H);
  si el snapshot no cambia, la proyección no cambia.

Esta cota es deliberada: cubre todo lo que B-2 enumera (ranking premiado, empate,
participantes empatados, posiciones, qualification, medal scope, resultado oficial) y no
introduce fricción operativa por metadatos irrelevantes. Queda fuera, por imposibilidad de
afectar el resultado oficial: cualquier cambio en puestos posteriores a
`max(lastAwardedRank, slots)` que no toque un empate de debate.

---

## 14. Invalidation Semantics

Estados persistidos (`status`): `'active' | 'superseded' | 'invalidated'`.
Estado derivado (no persistido): `stale`.

| Estado | Persistido | Autoriza finalizar | Se calcula |
|---|---|---|---|
| `active` + firma coincide | sí | **sí** | — |
| `active` + firma distinta | sí | **no** | `stale` (derivado en lectura) |
| `superseded` | sí | no | — |
| `invalidated` | sí | no | — |
| legacy unbound válido (§19) | no (sin `status` ni binding; se lee como activo) | **sí**, por igualdad de tie set | — |

`SUPERSEDED` e `INVALIDATED` son **terminales**: ninguna transición los convierte entre sí.
Si un registro ya está `SUPERSEDED`, la guarda rechaza con motivo `superseded` **sin**
reescribir su estado (reescribirlo destruiría la razón por la que fue superado). `INVALIDATED`
solo se aplica a un registro `ACTIVE`/`STALE` o a un legacy unbound que no coincide.

**Una sola autoridad:** la comparación de firmas. El `status` persistido no sustituye a la
comparación; la registra cuando ya hubo una decisión durable.

Transiciones durables (los únicos tres puntos que escriben estado):

```text
1. Registrar una resolución nueva  → anterior ACTIVE ⇒ SUPERSEDED (+ historial + auditoría)
2. reopenRound                     → ACTIVE ⇒ SUPERSEDED (motivo round_reopened + auditoría)
3. Rechazo de la guarda al finalizar → ACTIVE/STALE ⇒ INVALIDATED (motivo + auditoría + persist)
```

Fuera de esos tres puntos, un `ACTIVE` con firma desactualizada se reporta como `stale` en
lectura y **no** se escribe: así una corrección de nota no necesita tocar cada ruta de
escritura de notas (la clase de defecto que 3H corrigió: depender de que *todos* los
escritores recuerden hacer algo).

---

## 15. Supersession / History

Modelo: **historial anidado append-only dentro del registro vigente**.

```text
tieResolutions[clave] = {
  ...campos actuales...,                       // compatibilidad total (3E)
  status: 'active',
  resultBinding?: { resultSignature, roundVersion, snapshotRef, tieSet },
  supersedesResolvedAt?,                        // ya existente
  history?: TieResolutionRecord[]               // todos los anteriores, del más viejo al más nuevo
}
```

Reglas:

- `history` **nunca** pierde entradas. Cada elemento conserva su propio `status` final.
- **Supersesión por reemplazo** (llega una resolución nueva): el registro saliente se copia
  íntegro a `history` con `status: 'superseded'` y `supersededByResolvedAt`. Si el saliente
  ya estaba `INVALIDATED`, **conserva** `invalidated` (el motivo de su caída no se reescribe).
- **Supersesión por reapertura** (§16): no hay reemplazo todavía, así que el registro
  **permanece como registro vigente** con `status: 'superseded'`,
  `invalidatedReason: 'round_reopened'` y sin `supersededByResolvedAt`. Sólo entra a
  `history` cuando llegue una resolución nueva que lo desplace. Un registro nunca se copia a
  su propio `history`.
- `invalidated` también se conserva (en `history` si ya fue reemplazado, o en el registro
  vigente si es el actual).
- Ningún endpoint borra resoluciones. No existe operación de purga.

**Alternativa rechazada (ADR-3I-004):** una colección superior `tieResolutionHistory`.
Implicaría una clave nueva de estado de nivel superior, con impacto en la whitelist de
persistencia (`src/server/sqliteSchema.ts:153-180`, 26 claves), la proyección SQLite y la
validación de importación. El historial anidado no requiere ninguna de esas modificaciones
(la validación de `tieResolutions` solo exige que el registro sea un objeto no-array,
`sqliteSchema.ts:1061-1066`).

**Composición del historial (una sola forma válida):** cada supersesión aplana la entrada
saliente. `history` es siempre una lista plana y cronológica (más viejo → más nuevo) de
registros terminales, **sin historiales anidados dentro de historiales**. Un registro que
entra a `history` conserva su propio `history` vacío o ausente. Así "dos resoluciones
sucesivas" produce exactamente dos entradas.

---

## 16. Reopen Semantics

`reopenRound` (`judgePanelEngine.ts:2299-2400`) no cambia en su contrato de 3F: exige
`superadmin`, motivo ≥ 10 caracteres, conserva `closedAt`/`publishedAt` en
`publicationHistory` y resetea `quorumOverridden`.

Añadido en 3I:

1. Si la ronda tiene una resolución `ACTIVE`, pasa a `SUPERSEDED` con motivo
   `round_reopened` y se audita (`tie_resolution_superseded`). Permanece como registro
   vigente hasta que una resolución nueva la desplace a `history` (§15).
2. Se conservan explícitamente: resultado publicado anterior, `publicationHistory`,
   cualificación congelada, su historial, la resolución y su historial.
3. La reapertura **siempre** retira la autorización, aunque después no cambie ningún dato.

Justificación de la estrictez (ADR-3I-005): reabrir retira un resultado oficial. Reutilizar
la deliberación que lo produjo para volver a oficializar convierte la reapertura en un
blanco de "lavado" (reabrir → no cambiar nada → republicar con la resolución vieja). El
coste es una nueva deliberación, que es exactamente lo que B-2 exige.

Nota de implementación con consecuencia arquitectónica (E14): `reopenRound` **no** captura
snapshot y `openRound` rechaza estados no iniciales, así que una ronda reabierta puede quedar
`scoring` sin snapshot. Por eso el indulto legacy de §19 no puede depender solo de la
ausencia de snapshot: exige además que la ronda no tenga historial de publicaciones.

---

## 17. Deliberation Requirement

Nueva firma conceptual de `evaluateRoundDeliberationRequirement`:

```text
{
  required: boolean,
  hasDebateTies: boolean,
  resolutionRecorded: boolean,
  resolutionStatus: 'none'|'active'|'stale'|'superseded'|'invalidated'|'legacy_valid'|'legacy_stale',
  resolutionValid: boolean,
  grandfathered: boolean
}
```

- `required = hasDebateTies && !resolutionValid && !grandfathered`
- `resolutionValid` se calcula con la evaluación de validez de §14 (misma función que usa
  la guarda de §18).
- `grandfathered` pasa a exigir ausencia de snapshot **y** ausencia de historial de
  publicaciones (§19).

Consumidores obligados a usar la nueva semántica: `closeRound` (`judgePanelEngine.ts:2081`),
la proyección pública de la ronda y `PodiumView` (banner + formulario).

`closeRound` conserva su escape: `forceClose` + motivo ≥ 10 caracteres por admin/superadmin,
con auditoría `round_deliberation_overridden`. El escape mantiene **exactamente** su alcance
3F: 3I no lo amplía ni lo retira. La guarda de §18 no juzga empates sin resolución; solo
impide que una autorización **obsoleta** oficialice un resultado distinto.

---

## 18. Finalization Guard

Punto de inserción: dentro de `finalizeRound`, **después** de `assertRoundVersion`, de la
vía idempotente de `published` y del gate de estado `closed`; **antes** del quórum,
de `setRoundStatus('published')` y de `freezeRoundQualification`
(`judgePanelEngine.ts:2229-2275`).

Pseudocódigo normativo:

```text
projection  = materialProjection(round, state)          // SIN aplicar resolución
hasTies     = projection.debateTieGroups.length > 0
validity    = evaluateTieResolutionValidity(round, state, projection)

si hasTies && validity.recorded && !validity.valid:
      si validity.status in ('active','stale','legacy_valid','legacy_stale'):
            markInvalidated(reason derivado)   // ACTIVE/STALE/legacy ⇒ INVALIDATED (§14)
      si validity.status == 'superseded':
            /* terminal: NO se reescribe su estado */
      appendAudit('tie_resolution_invalidated' | 'tie_resolution_superseded', ...)
      throw RoundDeliberationRequiredError({ reason, roundId, roundVersion,
                                             resolutionStatus })   // 409

si hasTies && !validity.recorded:
      continue          // alcance 3F intacto: indulto legacy o dispensa ya auditada

continue
```

`reason` (discriminador del 409) se deriva con orden fijo, primera regla que coincida:

```text
1. status === 'superseded'                       → reason = 'superseded'    (terminal)
2. registro sin binding (legacy) y no coincide   → reason = 'legacy_mismatch'
3. lastAwardedRank distinto                      → reason = 'medal_scope_changed'
4. qualificationCut distinto                     → reason = 'qualification_changed'
5. participantes de debateTieGroups o de awarded → reason = 'result_changed'
   distintos
6. mismos participantes, ranks de awarded        → reason = 'score_corrected'
   distintos
7. snapshotRef distinto                          → reason = 'round_reopened'
```

La regla 7 es deliberadamente la última y hoy es casi inalcanzable: `reopenRound` **no**
captura snapshot (E14), así que una reapertura no se detecta por `snapshotRef` sino por el
estado persistido `superseded` que ella misma escribe (§16). Sólo una nueva apertura que
reemplace la configuración congelada cambiaría la firma por esta vía.

`resolutionStatus` viaja como campo aparte; **no** se reutiliza `reason` para dos
significados (ADR-3I-011).

**Capa y persistencia (corrección obligatoria de arquitectura):** el motor
(`judgePanelEngine`) es puro y no tiene I/O. La guarda **muta estado en memoria** y escribe
auditoría; la persistencia ocurre en la capa HTTP, en la rama
`round_deliberation_required` de `respondWithRoundError` (`server.ts:6893-6930`), igual que
ya hace `round_version_conflict` (`server.ts:6897-6901`). Sin ese `persist`, el estado
`INVALIDATED` y su auditoría se perderían al reiniciar.

Propiedades exigidas:

- **Nunca** muta el resultado antes de decidir: no hay `setRoundStatus`, no hay
  `freezeRoundQualification`, no hay `bumpVersion` global en la rama de rechazo (solo
  auditoría, como `version_conflict`).
- Es **determinista**: mismos datos ⇒ mismo veredicto y mismo motivo.
- **No** añade un criterio de desempate ni elige un ganador.
- Si la resolución es válida, la finalización no cambia respecto de 3F.
- Si no hay resolución registrada, **no se añade ninguna restricción**: la dispensa
  administrativa ya auditada sigue publicando como en 3F. Cerrar y publicar sin deliberar en
  ese escenario es una decisión de 3F (ADR-3F-010), no un hueco que 3I tape por su cuenta.

### 18.1 Aplicación condicionada de rangos

`calculateRoundResults` no puede seguir aplicando `resolvedRanking` sin condiciones
(E5/E6). Contrato:

- `computeRoundCanonicalResults` pasa `tieResolution` **solo** si la resolución es válida.
- Además, la aplicación descarta entradas cuyo `participantId` no pertenezca al tie set
  vigente y cuyo `assignedRank` no pertenezca a los puestos de ese grupo (defensa en
  profundidad contra "A,B en 4" aplicado a "A,C").
- Sin resolución válida, el resultado es el matemático (`isTied: true`); el sistema no
  inventa un orden.

**Invariante anti-recursión (obligatoria, forma implementada):**

```text
materialProjection(round, state)      → llama calculateRoundResults DIRECTAMENTE
                                         con options.applyTieResolution = false
                                       → NO llama a computeRoundCanonicalResults
                                       → NO llama a evaluateTieResolutionValidity

evaluateTieResolutionValidity({record, projection, publicationHistory})
                                      → recibe la proyección ya calculada
                                      → nunca construye proyecciones

computeRoundCanonicalResults(round, state)
                                      → SIN objeto de opciones: no existe
                                        opts.applyResolution
                                      → consulta evaluateTieResolutionValidity UNA vez,
                                        ANTES de calcular el ranking
                                      → aplica la resolución SÓLO si validity.valid === true
```

**Desviación documentada y ratificada (HG-3I-06):** el camino de resultados canónicos **puede**
consultar `evaluateTieResolutionValidity`; lo que **no** puede es volver a consultarlo desde dentro
de la proyección material. Es decir: el evaluador de validez es admisible *aguas arriba* de la
proyección, nunca *dentro* de ella. La forma estricta descrita en la primera redacción de este
apartado (`opts.applyResolution`, con `computeRoundCanonicalResults` prohibido llamar al
evaluador) **no se implementó y no se exige**: el código publicado no expone ese parámetro
(`grep -rn "applyResolution" src/ server.ts test/` → 0 coincidencias). El predicado que sí
gobierna la aplicación es la **validez** (`if (validity.valid) tieResolution = storedRecord`), y su
efecto observable es el mismo que exige el contrato: sin resolución válida, el resultado es el
matemático (`isTied: true`) y el sistema no inventa un orden.

> **No reintroducir `opts.applyResolution`.** Añadirlo reabriría el defecto F-01 (aplicación
> ciega de una resolución obsoleta) y rompería la suite de 3I.

La firma que se guarda al registrar y la que se compara al finalizar **deben** venir de la
misma función (`materialProjection`), o la comparación no significa nada.

---

## 19. Legacy Compatibility

Tres casos, todos sin pérdida de datos:

**L1 — Ronda heredada cerrada/publicada antes de 3I.** Se conserva su
`grandfathered` para no bloquear cierres retroactivos. Nuevo predicado:

```text
grandfathered = isLegacyDefaultRound(round, state.rounds)
                && !round.snapshot
                && !state.roundSnapshots?.[round.id]
                && (round.publicationHistory?.length ?? 0) === 0
```

Justificación: `openRound` captura snapshot (E13). Por tanto, una ronda legacy **abierta
bajo el ciclo moderno** tiene snapshot y deja de estar indultada — que es exactamente el
defecto F-09. Una ronda heredada nunca abierta no lo tiene y mantiene el indulto.

La tercera condición es imprescindible (E14): `reopenRound` **no** captura snapshot, así que
sin ella una ronda legacy reabierta conservaría el indulto y su empate nuevo se publicaría
sin deliberar. Con historial de publicaciones no hay indulto: la ronda ya fue oficializada
bajo el ciclo moderno, y volver a oficializarla exige deliberación nueva o la dispensa
administrativa auditada que 3F ya contempla (`forceClose` + motivo; §17, AC-3I-06).

**Prohibición expresa:** `isLegacyDefaultRound` (`src/services/roundScope.ts:59-67`)
**no se modifica**. Ese predicado también decide la pertenencia de notas legacy
(`server.ts:3129`, `roundResults.ts:138`); cambiar su significado alteraría el alcance de
notas y rompería 3E/3G. La conjunción anterior se aplica **solo** en
`evaluateRoundDeliberationRequirement` y en la guarda de §18.

**L2 — Resolución legacy sin binding.** No se inventa un binding retroactivo (no se puede
demostrar sobre qué resultado se deliberó). Autoriza solo si:

```text
participantIds ∪ ranks de resolvedRanking  ==  grupo de empate de debate vigente
y (round.publicationHistory ?? []) no contiene entrada con supersededAt > resolvedAt
```

Precisiones de implementación:

- `publicationHistory` es `undefined` en rondas migradas (la migración no la crea); se
  normaliza con `?? []` ⇒ "sin reapertura".
- El campo de comparación es `supersededAt`, no `previousPublishedAt` (puede ser `undefined`
  cuando solo se reabrió una ronda cerrada sin publicar).
- Un registro legacy no guarda `scope`: se compara por `participantIds` + `ranks` del grupo
  vigente, sin inventar un ámbito. Si el empate vigente es de otro ámbito, los puestos
  difieren y la comparación falla igualmente.
- Si no coincide, se marca `INVALIDATED` (motivo `legacy_mismatch`) en el siguiente intento
  de finalización. **No destruye el registro**: permanece como constancia histórica.

**L3 — Ronda legacy sin resolución y con empate.** Sin cambios: indulto (L1) o dispensa
administrativa ya auditada. La app sigue sin decidir.

Prohibiciones: no se migran datos, no se reescriben resoluciones, no se modifica
`server_db.json` (V1 legacy en disco; la migración a V3 ocurre en memoria).

---

## 20. F-02 Assessment — Exportación/preview administrativa

**Decisión: INCLUIDO como W3, subordinado.**

Estado actual: la exportación y el preview del cliente recalculan resultados con
configuración **viva** para `additionalMedalists` (`ResultsExportCenter.tsx:244-270` →
`roundResults.ts:164-166`), mientras el servidor ya resuelve el ámbito congelado desde 3H
(`server.ts:3124`, `resolveRoundAdditionalMedalists`).

Consecuencia: el acta administrativa puede etiquetar reconocimientos con un ámbito distinto
del resultado oficial publicado.

Contrato de W3:

- La exportación/preview consume el ámbito **congelado** (snapshot → `roundSnapshots[id]` →
  modalidad → categoría), con la misma precedencia que el perfil de visibilidad y que el
  endpoint de empates.
- `resolveRoundAdditionalMedalists` es hoy una función **local** dentro de `createApp`
  (`server.ts:7525`, sin `export`): W3 debe extraerla a un helper compartido y reutilizarla en
  cliente y servidor. No se duplica la lógica ni se usa `resolveAdditionalMedalists`
  (`types/scoring.ts:735`), que ignora el snapshot.
- Líneas de cliente a intervenir: `ResultsExportCenter.tsx:252-270` y
  `SuperAdminPanel.tsx:391-414`.
- **No** se introduce ninguna regla de negocio nueva: no cambia el podio (3), ni el rango de
  `additionalMedalists` (0..10), ni quién califica.
- Si una ronda no tiene snapshot, el fallback es el actual (config viva) y se declara en la
  UI como "sin configuración congelada".
- Aceptación: AC-3I-15, AC-3I-16.

---

## 21. F-04 Assessment — `POST /api/admin/reset`

**Decisión: INCLUIDO como W4, subordinado, con aprobación humana explícita (HG-3I-02).**

Estado actual (`server.ts:4747-4772`): limpia `scores`, `podiumVotes`, `debateMessages`,
`judgeActiveDancers`, `dismissedDebateVoteIds` y, si `keepConfig=false`, reemplaza
categorías/criterios/bailarines. **No** toca `rounds`, `roundSnapshots`, `qualifications`,
`qualificationHistory`, `tieResolutions` y **no** emite auditoría. Resultado: rondas
publicadas con resultados congelados cuyas notas ya no existen, y empates "resueltos" sin
sujeto.

Contrato de W4 (sin cambiar reglas de competencia):

1. **Auditoría obligatoria**: toda ejecución registra `admin_reset` con `keepConfig`,
   `userId`, y conteos de lo eliminado y de lo preservado.
2. **Preservación por defecto**: rounds, snapshots, qualifications, `qualificationHistory` y
   `tieResolutions` **nunca** se borran (regla del proyecto: no borrar datos de competencia).
3. **Guarda de coherencia**: si el reset dejaría una ronda `closed`/`published` sin notas
   (resultado oficial no reproducible), responde `409` con
   `conflict.scope = 'reset_finality'` y el listado de rondas afectadas.
4. **Escape explícito**: `forceReset: true` + `reason` (≥ 10 caracteres) por superadmin
   ejecuta el reset, audita el forzado y deja las rondas afectadas marcadas como
   inconsistentes (drift derivado ya visible por 3G/ADR-3G-008).
5. `keepConfig` conserva su significado actual; no se reinterpreta.
6. **Cliente**: `resetDatabase()` (`src/services/api.ts:1658-1672`) hoy ignora la respuesta y
   no propaga errores; `SuperAdminPanel.tsx:1163-1181` no maneja fallo. W4 debe propagar el
   `409` y mostrar las rondas afectadas. Sin esto, el reset "forzado" se ve como éxito sin
   haberse ejecutado.

Aceptación: AC-3I-17, AC-3I-18.

---

## 22. API Impact

| Endpoint | Cambio | Compatibilidad |
|---|---|---|
| `POST /api/podium/tie-resolution` | Añade binding y estado al registro; supersede con historial; responde `status` | Aditivo; payload de entrada intacto; `expectedResolvedAt` obligatorio ya existe |
| `POST /api/rounds/:id/finalize` | Nueva guarda; `409 round_deliberation_required` con discriminador | Código HTTP y `code` existentes (ADR-3I-007) |
| `GET /api/state` (proyección de ronda) | Bloque derivado `deliberation`/`tieResolution` (validez y estado) | Aditivo; sin campos privilegiados nuevos |
| `POST /api/admin/reset` | Auditoría + guarda `reset_finality` + `forceReset` | `forceReset` opcional; el modo sin forzar puede devolver `409` (cambio de comportamiento aprobado en HG-3I-02) |
| Export/preview (cliente) | Usa ámbito congelado | Sin cambio de contrato de API |
| `tieResolutions` en `GET /api/state` | **Saneado por rol**: a un juez no se le entrega `resultBinding`, `resultSignature` ni `snapshotRef` | Requerido (§25); hoy `getPublicState` sirve el registro completo (`server.ts:946-948`) |

Sin endpoints nuevos. Sin endpoints de "reactivar" o "borrar" resoluciones.

---

## 23. Domain Model Impact

- `TieResolutionRecord` (hoy con **definición única** en `src/types/domain.ts:832-856`;
  `src/types/scoring.ts:59` reexporta el tipo y ya no lo declara) recibe campos **opcionales**:

```text
status?: 'active' | 'superseded' | 'invalidated'
resultBinding?: { resultSignature: string; roundVersion: number;
                  snapshotRef: string | null;
                  tieSet: { participantIds: string[]; ranks: number[]; scope: string }[] }
supersededByResolvedAt?: string
invalidatedAt?: string
invalidatedReason?: 'result_changed' | 'round_reopened' | 'score_corrected'
                   | 'qualification_changed' | 'medal_scope_changed' | 'legacy_mismatch'
history?: TieResolutionRecord[]
```

- **La unificación se ejecutó (DEFERRED-3I-03 cerrado).** El tipo realmente consumido es
  `src/types/domain.ts:832-856` (vía `AppDatabaseState.tieResolutions`,
  `src/types/scoring.ts:385`); `src/types/scoring.ts` reexporta el mismo tipo
  (`src/types/scoring.ts:59`) y alimenta `TieDetection.resolution` (`domain.ts:869`). Ya no hay dos
  definiciones que puedan divergir: el compilador detecta cualquier divergencia restante. La
  verificación de la unificación fue por inspección en W1 y por `tsc` (`npm run lint` PASS).
- `materialProjection` / `resultSignature` / `evaluateTieResolutionValidity` viven en el
  motor (`src/services/`) y son puros: sin I/O, sin mutación.
- `AuditActionType` (`src/types/domain.ts:915+`) gana: `tie_resolution_superseded`,
  `tie_resolution_invalidated`, `admin_reset`. No se renombra ninguna acción existente.

---

## 24. Persistence Impact

| Aspecto | Impacto |
|---|---|
| `schemaVersion` | **Sin cambio** (sigue 3). Campos nuevos opcionales y anidados |
| Migraciones | **Ninguna**. `migrateStateV1ToV2` (`>= 2`) y `migrateStateV2ToV3` (`=== 3`) no se tocan |
| Whitelist (`SUPPORTED_STATE_KEYS`) | **Sin cambio**: no hay clave superior nueva (ADR-3I-004) |
| Proyección SQLite | **Sin cambio**: `tie_resolutions.raw_json` ya serializa el registro completo; la validación solo exige objeto no-array (`sqliteSchema.ts:1061-1066`) |
| JSON SoT | Intacto (3G) |
| Backup/export | Los campos nuevos viajan dentro del registro; verificar ida y vuelta en W1 |
| Validación de registros | **Requerida**: `normalizeTieResolutionRecord()` puro y fail-closed (no-array `history`, `status` desconocido, `resultBinding` malformado ⇒ se ignora el binding, se conserva el registro). Se aplica al leer en el motor, al proyectar a SQLite y al restaurar. Hoy no existe validación anidada: `migrateState*` hace *spread* y `POST /api/admin/restore` acepta `tieResolutions` sin inspeccionar |
| `server_db.json` | **No se toca** y **no es insumo** (gitignored, V1 legacy en disco) |
| Datos antiguos | Registros sin `status` se leen como `active` sin binding ⇒ L2 (§19) |
| SQLite cutover | Sigue **DEFERRED** |

---

## 25. Security / Authorization

| Regla | Estado |
|---|---|
| Solo un `judge` del panel registra resoluciones | Sin cambios (`server.ts:2997-3003, 3065-3071`) |
| Admin/superadmin no pueden decidir el empate | Sin cambios |
| Participantes y puestos deben corresponder al empate detectado | Sin cambios (`server.ts:3142-3193`) |
| Invalidación | **No es una acción de rol**: es derivada. Ningún rol puede forzar validez |
| Reactivación | No existe ni se implementa |
| `expectedResolvedAt` | Sigue siendo el guardián de concurrencia de esta escritura |
| Proyección a jueces (3H/GATE-C) | Se añade solo `{ deliberationRequired, hasDebateTies, resolutionStatus, resolutionValid }`; nunca `additionalMedalists` en crudo, nunca `assignments`, nunca notas ajenas |
| `tieResolutions` servido al juez | **Debe sanearse**. Hoy `getPublicState` hace *spread* del estado y sirve el registro completo (`server.ts:946-948`); con 3I ese registro contendría la firma, que incluye `qualifiedParticipantIds` — información que 3F oculta al juez (`server.ts:7481, 7562-7564`). Se elimina `resultBinding`, `resultSignature` y `snapshotRef` (también dentro de `history[*]`); se conservan `status`, método, jueces participantes, `resolvedRanking` y justificación, que el juez ya recibía |
| Superficie de información | No aumenta: el juez ya conoce empates y puestos de su ronda |

Riesgo evaluado y descartado: que la firma actúe como canal de lectura. La firma es un
string derivado de datos que el rol ya puede ver; a un juez se le entrega el estado
(`valid/invalid`), no la firma ni la proyección cruda. **Sin el saneamiento anterior esta
frase sería falsa**, porque la firma transporta el corte de clasificación.

Verificación obligatoria: una prueba de frontera que serialice el estado de un juez y afirme
que no contiene `resultSignature`, `resultBinding`, `snapshotRef` ni
`qualifiedParticipantIds`.

---

## 26. Audit Requirements

| Acción | Cuándo | Campos |
|---|---|---|
| `tie_resolved` | Al registrar (existente) | `previousValue`/`newValue` con el registro completo, ahora con binding y estado |
| `tie_resolution_superseded` | Reemplazo por nueva resolución o por reapertura | `roundId`, `previousValue.status`, `newValue.status`, `reason`, `supersededByResolvedAt` |
| `tie_resolution_invalidated` | Rechazo de la guarda | `roundId`, `reason`, `previousValue.resultSignature`, `newValue.resultSignature`, `diff` (campos que cambiaron) |
| `round_deliberation_overridden` | Existente, sin cambios | — |
| `admin_reset` | W4 | `keepConfig`, `forceReset`, conteos eliminados/preservados, `reason` |

Propiedades: append-only, sin endpoints de edición/borrado, sin filtrado dentro de
`getPublicState` (solo `GET /api/audit` para admin/superadmin). El rechazo de la guarda se
persiste **en la capa HTTP** antes de responder (`respondWithRoundError`, rama
`round_deliberation_required`), igual que `round_version_conflict`
(`server.ts:6897-6901`). El motor no hace I/O: muta memoria y audita.

---

## 27. Error Semantics

| Situación | HTTP | Cuerpo |
|---|---|---|
| Empate de debate + resolución registrada no válida al finalizar | `409` | `code: 'round_deliberation_required'`, `reason: 'result_changed' \| 'score_corrected' \| 'medal_scope_changed' \| 'qualification_changed' \| 'round_reopened' \| 'legacy_mismatch' \| 'superseded'`, `roundId`, `roundVersion`, `resolutionStatus` |
| Empate de debate sin resolución al cerrar | `409` | Existente (`RoundDeliberationRequiredError`) |
| Conflicto de versión de ronda | `409` | Existente `round_version_conflict` (sin cambios) |
| Reemplazo sin `expectedResolvedAt` | `409` | Existente `conflict.scope = 'tie_resolution'` |
| Payload de resolución inválido | `400` | Existente |
| Reset con rondas oficializadas sin notas | `409` | `conflict.scope = 'reset_finality'`, `affectedRounds[]` (W4) |
| Registro o reemplazo de resolución sobre ronda `published` | `409` | `code: 'round_not_mutable'`, `conflict.scope = 'tie_resolution'` (implementado en 3I: re-oficializar exige reapertura, ADR-3I-005) |

Decisión (ADR-3I-007): **se reutiliza** `round_deliberation_required` con un discriminador
`reason`, porque el code ya existe y los clientes lo manejan. Crear un código nuevo
implicaría tocarla UI y los tests de contrato sin ganancia. Cambiar esto requiere decisión
humana.

---

## 28. Concurrency

- `expectedVersion` de ronda: sin cambios (3F). La guarda no lo sustituye ni lo relaja.
- `expectedResolvedAt`: sin cambios; sigue protegiendo el reemplazo de resoluciones.
- La firma **no** es token de concurrencia: no viaja como `expectedX`, no produce `409` por
  carreras y no se compara entre clientes.
- Carrera relevante: dos jueces registran resoluciones simultáneas para el mismo empate. El
  segundo recibe `409` por `expectedResolvedAt` desactualizado (comportamiento actual) y debe
  releer. No se añade última-escritura-gana.
- Carrera entre corrección de nota y finalización: el servidor serializa por petición; si la
  corrección entra primero, la guarda ve la firma nueva y rechaza; si entra después, la
  ronda ya está `published` y la guarda no se vuelve a ejecutar (la vía `published` es
  idempotente y retorna antes). La resolución queda derivada-`stale`, el resultado publicado
  y su cualificación congelada divergen de la nota corregida, y sólo una reapertura
  formal (que supersede) permite volver a oficializar. Ver §28.1.

### 28.1 Finalidad de escrituras de nota — alcance real

Verificado en código: **`DELETE /api/scores/:id` sí está bloqueado** en rondas
`closed`/`published` (`server.ts:3920-3943`), con remisión explícita a la corrección
administrativa. **`PUT /api/scores/:id` no comprueba el estado de la ronda**
(`server.ts:3357-3515`): sólo exige motivo. Una corrección posterior a la publicación es por
tanto posible y cambia el resultado material sin guarda.

3I **no** la bloquea, porque prohibirla es una restricción nueva de negocio (decisión
humana, no endurecimiento) y porque la app ya expone la divergencia: el registro queda
`stale` de forma derivada y `computeQualificationDrift` (3G/ADR-3G-008) señala el desvío del
conjunto clasificado.

Consecuencia declarada y no disimulada: tras una corrección post-publicación, el estado
publicado puede no ser reproducible hasta que un superadministrador reabra. Se registra como
**DEFERRED-3I-08** con la pregunta de negocio explícita (¿debe bloquearse la corrección de
una ronda publicada, o exigir reapertura previa?). No se afirma que exista una protección
que hoy no existe.

---

## 29. Test Contract

Archivo nuevo: `test/step3i_tie_resolution_invalidation.test.ts`.
Patrón: app express montada sobre un **archivo temporal fuera del repo** (patrón
`test/step3h_integrity_hardening.test.ts:199-205`), no `inMemory` puro: el test 13 necesita
recargar desde disco, y `createApp({inMemory:true})` convierte `persist()` en no-op
(`server.ts`/`stateStore.ts`).
**Prohibido** usar `server_db.json` como fixture, leerlo o escribir en él (F-08 queda fuera
de 3I: DEFERRED-3I-05). La suite de 3I no debe abrir ese archivo.

Cobertura mínima obligatoria (una prueba por AC, más las de borde):

```text
01  resolución vieja + resultado materialmente distinto ⇒ finalize 409 + invalidated + auditoría
02  corrección de nota que cambia participantes del empate ⇒ sin autorización
03  corrección de penalización que cambia puestos premiados ⇒ sin autorización
04  ausencia oficial / inclusión-exclusión de participante ⇒ sin autorización
05  reopen ⇒ resolución SUPERSEDED, historial conservado, publicación anterior trazable
06  empate nuevo tras reopen ⇒ closeRound 409 sin resolución nueva (y con forceClose permitido)
07  resolución SUPERSEDED no autoriza publicar y no se reescribe a invalidated
08  tie set distinto (A,B→A,C) ⇒ rechazo; ranks alterados ⇒ rechazo
09  registro legacy sin binding: coincide tie set ⇒ autoriza; no coincide ⇒ INVALIDATED;
    publicationHistory ausente ⇒ se trata como "sin reapertura"
10  expectedVersion obsoleto sigue dando 409; el guard no introduce 409 en el flujo normal
    resolver → exitDeliberation → close → finalize (ciclo completo en 200)
11  regresión 3E/3F/3G/3H (suites completas verdes)
12  ninguna prueba usa `server_db.json` como fixture ni calcula su hash: verificado por
    escaneo de `test/` en el informe (no por una aserción que contenga el literal)
13  JSON SoT: recarga desde disco (archivo temporal) reproduce estado, firmas y estados
14  ninguna regla nueva: el empate no resuelto sigue produciendo isTied=true y sin orden inventado
15  export/preview usa ámbito congelado tras editar la config viva (W3)
16  export/preview sin snapshot mantiene fallback y lo declara (W3)
17  reset audita y preserva artifacts; 409 si dejaría oficializadas sin notas (W4)
18  reset con forceReset+reason audita el forzado y no borra resoluciones (W4)
19  cliente: ni PodiumView ni la exportación aplican una resolución no válida
20  frontera de rol: el estado servido a un juez no contiene resultSignature/resultBinding/
    snapshotRef/qualifiedParticipantIds
```

Casos de borde adicionales: ronda sin empates con resolución histórica (no debe bloquear);
`additionalMedalists` editado tras apertura (no invalida: snapshot manda); dos resoluciones
sucesivas (historial con dos entradas y estados correctos).

---

## 30. Regression Contract

Debe seguir verde, sin modificar sus expectativas:

```text
3E  panel authority / score identity       52
3F  seven-state lifecycle / qualification  180
3G  JSON SoT / schemaVersion 3 / whitelist
3H  projection security / frozen tie scope 7
export: canonical_export_results · ux006_export_center
concurrencia: optimistic_concurrency_revision · round_expected_version_concurrency
finalidad: score_delete_finality_closed_published
```

Baseline de referencia: `npm test` 913/913 · `test:all` 915/915 · browser 2/2 · `tsc`/`lint`/`build` PASS.

Suites adicionales que 3I toca directa o indirectamente y que **deben** seguir verdes sin
editar aserciones (A6):

```text
round_deliberating_status_transition   (I-03: resolver → close → finalize = 200)
tie_integration_and_debate             (clave del registro, permutación de puestos)
canonical_round_results                (aplicación de la resolución en el motor)
step3e_judge_panel_and_quorum_engine   (panel congelado, quórum)
step3g_regression_invariants           (empates 4–5 con additionalMedalists)
step3g_judge_information_boundary      (frontera de rol)
schema_v3_migration_legacy_quadruple_unchanged
reopen_preserves_publication_history · previous_published_result_traceable
```

Riesgo de regresión señalado por los revisores, **aclarado en ejecución**: el archivo
`test/step3g_regression_invariants.test.ts` fija `additionalMedalists: 1` en el estado de prueba
(líneas 56 y 64) y cierra la ronda en la línea 257 **sin** `forceClose`; no contiene ninguna
aparición de `forceClose`. La suite de 3I no modificó ninguna aserción de ese archivo
(`git show 8769264 -- test/step3g_regression_invariants.test.ts` no devuelve cambios): la tensión
con 3F **no se materializó** y queda confirmada por la corrida verde (`npm test` 942/942 ·
`test:all` 944/944).

Prohibido: relajar aserciones existentes para acomodar 3I. Si una prueba verde falla, es
hallazgo de arquitectura, no de test.

---

## 31. Documentation Contract

Actualizaciones obligatorias dentro de la implementación:

| Archivo | Cambio |
|---|---|
| `docs/PHASE 3 — STEP 3I — IMPLEMENTATION REPORT.md` | Nuevo: AC verificadas, comandos, resultados, riesgos |
| `docs/ROADMAP.md` | Bloque de cierre 3I (los bloques 3G/3H no existen: DEFERRED-3I-04) |
| `docs/PROJECT_CONTEXT.md` | Semántica de resolución de empate + estado derivado (sigue sin declararse listo para producción) |
| Este contrato | Se marca `IMPLEMENTED` al cerrar, sin reescribir decisiones |

No se corrigen en 3I las 20 derivas documentales de la Discovery (token corrupto
`ROADMAP.md:573` — línea verificada en el archivo vigente; totales obsoletos, referencias a
archivos inexistentes): son DEFERRED-3I-04 y no afectan integridad. **Su inventario no es
auditable desde el repositorio**: no existe informe de Discovery 3I en el árbol.

---

## 32. Risks

| # | Riesgo | Prob. | Impacto | Mitigación |
|---|---|---|---|---|
| R1 | Invalidar de más por métricas incluidas en la firma | Media | Fricción (re-deliberar) | Universo cerrado (§13); probar que metadata no invalida |
| R2 | Invalidar de menos por métricas excluidas | Baja | Integridad | `awarded` + `qualificationCut` + tie set cubren premios y avance; tests 02/03/04/08 |
| R3 | Firma inestable (orden, redondeo) | Media | Falsos `stale` | Canonicalización determinista + prueba de idempotencia (misma entrada ⇒ misma firma) |
| R4 | Doble camino de verdad (status vs firma) | Media | Divergencia | ADR-3I-003: firma autoritativa; status solo en 3 puntos durables |
| R5 | Regresión en rondas legacy publicadas | Media | Bloqueo operativo | L1/L2/L3 (§19) + suites 3E/3F verdes + escape `forceClose` |
| R6 | UI no muestra el empate nuevo (E7) | Alta sin cambio | Falso "todo resuelto" | W2 incluye cambiar la condición del banner, habilitar re-resolución y no aplicar resoluciones no válidas |
| R7 | Registro anidado malformado (restore/SQLite) | Media | Pérdida silenciosa o excepción | `normalizeTieResolutionRecord()` fail-closed + prueba de registro malformado |
| R8 | W4 cambia comportamiento de reset | Media | Operación | HG-3I-02 explícito; W4 separable; cliente debe mostrar el 409 |
| R9 | Fuga del corte de clasificación vía la firma servida al juez | Media | GATE-C | Saneamiento de `tieResolutions` por rol (§25) + test 20 |

Riesgo residual aceptado y declarado: una corrección administrativa posterior a la
publicación cambia el resultado sin guarda (§28.1, DEFERRED-3I-08). 3I lo hace visible
(derivada-`stale` + drift de cualificación), no lo bloquea.

---

## 33. Deferred Decisions

```text
DEFERRED-3I-01  3I-D-01 round_version_conflict → currentRound (P3, no alcanzable por juez)
DEFERRED-3I-02  3I-B-03 scaleMin · 3I-B-04 maxQualifiers visible al juez · 3I-B-05 ocho reglas oficiales
DEFERRED-3I-03  CERRADO en 3I: unificación de las dos definiciones de TieResolutionRecord
                (definición única en src/types/domain.ts; src/types/scoring.ts reexporta)
DEFERRED-3I-04  20 derivas documentales de la Discovery (incluye cierres 3G/3H ausentes).
                Su inventario NO es auditable desde el repositorio: no existe informe de
                Discovery 3I en el árbol. Sigue abierto.
DEFERRED-3I-05  3I-F-03 (scaleMin server-side) · 3I-F-05 (guard `=== 3`) · 3I-F-06 (drift no renderizado)
                · 3I-F-07 (congelado prematuro) · 3I-F-08 (suite acoplada a server_db.json)
                · 3I-F-10 (25 tests SQLite omitidos en silencio)
DEFERRED-3I-06  SQLite production cutover (Etapa 4/7)
DEFERRED-3I-07  heats · weighted scoring · multi-competition · penalty_judge · analytics · UI mayor
DEFERRED-3I-08  Corrección administrativa posterior a la publicación (PUT /api/scores/:id sin
                guarda de estado de ronda). Bloquearla o exigir reapertura previa es una
                restricción nueva de negocio: requiere decisión humana. 3I sólo la hace
                visible (derivada-stale + drift de cualificación).
                ALCANCE DECLARADO MÁS ESTRECHO QUE LA EXPOSICIÓN REAL: la lectura del
                código confirma la misma ausencia de guarda de ronda en
                POST /api/scores/administrative-correction, en la ruta de ausencia oficial
                (POST /api/dancers/:id/official-absence) y en POST /api/admin/restore (que
                no pasa por reset_finality). El diferido SIGUE ABIERTO; su ampliación
                requiere una Human Gate (HG-3J-02, PENDING).
```

Los identificadores `3I-F-xx` / `3I-B-xx` / `3I-D-xx` son hallazgos de la Discovery 3I (no los
`F-xx` de Fase 2B/2D ni los `F-xx` de caso de prueba de borrado). Ver "Registro de identificadores"
en `docs/ROADMAP.md`.

Ninguno se promueve silenciosamente. Retirar W3 o W4 no altera el resto.

---

## 34. Acceptance Criteria

| ID | Criterio verificable |
|---|---|
| **AC-3I-01** | Una resolución antigua no puede finalizar un resultado materialmente cambiado: `finalizeRound` responde `409` y el resultado no cambia |
| **AC-3I-02** | Una corrección de nota que altera `awarded`, el tie set o el corte de clasificación deja la resolución activa sin validez (observable: `stale`/`invalidated` + rechazo) |
| **AC-3I-03** | Una corrección de penalización que altera el ámbito premiado o el corte invalida la resolución afectada; si no lo altera, no la invalida |
| **AC-3I-04** | Cambios de participantes (inclusión/exclusión/ausencia oficial) que alteran `awarded` o el corte invalidan la resolución afectada |
| **AC-3I-05** | Reabrir conserva resolución, cualificación y publicación anteriores en historiales append-only; la resolución pasa a `SUPERSEDED` |
| **AC-3I-06** | Un empate nuevo exige nueva deliberación humana: sin resolución **válida**, `closeRound` se rechaza (`forceClose` sigue disponible como en 3F) y ninguna resolución obsoleta autoriza publicar. Publicar sin resolución alguna tras una dispensa auditada **no cambia** respecto de 3F y no se cuenta como cumplimiento de este AC |
| **AC-3I-07** | Una resolución `SUPERSEDED` no autoriza publicación en ningún caso y no se reescribe a `invalidated` |
| **AC-3I-08** | Un desajuste de tie set (participantes o puestos) se rechaza de forma determinista |
| **AC-3I-09** | Una resolución legacy sin binding no autoriza en silencio un resultado cambiado: exige igualdad de tie set y ausencia de reapertura posterior; el indulto legacy no aplica a rondas con historial de publicaciones |
| **AC-3I-10** | `expectedVersion`/`expectedResolvedAt` conservan su semántica; el flujo normal resolver → `exitDeliberation` → cerrar → finalizar termina en `200`, sin `409` introducidos por la firma |
| **AC-3I-11** | 3E/3F/3G/3H permanecen verdes sin editar sus aserciones |
| **AC-3I-12** | Ninguna prueba de 3I usa `server_db.json` como fixture, lo lee o calcula su hash; se verifica por escaneo de `test/` reportado en el informe (F-08 sigue diferido) |
| **AC-3I-13** | JSON sigue siendo Source of Truth; recarga desde disco reproduce firmas y estados |
| **AC-3I-14** | No se introduce ninguna regla nueva de detección, desempate ni orden: sin resolución válida el resultado es el matemático |
| **AC-3I-15** | (W3) Export/preview administrativo usa el ámbito premiado congelado |
| **AC-3I-16** | (W3) Sin snapshot, el preview mantiene el fallback actual y lo declara |
| **AC-3I-17** | (W4) `POST /api/admin/reset` audita la operación y no deja rondas oficializadas sin notas: `409 reset_finality` |
| **AC-3I-18** | (W4) `forceReset` + motivo audita el forzado, no borra resoluciones ni cualificaciones |
| **AC-3I-19** | El cliente no aplica resoluciones no válidas: `PodiumView` y la exportación usan la validez derivada, y el banner de empate reaparece cuando el empate vigente ya no está cubierto |
| **AC-3I-20** | Frontera de rol: el estado servido a un juez no contiene `resultSignature`, `resultBinding`, `snapshotRef` ni `qualifiedParticipantIds` |

**Evidencia por AC** (obligatoria en el informe): código+test que la demuestra, comando
ejecutado y salida. Verde en tests sin código no cuenta (lección de 3H).

---

## 35. ADRs

**ADR-3I-001 — La identidad del resultado es una firma material, no un contador.**
Se adopta `resultSignature` sobre una proyección canónica cerrada. Rechazado: usar solo
`Round.version` (no cambia con las notas) y usar `state.version` global (cambia por
mutaciones ajenas; `QualificationRecord.resultVersionRef` ya muestra esa debilidad como
referencia, no como token).

**ADR-3I-002 — `Round.version` conserva su función y no se incrementa al escribir notas.**
Incrementarla en cada nota produciría `409` cruzados entre jueces concurrentes y entre
jueces y mesa, degradando la operación sin aportar integridad. Consecuencia aceptada: la
concurrencia de ronda y la validez de la resolución son dos dimensiones distintas y así se
documentan.

**ADR-3I-003 — Validez derivada autoritativa; estado persistido solo en tres puntos durables.**
Rechazado: invalidación *eager* en cada escritura material (requiere que todos los
escritores —nota, corrección, penalización, ausencia, borrado, reset, import— recuerden
hacerlo; ese patrón produjo los defectos que 3H tuvo que cerrar). La derivación no puede
olvidarse; el estado persistido registra decisiones.

**ADR-3I-004 — Historial anidado, no colección superior.**
Evita clave nueva en la whitelist de 26, proyección SQLite y validación de importación.
Contrapartida aceptada: el historial vive dentro del registro vigente.

**ADR-3I-005 — Reabrir siempre retira la autorización.**
Más estricto que la lectura condicional de B-2, y justificado: reabrir retira un resultado
oficial; permitir "reabrir sin cambiar nada y republicar" convierte la reapertura en un
mecanismo de lavado. El coste es una nueva deliberación, que B-2 ya exige cuando hay cambio.

**ADR-3I-006 — Proyección calculada sin aplicar la resolución.**
Rompe la circularidad (la validez de la resolución no puede depender de un resultado que ya
la incorpora) y fija el sujeto de comparación: el resultado matemático, no el resuelto.

**ADR-3I-007 — Se reutiliza `round_deliberation_required` con discriminador.**
El código y su manejo ya existen; un código nuevo obligaría a tocar UI, tests de contrato y
clientes sin mejorar la determinación del error.

**ADR-3I-008 — Legado por igualdad de tie set + indulto atado a snapshot e historial.**
No se inventan bindings retroactivos. El indulto de F-09 se limita a rondas heredadas sin
snapshot **y** sin historial de publicaciones: es la única señal fiable de "nunca abierta ni
reabierta bajo el ciclo moderno". `isLegacyDefaultRound` no se toca (decide alcance de notas).

**ADR-3I-009 — La versión de ronda no forma parte de la firma material.**
`setRoundStatus` incrementa `round.version`; el flujo normal incluye `exitDeliberation` y el
cierre, de modo que la resolución se registra antes de dos incrementos. Firmar la versión
haría que **toda** resolución legítima naciera obsoleta (409 universal). La versión se guarda
en el binding como trazabilidad, nunca se compara; la validez depende solo del resultado.

**ADR-3I-010 — Extender el alcance material al corte de clasificación.**
`awarded` (podio y reconocimientos) no cubre `qualifyingSlots > lastAwardedRank`. Se añade
`qualificationCut` a la proyección porque B-2 enumera `qualification` como material y 3F ya
trata la clasificación congelada como decisión oficial. Sin esto, "universo cerrado" sería
falso.

**ADR-3I-011 — `reason` identifica el motivo material; el estado va en otro campo.**
El 409 lleva `reason` (motivo material, derivado con orden fijo) y `resolutionStatus`
(estado del registro) como campos separados. Reutilizar un solo campo para ambos habría
obligado a los clientes a interpretar el mismo string de dos formas incompatibles.

**ADR-3I-012 — La suite de 3I no toca `server_db.json`.**
F-08 (34 MD5 hardcodeados en 32 archivos — 31 si se excluye `test/browser/` — contra un
archivo gitignorado) queda diferido; 3I no
lo reproduce. La verificación de 3I usa un archivo temporal fuera del repo, y la invariancia
del archivo real se comprueba fuera de la suite.

---

## 36. Implementation Workstreams

```text
W1 — Núcleo de identidad material                        (base, sin dependencias)
     materialProjection (awarded + debateTieGroups + qualificationCut)
     resultSignature · evaluateTieResolutionValidity · normalizeTieResolutionRecord
     modelo de estado/historial · defaults legacy · tipo unificado (definición única en
     src/types/domain.ts; src/types/scoring.ts reexporta)

W2 — Guardas y aplicación                                (depende de W1)
     finalizeRound guard (motor puro) · persistencia en respondWithRoundError
     evaluateRoundDeliberationRequirement (nuevo predicado de indulto)
     computeRoundCanonicalResults (aplicación condicionada) · roundResults defensivo
     saneamiento de tieResolutions por rol · proyección API
     PodiumView (banner, re-resolución, no aplicar resoluciones no válidas)

W3 — F-02 export/preview con autoridad congelada         (independiente)
     extraer helper compartido de ámbito congelado
     ResultsExportCenter · SuperAdminPanel · tests 15/16

W4 — F-04 reset coherente y auditado                     (independiente, HG-3I-02)
     audit admin_reset · guarda reset_finality · forceReset · propagación del 409 en cliente

W5 — Documentación y cierre                              (al final)
     informe 3I · ROADMAP · PROJECT_CONTEXT · estado del contrato
```

Orden obligatorio: W1 → W2. W3 y W4 pueden ir en paralelo. W5 al final.
Cada workstream cierra con su propia verificación; no se encadenan sin revisión.

---

## 37. Human Gates

| Gate | Decide | Estado |
|---|---|---|
| **HG-3I-01** | Aprueba la codificación de B-2: tres estados persistidos, `stale` derivado, reapertura siempre supersede (ADR-3I-003/005) | **APROBADO** |
| **HG-3I-02** | Aprueba el cambio de comportamiento de `POST /api/admin/reset` (409 por defecto, `forceReset` con motivo) o retira W4 | **APROBADO** |
| **HG-3I-03** | Confirma que el ámbito premiado congelado sigue siendo la autoridad y que 3I no toca la detección (podio 3, medallistas adicionales 0..10, debate solo en ronda final) | **APROBADO** |
| **HG-3I-04** | Autoriza el inicio de implementación de 3I (sin este gate, este contrato no se ejecuta) | **APROBADO** |
| **HG-3I-05** | Una ronda `published` es inmutable para resoluciones de empate nuevas: `POST /api/podium/tie-resolution` contra una ronda publicada responde `409 round_not_mutable` (`conflict.scope = 'tie_resolution'`). Re-oficializar exige reapertura formal (ADR-3I-005). *"Do NOT revert this behavior."* | **APROBADO** |
| **HG-3I-06** | La desviación **no recursiva** respecto de §18.1 queda **aceptada y documentada**: el camino de resultados canónicos puede consultar el evaluador de validez; la proyección material **no** puede volver a consultarlo (invariante anti-recursión). *"It must remain documented. Do NOT reopen implementation merely for this deviation."* | **APROBADO** |

Los gates HG-3I-01..04 fueron aprobados por el operador en la autorización de implementación.
HG-3I-05 y HG-3I-06 se ratificaron **durante la ejecución del cierre Git de 3I** (commit
`87692645e59fc7c137e13904f8e527dbd43d04db`), al constatarse que la implementación ya había
materializado ambos comportamientos: el `409 round_not_mutable` sobre ronda publicada
(`server.ts:3108-3116`) y la consulta del evaluador de validez desde
`computeRoundCanonicalResults` (`src/services/judgePanelEngine.ts:1657`).

La aprobación no se autoasigna dentro del repositorio: si el operador retira HG-3I-01 o HG-3I-03,
la implementación debe revertirse a `ARCHITECTURE DECISION REQUIRED`; si retira HG-3I-02, se
retira W4 y el resto continúa; si retira HG-3I-05, se revierte el bloqueo de `published` en la
escritura de resoluciones; si retira HG-3I-06, se exige la forma estricta de §18.1 (el camino
canónico deja de consultar el evaluador de validez).

---

## 38. Final Architecture Verdict

```text
IMPLEMENTED — HG-3I-01..06 APPROVED
```

Condiciones declaradas:

1. El alcance (F-01 + F-09, con F-02/F-04 subordinados) es decisión humana registrada
   (`OPTION 1`), no una inferencia del contrato.
2. La regla B-2 está codificada de forma verificable: proyección material cerrada
   (`awarded` + `debateTieGroups` + `qualificationCut`), firma determinista **sin** la
   versión de ronda, tres estados persistidos, `stale` derivado, guarda de finalización
   previa a toda mutación del resultado.
3. Los invariantes 3E/3F/3G/3H se preservan explícitamente y se verifican por suites
   existentes sin editar aserciones.
4. No se introduce ningún criterio automático de decisión, ni cambio de esquema, ni
   migración, ni activación de trabajo diferido. La única regla operativa nueva es la
   codificación de B-2 (ADR-3I-003/005/009/010), aprobada por HG-3I-01, más las guardas
   administrativas de W4 (HG-3I-02).
5. Los gates humanos fueron **aprobados** por el operador (HG-3I-01..04 antes de implementar;
   HG-3I-05 y HG-3I-06 durante la ejecución del cierre Git); su constancia vive fuera del árbol
   de código.

**Riesgo residual declarado:** la corrección administrativa posterior a la publicación
(DEFERRED-3I-08) cambia el resultado sin guarda; 3I la hace visible, no la bloquea, porque
bloquearla es una decisión de negocio no aprobada.

**Detención.** La implementación de 3I se ejecutó bajo HG-3I-01..06 y se cerró en Git en
`87692645e59fc7c137e13904f8e527dbd43d04db` (`HEAD == origin/main`). A partir de ahí este documento
**no** autoriza el inicio de fases posteriores: la **STOP** vigente se aplica únicamente a
**Step 3J**, cuyo alcance sigue sin definirse (`HG-3J-01 = PENDING`) y que requiere una Human
Gate explícita antes de redactar su Architecture Contract.

---

## 39. Implementation Status (3I)

```text
IMPLEMENTED · verificación PASS · cerrado en Git
commit 87692645e59fc7c137e13904f8e527dbd43d04db · rama main · HEAD == origin/main
```

Informe: `docs/PHASE 3 — STEP 3I — IMPLEMENTATION REPORT.md` (§41 — Cierre Git).

Desviación documentada y no recursiva respecto de §18.1: `computeRoundCanonicalResults`
consulta el evaluador de validez para no aplicar una resolución obsoleta cuando lo llama un
consumidor que no valida (exportaciones, deriva de cualificación). El constructor de la
proyección (`computeRoundMaterialProjection`) **no** vuelve a llamarlo, así que no hay
recursión. Esta desviación está **ratificada** por **HG-3I-06**: se acepta y se mantiene
documentada; no se reabre la implementación por ella. La forma estricta con
`opts.applyResolution` no se implementó (ese parámetro no existe en el código publicado) y no se
exige.
