# PHASE 3 — STEP 3I — IMPLEMENTATION REPORT

**STEP 3I — TIE RESOLUTION INVALIDATION & RESULT INTEGRITY**

| Campo | Valor |
|---|---|
| Contrato | `docs/PHASE 3 — STEP 3I — ARCHITECTURE CONTRACT.md` |
| Baseline | `6dbb0c877a459fdf87f13bf6d85f2a07225ac3f7` |
| Estado | `IMPLEMENTED` · verificación PASS · **cerrado en Git** (`87692645e59fc7c137e13904f8e527dbd43d04db`, `HEAD == origin/main`) · véase §41 |
| `server_db.json` | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` (antes y después: idéntico) |

---

## 1. Baseline

```text
HEAD              6dbb0c877a459fdf87f13bf6d85f2a07225ac3f7
origin/main       6dbb0c877a459fdf87f13bf6d85f2a07225ac3f7
branch            main
staging           EMPTY
server_db.json    7ea3a9cd4e475ad9a17a9b0c6e80c4f0
```

> **Instantánea de apertura de 3I (histórico, no reescribir).** El estado vigente del repositorio
> tras el cierre Git está en §41.

## 2. Autorización / human gates

```text
HG-3I-01  APPROVED  B-2: la resolución sólo vale para la firma material deliberada;
                    una reapertura retira siempre la autorización.
HG-3I-02  APPROVED  F-04 acotado: auditoría obligatoria, artifacts preservados,
                    409 reset_finality, forceReset + motivo, cliente propaga el 409.
HG-3I-03  APPROVED  Identidad material = proyección cerrada (roundId, snapshotRef,
                    roundType, lastAwardedRank, awarded, debateTieGroups,
                    qualificationCut), calculada SIN aplicar la resolución.
HG-3I-04  APPROVED  Implementación autorizada.
HG-3I-05  APPROVED  Una ronda published es inmutable para resoluciones nuevas:
                    POST /api/podium/tie-resolution → 409 round_not_mutable;
                    re-oficializar exige reapertura formal (ADR-3I-005).
HG-3I-06  APPROVED  La desviación no recursiva de §18.1 queda aceptada y documentada:
                    el camino canónico puede consultar el evaluador de validez;
                    la proyección material NO puede volver a consultarlo.
```

HG-3I-05 y HG-3I-06 se ratificaron durante la ejecución del cierre Git de 3I (commit
`87692645e59fc7c137e13904f8e527dbd43d04db`). Véase §41.

## 3. Subagentes

```text
Contrato (previo)   A1 lifecycle · A2 engine · A3 persistence · A4 security ·
                    A5 legacy · A6 tests · A7 critic · A8 final  → 12 correcciones aplicadas
Implementación      SEC (security-reviewer) y QA (code-reviewer) sobre el código real
                    → 5 bloqueantes (C1–C3, F1–F5) corregidos
Re-auditoría        SEC + QA tras las correcciones → 2 brechas MEDIUM cerradas
                    (permutación cruzada entre empates; export sin validez derivada)
```

## 4. Archivos

```text
NUEVOS
  src/services/tieResolutionIntegrity.ts       identidad material, validez, normalización
  src/utils/roundMedalScope.ts                 ámbito premiado congelado compartido (F-02)
  src/utils/tieResolutionApplicability.ts      autoridad de la resolución en cliente (AC-19)
  test/step3i_tie_resolution_invalidation.test.ts   29 pruebas
  docs/PHASE 3 — STEP 3I — IMPLEMENTATION REPORT.md

MODIFICADOS
  src/types/domain.ts        TieResolutionRecord único + binding + deliberation en Round
  src/types/scoring.ts       reexporta el tipo unificado (se elimina la definición duplicada)
  src/services/judgePanelEngine.ts   proyección, validez, guarda, reapertura, indulto
  src/utils/roundResults.ts  aplicación de resolvedRanking por grupo, sin parciales
  server.ts                  binding en escritura, saneado por rol, guarda persistida,
                             reset finality, bloqueo de ronda publicada
  src/server/sqliteSchema.ts normalización en la proyección
  src/components/PodiumView.tsx           validez derivada + aviso de resolución revocada
  src/components/ResultsExportCenter.tsx  ámbito congelado + declaración sin snapshot
  src/components/SuperAdminPanel.tsx      ámbito congelado + resolución autorizada + reset 409
  src/services/api.ts        resetDatabase propaga 409/affectedRounds
```

> **Nota de alcance de §4.** La enumeración anterior cubre **15** de los **18** archivos del
> commit `87692645e59fc7c137e13904f8e527dbd43d04db`. Los tres restantes son el propio
> `docs/PHASE 3 — STEP 3I — ARCHITECTURE CONTRACT.md` (nuevo) y `docs/ROADMAP.md` y
> `docs/PROJECT_CONTEXT.md` (modificados; su contenido se detalla en §19). Total del commit:
> **6 nuevos + 12 modificados** (ver §41.2).

## 5. F-01 — integridad del resultado

Los tres defectos encadenados, cerrados:

| Defecto | Antes | Ahora |
|---|---|---|
| D1 requisito por **existencia** | `resolvedRanking.length > 0` bastaba | `evaluateRoundDeliberationRequirement` exige **validez** contra el resultado vigente |
| D2 finalización sin re-verificación | `finalizeRound` no miraba empates | **guarda** antes del quórum, del cambio de estado y del congelado de cualificación |
| D3 rangos aplicados a ciegas | `resolvedRanking` se aplicaba por ID | sólo si la resolución es válida **y** cada grupo de empate queda cubierto completo con sus puestos exactos |

Propiedades de la guarda: determinista, sin criterio nuevo de desempate, sin mutar el
resultado antes de decidir (sólo materializa `INVALIDATED` + auditoría), y persistida en la
capa HTTP antes de responder el 409.

## 6. Firma material

```text
MaterialProjection = { roundId, snapshotRef, roundType, lastAwardedRank,
                       awarded[], debateTieGroups[], qualificationCut{slots,
                       qualifiedParticipantIds[], tieAtCut, assignmentRanks[] } }
```

- **Sin** `roundVersion` (ADR-3I-009): el flujo normal la incrementa dos veces y toda
  resolución legítima nacería obsoleta.
- **Sin** timestamps, textos libres, IDs aleatorios, datos de auditoría ni review requests.
- Arrays ordenados y claves en orden fijo (`computeResultSignature`), sin `JSON.stringify`
  dependiente del orden de inserción.
- Misma función en la escritura (`POST /api/podium/tie-resolution`) y en la validación.
- Se calcula **siempre** sobre el resultado matemático (`applyTieResolution: false`).

`qualificationCut` cubre el caso `qualifyingSlots > lastAwardedRank`, que `awarded` no ve.

## 7. Integridad del tie set

- La resolución se vincula a la firma **y** a los grupos de empate (`tieSet`).
- `isResolutionApplicableToTieGroups` exige cobertura completa por grupo y puestos exactos.
  Una permutación cruzada entre dos empates se rechaza en la escritura (**400**) y, si
  llegara por backup, no autoriza.
- `roundResults` aplica por grupo: una ronda con dos empates de debate (1–2 y 4–5) aplica
  ambos; una cobertura parcial no aplica nada (sin aplicación silenciosa parcial).

## 8. Ciclo de vida de la resolución

```text
ACTIVE ──reemplazo──► SUPERSEDED (historial plano, con supersededByResolvedAt)
ACTIVE ──reapertura─► SUPERSEDED (invalidatedReason: round_reopened)
ACTIVE ──resultado distinto + guarda──► INVALIDATED (motivo material)
```

- `stale` es **derivado** y nunca se persiste.
- Terminales no se convierten entre sí ni se reescriben (la guarda no toca `INVALIDATED`).
- `history` es una lista plana; nunca se anidan historiales ni se copia un registro a su
  propio historial.
- No existe endpoint de reactivación ni de borrado.

## 9. Reapertura

`reopenRound` conserva `closedAt`/`publishedAt` en `publicationHistory`, la cualificación
anterior, su historial y la resolución. Añade: la resolución `ACTIVE` pasa a `SUPERSEDED`
con motivo `round_reopened` y auditoría. Aunque el resultado material vuelva a coincidir, la
autorización **no** revive: se exige una nueva deliberación (ADR-3I-005).

## 10. Legacy (F-09)

```text
grandfathered = isLegacyDefaultRound(round)
                && !round.snapshot
                && !state.roundSnapshots[round.id]
                && (round.publicationHistory?.length ?? 0) === 0
```

`isLegacyDefaultRound` **no se modificó** (también decide el alcance de notas). Una ronda
heredada abierta o reabierta pierde el indulto. Un registro sin binding autoriza sólo por
igualdad del tie set (participantes + puestos, unión de grupos) y sin reapertura posterior;
si no coincide, se invalida con motivo `legacy_mismatch`. Sin migración ni reescritura.

## 11. F-02 — export / preview

`resolveRoundAdditionalMedalists` se extrajo a `src/utils/roundMedalScope.ts` y se usa en
servidor y cliente (misma precedencia: snapshot → `roundSnapshots` → modalidad → categoría).
`ResultsExportCenter` y `SuperAdminPanel` pasan el ámbito congelado. Sin snapshot, el preview
declara que usa configuración viva (`hasFrozenAwardedScope`).

## 12. F-04 — reset

```text
POST /api/admin/reset
  affectedRounds = rondas closed/published con notas propias
  sin forceReset            → 409 reset_finality + affectedRounds
  forceReset sin motivo ≥10 → 400 reset_reason_required
  forceReset + motivo       → 200, auditado como admin_reset
```

Nunca borra `rounds`, `roundSnapshots`, `qualifications`, `qualificationHistory` ni
`tieResolutions`. El cliente propaga el 409, muestra las rondas afectadas y pide motivo.

## 13. Seguridad / GATE-A / GATE-C

- `tieResolutions` se sanea por rol en `/api/state` **y** en la respuesta de escritura y en
  el cuerpo del 409: un juez nunca recibe `resultBinding`, `resultSignature`, `snapshotRef`,
  `projection` ni `qualifiedParticipantIds`.
- Se añade `round.deliberation` (5 escalares: `required`, `hasDebateTies`,
  `resolutionRecorded`, `resolutionStatus`, `resolutionValid`) para que la UI no tenga que
  inferir validez; no transporta firma ni corte.
- Una ronda **publicada** no acepta resoluciones nuevas ni reemplazos (`409
  round_not_mutable`): re-oficializar exige reapertura.
- Interpretación del registro: sólo el juez del panel, sólo ronda final, permutación exacta
  por grupo. Sin cambios de rol ni endpoints nuevos.

## 14. Persistencia

- `schemaVersion` sigue en **3**; sin migración; sin clave superior nueva; whitelist intacta (26).
- `TieResolutionRecord` unificado en `domain.ts` (se eliminó la definición duplicada de
  `scoring.ts`, que ahora reexporta). DEFERRED-3I-03 queda cerrado por esta vía.
- `normalizeTieResolutionRecord` fail-closed: descarta no-objetos, elimina `status`/motivo
  desconocidos, quita `history` no-array, aplana el historial y conserva `projection` para
  diagnóstico. Se aplica al leer en el motor, al proyectar a rol y al **restaurar un backup**.
- La proyección SQLite exige objeto; no reescribe registros históricos de forma legada.

## 15. Pruebas

```text
test/step3i_tie_resolution_invalidation.test.ts
  29 pruebas · 29 pass · 0 fail
  firma determinista · campos volátiles · nota/penalización/participante · corte
  tie set · dos empates · legacy válido/mismatch · normalización · guarda ·
  reapertura · identidad posterior a reapertura · indulto F-09 · frontera de rol ·
  export congelado · reset finality · binding/historial · ronda publicada ·
  flujo completo 200 · versión obsoleta 409 · estado derivado · motivos
```

## 16. Regresión

```text
npm test          942/942   (913 previas + 29 nuevas)
npm run test:all  944/944
Step 3E           52/52
Step 3F           suites verdes dentro de la corrida completa
Step 3G/3H        suites verdes (incluye sqlite V3, audit, proyección, frontera)
0 fallos · 0 cancelados · 0 omitidos
```

## 17. Navegador

```text
npm run test:browser   2/2 pass  (Fase 4 IndexedDB + cliente del juez, Chromium real)
```

## 18. Integridad de datos

```text
server_db.json MD5 antes:  7ea3a9cd4e475ad9a17a9b0c6e80c4f0
server_db.json MD5 después: 7ea3a9cd4e475ad9a17a9b0c6e80c4f0
no staged · no committed · no modificado · sigue ignorado por git
```

La suite 3I usa un archivo temporal fuera del repo y no referencia `server_db.json`.

## 19. Documentación

- Este informe.
- `docs/ROADMAP.md`: bloque de cierre 3I.
- `docs/PROJECT_CONTEXT.md`: semántica de validez de la resolución y estado derivado.
- Contrato 3I: estado actualizado a `IMPLEMENTED`.

## 20. Matriz de aceptación

| AC | Implementación | Evidencia |
|---|---|---|
| AC-3I-01 | guarda previa a publicar | `finalizeRound` (guarda) + test 14: 409, ronda sigue `closed`, sin cualificación, registro `invalidated` |
| AC-3I-02 | proyección cerrada | tests 02 (no material ⇒ misma firma) y 09/14 (material ⇒ sin autoridad) |
| AC-3I-03 | `awarded` + `qualificationCut` | tests 03/04/05 y 26 (`qualification_changed` cuando el corte cambia) |
| AC-3I-04 | participantes y ausencia | test 03/04/05 (participante sin notas altera la firma); `didNotShow` excluido en la proyección |
| AC-3I-05 | reapertura preserva historiales | test 15 (`publicationHistory` + `superseded`); historial plano en test 29 |
| AC-3I-06 | empate nuevo exige deliberación | tests 15 (close 409 → `forceClose` 200 → finalize 409) y 28 |
| AC-3I-07 | SUPERSEDED no autoriza ni se reescribe | tests 15 y 16; la guarda no toca terminales |
| AC-3I-08 | desajuste de tie set | tests 07, 10 y 25 (participantes y puestos) |
| AC-3I-09 | legacy sin binding | tests 12c (validez por tie set), 17 (indulto) y 27 (mismatch ⇒ `invalidated`) |
| AC-3I-10 | concurrencia | test 23 (`expectedVersion` obsoleto 409 + flujo completo 200); test 21 (`expectedResolvedAt`) |
| AC-3I-11 | 3E/3F/3G/3H verdes | `npm test` 942/942 sin editar aserciones existentes |
| AC-3I-12 | suite sin `server_db.json` | test usa `os.tmpdir()`; 0 referencias al archivo (sólo un comentario) |
| AC-3I-13 | JSON SoT | test 14 recarga desde disco y conserva estado y auditoría; el binding persiste |
| AC-3I-14 | sin regla nueva | test 10: el empate vigente se mantiene y el rango viejo no se aplica |
| AC-3I-15 | export con ámbito congelado | test 19 + `ResultsExportCenter`/`SuperAdminPanel` con el helper compartido |
| AC-3I-16 | sin snapshot se declara | test 19 (fallback) + aviso de UI en `ResultsExportCenter` |
| AC-3I-17 | reset 409 y auditoría | test 20 (409 `reset_finality`, `affectedRounds`, `admin_reset`) |
| AC-3I-18 | `forceReset` auditado | test 20 (400 sin motivo, 200 con motivo, artifacts preservados) |
| AC-3I-19 | cliente sin autoridad obsoleta | test 24 (estado derivado) + `isTieResolutionAuthoritative` en las tres superficies + banner reactivado |
| AC-3I-20 | frontera de rol | tests 18, 21 y 24: `/api/state`, respuesta de escritura y 409 sin firma ni corte |

**Cobertura por inspección, no por test de componente:** AC-3I-15/16/19 verifican el cableado
de UI por lectura de código (las tres superficies consumen el helper compartido y el estado
derivado). No hay pruebas de componente/DOM en esta fase; el servidor sí está cubierto por los
tests 19 y 24. La ruta de ausencia oficial (`POST /api/scores/absent`) no se ejercita de punta a
punta en 3I: la exclusión de ausentes está en la proyección y en el motor, cubierta por las
suites de 3E/3F.

## 21. Auditoría de seguridad

```text
Cerrado  Fuga del corte de clasificación al juez (respuesta 200 y 409)   → saneado por rol
Cerrado  UI sin camino a nueva deliberación tras cambio material          → validez derivada
Cerrado  Reordenar podio publicado sin reapertura                         → 409 round_not_mutable
Cerrado  Acta administrativa aplicando resolución revocada                → autoridad compartida
Cerrado  Permutación cruzada entre dos empates                            → rechazo por grupo
Cerrado  Motivo del 409 muerto (proyección perdida al normalizar)         → orden §18
Cerrado  Guarda reescribía registros terminales                           → no reescribe
Cerrado  Legacy multi-grupo falsamente invalidado                         → comparación por unión
Cerrado  Normalización no aplicada al restaurar                           → aplicada + descarte
Abierto  (P3) PUT /api/scores/:id sin guarda de estado publicado          → DEFERRED-3I-08
```

## 22. Riesgos residuales

1. **Corrección administrativa posterior a la publicación** (DEFERRED-3I-08): cambia el
   resultado sin guarda. 3I lo hace visible (estado derivado + drift de clasificación), no lo
   bloquea, porque bloquearlo es una decisión de negocio no aprobada.
2. **`score_corrected` sombreado**: el orden fijo de §18 evalúa `qualificationCut` antes que
   los puestos premiados, y ese corte cubre hasta `max(lastAwardedRank, slots)`, así que un
   cambio de puestos se reporta como `qualification_changed`. Se documenta; no altera la
   seguridad ni la decisión de invalidar.
3. **Desviación documentada de §18.1 — ratificada por HG-3I-06**: `computeRoundCanonicalResults`
   consulta el evaluador de validez (`judgePanelEngine.ts:1657`). No hay recursión (el
   constructor de la proyección `computeRoundMaterialProjection` nunca vuelve a él:
   `judgePanelEngine.ts:1559-1612`, `applyTieResolution: false` en la línea 1582) y es lo
   que impide que un consumidor que no valide aplique rangos obsoletos. HG-3I-06 acepta esta
   forma y exige que siga documentada; la forma estricta con `opts.applyResolution` no se
   implementó (ese parámetro no existe en el código publicado: `grep -rn "applyResolution" src/
   server.ts test/` → 0) y no se exige. No se modifica Step 3I por este punto.
4. **Ámbito premiado derivado por dos vías**: el helper compartido resuelve la categoría por
   `round.categoryId` y el motor por contención de modalidad; divergen sólo si una ronda
   apunta a una categoría que no posee su modalidad, combinación que `createRound` rechaza.
5. **Coste de la proyección**: se calcula al validar y al servir el estado de rondas con
   resolución registrada; no se recalcula para rondas sin registro.
6. **Ratificación de cambios de superficie no previstos literalmente en el contrato:**
   (a) `409 round_not_mutable` al registrar/reemplazar una resolución sobre una ronda
   publicada — consecuencia directa de ADR-3I-005: **RATIFICADO (HG-3I-05)**;
   (b) `forceReset` exige motivo siempre, no sólo cuando hay rondas afectadas: **cubierto
   por el alcance ya aprobado de HG-3I-02** (`forceReset` + motivo);
   (c) la guarda audita `tie_resolution_invalidated` incluso cuando el registro ya era
   `SUPERSEDED` (§26 asigna esa acción al rechazo de la guarda): **sigue pendiente de
   ratificación explícita**; el código publicado emite `tie_resolution_superseded` sólo en
   la reapertura (`judgePanelEngine.ts:2650`) y en el reemplazo por escritura
   (`server.ts:3392`).
   Los tres están documentados aquí y en el contrato (§27 y §39); el operador puede revertir
   los no ratificados sin afectar al núcleo de F-01.
7. **Cobertura de UI por inspección:** AC-3I-15/16/19 no tienen pruebas de componente; el
   cableado se verificó por lectura y por el estado derivado del servidor.
8. **Ausencia oficial de punta a punta:** la ruta `POST /api/scores/absent` no se ejercita en
   la suite 3I; su efecto material está en la proyección y cubierto por 3E/3F.

## 23. Diferidos

```text
DEFERRED-3I-01  3I-D-01 round_version_conflict → currentRound
DEFERRED-3I-02  3I-B-03 scaleMin · 3I-B-04 maxQualifiers visible al juez · 3I-B-05 ocho reglas
DEFERRED-3I-03  CERRADO en 3I: definición de TieResolutionRecord unificada
DEFERRED-3I-04  20 derivas documentales (token corrupto, cierres 3G/3H ausentes). Su inventario
                NO es auditable desde el repositorio: no existe informe de Discovery 3I en el
                árbol. Sigue abierto.
DEFERRED-3I-05  3I-F-03 · 3I-F-05 · 3I-F-06 · 3I-F-07 · 3I-F-08 · 3I-F-10
DEFERRED-3I-06  SQLite production cutover
DEFERRED-3I-07  heats · ponderado · multi-competencia · penalty_judge · analytics · UI mayor
DEFERRED-3I-08  Exigir reapertura previa a una corrección sobre ronda publicada. SIGUE ABIERTO.
                Su alcance declarado es más estrecho que la exposición real: la lectura del
                código confirma la misma ausencia de guarda de ronda en
                POST /api/scores/administrative-correction, en la ruta de ausencia oficial
                (POST /api/dancers/:id/official-absence) y en POST /api/admin/restore (que no
                pasa por reset_finality). Su ampliación requiere HG-3J-02 (PENDING).
```

Los `3I-F-xx` / `3I-B-xx` / `3I-D-xx` son hallazgos de la Discovery 3I (no los `F-xx` de Fase
2B/2D ni los `F-xx` de caso de prueba de borrado). Ver "Registro de identificadores" en
`docs/ROADMAP.md`.

## 24. Estado Git

> **Instantánea previa al cierre Git (registro histórico, no reescribir).** Este bloque describe el
> árbol de trabajo justo antes de commitear. El estado vigente del repositorio tras el cierre
> está en **§41 — Cierre Git**.

```text
sin commit · sin push · sin staging
12 modificados + 6 nuevos (18 en total; §4 enumera 15 — ver la nota de §4 y §41.2)
git diff --stat: 12 files changed, 1081 insertions(+), 91 deletions(-)   ← diff pre-commit
package.json / package-lock.json / bun.lock / server_db.json: sin tocar
```

## 25. Veredicto final

```text
CLOSED — GIT CLOSURE PERFORMED (87692645e59fc7c137e13904f8e527dbd43d04db)
```

F-01 cerrado en aplicación y en proyección; F-09 acotado; F-02 y F-04 implementados dentro de
su alcance aprobado; 3E–3H sin regresión; `server_db.json` intacto; commit `8769264` publicado
y `HEAD == origin/main`. Los dos puntos que quedaban pendientes de ratificación
(`409 round_not_mutable` sobre ronda publicada y la desviación no recursiva de §18.1) fueron
ratificados como **HG-3I-05** y **HG-3I-06** durante el cierre. Detalles en §41.

Auditoría final independiente: `READY WITH FIXES` en la primera pasada. Los puntos señalados
eran de documentación y de superficie (matriz de AC desalineada, `round_not_mutable` sin fila
en §27, gates aún marcados como pendientes, `forceReset` exigiendo motivo sólo con rondas
afectadas, aserción tautológica en el test 21, comentario de enum, formato). Todos corregidos:
la matriz de §20 ahora reproduce AC-3I-01..20 del contrato, §27 y §37/§38 del contrato están
actualizados, `forceReset` exige motivo siempre, y la aserción del test 21 verifica el binding
real del historial. No quedan P0/P1.

Los dos puntos que quedaban pendientes de **ratificación del operador** — el
`409 round_not_mutable` sobre ronda publicada y la desviación no recursiva de §18.1 — fueron
**ratificados durante el cierre Git**: HG-3I-05 y HG-3I-06 (§2 y §41). Queda un único punto de
ratificación abierta, de superficie menor: el ítem (c) de §22.6 (la auditoría
`tie_resolution_invalidated` en el rechazo de la guarda sobre un registro ya `SUPERSEDED`).

---

## 41. Cierre Git

```text
commit          87692645e59fc7c137e13904f8e527dbd43d04db
mensaje         feat(3i): complete tie resolution invalidation and result integrity
fecha           2026-10-25
rama            main
HEAD            87692645e59fc7c137e13904f8e527dbd43d04db
origin/main     87692645e59fc7c137e13904f8e527dbd43d04db   (HEAD == origin/main)
staging         EMPTY
árbol           limpio (git status --porcelain sin salida)
```

### 41.1 Qué cambió respecto de la instantánea de §24

§24 y §1 conservan, sin reescribir, el estado del árbol **antes** del cierre. La diferencia es
la que sigue:

| | Instantánea (§24, pre-cierre) | Estado vigente (§41) |
|---|---|---|
| HEAD | `6dbb0c877a459fdf87f13bf6d85f2a07225ac3f7` | `87692645e59fc7c137e13904f8e527dbd43d04db` |
| `origin/main` | `6dbb0c877a459fdf87f13bf6d85f2a07225ac3f7` | `87692645e59fc7c137e13904f8e527dbd43d04db` |
| staging | vacío | vacío |
| árbol | 12 modificados + 6 nuevos sin commitear | limpio |
| diff | `12 files changed, 1081 insertions(+), 91 deletions(-)` (sólo archivos con seguimiento) | commit: `18 files changed, 4741 insertions(+), 91 deletions(-)` |

Las 91 eliminaciones coinciden en ambos lados: ningún archivo existente perdió líneas. Las 4741
inserciones incluyen los renglones de los seis archivos nuevos (este informe, el contrato 3I,
`tieResolutionIntegrity.ts`, `roundMedalScope.ts`, `tieResolutionApplicability.ts` y el archivo de
pruebas).

### 41.2 Contenido del commit

```text
18 files changed, 4741 insertions(+), 91 deletions(-)

NUEVOS (6)
  docs/PHASE 3 — STEP 3I — ARCHITECTURE CONTRACT.md
  docs/PHASE 3 — STEP 3I — IMPLEMENTATION REPORT.md
  src/services/tieResolutionIntegrity.ts
  src/utils/roundMedalScope.ts
  src/utils/tieResolutionApplicability.ts
  test/step3i_tie_resolution_invalidation.test.ts

MODIFICADOS (12)
  docs/ROADMAP.md
  docs/PROJECT_CONTEXT.md
  server.ts
  src/components/PodiumView.tsx
  src/components/ResultsExportCenter.tsx
  src/components/SuperAdminPanel.tsx
  src/server/sqliteSchema.ts
  src/services/api.ts
  src/services/judgePanelEngine.ts
  src/types/domain.ts
  src/types/scoring.ts
  src/utils/roundResults.ts

SIN TOCAR
  package.json · package-lock.json · bun.lock · server_db.json (gitignored)
```

### 41.3 Ratificaciones producidas durante el cierre

Dos Human Gates se ratificaron mientras se ejecutaba el cierre Git, al constatarse que la
implementación ya había materializado ambos comportamientos:

```text
HG-3I-05  APPROVED  Una ronda published es inmutable para resoluciones de empate nuevas:
                    POST /api/podium/tie-resolution → 409 round_not_mutable
                    (conflict.scope = 'tie_resolution'; server.ts:3108-3116).
                    Re-oficializar exige reapertura formal (ADR-3I-005).
                    "Do NOT revert this behavior."

HG-3I-06  APPROVED  La desviación NO recursiva de §18.1 queda aceptada y documentada:
                    el camino de resultados canónicos puede consultar el evaluador de
                    validez (judgePanelEngine.ts:1657); la proyección material NO puede
                    volver a consultarlo (judgePanelEngine.ts:1559-1612, applyTieResolution
                    = false en la línea 1582). La forma estricta con opts.applyResolution
                    no se implementó y no se exige.
                    "It must remain documented. Do NOT reopen implementation merely for
                    this deviation."
```

Ambos quedan registrados en el contrato (§37) y en §39. El punto (c) de §22.6 (auditoría
`tie_resolution_invalidated` en el rechazo de la guarda sobre un registro ya `SUPERSEDED`)
sigue abierto: no existe gate que lo cubra y no se ha modificado.

### 41.4 Verificación en el commit publicado

```text
npm test             942/942   (913 previas + 29 de 3I)  · 162 suites · 0 fail
npm run test:all     944/944   (incluye las 2 de navegador) · 164 suites · 0 fail
npm run test:browser 2/2       (Chromium real)
lint (tsc --noEmit)  PASS
server_db.json MD5   7ea3a9cd4e475ad9a17a9b0c6e80c4f0  (antes y después: idéntico)
```

### 41.5 STOP vigente

La **STOP** que reste tras este cierre se aplica **únicamente a Step 3J**. No se autoriza el
inicio de ninguna otra fase sin autorización humana explícita. El alcance de Step 3J sigue sin
definirse (`HG-3J-01 = PENDING`); su Discovery está registrado en `docs/ROADMAP.md` con el
veredicto `SCOPE UNDEFINED / READY WITH CONDITIONS`. La reconciliación documental de HG-3J-10
se ejecuta en un commit independiente, exclusivamente sobre documentación.
