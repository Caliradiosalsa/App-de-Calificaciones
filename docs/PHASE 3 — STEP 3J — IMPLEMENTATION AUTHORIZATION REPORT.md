# PHASE 3 — STEP 3J — IMPLEMENTATION AUTHORIZATION REPORT

**STEP 3J — RESULT AUTHORITY, FINALITY AND AUDIT CLOSURE**

| Campo | Valor |
|---|---|
| Tipo | Implementation Authorization Gate (solo análisis documental) |
| Baseline | `450d890ccdff3819f8cae149257be38e61e5e14d` |
| `origin/main` | `450d890ccdff3819f8cae149257be38e61e5e14d` |
| Rama | `main`, árbol limpio, staging vacío |
| `server_db.json` MD5 | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` (intacto) |
| Contrato auditado | `docs/PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT.md` |
| Implementación | **NO iniciada, NO autorizada** |
| Veredicto | `STEP 3J — IMPLEMENTATION NOT AUTHORIZED` (ver §22) |

---

## 1. Baseline

```text
git rev-parse HEAD              450d890ccdff3819f8cae149257be38e61e5e14d
git rev-parse origin/main       450d890ccdff3819f8cae149257be38e61e5e14d
git branch --show-current       main
git status --short              (vacío)
git diff --cached               (vacío)
md5sum server_db.json           7ea3a9cd4e475ad9a17a9b0c6e80c4f0
git ls-files server_db.json     (vacío; no trackeado)
git diff --check                (limpio)
```

`HEAD` es `docs(3j): define result authority and finality architecture`, con solo tres
documentos: contrato 3J, `ROADMAP.md` y `PROJECT_CONTEXT.md`. No hay cambios de código,
tests, lockfiles, workflows ni datos.

**Baseline: PASS.** No se modificó nada durante este gate.

---

## 2. Human Gates

Estado verificado en el contrato §3 y en `docs/ROADMAP.md`:

| Gate | Estado en repositorio | Esperado | Resultado |
|---|---|---|---|
| HG-3J-01 | APPROVED | APPROVED | OK |
| HG-3J-02 | APPROVED | APPROVED | OK |
| HG-3J-03 | APPROVED | APPROVED | OK |
| HG-3J-04A | APPROVED | APPROVED | OK |
| HG-3J-04B | DEFERRED | DEFERRED | OK |
| HG-3J-04C | APPROVED | APPROVED | OK |
| HG-3J-05 | APPROVED | APPROVED | OK |
| HG-3J-06 | APPROVED | APPROVED | OK |
| HG-3J-07 | APPROVED — OPCIÓN C | APPROVED — OPTION C | OK |
| HG-3J-08A | APPROVED | APPROVED | OK |
| HG-3J-08B | DEFERRED | DEFERRED | OK |
| HG-3J-09 | DEFERRED | DEFERRED | OK |
| HG-3J-10 | APPROVED (cerrada en `2c8fb20`) | APPROVED / CLOSED | OK |

**No hay `HUMAN GATE INCONSISTENCY`.** Las decisiones ratificadas no se reinterpretan en este
informe; los defectos de §5–§12 son defectos de **especificación**, no de gate.

---

## 3. Contract Verification

### 3.1 Integridad estructural

- 25 secciones presentes (§0–§25).
- 19 ADR (`ADR-3J-001..019`), sin numeración duplicada.
- 28 AC (`AC-3J-01..028`), sin duplicados.
- Registro de diferidos `DEFERRED-3J-01..13`.
- Matriz de mutaciones, modelo de autoridad, firma, legacy, persistencia, API, seguridad,
  tests, CI, migración y stop.
- Estado del contrato: `ARCHITECTURE READY`.

### 3.2 Resultado

El contrato es **estructuralmente completo**, pero **no es implementable tal como está** por
los bloqueos de §5–§12. La causa no es ambigüedad menor: una premisa central (invariancia del
corte de cualificación) es falsa contra el motor vigente, y el ciclo de vida del artefacto se
contradice entre secciones.

### 3.3 Clasificación

```text
CONTRACT STRUCTURALLY COMPLETE
CONTRACT SEMANTICALLY NOT IMPLEMENTABLE (blockers BLK-3J-01, 02, 05, 06, 07, 08, 10, 11, 12)
```

---

## 4. Step 3I Compatibility

Se verificó que 3J **extiende** 3I y no lo sustituye:

| Invariante 3I | Estado en 3J | Resultado |
|---|---|---|
| `resultSignature` como identidad material | Conservada, mismo universo y formato | OK |
| `round.version` fuera de la firma | Conservado (ADR-3I-009) | OK |
| `ACTIVE` / `SUPERSEDED` / `INVALIDATED` | Conservados; terminales no se reescriben | OK |
| `round_not_mutable` en publicada | Conservado | OK |
| `reset_finality` + `forceReset` | Conservado y ampliado a restore sin permitir borrado | OK |
| Reapertura supersede autorización | Conservada | OK |
| Proyección material sin aplicar resolución | Conservada (HG-3I-06) | OK |
| Sin `opts.applyResolution` | Conservado | OK |
| Indulto legacy (snapshot + publicationHistory) | Conservado; `isLegacyDefaultRound` intacto | OK |
| Sanitización de `tieResolutions` al juez | Conservada y ampliada | OK |

**Conclusión 3I: COMPATIBLE en el modelo.** Sin embargo, 3J propone una invariancia de
cualificación que 3I/3F no garantizan (BLK-3J-01) y un ciclo de vida de artefacto que
contradice el estado real de reapertura (BLK-3J-02). No se rompe 3I por decisión; se rompería
por una premisa incorrecta del contrato.

---

## 5. RoundResult Authority — Auditoría

### 5.1 Lo que sí queda inequívoco

- `RoundSnapshot` = configuración congelada (más roster, §10).
- `RoundResult` = resultado publicado inmutable.
- `qualifications` = registro 3F conservado por compatibilidad.
- La cadena `scores → resultado matemático → resolución → cualificación → RoundResult →
  publicación` está definida.
- `RoundResult` no se recalcula en lectura; `GET /result` es la autoridad.

### 5.2 Hallazgos

**F-A1 (BLK-3J-01, crítico) — La invariancia del corte de cualificación es falsa.**
§6.1, §7.2 y ADR-3J-005 afirman que `cut_line_tie_expansion` hace que el **conjunto** de
clasificados sea invariante a la resolución. El motor vigente marca `isQualified` por
`rank <= slots` después de aplicar la resolución (`src/services/qualificationEngine.ts`), y
la resolución reescribe `rank` (`src/utils/roundResults.ts`). Caso mínimo:

```text
slots = 1, A/B empatados en 1–2
sin resolución:  A:1 B:1 → clasifican {A,B}, tieAtCut = true
con resolución:  B:1 A:2 → clasifica {B},  tieAtCut = false
firma material:  qids = {A,B}, tieAtCut = true
```

Resultado: el artefacto contendría `qualification = {B}` y
`qualificationCut.qualifiedParticipantIds = {A,B}`. La afirmación de §6.1 (“la membresía es
invariante”) es **falsa**. AC-3J-26, correctamente leída como igualdad entre
`RoundResult.qualification` y `qualifications[roundId]` **en la transacción de publicación**,
sí es implementable; lo que no puede implementarse es la premisa de invariancia ni la
instrucción de “no tratar la diferencia como divergencia” aplicada al corte. Es una decisión
de **quién avanza**, no cosmética, y debe corregirse en el contrato antes de codificar.

La corrección propuesta es **documental**: declarar como autoridad el comportamiento vigente
(la cualificación usa el ranking resuelto) y describir `qualificationCut` como el corte no
resuelto. No crea una regla nueva. Si el operador quisiera **forzar** la invariancia del
conjunto clasificado, eso sí sería una regla nueva y exigiría una Human Gate adicional.

**F-A2 (BLK-3J-02, crítico) — Ciclo de vida contradictorio en reapertura.**
- §6.4: “v1 sigue publicado como HISTÓRICO”.
- §9.5: “el `RoundResult` vigente pasa a histórico”.
- §15.2: `scoring` → `404 result_not_available`; admin recibe histórico.
No hay tabla que defina: ¿`current` sigue siendo v1?, ¿v1 cambia a `superseded` al reabrir o
solo al publicar v2?, ¿qué devuelve `GET /result` durante `scoring` a admin y a juez?
AC-3J-02/03/21 no son verificables sin esa tabla.

**F-A3 (condición C-3J-09) — Ronda publicada sin artefacto no tiene contrato.**
Es el estado obligatorio tras actualizar y antes del backfill. §19.2 dice `result_not_available`
con `legacy: true`; §15.2 no define status HTTP, cuerpo ni comportamiento de podio/export.
AC-3J-02 no distingue 404, 409 o 200 con error.

**F-A4 — `qualifications` sigue siendo una segunda superficie de lectura.**
`GET /api/rounds/:id/qualification` sirve el registro 3F, no `RoundResult.qualification`. El
espejo AC-26 mitiga la escritura, pero no obliga a que la lectura de “quién avanza” use el
artefacto. Riesgo de dos respuestas tras un restore parcial o una edición manual.

**F-A5 — No hay AC que prohíba a las superficies administrativas recalcular en vivo.**
AC-3J-02 cubre el endpoint nuevo; AC-3J-09 la exportación; AC-3J-07 al juez. `PodiumView`,
`App`, `SuperAdminPanel` y `ResultsExportCenter` siguen recalculando hoy desde `scores`
vivos. Un suite verde es compatible con que el defecto DJ-01 persista en la UI de mesa.

**F-A6 — `officialRoster` no existe todavía.**
`RoundSnapshot` no tiene roster; §10.1 lo exige. Es implementable, pero ninguna AC enumera la
forma, el normalizador ni la cobertura exacta.

**F-A7 — `awarded` vs `ranking` y `tied`.**
El contrato ya distingue conjunto firmado (no resuelto) de ranking resuelto, correcto. Falta
una obligación de prueba explícita: `tied` debe venir de `debateTieGroups`, no de
`DancerResult.isTied` (el motor lo pone `false` al resolver), y `rank` de un no puntuado debe
ser `null`, no `0`.

**F-A8 (BLK-3J-11, alto) — `roundType` firmado no es necesariamente `round.type`.**
`computeRoundMaterialProjection` recibe `round.type`, pero `calculateRoundResults` firma
`input.roundType ?? modality.roundType` (`roundResults.ts`). Una ronda legacy sin `type` firma
el tipo de la modalidad y el artefacto guardaría `roundType: null`. La reconstrucción desde el
artefacto (AC-19) falla. Debe almacenarse el valor **realmente firmado**.

**F-A9 — Segunda autoridad de lectura de cualificación.**
`GET /api/rounds/:id/qualification` sigue sirviendo `appState.qualifications`, no
`RoundResult.qualification`. El espejo de escritura no obliga a que la lectura use el
artefacto; tras una reapertura, `exitDeliberation` puede reescribir `qualifications` mientras
v1 sigue vigente. Debe declararse la superficie de lectura autoritativa o marcar la 3F como
solo compatibilidad.

**F-A10 — Superficies cliente siguen recalculando en vivo.**
`PodiumView`, `App`, `SuperAdminPanel` y `ResultsExportCenter` consumen `scores` vivos.
Ninguna AC obliga a que las superficies administrativas lean `RoundResult`; un suite verde es
compatible con que DJ-01 persista en la UI de mesa.

---

## 6. `resultSignature` — Auditoría

### 6.1 Lo que sí queda inequívoco

- Una sola función (`computeResultSignature`) y un solo origen de producción
  (`computeRoundMaterialProjection`).
- Universo cerrado 3I; Opción C amplía el artefacto, no la firma.
- `signatureVersion` fuera de la cadena firmada.
- `tiedScore` fuera de la firma.
- `Round.version` fuera de la firma y fuera de la comparación.
- Serialización de §7.3 coincide con la implementación vigente (orden lexicográfico de
  componentes, no “rank primero”).
- Cobertura exacta y permutación ya existen en dos capas.

### 6.2 Hallazgos

**F-S1 (BLK-3J-01) — Corte no resuelto vs cualificación resuelta.** Ver F-A1.

**F-S2 (condición) — `roundType` firmado.**
El contrato dice “raw `round.type`”, pero el motor firma `roundType` resuelto con fallback a
`modality.roundType` (`roundResults.ts`). Una ronda legacy sin `type` puede firmar el tipo de
la modalidad y el artefacto guardar `roundType: null`. La reconstrucción desde el artefacto
falla. Debe guardarse **el valor realmente firmado**.

**F-S3 (condición) — `integrity.contentHash` sin canonicalización.**
No hay orden de campos, lista de exclusión ni relación con la firma. Dos implementaciones
pueden discrepar. Debe reutilizar un serializador canónico único.

**F-S4 (condición) — Orden con `localeCompare` en la proyección.**
El string se reordena con `.sort()` (seguro), pero los arrays de la proyección usan
`localeCompare`. Si alimentan `contentHash`, el hash puede variar por locale. Prohibirlo o
normalizar.

**F-S5 (condición) — Identificadores con separadores.**
La firma no es inyectiva. El contrato exige validación en escritura nueva, pero no hay AC ni
política para IDs legacy. Debe separarse “nuevo” de “backfill”.

---

## 7. Finality — Auditoría

### 7.1 Estado actual del código

Las rutas que deciden resultado **no tienen** la guarda que el contrato exige:

- `PUT /api/scores/:id`: sin comprobación de estado de ronda.
- `POST /api/scores/administrative-correction`: sin comprobación.
- `POST /api/dancers/:id/official-absence`: sin comprobación; confirmar y revocar en publicada.
- `POST /api/dancers`: upsert ciego, sin guarda y sin auditoría.
- `DELETE /api/dancers/:id`: solo bloquea `closed`/`published`; en `open`/`scoring` borra notas.
- `POST /api/dancers/batch-import`: sin guarda.
- `POST /api/admin/restore`: sin guarda de finalidad.
- `DELETE /api/scores/:id` y `transfer`: permitidos en `deliberating`.

La cadena `reopen → corregir → publicar` sí funciona mecánicamente (reapertura con motivo,
supersesión de la resolución, historial, nueva cualificación).

### 7.2 Hallazgos

**F-F1 (condición C-3J-10, no bloqueante) — “Nueva firma” no es un invariante.**
Una corrección material que no altere `awarded`, `debateTieGroups` ni `qualificationCut`
(por ejemplo, corregir un puesto 3 de 6) produce una firma **idéntica**. La identidad de la
v2 la dan `resultId`, `version` y `publicationId`, no la firma. AC-3J-03 no exige una firma
distinta; el diagrama de §9.2 debe decir “firma recalculada, puede ser idéntica”. Es una
corrección de redacción, no un bloqueo de implementación.

**F-F2 (BLK-3J-02) — No hay predicado único de finalidad.**
`publishedAt` no se limpia al reabrir; `status` vuelve a `scoring`. Un implementador puede
bloquear la corrección legítima usando `publishedAt`, u omitir el artefacto usando solo
`status`. Debe existir `isResultFinal(round, state)` y una tabla estado × artefacto.

**F-F3 (BLK-3J-05) — La matriz de mutaciones no cubre toda la superficie de escritura.**
Faltan `DELETE /api/dancers/:id`, `POST /api/dancers/batch-import`, `POST /api/scores/transfer`,
`POST /api/rounds/:id/open` y `POST /api/rounds/:id/emergency-quorum-override`. El contrato
**sí** cubre `DELETE /api/scores/:id` en `deliberating`, la resolución en `draft`/`ready` y
`GET /qualification` (lectura); el informe no debe contarlas como omisiones. Además, §15.1
sigue sin ser un contrato completo de request/respuesta/auditoría por ruta.

**F-F4 — Reapertura no recaptura snapshot (3I E14).**
Es correcto para conservar configuración, pero implica que una corrección de roster no es
posible tras publicar. El contrato lo reconoce en §10.1 y lo deja diferido; debe ser explícito
en AC-3J-05.

---

## 8. Restore / Reset — Auditoría

**F-R1 (BLK-3J-05/10) — Restore es hoy un bypass total.** Reemplaza rondas, snapshots,
cualificaciones, historiales, resoluciones y roster; no valida artefactos porque aún no
existen; no compara `resultId/version/materialSignature/history`; no emite `admin_restore`;
puede hacer retroceder `appState.version`; un fallo de persistencia devuelve 500 con prosa,
no 503 con código.

**F-R2 — Reset preserva artefactos, pero degrada reproducibilidad.** `forceReset` puede dejar
una publicada sin notas; la resolución queda `stale` y el acta deja de ser reproducible. El
contrato solo lo hace visible por `drift`; no exige un marcador `publication_degraded` ni que
la exportación lo bloquee o etiquete. Es una condición no bloqueante, pero debe quedar escrita.

**F-R3 — `forceReset` no debe levantar la prohibición de restore sobre publicadas.** El
contrato ya lo dice (§9.4); la implementación debe probarlo con seis casos: backup antiguo,
artefacto ausente, ranking mutado, resurrección de resolución, estado idéntico aceptado,
estado sin publicadas aceptado.

---

## 9. Roster / Official Absence — Auditoría

**F-O1 (BLK-3J-05) — La congelación no cubre todos los escritores.** `POST /api/dancers`,
`DELETE /api/dancers/:id`, `batch-import` y `official-absence` no comparten guarda. El
predicado de §10.1.7 (participante en cualquier ronda `open` o posterior) es correcto, pero
no está asignado a rutas concretas ni a AC.

**F-O2 (BLK-3J-12, alto) — `officialAbsence` es global, no por ronda.** El contrato lo declara
congelado en el roster, pero no define si una ausencia es de competencia o de ronda. En una
modalidad con varias rondas, bloquear `officialAbsence` mientras la ronda 1 está abierta
impide registrar una ausencia legítima para la ronda 2. Debe declararse: `officialAbsence` es
de participante/competencia; `didNotShow` es el canal por ronda. Sin esto, AC-3J-04 no tiene
postcondición.

**F-O3 — Dos fuentes de ausencia, una sola en el acta.** El motor combina
`officialAbsence.confirmed` y notas `didNotShow`; el artefacto debe llevar `source:
'absence'` y conservar ambas procedencias. El contrato ya lo pide; falta prueba de que no se
confunden al revocar (hoy la revocación borra `didNotShow`).

---

## 10. Security / Roles — Auditoría

**F-X1 (BLK-3J-06) — `/api/state` no tiene proyección de juez definida.**
Hoy es un denylist de dos claves (`processedOperations`, `auditLog`) sobre un spread del
estado. El contrato dice “filtrar **o** agregar” sin definir el DTO. Dos funciones existentes
dependen de datos que el filtro eliminaría: alertas de debate desde votos ajenos y consenso de
presencia entre jueces. El implementador tendría que inventar el DTO, lo que es una decisión
de seguridad no ratificada. AC-3J-07 no es testeable a nivel de campo.

**F-X2 (BLK-3J-07) — “Las nueve mutaciones” no están enumeradas.**
§16.4 lista 13 grupos de acciones; AC-3J-08 exige “las nueve”. No se puede escribir una
aserción determinista. Además, varias acciones requeridas no existen en `AuditActionType` y
hay dos escritores que evitan `appendAuditEntry` (incluido uno que genera entradas
malformadas en el catálogo de penalizaciones).

**F-X3 (BLK-3J-08) — No hay vocabulario de `conflict.scope` ni tabla ruta → código.**
13 de 18 respuestas `409` no llevan `code`; `getDomainErrorStatus` decide por prosa en
español. AC-3J-17 es inalcanzable sin una tabla normativa y sin retirar el heuristico.

**F-X4 — Sanitizador de resoluciones por denylist.** Un registro restaurado con
`resultSignature` de nivel superior sobrevive porque solo se borran `resultBinding`,
`invalidatedReason`, etc. Debe ser allowlist.

**F-X5 — Exportación sin control de acceso de servidor.** La UI oculta la exportación a
jueces, pero es código de navegador con `judgeBreakdown` y firmas. El contrato define
integridad, no autorización. Debe ser admin/superadmin, aplicado en servidor, o el manifiesto
filtrado.

**F-X6 — `POST /api/podium/vote` admite admin/superadmin.** DJ-24 está diferido; el contrato
debe decirlo explícitamente en §12.4 para que una prueba no exija lo contrario.

---

## 11. Persistence — Auditoría

**F-P1 (BLK-3J-10) — `migrateState` omite la clave nueva.**
`roundResults` debe pasarse explícitamente; si no, se pierde en cada arranque y en cada
restore, aunque esté en la whitelist. Es el canal de pérdida silenciosa más grave.

**F-P2 — La tabla `round_results` está subespecificada.** Faltan PK `(round_id, version)`,
orden de historial, granularidad de `raw_json`, autoridad columna vs raw y qué claves del
contenedor se rechazan. Sin eso, la proyección puede canonicalizar u ordenar en silencio.

**F-P3 — `readCanonicalSnapshot` no aplica whitelist ni `schemaVersion`.** Una base 3J abierta
por un binario pre-3J arranca, sirve `roundResults` y falla al primer `persist()`. Debe
fallar cerrado.

**F-P4 — La verificación de fidelidad no detecta truncamiento consistente.** `verifySqliteDatabase.ok`
solo refleja `integrity_check`; `projectionFidelity` es informativo. El único guard real es el
fixture no vacío y la prueba de igualdad profunda. Debe convertirse en gate.

**F-P5 — `PRAGMA user_version` / `sqlite_schema_version`.** Añadir tabla obligatoria sin
subir el marcador deja una base 3G indistinguible de una 3J. Es una decisión que debe quedar
escrita y probada, aunque el `schemaVersion` de aplicación siga en 3.

**F-P6 — `exportLegacyRelationalState` omite colecciones modernas.** Si existe
`round_results` sin `state_layout`, la exportación puede devolver un estado parcial en vez de
fallar.

**F-P7 — AC-3J-26 debe leerse estrictamente como transacción de publicación.** La igualdad
`current.qualification` vs `qualifications[roundId]` solo vale en el instante de publicar; no
es un invariante permanente: `exitDeliberation` reescribe `qualifications` mientras v1 sigue
vigente, y una igualdad global produciría un falso `result_integrity_violation` en una
reapertura legítima. El contrato ya menciona “en la misma transacción”; debe prohibir
explícitamente la comprobación permanente.

---

## 12. API / Concurrency — Auditoría

### 12.1 Matriz de rutas

| Route | Role | Mutable | Finality guard (contrato) | Result authority | Audit |
|---|---|---:|---|---|---|
| `POST /api/scores` | judge panel | sí | `open`/`scoring`; 409 sin código hoy | matemático hasta publicar | sí; sin `roundId` |
| `POST /api/scores/absent` | judge panel | sí | scoring; 409 | matemático | sí |
| `POST /api/scores/transfer` | admin/super | sí | no está en §9.1 (BLK-05) | matemático | sí |
| `PUT /api/scores/:id` | admin/super | sí | **falta hoy**; contrato 409 en published | matemático | sí |
| `POST /api/scores/administrative-correction` | admin/super | sí | **falta hoy** | matemático | sí |
| `DELETE /api/scores/:id` | superadmin | sí | `deliberating`/`closed`/`published` → 409 | matemático | sí |
| `POST /api/dancers` | admin/super | sí | **falta**; roster_frozen desde open | roster vivo | **no** |
| `DELETE /api/dancers/:id` | admin/super | sí | `closed`/`published`; falta open/scoring | roster vivo | **no** |
| `POST /api/dancers/batch-import` | admin/super | sí | **falta** | roster vivo | parcial |
| `POST /api/dancers/:id/official-absence` | admin/super | sí | **falta**; roster_frozen desde open | roster vivo | mal etiquetada |
| `POST /api/podium/vote` | judge/admin/super | sí | ninguna | no material | **no** |
| `POST /api/podium/tie-resolution` | judge panel | sí | published 409; draft/ready rechazado por contrato | binding de firma | sí |
| `POST /api/rounds/:id/open` | admin/super | sí | draft/ready/open | congela config; **no roster** | sí |
| `POST /api/rounds/:id/close` | admin/super | sí | deliberación/quórum | derivación provisional | sí |
| `POST /api/rounds/:id/finalize` | admin/super | sí | closed/version/quórum/validez | **crea autoridad** | sí |
| `POST /api/rounds/:id/reopen` | superadmin | sí | closed/published/motivo/versión | artefacto a histórico | sí |
| `GET /api/rounds/:id/result` | auth/panel | no | n/a | **autoridad nueva** | n/a |
| `GET /api/rounds/:id/qualification` | auth/panel | no | n/a | congelado; `derived` vivo de respaldo | n/a |
| `PUT /api/rounds/:id` | admin/super | sí | no closed/published | ninguna | sí |
| `DELETE /api/rounds/:id` | admin/super | sí | draft/ready sin snapshot/notas | ninguna | sí |
| `POST /api/admin/reset` | superadmin | sí | reset_finality/forceReset | preserva artefactos | sí |
| `POST /api/admin/restore` | superadmin | sí | **falta guarda de artefacto** | puede reemplazar | mal etiquetada |
| `POST /api/admin/round-results/backfill` | superadmin | sí | **ruta nueva** | crea legacy_backfill | **no definida** |
| `GET /api/audit` | admin/super | no | n/a | n/a | lectura |
| `GET /api/state` | auth | no | n/a | sirve scores vivos al juez | n/a |
| Export (cliente) | admin/super (UI) | no | **sin enforcement servidor** | deriva en vivo | n/a |

### 12.2 Hallazgos

**F-API1 (BLK-3J-05) — §15.1 no es un contrato de rutas.** Es una tabla “cambio + código” sin
request, respuesta de éxito, precondiciones, postcondiciones, auditoría ni idempotencia.
Omite cinco rutas afectadas (`DELETE /api/dancers/:id`, `batch-import`, `transfer`, `open`,
`emergency-quorum-override`) y no define request/respuesta/auditoría por ruta. AC-3J-17 no se
puede delimitar.

**F-API2 (BLK-3J-02) — `GET /result` no define envelope ni estado.** Falta status para
published-sin-artefacto, no-panel, no-auth, firma inválida, `scoring` con histórico, `ready` y
`deliberating`. Admin “recibe histórico” y `404` a la vez en §15.2.

**F-API3 — Tres “versiones” comparten nombre.** `round.version` (expectedVersion),
`state.version` (respuestas), `RoundResult.version` (artefacto) y `resultVersionRef` (versión
global) no están desambiguadas. `expectedVersion` sigue siendo opcional en finalize/reopen. El
contrato debe nombrar `expectedRoundVersion`, `stateVersion`, `resultVersion`.

**F-API4 — Firma ≠ concurrencia, correcto; pero el token opcional debilita finality.**
No hay ruta que use la firma como token. Sin embargo, sin `expectedVersion` obligatorio en
finalize/reopen, una publicación concurrente queda en last-write-wins.

**F-API5 — Códigos y scopes incompletos.** La tabla de §15.4 es “mínima”; no hay mapa
ruta → condición → `{status, code, scope, fields}`. El fallback genérico no emite `code`.

---

## 13. Acceptance Criteria Matrix

| AC | Status | Dependencia / motivo | Workstream |
|---|---|---|---|
| AC-3J-01 | IMPLEMENTABLE | Tipo `CanonicalRoundResult`, clave 27, roster | WS-A/WS-C/WS-E |
| AC-3J-02 | **AMBIGUOUS** | Ciclo de vida (BLK-02) y published-sin-artefacto (C-3J-09) | WS-A/WS-E |
| AC-3J-03 | **BLOCKED** | State machine (BLK-02); wording C-3J-10 | WS-B |
| AC-3J-04 | MISSING DEPENDENCY | Semántica de `officialAbsence` vs `didNotShow` (BLK-12) | WS-C |
| AC-3J-05 | MISSING DEPENDENCY | Faltan DELETE/batch-import en alcance (BLK-05) | WS-C |
| AC-3J-06 | IMPLEMENTABLE | Enumerar call sites de scoring | WS-G |
| AC-3J-07 | **AMBIGUOUS** | DTO de `/api/state` y “filtrar o agregar” (BLK-06) | WS-F |
| AC-3J-08 | **AMBIGUOUS** | “Nueve” no enumeradas, acciones inexistentes (BLK-07) | WS-F |
| AC-3J-09 | IMPLEMENTABLE | Definir enforcement servidor y `verificationScope` | WS-F/WS-A |
| AC-3J-10 | IMPLEMENTABLE | Restore de alto esfuerzo, ruta única | WS-B/WS-E |
| AC-3J-11 | IMPLEMENTABLE | Resolver compartido + call sites | WS-G |
| AC-3J-12 | IMPLEMENTABLE | Paridad servidor/cliente | WS-G/WS-H |
| AC-3J-13 | IMPLEMENTABLE | Helper único de ámbito | WS-G |
| AC-3J-14 | IMPLEMENTABLE | Validación fail-closed net-new | WS-E |
| AC-3J-15 | IMPLEMENTABLE | Infra 503 + correlationId | WS-E/WS-F |
| AC-3J-16 | IMPLEMENTABLE | Cambio de arranque | WS-E |
| AC-3J-17 | **CONTRADICTORY** | Falta tabla código/scope y heurístico de prosa (BLK-08) | WS-F/WS-E |
| AC-3J-18 | IMPLEMENTABLE | Extraer resolver; firma cruda estable | WS-G |
| AC-3J-19 | **CONTRADICTORY** | `roundType` firmado ≠ campo del artefacto (BLK-11); `contentHash` (C-3J-04) | WS-A |
| AC-3J-20 | IMPLEMENTABLE | Falta `officialRoster` y convención `rank/tied` (C-3J-12) | WS-A/WS-C |
| AC-3J-21 | **AMBIGUOUS** | PK/orden/granularidad (BLK-10) | WS-E |
| AC-3J-22 | IMPLEMENTABLE | Carve-out de aserciones (C-3J-11); F-08 es grande, no imposible | WS-H |
| AC-3J-23 | IMPLEMENTABLE AFTER CONDS | Preflight Node, TAP skip, `engines` | WS-I |
| AC-3J-24 | IMPLEMENTABLE | Un archivo independiente basta; enumerar invariantes | WS-H |
| AC-3J-25 | IMPLEMENTABLE AFTER DOC FIX | `engines` no existe; contradicción Node 20/22.13 | WS-I |
| AC-3J-26 | IMPLEMENTABLE | Igualdad en la transacción de publicación; el corte no entra en la igualdad (BLK-01) | WS-A/WS-E |
| AC-3J-27 | IMPLEMENTABLE | Cabeceras 3I obsoletas; nota de supersesión | WS-J |
| AC-3J-28 | SATISFIED (gate) | Re-verificar al cierre | WS-J |

**Resumen: 2 contradictorias (AC-17, AC-19), 4 ambiguas (AC-02, AC-07, AC-08, AC-21),
2 con dependencia faltante (AC-04, AC-05), 1 bloqueada (AC-03) y 19 implementables.** Varias
implementables llevan condiciones de redacción o infraestructura. Ninguna contradictoria o
bloqueada puede quedar así para autorizar.

---

## 14. ADR Matrix

| ADR | Decisión | Consistencia | Implementación requerida | Test |
|---|---|---|---|---|
| 001 | Snapshot config / RoundResult resultado | OK | tipos + lectura | autoridad |
| 002 | Resultado inmutable y versionado | **AMBIGUOUS** (reapertura) | state machine | ciclo de vida |
| 003 | Firma 3I intacta, artefacto ampliado | OK | serializador único | firma |
| 004 | Resolución fuera de la firma | OK | binding por referencia | validez |
| 005 | Corte firmado sin resolver | **CONTRADICTED** (F-A1) | corregir semántica | cualificación |
| 006 | Corrección por reapertura | OK | guardas | finality |
| 007 | Roster congelado | OK | `officialRoster` | roster |
| 008 | Configuración congelada | OK | snapshot + resolvers | validación |
| 009 | `resolveEffectiveRoundType` fail-closed | OK | extraer función | legacy |
| 010 | `roundResults` clave + tabla | OK con F-P2 | whitelist + SQLite | persistencia |
| 011 | Backfill explícito | OK | dry-run + audit | migración |
| 012 | Juez solo su captura + agregados | **INCOMPLETE** (DTO) | proyección por rol | seguridad |
| 013 | Códigos de máquina | **INCOMPLETE** | tabla ruta→código | errores |
| 014 | Ingesta fail-closed / 503 | OK | validadores | persistencia |
| 015 | Acta verificable (integridad interna) | OK con C-3J-04 | manifiesto + hash canónico | export |
| 016 | F-08/F-10/CI | OK con C-3J-11 | carve-out + red | tests |
| 017 | Reconciliación documental | OK | notas 3I | docs |
| 018 | `CanonicalRoundResult` | OK | renombrar dormido | compilación |
| 019 | Restore no autoriza publicadas | OK | guarda restore | finality |

**ADR-005 requiere corrección de contrato. ADR-002 requiere la tabla de ciclo de vida;
ADR-012/013 requieren especificación adicional. ADR-016 no se contradice: exige un carve-out
explícito para los guards de integridad.**

---

## 15. Implementation Workstreams

Ninguno se ejecuta en este gate.

| WS | Alcance | Dependencias | Bloqueos |
|---|---|---|---|
| **WS-0 Contract fixes** | Corregir BLK-3J-01, 02, 05, 06, 07, 08, 10, 11, 12 y re-auditar | Gate | — |
| **WS-T Test foundation** | F-08 sintético, F-10 TAP skip, DJ-17 independiente, preflight Node | WS-0 | AC-22/23/24 |
| **WS-A Result authority** | `CanonicalRoundResult`, ranking, cut, firma, `GET /result` | WS-0, WS-E | BLK-01/02/11 |
| **WS-B Finality** | guards, reopen, supersession, restore | WS-A | BLK-02/05 |
| **WS-C Roster** | `officialRoster`, absence, freeze en 4 rutas | WS-A | BLK-05, BLK-12 |
| **WS-D Tie integration** | validez, binding, corte resuelto/no resuelto | WS-A | BLK-01 |
| **WS-E Persistence** | clave 27, DDL, normalizadores, round-trip, restore | WS-0 | F-P1..P7 |
| **WS-F Security** | `/api/state` DTO, audit, sanitizers, export ACL | WS-A | BLK-06/07 |
| **WS-G Validation** | resolvers por ronda, `scaleMin`, `minPenalty`, legacy | WS-0 | F-API5 |
| **WS-H Tests** | suites §17.2 + nuevos casos | WS-A..G | AC-22 |
| **WS-I CI** | jobs, Node, skips, artifacts | WS-T | — |
| **WS-J Docs** | 3I histórico, ROADMAP, PROJECT_CONTEXT, AGENTS, README, informe | todo | — |

### 15.1 Orden obligatorio

```text
0. Corregir contrato y re-auditar
1. Test foundation (F-08, F-10, DJ-17) — ROADMAP exige red antes de tocar módulos
2. Domain/contracts (tipos, CanonicalRoundResult, officialRoster)
3. Persistence model (clave 27, DDL, normalizadores, round-trip)
4. Result authority (creación, lectura, firma)
5. Finality (guards, reopen, supersession, restore)
6. Tie integration (corte resuelto, validez, binding)
7. Validation (resolvers, scale, penalty, legacy)
8. Security/projections (state DTO, audit, export ACL)
9. API (rutas, códigos, envelopes)
10. Tests de integración y persistencia
11. Browser
12. CI
13. Documentation
14. Regression completa
```

El orden del prompt (tests al final) no se usa: el contrato y `ROADMAP` exigen cerrar F-08 /
F-10 / DJ-17 **antes** de tocar los módulos de resultado, porque hoy revertir 3I deja la suite
verde.

---

## 16. File Ownership

| Área | Owner | Archivos | Regla |
|---|---|---|---|
| API | **UN solo owner** | `server.ts` | Nadie más edita `server.ts`; ningún subagente en paralelo |
| Domain / engine | Domain owner | `src/services/judgePanelEngine.ts`, `tieResolutionIntegrity.ts`, `qualificationEngine.ts`, `roundScope.ts` | Un editor por archivo |
| Types | Domain owner | `src/types/domain.ts`, `src/types/scoring.ts` | Coordinado con API/persistencia |
| Persistence | Persistence owner | `src/server/sqliteSchema.ts`, `sqlitePersistence.ts`, `sqliteStateStore.ts`, `persistence.ts`, `stateStore.ts`, `dateValidation.ts` | Un editor por archivo |
| Client/UI | UI owner | `src/components/*`, `src/services/api.ts`, `exportService.ts`, `App.tsx` | No toca servidor |
| Tests | Test owner | `test/**` | No edita `src/` ni `server.ts` |
| CI | CI owner | `package.json`, `scripts/run-tests.mjs`, `.github/workflows/**` | No toca lógica |
| Docs | Docs owner | `docs/**`, `README.md`, `AGENTS.md` | No toca código |

**Regla dura:** `server.ts` tiene un único owner durante todo el trabajo. Los subagentes
pueden analizar cualquier archivo, pero solo el owner escribe. El reviewer es read-only.

---

## 17. Test Strategy

Antes de declarar 3J READY deben existir, como mínimo:

### 17.1 Result authority

- resultado matemático y creación de `RoundResult` v1;
- lectura publicada sin recálculo (mutar `scores` no cambia `GET /result`);
- inmutabilidad byte a byte;
- firma determinista y reconstruible desde el artefacto;
- sucesión v1→v2 con firma potencialmente idéntica y `resultId/version` distintos.

### 17.2 Finality

- corrección en published → 409 y estado intacto;
- reopen → corrección → publish → v2 + historial;
- restore: backup antiguo, artefacto ausente, ranking mutado, resolución resucitada, estado
  idéntico, estado sin publicadas;
- reset `forceReset` y marcador de degradación;
- `expectedRoundVersion` obligatorio/ausente.

### 17.3 Tie resolution

- válida, stale, invalidated, superseded;
- varios grupos;
- cobertura exacta y permutación;
- corte resuelto vs no resuelto (F-A1);
- registro validado contra la misma proyección que firma.

### 17.4 Roster

- roster congelado desde `open`;
- `officialAbsence` vs `didNotShow`;
- POST/DELETE/batch-import/official-absence rechazados;
- participante sin nota y ausente con `rank:null` fuera de `awarded`.

### 17.5 Security

- juez: sin notas/votos/presencia ajenos, sin firma/binding, con agregados definidos;
- admin/superadmin: completos;
- `tieResolutions` allowlist;
- export servidor admin-only;
- audit: 9 IDs enumerados, `roundId`, antes/después.

### 17.6 Persistence

- JSON load/persist conserva `roundResults` byte a byte;
- SQLite blob + proyección + `ignoreSnapshot` con igualdad profunda;
- fixture V3 con `roundResults` no vacío y `history` ≥1;
- `migrateState` rechaza malformados sin borrar;
- restore con artefactos;
- base 3J rechazada por binario sin whitelist.

### 17.7 Regression

- 3E, 3F, 3G, 3H, 3I sin editar aserciones de comportamiento;
- red independiente DJ-17 en al menos un archivo propio (preferible ≥2), con invariantes
  enumeradas y sin importar helpers de 3I;
- revertir `8769264` en worktree temporal debe hacerla fallar;
- `npm test` sin `server_db.json`;
- sin skips silenciosos.

### 17.8 Browser

- cliente no aplica resolución inválida;
- banner de empate reaparece;
- no filtra notas ajenas;
- paridad de redondeo y ámbito congelado.

---

## 18. CI Strategy

Diseño obligatorio (no implementado en este gate):

```text
lint    → npm ci && npm run lint
build   → npm ci && npm run build
test    → npm ci && npm run build && npm test
browser → npm ci && npm run build && npx playwright-core install --with-deps chromium
          && npm run test:browser
```

- Node 22 y 24; preflight `>=22.13` **antes** de lanzar archivos.
- `engines` no existe hoy: debe **añadirse**, no “conservarse”. Rango coherente con README
  (20.19 producción, 22.13 suite).
- `skipped > 0` falla el job. El contador debe leer TAP, no el resumen: un skip de `describe`
  reporta `tests 0`/`skipped 0` en el resumen.
- `test:all` y `test:browser` no pueden requerir Chromium implícitamente ni saltarlo en
  silencio.
- Artefactos en fallo; sin reintentos que oculten.
- CI no ejecuta migración ni toca `server_db.json`.

---

## 19. Deferred Register

Permanece fuera de implementación:

```text
heats / flights / tandas
weighted scoring
multi-competition
penalty_judge
analytics
SQLite production cutover
major UI redesign
dormant aggregation activation
```

También permanecen diferidos, ya registrados en el contrato:

```text
DEFERRED-3J-01..13, incluidos backfill automático, formato de firma no inyectivo,
sincronización Dev.agent.md y transición open→draft/cancelación.
```

No se detectó scope creep en el contrato; el riesgo es de **implementación**, si se amplía
`/api/state`, export o roster sin AC.

---

## 20. Risks

| # | Riesgo | Severidad | Mitigación exigida |
|---|---|---|---|
| R-3J-20-01 | Corrección de cualificación cambia quién avanza por una premisa falsa | Crítica | BLK-3J-01 antes de código |
| R-3J-20-02 | Artefacto en estado ambiguo tras reapertura | Crítica | Tabla estado × artefacto |
| R-3J-20-03 | Pérdida silenciosa de `roundResults` en load/restore | Crítica | Pass-through + normalizador + test |
| R-3J-20-04 | Fuga de notas/firma al juez por `/api/state` sin DTO | Alta | Allowlist por rol |
| R-3J-20-05 | Test foundation rompe aserciones 3E..3I | Alta | Carve-out aprobado + equivalencia |
| R-3J-20-06 | Restore reemplaza autoridad publicada | Alta | Guarda + version monotonic |
| R-3J-20-07 | Forward incompatibility SQLite | Media | Cierre de whitelist + backup |
| R-3J-20-08 | Códigos de conflicto incompletos | Media | Tabla ruta→código |
| R-3J-20-09 | Export cliente filtra firma | Media | ACL servidor |
| R-3J-20-10 | F-08 toca 50 archivos y datos reales | Media | Fixture sintético, no copiar PII |
| R-3J-20-11 | `roundType` firmado no reconstruible | Alta | Guardar valor firmado; prueba legacy |
| R-3J-20-12 | Ausencia global bloquea ronda 2 | Alta | Definir ámbito ausencia vs didNotShow |

---

## 21. ARCH-G Adversarial Review

**Estado:** verificación adversarial ejecutada en modo read-only sobre el contrato y este
informe. Debe intentar demostrar los 15 escenarios de §29 del prompt.

Resultados preliminares:

1. **RoundResult no es autoridad:** *demostrado parcialmente* — el modelo lo declara, pero
   §6.4/§9.5/§15.2 se contradicen en reapertura (BLK-02).
2. **Published modificable en silencio:** *demostrado en código* — `PUT` y
   `administrative-correction` no tienen guarda; el contrato la exige, pero no define la
   totalidad de rutas (BLK-05).
3. **Restore rompe finality:** *demostrado* — no hay guarda ni validación de artefactos; el
   contrato la exige, pero la implementación actual no la tiene y el contrato no fija el
   request/validación (BLK-05).
4. **Firma cambia sin cambio material:** *no demostrado* — el universo es estable; el riesgo
   es el inverso: una corrección material puede dejar la firma idéntica (C-3J-10). El
   `roundType` firmado sí puede no coincidir con el campo del artefacto (BLK-11).
5. **Tie resolution stale:** *no se reactiva*; la deriva se documenta. El riesgo es el corte
   de cualificación (BLK-01).
6. **Roster reemplazado por estado global:** *demostrado en código* — `POST/DELETE/batch/
   absence` no comparten guarda (BLK-05, BLK-12).
7. **Juez ve información indebida:** *demostrado en código* — `/api/state` sirve scores,
   votos y presencia ajenos; el contrato no define el DTO (BLK-06).
8. **Persistencia pierde RoundResult:** *demostrado* — `migrateState` no incluye la clave
   (BLK-10/F-P1).
9. **JSON/SQLite divergen:** *posible* — `verify` no convierte fidelidad en gate y
   `readCanonicalSnapshot` no valida whitelist (F-P3/P4).
10. **Legacy por ruta distinta:** *posible* — el resolver existe dos veces; el contrato exige
    uno, pero no se ha extraído (F-API5).
11. **Concurrencia confundida con result version:** *posible* — tres “versiones” con el mismo
    nombre y token opcional (F-API3, C-3J-15).
12. **AC imposible:** *corregido por la auditoría final* — AC-03, AC-22, AC-24 y AC-26 son
    implementables; quedan AC-17 (códigos) y AC-19 (`roundType`) como contradictorios, y
    AC-02/07/08/21 como ambiguos.
13. **ADR contradice otro:** *ADR-005 contra el motor*; *ADR-002 incompleto* en ciclo de vida;
    ADR-016 no se contradice (exige carve-out).
14. **Step 3I rompible:** *riesgo* — la premisa de corte y el cambio de `roundType` firmado.
15. **Scope creep:** *no demostrado en el contrato*; riesgo en la implementación de
    `/api/state`, export y roster.

**Conclusión adversarial:** los bloqueos son reales y de especificación. No se autoriza.

---

## 22. Final Authorization

```text
STEP 3J — IMPLEMENTATION NOT AUTHORIZED
```

### 22.1 Bloqueos que impiden autorizar

| ID | Bloqueo | Evidencia | Corrección exigida |
|---|---|---|---|
| **BLK-3J-01** | La invariancia del corte de cualificación es falsa | §6.1/§7.2/ADR-005 vs `qualificationEngine.ts` + `roundResults.ts` | Declarar que la cualificación congelada es la autoridad de quién avanza; `qualificationCut` documenta el corte NO resuelto y puede diferir en membresía; probar `slots=1`, empate 1–2, resolución aplicada. AC-26 se limita a `current.qualification` en la transacción de publicación |
| **BLK-3J-02** | Ciclo de vida del artefacto contradictorio en reapertura | §6.4 vs §9.5 vs §15.2 | Tabla estado de ronda × `current` × `status` del artefacto × respuesta de `GET /result` para admin/juez; definir cuándo v1 pasa a `superseded` |
| **BLK-3J-05** | Matriz de rutas y guardas incompleta | §9.1/§15.1 | Añadir `DELETE /api/dancers/:id`, `batch-import`, `transfer`, `open`, `emergency-quorum-override`; request/éxito/errores/auditoría por ruta. No cuentan como omisiones las rutas ya cubiertas: DELETE score en `deliberating`, tie resolution en draft/ready, GET qualification |
| **BLK-3J-06** | Proyección de juez indefinida | §16.1/§16.2 vs `getPublicState` | Allowlist cerrada por rol para `/api/state` + DTOs de alertas/presencia; sin `judgeBreakdown` ni firmas |
| **BLK-3J-07** | “Nueve mutaciones” no enumeradas | §16.4/AC-08 | Tabla `AUDIT-3J-01..09` con ruta, acción, actor, `roundId`, antes/después; acciones nuevas en el tipo |
| **BLK-3J-08** | Sin vocabulario de conflicto ni tabla ruta→código | §15.4/AC-17 | Tabla completa `{status, code, conflict.scope, fields}` para rutas de resultado/finalidad; prohibir 409 sin `code`; retirar heurístico de prosa |
| **BLK-3J-10** | Persistencia de `roundResults` subespecificada | §14.3/§19.3/AC-21 | Pass-through en `migrateState` (ausente ≠ `{}`), PK `(round_id,version)`, orden, granularidad, autoridad raw, whitelist en `readCanonicalSnapshot` |
| **BLK-3J-11** | `roundType` firmado ≠ campo del artefacto | §6.1/§13.1.1 vs `roundResults.ts`/`judgePanelEngine.ts` | Guardar el valor realmente firmado (`round.type ?? modality.roundType`) y probar reconstrucción en ronda legacy sin `type` |
| **BLK-3J-12** | `officialAbsence` sin ámbito definido | §10.1/§10.2/AC-04 | Declarar ausencia de participante/competencia vs `didNotShow` por ronda; postcondición para modalidad multi-ronda |

### 22.2 Condiciones no bloqueantes (posteriores a los bloqueos)

| ID | Severidad | Workstream | Condición | Aceptación |
|---|---|---|---|---|
| C-3J-01 | Alta | WS-G | Enumerar call sites de scoring | Prueba por `POST/PUT /api/scores` con ronda hermana |
| C-3J-02 | Alta | WS-F | Sanitizer allowlist de resoluciones | Registro con `resultSignature` no llega al juez |
| C-3J-03 | Media | WS-F | ACL de exportación en servidor | Juez → 403; admin → manifiesto |
| C-3J-04 | Media | WS-E | `contentHash` canónico único | Dos implementaciones/locales coinciden |
| C-3J-05 | Media | WS-B | Marcador `publication_degraded` | Reset forzado deja rastro y export lo etiqueta |
| C-3J-06 | Media | WS-E | Decidir `user_version`/tabla 3J | Decisión escrita + test 3G actualizado |
| C-3J-07 | Baja | WS-F | Completar §12.4 (config/roster/users/transfer) | Matriz rol × ruta completa |
| C-3J-08 | Baja | WS-J | Cabeceras 3I históricas | Nota de supersesión, sin reescribir 3I |
| C-3J-09 | Media | WS-A/WS-E | Published sin artefacto: status/cuerpo/`legacy:true` | AC-02 prueba 404/200-error definido y podio/export no inventan |
| C-3J-10 | Baja | WS-B | §9.2 “firma recalculada, puede ser idéntica” | AC-03 prueba v2 por `version`, no por firma distinta |
| C-3J-11 | Media | WS-H | Carve-out de aserciones de integridad | Reviewer firma mapa de equivalencia; sin cambio de comportamiento |
| C-3J-12 | Baja | WS-C | Normalizador de `officialRoster` | Snapshot malformado rechazado; antiguo tolerado |
| C-3J-13 | Media | WS-A | Segunda lectura de cualificación | `GET /qualification` sirve `RoundResult.qualification` o se declara compatibilidad |
| C-3J-14 | Media | WS-A/UI | Superficies admin dejan de recalcular | Podium/export/App leen `RoundResult` |
| C-3J-15 | Media | WS-API | `expectedRoundVersion` obligatorio en finalize/reopen | Prueba de token ausente/obsoleto |
| C-3J-16 | Baja | WS-API | `reopened` no existe en `RoundStatus` | Corregir §4.2 o documentar el estado real |

### 22.3 Lo que NO se autoriza

- No se inicia implementación.
- No se crean tests, CI, UI ni migraciones.
- No se modifica `server_db.json`.
- No se ejecuta `npm test` esperando cambios de implementación.
- No se toca el contrato en esta ejecución.

### 22.4 Qué debe ocurrir antes de una nueva autorización

1. Corregir los nueve bloqueos en el contrato.
2. Re-ejecutar ARCH-G adversarial.
3. Verificar que AC-3J-01..28 pasan a IMPLEMENTABLE (o condición no bloqueante).
4. Confirmar que Step 3I sigue intacto y que el baseline es el commit de corrección.
5. Emitir un nuevo Gate Report.

---

## 23. STOP Condition

La implementación permanece **detenida**. Este informe no autoriza código, tests, CI, UI,
migración, cutover de SQLite ni cambios en `server_db.json`.

El siguiente paso es una ejecución de **corrección del Architecture Contract**, no de
implementación. Después de esa corrección se repetirá este gate.

**FIN DEL INFORME.**

STEP 3J — IMPLEMENTATION NOT AUTHORIZED
