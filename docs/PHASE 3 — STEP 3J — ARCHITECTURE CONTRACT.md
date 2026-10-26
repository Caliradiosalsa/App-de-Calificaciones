# PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT

**STEP 3J — RESULT AUTHORITY, FINALITY AND AUDIT CLOSURE**

| Campo | Valor |
|---|---|
| Estado | `ARCHITECTURE REMEDIATED` — bloqueos BLK-3J-01/02/05/06/07/08/10/11/12 resueltos; implementación **NO autorizada** |
| Baseline de remediación | `b275429b885c8a6f988b37153bee259ea510c7c1` |
| Baseline original del contrato | `2c8fb20fc1958c2b62198673822d78f153460a4d` |
| Rama | `main`; esta ejecución solo modifica documentación |
| `server_db.json` MD5 | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` (intacto; no es insumo ni producto) |
| Autoridad | Este documento. La implementación exige un nuevo Implementation Authorization Gate |
| Veredicto | `STEP 3J — ARCHITECTURE REMEDIATION READY` (sujeto a re-auditoría final) |

---

## 0. Modo de ejecución y decisiones

Esta ejecución **corrige el contrato**, no implementa. No se modifica `server.ts`, `src/`,
`test/`, `package.json`, lockfiles, workflows, UI, persistencia ni `server_db.json`.

Los nueve bloqueos del Implementation Authorization Report son tratados como **bloqueos
reales** y quedan resueltos en este documento:

```text
BLK-3J-01  membresía de cualificación / corte
BLK-3J-02  ciclo de vida de RoundResult
BLK-3J-05  matriz exhaustiva de mutaciones y rutas
BLK-3J-06  JudgeStateDTO
BLK-3J-07  auditoría de las nueve mutaciones
BLK-3J-08  matriz ruta → código / scope
BLK-3J-10  persistencia de roundResults
BLK-3J-11  autoridad única de roundType
BLK-3J-12  ámbito y postcondición de officialAbsence
```

### 0.1 Decisiones de remediación

| ID | Decisión | Base |
|---|---|---|
| `D-3J-10` | Opción C: artefacto ampliado; firma única con universo 3I | `HG-3J-07` |
| `D-3J-13` | La membresía de cualificación se deriva del **ranking matemático no resuelto**; el orden resuelto es solo presentación. Esta es una corrección de la implementación de D3 (3F), no una regla nueva. | `HG-3J-11` |
| `D-3J-14` | `roundResults[roundId]` = `{ current: RoundResult|null, lastPublishedResultId: string, history: RoundResult[] }`. `active` no existe. | BLK-02 |
| `D-3J-15` | `RoundResult.status` describe la línea de publicaciones (`published`/`superseded`); la vigencia es `round.status === 'published' && current?.status === 'published' && current.verified === true`. | BLK-02 |
| `D-3J-16` | El tipo firmado es `S = round.type ?? modality.roundType ?? null`; `resolveEffectiveRoundType` solo gobierna autorizaciones. | BLK-11 |
| `D-3J-17` | `officialAbsence` es un ledger con ámbito `edition`/`round`; el resultado lee solo el `officialRoster` congelado. | BLK-12 |
| `D-3J-18` | `GET /api/state` para juez devuelve un `JudgeStateDTO` cerrado, con agregados derivados; no es un estado filtrado. | BLK-06 |
| `D-3J-19` | `roundResults` es la clave 27 opcional, con tabla `round_results` obligatoria; `schemaVersion` de aplicación sigue en 3 y la versión física SQLite sube a 3. | BLK-10 |
| `D-3J-20` | Todo conflicto de las rutas afectadas lleva `{code, conflict.scope}`; se prohíbe el fallback sin código. | BLK-08 |

### 0.2 Precedencia

Si este contrato contradice una decisión ratificada de 3I, gana 3I. Si contradice `AGENTS.md`,
gana `AGENTS.md` y se detiene la ejecución. `HG-3J-02` y `HG-3J-11` son las únicas
ampliaciones aprobadas.

---

## 1. Baseline

```text
HEAD         b275429b885c8a6f988b37153bee259ea510c7c1
origin/main  b275429b885c8a6f988b37153bee259ea510c7c1
branch       main
staging      vacío
worktree     limpio al abrir
server_db.json  7ea3a9cd4e475ad9a17a9b0c6e80c4f0  (gitignored, no trackeado)
```

El commit `b275429` contiene el contrato 3J previo y el Implementation Authorization Report.
Esta ejecución produce un contrato corregido; la implementación seguirá bloqueada.

---

## 2. Scope

### 2.1 Alcance

Result Authority, Finality and Audit Closure:

- `RoundResult` como artefacto canónico y su ciclo de vida;
- finalidad posterior a la publicación, reapertura y supersesión;
- roster oficial y ausencia oficial con ámbito;
- configuración congelada;
- firma material (Opción C) y `roundType` reconstruible;
- auditoría de las nueve mutaciones silenciosas;
- exportación verificable;
- autoridad de redondeo y validación server-side;
- persistencia de `roundResults` (JSON y SQLite);
- frontera de información del juez;
- pruebas, CI y cierre documental.

### 2.2 Mapa de bloqueos

| Bloqueo | Resuelto en |
|---|---|
| BLK-3J-01 | §6.1, §6.3, §7.2, §8.2, ADR-3J-021 |
| BLK-3J-02 | §6.1, §6.6, §9.5, §15.2, ADR-3J-022 |
| BLK-3J-05 | §9.1, §15.1 |
| BLK-3J-06 | §16.2 |
| BLK-3J-07 | §16.4 |
| BLK-3J-08 | §15.4 |
| BLK-3J-10 | §14, §19 |
| BLK-3J-11 | §6.1, §13, ADR-3J-023 |
| BLK-3J-12 | §10, ADR-3J-020 |

### 2.3 Non-scope

No se implementa ni se autoriza: heats/flights/tandas, scoring ponderado, multi-competencia,
`penalty_judge`, analítica, cutover SQLite de producción, rediseño mayor de UI, activación de
agregación dormida, nuevas reglas de competencia, desempate o clasificación. La corrección
D3 (`HG-3J-11`) no es una regla nueva: restaura la regla D3 ya documentada y no reescribe
historia.

---

## 3. Human Gates

| Gate | Decisión | Estado |
|---|---|---|
| HG-3J-01 | Alcance de Step 3J | **APPROVED** |
| HG-3J-02 | Corrección post-publicación y ampliación de `DEFERRED-3I-08` | **APPROVED** |
| HG-3J-03 | Roster oficial congelado | **APPROVED** |
| HG-3J-04A | `scaleMin` / `minPenalty` server-side | **APPROVED** |
| HG-3J-04B | Agregación dormida inerte | **DEFERRED** |
| HG-3J-04C | Frontera de información del juez | **APPROVED** |
| HG-3J-05 | Artefacto canónico `RoundResult` | **APPROVED** |
| HG-3J-06 | Estrictez legacy | **APPROVED** |
| HG-3J-07 | Firma material — Opción C | **APPROVED** |
| HG-3J-08A | F-08 / F-10 / CI | **APPROVED** |
| HG-3J-08B | Cutover SQLite | **DEFERRED** |
| HG-3J-09 | UI del ciclo de vida | **DEFERRED** |
| HG-3J-10 | Reconciliación documental | **APPROVED / CLOSED** |
| **HG-3J-11** | **Corrección D3: empate en la frontera ⇒ avanzan todos; la membresía se calcula sin resolución** | **APPROVED (ratificado en la remediación)** |

`HG-3J-11` no crea una regla nueva: restaura la regla D3 documentada en 3F
(`all_tied_qualify`) que la implementación aplicaba sobre el ranking resuelto. La corrección
cambia resultados futuros en empates de frontera; no reescribe cualificaciones ya congeladas.

**Ratificación:** `HG-3J-11` queda aprobada por la autorización humana de esta ejecución de
remediación (instrucción externa del operador), no por autodeclaración del contrato. La
reconciliación con 3F §8 es explícita: la deliberación humana decide el **orden** dentro del
empate; no decide la **membresía** de avance, que D3 fija como “todos los empatados en la
frontera avanzan”.

---

## 4. Authority Model

### 4.1 Cadena

```text
ScoreSubmission
  → resultado matemático (sin resolución)
  → resolución de empate (solo ordena)
  → cualificación (membresía matemática + orden resuelto)
  → RoundResult
  → publicación
```

### 4.2 Autoridad por estado

| Estado de ronda | Resultado oficial | `current` | Lectura |
|---|---|---|---|
| `draft`/`ready`/`open`/`scoring` | ninguno | `null` | sin resultado |
| `deliberating`/`closed` | ninguno | `null` | previsualización provisional |
| `published` con artefacto `verified:true` | `RoundResult` vN | vN | `GET /result` 200 |
| `published` con artefacto `verified:false` | ninguno (backfill no autoritativo) | vN | `GET /result` 404 `legacy:true` |
| `published` sin artefacto | ninguno (legacy) | `null` | `GET /result` 404 `legacy:true` |
| `scoring` tras reapertura | ninguno | `null` | `GET /result` 404 con historial solo admin |
| Re-publicación | `RoundResult` vN+1 | vN+1 | 200 |

### 4.3 Predicados únicos

```text
isResultFinal(round)                 = round.status === 'published'
isResultAuthoritative(round, container)
  = round.status === 'published'
    && container?.current?.status === 'published'
    && container.current.verified === true
isResultAvailable(round, container)
  = isResultAuthoritative(round, container)
```

- `isResultFinal` gobierna **todas** las guardas de mutación; no depende de la existencia del
  artefacto. Una ronda `published` sin artefacto sigue siendo final.
- `isResultAuthoritative` gobierna **lectura oficial** (podio, acta, export, `GET /result`).
- `round.publishedAt` no es predicado: no se limpia al reabrir.
- No existe `round.status = 'reopened'`; la reapertura devuelve `scoring`.

---

## 5. RoundSnapshot

### 5.1 Congela

| Componente | Campo |
|---|---|
| Identidad | `roundId`, `capturedAt` |
| Reglamento | `rulesetVersionId`, `rulesetVersionName` |
| Escala | `scoringScale` |
| Rúbrica | `rubric`, `rubricSource`, `rubric.criteria` |
| Panel | `judgePanel` (miembros + quórum + designaciones) |
| Catálogo de penalizaciones | `penaltyDefinitions` |
| Política de penalización | `penaltyPolicy` (`minPenalty`, `maxPenalty`, signo, método, autorización) |
| Cupos | `qualifyingSlots` |
| Regla de corte | `qualificationRule` |
| Ámbito de premios | `additionalMedalists` |
| Tipo de ronda | `roundType` = copia de `round.type` (puede faltar en legacy) |
| Roster oficial | `officialRoster` |
| Método de agregación efectivo | `aggregation` (descriptor) |

`officialRoster`:

```text
OfficialRosterEntry {
  participantId, name, bibNumber?, categoryId, modalityId,
  officialAbsence: {
    confirmed, reason?, confirmedAt?, confirmedByUserId?, confirmedByUserName?,
    source: 'declaration' | 'legacy_did_not_show',
    scope?: 'edition' | 'round',
    declarationId?, revision?
  } | null
}
```

- `officialRoster` **ausente** = snapshot pre-3J: fallback legacy a `state.dancers`.
- `officialRoster: []` = roster congelado vacío; no activa fallback.
- `rosterRef` se deriva, no se persiste:
  `${roundId}@${capturedAt}#roster`.

### 5.2 No congela

Notas, `revision`, votos, mensajes, presencia, `Round.version`, timestamps de auditoría,
configuración viva posterior, `RoundResult`. La ausencia de juez (`didNotShow`) se congela al
publicar en el artefacto, no en el snapshot.

### 5.3 Lectura

El snapshot se resuelve solo por `round.snapshot ?? state.roundSnapshots[round.id]`; nunca por
otra ronda ni por «la primera de la modalidad».

---

## 6. RoundResult

### 6.0 Nombre de tipo

`RoundResult` es el nombre conceptual. En código se llamará `CanonicalRoundResult` para evitar
la colisión con el tipo dormido `RoundResult` de `src/types/domain.ts`.

### 6.1 Contenedor

```text
roundResults?: Record<roundId, {
  current: CanonicalRoundResult | null,
  lastPublishedResultId: string,
  history: CanonicalRoundResult[]   // no-current, más viejo → más nuevo
}>
```

- `active` **no existe** en el contenedor.
- Clave ausente = nunca hubo artefacto.
- Contenedor existente ⇒ al menos un artefacto (`history.length + (current?1:0) >= 1`).
- `lastPublishedResultId` apunta al último artefacto publicado (vivo o histórico).
- `current !== null ⇒ current.status === 'published'` y `lastPublishedResultId === current.resultId`.
- `current === null ⇒ history` contiene un `published` de versión máxima.
- `history` contiene todos los artefactos que no ocupan `current`. Los anteriores al último
  están `superseded`; tras una reapertura, el último publicado puede seguir `published` en
  `history` hasta que vN+1 lo superseda.

### 6.2 Artefacto

```text
CanonicalRoundResult {
  resultId: string                 // `${roundId}@v${version}`
  roundId: string
  version: number                  // 1..N contigua por ronda
  status: 'published' | 'superseded'

  publishedAt: string
  publishedByUserId: string
  publicationId: string            // `${roundId}#pub-v${version}`
  supersedesResultId?: string      // vN-1; ausente en v1
  supersededByResultId?: string    // vN+1; ausente si published

  snapshotRef: string | null
  snapshotCapturedAt: string | null
  roundType: RoundType | null      // FIRMADO: S nativo o tipo histórico del binding en backfill
  roundTypeEffective: RoundType | null   // valor firmado o null; nunca otro valor
  roundTypeSource: 'round' | 'modality' | 'binding' | 'none'
  roundTypeUnambiguous: boolean    // roundType !== null && E.unambiguous && E.type === roundType

  lastAwardedRank: number          // FIRMADO
  debateTieGroups: MaterialTieGroup[]  // FIRMADO
  ranking: RankingEntry[]          // resultado completo, orden resuelto
  awarded: AwardedEntry[]          // FIRMADO, sin ausentes, matemático
  qualification: QualificationRecord
  qualificationCut: MaterialQualificationCut
  tieResolution?: RoundResultTieRef

  materialSignature: string
  signatureVersion: '3I.1'
  integrity: { contentHash: string }

  provenance: 'native' | 'legacy_backfill'
  verified: boolean
}
```

### 6.3 Cualificación: una sola membresía

`QualificationRecord` gana:

```text
qualifiedParticipantIds: string[]     // AUTORIDAD ÚNICA de membresía
assignments[].mathematicalRank: number  // puesto sin resolución
```

Reglas:

1. La membresía se calcula **solo** desde el ranking matemático sin resolución:
   `m(p) >= 1 && m(p) <= slots`, con expansión D3: si el grupo que ocupa el puesto de corte
   tiene más de un miembro, **todos** califican.
2. `qualificationCut.qualifiedParticipantIds` es **derivado** y debe ser igual, mismo orden
   canónico, a `qualification.qualifiedParticipantIds`.
3. `qualification.assignments[].rank` es el puesto **resuelto** (presentación).
   `qualificationCut.assignmentRanks[].rank` es el puesto **matemático** (firma).
   Pueden diferir en un empate resuelto en la frontera; no es divergencia.
4. `tieAtCut` se calcula con puestos matemáticos y es igual en ambos registros.
5. `qualifiedCount = qualifiedParticipantIds.length`.
6. Un ausente o sin nota nunca pertenece y no consume cupo.
7. Una cualificación ya congelada no se reescribe **dentro del artefacto**. El puntero
   `qualifications[roundId]` puede ser reemplazado durante una reapertura; el registro
   anterior se conserva en `qualificationHistory`, que es append-only. Un artefacto
   `legacy_backfill` que no pueda demostrar la igualdad se marca `verified:false` y no se
   presenta como vigente.

La firma 3I **no cambia**: `computeRoundMaterialProjection` sigue calculando el corte sin
resolución. La corrección está en la cualificación, no en la proyección.

### 6.4 `ranking`

```text
RankingEntry {
  participantId, participantName,
  rank: number | null,             // resuelto; null si ausente/sin nota
  tied: boolean,                   // true si pertenece a un grupo de empate (aunque resuelto)
  didNotShow: boolean,
  finalNetScore: number | null,
  judgeCount: number,
  isPodium: boolean,               // rank <= 3
  isRecognition: boolean,          // 3 < rank <= lastAwardedRank
  isQualified: boolean,            // membresía de §6.3
  source: 'score' | 'absence' | 'roster'
}
```

- Cobertura exacta: una entrada por participante del roster congelado.
- `tied` se toma de `debateTieGroups`, no de `DancerResult.isTied` (que el motor pone `false`
  al resolver).
- Ausente/sin nota: `rank:null`, `finalNetScore:null`, flags de premio y clasificación en
  `false`, `source:'absence'|'roster'`.

### 6.5 `awarded`

Conjunto premiado **firmado**, calculado sin resolución:

```text
rank !== null && rank <= lastAwardedRank && didNotShow === false
```

No se deriva de `ranking` resuelto. En un empate de frontera de premios, el conjunto firmado
conserva a todos los empatados en el puesto matemático.

### 6.6 Ciclo de vida

```text
publicar v1 ──► current=v1(published), history=[], last=v1
reabrir     ──► current=null, history=[v1(published)], last=v1
                 (v1.status sigue 'published'; no hay v2)
publicar v2 ──► v2.supersedesResultId=v1
                 v1.status='superseded', v1.supersededByResultId=v2
                 current=v2(published), history=[v1(superseded)], last=v2
```

- `published → superseded` ocurre **solo** al publicar el sucesor, en la misma transacción.
- `supersedesResultId` se escribe al crear vN y es inmutable.
- `supersededByResultId` se escribe solo en la transición terminal.
- No hay dos artefactos `published` por ronda.
- No se borra, reordena ni reescribe un artefacto.

### 6.7 Inmutabilidad y espejo

- Un artefacto es inmutable salvo `published → superseded` + `supersededByResultId`.
- En la transacción de publicación, `current.qualification.qualifiedParticipantIds` debe ser
  igual a `qualifications[roundId].qualifiedParticipantIds`; una divergencia es
  `result_integrity_violation` y no se persiste.
- La igualdad se verifica **solo en la transacción de publicación**. No es un invariante
  permanente: `exitDeliberation` puede reescribir el puntero `qualifications[roundId]`
  durante una reapertura; el registro anterior queda en `qualificationHistory`.
- `GET /api/rounds/:id/qualification`: si la ronda está publicada y `isResultAuthoritative`,
  devuelve `RoundResult.qualification`. Si no, un juez recibe `403` (no publicada o fuera de
  panel); un admin/superadmin recibe el registro 3F con `historical:true`, nunca como decisión
  vigente.

---

## 7. `resultSignature`

### 7.1 Universo (Opción C)

```text
MaterialProjection {
  roundId, snapshotRef, roundType, lastAwardedRank,
  awarded[], debateTieGroups[], qualificationCut
}
```

- `RoundResult` amplía la representación (ranking completo), no la firma.
- `qualificationCut` se calcula sin resolución; su membresía coincide con §6.3.
- `tiedScore` se guarda en el artefacto y en el grupo, fuera de la firma.
- La resolución no entra en la firma; se vincula por `resultSignature`.

### 7.2 Serialización canónica (idéntica a 3I)

```text
round=<roundId>
snapshot=<snapshotRef|->
type=<roundType|->
lastAwarded=<lastAwardedRank>
awarded=<id:rank:t|u:x|p ordenados lexicográficamente>
ties=<ids@ranks^scope ordenados lexicográficamente>
q=<slots|->
qids=<ids ordenados>
tieAtCut=<1|0>
qranks=<id:rank ordenados lexicográficamente>
```

Se reutiliza `computeResultSignature`; no se reimplementa el orden. `signatureVersion` está
fuera de la cadena.

### 7.3 Reconstrucción

`reconstructRound(result)` usa **verbatim** `roundId`, `snapshotRef`, `roundType`,
`lastAwardedRank`, `awarded`, `debateTieGroups`, `qualificationCut`; no consulta resolvers,
`round.type`, `modality.roundType`, `snapshot.roundType` ni notas vivas. Postcondición:

```text
computeResultSignature(reconstructRound(result)) === result.materialSignature
```

Una discrepancia es `result_integrity_violation`; no se repara.

### 7.4 Fuera de la firma

`finalNetScore`, `judgeCount`, `participantName`, `tiedScore`, `publishedAt`, `resultId`,
`publicationId`, `version`, `round.version`, `state.version`, textos, orden resuelto,
`qualification.assignments[].rank`.

---

## 8. Tie Resolution

### 8.1 Estados

Se conservan `active`, `superseded`, `invalidated` y `stale` derivado de 3I. Terminales no se
reescriben. No hay reactivación.

### 8.2 Registro

- Solo un juez del panel efectivo.
- Ronda deliberable según `resolveEffectiveRoundType`.
- Tie set calculado sin resolución.
- Cobertura exacta: biyección participantes↔puestos, sin ajenos, sin duplicados, sin mover
  entre grupos.
- `expectedResolvedAt` protege el reemplazo.

### 8.3 Validez

Se evalúa contra la firma material y el tie set vigente. Un cambio material deja el registro
`stale`; un cambio que devuelve la proyección al valor deliberado lo vuelve válido sin
escritura. `superseded`/`invalidated` no se reactivan.

### 8.4 Relación con RoundResult

```text
RoundResultTieRef {
  key, resolvedAt, resultSignature,
  statusAtPublication: 'active' | 'superseded' | 'invalidated',
  appliedAtPublication: boolean
}
```

`statusAtPublication` no se actualiza. El estado vivo se lee de `tieResolutions`.

### 8.5 Corrección D3

La resolución solo ordena. La membresía de cualificación se calcula con puestos matemáticos
(§6.3). Aplicar, sustituir o invalidar una resolución no cambia `qualifiedParticipantIds` ni
`tieAtCut`.

---

## 9. Finality

### 9.1 Matriz exhaustiva de mutaciones

Estados: `d/r` = draft/ready; `o/s` = open/scoring; `del/cl` = deliberating/closed; `pub` =
published. `409` indicado con código.

| # | Mutación | Ruta | Actor | Estados permitidos | Guarda / conflicto | Auditoría | Impacto |
|---|---|---|---|---|---|---|---|
| M01 | Nota de juez | `POST /api/scores` | judge del panel | `o/s` (legacy `d/r`) | panel + revisión; `del/cl` → `409 score_finality`; `pub` → `409 published_result_immutable` | `score_submission` | ranking/corte |
| M02 | Ausencia de juez | `POST /api/scores/absent` | judge del panel | `o/s` | ídem; `pub` → `published_result_immutable` | `absence_reported` | ranking |
| M03 | Traslado | `POST /api/scores/transfer` | admin/super | `d/r`,`o/s` | origen y destino mutables; si no `409 score_finality` | `score_reassigned` | ranking |
| M04 | Corrección in-place | `PUT /api/scores/:id` | admin/super | `d/r`,`o/s`,`del/cl` con motivo; `pub` → `409 published_result_immutable` | `isResultFinal` + revisión | `score_override` | ranking/corte |
| M05 | Corrección administrativa | `POST /api/scores/administrative-correction` | admin/super | ídem | ídem | `score_override` | ranking/corte |
| M06 | Borrar nota | `DELETE /api/scores/:id` | superadmin | `d/r`,`o/s`; `del/cl`/`pub` → `409 score_finality` | `isResultFinal` | `score_deleted` | ranking/corte |
| M07 | Crear/reemplazar participante | `POST /api/dancers` | admin/super | `d/r` | protegido ⇒ `409 roster_frozen`; cambio de identidad ⇒ `409 roster_content_conflict` | `dancer_created`/`dancer_updated` | roster futuro |
| M08 | Borrar participante | `DELETE /api/dancers/:id` | admin/super | `d/r` | protegido ⇒ `409 roster_frozen`; notas finales ⇒ `409 score_finality` | `dancer_deleted` | roster/notas |
| M09 | Importar participantes | `POST /api/dancers/batch-import` | admin/super | `d/r` | protegido ⇒ `409 roster_frozen`; lote atómico | `participant_batch_imported` + `dancer_*` | roster |
| M10 | Ausencia oficial | `POST /api/dancers/:id/official-absence` | admin/super | `d/r` para el ámbito; si el ámbito toca ronda congelada → `409 roster_frozen` | §10 | `official_absence_confirmed`/`official_absence_revoked` | roster congelado |
| M11 | Voto de podio | `POST /api/podium/vote` | judge panel (admin/super diferido) | `o/s`,`del/cl`; `pub` → `409 round_not_mutable` | panel | `podium_vote_cast` | alerta de debate |
| M12 | Descartar alertas | `POST /api/podium/clear-alerts` | admin/super | cualquiera | — | `debate_alert_dismissed` | no material |
| M13 | Resolución de empate | `POST /api/podium/tie-resolution` | judge panel | `o/s`,`del/cl`; `d/r`/`pub` → `409 round_not_mutable` | panel + tipo + cobertura | `tie_resolved` (+ superseded) | orden/corte |
| M14 | Crear ronda | `POST /api/rounds` | admin/super | n/a | modalidad existe; tipo requerido en 3J | `round_created` | ninguna |
| M15 | Editar ronda | `PUT /api/rounds/:id` | admin/super | `d/r` completo; `o/s`/`del/cl` solo nombre/tiempos; `pub` → `409 round_not_mutable` | `expectedRoundVersion` | `round_updated` | config futura |
| M16 | Borrar ronda | `DELETE /api/rounds/:id` | admin/super | `d/r`, sin snapshot ni notas | `409 round_content_conflict`/`round_not_mutable` | `round_deleted` | unidad de resultado |
| M17 | Abrir ronda | `POST /api/rounds/:id/open` | admin/super | `d/r`,`open` | congela config + roster; `expectedRoundVersion` | `round_opened` | marco del resultado |
| M18 | Cerrar ronda | `POST /api/rounds/:id/close` | admin/super | `o/s`,`del` | quórum + deliberación; `409 round_deliberation_required`/`quorum_not_satisfied` | `round_closed` | resultado provisional |
| M19 | Publicar | `POST /api/rounds/:id/finalize` | admin/super | `closed`; `pub` idempotente | tipo + firma + integridad; `expectedRoundVersion` obligatorio | `round_result_published` | **crea autoridad** |
| M20 | Reabrir | `POST /api/rounds/:id/reopen` | superadmin | `del/cl`,`pub` | motivo ≥10; `expectedRoundVersion` obligatorio | `round_reopened`, `round_result_superseded` | retira autoridad |
| M21 | Emergencia quórum | `POST /api/rounds/:id/emergency-quorum-override` | admin/super | `o/s`,`del` | motivo; delega en close | `quorum_override_requested` | cierre forzado |
| M22 | Ready | `POST /api/rounds/:id/ready` | admin/super | `draft` | `expectedRoundVersion` | `round_status_changed` | ninguna |
| M23 | Draft | `POST /api/rounds/:id/draft` | admin/super | `ready` | sin snapshot/notas | `round_status_changed` | ninguna |
| M24 | Panel | `PUT /api/rounds/:id/panel` | admin/super | `d/r` | panel congelado después | `judge_panel_updated` | quórum |
| M25 | Bloquear panel | `POST /api/rounds/:id/panel/lock` | admin/super | `d/r` | — | `judge_panel_locked` | congela panel |
| M26 | Quórum | `PUT /api/rounds/:id/quorum` | admin/super | `d/r` | bloqueado tras lock | `quorum_updated` | publicabilidad |
| M27 | Reset | `POST /api/admin/reset` | superadmin | cualquiera | `reset_finality` + `forceReset` + motivo | `admin_reset` | borra notas, preserva artefactos |
| M28 | Restore | `POST /api/admin/restore` | superadmin | cualquiera | `reset_finality` + validación de artefactos; `forceReset` solo no publicadas | `admin_restore` | reemplaza estado |
| M29 | Backfill | `POST /api/admin/round-results/backfill` | superadmin | `published` sin artefacto | dry-run + motivo + respaldo | `round_result_backfill_executed` | crea `legacy_backfill` |
| M30 | Competencia | `PUT /api/competition` | admin/super | sin ronda con snapshot afectada | si afecta ronda congelada → `409 round_not_mutable` | `competition_updated` | escala/penalización |
| M31 | Categorías | `PUT /api/categories` | admin/super | sin ronda congelada afectada | `409 round_not_mutable` | `categories_updated` | pesos/ámbito |
| M32 | Criterios | `PUT /api/criteria` | admin/super | sin ronda congelada afectada | `409 round_not_mutable` | `criteria_updated` | pesos |
| M33 | Rúbricas | `POST /api/rubrics`; `PUT/DELETE /api/rubrics/:id`; `POST /api/rubrics/:id/clone`; `POST /api/rubrics/:id/lock`; `POST /api/rubrics/:rubricId/criteria`; `PUT/DELETE /api/rubrics/:rubricId/criteria/:criterionId`; `POST /api/rubrics/:rubricId/criteria/:criterionId/activate`; `POST /api/rubrics/:rubricId/criteria/:criterionId/deactivate`; `PUT /api/rubrics/:rubricId/criteria/reorder`; `PUT /api/rubrics/:rubricId/criteria-order` | admin/super | rúbrica no bloqueada | `409 round_not_mutable` | `rubric_*` | config futura |
| M34 | Penalizaciones | `POST /api/penalties`; `PUT/DELETE /api/penalties/:id`; `POST /api/penalties/:id/activate`; `POST /api/penalties/:id/deactivate`; `POST /api/penalties/:id/archive`; `PUT /api/penalties/reorder` | admin/super | — | `409 round_not_mutable` si afecta ronda | `penalty_definition_*` | penalización |
| M35 | Competencias/ediciones/reglamentos | `POST /api/competitions`; `PUT/DELETE /api/competitions/:id`; `POST /api/competitions/:id/deactivate`; `POST /api/competitions/:competitionId/editions`; `PUT/DELETE /api/editions/:id`; `POST /api/editions/:id/activate`; `POST /api/editions/:id/deactivate`; `POST /api/editions/:id/archive`; `POST /api/competitions/:competitionId/rulesets`; `PUT/DELETE /api/rulesets/:id`; `POST /api/rulesets/:id/archive`; `POST /api/rulesets/:rulesetId/versions`; `PUT/DELETE /api/ruleset-versions/:id`; `POST /api/ruleset-versions/:id/activate`; `POST /api/ruleset-versions/:id/lock`; `POST /api/ruleset-versions/:id/clone`; `POST /api/ruleset-versions/:id/archive` | admin/super | — | guards de engine | `competition_*`/`edition_*` | procedencia |
| M36 | Crear usuario | `POST /api/users` | superadmin | — | rol válido | `user_created` | actor futuro |
| M37 | Reemplazar usuarios | `PUT /api/users` | superadmin | — | último superadmin | `user_updated` | identidad |
| M38 | Presencia | `POST /api/judge/presence` | judge panel | `o/s` | panel | `judge_presence_updated` | quórum |
| M39 | Mensaje de debate | `POST /api/debate/messages` | judge/admin/super | `o/s`,`del` | ronda/panel | `debate_message_created` | no material |
| M40 | Revisión de nota | `POST /api/scores/review-requests`; `POST /api/scores/review-requests/:id/resolve` | judge/admin | `o/s` | — | `score_review_request_*` | no material |
| M41 | Exportar acta | `GET /api/admin/export` | admin/super | `published` con artefacto | solo publicadas; integridad | — (lectura) | acta |

Reglas:

- `isResultFinal(round)` bloquea M01–M06, M27/M28 sobre publicadas.
- `roster_frozen` bloquea M07–M10 si el participante está en `officialRoster` de una ronda
  con snapshot. **El predicado por participante gobierna sobre el estado global:** `d/r` es
  el estado permitido para la ruta, pero un participante protegido se rechaza aunque su
  ronda esté en `draft`; un participante no protegido se permite aunque otra ronda de la
  modalidad esté abierta.
- Las filas M07–M10 y M33–M35 se ejecutan por ruta concreta; los grupos `*` de la tabla son
  solo abreviaturas de la lista de §15.1, que enumera cada ruta.
- Los rechazos de M07–M10 emiten además `dancer_roster_change_rejected` u
  `official_absence_rejected`; el intento rechazado nunca escribe el estado.
- La regla de tokens de §9.1.1 gobierna: primera escritura puede no llevar token; una
  actualización siempre lo lleva.
- Ninguna ruta de esta matriz puede quedar sin `code` en un conflicto.

### 9.1.1 Código, scope y token por mutación

| # | Código/scope en conflicto | Token |
|---|---|---|
| M01 | `score_finality`, `published_result_immutable`, `score_revision_conflict`, `score_out_of_scale`, `penalty_out_of_range` / `score`, `score_finality`, `published_result`, `penalty_policy` | `expectedRevision` |
| M02 | `score_finality`, `published_result_immutable`, `score_revision_conflict` / `score_finality`, `published_result`, `score_revision` | `expectedRevision` |
| M03 | `score_finality`, `round_not_mutable` / `score_finality`, `round_status` | `expectedRoundVersion` |
| M04 | `published_result_immutable`, `score_finality`, `score_revision_conflict` / `published_result`, `score_finality` | `expectedRevision` |
| M05 | ídem M04 | `expectedRevision` |
| M06 | `score_finality` / `score_finality` | `expectedRoundVersion` |
| M07 | `roster_frozen`, `roster_content_conflict`, `dancer_invalid` / `roster_*` | `stateVersion` |
| M08 | `roster_frozen`, `score_finality` / `roster_frozen`, `score_finality` | `stateVersion` |
| M09 | `roster_frozen`, `dancer_invalid` / `roster_frozen`, `roster` | `stateVersion` |
| M10 | `roster_frozen`, `absence_revision_conflict`, `invalid_absence_payload` / `roster_frozen`, `absence_revision` | `expectedRevision` |
| M11 | `round_not_mutable` / `round_status` | — |
| M12 | `validation_failed` | — |
| M13 | `round_not_mutable`, `tie_resolution_invalid`, `round_type_conflict` / `tie_resolution`, `round_type` | `expectedResolvedAt` |
| M14 | `round_type_unresolved`, `validation_failed` | — |
| M15 | `round_not_mutable`, `round_version_conflict` / `round_status`, `round_version` | `expectedRoundVersion` |
| M16 | `round_not_mutable`, `round_content_conflict` | `expectedRoundVersion` |
| M17 | `round_not_mutable`, `round_version_conflict`, `roster_frozen` | `expectedRoundVersion` |
| M18 | `round_deliberation_required`, `quorum_not_satisfied`, `round_not_mutable` | `expectedRoundVersion` |
| M19 | `round_deliberation_required`, `round_type_unresolved`, `round_type_conflict`, `result_integrity_violation` | `expectedRoundVersion` |
| M20 | `round_not_mutable`, `round_version_conflict` | `expectedRoundVersion` |
| M21 | `round_deliberation_required`, `round_not_mutable`, `override_reason_required` | `expectedRoundVersion` |
| M22-M23 | `round_not_mutable`, `round_version_conflict` | `expectedRoundVersion` |
| M24-M26 | `round_not_mutable`, `round_version_conflict` | `expectedRoundVersion` |
| M27 | `reset_finality`, `reset_reason_required` | `stateVersion` |
| M28 | `reset_finality`, `state_shape_invalid`, `persistence_unavailable` | `stateVersion` |
| M29 | `state_shape_invalid`, `persistence_unavailable` | `stateVersion` |
| M30-M32 | `round_not_mutable`, `validation_failed` | `stateVersion` |
| M33-M35 | `round_not_mutable`, `validation_failed` | `stateVersion` |
| M36-M37 | `state_shape_invalid`, `validation_failed` | `stateVersion` |
| M38-M39 | `round_not_mutable`, `judge_not_in_panel` | — |
| M40 | `round_not_mutable` | `expectedRevision?` |
| M41 | `result_integrity_violation`, `result_not_available` | — |

Regla de tokens:

- `expectedRevision` es **opcional en la primera escritura** (no existe nota/ausencia) y
  **obligatorio en cualquier actualización**; si se envía en la primera, debe ser 0.
- `expectedRoundVersion` es obligatorio en M03, M06 y M15–M26.
- `expectedResolvedAt` es opcional en la primera resolución y obligatorio al reemplazarla.
- `expectedStateVersion` es obligatorio en M07–M09 y M27–M37 (M29 incluido); M10 usa
  `expectedRevision`. Se envía en el cuerpo.
- Si el token requerido falta o es inválido: `400 expected_version_invalid`.
- Las rutas sin token son idempotentes o no mutan autoridad (M11, M12, M14, M38–M41).

### 9.2 Corrección posterior a la publicación



```text
publicado vN
  → intención de corrección → 409 published_result_immutable
  → reapertura formal (superadmin, motivo ≥10)
  → corrección sobre ronda reabierta
  → nueva publicación vN+1 (firma recalculada, puede ser idéntica)
  → vN queda en history; vN.status='superseded' solo al publicar vN+1
```

- El artefacto publicado no se muta.
- La reapertura retira la autorización y supersede la resolución activa.
- `publicationHistory` registra la reapertura con `resultId`, `publicationId`,
  `resultVersion`, `kind` y motivo; no se añade una entrada al publicar.
- La nueva publicación crea un artefacto nuevo, con `supersedesResultId` y `publicationId`.

### 9.3 Reset

Se conserva `reset_finality` + `forceReset` + motivo + auditoría. Rondas, snapshots,
cualificaciones, historiales, resoluciones y `RoundResult` nunca se borran. `forceReset` puede
dejar una publicación degradada; se marca `publication_degraded` y la exportación la etiqueta.
La comprobación de pertenencia usa la identidad canónica de notas (`isScoreInRound`).

### 9.4 Restore

1. Validar forma, claves, `schemaVersion`, artefactos y snapshots **antes** de instalar.
2. Conservar exactamente la cadena de artefactos por ronda: mismo prefijo de versiones,
   mismos `resultId`/`version`/`materialSignature`/`history`; solo se admite el crecimiento
   append-only. El crecimiento solo es válido si la ronda está `published` y el nuevo
   artefacto es exactamente vN+1 `published` con `supersedesResultId` al último publicado.
   Si la ronda no está `published` (incluida `scoring` tras reapertura), el import debe ser
   **idéntico** al estado actual; no puede añadir artefactos ni `current`.
3. Si el import elimina, degrada o reordena un artefacto publicado, `409 reset_finality`;
   `forceReset` **no** lo permite.
4. Si cambia notas, roster, cualificación o snapshot de una ronda publicada, `409
   reset_finality`; la vía es reapertura.
5. `forceReset` solo afecta rondas no publicadas; exige motivo ≥10, respaldo verificado y
   auditoría `admin_restore`.
6. `appState.version = max(incoming.version, current.version) + 1`.
7. Un fallo de escritura devuelve `503 persistence_unavailable` con `correlationId`, sin ruta
   absoluta, y restaura el estado anterior.

### 9.5 Reapertura

- `current → history`, `current = null`, `lastPublishedResultId` se conserva.
- Si la ronda no tiene contenedor (nunca publicada), la reapertura **no** crea uno: `current`
  sigue `null`, no hay `lastPublishedResultId` y no se escribe historial de artefactos.
- El artefacto retirado **no** cambia de `status`; sigue `published` hasta vN+1.
- `round.status = 'scoring'`; `publishedAt` no se limpia.
- `publicationHistory` recibe una entrada `kind:'published_result'|'published_result_missing'|'closed_only'`.
  `PublicationHistoryEntry` se extiende con `resultId?`, `publicationId?`, `resultVersion?`,
  `kind`; las entradas antiguas se leen sin reescribirse.
- Resolución activa → `superseded` (`round_reopened`).
- No se recaptura snapshot ni roster.

### 9.6 `DEFERRED-3I-08`

`HG-3J-02` cierra por diseño `DEFERRED-3I-08` y lo amplía a `PUT /api/scores/:id`,
`POST /api/scores/administrative-correction`, ausencia oficial y `POST /api/admin/restore`.
La implementación debe actualizar `AGENTS.md` en el mismo trabajo para retirar la advertencia
de que el diferido sigue abierto. Mientras 3J no se implemente, el código conserva el
comportamiento actual y `AGENTS.md` conserva su advertencia.

---

## 10. Official Roster y Official Absence

### 10.1 Modelo de ausencia

`officialAbsence` es un **ledger administrativo** con ámbito:

```text
OfficialAbsenceLedgerEntry {
  declarationId, revision, action: 'confirmed' | 'revoked',
  scope: 'edition' | 'round',
  roundId?: string | null,
  categoryId, modalityId, editionId?, competitionId?,
  reason, timestamp, userId, userName,
  supersedesDeclarationId?: string | null
}

OfficialAbsenceRecord {
  confirmed,                       // espejo del ámbito edición
  confirmedByUserId, confirmedByUserName, confirmedAt, reason,
  history?: OfficialAbsenceLedgerEntry[],
  revision?, editionId?, competitionId?
}
```

- `scope:'edition'` significa todas las rondas de la modalidad del participante.
- `scope:'round'` exige `roundId` de la misma modalidad/categoría.
- `editionId` y `competitionId` son contexto, no selectores.
- `history` es append-only; revocar añade, no borra.
- `confirmed` es espejo de presentación; la autoridad es el ledger + snapshot.

Precedencia del resolver de ausencia por ronda:

```text
1. última declaración round del roundId (confirmada o revocada)
2. última declaración edition
3. registro legacy sin ledger
4. didNotShow legacy
5. null
```

`didNotShow` de juez es un canal **distinto**: `ScoreSubmission` por ronda/juez, capturado en
`open`/`scoring`, congelado al publicar, nunca escribe `officialAbsence` ni el roster.
**La ruta de ausencia oficial nunca escribe ni borra `Dancer.didNotShow`**, ni siquiera en
`scope:'edition'`; el espejo legacy se conserva solo para lectura. Una declaración
`legacy_did_not_show` en el snapshot es una proyección de lectura y no se escribe de vuelta.

Cada declaración incrementa `revision` (1..n por participante). El cliente envía
`expectedRevision`; un desfase responde `409 absence_revision_conflict` sin escritura. La
reconfirmación idéntica es idempotente (`changed:false`).

### 10.2 Congelación

`openRound` construye `officialRoster` con el resolver de §10.1 y lo guarda en el snapshot
antes de cambiar a `open`. Reglas:

- `officialRoster` presente ⇒ el resultado lee solo el roster; no `state.dancers`.
- `officialRoster` ausente ⇒ fallback legacy explícito (snapshot pre-3J).
- `officialRoster: []` ⇒ ronda sin participantes; no fallback.
- `reopenRound` no reconstruye el roster.
- `rosterRef` se deriva de `roundId + capturedAt`.

### 10.3 Mutabilidad y protección

```text
resolveFrozenRoster(round) = snapshot.officialRoster si existe; null si no
isRosterMutable(round)     = status in {draft, ready} && resolveFrozenRoster(round) === null
protectedParticipant(id)   = id aparece en resolveFrozenRoster de alguna ronda
```

Campos protegidos: `id`, `name`, `bibNumber`, `categoryId`, `modalityId`, `officialAbsence`,
`didNotShow`. `studioOrCountry` no está protegido.

- M07–M10 se rechazan con `409 roster_frozen` si el ámbito toca una ronda con roster
  congelado.
- `scope:'round'` sobre una ronda `draft`/`ready` se permite aunque otra ronda de la modalidad
  esté abierta.
- `scope:'edition'` exige que **todas** las rondas de la modalidad sean mutables.
- `POST /api/scores/transfer` usa la ausencia de la ronda de origen, no el booleano global.

### 10.4 Multi-ronda

| R1 | R2 | Acción | Resultado |
|---|---|---|---|
| open | draft | ausencia `scope:'round'` R2 | 200; R1 intacta; R2 la congela |
| open | draft | ausencia `scope:'edition'` | 409 `roster_frozen` |
| draft | draft | ausencia edición | 200; ambas la congelan |
| published | draft | revocar `scope:'round'` R2 | 200; R1 y su artefacto intactos |
| published | open | ausencia `scope:'round'` R2 | 409 `roster_frozen` |
| published | draft | revocar edición | 409; no hay revocación parcial de edición |

### 10.5 Postcondiciones

**AC-04:** confirmar/revocar una ausencia cuyo ámbito incluye una ronda con snapshot responde
`409 roster_frozen`; `dancers`, snapshots, `RoundResult`, `qualifications` y `version` quedan
deep-equal; se audita `official_absence_rejected`; no se emite `official_absence_confirmed`
ni `official_absence_revoked`.

**AC-05:** `POST /api/dancers`, `DELETE /api/dancers/:id` y `batch-import` que alteren un
campo protegido de un participante protegido responden `409 roster_frozen`; estado y
artefactos deep-equal; se audita `dancer_roster_change_rejected`. Cambiar solo
`studioOrCountry` se permite y audita `dancer_updated`.

---

## 11. Configuration Freeze

| Componente | Fuente | Uso |
|---|---|---|
| Escala | `snapshot.scoringScale` | validación y redondeo |
| Rúbrica | `snapshot.rubric` | criterios/pesos |
| Panel | `snapshot.judgePanel` | quórum/autorización |
| Penalizaciones | `snapshot.penaltyDefinitions` + `snapshot.penaltyPolicy` | `minPenalty`/`maxPenalty`/signo |
| Cupos | `snapshot.qualifyingSlots` | corte |
| Regla | `snapshot.qualificationRule` | clasificación |
| Ámbito | `snapshot.additionalMedalists` | premios |
| Roster | `snapshot.officialRoster` | identidad/ausencia |
| Tipo | `RoundResult.roundType` (S, firmado); `snapshot.roundType` solo validación | debate/resultado |
| Agregación | `snapshot.aggregation` | descriptor del método efectivo |

- `minPenalty`/`maxPenalty` se resuelven desde el snapshot; si falta, desde el reglamento de
  la ronda; si tampoco existe, `400 penalty_policy_unavailable`. No hay fallback `0.30`/`0`.
- `criteriaAggregation` y `judgePanelAggregation` permanecen inertes (`HG-3J-04B`).
- Un único helper resuelve `additionalMedalists` con precedencia snapshot → mapa → modalidad
  → categoría → 0.
- La rúbrica y la escala se resuelven solo desde la ronda objetivo; nunca desde otra ronda de
  la modalidad.

---

## 12. Server Enforcement

- `scaleMin`/`scaleMax`: validación server-side contra el snapshot; `400 score_out_of_scale`.
- `stepIncrements`: `400 score_step_invalid`.
- `minPenalty`/`maxPenalty`: `400 penalty_out_of_range`; sin política,
  `400 penalty_policy_unavailable`.
- Redondeo: una sola política (simétrica, `precisionDecimals`); servidor autoritativo;
  cliente solo muestra.
- `expectedRevision` por nota; `expectedRoundVersion` por ronda; `stateVersion` global.
- `isResultFinal` gobierna mutaciones; `isResultAuthoritative` gobierna lectura.

Roles:

| Operación | judge | admin | superadmin |
|---|---|---|---|
| Calificar su panel | sí | no | no |
| Corregir nota | no | sí, motivo | sí, motivo |
| Roster/ausencia | no | sí, si mutable | sí, si mutable |
| Abrir/cerrar/publicar | no | sí | sí |
| Reabrir | no | no | sí |
| Resolver empate | sí, panel | no | no |
| Reset/restore/backfill | no | no | sí |
| Auditoría | no | sí | sí |

---

## 13. Legacy y `roundType`

### 13.1 Dos resolvers, un solo valor firmado

```text
resolveMaterialRoundType({ roundType, modalityType })
  → { type: roundType ?? modalityType ?? null, source: 'round'|'modality'|'none' }
```

`S` es el valor material. En un artefacto nativo, `resultSignature` y
`RoundResult.roundType` usan `S`; en un `legacy_backfill`, usan el tipo histórico del binding
si existe (ADR-3J-023).

```text
resolveEffectiveRoundType({ round, modality, snapshot, rounds })
  → { type, source: 'round'|'legacy_modality'|'snapshot'|'none',
      unambiguous, reason? }
```

`resolveEffectiveRoundType` solo gobierna autorizaciones y diagnóstico; **nunca** se usa para
firmar, reconstruir, exportar ni calcular resultados.

### 13.2 Reglas

- Ronda moderna: `round.type` si válido; si no, `modality.roundType`; si no, `null`.
- Ronda legacy: `modality.roundType` si válido; si no, `null` para el valor material.
  `snapshot.roundType` solo puede informar `E` (diagnóstico/autorización); no cambia `S` ni la
  firma. Un `S` nulo no puede publicar un artefacto nativo.
- Nunca se asume `'final'` en el resolver.
- `snapshot.roundType` es copia de `round.type`; no se reescribe con el fallback.
- `RoundResult.roundType = S` para artefactos nativos; para `legacy_backfill` es el tipo del
  `resultBinding.projection.roundType` si existe, o `S` si no. `roundTypeEffective` es el valor
  firmado o `null`; nunca un valor distinto.
- `roundTypeSource` describe la fuente del valor firmado: `'round'`, `'modality'`, `'binding'`
  o `'none'`. `roundTypeUnambiguous = roundType !== null && E.unambiguous && E.type === roundType`.
- Publicación nativa exige `S !== null`, `E.type === S`, `E.unambiguous === true` y, si el
  snapshot tiene `roundType`, igualdad con `S`. Si no, `409 round_type_unresolved` o
  `409 round_type_conflict`.
- Backfill usa el `roundType` del binding 3I si existe; si no, `S`; marca `verified:false` y
  no habilita publicación ni resolución. Si el valor firmado es `null`, guarda
  `roundType:null`, `roundTypeSource:'none'`, `roundTypeUnambiguous:false`.
- Reconstrucción: `reconstructRound(result)` usa `result.roundType` verbatim.
- Una discrepancia de tipo es `round_type_conflict`; una firma que no reconstruye es
  `result_integrity_violation`.
- `isLegacyDefaultRound` no se modifica.

### 13.3 Compatibilidad

Las firmas 3I existentes se conservan: el valor firmado siempre fue
`round.type ?? modality.roundType`. No hay migración de datos.

---

## 14. Persistence

### 14.1 JSON

```text
roundResults?: Record<roundId, {
  current: CanonicalRoundResult | null,
  lastPublishedResultId: string,
  history: CanonicalRoundResult[]
}>
```

- Ausente ≠ `{}`: ausente = nunca hubo artefacto; `{}` = contenedor declarado vacío.
- `migrateState` hace **pass-through**: si la clave está presente, la valida y la conserva;
  si está ausente, **no** la sintetiza.
- Claves de contenedor exactas: `current`, `lastPublishedResultId`, `history`. `active` se
  rechaza.
- `current` puede ser `null`; `lastPublishedResultId` siempre apunta al último publicado.
- `history` es append-only, versiones contiguas 1..N, sin anidamiento.
- Un contenedor `{current:null, lastPublishedResultId:'', history:[]}` es inválido:
  contenedor existente exige al menos un artefacto.
- `lastPublishedResultId` es obligatorio y no vacío dentro de un contenedor existente.
- `raw_json` de cada artefacto es la autoridad del payload.
- `JSON.stringify` sin reordenar; el orden de arrays es dato.

### 14.2 SQLite

```sql
CREATE TABLE IF NOT EXISTS round_results (
  round_id        TEXT    NOT NULL COLLATE BINARY,
  version         INTEGER NOT NULL,
  slot            TEXT    NOT NULL,   -- 'current' | 'history'
  status          TEXT    NOT NULL,   -- 'published' | 'superseded'
  raw_json        TEXT    NOT NULL,
  insertion_order INTEGER NOT NULL,

  CONSTRAINT pk_round_results PRIMARY KEY (round_id, version),
  CONSTRAINT ck_rr_round  CHECK (length(round_id) > 0 AND round_id NOT LIKE '%@%'),
  CONSTRAINT ck_rr_version CHECK (version >= 1),
  CONSTRAINT ck_rr_slot CHECK (slot IN ('current','history')),
  CONSTRAINT ck_rr_status CHECK (status IN ('published','superseded')),
  CONSTRAINT ck_rr_current_published CHECK (slot <> 'current' OR status = 'published'),
  CONSTRAINT ck_rr_raw CHECK (json_valid(raw_json))
) WITHOUT ROWID;

CREATE UNIQUE INDEX IF NOT EXISTS ux_rr_current
  ON round_results (round_id) WHERE slot = 'current';
CREATE UNIQUE INDEX IF NOT EXISTS ux_rr_published
  ON round_results (round_id) WHERE status = 'published';
CREATE UNIQUE INDEX IF NOT EXISTS ux_rr_order
  ON round_results (insertion_order);
```

- Una fila por artefacto; `slot='current'` solo para `current`, `history` para el resto.
- `current = null` tras reapertura: todas las filas del grupo son `slot='history'`; la de
  mayor versión conserva `status='published'`.
- Como máximo un `current` y un `published` por ronda (índice parcial + normalizador).
- `PROYECTION_TABLES` incluye `round_results`; `state_layout` incluye `roundResults` solo si
  la clave está presente.
- Lectura: `ORDER BY insertion_order`; columnas contrastadas contra `raw_json`; discrepancia
  ⇒ `SqliteProjectionError`.
- `insertion_order` es un contador **global 0..N−1** asignado al reconstruir toda la
  proyección desde el estado (nunca incremental). La tabla se vacía y se reinserta completa en
  cada `persist()`/migración; el recorrido es `Object.keys(roundResults)` y, por ronda,
  `history[0..N-2]` y luego `current`. Por eso el índice único global no colisiona.
- `readCanonicalSnapshot` aplica `assertSupportedStateKeys`, `assertSupportedSchemaVersion` y
  `normalizeRoundResults` antes de devolver el estado; un `user_version > 3` falla.
- `raw_json` manda; las columnas son índices/constraints.
- `exportLegacyRelationalState` aborta si existe `round_results` sin `state_layout`.

### 14.3 Versionado

| Marcador | Valor 3J |
|---|---|
| `schemaVersion` de aplicación | 3 (sin cambio) |
| `state_snapshot.schema_version` | 1 (sin cambio) |
| `snapshot_format_version` | `'1'` (sin cambio) |
| `PRAGMA user_version` | 3 (2→3) |
| `_metadata.sqlite_schema_version` | `'3'` |

Abrir una base con `user_version > 3` falla con `sqlite_base_not_runtime_schema`.

### 14.4 Normalizador

`normalizeRoundResult()` / `normalizeRoundResults()` validan, no canonicalizan:

- ranking/cobertura/roster; `rank` entero o `null`; sin duplicados;
- `status`, versiones contiguas, sucesión inmediata, un solo `published`;
- `materialSignature` no vacía y reconstruible;
- `qualificationCut`/`debateTieGroups` bien formados;
- `snapshotRef`/`rosterRef` resolubles;
- `tieResolution` existente y coherente;
- `provenance`/`verified` coherentes;
- ids sin separadores reservados de la firma (`| : + @ ^ ; , =`) para artefactos **nativos**;
  un `legacy_backfill` puede conservar ids históricos con separadores y se marca
  `verified:false`.

Se aplica en lectura JSON, proyección SQLite, export, restore, backfill y
`readCanonicalSnapshot`. Un fallo es `state_shape_invalid` con ruta exacta, sin escritura.

### 14.5 Errores

Fallo de persistencia ⇒ `503 persistence_unavailable` + `code` + `correlationId`, sin ruta
absoluta ni stack; rollback de memoria; la auditoría forma parte de la operación.

---

## 15. API

### 15.1 Rutas y contratos

| Ruta | Actor | Éxito | Conflictos principales |
|---|---|---|---|
| `POST /api/scores` | judge panel | 200 nota | `score_finality`, `published_result_immutable`, `score_revision_conflict`, `score_out_of_scale`, `penalty_out_of_range` |
| `POST /api/scores/absent` | judge panel | 200 | `score_finality`, `published_result_immutable`, `score_revision_conflict` |
| `POST /api/scores/transfer` | admin/super | 200 | `score_finality`, `round_not_mutable` |
| `PUT /api/scores/:id` | admin/super | 200 | `published_result_immutable`, `score_finality`, `score_revision_conflict` |
| `POST /api/scores/administrative-correction` | admin/super | 200 | ídem |
| `DELETE /api/scores/:id` | superadmin | 200 | `score_finality` |
| `POST /api/dancers` | admin/super | 200 | `roster_frozen`, `roster_content_conflict`, `dancer_invalid` |
| `DELETE /api/dancers/:id` | admin/super | 200 | `roster_frozen`, `score_finality` |
| `POST /api/dancers/batch-import` | admin/super | 200 | `roster_frozen`, `dancer_invalid` |
| `POST /api/dancers/:id/official-absence` | admin/super | 200 | `roster_frozen`, `absence_revision_conflict`, `invalid_absence_payload` |
| `POST /api/podium/vote` | judge panel | 200 | `round_not_mutable` |
| `POST /api/podium/clear-alerts` | admin/super | 200 | — |
| `POST /api/podium/tie-resolution` | judge panel | 200 | `round_not_mutable`, `tie_resolution_invalid`, `round_type_conflict` |
| `POST /api/rounds/:id/open` | admin/super | 200 | `round_not_mutable`, `round_version_conflict` |
| `POST /api/rounds/:id/close` | admin/super | 200 | `round_deliberation_required`, `quorum_not_satisfied` |
| `POST /api/rounds/:id/finalize` | admin/super | 200 con `result` | `round_deliberation_required`, `round_type_unresolved`, `round_type_conflict`, `result_integrity_violation` |
| `POST /api/rounds` | admin/super | 201 | `round_type_unresolved` |
| `POST /api/rounds/:id/reopen` | superadmin | 200 | `round_not_mutable`, `round_version_conflict` |
| `PUT /api/rounds/:id` | admin/super | 200 | `round_not_mutable`, `round_version_conflict` |
| `DELETE /api/rounds/:id` | admin/super | 200 | `round_not_mutable`, `round_content_conflict` |
| `POST /api/rounds/:id/ready` | admin/super | 200 | `round_not_mutable`, `round_version_conflict` |
| `POST /api/rounds/:id/draft` | admin/super | 200 | `round_not_mutable`, `round_version_conflict` |
| `PUT /api/rounds/:id/panel` | admin/super | 200 | `round_not_mutable`, `round_version_conflict` |
| `POST /api/rounds/:id/panel/lock` | admin/super | 200 | `round_not_mutable`, `round_version_conflict` |
| `PUT /api/rounds/:id/quorum` | admin/super | 200 | `round_not_mutable`, `round_version_conflict` |
| `POST /api/rounds/:id/emergency-quorum-override` | admin/super | 200 | `round_deliberation_required`, `round_not_mutable`, `override_reason_required` |
| `PUT /api/competition` | admin/super | 200 | `round_not_mutable` |
| `PUT /api/categories` | admin/super | 200 | `round_not_mutable` |
| `PUT /api/criteria` | admin/super | 200 | `round_not_mutable` |
| `POST /api/rubrics`; `PUT/DELETE /api/rubrics/:id`; `POST /api/rubrics/:id/clone`; `POST /api/rubrics/:id/lock`; `POST /api/rubrics/:rubricId/criteria`; `PUT/DELETE /api/rubrics/:rubricId/criteria/:criterionId`; `POST /api/rubrics/:rubricId/criteria/:criterionId/activate`; `POST /api/rubrics/:rubricId/criteria/:criterionId/deactivate`; `PUT /api/rubrics/:rubricId/criteria/reorder`; `PUT /api/rubrics/:rubricId/criteria-order` | admin/super | 200 | `round_not_mutable`, `validation_failed` |
| `POST /api/penalties`; `PUT/DELETE /api/penalties/:id`; `POST /api/penalties/:id/activate`; `POST /api/penalties/:id/deactivate`; `POST /api/penalties/:id/archive`; `PUT /api/penalties/reorder` | admin/super | 200 | `round_not_mutable`, `validation_failed` |
| `POST /api/competitions`; `PUT/DELETE /api/competitions/:id`; `POST /api/competitions/:id/deactivate`; `POST /api/competitions/:competitionId/editions`; `PUT/DELETE /api/editions/:id`; `POST /api/editions/:id/activate`; `POST /api/editions/:id/deactivate`; `POST /api/editions/:id/archive`; `POST /api/competitions/:competitionId/rulesets`; `PUT/DELETE /api/rulesets/:id`; `POST /api/rulesets/:id/archive`; `POST /api/rulesets/:rulesetId/versions`; `PUT/DELETE /api/ruleset-versions/:id`; `POST /api/ruleset-versions/:id/activate`; `POST /api/ruleset-versions/:id/lock`; `POST /api/ruleset-versions/:id/clone`; `POST /api/ruleset-versions/:id/archive` | admin/super | 200 | `round_not_mutable`, `validation_failed` |
| `POST /api/users`, `PUT /api/users` | superadmin | 200 | `validation_failed`, `state_shape_invalid` |
| `POST /api/judge/presence` | judge panel | 200 | `round_not_mutable`, `judge_not_in_panel` |
| `POST /api/debate/messages` | judge/admin/super | 200 | `round_not_mutable` |
| `/api/scores/review-requests` (POST, resolve) | judge/admin | 200 | `round_not_mutable` |
| `GET /api/admin/export` | admin/super | 200 manifiesto | — |
| `GET /api/rounds/:id/result` | auth/panel | 200 | `404 result_not_available`, `409 result_integrity_violation` |
| `GET /api/rounds/:id/qualification` | admin/super; judge panel | 200 (admin `historical:true` si no publicada; judge solo publicada) | 403 `forbidden_role`/`judge_not_in_panel` |
| `POST /api/admin/reset` | superadmin | 200 | `reset_finality`, `reset_reason_required` |
| `POST /api/admin/restore` | superadmin | 200 | `reset_finality`, `state_shape_invalid`, `persistence_unavailable` |
| `POST /api/admin/round-results/backfill` | superadmin | 200 | `state_shape_invalid`, `persistence_unavailable` |
| `GET /api/state` | auth | 200 `JudgeStateDTO`/admin | — |
| `GET /api/audit` | admin/super | 200 | — |

### 15.1.1 Payloads de las rutas 3J

| Ruta | Request | Respuesta 200 |
|---|---|---|
| `POST /api/scores` | `{dancerId, roundId?, criteriaScores, penalty, penaltyDefinitionId?, reason?, idempotencyKey?, expectedRevision?}` | `{score, version, idempotent?}` |
| `POST /api/scores/absent` | `{dancerId, roundId?, criteriaIds, reason?, idempotencyKey?, expectedRevision?}` | `{score, version}` |
| `POST /api/scores/transfer` | `{scoreId, targetDancerId, reason, expectedRoundVersion}` | `{score, version}` |
| `PUT /api/scores/:id` | `{criteriaScores?, penalty?, penaltyDefinitionId?, didNotShow?, reason, expectedRevision}` | `{score, version}` |
| `POST /api/scores/administrative-correction` | `{dancerId, roundId, judgeId, criteriaScores?, penalty?, didNotShow?, reason, expectedRevision}` | `{score, version}` |
| `DELETE /api/scores/:id` | `{expectedRoundVersion}` | `{success:true, version}` |
| `POST /api/dancers` | `{id?, name, categoryId, modalityId, bibNumber?, studioOrCountry?, expectedStateVersion}` | `{dancer, version}` |
| `DELETE /api/dancers/:id` | `{expectedStateVersion}` | `{success:true, version}` |
| `POST /api/dancers/batch-import` | `{rows[], mode:'create'|'update', expectedStateVersion}` | `{created, updated, ignored, version}` |
| `POST /api/dancers/:id/official-absence` | `{confirmed:boolean, scope:'edition'|'round', roundId?, reason, expectedRevision?}` | `{changed, absence, appliesToRoundIds, version}` |
| `POST /api/podium/vote` | `{roundId?, roundKey, approved:boolean, notes?}` | `{vote, version}` |
| `POST /api/podium/clear-alerts` | `{voteIds:string[]}` | `{dismissed, version}` |
| `POST /api/podium/tie-resolution` | `{roundId, expectedResolvedAt?, method, resolvedRanking[], justificationNotes}` | `{resolution, version}` |
| `POST /api/rounds` | `{modalityId, categoryId?, name, type, sequenceOrder?, qualifyingSlots?, judgePanel?}` | `{round, version}` |
| `PUT /api/rounds/:id` | `{name?, sequenceOrder?, qualifyingSlots?, metadata?, expectedRoundVersion}` | `{round, version}` |
| `DELETE /api/rounds/:id` | `{expectedRoundVersion}` | `{success, version}` |
| `POST /api/rounds/:id/open` | `{expectedRoundVersion}` | `{round, snapshot, version}` |
| `POST /api/rounds/:id/close` | `{expectedRoundVersion, forceClose?, reason?}` | `{round, version}` |
| `POST /api/rounds/:id/ready` | `{expectedRoundVersion}` | `{round, version}` |
| `POST /api/rounds/:id/draft` | `{expectedRoundVersion}` | `{round, version}` |
| `PUT /api/rounds/:id/panel` | `{assignedJudgeIds, quorum?, headJudgeId?, authorizedPenaltyJudgeIds?, expectedRoundVersion}` | `{panel, version}` |
| `POST /api/rounds/:id/panel/lock` | `{expectedRoundVersion}` | `{panel, version}` |
| `PUT /api/rounds/:id/quorum` | `{quorum, expectedRoundVersion}` | `{quorum, version}` |
| `POST /api/rounds/:id/emergency-quorum-override` | `{reason, expectedRoundVersion}` | `{round, quorumResult, version}` |
| `POST /api/rounds/:id/finalize` | `{expectedRoundVersion, reason?}` | `{result, version}` |
| `POST /api/rounds/:id/reopen` | `{expectedRoundVersion, reason}` | `{round, previousResultId?, version}` |
| `GET /api/rounds/:id/result` | — | §15.2 (admin recibe `resultHistory` siempre) |
| `POST /api/admin/reset` | `{keepConfig:boolean, forceReset?:boolean, reason?, expectedStateVersion}` | `{removed, preserved, affectedRounds}` |
| `POST /api/admin/restore` | `{...estado, forceReset?:boolean, reason?, expectedStateVersion}` | `{restored, version, preservedResults}` |
| `POST /api/admin/round-results/backfill` | `{dryRun:boolean, roundIds?:string[], reason, expectedStateVersion}` | `{candidates, conflicts, integrityViolations, unresolved}` |
| `GET /api/admin/export` | `?roundIds=` | manifiesto §15.5 |
| Rutas de configuración (rúbricas, penalizaciones, competencias, ediciones, reglamentos, usuarios, presencia, debate, revisión) | Su payload actual + `expectedStateVersion` | `{..., version}` |

`expectedRevision` y `expectedResolvedAt` son opcionales solo en la primera escritura; en
actualizaciones son obligatorios. `expectedStateVersion` es obligatorio en M07–M09 y
M27–M37; M10 usa `expectedRevision`.

Campos desconocidos se rechazan con `validation_failed` salvo los que el contrato marque
explícitamente como ignorados (`officialAbsence` en `POST /api/dancers`).

### 15.2 `GET /api/rounds/:id/result`

Precedencia: 401 → 404 ronda → 403 juez fuera de panel → no publicado 404
`result_not_available` → published sin artefacto 404 `legacy:true` → published con artefacto
`verified:false` 404 `legacy:true` (`reason:'artifact_unverified'`) → integridad inválida 409
admin / 404 juez → 200.

200:

```json
{ "authoritative": true, "roundId", "roundStatus", "result", "resultId",
  "resultVersion", "publicationId", "publishedAt", "lastPublishedResultId",
  "resultHistory" }
```

- Juez: `result` con la lista cerrada de §16.1; sin `resultId`, `publicationId`,
  `materialSignature`, `integrity`, `provenance`, `verified`, `history`, `resultHistory`.
- Admin: artefacto completo + `resultHistory`.
- 404 de no publicado: `{code:'result_not_available', reason:'not_published', current:null}`;
  admin incluye `resultHistory` y `lastPublishedResultId`; juez no.
- Published sin artefacto: `reason:'artifact_missing', legacy:true`.
- Published con artefacto `verified:false`: `reason:'artifact_unverified', legacy:true`.
- 401: `{code:'unauthorized'}`.
- 403: `{code:'forbidden_role'|'judge_not_in_panel', conflict:{scope:'panel', roundId}}`.
- 409 integridad: `{code:'result_integrity_violation', conflict:{scope:'integrity',
  roundId}, details:{reason}}`; `details` solo admin; juez recibe
  `{code:'result_integrity_violation', conflict:{scope:'integrity', roundId}}`.

Vista exacta de `result` para juez:

```text
{
  roundId, version, publishedAt, roundType,
  ranking[{participantId, participantName, rank, tied, didNotShow,
           finalNetScore, judgeCount, isPodium, isRecognition, isQualified}],
  awarded[{participantId, rank, tied, didNotShow}],
  qualificationCut{slots, qualifiedParticipantIds, tieAtCut},
  tieResolution?{key, resolvedAt, statusAtPublication, appliedAtPublication}
}
```

### 15.3 Backfill

`POST /api/admin/round-results/backfill` con `{dryRun, roundIds?, reason}`. `dryRun` informa
candidatos, conflictos, violaciones y firmas. La ejecución exige motivo ≥10, respaldo y
auditoría; crea `version:1`, `history:[]`, `current:v1`, `lastPublishedResultId:v1`,
`provenance:'legacy_backfill'`, `verified:false`. No sobrescribe contenedores existentes; no se
ejecuta al arrancar. Como `verified:false`, `isResultAuthoritative` es falso: `GET /result`
responde `404 legacy:true` y la exportación lo etiqueta, aunque el artefacto exista.

### 15.4 Códigos

| HTTP | Código | Scope | Uso |
|---|---|---|---|
| 400 | `validation_failed` | — | forma de payload |
| 400 | `invalid_json` | — | body no JSON |
| 413 | `payload_too_large` | — | body excedido |
| 400 | `dancer_invalid` | roster | participante malformado |
| 400 | `invalid_absence_payload` | roster | ausencia malformada |
| 400 | `score_out_of_scale` | score | fuera de escala |
| 400 | `score_step_invalid` | score | paso inválido |
| 400 | `penalty_out_of_range` | penalty_policy | fuera de rango |
| 400 | `penalty_policy_unavailable` | penalty_policy | sin política |
| 400 | `rubric_unavailable` | rubric | sin rúbrica |
| 400 | `scoring_scale_unavailable` | scoring_scale | sin escala |
| 400 | `round_type_unresolved` | round_type | tipo no determinable |
| 400 | `reason_required` | — | motivo faltante |
| 400 | `expected_version_invalid` | round_version | token inválido |
| 400 | `idempotency_payload_mismatch` | idempotency | misma clave, distinto payload |
| 400 | `override_reason_required` | round_status | cierre forzado sin motivo |
| 401 | `unauthorized` | — | sin sesión |
| 403 | `forbidden_role` | — | rol |
| 403 | `judge_not_in_panel` | panel | panel |
| 403 | `participant_outside_round` | roster | ámbito |
| 404 | `round_not_found` | round_status | ronda |
| 404 | `participant_not_found` | roster | participante |
| 404 | `result_not_available` | not_available | sin artefacto |
| 409 | `round_version_conflict` | round_version | token obsoleto |
| 409 | `round_not_mutable` | round_status | estado |
| 409 | `round_deliberation_required` | round_deliberation | empate |
| 409 | `quorum_not_satisfied` | quorum | quórum |
| 409 | `score_finality` | score_finality | deliberating/closed |
| 409 | `published_result_immutable` | published_result | published |
| 409 | `score_revision_conflict` | score_revision | revisión |
| 409 | `score_missing` | score_missing | revisión sobre nota ausente |
| 409 | `round_content_conflict` | round_content | notas bloquean borrado |
| 409 | `roster_frozen` | roster_frozen | roster congelado |
| 409 | `roster_content_conflict` | roster_content | identidad |
| 409 | `absence_revision_conflict` | absence_revision | revisión de ausencia |
| 409 | `tie_resolution_invalid` | tie_resolution | cobertura |
| 409 | `round_type_conflict` | round_type | tipos discrepan |
| 409 | `result_integrity_violation` | integrity | firma/artefacto |
| 409 | `reset_finality` | reset_finality | finalidad |
| 409 | `state_shape_invalid` | state_shape | import |
| 503 | `persistence_unavailable` | persistence | escritura |
| 503 | `state_database_missing` | persistence | arranque |
| 500 | `internal_error` | — | fallback no clasificado |

Todo 409/400 de estas rutas lleva `code` y, cuando aplica, `conflict.scope`. Los fallbacks
`respondWithRoundError` e `apiErrorHandler` deben emitir `500 internal_error` con código; no
se permite un 409 sin código ni un estado inferido de prosa. Se elimina
`getDomainErrorStatus` como fuente de status.

### 15.4.1 Matriz ruta → condición

| Ruta | Condición | HTTP/code | Scope | `conflict` fields |
|---|---|---|---|---|
| `PUT /api/scores/:id` | ronda published | 409 `published_result_immutable` | `published_result` | roundId, resultId, roundStatus |
| `PUT /api/scores/:id` | ronda deliberating/closed | 409 `score_finality` | `score_finality` | roundId, roundStatus |
| `PUT /api/scores/:id` | revisión obsoleta | 409 `score_revision_conflict` | `score_revision` | expectedRevision, currentRevision |
| `POST /api/scores` | nota fuera de escala | 400 `score_out_of_scale` | `score` | criterionId, min, max, value |
| `POST /api/scores` | revisión sobre nota ausente | 409 `score_missing` | `score_missing` | expectedRevision |
| `POST /api/scores` | paso inválido | 400 `score_step_invalid` | `score` | criterionId, step, value |
| `POST /api/scores` | ronda deliberating/closed | 409 `score_finality` | `score_finality` | roundId, roundStatus |
| `POST /api/scores` | revisión obsoleta | 409 `score_revision_conflict` | `score_revision` | expectedRevision, currentRevision |
| `POST /api/scores/absent` | revisión obsoleta | 409 `score_revision_conflict` | `score_revision` | expectedRevision, currentRevision |
| `POST /api/scores/administrative-correction` | ronda published | 409 `published_result_immutable` | `published_result` | roundId, resultId |
| `DELETE /api/scores/:id` | deliberating/closed/published | 409 `score_finality` | `score_finality` | roundId, roundStatus |
| `POST /api/dancers` | payload inválido | 400 `dancer_invalid` | `roster` | fields |
| `DELETE /api/dancers/:id` | notas en ronda final | 409 `score_finality` | `score_finality` | roundId, scoreIds |
| `POST /api/dancers/:id/official-absence` | payload inválido | 400 `invalid_absence_payload` | `roster` | fields |
| `POST /api/scores` | ronda published | 409 `published_result_immutable` | `published_result` | roundId, resultId |
| `POST /api/scores/absent` | ronda published | 409 `published_result_immutable` | `published_result` | roundId, resultId |
| `POST /api/scores/absent` | ronda deliberating/closed | 409 `score_finality` | `score_finality` | roundId, roundStatus |
| `POST /api/scores/transfer` | origen/destino no mutable | 409 `score_finality` | `score_finality` | sourceRoundId, targetRoundId |
| `POST /api/dancers` | participante protegido | 409 `roster_frozen` | `roster_frozen` | participantId, changedFields, rounds |
| `DELETE /api/dancers/:id` | participante protegido | 409 `roster_frozen` | `roster_frozen` | participantId, rounds |
| `POST /api/dancers/batch-import` | fila protegida | 409 `roster_frozen` | `roster_frozen` | participantIds, rounds |
| `POST /api/dancers/:id/official-absence` | ámbito congelado | 409 `roster_frozen` | `roster_frozen` | participantId, declaredScope, rounds |
| `POST /api/dancers/:id/official-absence` | revisión obsoleta | 409 `absence_revision_conflict` | `absence_revision` | expectedRevision, currentRevision |
| `POST /api/podium/vote` | ronda published | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/podium/clear-alerts` | voteIds inválidos | 400 `validation_failed` | — | fields |
| `POST /api/rounds` | tipo no determinable | 400 `round_type_unresolved` | `round_type` | modalityId, reason |
| `POST /api/rounds` | payload inválido | 400 `validation_failed` | — | fields |
| `POST /api/rounds/:id/open` | estado no mutable | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/rounds/:id/close` | quórum insuficiente | 409 `quorum_not_satisfied` | `quorum` | roundId, required, evaluated |
| `POST /api/rounds/:id/ready` | estado no draft | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/rounds/:id/draft` | estado no ready | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `PUT /api/rounds/:id` | estado no editable | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `DELETE /api/rounds/:id` | con notas | 409 `round_content_conflict` | `round_content` | roundId, scoreIds |
| `PUT /api/rounds/:id/panel` | panel bloqueado | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/rounds/:id/panel/lock` | estado no mutable | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `PUT /api/rounds/:id/quorum` | panel bloqueado | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/rounds/:id/emergency-quorum-override` | sin motivo | 400 `override_reason_required` | `round_status` | minLength |
| `POST /api/admin/reset` | deja publicada sin notas | 409 `reset_finality` | `reset_finality` | affectedRounds |
| `POST /api/admin/round-results/backfill` | artefacto inválido | 409 `state_shape_invalid` | `state_shape` | path |
| `GET /api/rounds/:id/qualification` | juez no publicado/fuera de panel | 403 `forbidden_role`/`judge_not_in_panel` | `panel` | roundId |
| `GET /api/rounds/:id/qualification` | juez en ronda publicada `verified:false` | 403 `forbidden_role` | `panel` | roundId |
| `PUT /api/competition`; `PUT /api/categories`; `PUT /api/criteria`; rutas de rúbricas/penalizaciones/competencias | ronda congelada afectada | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/users`; `PUT /api/users` | payload inválido | 400 `validation_failed` | — | fields |
| `POST /api/judge/presence` | fuera de panel | 403 `judge_not_in_panel` | `panel` | roundId |
| `POST /api/debate/messages` | ronda no mutable | 409 `round_not_mutable` | `round_status` | roundId |
| `POST /api/scores/review-requests` | ronda no mutable | 409 `round_not_mutable` | `round_status` | roundId |
| `POST /api/scores` | penalización fuera de rango | 400 `penalty_out_of_range` | `penalty_policy` | minPenalty, maxPenalty, value |
| `POST /api/scores` | ronda published | 409 `published_result_immutable` | `published_result` | roundId, resultId |
| `POST /api/scores/absent` | ronda published | 409 `published_result_immutable` | `published_result` | roundId, resultId |
| `POST /api/scores/absent` | deliberating/closed | 409 `score_finality` | `score_finality` | roundId, roundStatus |
| `POST /api/scores/transfer` | origen/destino no mutable | 409 `score_finality` | `score_finality` | sourceRoundId, targetRoundId, status |
| `POST /api/dancers` | participante protegido | 409 `roster_frozen` | `roster_frozen` | participantId, changedFields, rounds |
| `POST /api/dancers` | identidad cambiada | 409 `roster_content_conflict` | `roster_content` | participantId, changedFields |
| `DELETE /api/dancers/:id` | participante protegido | 409 `roster_frozen` | `roster_frozen` | participantId, rounds |
| `POST /api/dancers/batch-import` | cualquier fila protegida | 409 `roster_frozen` | `roster_frozen` | participantIds, rounds |
| `POST /api/dancers/:id/official-absence` | ámbito toca roster congelado | 409 `roster_frozen` | `roster_frozen` | participantId, declaredScope, rounds |
| `POST /api/scores/transfer` | origen/destino published | 409 `round_not_mutable` | `round_status` | sourceRoundId, targetRoundId |
| `POST /api/scores/transfer` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `DELETE /api/scores/:id` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `DELETE /api/rounds/:id` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `POST /api/rounds/:id/close` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `POST /api/rounds/:id/finalize` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `POST /api/rounds/:id/emergency-quorum-override` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `POST /api/scores/administrative-correction` | deliberating/closed | 409 `score_finality` | `score_finality` | roundId, roundStatus |
| `POST /api/scores/administrative-correction` | revisión obsoleta | 409 `score_revision_conflict` | `score_revision` | expectedRevision, currentRevision |
| `POST /api/dancers/batch-import` | payload inválido | 400 `dancer_invalid` | `roster` | row, fields |
| `POST /api/podium/tie-resolution` | tipo contradictorio | 409 `round_type_conflict` | `round_type` | roundId, materialType, effectiveType |
| `PUT /api/rounds/:id` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `DELETE /api/rounds/:id` | estado no draft/ready | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/rounds/:id/open` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `POST /api/rounds/:id/open` | roster ya congelado | 409 `roster_frozen` | `roster_frozen` | roundId |
| `POST /api/rounds/:id/close` | empate sin resolución | 409 `round_deliberation_required` | `round_deliberation` | roundId, reason |
| `POST /api/rounds/:id/close` | estado no mutable | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/rounds/:id/finalize` | tipo no determinable | 409 `round_type_unresolved` | `round_type` | roundId, reason |
| `POST /api/rounds/:id/reopen` | estado no reabrible | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/rounds/:id/emergency-quorum-override` | empate sin resolución | 409 `round_deliberation_required` | `round_deliberation` | roundId, reason |
| `POST /api/rounds/:id/emergency-quorum-override` | estado no mutable | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/rounds/:id/ready`; `POST /api/rounds/:id/draft`; `PUT /api/rounds/:id/panel`; `POST /api/rounds/:id/panel/lock`; `PUT /api/rounds/:id/quorum` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `POST /api/admin/reset` | motivo corto | 400 `reset_reason_required` | `reset_finality` | minLength |
| `POST /api/admin/round-results/backfill` | fallo de escritura | 503 `persistence_unavailable` | `persistence` | correlationId |
| `PUT /api/competition`; `PUT /api/categories`; `PUT /api/criteria`; rutas de configuración | payload inválido | 400 `validation_failed` | — | fields |
| `POST /api/users`; `PUT /api/users` | forma inválida | 409 `state_shape_invalid` | `state_shape` | path |
| `GET /api/rounds/:id/result` | artefacto `verified:false` | 404 `result_not_available` | `not_available` | roundId, reason='artifact_unverified', legacy=true |
| `POST /api/podium/tie-resolution` | published/draft/ready | 409 `round_not_mutable` | `round_status` | roundId, roundStatus |
| `POST /api/podium/tie-resolution` | cobertura/permutación | 409 `tie_resolution_invalid` | `tie_resolution` | roundId, group, missing, extra |
| `POST /api/podium/tie-resolution` | tipo no determinable | 400 `round_type_unresolved` | `round_type` | roundId, reason |
| `POST /api/rounds/:id/finalize` | empate sin resolución válida | 409 `round_deliberation_required` | `round_deliberation` | roundId, reason, resolutionStatus |
| `POST /api/rounds/:id/finalize` | tipo contradictorio | 409 `round_type_conflict` | `round_type` | roundId, materialType, effectiveType, snapshotType |
| `POST /api/rounds/:id/finalize` | firma/corte incoherente | 409 `result_integrity_violation` | `integrity` | roundId, reason |
| `POST /api/rounds/:id/reopen` | motivo corto | 400 `reason_required` | — | minLength |
| `POST /api/rounds/:id/reopen` | versión obsoleta | 409 `round_version_conflict` | `round_version` | expected, current |
| `POST /api/admin/restore` | artefacto degradado/eliminado | 409 `reset_finality` | `reset_finality` | affectedRounds |
| `POST /api/admin/restore` | forma inválida | 409 `state_shape_invalid` | `state_shape` | path |
| `POST /api/admin/restore` | fallo de escritura | 503 `persistence_unavailable` | `persistence` | correlationId |
| `GET /api/rounds/:id/result` | no publicado | 404 `result_not_available` | `not_available` | roundId, reason |
| `GET /api/rounds/:id/result` | published sin artefacto | 404 `result_not_available` | `not_available` | roundId, reason='artifact_missing', legacy=true |
| `GET /api/rounds/:id/result` | integridad inválida | 409 `result_integrity_violation` | `integrity` | roundId, reason |
| `GET /api/admin/export` | ronda no publicada | 404 `result_not_available` | `not_available` | roundIds |
| `GET /api/admin/export` | artefacto verificado falso | 404 `result_not_available` | `not_available` | roundId, legacy |
| `GET /api/admin/export` | firma inválida | 409 `result_integrity_violation` | `integrity` | roundId, reason |

Cada fila es directamente convertible en un test de integración. La tabla cubre todas las
rutas de la matriz §9.1; un conflicto nuevo exige actualizar §15.4 y esta tabla.

### 15.5 Exportación

`GET /api/admin/export` (admin/superadmin) devuelve solo rondas `published` con
`isResultAuthoritative` verdadero. Manifiesto:

```json
{
  "schemaVersion": 3,
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "verificationScope": "artifact_integrity",
  "publishedOnly": true,
  "rounds": [{"roundId": "r1", "resultId": "r1@v1", "resultVersion": 1,
              "materialSignature": "round=r1|...", "contentHash": "sha256:..."}],
  "excluded": [{"roundId": "r2", "reason": "not_published"}],
  "contentHash": "sha256:..."
}
```

`contentHash` es SHA-256 del contenido canónico; cada `contentHash` de ronda se calcula con el
mismo serializador canónico. Una firma no reconstruible bloquea la exportación con
`409 result_integrity_violation`. Un `legacy_backfill` `verified:false` se excluye y se
etiqueta. No existe exportación server-side para jueces.

---

## 16. Security

### 16.1 Frontera de información

| Dato | judge | admin | superadmin |
|---|---|---|---|
| Notas propias | sí | n/a | n/a |
| Notas ajenas | **no** | sí | sí |
| Votos ajenos | **no** | sí | sí |
| Presencia ajena | **no** | sí | sí |
| `resultSignature`/`resultBinding` | **no** | sí | sí |
| `qualificationCut` de su ronda publicada | sí (lista cerrada) | sí | sí |
| `RoundResult` completo | vista de su ronda | sí | sí |
| Auditoría | no | sí | sí |
| `officialAbsence.reason/history` | **no** | sí | sí |

### 16.2 `JudgeStateDTO`

`GET /api/state` con `role='judge'` devuelve **exactamente**:

```text
JudgeStateDTO {
  schemaVersion?, version, competition?, editions[], rulesetVersions[],
  penaltyDefinitions[], criteria[], categories[], dancers[], users[],
  rounds[], roundSnapshots{},
  scores[],                 // judgeId === session.userId
  podiumVotes[],            // judgeId === session.userId
  debateMessages[],         // solo rondas de su panel
  tieResolutions{},         // allowlist; solo su panel
  scoreReviewRequests[],    // propias
  dismissedDebateVoteIds[], // propias
  debateAlerts[],           // derivado
  panelSignals{},           // derivado
  podiumAggregates{}        // derivado
}
```

Campos exactos:

- `scores`: `id, roundId?, dancerId, judgeId, judgeName, criteriaScores, penalty,
  penaltyReason?, totalCriteria, finalScore, timestamp, confirmed, didNotShow?,
  didNotShowReported?, revision?, idempotencyKey?, isAdministrativeCorrection?,
  administrativeCorrection*`.
- `podiumVotes`: `id, roundId?, roundKey, judgeId, judgeName, approved, notes?, timestamp`.
- `debateMessages`: `id, roundId?, roundKey, userId, userName, userRole, message, timestamp,
  isConvocation?`; solo panel.
- `tieResolutions`: `{roundId?, method, participatingJudgeIds, resolvedRanking,
  justificationNotes, resolvedAt, status?}`; sin `resultBinding`, `resultSignature`,
  `snapshotRef`, `history`.
- `rounds`: `id, categoryId?, modalityId, name, type, sequenceOrder, status,
  rulesetVersionId, legacyRoundKey?, isPanelLocked?, closedAt?, publishedAt?,
  judgePanel{roundId, assignedJudgeIds}, medalScope?, deliberation?, snapshot?`.
- `roundSnapshots`: `roundId, capturedAt, rulesetVersionId, rulesetVersionName?, roundType?,
  roundName?, rubricSource?, scoringScale, penaltyDefinitions, rubric,
  judgePanel{roundId, assignedJudgeIds}`; **sin** `officialRoster`,
  `qualifyingSlots`, `qualificationRule`, `additionalMedalists`, `metadata`.
- `categories`: `id, editionId?, name, order, minScore?, maxScore?, maxPenalty?,
  usesBibNumber?, medalScope?{lastAwardedRank}, modalities[]`; modalidad `id, categoryId,
  name, order, roundType?, assignedJudgeIds?, minScore?, maxScore?, maxPenalty?,
  usesBibNumber?, medalScope?{lastAwardedRank}`.
- `competition`: `minScore, maxScore, stepIncrements?, maxPenalty?, usesBibNumber?`.
- `dancers`: `id, bibNumber?, name, categoryId, modalityId, studioOrCountry?, didNotShow?,
  officialAbsence?{confirmed}`. `confirmed` es el espejo de ámbito edición; una ausencia
  `scope:'round'` no se expone aquí y solo se refleja en el resultado (`didNotShow`/ranking).
- `users`: `id, username, name, role, judgeIndex?`.
- `competition`: solo escala/política; `editions`: sin `additionalMedalists`/`metadata`;
  `rulesetVersions`: `id, rulesetId, versionNumber, name, status?, isLocked, scoringScale,
  penaltyPolicy, rubricId?, penaltyDefinitionIds?, createdAt`.

Derivados:

```text
debateAlerts[] = { voteId, roundId?, roundKey, judgeName, notes?, timestamp }
panelSignals{} = { roundId?, roundKey, categoryId, modalityId, status, panelSize,
  expectedDancerId, expectedDancerName, activeJudgeCount, alignedCount,
  divergentCount, windowMs, lastActivityAt,
  votes{approvedCount, debateRequestedCount, totalVotes, lastVoteAt},
  dancerSignals?{dancerId:{scoredByOthers, absentByOthers}} }
podiumAggregates{} = { roundId?, roundKey, categoryId, modalityId,
  source:'published_result'|'provisional'|'legacy_provisional',
  status, resultVersion?, publishedAt?, roundType, lastAwardedRank,
  ranking[{participantId, participantName, rank, tied, didNotShow,
           finalNetScore, judgeCount, isPodium, isRecognition, isQualified?}],
  awarded[], tieResolution?, computedAt }
```

Reglas:

- `podiumAggregates` solo para `deliberating`/`closed` (`provisional`), `published` con
  artefacto (`published_result`, copia del artefacto) o modalidad legacy; **no** para
  `draft/ready/open/scoring` ni `published` sin artefacto. Claves limitadas a rondas cuyo
  panel efectivo contiene al juez.
- `provisional` no expone `isQualified`. `isQualified` solo aparece en `published_result` de
  su ronda.
- `panelSignals` excluye al propio juez de los conteos; `windowMs = 30 min`.
- `debateAlerts` solo votos `approved:false` del panel, sin `judgeId` ni puntajes.
- `dismissedDebateVoteIds` son los votos descartados **por este juez** (`dismissedByUserId`
  cuando exista) y un subconjunto de `debateAlerts`/votos propios.
- `rounds[].snapshot`, cuando exista, usa la misma proyección que `roundSnapshots`; el
  saneamiento de `officialRoster` se aplica en ambas rutas.
- Prohibidos en cualquier profundidad: `materialSignature`, `resultSignature`,
  `resultBinding`, `signatureVersion`, `integrity`, `resultId`, `publicationId`,
  `snapshotRef`, `qualifiedParticipantIds`, `judgeBreakdown`, `judgeScores`,
  `passwordHash`, `quorum`, `headJudgeId`, `authorizedPenaltyJudgeIds`,
  `qualificationRule`, `qualifyingSlots`, `additionalMedalists`, `metadata`,
  `publicationHistory`, `officialRoster`, `officialAbsence.history/reason/actores`.
- Un objeto con `judgeId` siempre tiene `judgeId === session.userId`.
- `buildJudgeStateDto` es pura, no muta el estado y es la única productora.
- Admin/superadmin reciben el estado completo (excepto `processedOperations`/`auditLog`) y
  `roundResults` con firmas.

### 16.3 Escritura

Identidad desde sesión; sin `applyResolution`; sin endpoints de reactivación; exportación
admin-only en servidor; `tieResolutions` allowlist también en `history`.

### 16.4 Auditoría: nueve mutaciones

| ID | Ruta | Acción | `roundId` | `previousValue` | `newValue` |
|---|---|---|---|---|---|
| AUDIT-3J-01 | `POST /api/scores` | `score_submission`/`score_conflict_resolved` | sí | revisión, criterios, penalización, final, `didNotShow` | ídem + idempotencia |
| AUDIT-3J-02 | `POST /api/scores/absent` | `absence_reported` | sí | revisión, criterios, final | `didNotShow:true`, revisión |
| AUDIT-3J-03 | `POST /api/scores/transfer` | `score_reassigned` | sí | dancer/nota/revisión/juez | destino, `transferredFrom`, motivo |
| AUDIT-3J-04 | `PUT /api/scores/:id` | `score_override` | sí | revisión, criterios, penalización, final, `didNotShow` | ídem + motivo |
| AUDIT-3J-05 | `POST /api/scores/administrative-correction` | `score_override` | sí | ídem + admin flag | ídem + motivo |
| AUDIT-3J-06 | `DELETE /api/scores/:id` | `score_deleted` | sí | nota completa | ∅ |
| AUDIT-3J-07 | `POST /api/podium/tie-resolution` | `tie_resolved` (+superseded) | sí | ranking/firma previa | ranking/firma nueva |
| AUDIT-3J-08 | `POST /api/rounds/:id/finalize` | `round_result_published` | sí | estado/versión previa | `resultId`, firma, corte |
| AUDIT-3J-09 | `POST /api/rounds/:id/reopen` | `round_result_superseded` | sí | `currentResultId` | resultado retirado, motivo |

Acciones adicionales obligatorias: `podium_vote_cast`, `debate_alert_dismissed`,
`judge_presence_updated`, `debate_message_created`, `dancer_created/updated/deleted`,
`official_absence_revoked`, `official_absence_rejected`, `dancer_roster_change_rejected`,
`competition_updated`, `categories_updated`, `criteria_updated`, `user_created/updated`,
`admin_restore`, `round_result_backfill_executed`.

Todas con `userId`, `userName`, `userRole`, `timestamp`, `roundId` cuando aplique y
`previousValue`/`newValue`. Un fallo de auditoría falla la operación. No hay endpoints de
edición/borrado.

`AuditActionType` debe **añadir los miembros que falten** (sin duplicar los existentes):

```text
round_result_published, round_result_superseded, round_result_backfill_executed,
podium_vote_cast, debate_alert_dismissed, judge_presence_updated, debate_message_created,
dancer_created, dancer_updated, dancer_deleted, official_absence_revoked,
official_absence_rejected, dancer_roster_change_rejected, competition_updated,
categories_updated, criteria_updated, user_created, user_updated, admin_restore
```

- `round_result_published` sustituye la emisión de `round_published` en la ruta de
  finalización; `round_published` se conserva en el tipo para datos históricos.
- `score_override` incluye `newValue.correctionKind:'in_place'|'administrative'`.
- `tie_resolved` y `tie_resolution_superseded` conservan sus nombres.
- Se prohíbe escribir auditoría fuera de `appendAuditEntry()`; los escritores directos
  existentes (`judgePanelEngine`, `penaltyDefinitionEngine`) se migran y se prueban.
- `official_absence_confirmed` **no** puede emitirse para una revocación.



---

## 17. Tests

### 17.1 Suites

| Fichero | Cobertura |
|---|---|
| `test/step3j_result_authority.test.ts` | creación v1, lectura, no recálculo, inmutabilidad, espejo, firma |
| `test/step3j_finality_guards.test.ts` | corrección, reopen, restore, reset, roster, ausencia |
| `test/step3j_material_signature.test.ts` | determinismo, cobertura, permutación, `tiedScore`, `roundType` |
| `test/step3j_roster_and_config_freeze.test.ts` | roster, ausencia multi-ronda, `scaleMin`, `minPenalty`, ámbito, redondeo |
| `test/step3j_judge_isolation.test.ts` | `JudgeStateDTO` ausencia/presencia, agregados, HTTP, admin |
| `test/step3j_audit_and_errors.test.ts` | nueve auditorías, acciones adicionales, códigos, 503 |
| `test/step3j_persistence_round_trip.test.ts` | JSON/SQLite, `roundResults`, normalizador, restore |
| `test/step3j_legacy_effective_type.test.ts` | dos resolvers, `S`, conflictos, backfill |
| `test/step3j_recovery_and_bootstrap.test.ts` | arranque sin DB, restore verificado |
| `test/step3j_export_manifest.test.ts` | solo publicadas, hash, integridad |
| `test/regression_3i_result_authority_invariants.test.ts` | red 3I independiente |
| `test/browser/step3j_result_authority_client.test.ts` | cliente, banner, sin fugas |

### 17.2 Casos mínimos

1. `slots=1`, empate 1–2, sin resolución: ambos clasifican, `tieAtCut=true`.
2. Ídem con resolución A=1/B=2: ambos clasifican, orden A/B, firma idéntica al caso 1.
3. Ídem resolución inversa: misma membresía y firma; solo cambia el orden.
4. `qualification.qualifiedParticipantIds == qualificationCut.qualifiedParticipantIds`.
5. Publicar v1; reabrir: `current=null`, v1 en history, `GET /result` 404 admin con
   historial, juez sin historial.
6. Publicar v2: v1 superseded, `supersededByResultId`, `current=v2`, historial.
7. Corrección en published: 409 y artefacto deep-equal.
8. Restore con artefacto eliminado/degradado: 409; `forceReset` no lo permite.
9. `POST/DELETE/batch-import` sobre protegido: 409 `roster_frozen`; cambio no protegido 200.
10. Ausencia R2 con R1 abierta: 200; R1 deep-equal.
11. Ausencia edición con R1 abierta: 409.
12. `didNotShow` hasta fin de scoring; no crea ausencia oficial.
13. `GET /api/state` juez: key-set exacto, sin notas/votos/presencia ajenos, con agregados.
14. Nueve auditorías con `roundId` y antes/después.
15. Firma no cambia por `tiedScore`/timestamps/orden; `roundType` legacy sin `type` se
    reconstruye.
16. `GET /result` published sin artefacto: 404 `legacy:true`; mutaciones siguen 409.
17. Round-trip JSON/SQLite ausente vs `{}`; `history` ordenado; `slot` correcto.
18. Normalizador rechaza firma no reconstruible, `active` en contenedor, contenedor vacío
    (`current:null,lastPublishedResultId:''`), versiones no contiguas, dos published y
    `insertion_order` no contiguo.
19. `migrateState` pass-through; malformado rechazado sin borrar auditoría.
20. Fallo de persistencia: 503 sin ruta.
21. Arranque sin DB: fail-closed salvo bootstrap.
22. Export solo publicadas + manifiesto verificable.
23. F-08: suite sin `server_db.json`.
24. F-10: sin `node:sqlite` falla explícitamente.
25. Revertir 3I hace fallar la red independiente.
26. CI diseñado; `engines` añadido.
27. Cada ruta de §15.4.1 devuelve el `{status, code, scope}` esperado; ningún 409/400 de las
    rutas afectadas queda sin `code`; `getDomainErrorStatus` no decide ningún status.
28. Revocar una ausencia oficial no altera `Dancer.didNotShow` ni las notas de juez; el
    `didNotShow` histórico permanece y no crea una declaración oficial.
29. `RoundResult` con `verified:false` (backfill) no es autoritativo: `GET /result` 404
    `legacy:true`; las mutaciones siguen 409 por `isResultFinal`.
30. Ningún escritor de auditoría evita `appendAuditEntry()`; `judgePanelEngine` y
    `penaltyDefinitionEngine` emiten entradas bien formadas.

### 17.3 Regresión

3E/3F/3G/3H/3I verdes sin editar aserciones de comportamiento. Las únicas ediciones
autorizadas son las de infraestructura de tests (F-08/F-10) con mapa de equivalencia firmado
por el reviewer.

---

## 18. CI

```text
lint    → npm ci && npm run lint
build   → npm ci && npm run build
test    → npm ci && npm run build && npm test
browser → npm ci && npm run build && npx playwright-core install --with-deps chromium
          && npm run test:browser
```

- Node 22/24; preflight `>=22.13` antes de lanzar archivos.
- `engines` se **añade** (no existe hoy), coherente con README (20.19 producción / 22.13 suite).
- `skipped > 0` falla. El contador se obtiene de TAP, no del resumen.
- `test:all` no exige Chromium implícitamente; `test:browser` lo exige explícitamente.
- Artefactos en fallo; sin reintentos que oculten.

---

## 19. Migration

- `server_db.json` no se toca; migración V1→V3 en memoria.
- `roundResults` no se sintetiza. Ausente se lee como `{}` solo en consumidores.
- Backfill explícito, `dryRun`, `legacy_backfill`, `verified:false`, sin habilitar publicación.
- `schemaVersion` de aplicación sigue 3; versión física SQLite 3.
- V-08/V-09 se conservan.
- Export con veto de fuente de verdad intacto.
- Cualificación congelada no se reescribe.

---

## 20. Compatibility

- Firma 3I: mismo universo/formato; `roundType` firmado es el valor real
  `round.type ?? modality.roundType` (o el tipo histórico del binding en `legacy_backfill`);
  no se invalida ningún binding.
- `Round.version` fuera de la firma; `expectedRoundVersion` es concurrencia, no identidad.
- Estados de resolución terminales no se reescriben.
- Reapertura supersede; anti-recursión (`HG-3I-06`) intacta; no `opts.applyResolution`.
- `isLegacyDefaultRound` intacto.
- `qualifications` 3F se conserva; la igualdad de membresía se verifica al publicar.
- JSON SoT y SQLite adaptador; sin cutover.
- La corrección D3 solo aplica a cualificaciones nuevas; no reescribe historia.

---

## 21. Risks

| # | Riesgo | Severidad | Mitigación |
|---|---|---|---|
| R-3J-21-01 | Cambia quién avanza en empates de frontera | Alta | `HG-3J-11`; no retroactivo; pruebas T1–T4 |
| R-3J-21-02 | Artefacto en estado ambiguo | Alta | Tabla §6.6; normalizador; tests |
| R-3J-21-03 | Pérdida de `roundResults` | Alta | Pass-through + fixture + restore |
| R-3J-21-04 | Fuga al juez | Alta | `JudgeStateDTO` + allowlist + tests |
| R-3J-21-05 | Firma no reconstruible por `roundType` | Alta | `S` + `reconstructRound` |
| R-3J-21-06 | Ausencia global bloquea rondas | Alta | Ledger con ámbito + snapshot |
| R-3J-21-07 | Restore reemplaza autoridad | Alta | Prefijo append-only + 409 |
| R-3J-21-08 | Test foundation rompe 3E..3I | Media | Carve-out + mapa de equivalencia |
| R-3J-21-09 | Códigos incompletos | Media | Tabla §15.4 |
| R-3J-21-10 | Export filtra firma | Media | ACL servidor |

---

## 22. Deferred

```text
DEFERRED-3J-01  heats/flights/tandas
DEFERRED-3J-02  scoring ponderado / agregación dormida
DEFERRED-3J-03  multi-competencia
DEFERRED-3J-04  penalty_judge
DEFERRED-3J-05  analítica
DEFERRED-3J-06  cutover SQLite
DEFERRED-3J-07  UI mayor / ciclo de vida
DEFERRED-3J-08  validaciones no aprobadas, mass assignment, tokens de colección
DEFERRED-3J-09  backfill automático
DEFERRED-3J-10  formato de firma no inyectivo
DEFERRED-3J-11  sincronización Dev.agent.md
DEFERRED-3J-12  DJ-22 universo de firma
DEFERRED-3J-13  transición open→draft/cancelación para roster congelado
DEFERRED-3J-14  retirada de edición con varias rondas abiertas en una sola escritura
```

---

## 23. ADRs

**ADR-3J-001 — Snapshot configuración; RoundResult resultado.** Sin cambio.

**ADR-3J-002 — Resultado inmutable, versionado y con historial en el contenedor.** Actualizado por ADR-3J-022.

**ADR-3J-003 — Firma única; Opción C amplía el artefacto, no la firma.** Sin cambio.

**ADR-3J-004 — La resolución no entra en la firma.** Sin cambio.

**ADR-3J-005 — Corte de cualificación firmado sin resolución.** Precisado: la membresía
autoritativa se calcula con puestos matemáticos; el corte firmado coincide.

**ADR-3J-006 — Corrección por reapertura.** Sin cambio.

**ADR-3J-007 — Roster congelado.** Ampliado por ADR-3J-020.

**ADR-3J-008 — Configuración congelada y aplicada desde snapshot.** Sin cambio.

**ADR-3J-009 — `resolveEffectiveRoundType` única para autorizaciones.** Precisado: la firma
usa `resolveMaterialRoundType`.

**ADR-3J-010 — `roundResults` clave 27 + tabla obligatoria.** Actualizado por ADR-3J-022/024.

**ADR-3J-011 — Backfill explícito y no verificado por defecto.** Sin cambio.

**ADR-3J-012 — Juez solo su captura y agregados.** Materializado por `JudgeStateDTO`.

**ADR-3J-013 — Códigos de máquina.** Completado por §15.4.

**ADR-3J-014 — Ingesta fail-closed y 503.** Sin cambio.

**ADR-3J-015 — Acta verificable (integridad interna).** Sin cambio.

**ADR-3J-016 — F-08/F-10/CI.** Sin cambio.

**ADR-3J-017 — Reconciliación documental.** Sin cambio.

**ADR-3J-018 — `CanonicalRoundResult`.** Sin cambio.

**ADR-3J-019 — Restore no autoriza publicadas.** Sin cambio.

**ADR-3J-020 — `officialAbsence` con ámbito y ledger; resultado solo desde roster.**
Scope `edition`/`round`; snapshot congela el hecho; `didNotShow` separado; sin corrección de
roster congelado salvo `DEFERRED-3J-13`.

**ADR-3J-021 — La membresía de cualificación se calcula sin resolución.**
Corrección de D3: el orden resuelto no decide avance. Cambia resultados futuros en empates de
frontera; no reescribe historia. Ratificado por `HG-3J-11`.

**ADR-3J-022 — Contenedor `current`/`history`, vigencia derivada.**
`status` describe la línea de publicaciones; `current` es el único puntero. Reabrir retira
`current` sin cambiar `status`; publicar vN+1 supersede vN.

**ADR-3J-023 — `roundType` firmado = valor material o binding histórico.**
Nativo: `round.type ?? modality.roundType`; backfill: el `roundType` del binding 3I si existe.
Un solo valor por artefacto; el resolver efectivo no firma; reconstrucción desde el artefacto.

**ADR-3J-024 — Persistencia: una fila por artefacto, `slot` explícito, versión física 3.**
PK `(round_id,version)`, índice parcial de `current`, `raw_json` autoridad.

---

## 24. Acceptance Criteria

| ID | Criterio verificable |
|---|---|
| AC-3J-01 | Publicar crea `RoundResult` v1 con ranking, corte, firma y procedencia; `current`/history válidos. |
| AC-3J-02 | `GET /result`: 200 solo published+current+`verified:true`; 404 no publicado; 404 `legacy:true` published sin artefacto o con artefacto `verified:false`; admin recibe historial, juez no. |
| AC-3J-03 | Corrección en published → 409 sin mutar; reabrir+corregir+publicar crea v2, v1 superseded, historial; firma puede ser idéntica y la identidad es `resultId`/`version`. |
| AC-3J-04 | Ausencia cuyo ámbito toca ronda congelada → 409 `roster_frozen`; estado, snapshots, artefactos y cualificación deep-equal; auditoría `official_absence_rejected`. |
| AC-3J-05 | POST/DELETE/batch-import sobre protegido → 409 `roster_frozen`; cambio no protegido 200; auditoría; artefactos intactos. |
| AC-3J-06 | Rúbrica y escala se resuelven solo desde la ronda objetivo. |
| AC-3J-07 | `JudgeStateDTO` key-set exacto; sin notas/votos/presencia ajenos, sin firma; con agregados; admin completo. |
| AC-3J-08 | AUDIT-3J-01..09 emitidas con `roundId` y antes/después; acciones adicionales requeridas. |
| AC-3J-09 | Export solo published, manifiesto con SHA-256 y firmas, `verificationScope:'artifact_integrity'`. |
| AC-3J-10 | Restore conserva prefijo append-only; eliminar/degradar → 409 incluso `forceReset`; audita `admin_restore`; 503 sin ruta. |
| AC-3J-11 | Penalizaciones congeladas; `minPenalty`/`maxPenalty` desde snapshot/reglamento; sin fallback duro. |
| AC-3J-12 | Redondeo y resolvers únicos; paridad cliente/servidor. |
| AC-3J-13 | Único helper de ámbito de premios; config viva no altera ronda con snapshot. |
| AC-3J-14 | `migrateState` rechaza colecciones malformadas sin borrar; pass-through de `roundResults`. |
| AC-3J-15 | Fallo de persistencia → 503 + `correlationId`, sin ruta. |
| AC-3J-16 | Arranque sin DB fail-closed; restore rechazado conserva estado. |
| AC-3J-17 | Cada conflicto de §15.4 lleva `{code, scope}`; ningún 409 sin código; sin prosa. |
| AC-3J-18 | `resolveMaterialRoundType`/`resolveEffectiveRoundType` separados; `S` único; legacy fail-closed. |
| AC-3J-19 | Firma 3I determinista, reconstruible desde el artefacto con `roundType` real; sin `tiedScore`/timestamps. |
| AC-3J-20 | `ranking` cubre exactamente el roster; `rank:null` para ausente/sin nota; `awarded` excluye ausentes. |
| AC-3J-21 | Round-trip JSON/SQLite con ausente≠`{}`, `slot`, versiones, historial; normalizador fail-closed. |
| AC-3J-22 | F-08: suite sin `server_db.json` ni MD5. |
| AC-3J-23 | F-10: sin `node:sqlite` falla explícitamente; sin skips silenciosos. |
| AC-3J-24 | Red 3I independiente que falla al revertir 3I. |
| AC-3J-25 | CI diseño lint/build/test/browser, Node 22/24, preflight 22.13, `engines` añadido. |
| AC-3J-26 | En la transacción de publicación, `current.qualification.qualifiedParticipantIds == qualificationCut.qualifiedParticipantIds` y `== qualifications[roundId].qualifiedParticipantIds`; divergencia → `result_integrity_violation`. |
| AC-3J-27 | Docs reflejan gates, alcance, bloqueos resueltos, diferidos y STOP; 3I histórico. |
| AC-3J-28 | Gate no modifica código, tests, lockfiles, workflows ni `server_db.json`; árbol limpio tras commit documental. |

### 24.1 Evidencia mínima por AC

| AC | Suites |
|---|---|
| 01, 03, 26 | `step3j_result_authority`, `step3j_material_signature` |
| 02 | `step3j_result_authority` (matriz de estados), `step3j_finality_guards` |
| 04, 05, 20 | `step3j_roster_and_config_freeze`, `step3j_finality_guards` |
| 06, 11, 12, 13 | `step3j_roster_and_config_freeze` |
| 07 | `step3j_judge_isolation`, `browser/step3j_result_authority_client` |
| 08, 17 | `step3j_audit_and_errors` |
| 09 | `step3j_export_manifest` |
| 10, 16 | `step3j_finality_guards`, `step3j_recovery_and_bootstrap` |
| 14, 21 | `step3j_persistence_round_trip` |
| 15 | `step3j_audit_and_errors` |
| 18 | `step3j_legacy_effective_type` |
| 19 | `step3j_material_signature`, `step3j_legacy_effective_type` |
| 22, 23, 24 | `test/` global + `regression_3i_result_authority_invariants` |
| 25 | CI (diseño) |
| 27, 28 | auditoría documental + Git |

---

## 25. STOP Condition

```text
STEP 3J — ARCHITECTURE REMEDIATION READY WITH CONDITIONS
```

Los nueve bloqueos están resueltos en arquitectura. La implementación **sigue bloqueada**
hasta repetir el Implementation Authorization Gate y obtener
`STEP 3J — IMPLEMENTATION AUTHORIZED`.

**Condición de proceso C-3J-PROC-01:** el árbol contiene directorios de skills no
versionados (`.agents/`, `.claude/`, `.codex/`, `.gemini/`, `.opencode/`) creados por el
entorno del agente, ajenos al proyecto. No se añadieron al commit ni se eliminaron. El
operador debe retirarlos o ignorarlos antes del siguiente gate para que AC-3J-28 (árbol
limpio) sea verificable. No afectan al contrato ni a `server_db.json`.

No se autoriza código, tests, CI, UI, migración ni cutover en esta ejecución.

**FIN DEL CONTRATO.**
