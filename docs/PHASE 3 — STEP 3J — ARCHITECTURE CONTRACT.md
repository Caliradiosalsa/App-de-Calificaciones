# PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT

**STEP 3J — RESULT AUTHORITY, FINALITY AND AUDIT CLOSURE**

| Campo | Valor |
|---|---|
| Estado | `ARCHITECTURE ONLY` — contrato redactado y auditado; **implementación NO autorizada** |
| Baseline | `2c8fb20fc1958c2b62198673822d78f153460a4d` |
| `origin/main` | `2c8fb20fc1958c2b62198673822d78f153460a4d` |
| Rama | `main`, árbol de trabajo limpio al abrir, staging vacío |
| `server_db.json` MD5 | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` (intacto; no es insumo ni producto de esta ejecución) |
| Fuentes normativas | `AGENTS.md`, `README.md`, `docs/ROADMAP.md`, `docs/PROJECT_CONTEXT.md`, contrato e informe 3I |
| Alcance de esta ejecución | Solo documentación: este contrato + actualización mínima de gobernanza documental |
| Implementación | **BLOQUEADA** hasta una IMPLEMENTATION AUTHORIZATION GATE independiente |
| Veredicto | ver §25 |

---

## 0. Modo de ejecución y decisiones de alcance

Esta ejecución **no implementa** nada. No se modifica `server.ts`, `src/`, `test/`,
`package.json`, `package-lock.json`, `bun.lock`, `.github/workflows/`, `server_db.json`, ni se
ejecuta migración alguna. El contrato puede describir archivos, interfaces, invariantes,
pruebas y migraciones futuras; **no** las materializa.

`Architecture Contract ≠ Implementation Plan ejecutable.` El orden de trabajo futuro se
define en §17 y §19, pero cada workstream exige autorización humana independiente.

### 0.1 Decisiones de alcance derivadas (no son Human Gates)

Estas decisiones resuelven ambigüedades necesarias para poder diseñar. **No** crean reglas de
negocio nuevas y **no** reinterpretan ningún `HG-3J-*`.

| ID | Decisión derivada | Base |
|---|---|---|
| `D-3J-01` | El alcance implementable es exactamente `DJ-01..DJ-16`, `DJ-17`, `DJ-26` y `DJ-27`. El resto del registro `DJ-xx` queda fuera y no se convierte en requisito. | `HG-3J-01` |
| `D-3J-02` | `RoundSnapshot` es autoridad de **configuración congelada**; `RoundResult` es autoridad del **resultado publicado**. Ninguno recalcula al otro. | `HG-3J-03`, `HG-3J-05` |
| `D-3J-03` | Una corrección material posterior a la publicación **no muta** el resultado publicado: exige reapertura formal y produce una nueva versión de resultado con historial. | `HG-3J-02` |
| `D-3J-04` | El roster oficial y la configuración relevante para el resultado se congelan en el snapshot al abrir la ronda. | `HG-3J-03` |
| `D-3J-05` | `scaleMin` se aplica en servidor; `minPenalty` se toma del snapshot de penalizaciones; ninguno usa fallback duro que altere la regla congelada. | `HG-3J-04A` |
| `D-3J-06` | Los métodos de agregación configurados (`criteriaAggregation`, `judgePanelAggregation`) permanecen inertes. Solo se documenta el método efectivo. | `HG-3J-04B = DEFERRED` |
| `D-3J-07` | Un juez no recibe notas individuales, votos ni presencia de otros jueces durante el proceso normal de scoring. | `HG-3J-04C` |
| `D-3J-08` | `RoundResult` es un artefacto conceptual aprobado; su persistencia se define aquí, pero no se crea. | `HG-3J-05` |
| `D-3J-09` | `resolveEffectiveRoundType()` es la única función conceptual de tipo efectivo; un tipo no determinable falla cerrado en las rutas nuevas. | `HG-3J-06` |
| `D-3J-10` | Se adopta `HG-3J-07 = OPCIÓN C`: el modelo material del resultado se amplía en el artefacto, la proyección firmada conserva el universo cerrado de 3I y el corte/resolución se representan explícitamente. | `HG-3J-07` |
| `D-3J-11` | F-08 y F-10 se cierran y se diseña CI oficial; no se implementa CI en esta ejecución. | `HG-3J-08A` |
| `D-3J-12` | SQLite no se convierte en fuente de verdad de producción; el artefacto debe convivir con el adaptador sin cutover. | `HG-3J-08B = DEFERRED` |

### 0.2 Regla de precedencia documental

Si este contrato contradice una decisión ratificada de 3I, gana 3I y este contrato se corrige.
Si contradice `AGENTS.md`, gana `AGENTS.md` y se detiene la ejecución. Las únicas excepciones
son las que `HG-3J-02` amplía de forma expresa: la política de corrección posterior a la
publicación y el alcance de `DEFERRED-3I-08`.

---

## 1. Baseline

```text
HEAD        2c8fb20fc1958c2b62198673822d78f153460a4d
origin/main 2c8fb20fc1958c2b62198673822d78f153460a4d
branch      main
staging     EMPTY
worktree    CLEAN
server_db.json  7ea3a9cd4e475ad9a17a9b0c6e80c4f0  (gitignored, no tracked)
```

Verificado al abrir esta ejecución con `git rev-parse HEAD`, `git rev-parse origin/main`,
`git branch --show-current`, `git status --short`, `git diff`, `git diff --cached`,
`md5sum server_db.json` y `git ls-files server_db.json`.

El commit base `2c8fb20` es la reconciliación documental de gobernanza (`HG-3J-10`). No se
repite esa reconciliación salvo la actualización mínima exigida por la ratificación de gates
(§3 y §24).

Steps cerrados y verificados: 3A–3D, 3E (52/52), 3F (180), 3G, 3H, 3I. La suite vigente al
cierre 3I se documenta en su informe (§41), no en este contrato. **No se asume ningún total
histórico como criterio de aceptación**; el criterio es la corrida real en la ejecución futura.

---

## 2. Scope

### 2.1 Alcance principal

**Result Authority, Finality and Audit Closure**, compuesto por:

- resultado canónico (`RoundResult`) y autoridad de resultado;
- finalidad posterior a la publicación y correcciones materiales;
- roster oficial congelado;
- configuración congelada relevante al resultado;
- validez de la resolución de empate (extensión, no reapertura de 3I);
- integridad de auditoría;
- exportaciones autoverificables;
- autoridad de redondeo;
- integridad de persistencia y recuperación;
- cierre de pruebas/CI;
- cierre documental y de gobernanza.

### 2.2 Mapa de hallazgos

| ID | Título | Tratamiento en 3J |
|---|---|---|
| DJ-01 | No hay artefacto de resultado canónico | **IN SCOPE** — §6 |
| DJ-02 | Corrección post-publicación reescribe el resultado | **IN SCOPE** — §9 |
| DJ-03 | Ausencia oficial modificable en ronda publicada | **IN SCOPE** — §9/§10 |
| DJ-04 | `POST /api/dancers` reemplaza sin guarda ni auditoría | **IN SCOPE** — §9/§10 |
| DJ-05 | Rúbrica resuelta desde la ronda equivocada | **IN SCOPE** — §11/§12 |
| DJ-06 | Juez recibe notas/votos/presencia de otros | **IN SCOPE** — §16 |
| DJ-07 | 9 mutaciones que deciden resultado sin auditoría | **IN SCOPE** — §16.4 |
| DJ-08 | Acta exportada no autoverificable / incluye no publicadas | **IN SCOPE** — §15 |
| DJ-09 | `POST /api/admin/restore` evita `reset_finality` | **IN SCOPE** — §9 |
| DJ-10 | Catálogo de penalizaciones, mínimo y agregación no congelados | **IN SCOPE** — §11 (agregación inerte) |
| DJ-11 | Redondeo distinto cliente/servidor | **IN SCOPE** — §12 |
| DJ-12 | Ámbito de premios vivo en dos superficies | **IN SCOPE** — §11 |
| DJ-13 | `migrateState` coacciona colecciones malformadas | **IN SCOPE** — §14 |
| DJ-14 | Fallo de persistencia como 400 y fuga de ruta | **IN SCOPE** — §14 |
| DJ-15 | Sin ruta operativa de recuperación; restore falso positivo | **IN SCOPE** — §14 |
| DJ-16 | Respuestas de conflicto sin código legible | **IN SCOPE** — §15 |
| DJ-17 | Regresión 3I protegida por un solo archivo | **IN SCOPE** — §17 |
| DJ-26 | F-08, F-10 y ausencia de CI | **IN SCOPE** — §17/§18 |
| DJ-27 | Documentos de etapas cerradas se contradicen | **IN SCOPE** — se actualizan ROADMAP/PROJECT_CONTEXT y se marca 3I como histórico; no se reescriben decisiones de 3I |
| DJ-18..DJ-25, DJ-28..DJ-32 | UI, validaciones no aprobadas, rendimiento, higiene | **OUT OF SCOPE** — §22 |

### 2.3 Non-scope

No se implementa en 3J:

- heats, flights o tandas;
- scoring ponderado o activación de algoritmos de agregación dormidos;
- multi-competencia;
- `penalty_judge`;
- analítica;
- cutover de producción a SQLite;
- rediseño mayor de UI;
- nuevas reglas de competencia, desempate o clasificación;
- nuevas rutas de recálculo manual.

La adaptación mínima del cliente para consumir el agregado del servidor y dejar de mostrar
notas ajenas forma parte de `HG-3J-04C`; **no** es un rediseño de UI ni reabre `HG-3J-09`.

---

## 3. Human Gates

| Gate | Decisión | Estado |
|---|---|---|
| **HG-3J-01** | Definición del alcance de Step 3J | **APPROVED** |
| **HG-3J-02** | Política de corrección posterior a la publicación y ampliación de `DEFERRED-3I-08` | **APPROVED** |
| **HG-3J-03** | Roster oficial congelado en `openRound` | **APPROVED** |
| **HG-3J-04A** | Validadores: `scaleMin` y `minPenalty` aplicados | **APPROVED** |
| **HG-3J-04B** | Agregación configurada permanece inerte | **DEFERRED** |
| **HG-3J-04C** | Frontera de información entre jueces | **APPROVED** |
| **HG-3J-05** | Artefacto de resultado canónico (`RoundResult`) | **APPROVED** |
| **HG-3J-06** | Estrictez de la frontera legacy | **APPROVED** |
| **HG-3J-07** | Universo y semántica de la firma material | **APPROVED — OPCIÓN C** |
| **HG-3J-08A** | Fundación de pruebas y CI (F-08 y F-10) | **APPROVED** |
| **HG-3J-08B** | Cutover de producción a SQLite | **DEFERRED** |
| **HG-3J-09** | UI del ciclo de vida de ronda | **DEFERRED** |
| **HG-3J-10** | Reconciliación documental | **APPROVED (ya ejecutada en `2c8fb20`)** |

Interpretación cerrada de `HG-3J-07`:

> Se mantiene la semántica material cerrada de Step 3I. El **modelo material del resultado**
> se amplía para que la tabla de ranking represente suficientemente el resultado completo.
> La **proyección de corte de cualificación y la resolución** se mantienen explícitas. La
> firma sigue siendo única, determinista y con el mismo universo de 3I. No se sustituye por
> A ni por B.

---

## 4. Authority Model

### 4.1 Cadena de autoridad

```text
ScoreSubmission (hecho del juez, revision propia)
        ↓
resultado matemático (calculateRoundResults, sin resolución aplicada)
        ↓
resolución de empate (decisión humana, ligada por firma)
        ↓
cualificación (derivada del resultado y de la regla congelada)
        ↓
RoundResult (artefacto canónico del resultado publicado)
        ↓
publicación (transición de estado + historial)
```

### 4.2 Autoridad por estado

| Estado de la ronda | Autoridad del resultado | `RoundResult` | Superficies |
|---|---|---|---|
| `draft` / `ready` | No hay resultado oficial | No existe | Previsualización de configuración, sin acta |
| `open` / `scoring` | Derivación viva **provisional** | No existe | Captura; no se presenta como oficial |
| `deliberating` | Derivación viva provisional + resolución en curso | No existe | Deliberación |
| `closed` | Derivación viva, aún no oficial | No existe | Cierre; puede auditarse |
| `published` | **`RoundResult` congelado** | **Autoridad** | Lectura, acta, exportación, podio |
| `reopened`/`scoring` tras reapertura | El resultado anterior es histórico | El anterior pasa a histórico | Nueva captura |
| Re-publicación | Nuevo `RoundResult` (vN+1) | **Autoridad** | El anterior queda en historial |

Reglas:

1. **Una sola autoridad por estado.** Con la ronda `published`, ninguna superficie oficial
   (`podio`, acta, exportación, clasificación, resultado servido) puede recalcular desde
   `scores` vivos. Si el artefacto falta, la superficie muestra `result_not_available` y **no**
   inventa un resultado.
2. **La derivación viva no es autoridad publicada.** Puede mostrarse solo mientras la ronda no
   está publicada, etiquetada como provisional.
3. **La firma no es un contador de concurrencia.** No sustituye `Round.version` ni
   `expectedVersion` (ADR-3I-009 se conserva).
4. **`RoundSnapshot` manda en configuración; `RoundResult` manda en resultado.** El resultado
   nunca lee configuración viva para presentar una ronda publicada.

### 4.3 Invariante de reproducibilidad

Para toda ronda publicada debe cumplirse:

```text
firma recalculada desde roundId + snapshotRef + roundType + lastAwardedRank
                     + awarded + debateTieGroups + qualificationCut
  == RoundResult.materialSignature
```

`lastAwardedRank` es un campo firmado y debe estar en el artefacto. La comprobación se hace
contra las entradas firmadas, **nunca** contra `scores` vivos. Una divergencia se reporta como
`result_integrity_violation` y bloquea la exportación, no se corrige en silencio.

---

## 5. RoundSnapshot — qué congela y qué no

### 5.1 Congela (autoridad de configuración)

| Componente | Campo | Estado actual | 3J |
|---|---|---|---|
| Identidad de ronda | `roundId`, `capturedAt` | Congelado | Sin cambio |
| Reglamento | `rulesetVersionId`, `rulesetVersionName` | Congelado | Sin cambio |
| Escala | `scoringScale` (`minScore`, `maxScore`, `precisionDecimals`, `stepIncrements`) | Congelado | **Autoridad server-side** (§12) |
| Rúbrica | `rubric` (+ `rubricSource`) | Congelado | Sin cambio; resolución por ronda (§11) |
| Criterios de rúbrica | `rubric.criteria` | Congelado | Sin cambio |
| Panel | `judgePanel` (miembros + quórum) | Congelado | Sin cambio |
| Catálogo de penalizaciones | `penaltyDefinitions` | Congelado | **Completar** con deducción mínima/máxima y autorización |
| Política de penalización | — | **No congelada** | **Nuevo** `penaltyPolicy` (signo, método, `minPenalty`, `maxPenalty`, autorización) |
| Cupos de clasificación | `qualifyingSlots` | Congelado | Sin cambio |
| Regla de corte | `qualificationRule` | Congelado | Sin cambio |
| Ámbito de premios | `additionalMedalists` | Congelado | Sin cambio; helper único (§11) |
| Tipo de ronda | `roundType` | Congelado (opcional) | **Obligatorio para rutas nuevas**; resolver (§13) |
| Nombre de ronda | `roundName` | Congelado (opcional) | Sin cambio |

### 5.2 Congela en 3J (nuevo)

- **Roster oficial congelado** (`officialRoster`): identidad y participación usadas para el
  resultado (§10).
- **Política de penalización congelada** (`penaltyPolicy`): `signConvention`,
  `deductionMethod`, `minPenalty`, `maxPenalty`, `authorizationPolicy`.
- **Método efectivo de agregación** (`aggregation`): descriptor explícito de lo que el motor
  aplica realmente. Los métodos alternativos no se activan (`HG-3J-04B`).
- **Instantánea de catálogo de penalizaciones aplicable**: solo definiciones vigentes en el
  momento de la apertura; una definición ausente no se sustituye por un valor por defecto.

### 5.3 NO congela

- notas individuales ni sus `revision`;
- votos de podio, mensajes de debate, presencia de jueces;
- timestamps de auditoría;
- `Round.version`;
- configuración viva posterior a la apertura;
- resultados: el resultado pertenece a `RoundResult`, no al snapshot.

### 5.4 Regla de lectura

El snapshot de una ronda se resuelve **exclusivamente** por:

```text
round.snapshot ?? state.roundSnapshots[round.id]
```

Nunca por otra ronda, otra modalidad ni «la primera ronda de la modalidad». Una ronda sin
snapshot no puede presentar configuración congelada; se declara `snapshot_absent` y no se
usa para resultados oficiales (§13).

---

## 6. RoundResult — artefacto canónico

### 6.0 Nombre del tipo en código

`RoundResult` es el nombre **conceptual** ratificado por `HG-3J-05`. Ya existe un tipo
dormido con ese mismo nombre (`src/types/domain.ts`, marcado `@deprecated` en Step 3G) que
describe una vista antigua y **no** es autoridad. Para evitar una colisión de tipos, la
implementación futura debe:

- nombrar el tipo nuevo `CanonicalRoundResult` (o `PublishedRoundResult`), y
- renombrar el tipo dormido a `LegacyRoundResultView` o eliminarlo en una fase autorizada.

El contrato sigue usando «`RoundResult`» como nombre conceptual. La implementación no puede
declarar dos interfaces con el mismo nombre.

### 6.1 Definición

`RoundResult` es la autoridad final congelada del resultado de una ronda publicada. Se crea
**solo** en la transición a `published` y no se muta nunca. Una corrección material produce
una nueva versión y la anterior pasa a histórico (§9).

```text
RoundResult {
  resultId: string                 // estable, p. ej. `${roundId}@v${version}`
  roundId: string
  version: number                  // 1..n, monótona por ronda
  status: 'published' | 'superseded'
  publishedAt: string              // ISO 8601, fuera de la firma
  publishedByUserId: string
  publicationId: string            // identidad de la publicación
  supersedesResultId?: string

  snapshotRef: string | null       // `${roundId}@${capturedAt}`
  snapshotCapturedAt: string | null
  roundType: RoundType | null      // campo FIRMADO (raw `round.type`, compatibilidad 3I)
  roundTypeEffective: RoundType | null  // tipo efectivo del resolver, NO firmado
  roundTypeSource: 'round' | 'legacy_modality' | 'snapshot' | 'none'
  roundTypeUnambiguous: boolean     // NO firmado; false = tipo no determinable
  rosterRef: string | null         // `${roundId}@${capturedAt}#roster`

  lastAwardedRank: number          // campo FIRMADO (3I)
  debateTieGroups: MaterialTieGroup[]   // grupos firmados (membresía + puestos + scope)
  ranking: RankingEntry[]          // resultado COMPLETO oficial
  awarded: AwardedEntry[]          // conjunto premiado FIRMADO, sin ausentes
  qualification: QualificationRecord
  qualificationCut: MaterialQualificationCut
  tieResolution?: RoundResultTieRef

  materialSignature: string        // firma de §7 (única)
  signatureVersion: '3I.1'         // metadato FUERA de la cadena firmada
  integrity: { contentHash: string }

  provenance: 'native' | 'legacy_backfill'
  verified: boolean                // false en backfill/reconstrucción
}
```

El historial **no** vive dentro del artefacto: vive una sola vez en el contenedor
`roundResults[roundId] = { current, history }` (§14.1). Un `RoundResult` no contiene
`history` propio.

`qualification` es el registro congelado de 3F (con `assignments[].rank` del ranking
**resuelto**); `qualificationCut` es la proyección material **no resuelta** que se firma. La
membresía de clasificados es invariante por `cut_line_tie_expansion`; los `rank` pueden
diferir en un empate resuelto en la frontera y son presentación, no identidad material. Una
prueba debe fijar esa diferencia y no tratarla como divergencia.

### 6.2 `RankingEntry`

```text
RankingEntry {
  participantId: string
  participantName: string           // copia del roster congelado
  rank: number | null               // orden oficial; empate = mismo rank; null si no puntuó
  tied: boolean
  didNotShow: boolean
  finalNetScore: number | null      // valor de presentación, NO firmado
  judgeCount: number
  isPodium: boolean
  isRecognition: boolean
  isQualified: boolean
  source: 'score' | 'absence' | 'roster'
}
```

Reglas:

1. **Cobertura exacta**: `ranking` contiene exactamente una entrada por participante del
   roster oficial congelado, en el ámbito de la ronda. No hay participantes vivos fuera del
   roster ni entradas duplicadas.
2. **Orden**: el `rank` refleja el orden oficial. Si existe una resolución válida, el orden
   dentro de cada grupo de empate es el resuelto; sin resolución válida, el grupo queda
   `tied: true` y no se inventa un orden (`AC-3I-14` se conserva).
3. **Empates**: varios participantes pueden compartir `rank`; un grupo resuelto conserva
   `tied: true` (el empate existió) y expone el orden resuelto en `rank`.
4. **Ausentes y sin puntuación**: `didNotShow: true` → `source: 'absence'`, `rank: null`,
   `isPodium: false`, `isRecognition: false`, `isQualified: false`, `finalNetScore: null`.
   Un participante del roster sin ninguna nota → `source: 'roster'`, `rank: null`, mismos
   flags en falso. Ninguno consume cupo ni se convierte en cero implícito. Aparecen en
   `ranking` para que la cobertura sea exacta, pero **no** en `awarded`.
5. `finalNetScore` es presentación y auditoría; **no** entra en la firma (§7.4).
6. `isPodium` es `rank !== null && rank <= 3` (podio fijo de 3, 3F); `isRecognition` es
   `rank !== null && rank > 3 && rank <= lastAwardedRank` con la política congelada de ámbito
   (§11.4). Ambos son vistas de presentación; la autoridad es `awarded` + la política.

### 6.3 `AwardedEntry`

Conjunto premiado **firmado**, calculado sobre el resultado matemático **sin aplicar la
resolución** y con la misma membresía que la proyección material de 3I:

```text
AwardedEntry { participantId, rank, tied, didNotShow }
```

Predicado exacto:

```text
rank !== null && rank <= lastAwardedRank && didNotShow === false
```

Reglas:

1. La exclusión de ausentes es obligatoria: el motor 3I filtra `!row.didNotShow` antes de
   firmar (`src/services/tieResolutionIntegrity.ts`). Incluirlos cambiaría la firma para la
   misma ronda y rompería la compatibilidad.
2. `awarded` **no** se deriva del `ranking` resuelto. En un empate en la frontera de premios,
   la resolución puede asignar un puesto fuera de `lastAwardedRank`; el conjunto firmado sigue
   siendo el matemático (todos los empatados en el puesto firmado). Derivarlo del ranking
   resuelto haría que el artefacto se declarara divergente en la operación que existe para
   resolver.
3. `ranking` y `awarded` se contrastan con la derivación matemática al publicar y en la
   auditoría; una discrepancia estructural (participante duplicado, fuera de roster, `rank`
   nulo incluido) es `result_integrity_violation`.
4. No es una segunda fuente de verdad: es el subconjunto firmado que el artefacto conserva
   para poder recalcular `materialSignature` sin notas vivas.

### 6.4 Ciclo de vida

```text
abrir ronda ──► [sin RoundResult]
cerrar ──────► [sin RoundResult]
finalizar/publicar ──► RoundResult v1 (status published)
reabrir ─────► RoundResult v1 sigue publicado como HISTÓRICO
corregir + volver a publicar ──► RoundResult v2 (supersedes v1)
                                 v1.status = superseded, v1 en history
```

- `status` terminal: un `published` superado pasa a `superseded`; no vuelve a `published`.
- El historial es append-only y plano, y vive solo en el contenedor
  `roundResults[roundId].history`; el artefacto no anida historiales.
- No existe endpoint para borrar, reactivar ni editar un `RoundResult`.
- La reapertura **no** borra ni reescribe el artefacto: cambia el puntero `current` y conserva
  el anterior en `history`.

### 6.5 Inmutabilidad

Una vez escrito, un `RoundResult` es inmutable byte a byte salvo la transición
`published → superseded` (que solo cambia `status` y añade el vínculo de sucesión). La
implementación futura debe rechazar cualquier intento de modificar `ranking`, `awarded`,
`qualificationCut`, `materialSignature` o `snapshotRef` de un artefacto existente.

### 6.6 Persistencia y compatibilidad

- Se persiste como clave superior opcional `roundResults` (§14), **sin** cambiar
  `schemaVersion` (sigue 3).
- El artefacto referencia `QualificationRecord`; mientras exista la colección
  `qualifications` de 3F, la publicación escribe ambas en la misma transacción y una prueba
  de igualdad impide que diverjan. `RoundResult` es la autoridad de presentación; la
  colección histórica se conserva por compatibilidad y auditoría.
- El artefacto **no** se sintetiza en migraciones. Su ausencia significa «sin resultado
  canónico», nunca «resultado vacío».

---

## 7. `resultSignature` — semántica y compatibilidad

### 7.1 Decisión `HG-3J-07 = OPCIÓN C`

Se mantiene el universo cerrado de 3I:

```text
MaterialProjection {
  roundId,
  snapshotRef,
  roundType,
  lastAwardedRank,
  awarded[],            // participantes premiados 1..lastAwardedRank
  debateTieGroups[],    // grupos de empate de debate
  qualificationCut      // slots, qualifiedParticipantIds, tieAtCut, assignmentRanks
}
```

La ampliación de la Opción C se materializa en `RoundResult`:

- `RoundResult.ranking` representa el **resultado completo** (todos los participantes del
  roster, orden oficial, empates, ausencias, clasificación y puntuación de presentación);
- `RoundResult.awarded` expone la tabla premiada;
- `RoundResult.qualificationCut` y `RoundResult.tieResolution` se mantienen **explícitos y
  separados**;
- la **firma** sigue cubriendo solo el subconjunto material cerrado de 3I.

Así se evita una segunda firma incompatible y se preserva toda resolución 3I existente.

### 7.2 Qué representa la firma

La firma representa una **identidad material de conjunto**, no un ordenamiento total:

1. **Participantes**: los del roster congelado que entran en `awarded` o en un grupo de
   empate de debate. Un participante fuera de premios y fuera de empate **no** altera la
   firma (cota deliberada de 3I §13.2; DJ-22 queda documentado, no reabierto).
2. **Ranking representado**: `awarded` (puestos 1..`lastAwardedRank`) y `qualificationCut`
   (`assignmentRanks` hasta `max(slots, lastAwardedRank)`). El ranking completo vive en el
   artefacto, pero no en la firma.
3. **Corte de cualificación**: explícito en la proyección (`slots`,
   `qualifiedParticipantIds`, `tieAtCut`, `assignmentRanks`). Se calcula **sin aplicar** la
   resolución, porque con `cut_line_tie_expansion` el conjunto de clasificados es invariante
   a la resolución (todos los empatados en el corte avanzan). Esa invariancia es una
   precondición verificable; si la regla cambiara, la firma dejaría de ser válida y el
   cambio exigiría una nueva versión de firma.
4. **Uno o varios grupos de empate**: `debateTieGroups[]` admite cero, uno o varios grupos;
   cada grupo lleva `participantIds`, `ranks`, `scope` y `tiedScore` de presentación.
5. **¿La resolución representa ordering?** No dentro de la firma. La resolución es una
   decisión humana vinculada por `resultSignature`; `RoundResult.ranking` expone el orden
   resuelto, pero la firma describe el insumo matemático sobre el que se deliberó. Incluir
   el orden resuelto en la firma sería circular (ADR-3I-006 se conserva).
6. **`tiedScore`**: se almacena en el artefacto y en el grupo para presentación/auditoría,
   pero **no** entra en la firma. Es derivado de puntuaciones y no añade identidad material
   más allá de la membresía y los puestos; incluirlo haría que ruido numérico no material
   invalidara resoluciones. La autoridad de redondeo es del servidor (§12).
7. **Permutación y cobertura exacta**: una resolución solo es aplicable si es una biyección
   entre los participantes del grupo y los puestos de ese grupo; cada participante aparece
   exactamente una vez, cada puesto del grupo exactamente tantas veces como participantes, no
   hay participantes ajenos ni puestos inventados, y no se mueve a nadie entre grupos. Con
   varios grupos, la validación es por grupo y la unión debe cubrir exactamente el tie set.
8. **Determinismo**: serialización canónica con orden fijo, arrays ordenados según el
   algoritmo exacto de 3I, sin timestamps, textos, IDs aleatorios, `Round.version` ni
   puntuaciones. Se conserva la función y la cadena de 3I; `signatureVersion: '3I.1'` es
   metadata del artefacto, fuera de la cadena firmada.
9. **Compatibilidad Step 3I**: la firma de una resolución existente sigue siendo la misma
   para los mismos insumos. `RoundResult.materialSignature` reutiliza esa firma; no se crea
   una segunda firma. El artefacto añade `signatureVersion` para poder evolucionar el
   universo en una fase posterior, pero 3J **no** lo cambia.
10. **Autoridad frente a recomputación viva**: una ronda publicada se lee desde
    `RoundResult`. La firma permite verificar que el artefacto corresponde al resultado
    material; no se recalcula el resultado oficial desde `scores` vivos para presentarlo.

### 7.3 Canonicalización

Se conserva la serialización exacta de 3I (`computeResultSignature`):

```text
round=<roundId>
snapshot=<snapshotRef|->
type=<roundType|->
lastAwarded=<lastAwardedRank>
awarded=<entradas "id:rank:t|u:x|p" ordenadas lexicográficamente, unidas por coma>
ties=<grupos "idsOrdenados@ranksOrdenados^scope" ordenados lexicográficamente, unidos por ;>
q=<slots|->
qids=<ids ordenados, unidos por coma>
tieAtCut=<1|0>
qranks=<entradas "id:rank" ordenadas lexicográficamente, unidas por coma>
```

La implementación **debe reutilizar** `computeResultSignature`; un verificador no puede
reimplementar el orden con criterios distintos (rango primero, etc.). Se prohíbe introducir
`JSON.stringify` dependiente del orden de inserción, `localeCompare` dependiente de locale o
cualquier timestamp. `signatureVersion` es un metadato del artefacto y **no** forma parte de
la cadena firmada.

**Deuda documentada:** la concatenación de 3I no es inyectiva ante identificadores que
contengan los separadores. En 3J se mantiene el formato para no invalidar firmas, y se añade
una validación de identificadores (sin separadores reservados) en la frontera de escritura.
Una corrección del formato exigiría `signatureVersion` nueva y migración de bindings; queda
**fuera** de 3J.

### 7.4 Fuera de la firma (explícito)

- `finalNetScore`, `judgeCount`, `participantName`;
- `tiedScore`;
- `publishedAt`, `publishedByUserId`, `resultId`, `publicationId`;
- `Round.version`, `state.version`, `revision`;
- textos de justificación, mensajes, motivos de auditoría;
- orden resuelto dentro de un empate;
- cualquier campo cosmético o de UI.

---

## 8. Tie Resolution

### 8.1 Estados

Se conservan los estados de 3I sin cambios:

| Estado | Persistido | Autoriza | Notas |
|---|---|---|---|
| `active` + firma coincide | sí | sí | Registro vigente |
| `active` + firma distinta | sí | no | `stale` derivado en lectura |
| `superseded` | sí | no | Terminal; no se reescribe |
| `invalidated` | sí | no | Terminal; no se reescribe |
| legacy unbound válido | no | sí, por igualdad de tie set | §13 |

### 8.2 Cobertura exacta y permutación

Al registrar una resolución:

1. El usuario debe ser `judge` del panel efectivo de la ronda.
2. La ronda debe ser deliberable según `resolveEffectiveRoundType` (§13).
3. El tie set se calcula **sin** aplicar la resolución.
4. `resolvedRanking` debe cubrir exactamente la unión de grupos de debate:
   - mismo conjunto de participantes (sin faltantes, sobrantes ni duplicados);
   - mismos puestos, con la misma multiplicidad;
   - permutación solo dentro de cada grupo;
   - ningún participante de otro ámbito.
5. `expectedResolvedAt` sigue siendo el guardián de concurrencia.

Un fallo es `400 tie_resolution_invalid` (payload) o `409 conflict.scope='tie_resolution'`
(versión/estado), nunca una aplicación parcial.

### 8.3 Validez material

La validez se evalúa contra `materialSignature` y el tie set vigente, con la misma función y
el mismo orden de discriminadores de 3I (`superseded`, `legacy_mismatch`,
`medal_scope_changed`, `qualification_changed`, `result_changed`, `score_corrected`,
`round_reopened`). 3J **no** añade criterios de desempate ni elige ganadores.

Un registro `active` cuya firma dejó de coincidir es `stale` de forma derivada. Si una
corrección posterior devuelve la proyección exactamente al valor deliberado, el registro
vuelve a ser válido sin escritura: no es una reactivación de estado, es la misma derivación de
3I. Ningún estado terminal (`superseded`/`invalidated`) se reactiva.

### 8.4 Supersesión y reapertura

- Nueva resolución: la anterior `active` pasa a `superseded` y se copia a `history`.
- Reapertura: la `active` pasa a `superseded` con `round_reopened`; permanece como registro
  vigente hasta que una nueva la desplace.
- Los estados terminales no se reescriben.
- El historial es plano, append-only y sin anidamiento.

### 8.5 Relación con `RoundResult`

`RoundResult.tieResolution` es una referencia, no una copia autoritativa:

```text
RoundResultTieRef {
  key: string
  resolvedAt: string
  resultSignature: string
  statusAtPublication: 'active' | 'superseded' | 'invalidated'
  appliedAtPublication: boolean
}
```

`appliedAtPublication: true` solo si la resolución era válida al publicar. El artefacto es
histórico: `statusAtPublication` **no** se actualiza después. El estado vivo se lee de
`tieResolutions[clave].status` y puede ser `superseded`/`invalidated` sin mutar el artefacto.
Una lectura que necesite el estado vigente debe consultar ambos: el artefacto dice qué se
aplicó al publicar; el registro vivo dice qué es hoy. Si después la firma deja de coincidir
(corrección post-publicación), se exige reapertura; nunca se muta `RoundResult`.

---

## 9. Finality

### 9.1 Matriz de mutaciones

| Operación | `draft`/`ready` | `open`/`scoring` | `deliberating`/`closed` | `published` |
|---|---|---|---|---|
| Nota de juez (`POST /api/scores`) | según panel | permitido | rechazado | rechazado |
| Ausencia de juez (`POST /api/scores/absent`) | según panel | permitido | **409 `score_finality`** | **409 `published_result_immutable`** |
| Corrección admin (`PUT /api/scores/:id`) | permitido | permitido | permitido con motivo | **409 `published_result_immutable`** |
| Corrección administrativa (`POST /api/scores/administrative-correction`) | permitido | permitido | permitido con motivo | **409 `published_result_immutable`** |
| Ausencia oficial | permitido | **409 `roster_frozen`** | **409 `roster_frozen`** | **409 `roster_frozen`** |
| Reemplazo de participante (`POST /api/dancers`) | permitido | **409 `roster_frozen`** | **409 `roster_frozen`** | **409 `roster_frozen`** |
| Borrado de nota (`DELETE /api/scores/:id`) | permitido | permitido | **409 `score_finality`** | **409 `score_finality`** |
| Reapertura | n/a | n/a | permitido (superadmin, motivo) | permitido (superadmin, motivo) |
| Reset administrativo | permitido | permitido | guarda `reset_finality` | guarda `reset_finality` |
| Restore | permitido | permitido | guarda `reset_finality` | guarda `reset_finality` |
| Resolución de empate | rechazado | permitido | permitido | **409 `round_not_mutable`** |

Las filas con `409` son intencionales. No se rebajan para «desbloquear» a un administrador.

### 9.2 Corrección material posterior a la publicación

`HG-3J-02` ratifica una supersesión controlada, no una mutación silenciosa:

```text
resultado publicado vN
        ↓
corrección material solicitada
        ↓
409 published_result_immutable  (por defecto, sin efectos)
        ↓
reapertura formal (superadmin + motivo ≥ 10)
        ↓
corrección aplicada sobre la ronda reabierta
        ↓
nueva finalización
        ↓
RoundResult vN+1 + nueva firma + nueva cualificación
        + nueva entrada de publicationHistory
        ↓
vN permanece como histórico (superseded)
```

Reglas:

1. La corrección **no** se aplica sobre el artefacto publicado. No hay «corrección en
   caliente» del resultado oficial.
2. La reapertura retira la autorización vigente y supersede la resolución activa (3I §16).
3. La nueva publicación crea un `RoundResult` nuevo; el anterior es inmutable e histórico.
4. La cualificación anterior se conserva en `qualificationHistory` y en el artefacto
   histórico.
5. `publicationHistory` gana una entrada con referencia al artefacto anterior.
6. Toda la cadena se audita (`round_reopened`, `score_*`, `round_result_published`,
   `round_result_superseded`).
7. Si la corrección no altera materialmente el resultado, sigue exigiendo reapertura si la
   ronda está publicada: la UI puede advertirlo, pero el servidor no decide por su cuenta que
   «no importa».

### 9.3 `reset_finality`

Se conserva la política ratificada en 3I:

- si el reset dejaría una ronda `closed`/`published` sin notas, responde `409` con
  `code: 'reset_finality'`, `conflict.scope: 'reset_finality'` y `affectedRounds[]`;
- `forceReset: true` + `reason` (≥ 10 caracteres) por superadmin ejecuta el reset, audita el
  forzado y deja la deriva visible;
- las rondas, snapshots, cualificaciones, historiales, resoluciones y `RoundResult` **nunca**
  se borran;
- se corrige la comprobación de pertenencia para usar la misma identidad canónica de notas
  que el resto del sistema, no igualdad ingenua de `roundId`.

### 9.4 Restore

`HG-3J-02` amplía `DEFERRED-3I-08` y cierra el bypass de `POST /api/admin/restore`:

1. Restore **no** obtiene autorización automática para romper finalidad.
2. Un `RoundResult` publicado **nunca** se borra, sustituye ni degrada por un restore. Si el
   estado importado no contiene exactamente los artefactos publicados vigentes (misma
   `resultId`, misma `version`, misma `materialSignature`, mismo `history` o un superconjunto
   append-only), el restore responde `409 reset_finality` con `conflict.scope='reset_finality'`;
   `forceReset` **no** levanta esta prohibición.
3. Si el estado importado cambia notas, roster, cualificación o snapshot de una ronda
   publicada, el restore responde `409 reset_finality`. Para corregir ese escenario existe la
   reapertura formal, no el restore.
4. `forceReset` solo puede afectar rondas **no publicadas**; exige superadmin, motivo ≥ 10,
   respaldo verificado y auditoría `admin_restore` (acción propia, no `bundle_imported`).
5. El estado importado se valida antes de instalarse: claves, formas, `tieResolutions`,
   `RoundResult` y coherencia con notas/cualificaciones. Un artefacto ausente en una ronda
   publicada es un estado inválido, no un «borrado limpio».
6. `appState.version` no puede retroceder (`max(incoming.version, current.version) + 1`).
7. Si la escritura falla, se restaura el estado anterior en memoria y se responde
   `503 persistence_unavailable`; nunca se reporta éxito sin verificación física.

Un restore que no toca ninguna ronda publicada sigue permitido con la validación normal. La
recuperación de un desastre que implique una ronda publicada exige una decisión operativa
explícita fuera de 3J (reconstrucción + reapertura), no un `forceReset` silencioso.

### 9.5 Reapertura

Se conserva 3F/3I: superadmin, motivo ≥ 10, `expectedVersion`, historial de publicación,
supersesión de la resolución activa, reset de `quorumOverridden`. Se añade:

- el `RoundResult` vigente pasa a histórico;
- se conserva el puntero al último artefacto publicado;
- no se borran `closedAt`/`publishedAt` del historial.

---

### 9.6 Estado de `DEFERRED-3I-08`

`HG-3J-02 = APPROVED` **cierra por diseño** el diferido `DEFERRED-3I-08` y lo amplía a las
cuatro superficies expuestas (`PUT /api/scores/:id`, `POST /api/scores/administrative-correction`,
ausencia oficial y `POST /api/admin/restore`). La implementación de 3J debe actualizar
`AGENTS.md` en el mismo trabajo para que deje de afirmar que el diferido sigue abierto y para
registrar la política de supersesión. Mientras 3J no se implemente, el diferido sigue abierto
en el código y `AGENTS.md` conserva su advertencia.

---

## 10. Official Roster

### 10.1 Congelado en la apertura

`openRound` congela en el snapshot:

```text
officialRoster: [{
  participantId,
  name,
  bibNumber?,
  categoryId,
  modalityId,
  officialAbsence: { confirmed, reason?, confirmedAt?, confirmedByUserId? } | null
}]
```

Reglas:

1. La identidad, la pertenencia y `officialAbsence` usados para resultados provienen del
   roster congelado, no de `state.dancers` vivo. La ausencia material tiene **dos** fuentes
   explícitas y ambas se congelan en el artefacto: (a) `officialAbsence.confirmed` del roster;
   (b) notas `didNotShow` capturadas por el juez (`POST /api/scores/absent`), que se
   materializan como `source: 'absence'` en el ranking. La segunda no muta el roster, se
   captura durante `open`/`scoring` y queda congelada al publicar.
2. Desde `openRound` en adelante, la **identidad y pertenencia** del roster quedan congeladas:
   un participante incluido después no entra en esa ronda; uno eliminado después sigue en el
   resultado; una `officialAbsence` confirmada después no altera el resultado de esa ronda.
   Las notas `didNotShow` sí se capturan hasta el final de `scoring` y se congelan al publicar;
   desde `deliberating` ya no se aceptan.
3. Antes de abrir (`draft`/`ready`) se puede editar el roster y `officialAbsence`. Desde
   `open` en adelante, `POST /api/dancers` y `POST /api/dancers/:id/official-absence`
   responden `409 roster_frozen`. **3J no crea una transición de cancelación ni `open →
   draft`:** una ronda abierta con roster incorrecto no tiene corrección soportada; debe
   cerrarse y, si procede, reabrirse con supersesión, o esperar a una Human Gate que autorice
   una transición nueva (`DEFERRED-3J-13`).
4. `POST /api/dancers` no puede reemplazar silenciosamente a un participante: exige ruta
   explícita, guarda de estado y auditoría (`dancer_updated`/`dancer_deleted`).
5. El roster congelado se refleja en `RoundResult` (`rosterRef`, `participantName` por
   entrada) para que el acta sea legible sin leer estado vivo.
6. Una corrección de **resultado** posterior a la publicación sigue el flujo de supersesión
   (§9.2). La supersesión **no** corrige el roster congelado: reutiliza el mismo
   `officialRoster`. Corregir identidad o pertenencia después de la publicación exige
   `DEFERRED-3J-13`; no se promete una vía que el congelado prohíbe.
7. **Predicado de congelación para rutas sin `roundId`:** un participante está protegido si su
   `id` aparece en el `officialRoster` de **cualquier** ronda en `open`, `scoring`,
   `deliberating`, `closed` o `published` de su modalidad. `POST /api/dancers` y
   `official-absence` calculan ese conjunto antes de escribir; si la operación altera
   identidad, pertenencia o `officialAbsence` de un participante protegido, responden
   `409 roster_frozen`. Si no está en ninguna ronda abierta o posterior, la operación sigue
   permitida y auditada.

### 10.2 Ausencia oficial

- `POST /api/dancers/:id/official-absence` solo opera antes de `openRound`; desde `open`
  responde `409 roster_frozen`.
- `POST /api/scores/absent` (ausencia capturada por el juez) sí opera durante
  `open`/`scoring`; desde `deliberating`/`closed` responde `409 score_finality` y en
  `published`, `409 published_result_immutable`.
- Toda confirmación o revocación emite auditoría `official_absence_confirmed` /
  `official_absence_revoked`; una ausencia de juez deja su rastro en la nota (`didNotShow`).
- Revocar una ausencia confirmada no borra el hecho histórico: lo supersede con motivo y
  auditoría.
- Una ausencia nunca consume cupo de clasificación ni produce nota 0 implícita (3F se
  conserva).

---

## 11. Configuration Freeze

### 11.1 Componentes congelados

| Componente | Fuente | Se congela | Uso en resultado |
|---|---|---|---|
| Escala | `rulesetVersion.scoringScale` | sí | validación y redondeo |
| Rúbrica | `rulesetVersion.rubricId` o sintética | sí | criterios y pesos |
| Panel | ronda o modalidad al abrir | sí | quórum y autorización |
| Penalizaciones | catálogo + política | **sí (3J)** | deducción y mínimo |
| `minPenalty` / `maxPenalty` | política del reglamento | **sí (3J)** | validación server-side |
| Cupos | `qualifyingSlots` | sí | corte |
| Regla de corte | `qualificationRule` | sí | clasificación |
| Ámbito de premios | `additionalMedalists` | sí | podio/reconocimientos |
| Tipo efectivo | `resolveEffectiveRoundType` | sí | debate/resultado |
| Método de agregación | descriptor del motor | **sí (3J)** | solo documentación; no se activa |

### 11.2 Penalizaciones

1. El catálogo congelado contiene solo definiciones vigentes al abrir.
2. `minPenalty` se toma de la política congelada. Si no hay `penaltyPolicy` (ronda legacy),
   se resuelve desde el `rulesetVersion` de la ronda; si tampoco existe, cualquier operación
   que aplique penalización se rechaza con `400 penalty_policy_unavailable`. **No** se usa el
   fallback histórico de `0.30` ni el `0` del cliente.
3. `maxPenalty` se valida contra la misma política resuelta, no contra configuración viva.
4. El signo y el método de deducción se leen de la política resuelta.
5. Cambiar el catálogo global después de la apertura no altera la ronda.
6. Un único resolver compartido (`resolvePenaltyPolicy(round, snapshot, rulesetVersion)`)
   alimenta servidor y cliente; una divergencia es un fallo de paridad.

### 11.3 Agregación

`HG-3J-04B = DEFERRED` significa:

- `criteriaAggregation` y `judgePanelAggregation` permanecen almacenados y validados, pero
  **no** se convierten en lógica activa;
- el artefacto registra el método **efectivo** realmente aplicado (media aritmética simple
  mientras no se autorice otra cosa);
- ninguna rama puede seleccionar un algoritmo dormido por presencia de configuración;
- activar cualquiera de ellos exige una Human Gate nueva.

### 11.4 Ámbito de premios

Un único helper compartido resuelve `additionalMedalists` con la precedencia:

```text
snapshot.additionalMedalists
  → roundSnapshots[roundId].additionalMedalists
  → modalidad.additionalMedalists
  → categoría.additionalMedalists
  → 0
```

Servidor, exportación y cliente usan el mismo helper. Se prohíbe leer la configuración viva
cuando existe snapshot. Sin snapshot, se declara `snapshot_absent` y se usa el fallback
actual, visible en la UI.

### 11.5 Rúbrica y escala por ronda

La rúbrica que valida una nota se resuelve **desde la ronda objetivo**:

```text
round.snapshot.rubric
  → reglamento de la ronda (round.rulesetVersionId)
  → rechazo 400 rubric_unavailable
```

La escala se resuelve con la misma disciplina:

```text
round.snapshot.scoringScale
  → reglamento de la ronda (round.rulesetVersionId.scoringScale)
  → rechazo 400 scoring_scale_unavailable
```

Nunca se toma la rúbrica ni la escala de otra ronda de la misma modalidad ni «la primera
ronda». La función actual que recorre rondas por `modalityId`
(`src/types/scoring.ts`, `getEffectiveScoringScale`) se sustituye por este resolver; un
fallback a una ronda hermana es el defecto DJ-05 y debe fallar la prueba.

---

## 12. Server Enforcement

### 12.1 Escala

- `scaleMin` y `scaleMax` se validan en el servidor contra la escala congelada.
- Una nota fuera de escala se rechaza con `400 score_out_of_scale`; no se recorta en
  silencio.
- Un paso (`stepIncrements`) inválido se rechaza con `400 score_step_invalid`.
- La validación no depende del cliente. El cliente usa el mismo resolver y la misma
  comparación; una divergencia es un fallo de paridad.

### 12.2 Penalizaciones

- `minPenalty` y `maxPenalty` de la política resuelta son la autoridad.
- Una penalización por debajo del mínimo o por encima del máximo se rechaza con
  `400 penalty_out_of_range`.
- La ausencia de política aplicable es `400 penalty_policy_unavailable`.
- `POST /api/scores` y las correcciones usan el mismo resolver; no hay un mínimo por defecto
  ni en servidor ni en cliente.

### 12.3 Redondeo

- Política única: redondeo simétrico al decimal configurado (`precisionDecimals`), con el
  mismo tratamiento de epsilon en servidor y cliente.
- El servidor es la autoridad: produce `finalNetScore`, totales y clasificación.
- El cliente **no** redondea para un valor oficial; muestra el valor del servidor. Si
  necesita una previsualización, usa la misma función compartida y se compara en pruebas.
- Cambiar la política exige una decisión explícita y pruebas de paridad.

### 12.4 Fronteras de rol

| Operación | judge | admin | superadmin |
|---|---|---|---|
| Calificar su panel | sí | no | no |
| Corregir nota | no | sí, con motivo | sí, con motivo |
| Confirmar/revocar ausencia | no | sí, según estado | sí, según estado |
| Crear/reemplazar participante | no | sí, según estado | sí, según estado |
| Abrir/cerrar/publicar | no | sí | sí |
| Reabrir | no | no | sí |
| Forzar cierre | no | sí, con motivo | sí, con motivo |
| Resolver empate | sí (panel) | no | no |
| Reset/restore | no | no | sí |
| Leer auditoría | no | sí | sí |
| Leer resultado publicado | sí (su ronda) | sí | sí |

### 12.5 Guardas de mutación

Toda ruta que pueda alterar un resultado oficial debe:

1. comprobar el estado de la ronda;
2. exigir rol y pertenencia;
3. exigir motivo cuando la operación lo requiera;
4. emitir auditoría;
5. devolver un código de máquina;
6. persistir antes de responder éxito;
7. no dejar estado parcial si falla.

---

## 13. Legacy

### 13.1 `resolveEffectiveRoundType()`

Función conceptual única, pura y compartida:

```text
resolveEffectiveRoundType({
  round,
  modality,
  snapshot,
  rounds
}) → {
  type: RoundType | null,
  source: 'round' | 'legacy_modality' | 'snapshot' | 'none',
  unambiguous: boolean,
  reason?: 'missing' | 'conflict' | 'legacy_undetermined'
}
```

Precedencia:

1. Ronda moderna (no `legacyRoundKey`): `round.type` si está definido.
2. Ronda legacy (`isLegacyDefaultRound`): `modality.roundType` si está definido →
   `source: 'legacy_modality'`.
3. Si `round.type` no está definido y existe `snapshot.roundType`, se usa el snapshot →
   `source: 'snapshot'` (compatibilidad con snapshots antiguos).
4. Si existe snapshot y `snapshot.roundType` difiere del tipo resuelto, el resultado es
   `unambiguous: false` (`conflict`) para las rutas nuevas.
5. Si no hay tipo determinable: `type: null`, `source: 'none'`, `unambiguous: false`.
6. **Nunca** se devuelve `'final'` por defecto en la resolución.

#### 13.1.1 Implementación y estabilidad de firma

Hoy existen dos resoluciones distintas:

- `resolveEffectiveRoundType` local y no exportada en `server.ts` (posiciónal, sin snapshot,
  con fallback a `modality.roundType` para rondas modernas);
- un segundo fallback en `src/utils/roundResults.ts` (`input.roundType ?? modality.roundType`).

3J exige **una** función pura compartida, exportada desde `src/services/`, y que ambos
puntos la consuman. La extracción es parte del workstream, no de esta ejecución.

**Estabilidad de firma:** en 3J, `computeRoundMaterialProjection` sigue usando el
`round.type` crudo, exactamente como 3I, para que ninguna firma existente cambie. El tipo
efectivo se guarda **fuera** de la firma (`RoundResult.roundTypeEffective` /
`roundTypeSource`). Cambiar el campo firmado `roundType` a un tipo resuelto invalidaría todos
los bindings legacy y exige una Human Gate nueva; queda fuera de 3J.

### 13.2 Efecto de `unambiguous: false`

Las rutas nuevas de autoridad de resultado y deliberación fallan cerrado:

- no se permite registrar resolución de empate;
- no se permite publicar como resultado canónico;
- no se etiqueta como final ni se incluye en actas oficiales;
- se responde `409 round_type_unresolved` con `reason` y `roundId`.

Las rutas legacy de lectura y el flujo 3F ya existente conservan su comportamiento hasta que
el operador declare el tipo o se ejecute la migración autorizada.

### 13.3 Prohibiciones

- `isLegacyDefaultRound` **no se modifica**: decide el alcance de notas sin `roundId` y el
  panel legacy. Cambiarlo rompería 3E/3F/3G.
- No se migran datos en 3J.
- No se reescriben resoluciones legacy.
- No se inventa un binding retroactivo.
- Una ronda legacy sin resolución y con empate sigue sin ser decidida por el sistema: indulto
  o dispensa administrativa auditada, como en 3F/3I.

### 13.4 Compatibilidad legacy del artefacto

Un `RoundResult` nuevo debe tolerar:

- rondas sin snapshot (`snapshotRef: null`) — solo si el flujo legacy lo permite;
- `publicationHistory` ausente (se normaliza a `[]`);
- resoluciones bajo clave legacy `${categoryId}_${modalityId}`;
- notas sin `roundId` incluidas solo en la ronda legacy por defecto;
- `roundType` desconocido (`type: null`, `source: 'none'`);
- snapshots antiguos sin `roundType`, sin `penaltyPolicy` y sin roster.

En esos casos el artefacto declara `provenance: 'legacy_backfill'` y `verified: false` (ver
§19); no se presenta como equivalente a un artefacto nativo.

---

## 14. Persistence

### 14.1 Representación propuesta

`RoundResult` se persiste como **clave superior opcional**:

```text
roundResults: Record<roundId, {
  current: RoundResult,
  history: RoundResult[]      // versiones anteriores, más vieja → más nueva
}>
```

Razones (ADR-3J-011):

- independencia de `qualifications` y de `rounds`;
- historial append-only sin crear una segunda clave superior;
- compatibilidad con el patrón de `qualifications` de 3F;
- permite sustituir el puntero `current` sin perder el histórico.

### 14.2 Impacto en JSON

- `SUPPORTED_STATE_KEYS` pasa de 26 a 27 claves cuando se implemente.
- `migrateState` debe declarar la clave y **no** sintetizarla.
- `getPublicState` debe decidir explícitamente qué recibe cada rol (§16); no puede
  propagarse por el `...cleanState` genérico.
- `emptyState()` y `AppDatabaseState` deben declarar la clave como opcional.

### 14.3 Impacto en SQLite

Sin cutover (`HG-3J-08B = DEFERRED`):

- la clave `roundResults` se registra en `state_layout` y su tabla de proyección
  `round_results` (`round_id`, `version`, `status`, `raw_json`, `insertion_order`) es
  obligatoria; no se admite la alternativa «declarar la clave sin tabla», porque
  `readRelationalProjection` y la verificación de fidelidad la necesitan;
- `writeRelationalProjection` y `readRelationalProjection` cubren la clave;
- `persist()` escribe blob y proyección en la misma transacción;
- `migrateJsonToSqlite` verifica por igualdad profunda **antes** de escribir el blob;
- `exportSqliteToJson` verifica la coherencia blob/proyección y mantiene el veto de la fuente
  de verdad;
- V-08/V-09 se conservan: una base migrada debe ser abrible; una base sin snapshot canónico
  no se abre en runtime.

### 14.4 Validación fail-closed

Se exige un normalizador puro `normalizeRoundResult()` aplicado en:

1. lectura de estado (JSON y SQLite);
2. proyección a SQLite;
3. exportación;
4. restauración;
5. backfill.

Rechaza, sin reparar en silencio:

- `ranking` no-array o entradas sin `participantId`/`rank`;
- participantes duplicados o fuera del roster;
- `materialSignature` vacía o de tipo distinto de string;
- `version` no entero o no monótona;
- `history` en el contenedor no-array, con anidamiento o con versiones no crecientes;
- `status` desconocido;
- `qualificationCut` malformado;
- `debateTieGroups` malformado;
- referencias a snapshots o resoluciones inexistentes.

También se exige `normalizeRoundSnapshot()` para los campos nuevos (`officialRoster`,
`penaltyPolicy`, `aggregation`): un snapshot antiguo puede no tenerlos (se tolera), pero uno
presente y malformado se rechaza. La normalización se aplica en los mismos cinco puntos.

### 14.5 Errores de persistencia (DJ-14)

- Un fallo de escritura se responde `503 persistence_unavailable` con `code` y
  `correlationId`.
- El cuerpo **nunca** incluye ruta absoluta, stack, nombre de archivo del servidor ni detalle
  interno.
- El detalle completo se registra en el log del servidor.
- El estado en memoria se revierte al último estado commiteado.
- Un fallo de persistencia **no** puede reportarse como `400` de validación.

### 14.6 Recuperación (DJ-15)

- Arranque sin `server_db.json` en producción: **fail closed** con
  `state_database_missing`. Solo un flag explícito de bootstrap (`ALLOW_EMPTY_BOOTSTRAP=true`)
  permite arrancar vacío; exige auditoría y respaldo previo si existe algún archivo.
- El arranque no sobrescribe un archivo existente que no pueda validar.
- La restauración desde respaldo verifica: hash del respaldo, hash del destino escrito,
  tamaño, parseo y validación de esquema. Si no coincide, responde error y conserva el estado
  anterior.
- El cliente distingue éxito real de fallo; no se muestra «restaurado» sin verificación.

### 14.7 DJ-13 — ingesta de estado

`migrateState` deja de coercionar en silencio:

- clave **ausente** en un estado legacy: puede sintetizarse solo para las claves históricas
  conocidas (comportamiento actual de migración V1→V2/V2→V3);
- clave **presente pero malformada**: se rechaza con `state_shape_invalid` y la ruta exacta;
- `auditLog` no-array **no** se convierte en `[]` (eso borra la auditoría);
- `qualifications` no-objeto **no** se convierte en `{}`;
- `rounds`/`roundSnapshots`/`roundResults` malformados se rechazan;
- el rechazo ocurre antes de cualquier escritura y sin crear respaldos parciales.

---

## 15. API

### 15.1 Endpoints existentes que cambian

| Endpoint | Cambio | Código de error |
|---|---|---|
| `POST /api/rounds/:id/finalize` | Crea `RoundResult` al publicar; guarda de tipo y firma | `409 round_deliberation_required`, `409 round_type_unresolved` |
| `POST /api/rounds/:id/reopen` | Marca el artefacto vigente como histórico | `409 round_version_conflict` |
| `POST /api/scores` | Valida escala y política de penalización resueltas por ronda | `400 score_out_of_scale`, `400 score_step_invalid`, `400 penalty_out_of_range`, `400 penalty_policy_unavailable` |
| `PUT /api/scores/:id` | Guarda de finalidad | `409 published_result_immutable` |
| `POST /api/scores/administrative-correction` | Guarda de finalidad | `409 published_result_immutable` |
| `POST /api/scores/absent` | Guarda de finalidad | `409 score_finality`, `409 published_result_immutable` |
| `POST /api/dancers/:id/official-absence` | Congelado desde `open`; auditoría de revocación | `409 roster_frozen` |
| `POST /api/dancers` | Guarda de roster + auditoría | `409 roster_frozen` |
| `POST /api/admin/reset` | Guarda y auditoría ya ratificadas | `409 reset_finality` |
| `POST /api/admin/restore` | Guarda de finalidad + validación + `admin_restore` | `409 reset_finality`, `503 persistence_unavailable` |
| `GET /api/state` | Filtrado por rol de resultado y notas | — |
| `GET /api/audit` | Sin cambio de acceso | — |

### 15.2 Endpoint nuevo de lectura

```text
GET /api/rounds/:id/result
```

- `published`: devuelve `RoundResult` vigente (vista por rol).
- `closed`/`scoring`/`draft`: `404 result_not_available` (no hay resultado canónico).
- juez: solo si pertenece al panel y la ronda está publicada; recibe ranking agregado y su
  propia posición, sin notas ajenas.
- admin/superadmin: artefacto completo, incluido histórico y provenance.
- nunca recalcula desde `scores`.

### 15.3 Backfill explícito (migración asistida)

```text
POST /api/admin/round-results/backfill   (superadmin)
  body: { dryRun: boolean, roundIds?: string[], reason: string }
```

- `dryRun: true` devuelve qué rondas publicadas no tienen artefacto, qué firmas se
  generarían y qué divergencias se detectarían; no escribe.
- `dryRun: false` exige motivo ≥ 10, respaldo verificado y auditoría; crea artefactos
  `provenance: 'legacy_backfill'`, `verified: false`, sin presentarlos como publicados
  originalmente.
- Nunca se ejecuta automáticamente al arrancar.

### 15.4 Códigos de conflicto (DJ-16)

Todo error de conflicto lleva `code` estable y `conflict.scope` cuando aplica. El cliente no
infiere el estado desde la prosa. Tabla mínima:

```text
round_version_conflict          round_deliberation_required
round_not_mutable               round_type_unresolved
published_result_immutable      roster_frozen
score_finality                  reset_finality
persistence_unavailable         state_database_missing
state_shape_invalid             result_not_available
result_integrity_violation      tie_resolution_invalid
score_out_of_scale              score_step_invalid
penalty_out_of_range            penalty_policy_unavailable
rubric_unavailable              scoring_scale_unavailable
```

Un `400` de validación también lleva `code`; un `409` sin `code` es un defecto de contrato.
No se introduce la clase `422`: el contrato existente del servidor usa `400` para validación
y `409` para conflicto de estado.

### 15.5 Exportación (DJ-08)

El acta exportada:

- incluye solo rondas `published` con `RoundResult` válido;
- lleva manifiesto:

```text
{
  schemaVersion: 3,
  generatedAt,
  appVersion,
  publishedOnly: true,
  rounds: [{ roundId, resultId, materialSignature, contentHash }],
  contentHash
}
```

- `contentHash` es SHA-256 de la serialización canónica del contenido;
- el receptor verifica **integridad interna**: recomputa el hash y confirma que cada firma
  corresponde a las entradas firmadas del artefacto. No verifica por sí solo que el ranking
  se derive de las notas de los jueces; esa reproducibilidad exige los datos de origen y se
  audita aparte. El manifiesto lo declara (`verificationScope: 'artifact_integrity'`);
- una ronda no publicada se excluye y se informa en el manifiesto (`excluded`), nunca se
  incluye como si fuera oficial;
- una divergencia de integridad bloquea la exportación.

---

## 16. Security

### 16.1 Frontera de información

| Dato | judge | admin | superadmin |
|---|---|---|---|
| Sus propias notas | sí | no aplica | no aplica |
| Notas de otros jueces | **no** | sí | sí |
| Votos de podio de otros | **no** | sí | sí |
| Presencia de otros jueces | **no** | sí | sí |
| Mensajes de debate | solo de su ronda/panel | sí | sí |
| Resolución de empate | sí (estado y puestos, sin firma) | sí | sí |
| `resultSignature`/`resultBinding` | **no** | sí | sí |
| `qualificationCut` de otra ronda | **no** | sí | sí |
| `qualificationCut` de su ronda publicada | sí (ya visible en 3F) | sí | sí |
| `RoundResult` completo | vista de su ronda publicada | sí | sí |
| Auditoría | no | sí | sí |
| `officialAbsence` de otros | solo si es dato público de la ronda | sí | sí |

Vista de `RoundResult` para un juez (campos permitidos, lista cerrada):

```text
roundId, version, publishedAt, roundType, snapshotRef,
ranking[{participantId, participantName, rank, tied, didNotShow,
         finalNetScore, judgeCount, isPodium, isRecognition, isQualified}],
awarded[], qualificationCut{slots, qualifiedParticipantIds, tieAtCut},
tieResolution{key, resolvedAt, statusAtPublication, appliedAtPublication}
```

Se excluyen para el juez: `materialSignature`, `signatureVersion`, `integrity`,
`provenance`, `verified`, `tieResolution.resultSignature`, `qualification.assignments`
detalladas si contienen datos de otros jueces, y cualquier `resultSignature`. El
`qualificationCut` se entrega solo de su ronda y solo publicado (ya era visible en 3F).

### 16.2 Reglas

1. `/api/state` filtra `scores` a `judgeId === session.userId` para un juez.
2. `podiumVotes` y `judgeActiveDancers` se filtran o agregan; nunca se sirve el mapa completo
   a un juez.
3. El podio del juez no se calcula con notas ajenas en cliente: el servidor entrega el
   agregado de la ronda publicada.
4. Las citaciones de debate se sirven solo con los datos necesarios (participantes, puestos,
   estado), sin notas ni firmas.
5. Un juez fuera del panel no recibe resultado, cualificación ni resolución de esa ronda.
6. La firma nunca se sirve a un juez: transporta el corte de clasificación.
7. `GET /api/audit` sigue restringido a admin/superadmin.
8. El saneamiento se aplica también dentro de `history` y de las respuestas de escritura.

### 16.3 Superficie de escritura

- Toda identidad se deriva de la sesión; nunca del cuerpo.
- No hay `expectedVersion` opcional en rutas nuevas de resultado.
- Los endpoints de reemplazo de colección no se abren en 3J (`DJ-25` fuera de alcance).
- La corrección de rol de `POST /api/podium/vote` (DJ-24) está **fuera de alcance** y
  diferida en `DEFERRED-3J-08`; 3J no la implementa ni la decide.

### 16.4 Auditoría (DJ-07)

`auditLog` es append-only. Se escribe solo con `appendAuditEntry()`; no existen endpoints de
edición o borrado, y el log no se filtra dentro del estado público. Toda mutación que pueda
decidir un resultado deja asiento con `userId`, `userName`, `userRole`, `action`, `timestamp`,
`roundId` cuando aplica y `previousValue`/`newValue` con los campos materiales.

Acciones obligatorias nuevas o completadas:

```text
podium_vote_cast                 (declarada y hoy no emitida)
debate_alert_dismissed           (declarada y hoy no emitida)
dancer_created / dancer_updated / dancer_deleted
competition_updated
categories_updated
criteria_updated
user_created / user_updated
debate_message_created
judge_presence_updated
admin_restore                    (hoy se registra como bundle_imported)
official_absence_revoked
round_result_published
round_result_superseded
```

Además se conservan las acciones existentes (`score_submission`, `score_override`,
`score_deleted`, `score_reassigned`, `absence_reported`, `official_absence_confirmed`,
`tie_resolved`, `tie_resolution_superseded`, `tie_resolution_invalidated`, `admin_reset`,
`round_*`). Un fallo de persistencia de la auditoría es un fallo de la operación, no un aviso.

---

## 17. Tests

### 17.1 Principios

- Cada restricción de seguridad tiene **par negativo + positivo**.
- Cada fixture tiene **canario no vacío** antes de comparar.
- Persistencia se verifica por **igualdad profunda**, nunca por conteos.
- Ninguna prueba nueva depende de `server_db.json` ni de su MD5 (F-08).
- Ningún `skip` silencioso: un skip cuenta como fallo de gate (F-10).
- Una prueba verde no sustituye la verificación del comportamiento en la ruta real.

### 17.2 Suites obligatorias

| Fichero | Cobertura | Tipo |
|---|---|---|
| `test/step3j_result_authority.test.ts` | `RoundResult` v1, lectura publicada, no recomputación, integridad, espejo con `qualifications` | unit + integración |
| `test/step3j_finality_guards.test.ts` | corrección, ausencia, roster, reset, restore; 409 + auditoría + estado intacto | integración |
| `test/step3j_material_signature.test.ts` | Opción C, determinismo, permutación, cobertura exacta, `tiedScore` fuera, compatibilidad 3I | unit |
| `test/step3j_roster_and_config_freeze.test.ts` | roster congelado, `scaleMin`, `minPenalty`, catálogo, ámbito congelado, redondeo | unit + integración |
| `test/step3j_judge_isolation.test.ts` | notas/votos/presencia ajenos, resultado agregado, firma oculta | seguridad |
| `test/step3j_audit_and_errors.test.ts` | 9 mutaciones auditadas, códigos de máquina, persistencia 503 sin ruta | integración |
| `test/step3j_persistence_round_trip.test.ts` | `roundResults` JSON/SQLite, historial, restore, fail-closed | persistencia |
| `test/step3j_legacy_effective_type.test.ts` | resolver, ambigüedad, fail-closed, `isLegacyDefaultRound` intacto | unit + integración |
| `test/step3j_recovery_and_bootstrap.test.ts` | arranque sin DB, restore verificado, no falso positivo | integración |
| `test/step3j_export_manifest.test.ts` | acta autoverificable, solo publicadas, hash | integración |
| `test/regression_3i_result_authority_invariants.test.ts` | red independiente de 3I (DJ-17) | regresión |
| `test/browser/step3j_result_authority_client.test.ts` | cliente no aplica resolución inválida; banner reaparece; no filtra notas ajenas | navegador |

### 17.3 Casos mínimos

1. Publicar crea `RoundResult` v1 y `GET /result` lo devuelve sin recalcular.
2. Corregir una nota de ronda publicada responde `409` y no muta el artefacto.
3. Reabrir + corregir + publicar crea v2, conserva v1 en histórico y actualiza
   `publicationHistory`.
4. Confirmar/revocar ausencia en publicada responde `409`.
5. `POST /api/dancers` sobre ronda cerrada/publicada responde `409 roster_frozen` y audita.
6. La rúbrica se resuelve desde la ronda objetivo; una ronda hermana no la contamina.
7. Un juez no recibe notas/votos/presencia de otros; el admin sí.
8. Las 9 mutaciones silenciosas emiten auditoría con actor y antes/después.
9. La exportación excluye no publicadas y su manifiesto es verificable.
10. Restore que degrada una publicada responde `409 reset_finality`; `forceReset` **no** lo
    permite y conserva el estado. Un `forceReset` sobre rondas no publicadas sí audita.
11. `scaleMin` y `minPenalty` se aplican desde la política congelada (o el reglamento de la
    ronda en legacy); un fallback duro falla el test.
12. Cliente y servidor redondean igual; el oficial es el del servidor.
13. `migrateState` rechaza `auditLog` malformado sin borrar la auditoría.
14. Un fallo de persistencia responde `503` con código y sin ruta absoluta.
15. Un tipo de ronda no determinable no publica ni resuelve empate.
16. La firma no cambia por `tiedScore`, timestamps ni orden de inserción.
17. Una resolución con participante ajeno o puesto inventado se rechaza.
18. Revertir el commit de 3I hace fallar la red independiente (DJ-17).
19. `npm test` no depende de `server_db.json`; F-08 cerrado.
20. Con `node:sqlite` ausente, la suite falla explícitamente, no omite 25 pruebas.
21. La firma se recalcula desde `roundId`, `snapshotRef`, `roundType`, `lastAwardedRank`,
    `awarded`, `debateTieGroups` y `qualificationCut` del artefacto y coincide con
    `materialSignature`; `tiedScore` no la altera.
22. `RoundResult` y `qualifications[roundId]` son iguales tras publicar; una divergencia se
    detecta como `result_integrity_violation`.
23. Un restore con `forceReset` que intenta borrar un artefacto publicado falla y conserva el
    estado.
24. Una `officialAbsence` o identidad de roster modificada después de `open` responde `409
    roster_frozen`; una ausencia de juez (`didNotShow`) sí se acepta hasta el final de
    `scoring` y se congela al publicar.
25. La vista de `RoundResult` de un juez no contiene `materialSignature`, `integrity` ni
    datos de otros jueces, y el admin sí los recibe.
26. Un snapshot con `officialRoster`/`penaltyPolicy` malformado se rechaza; uno antiguo sin
    esos campos se tolera.

### 17.4 Regresión

Debe seguir verde sin editar aserciones: las suites de 3E, 3F, 3G, 3H y 3I, exportación,
concurrencia, finalidad, restauración y credenciales. **No se fija ningún total histórico como
criterio**: el criterio es la corrida real verde en la ejecución futura. Cualquier aserción
existente que falle es hallazgo de arquitectura, no excusa para relajarla.

---

## 18. CI

### 18.1 Pipeline

```text
job lint      → npm ci && npm run lint
job build     → npm ci && npm run build
job test      → npm ci && npm run build && npm test
job browser   → npm ci && npm run build && npx playwright-core install chromium
                && npm run test:browser
```

- Node: matriz 22 y 24, con `node:sqlite` disponible. `engines` conserva `>=20.19` (runtime
  de producción documentado) y el pipeline declara un preflight: la suite completa exige
  `>=22.13` y falla con un mensaje explícito por debajo. Node 20 puede seguir ejecutando el
  servidor JSON, pero no es un runtime válido para el gate de la suite completa; F-10 exige
  que esa diferencia sea explícita, no un skip silencioso.
- `npm test` requiere `dist/` por la prueba PWA: el orden es lint → build → test.
- Un `skipped > 0` falla el job.
- Un fallo de F-08/F-10 falla el job; no hay reintentos que oculten.
- Artefactos: informe de pruebas y capturas de navegador en fallo.
- `test:all` no sustituye a los jobs: si se ejecuta, no puede requerir Chromium de forma
  implícita.

### 18.2 Cierre de F-08

- Eliminar los 34 literales MD5 y las lecturas de `server_db.json` de la suite.
- Un helper único crea bases temporales fuera del repositorio.
- Ninguna prueba nueva usa ese archivo.
- La documentación deja de presentar el MD5 como aserción de suite.

### 18.3 Cierre de F-10

- Añadir una prueba de entorno que exija `isSqliteSupported() === true`.
- `run-tests.mjs` cuenta `skipped` y falla si es > 0.
- Declarar el rango de Node en `package.json`.
- Las 25 pruebas SQLite dejan de ser opcionales por accidente.

---

## 19. Migration

### 19.1 Sin migración de datos reales

`server_db.json` no se toca. La migración V1→V3 sigue ocurriendo en memoria al arrancar. No
se ejecuta `migrateJsonToSqlite` sobre datos reales en 3J.

### 19.2 Backfill de resultados publicados

No se inventa un resultado retroactivo. Estrategia:

1. Al implementar, las rondas publicadas existentes **no** tienen `RoundResult`.
2. `GET /result` responde `result_not_available` con `legacy: true`.
3. La exportación las marca como `excluded` hasta backfill explícito.
4. El operador ejecuta `POST /api/admin/round-results/backfill` con `dryRun` y revisa el
   informe.
5. El backfill crea artefactos `provenance: 'legacy_backfill'`, `verified: false`, con la
   firma calculada desde el estado vigente y auditoría. Si el tipo efectivo no es
   determinable, el artefacto conserva el `roundType` firmado crudo (compatibilidad 3I),
   deja `roundTypeEffective: null`, `roundTypeSource: 'none'` y `roundTypeUnambiguous: false`;
   **no** habilita publicación nueva ni resolución de empate, solo documenta el histórico.
6. Un artefacto backfilled no se presenta como «publicado originalmente»; se etiqueta como
   reconstrucción.

### 19.3 Reglas de migración

- No se cambia `schemaVersion` por añadir una clave opcional.
- No se sintetizan resultados en `migrateState`.
- Una clave `roundResults` ausente se lee como `{}`.
- Un `RoundResult` malformado se rechaza; no se repara.
- La migración SQLite debe verificar por igualdad profunda y conservar V-08/V-09.
- La exportación mantiene el veto de la fuente de verdad.

---

## 20. Compatibility

### 20.1 Step 3I

Se preserva explícitamente:

- `resultSignature` con el mismo universo y formato (`signatureVersion: '3I.1'`);
- validez derivada autoritativa y estados persistidos solo en los tres puntos durables;
- `superseded`/`invalidated` terminales, sin reactivación;
- reapertura siempre supersede;
- proyección material calculada **sin** aplicar la resolución;
- el camino canónico puede consultar la validez; la proyección no (desviación ratificada
  `HG-3I-06`);
- no existe `opts.applyResolution`;
- historial de resoluciones plano y append-only;
- `Round.version` no entra en la firma ni se compara para validez.

### 20.2 Step 3F

- `QualificationRecord` y su historial se conservan; el artefacto los referencia.
- El panel congelado sigue siendo la autoridad.
- GATE-C (republicación no recalcula en silencio) se conserva: una republicación crea artefacto
  nuevo, no muta el anterior.

### 20.3 Step 3E/3G/3H

- Panel congelado, ámbito congelado y frontera de rol se conservan.
- JSON sigue siendo fuente de verdad.
- SQLite sigue siendo adaptador opcional.
- La whitelist crece de forma controlada; la documentación que dice «26 claves» se actualiza
  en la misma implementación.

### 20.4 API

- Los endpoints existentes conservan su forma salvo los `409` nuevos aprobados.
- `GET /result` es aditivo.
- Los clientes no pueden inferir estados desde prosa.

---

## 21. Risks

| # | Riesgo | Prob. | Impacto | Mitigación |
|---|---|---|---|---|
| R-3J-01 | El artefacto se convierte en una segunda verdad frente a `qualifications` | Media | Divergencia | Igualdad obligatoria en la misma transacción; `RoundResult` autoridad de presentación; prueba de espejo |
| R-3J-02 | La firma de Opción C invalida bindings 3I | Media | Regresiones | Universo y formato 3I intactos; `signatureVersion`; prueba de compatibilidad |
| R-3J-03 | El backfill inventa resultados | Media | Integridad | Explícito, dry-run, `verified:false`, auditoría, nunca automático |
| R-3J-04 | El filtrado por rol rompe el podio del juez | Alta | Operación | Agregado servidor + prueba de navegador + par positivo |
| R-3J-05 | Congelar roster impide corregir errores operativos (incluidos nombre/bib) | Media | Operación | Reapertura/supersesión; no hay cancelación `open→draft` (`DEFERRED-3J-13`) |
| R-3J-06 | `minPenalty` mal interpretado | Baja | Resultado | Política congelada explícita + prueba negativa |
| R-3J-07 | Restore intenta degradar una publicada | Media | Integridad | Prohibido incluso con `forceReset`; validación + auditoría + verificación física |
| R-3J-08 | CI no se implementa y F-08/F-10 siguen abiertos | Alta sin cambio | Gobernanza | `HG-3J-08A` aprobado; workstream propio antes de cerrar 3J |
| R-3J-09 | La documentación vuelve a divergir | Media | Gobernanza | AC-3J-27 + auditoría documental |
| R-3J-10 | La ampliación de alcance introduce UI o reglas no aprobadas | Media | Gobernanza | §2.3 + §22 + gates |

Riesgo residual declarado: una corrección posterior a la publicación sigue siendo una
operación costosa (reapertura + nueva deliberación). Es el precio de la finalidad ratificada.

---

## 22. Deferred

```text
DEFERRED-3J-01  Heats / flights / tandas.
DEFERRED-3J-02  Scoring ponderado y activación de agregación dormida (HG-3J-04B).
DEFERRED-3J-03  Multi-competencia.
DEFERRED-3J-04  penalty_judge.
DEFERRED-3J-05  Analítica.
DEFERRED-3J-06  SQLite production cutover (HG-3J-08B).
DEFERRED-3J-07  Rediseño mayor de UI y UI del ciclo de vida (HG-3J-09): DJ-18, DJ-19, DJ-20,
                DJ-28, DJ-29.
DEFERRED-3J-08  Validaciones y mass assignment no aprobados (DJ-24), tokens de versión en
                reemplazos de colección (DJ-25), higiene de sesión/DoS (DJ-30), rendimiento
                de recomputación (DJ-31), autoridades muertas (DJ-32), legacy/modern drift
                (DJ-21), empate entre cierre y publicación (DJ-23).
DEFERRED-3J-09  Backfill automático de resultados legacy.
DEFERRED-3J-10  Corrección del formato no inyectivo de la firma (requiere nueva
                `signatureVersion` y migración de bindings).
DEFERRED-3J-11  Sincronización de `.github/agents/Dev.agent.md` con las invariantes 3I/3J.
DEFERRED-3J-12  DJ-22: el universo firmado excluye participantes fuera de premios/empate y
                firma el corte no resuelto. Se documenta como cota deliberada de 3I; ampliarlo
                exige nueva `signatureVersion` y una Human Gate.
DEFERRED-3J-13  Transición de cancelación / `open → draft` para corregir roster congelado.
                No existe hoy y 3J no la crea; requiere decisión humana.
```

Ninguno se promueve en silencio. Retirar un diferido exige una Human Gate.

---

## 23. ADRs

**ADR-3J-001 — `RoundSnapshot` es configuración; `RoundResult` es resultado.**
Se separan las dos autoridades para eliminar DJ-01 sin convertir el snapshot en un contenedor
mutable de resultados. Rechazado: guardar el resultado dentro de `rounds` (se reescribe con
cada mutación de ciclo de vida) o dentro de `roundSnapshots` (contamina la resolución de
ámbito congelado).

**ADR-3J-002 — El resultado publicado es inmutable y versionado.**
Toda corrección material exige reapertura y produce `vN+1`; la versión anterior pasa a
`superseded` y se conserva en el contenedor `roundResults[roundId].history`. El artefacto no
tiene historial propio. Un restore nunca borra ni degrada un artefacto publicado, ni con
`forceReset`. Rechazado: mutar el artefacto in situ (pierde trazabilidad), sobrescribir el
histórico (viola la regla de no borrar datos de competencia) o permitir que un restore
retroceda la versión publicada.

**ADR-3J-003 — La firma conserva el universo 3I; la Opción C amplía el artefacto, no la firma.**
Evita una segunda firma incompatible y preserva todos los bindings existentes. `ranking`,
`tiedScore` y los valores de presentación quedan fuera de la firma. Rechazado: ampliar la
firma al ranking completo (invalidaría 3I y haría material ruido no oficial).

**ADR-3J-004 — La resolución no forma parte de la firma; se vincula por referencia.**
Mantiene la invariante anti-circularidad de 3I. El orden resuelto vive en
`RoundResult.ranking`, no en la identidad material. Rechazado: firmar el orden resuelto
(la resolución se invalidaría a sí misma).

**ADR-3J-005 — El corte de cualificación se firma sin resolver.**
Con `cut_line_tie_expansion`, el conjunto de clasificados es invariante a la resolución; la
firma representa el insumo. Si la regla cambiara, se exigiría nueva versión de firma.

**ADR-3J-006 — La corrección post-publicación se resuelve por reapertura formal.**
Satisface `HG-3J-02` sin crear una vía de mutación directa. Rechazado: corregir en caliente y
recalcular en silencio (el defecto que 3J cierra).

**ADR-3J-007 — El roster oficial se congela en el snapshot.**
La identidad usada para el resultado no puede cambiar por una edición posterior de
`state.dancers`. Rechazado: leer el roster vivo al publicar (DJ-03/DJ-04).

**ADR-3J-008 — La configuración relevante se congela y se aplica desde el snapshot.**
Incluye política y catálogo de penalizaciones, escala, ámbito y tipo efectivo. Rechazado:
fallbacks duros que alteran la regla congelada (DJ-10, DJ-11).

**ADR-3J-009 — `resolveEffectiveRoundType` es única y fail-closed.**
Un tipo no determinable no entra en las rutas nuevas de resultado/deliberación. Rechazado:
asumir `'final'` por defecto (el defecto actual). `isLegacyDefaultRound` no se toca.

**ADR-3J-010 — `roundResults` es una clave superior opcional con tabla de proyección obligatoria.**
Permite historial independiente y evita mezclar resultado con cualificación. `schemaVersion`
sigue 3; la whitelist crece a 27 y SQLite añade `round_results` (no se admite una clave
declarada sin representación). Rechazado: anidar en `qualifications` (acopla dos ciclos de
vida), no persistir (DJ-01) o dejar la representación SQLite a elección del implementador
(rompe la fidelidad verificable).

**ADR-3J-011 — El backfill es explícito, auditado y no verificado por defecto.**
No se inventan resultados al arrancar. Rechazado: backfill automático en migración.

**ADR-3J-012 — El juez solo ve su propia captura y los agregados publicados.**
Codifica `HG-3J-04C`. Rechazado: seguir sirviendo notas/votos/presencia ajenos (DJ-06).

**ADR-3J-013 — Todos los conflictos llevan código de máquina.**
El cliente no interpreta prosa. Rechazado: inferir estado desde mensajes en español (DJ-16).

**ADR-3J-014 — La ingesta de estado falla cerrado; los errores de persistencia son 503.**
No se coaccionan colecciones ni se filtran rutas. Rechazado: reparar en silencio (DJ-13/14).

**ADR-3J-015 — El acta es verificable (integridad interna) y solo incluye publicadas.**
Manifiesto con hash y firmas por ronda; declara `verificationScope: 'artifact_integrity'`.
Rechazado: exportar cualquier ronda con recálculo vivo (DJ-08).

**ADR-3J-016 — F-08/F-10 se cierran antes de cualquier trabajo que toque los mismos módulos.**
La red de regresión debe ser independiente y el CI debe fallar con skips. Rechazado:
implementar 3J sobre una suite que no protege 3I (DJ-17/DJ-26).

**ADR-3J-017 — Una sola reconciliación documental, sin reescribir decisiones ratificadas.**
Las actualizaciones se limitan a estado de gates, alcance y semántica nueva. Rechazado:
repetir la reconciliación de `2c8fb20` o renumerar IDs (DJ-27).

**ADR-3J-018 — El tipo nuevo se llama `CanonicalRoundResult` en código.**
Evita la colisión con el tipo dormido `RoundResult` de `src/types/domain.ts`. El nombre
conceptual del contrato sigue siendo `RoundResult`. Rechazado: reutilizar el nombre y
sobrescribir el tipo histórico (rompe compilación y confunde autoridad).

**ADR-3J-019 — El restore nunca ejerce autoridad sobre un resultado publicado.**
`forceReset` solo cubre rondas no publicadas. Recuperar un desastre que afecte una ronda
publicada exige reconstrucción + reapertura explícita, no un restore silencioso. Rechazado:
permitir que un respaldo antiguo borre o degrade artefactos publicados.

---

## 24. Acceptance Criteria

| ID | Criterio verificable | Evidencia |
|---|---|---|
| **AC-3J-01** | Publicar una ronda crea un `RoundResult` v1 inmutable con ranking completo, snapshot ref, firma y procedencia. | `step3j_result_authority` |
| **AC-3J-02** | `GET /api/rounds/:id/result` de una ronda publicada devuelve el artefacto y **no** recalcula desde notas vivas; una ronda no publicada responde `404 result_not_available`. | `step3j_result_authority` |
| **AC-3J-03** | Una corrección material sobre ronda publicada responde `409 published_result_immutable`, no muta el artefacto y exige reapertura; reabrir+corregir+publicar crea v2 y conserva v1. | `step3j_finality_guards` |
| **AC-3J-04** | Confirmar o revocar ausencia oficial en ronda publicada responde `409` y no altera el resultado congelado. | `step3j_finality_guards` |
| **AC-3J-05** | `POST /api/dancers` no reemplaza a un participante de ronda abierta/cerrada/publicada sin guarda; responde `409 roster_frozen` y audita el intento. | `step3j_finality_guards` |
| **AC-3J-06** | La rúbrica y la escala de una nota se resuelven desde la ronda objetivo, nunca desde otra ronda de la modalidad. | `step3j_roster_and_config_freeze` |
| **AC-3J-07** | Un juez no recibe notas, votos ni presencia de otros jueces; la vista de `RoundResult` cumple la lista cerrada de §16.1 (sin `materialSignature`, `integrity` ni datos ajenos). El admin recibe todo. | `step3j_judge_isolation` |
| **AC-3J-08** | Las nueve mutaciones que deciden resultado emiten auditoría append-only con actor, antes/después y motivo cuando aplica. | `step3j_audit_and_errors` |
| **AC-3J-09** | La exportación incluye solo rondas publicadas y produce un manifiesto verificable con SHA-256 y firmas por ronda, declarando `verificationScope: 'artifact_integrity'`. | `step3j_export_manifest` |
| **AC-3J-10** | `POST /api/admin/restore` nunca borra, sustituye ni degrada un `RoundResult` publicado; sin artefactos coincidentes responde `409 reset_finality` incluso con `forceReset`; audita `admin_restore` y no reporta éxito sin verificación física. | `step3j_finality_guards` |
| **AC-3J-11** | El snapshot congela política y catálogo de penalizaciones; `minPenalty`/`maxPenalty` se resuelven con un helper único desde snapshot o reglamento de la ronda y se aplican en servidor; sin política, se rechaza (nunca `0.30`/`0`). | `step3j_roster_and_config_freeze` |
| **AC-3J-12** | Servidor y cliente aplican la misma política de redondeo y el mismo resolver de escala/penalización; el valor oficial es el del servidor. | `step3j_roster_and_config_freeze` |
| **AC-3J-13** | Servidor, exportación y cliente usan el mismo helper de ámbito de premios congelado; editar la configuración viva no cambia una ronda con snapshot. | `step3j_roster_and_config_freeze` |
| **AC-3J-14** | `migrateState` rechaza colecciones malformadas (`auditLog`, `qualifications`, `rounds`, etc.) sin borrar datos y sin escritura parcial. | `step3j_persistence_round_trip` |
| **AC-3J-15** | Un fallo de persistencia responde `503 persistence_unavailable` con `correlationId`, sin ruta absoluta ni stack. | `step3j_audit_and_errors` |
| **AC-3J-16** | Arrancar sin base de datos falla cerrado salvo bootstrap explícito; una restauración rechazada se reporta como fallo y conserva el estado anterior. | `step3j_recovery_and_bootstrap` |
| **AC-3J-17** | Todos los conflictos de resultado/finalidad llevan `code` estable y `conflict.scope`; ninguno exige interpretar prosa. | `step3j_audit_and_errors` |
| **AC-3J-18** | `resolveEffectiveRoundType` es única, determinista y fail-closed; un tipo no determinable no publica ni resuelve empate; `isLegacyDefaultRound` no cambia; la firma 3I conserva el `round.type` crudo. | `step3j_legacy_effective_type` |
| **AC-3J-19** | La firma conserva el universo/formato 3I, es determinista, no incluye `tiedScore`/timestamps/orden de inserción, y puede recalcularse desde `roundId` + `snapshotRef` + `roundType` + `lastAwardedRank` + `awarded` + `debateTieGroups` + `qualificationCut` del artefacto; una permutación inválida se rechaza. | `step3j_material_signature` |
| **AC-3J-20** | `RoundResult.ranking` cubre exactamente el roster congelado, una vez por participante, con `rank: null` para ausentes/sin nota, empates y ausencias representados; `awarded` excluye ausentes; un cambio posterior del roster no lo altera. | `step3j_roster_and_config_freeze` |
| **AC-3J-21** | `roundResults` sobrevive el round-trip JSON/SQLite con igualdad profunda; el historial del contenedor es append-only; un artefacto o snapshot malformado se rechaza. | `step3j_persistence_round_trip` |
| **AC-3J-22** | F-08 cerrado: la suite no depende de `server_db.json` ni de sus MD5. | `step3j_*` |
| **AC-3J-23** | F-10 cerrado: sin `node:sqlite` la suite falla explícitamente; ningún skip silencioso. | `step3j_*` |
| **AC-3J-24** | Existe una red de regresión independiente que falla si se revierten las invariantes 3I (DJ-17). | `regression_3i_result_authority_invariants` |
| **AC-3J-25** | El pipeline de CI queda diseñado con jobs lint/build/test/browser, matriz Node 22/24, `engines >=20.19` y preflight de suite que exige `>=22.13`. | CI (diseño) |
| **AC-3J-26** | `RoundResult` y `qualifications[roundId]` son iguales en la misma transacción de publicación; una divergencia es `result_integrity_violation`. | `step3j_result_authority` |
| **AC-3J-27** | `ROADMAP`, `PROJECT_CONTEXT` y este contrato reflejan el estado real: gates ratificados, alcance, diferidos y STOP; los documentos 3I se marcan como históricos sin reescribir sus decisiones. | auditoría documental |
| **AC-3J-28** | No se modificó código, `server_db.json`, lockfiles ni workflows; el árbol queda limpio tras el commit documental. | verificación Git |

Cada AC debe aportar en la implementación: código + prueba + comando + salida. Un AC «verde»
sin ruta real ejercitada no cuenta.

---

## 25. STOP Condition

**Veredicto de esta ejecución:**

```text
STEP 3J — ARCHITECTURE READY
```

La auditoría independiente (`ARCH-G`) revisó el contrato en tres rondas: la primera devolvió
`READY WITH FIXES`, la segunda verificó el cierre de los defectos materiales y la tercera
confirmó que los bloqueos restantes quedaban resueltos. El contrato resultante es
autoconsistente con `HG-3J-01..10`, con las invariantes ratificadas de Step 3I y con
`ROADMAP`/`PROJECT_CONTEXT`.

La implementación de cualquiera de los workstreams descritos aquí permanece **bloqueada**
hasta una IMPLEMENTATION AUTHORIZATION GATE independiente, con:

1. autorización humana explícita;
2. designación de implementador y reviewer separados;
3. confirmación de que `HG-3J-01..09` conservan el estado de §3;
4. autorización específica para la clave `roundResults` y para el cierre de F-08/F-10;
5. prohibición de ejecutar migración sobre datos reales.

Este contrato no autoriza código, CI, UI, cutover de SQLite ni migración. Cualquier
contradicción detectada durante la implementación se documenta y detiene el trabajo; no se
resuelve reinterpretando una Human Gate.

**FIN DEL CONTRATO.**
