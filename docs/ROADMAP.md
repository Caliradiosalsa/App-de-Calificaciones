# Roadmap del producto

Trabajo secuencial: cierra la etapa actual y revisa sus resultados antes de iniciar la siguiente. El acabado visual se aborda cuando los flujos, reglas y datos sean estables.

## 0. Base local y levantamiento

- Abrir el proyecto, instalar dependencias y ejecutar la página local.
- Registrar arquitectura, flujos actuales, supuestos, errores de compilación y estado de Git.
- No cambiar reglas de negocio en esta etapa.
- **Salida:** app reproducible localmente y lista de tareas priorizada por impacto.

## 1. Reglas configurables y dominio

- Definir entidades: organización/competencia, edición, categorías anidadas, modalidades, rondas, participante/grupo, rúbrica versionada, criterio, ponderación, juez, evaluación, penalización, debate, desempate, resultado y auditoría.
- Acordar qué se hereda desde competencia/categoría/modalidad y qué se personaliza por ronda, incluido el panel de jueces esperado. El tamaño del panel es configurable por categoría/modalidad/ronda; los ejemplos de 3–5 jueces amateur y hasta 10 en profesional/élite no son límites universales.
- Definir estados y ciclo de vida: borrador, lista, abierta, en deliberación, cerrada y publicada; reglas de bloqueo y reapertura.
- Documentar precisión de dos decimales, límites, pesos, escala, ausencias, puntuaciones incompletas, panel asignado, mínimo/quórum por ronda y política de desempate por evento. Medir cobertura frente a los jueces asignados a esa ronda, no frente al total de cuentas de juez.
- Modelar el reglamento de Cali como un caso de configuración demostrativo y añadir conceptualmente un festival con reglas distintas.
- **Salida:** contrato del dominio y ejemplos de reglas aceptados antes de una migración grande.

## 2. Seguridad y permisos del servidor

- Autenticación real del lado servidor; contraseñas con hash, sesiones seguras y recuperación/rotación inicial de credenciales.
- Nunca devolver hashes ni contraseñas en el estado público; quitar contraseñas del tipo `User` de cliente.
- Validar roles, competencia y permisos en cada endpoint; limitar operaciones de estado completo y reemplazarlas por comandos/endpoints de dominio.
- Validar datos y tamaño de peticiones; proteger sesiones, registrar actividad administrativa y no dejar credenciales demo en producción.
- **Salida:** usuarios no pueden hacerse pasar por superadmin/juez ni escribir acciones ajenas modificando el navegador.

## 3. Corrección de calificaciones y podio

- Extraer cálculos a funciones de dominio puras y configuradas por rúbrica.
- Validar criterios, pesos y decimales en el servidor; usar una sola política de redondeo.
- Aislar identidad, quórum, podio, reglas de empate y exportaciones por ronda; las notas históricas sin `roundId` solo pueden pertenecer a la ronda legacy predeterminada y nunca se mezclan con rondas modernas. Las alertas de empate usan el tipo de la ronda seleccionada, no el tipo legacy de la modalidad.
- Después del snapshot, toda autorización round-scoped (incluidos traslado, corrección administrativa, presencia, voto, debate y desempate) resuelve el panel desde la autoridad persistida de esa ronda. Las rutas legacy sin `roundId` solo pueden usar el panel vivo si no existe una ronda moderna ambigua; las rondas modernas deben enviar `roundId`.
- Excepción de compatibilidad de migración: una ronda sintética legacy con panel vacío, sin snapshot y sin bloqueo puede usar el panel vigente de la modalidad. Un snapshot moderno es siempre autoritativo, incluso si su panel está vacío; cada endpoint conserva su propia política para operar sin jueces asignados. **La compatibilidad legacy NO es el modelo de autoridad de una ronda moderna**, y `snapshot presente y vacío` no equivale a `snapshot ausente`.
- Autorización explícita: anónimo → **401**; juez fuera del panel → **403** (no se reinterpretó como 400 porque tests antiguos esperaran 400); juez autorizado → permitido según endpoint y estado de la ronda; mutación sobre ronda cerrada/publicada o ya resuelta → **409/403** según el contrato del endpoint.
- Identidad de la resolución de empate: en una ronda moderna se registra bajo `selectedRound.id` (clave canónica, sin duplicados); solo los datos genuinamente legacy usan `${categoryId}_${modalityId}`. La resolución registrada debe ser una **permutación exacta** de los puestos afectados: `1,2,3,4` es válida; `1,1,3,4` es inválida → **400**. El jurado delibera el orden humano, pero el registro satisface el contrato estricto del motor.
- Aislamiento histórico de configuración: rúbrica, catálogo de penalizaciones, escala y política quedan congelados por ronda/versión (`RoundSnapshot` + `rulesetVersionId`/`rubricVersionId`/`penaltyDefinitionIds`); una edición posterior del catálogo no reescribe rondas ya jugadas, y cada edición de certamen tiene su propio reglamento activo.
- Mostrar progreso por juez y participante y evitar publicar ranking incompleto como definitivo.
- Tratar ausencias conforme a política de competencia y confirmación autorizada, no como decisión global tomada por un único juez.
- Detectar empates con precisión definida; anunciar empate a todos los jueces de la ronda; ofrecer solo los métodos aprobados por esa competencia (criterios prioritarios, ronda de desempate, deliberación u otro).
- Hacer solicitudes de debate, votos, mensajes y alertas entidades/estados distintos. No cambiar votos al descartar una alerta.
- Guardar historial de cambios y quién confirmó resultados.
- **Salida:** tablas de casos de cálculo, empate, ausencia, falta de evaluación y cambios auditables.

### Cierre formal de la etapa: Step 3I (Tie Resolution Invalidation & Result Integrity)

**STATUS:** READY / CLOSED / PUBLISHED
**Implementation:** CLOSED
**Verification:** PASS
**Git closure:** `87692645e59fc7c137e13904f8e527dbd43d04db` · rama `main` · `HEAD == origin/main`
**Alcance:** identidad material del resultado (`resultSignature`) · validez de la resolución de
empate vinculada al resultado vigente · estados `ACTIVE`/`SUPERSEDED`/`INVALIDATED` con historial
plano no destructivo · guarda de finalización antes de publicar · aplicación de `resolvedRanking`
por grupo de empate, sin parciales · reapertura que retira siempre la autorización ·
indulto legacy acotado (sin snapshot ni historial de publicaciones) · export/preview con ámbito
premiado congelado · reset administrativo auditado con `409 reset_finality` · frontera de rol de
`tieResolutions`
**AC-3I-01…AC-3I-20:** PASS con salvedad declarada — AC-3I-15/16/19 se verificaron por inspección
de código (en 3I no existen pruebas de componente/DOM); AC-3I-12 se verificó por escaneo de
`test/` (F-08 sigue diferido); la ruta `POST /api/scores/absent` no se ejercita de punta a punta
en la suite de 3I.

```text
npm test 942/942 · test:all 944/944 · test:browser 2/2 · lint PASS · build PASS
Step3E 52/52 · failures 0 · cancelled 0 · skipped 0
Pruebas nuevas de 3I: 29 · server_db.json MD5 intacto
Cierre Git: 8769264 · HEAD == origin/main (87692645e59fc7c137e13904f8e527dbd43d04db)
Informe: docs/PHASE 3 — STEP 3I — IMPLEMENTATION REPORT.md
```

**Diferido registrado (contrato 3I §33; ninguno se promueve silenciosamente):**
`DEFERRED-3I-01` 3I-D-01 `round_version_conflict → currentRound` (P3, no alcanzable por juez) ·
`DEFERRED-3I-02` 3I-B-03 `scaleMin` · 3I-B-04 `maxQualifiers` visible al juez · 3I-B-05 ocho reglas oficiales ·
`DEFERRED-3I-03` **cerrado en 3I** (definición única de `TieResolutionRecord` en `src/types/domain.ts`) ·
`DEFERRED-3I-04` 20 derivas documentales (su inventario **no es auditable desde el repositorio**: no existe
informe de Discovery 3I en el árbol; sigue abierto) ·
`DEFERRED-3I-05` 3I-F-03 (`scaleMin` server-side) · 3I-F-05 (guard `=== 3`) · 3I-F-06 (drift no renderizado) ·
3I-F-07 (congelado prematuro) · 3I-F-08 (suite acoplada a `server_db.json`) · 3I-F-10 (25 tests SQLite omitidos
en silencio) ·
`DEFERRED-3I-06` SQLite production cutover (Etapa 4/7) ·
`DEFERRED-3I-07` heats · ponderación · multi-competencia · `penalty_judge` · analítica · UI mayor ·
`DEFERRED-3I-08` corrección administrativa posterior a la publicación. **Alcance declarado más estrecho
que la exposición real:** la lectura del código confirma la misma ausencia de guarda de ronda en
`POST /api/scores/administrative-correction`, en la ruta de ausencia oficial
(`POST /api/dancers/:id/official-absence`) y en `POST /api/admin/restore`, que no pasa por
`reset_finality`. Su ampliación quedó **ratificada** en `HG-3J-02 = APPROVED` (política de
supersesión controlada); la implementación de esa política sigue pendiente.

**Riesgos residuales de 3I (no son diferidos con ID):** `score_corrected` sombreado por
`qualification_changed` en el orden fijo del contrato (informe 3I §22.2) · desviación documentada de
§18.1, **ratificada** por HG-3I-06 (informe 3I §22.3) · ítem (c) de §22.6 pendiente de ratificación ·
ausencia oficial no ejercitada de punta a punta en la suite de 3I (§22.8).

**Puerta humana:** el cierre Git de 3I **sí se realizó**, con autorización explícita del operador
(externa al repositorio) y commit `87692645e59fc7c137e13904f8e527dbd43d04db` publicado en
`origin/main`. La ejecución posterior de gobernanza documental dejó el baseline en
`2c8fb20fc1958c2b62198673822d78f153460a4d`. El alcance de Step 3J fue ratificado después
(`HG-3J-01 = APPROVED`) y su Architecture Contract ya existe; **la implementación sigue
bloqueada** hasta una IMPLEMENTATION AUTHORIZATION GATE independiente.

### Step 3J — Discovery de alcance (histórico, previo al contrato)

**STATUS:** DISCOVERY COMPLETE · **Alcance original:** SCOPE UNDEFINED · **Veredicto original:** READY WITH CONDITIONS
**Provenance:** Discovery de Step 3J ejecutado en modo lectura sobre
`87692645e59fc7c137e13904f8e527dbd43d04db` (`HEAD == origin/main`), con 8 subagentes de solo lectura,
112 rutas enumeradas, 32 hallazgos consolidados y 7 huecos de seguridad confirmados. El informe
completo **no está versionado** en el repositorio; este registro conserva su resultado operativo.
**Puerta humana:** el bloque siguiente es **histórico**. El alcance fue ratificado por
`HG-3J-01 = APPROVED` y el contrato vigente es
`docs/PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT.md`. Ningún hallazgo se considera implementado:
el contrato solo autoriza diseño y la implementación requiere una autorización posterior.


#### Hallazgos DJ-01…DJ-32 — identificados, no implementados

Los IDs quedan anclados aquí para que no se reutilicen. `P1`=bloqueante · `P2`=alto · `P3`=medio ·
`P4`=bajo. Ningún `DJ-xx` está implementado.

| ID | Sev | Título | Estado |
| :--- | :--- | :--- | :--- |
| DJ-01 | P1 | No hay artefacto de resultado canónico: cada superficie recalcula en vivo el resultado publicado | identificado, no implementado |
| DJ-02 | P1 | La corrección administrativa posterior a la publicación reescribe el resultado oficial y deja obsoleta la cualificación congelada | identificado, no implementado |
| DJ-03 | P1 | La ausencia oficial puede confirmarse o revocarse en una ronda ya publicada | identificado, no implementado |
| DJ-04 | P1 | `POST /api/dancers` reemplaza el participante sin guarda ni auditoría y borra o falsifica `officialAbsence` | identificado, no implementado |
| DJ-05 | P1 | La rúbrica que valida la nota de un juez se resuelve desde la ronda equivocada | identificado, no implementado |
| DJ-06 | P1 | Cada juez recibe las notas, los votos de podio y la presencia de todos los demás jueces | identificado, no implementado |
| DJ-07 | P1 | El rastro de auditoría es de solo escritura y 9 mutaciones que deciden el resultado no dejan asiento | identificado, no implementado |
| DJ-08 | P2 | El acta exportada no es autoverificable y puede contener rondas no publicadas | identificado, no implementado |
| DJ-09 | P2 | `POST /api/admin/restore` evita la guarda `reset_finality` | identificado, no implementado |
| DJ-10 | P2 | El catálogo de penalizaciones, el mínimo de penalización y el método de agregación no se congelan por ronda | identificado, no implementado |
| DJ-11 | P2 | Cliente y servidor redondean la nota del juez con políticas distintas | identificado, no implementado |
| DJ-12 | P2 | Dos superficies evitan el helper compartido de ámbito de premios congelado → fuga de configuración viva | identificado, no implementado |
| DJ-13 | P2 | `migrateState` coacciona en silencio colecciones malformadas → borrado de auditoría y bloqueo total del sistema | identificado, no implementado |
| DJ-14 | P2 | Un fallo de persistencia se reporta como HTTP 400 y filtra la ruta absoluta del servidor | identificado, no implementado |
| DJ-15 | P2 | No hay ruta operativa de recuperación; borrar `server_db.json` arranca vacío en silencio y una restauración rechazada se reporta como exitosa | identificado, no implementado |
| DJ-16 | P2 | 13 de 18 respuestas de conflicto no llevan código legible por máquina; el estado HTTP se infiere de prosa en español | identificado, no implementado |
| DJ-17 | P2 | La red de regresión de 3I tiene un solo archivo: revertir `8769264` deja la suite verde | identificado, no implementado |
| DJ-18 | P3 | El ciclo de vida de la ronda no tiene UI: no se crean rondas ni se asignan paneles ni `roundType`/`additionalMedalists` | identificado, no implementado |
| DJ-19 | P3 | El cliente ofrece acciones que el servidor ya rechaza y ninguna superficie muestra el estado del ciclo de vida | identificado, no implementado |
| DJ-20 | P3 | Correcciones administrativas, capturas rechazadas, caída del servidor y sesiones caducadas fallan en silencio | identificado, no implementado |
| DJ-21 | P3 | Dos inconsistencias entre la ruta legacy y la moderna de resolución de empate | identificado, no implementado |
| DJ-22 | P3 | El universo de la firma material excluye participantes fuera de alcance y firma el corte no resuelto | identificado, no implementado |
| DJ-23 | P3 | Un empate creado entre el cierre y la publicación se publica sin deliberación | identificado, no implementado |
| DJ-24 | P3 | Vacíos de validación en las escrituras y mass assignment | identificado, no implementado |
| DJ-25 | P3 | Los endpoints de reemplazo de colección completa no llevan token de versión → actualizaciones perdidas | identificado, no implementado |
| DJ-26 | P3 | Deuda de pruebas conocida que condiciona cualquier trabajo de 3J (F-08, F-10, sin CI) | identificado, no implementado |
| DJ-27 | P4 | Los documentos de las etapas cerradas se contradicen entre sí y con el repositorio | identificado, no implementado |
| DJ-28 | P4 | Faltan semántica de diálogo y acceso por teclado en las superficies de operador | identificado, no implementado |
| DJ-29 | P4 | El mismo resultado se presenta bajo tres vocabularios distintos | identificado, no implementado |
| DJ-30 | P4 | Vacíos de higiene: sesión, DoS e idempotencia | identificado, no implementado |
| DJ-31 | P4 | Recomputación O(participantes × notas) por ronda en cada sondeo de 2,5 s | identificado, no implementado |
| DJ-32 | P4 | Implementaciones de autoridad muertas en producción cubiertas por pruebas verdes | identificado, no implementado |

#### Registro de puertas humanas HG-3J-01…HG-3J-11

| Gate | Decide | Estado |
| :--- | :--- | :--- |
| **HG-3J-01** | Definición del alcance de Step 3J | **APPROVED** |
| **HG-3J-02** | Política de corrección posterior a la publicación y ampliación de `DEFERRED-3I-08` | **APPROVED** |
| **HG-3J-03** | Roster oficial congelado en `openRound` | **APPROVED** |
| **HG-3J-04A** | Validadores: `scaleMin` y `minPenalty` aplicados | **APPROVED** |
| **HG-3J-04B** | Comportamiento de agregación (los métodos configurados siguen inertes) | **DEFERRED** — no activación |
| **HG-3J-04C** | Frontera de información entre jueces | **APPROVED** |
| **HG-3J-05** | Artefacto de resultado canónico (`RoundResult`) | **APPROVED** |
| **HG-3J-06** | Estrictez de la frontera legacy | **APPROVED** |
| **HG-3J-07** | Universo y semántica de la firma material | **APPROVED — OPCIÓN C** |
| **HG-3J-08A** | Fundación de pruebas y CI (cierre de F-08 y F-10) | **APPROVED** |
| **HG-3J-08B** | Cutover de producción a SQLite | **DEFERRED** |
| **HG-3J-09** | UI del ciclo de vida de ronda | **DEFERRED** |
| **HG-3J-10** | Reconciliación documental (única modificación autorizada en su ejecución) | **APROBADA** — cerrada en `2c8fb20` |
| **HG-3J-11** | Corrección D3: empate en la frontera ⇒ avanzan todos; membresía sin resolución | **APPROVED** — instrucción externa del operador registrada en la remediación |

Texto íntegro del contrato y de cada decisión:
`docs/PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT.md` (§3, §7 y §23).

**HG-3J-07 — Opción C ratificada:** se mantiene el universo cerrado y la firma única de 3I; el
modelo material del resultado se amplía en `RoundResult` (ranking completo, tabla premiada,
corte y resolución explícitos). `tiedScore` queda fuera de la firma y la resolución se vincula por
referencia, no se firma. Step 3I no se modifica.

**HG-3J-11 — corrección D3:** la membresía de cualificación se calcula con el ranking
matemático **sin** aplicar la resolución; un empate en la frontera hace avanzar a todos los
empatados. El orden resuelto solo se usa para presentación. Es una corrección de la
implementación de D3, no una regla nueva, y no reescribe cualificaciones ya congeladas.

**Remediación 3J:** el contrato corrigió los nueve bloqueos del Implementation Authorization
Gate (`BLK-3J-01/02/05/06/07/08/10/11/12`). La implementación **sigue bloqueada** hasta
repetir el Gate. No se habilita código, CI, UI, migración ni cutover de SQLite.


#### Registro de identificadores (prevención de colisiones)

Los IDs de hallazgo se namespacean por paso. Los IDs históricos **no se renumeran**: se califican
con su prefijo de paso y, cuando hace falta, se conserva el alias original.

| Namespace | Forma canónica | Alcance |
| :--- | :--- | :--- |
| Step 3I (Discovery 3I) | `3I-F-xx`, `3I-B-xx`, `3I-D-xx` (antes `F-01..F-10`, `B-3..B-5`, `D-01`) | Hallazgos de la Discovery de 3I. Los aliases originales se conservan en el texto histórico. |
| Step 3I (deferidos) | `DEFERRED-3I-xx` | Registro de diferidos del contrato 3I §33 |
| Step 3I (negocio) | `3I-BR-02` (antes `B-2`) | Regla de negocio aprobada de validez de la resolución |
| Step 3J (Discovery 3J) | `DJ-xx` | Reservado para los hallazgos de la Discovery de 3J. **No se reutiliza.** |
| Otros pasos | `3E-*`, `3F-*`, `3G-*`, `3H-*` | Prefijos ya usados por sus propios contratos; no se redefinen aquí |
| Fase 2B/2D y casos de prueba | sin cambios | `F-xx` en `server.ts`/`src/services/api.ts` y `F-xx`/`D-xx`/`I-xx` en `test/` son namespaces **distintos** y quedan fuera del alcance de esta reconciliación (archivos no editables). Se leen en el contexto de su propio archivo. |

Regla para los pasos siguientes: un hallazgo nuevo se registra con el prefijo de su paso
(`3J-DJ-xx`, `3K-DK-xx`, …). **Ningún ID histórico se renumera.**

#### Estado de autorización

La Discovery **no** implementó ningún `DJ-xx`: siguen siendo hallazgos. `HG-3J-01..09` fueron
ratificadas en la ejecución de arquitectura; el contrato resultante es
`docs/PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT.md` (estado `ARCHITECTURE ONLY`). La
implementación **sigue bloqueada** hasta una IMPLEMENTATION AUTHORIZATION GATE independiente.
Condiciones de la Discovery y su estado:

1. `HG-3J-01`: **RESUELTA** — alcance = `DJ-01..DJ-16`, `DJ-17`, `DJ-26`, `DJ-27`.
2. `HG-3J-02`: **RESUELTA** — amplía `DEFERRED-3I-08` a `PUT /api/scores/:id`,
   `POST /api/scores/administrative-correction`, ausencia oficial y `POST /api/admin/restore`;
   la política es supersesión controlada con reapertura formal.
3. `HG-3J-07`: **RESUELTA** — OPCIÓN C: firma única con universo 3I; el artefacto amplía el
   ranking y mantiene corte/resolución explícitos.
4. DJ-17: **DISEÑADA** en el contrato §17/§18; la red independiente se implementa antes de
   tocar los módulos de resultado.
5. El Discovery sigue sin versionarse; el contrato conserva su resultado operativo y no se
   crea un `DISCOVERY REPORT` en esta ejecución.
6. `.github/agents/Dev.agent.md` sigue desactualizado; `DEFERRED-3J-11` en el contrato.

**Contrato vigente:** `docs/PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT.md`.
**Implementación:** bloqueada. No se habilita código, CI, UI, migración ni cutover de SQLite.


### Step 3J — Architecture Contract (diseño cerrado, implementación bloqueada)

**STATUS:** ARCHITECTURE REMEDIATION READY WITH CONDITIONS — nueve bloqueos cerrados; pendiente limpieza de skills externas y nuevo Gate · **Implementation:** BLOCKED
**Contrato:** `docs/PHASE 3 — STEP 3J — ARCHITECTURE CONTRACT.md`
**Alcance:** `DJ-01..DJ-16`, `DJ-17`, `DJ-26`, `DJ-27` — autoridad de resultado, finalidad,
roster congelado, configuración congelada, firma material (Opción C), auditoría, exportación,
redondeo, persistencia, recuperación, tests y CI, cierre documental.
**Decisiones clave:** `RoundSnapshot` = configuración; `RoundResult` = resultado publicado
inmutable y versionado; firma única con universo 3I; corrección post-publicación por
reapertura y supersesión; roster y política de penalizaciones congelados; juez sin acceso a
notas/votos/presencia ajenos; `roundResults` como clave superior opcional (27ª) sin cambio de
`schemaVersion`; backfill explícito y no verificado por defecto.
**Diferidos:** heats, ponderación/agregación dormida, multi-competencia, `penalty_judge`,
analítica, cutover SQLite, UI mayor, validaciones no aprobadas, backfill automático.
**STOP:** no se autoriza implementación, código, CI, UI ni migración hasta una autorización
humana independiente.

**Documentos 3I:** se conservan como registro histórico de la etapa cerrada. Sus referencias a
`HG-3J-01/02 = PENDING` describen el momento en que se escribieron y quedan **superadas** por
el registro de gates de este bloque y por el contrato 3J; no se reescriben (DJ-27 se cierra
por nota de supersesión, no por reescritura del histórico).



**STATUS:** READY / CLOSED
**Implementation:** CLOSED
**Verification:** PASS
**Alcance:** administración de rondas · ciclo de vida de 7 estados · congelado ampliado del snapshot ·
cualificación servidor-autoritativa (con empate en la línea de corte) · gobernanza de mutación por
estado · concurrencia optimista por ronda (`Round.version` + `expectedVersion`) · finalidad de notas
(cierre y reapertura con historial) · `schemaVersion 3` + migración V2→V3 · auditoría · UI de rondas
**D1–D11:** implementados sin reinterpretación · **AC-01…AC-20:** PASS
**Gates §26:** A (visibilidad de la configuración) · B (ausentes nunca califican ni consumen cupo) ·
C (republicación no recalcula en silencio) · D (el servidor nunca acepta una versión obsoleta)

```text
npm test 848/848 · test:all 849/849 · test:browser 1/1 · lint PASS · build PASS
Step3E regression 52/52 · failures: 0 · cancelled: 0 · skipped: 0
Pruebas nuevas de 3F: 180 (25 archivos) · server_db.json MD5 intacto
Informe: docs/PHASE 3 — STEP 3F — IMPLEMENTATION REPORT.md
```

**Deuda no bloqueante registrada:** `expectedVersion` sigue siendo opcional en la API (un cliente
REST que lo omite conserva el LWW previo); no hay UI de creación de rondas (se opera por REST);
la migración SQLite sobre datos reales sigue sin ejecutarse (DEFERRED-3F-05).

**Puerta humana:** este cierre **no** autoriza Step 3G. Cualquier fase posterior requiere
**autorización humana explícita**. Si se detecta un defecto funcional, se reporta como
`CLOSURE BLOCKER` y el estado vuelve a `NOT READY`.

### Cierre formal de la etapa: Step 3E (Judge Panel & Quorum Enforcement)

**STATUS:** READY / CLOSED
**Implementation:** CLOSED
**Verification:** PASS
**B1 identidad de nota por ronda:** RESUELTO (`(roundId, dancerId, judgeId)`)
**B2 resultados por ronda:** RESUELTO (sin agregación cruzada)
**B3 aislamiento de configuración:** AISLADO (rúbrica/penalizaciones versionadas y congeladas por ronda)
**B4 autoridad de panel:** RESUELTO Y VERIFICADO
**Security:** PASS (sin bypass de autorización)
**Deuda no bloqueante registrada:** DEF-01..DEF-04 en `PHASE 3 — STEP 3E.md`

```text
npm test 668/668 · test:all 669/669 · test:browser 1/1 · lint PASS · build PASS · Step 3E 52/52
failures: 0 · cancelled: 0 · skipped: 0
Evidencia y matriz de cierre B4 (20 filas): PHASE 3 — STEP 3E.md §15 y §19
```

**Puerta humana:** este cierre **no** autoriza Step 3F. Iniciar Step 3F (heats, scoring
ponderado, multi-competencia, etc.) requiere **autorización humana explícita**. Si se
detecta un defecto funcional, se reporta como `CLOSURE BLOCKER` y el estado vuelve a
`NOT READY`.

## 4. Persistencia, concurrencia y funcionamiento sin internet

- Migrar el JSON completo a persistencia durable adecuada (por ejemplo SQLite para servidor local; elegir almacenamiento central si hay despliegue web), con migraciones y copias de seguridad.
- Reemplazar sobrescrituras globales y sondeo por operaciones idempotentes con versión/conflicto; habilitar eventos en tiempo real en LAN/servidor.
- En navegador/dispositivo, guardar evaluaciones localmente con cola durable y estado de sincronización. No presentar una escritura como sincronizada hasta confirmación.
- Resolver conflictos explícitamente y guardar trazabilidad al importar/exportar. Proteger exportaciones con validación, versión de esquema y opción de respaldo cifrado si se acuerda.
- Probar servidor local compartido sin WAN; definir cómo se conecta cada dispositivo. Para aislamiento completo ofrecer exportación/importación o sincronización posterior.
- **Salida:** escenarios de caída/reinicio, dos jueces simultáneos, LAN sin internet, y captura aislada con recuperación.

### Avance 2026-10-16 (concurrencia optimista y carga diferida de Excel)

**Concurrencia optimista por calificación (brecha cerrada):**

- Cada `ScoreSubmission` lleva una `revision` que el servidor incrementa en cada cambio.
  Es **por nota**, no el `version` global del estado: ese cambia con cualquier escritura de
  cualquier juez en cualquier ronda, así que usarlo produciría falsos positivos constantes.
- El cliente envía `expectedRevision`; si no coincide, el servidor responde **409** con la
  versión vigente y lo que se intentó guardar, para que la interfaz muestre la diferencia.
- Regla aplicada: el desfase **solo es conflicto si la versión vigente es una corrección
  administrativa**. Sin ella, la nota la escribió el mismo juez (su propio envío que aún no
  había sincronizado), así que se acepta. Esto evita bloquear un torneo por un resync
  offline normal.
- La corrección administrativa (`PUT /api/scores/:id`) **también incrementa la revisión**.
  Sin esto, un juez con copia obsoleta coincidía en `expectedRevision` y pisaba la
  corrección en silencio. Defecto detectado por la prueba 4 de la nueva suite.
- Cobertura nueva: `test/optimistic_concurrency_revision.test.ts` (9 casos), incluyendo
  persistencia de la revisión tras reinicio y compatibilidad cuando el cliente no envía
  el campo.

**Pendiente:** la interfaz todavía no muestra visualmente el diálogo de conflicto. Hoy el
409 evita la pérdida de datos, pero un juez que lo reciba ve un error genérico en lugar de
la comparación.

> **Resuelto el 2026-10-16 por la tarde.** Ver "Diálogo de conflicto de concurrencia" abajo.

### Diálogo de conflicto de concurrencia (2026-10-16)

`src/components/ScoreConflictDialog.tsx`. Cuando el servidor responde 409, la interfaz ya
no muestra un error genérico: compara ambas versiones criterio a criterio y deja que el
juez decida.

- El 409 viaja como `ScoreConflictError` con el payload completo, en vez de perderse en un
  `Error` plano.
- Dos salidas explícitas y **sin opción por defecto**: cargar la versión del servidor, o
  reenviar la propia con la revisión vigente. Resaltar una empujaría al juez a decidir sin
  leer, y el servidor no debe condicionar qué versión sobrevive.
- Se muestra también el **motivo de la corrección administrativa**, si existe.
- Tercera salida: **decidir más tarde**. La nota queda en la cola local marcada como
  rechazada, no se pierde.

Accesibilidad verificada en navegador real (Chromium), no solo por inspección de código:

| Comprobación | Resultado |
| :--- | :--- |
| Contraste WCAG 2.2 AA | 11 pares de color medidos; 4 fallaban, corregidos |
| Sin desbordamiento horizontal | 320 / 390 / 768 / 1440 px |
| Objetivos táctiles ≥ 44 px | los tres botones |
| Foco visible | anillo de 2 px al abrir |
| Foco atrapado en el modal (WCAG 2.1.2) | Tab cicla dentro; el fondo no es alcanzable |
| Escape cierra | callback invocado, diálogo desmontado y foco devuelto al origen |
| Reflow en móvil | cada valor repite su etiqueta; la tabla de 3 columnas no cabe en 320 |
| `prefers-reduced-motion` | sin animación |
| Anuncio de la diferencia | texto `sr-only` "valor distinto entre versiones" |

Correcciones de contraste: `text-slate-500` → `text-slate-400` (3.75:1 → 6.96:1) en
etiquetas y textos pequeños; bordes decorativos `slate-700` → `slate-600`.

**El borde de la fila no alcanza 3:1.** Es aceptable bajo WCAG 1.4.11 porque nunca es el
único portador del significado: la diferencia se marca por fondo, por color del valor y
por el texto `sr-only`. Queda documentado en el propio componente.

**Pendiente:** el diálogo no registra *quién* resolvió el conflicto ni *por qué*.

> **Resuelto el 2026-10-16.** Ver "Tabla de auditoría" abajo.

### Tabla de auditoría (2026-10-16)

Implementa el requisito 9 del contrato de dominio ("Auditoría y Transparencia"), que hasta
ahora solo existía como tipo sin uso.

- `auditLog` en `ServerDatabaseState`, append-only: no hay endpoint de edición ni de borrado.
- `appendAuditEntry()` centraliza la escritura. Se asienta: calificación aceptada,
  corrección administrativa, conflicto detectado (con **ambas** versiones), resolución del
  conflicto, y restauración de la base.
- `GET /api/audit`, restringido a `admin`/`superadmin`, con filtros `action`,
  `participantId` y `limit`.
- **El log NO viaja en `/api/state`.** Se excluye en `getPublicState()`: un juez no
  necesita el historial de correcciones ajenas y colarlo ampliaría la superficie de datos.
- **Restaurar la base no borra la trazabilidad previa.** El registro antiguo se conserva y
  la restauración se asienta encima. Un resultado oficial que se puede reescribir sin
  dejar rastro no sirve como acta.
- `AuditActionType` ampliado con `score_conflict_detected`, `score_conflict_resolved`,
  `bundle_imported`, `bundle_score_accepted`, `bundle_score_rejected`,
  `judge_key_registered` y `judge_key_revoked`.

Cobertura: `test/audit_trail.test.ts` (11 casos).

### Defecto corregido: la nota rechazada por 409 se imponía sobre la versión del servidor

**Lo encontró una revisión de código, no una prueba: el diálogo de conflicto estaba bien, lo
que estaba mal era lo que pasaba después.** El servidor hacía lo correcto (409 sin tocar la
calificación), pero el cliente volvía a colocar la nota rechazada encima de la corrección de
la mesa de control.

Causa raíz, encadenada:

1. `sendQueueItem` marca el ítem como `failed_terminal` al recibir el 409.
2. `loadAndMergePendingQueue` y `fetchRemoteState` contaban `failed_terminal` entre lo que
   debe ganarle al estado remoto.
3. El emparejamiento de la fusión es primero por `idempotencyKey` y, si no aparece, por
   `(dancerId, judgeId)`. La clave de un 409 **jamás** entra en `processedOperations` (el
   servidor devuelve antes de registrarla), así que el primer emparejamiento falla y el
   segundo encuentra la nota corregida… y la reemplaza por la rechazada.
4. `handleKeepServerVersion` solo llamaba a `fetchRemoteState()`, así que pulsar "descartar
   mi cambio" no cambiaba nada visible: el siguiente sondeo volvía a poner la nota
   rechazada. La limpieza solo ocurría cuando el juez volvía a guardar ese participante.

Efecto: la pantalla mostraba como vigente una nota que el servidor nunca aceptó, y el texto
del diálogo ("sigue en la cola local marcada como rechazada") describía un estado que el
resto del sistema no cumplía.

Corrección, toda en el cliente:

- El ítem de cola conserva los datos del conflicto (`SyncQueueItemConflict`) y una regla
  explícita: **un rechazo por 409 no es una captura pendiente**. `isRejectedByConcurrency()`
  lo excluye de la fusión, tanto al cargar la cola al arrancar como en cada sondeo. Un
  rechazo terminal que NO sea de concurrencia (una penalización inválida, por ejemplo) sigue
  dejando el dato local a la vista: ahí no hay otra versión vigente con la que competir y el
  juez necesita ver lo que escribió para corregirlo.
- `discardRejectedScore(dancerId, judgeId)` hace las dos mitades juntas, porque una sin la
  otra no arregla nada: retira los ítems rechazados de esa calificación de la cola durable y
  recarga el estado. `handleKeepServerVersion` lo usa y vuelca en los campos lo que responde
  el servidor (el efecto que carga los formularios solo actúa al cambiar de participante, así
  que sin esto los inputs seguían con la nota descartada).
- La reinscripción ("reemplazar con mi nota") ahora envía la revisión que el juez está
  mirando. Antes `submitScore` la ignoraba y recalculaba desde el estado local, que tras el
  propio 409 estaba obsoleto: el juez no podía cerrar el diálogo por la otra salida. No
  debilita nada, porque el servidor sigue comparando y devolviendo 409 ante un desfase real.
- La cola sigue siendo durable: el ítem no se borra al detectarse el conflicto (el juez puede
  dejarlo para "decidir más tarde"), solo cuando él decide descartarlo. Lo que no se pierde es
  la trazabilidad: el servidor ya había registrado el intento en `score_conflict_detected`,
  que es lo que ahora afirma el texto del diálogo.
- Los dos avisos que quedaban mudos se hicieron visibles y veraces: "descartar mi cambio" ya no
  muestra el toast de éxito si el servidor no respondió (los campos vacíos no son la versión
  del servidor, son la ausencia de respuesta), y "decidir más tarde" usa el mismo aviso en vez
  del error del modal de confirmación, que a esa altura está cerrado. El texto anterior de esa
  salida ("sigue en la cola local marcada como rechazada", "vuelve a abrir este participante
  para compararla") describía un comportamiento que el arreglo eliminó a propósito.

Cobertura: `test/conflict_discard_local_state.test.ts` (7 casos). Verificado que los casos
**fallan** al revertir cada mitad de la corrección: sin el filtro de fusión caen los casos de
sondeo, arranque y nota inexistente; sin la retirada del ítem, el de descarte.

### Defecto crítico corregido: restaurar borraba las credenciales

**Este defecto no lo introdujo la auditoría; lo destapó.** `GET /api/state` sirve usuarios
saneados **sin `passwordHash`** (por diseño, para no exponer hashes). Restaurar alimentado
con la salida de ese endpoint reemplazaba el estado completo y dejaba **todas las cuentas
con el hash vacío**. `verifyPassword` fallaba siempre y el sistema quedaba inaccesible
para todos, incluido quien ejecutó la restauración.

Se corrige conservando el hash vigente cuando el archivo entrante no lo trae. **No se
inventa ni se deriva ninguna contraseña**: si no había hash antes, sigue sin haberlo.

Regresión cubierta en `test/restore_credentials_regression.test.ts` (5 casos), con fixture
aislado y contraseñas propias: una prueba que depende del estado que dejaron otras no
puede afirmar nada sobre un defecto de credenciales.

**Pendiente:** no hay vista de interfaz para consultar la auditoría. El endpoint existe y
responde, pero la revisión posterior a un torneo aún es un `GET` manual.

**Carga diferida de la librería Excel:**

- `xlsx` se cargaba de forma estática en 5 módulos, así que **todos los jueces descargaban
  la librería completa al abrir la app**, aunque nunca importaran ni exportaran nada.
- Ahora se usa `loadXLSX()` con `import()` diferido en `src/utils/importer.ts`. Bundle
  principal: **1253 KB → 836 KB** (gzip 371 KB → 231 KB). XLSX queda en un chunk aparte de
  424 KB que solo baja si se usa.
- Añadido límite de 25 MB antes de `XLSX.read`, para acotar el riesgo de agotamiento de
  memoria con un archivo comprimido de forma hostil.

**Pendiente:** `xlsx@0.18.5` es la última versión publicada en el registro público de npm
(SheetJS ya no publica ahí), así que **no recibe parches vía npm**. `npm audit` no puede
ofrecer un upgrade. Es un riesgo asumido y documentado: las versiones actuales solo están
en el CDN del propio SheetJS.

### Límite máximo de penalización configurable por jerarquía (2026-10-16)

Implementación del modelo de límites máximos de deducción parametrizables, eliminando supuestos fijos de 3.00 puntos y recortes silenciosos:

- **Estructura y herencia jerárquica:**
  - Propiedad opcional `maxPenalty?: number` en `CompetitionSettings`, `Category` y `Modality`.
  - Orden estricto de precedencia: `modalidad → categoría → competencia → valor predeterminado documentado (3.00)`.
  - Si una modalidad o categoría no define override (o se limpia a vacío/null), hereda automáticamente el valor del nivel superior.
  - Valores de configuración admitidos: `0.00` (deshabilita penalizaciones positivas) o `>= 0.30` (penalización mínima reglamentaria) con un máximo de dos decimales.
  - Valores entre `0.01` y `0.29` son rechazados como configuración inválida en cliente y servidor para evitar inconsistencias de rango (ej. 0.30 a 0.20).
- **Función de dominio unificada:**
  - `getEffectiveMaxPenalty(competitionOrState, category, modality)` resuelve el límite aplicable de manera idéntica en cliente y servidor.
- **Validación estricta en servidor y parser sin redondeo:**
  - Parser dedicado `parsePenaltyDecimal`: admite punto y coma (`0,35` o `0.35`), y rechaza entradas con más de dos decimales (ej. `0.345`) sin redondearlas silenciosamente a un valor válido.
  - `POST /api/scores`, `PUT /api/scores/:id` y `POST /api/scores/administrative-correction` validan que la penalización no supere `effectiveMaxPenalty`, no sea negativa, sea finita, no exceda 2 decimales y sea 0.00 o >= 0.30. Cualquier incumplimiento responde **HTTP 400**.
  - Si `effectiveMaxPenalty` es `0.00`, las penalizaciones positivas quedan formalmente deshabilitadas y cualquier valor mayor a 0 responde **HTTP 400**.
  - Se eliminaron todos los recortes silenciosos con `Math.min(3.0, ...)`.
  - **Regla de nota neta:** se rechaza (HTTP 400) si `totalCriteriaScore - penalty < minScore`; si la nota neta queda exactamente en `minScore` y dentro de `effectiveMaxPenalty`, se acepta.
- **Actualización de interfaces:**
  - Planilla de jurado (`ScoringSheet.tsx`): refleja visualmente el límite dinámico y oculta preajustes cuando el límite es `0.00`; valida estrictamente entradas decimales sin redondearlas silenciosamente.
  - Gestión de competencia (`AdminPanel.tsx` y `SuperAdminPanel.tsx`): formularios para configurar o limpiar el límite a nivel de competencia y overrides en cada categoría y modalidad, con validación explícita de `0.00` o `>= 0.30` y rechazo de más de dos decimales.
- **Separación de conceptos:** las ausencias oficiales continúan completamente separadas técnica y conceptualmente de las deducciones por penalización.
- **Cobertura:** `test/configurable_max_penalty_hierarchy.test.ts` (28 pruebas unitarias e integración en servidor temporal).

### Avance 2026-10-16 (Migración Bidireccional JSON ↔ SQLite Verificada)

Implementación y verificación exhaustiva de las utilidades de migración JSON ↔ SQLite en `src/server/persistence.ts` sin alterar el almacenamiento activo del servidor (`server_db.json` sigue siendo el motor en ejecución):

- **Preservación profunda de estado bidireccional (JSON → SQLite → JSON):**
  - Se corrigió `migrateJsonToSqlite` y `exportSqliteToJson` para cubrir el 100% de las 14 propiedades de `ServerDatabaseState`:
    * `users`: conservación de `passwordHash` byte a byte y columna `raw_json` para extensibilidad futura.
    * `competition`: metadatos completos (`minScore`, `maxScore`, `maxPenalty`, `stepIncrements`).
    * `categories` y `modalities`: asignación de jurados (`assignedJudgeIds`), overrides de `maxPenalty`, `order` y `roundType`.
    * `criteria`: soporte para `order` y `active`.
    * `dancers`: preservación de `officialAbsence` y su historial cronológico de confirmación/revocación, `bibNumber` y compatibilidad histórica con `didNotShow`.
    * `scores`: corrección crítica de esquema eliminando la restricción obsoleta `criterion_id TEXT NOT NULL` que provocaba fallos fatales con el modelo actual `ScoreSubmission`. Preservación completa de `criteriaScores`, `penalty`, `penaltyReason`, `revision`, `confirmed`, `idempotencyKey`, etc.
    * `podiumVotes`: corrección de la proyección a `round_key` (`roundKey`), eliminando la exigencia errónea de `dancer_id`.
    * `debateMessages`: corrección de `user_id` y `created_at` (alineados con `userId` y `timestamp` de `DebateMessage`).
    * `judgeActiveDancers`: preservación íntegra de presencia en vivo.
    * `dismissedDebateVoteIds`: preservación de alertas descartadas.
    * `tieResolutions`: persistencia estructurada de deliberaciones y resoluciones humanas de desempate.
    * `processedOperations`: almacenamiento dual estructurado (en tabla `processed_operations` con `idempotency_key TEXT PRIMARY KEY` y en `_metadata` para compatibilidad).
    * `auditLog`: corrección crítica del hallazgo de auditoría. Se incorporó la tabla `audit_log` con índices (`timestamp`, `action`, `participant_id`, `insertion_order`) y se restauró la extracción completa en `exportSqliteToJson`. Toda la trazabilidad oficial sobrevive intacta al round-trip.
    * `version`: preservación del número de versión global.
- **Preservación del Orden Exacto de Arreglos (insertion_order):**
  - Todas las colecciones basadas en arreglos (`users`, `categories`, `criteria`, `dancers`, `scores`, `podium_votes`, `debate_messages`, `dismissed_debate_vote_ids`, `audit_log`) registran su posición ordinal original en una columna indexada `insertion_order INTEGER NOT NULL`.
  - La reconstrucción en `exportSqliteToJson` ordena estrictamente por `insertion_order ASC`. No se reordenan categorías por `category_order` ni alfabéticamente, ni el historial de auditoría por `timestamp` o `id`, garantizando equivalencia profunda y preservación idéntica del estado fuente.
- **No Fabricación de Valores y Validación Estricta:**
  - Cuando un registro JSON carece de propiedades opcionales (`category_order`, `criterion_order`, `active`, `password_hash`, `judge_index`, `penalty`, `revision`, etc.), las columnas SQL almacenan `NULL` sin inventar valores por defecto (`0`, `''`, `1`, timestamps, etc.).
  - La columna `raw_json` conserva el objeto original sin adiciones artificiales.
  - Los campos requeridos por entidad son validados estrictamente y cualquier omisión es rechazada con un error descriptivo previo a la inserción.
- **Rutas Separadas y Documentadas para Calificaciones:**
  - **Ruta A (`ScoreSubmission` - Modelo Actual):** Valida exhaustivamente todos los campos obligatorios del contrato (`id`, `dancerId`, `judgeId`, `judgeName`, `criteriaScores` numérico, `penalty >= 0`, `totalCriteria`, `finalScore`, `timestamp`, `confirmed` booleano). En SQLite, las columnas `total_criteria`, `penalty` y `final_score` se persisten obligatoriamente (nunca NULL).
    * `revision`: Si está ausente en el contrato, se persiste como `NULL`. Si está presente, se valida estrictamente que sea un número finito (`typeof s.revision === 'number' && Number.isFinite(s.revision)`); tipos inválidos (cadenas, booleanos, objetos) y valores no finitos (`NaN`, `Infinity`) son rechazados explícitamente con error en vez de convertirse silenciosamente a `NULL`.
    * `timestamp`: Se valida mediante la función `isValidIsoDateString` que sea una cadena no vacía con formato ISO 8601 válido y fecha calendáricamente posible (límites exactos de días por mes considerando años bisiestos, horas, minutos y segundos), rechazando cadenas arbitrarias y fechas imposibles (como 31 de febrero o mes 13).
  - **Ruta B (Registros Históricos por Criterio):** Identificados por la presencia de `criterionId` o `criterion_id`. Valida `id`, `dancerId`, `judgeId`, `criterionId` y `score` numérico finito. En el contrato histórico no existían `totalCriteria`, `penalty` ni `revision`, por lo que dichas columnas almacenan `NULL` en SQLite (ausencia estrictamente permitida por su contrato), mientras `final_score` almacena el puntaje del criterio.
  - **Rechazo Estricto:** Registros que carecen de campos obligatorios en cualquiera de las dos rutas son rechazados con un error descriptivo previo a la inserción, evitando la creación de bases SQLite corruptas o valores fabricados.
- **Atomicidad y Rollback:**
  - La migración escribe en un archivo temporal aislado (`.target.sqlite.tmp-...`), opera bajo `BEGIN IMMEDIATE TRANSACTION; ... COMMIT;` y vacía el registro con `PRAGMA wal_checkpoint(TRUNCATE);` antes del renombrado atómico (`fs.renameSync`).
  - Ante cualquier error a mitad de migración, se ejecuta `ROLLBACK;`, se cierra la conexión y se eliminan los archivos temporales (`.tmp-*`, `-wal`, `-shm`), dejando 100% intactos el archivo JSON de origen y cualquier base SQLite destino preexistente.
- **Configuración de PRAGMA e Integridad Referencial:**
  - Justificada para el entorno local con múltiples lectores y jurados escritores concurrentes: `PRAGMA journal_mode = WAL;`, `PRAGMA synchronous = NORMAL;`, `PRAGMA busy_timeout = 5000;`, `PRAGMA foreign_keys = ON;`.
  - *Nota técnica sobre integridad referencial:* Si bien `PRAGMA foreign_keys = ON;` está activo a nivel de conexión para habilitar el motor de claves foráneas de SQLite, las sentencias `CREATE TABLE` del esquema transicional actual no declaran cláusulas `FOREIGN KEY (...) REFERENCES ...` (con el fin de permitir la migración aislada de fixtures históricos y desacoplar inserciones). Por ende, `PRAGMA foreign_keys = ON` no garantiza todavía integridad referencial a nivel de motor SQL; dicha integridad se formalizará cuando se introduzcan restricciones declarativas en la fase de esquema relacional definitivo.
- **Cobertura de Pruebas Ampliada:**
  - En `test/persistence_and_recovery.test.ts` (Bloque 4):
    * Round-trip con fixture representativo moderno completo validando equivalencia profunda (`assert.deepEqual`).
    * Validación de credenciales byte a byte y funcionamiento de `verifyPassword`.
    * Verificación de arranque de servidor con la base exportada y autenticación exitosa.
    * Compatibilidad hacia atrás con fixtures históricos (formatos antiguos de `scores` y `dancers`).
    * Verificación de atomicidad y rollback simulando fallos en inserción y antes de commit, comprobando ausencia de temporales y estabilidad del hash SHA-256 fuente.
    * Round-trip preservando orden de categorías cuando difiere de `order` y orden alfabético.
    * Round-trip preservando orden de `auditLog` cuando difiere del orden cronológico y de IDs.
    * Verificación directa en base SQLite de almacenamiento `NULL` (sin valores fabricados) para registros incompletos donde el contrato lo permite.
    * Rechazo estricto con error descriptivo ante entidades con identificadores o campos obligatorios faltantes (usuarios, categorías, criterios, participantes, votos, mensajes, auditoría, operaciones).
    * Pruebas para presencia inválida de `revision` (cadenas, `NaN`, `Infinity`), ausencia válida de `revision` (`NULL`), `timestamp` ISO válido y rechazo estricto de fechas imposibles o cadenas arbitrarias.
    * Pruebas unitarias dedicadas para `isHistoricalScoreRecord`, `validateHistoricalScoreRecord`, `validateScoreSubmission` y `isValidIsoDateString` cubriendo casos válidos, inválidos y límites de calendario.
  - La suite de pruebas de persistencia cuenta con 29 pruebas, todas en verde (29/29).

### Desacoplamiento de SQLite y compatibilidad con Node.js 20.19+ (2026-10-16)

- **Bloqueo resuelto:** `server.ts` importaba estáticamente `src/server/persistence.ts`, que importaba `node:sqlite`. En Node.js 20.19+, el servidor JSON fallaba inmediatamente al arrancar con `ERR_UNKNOWN_BUILTIN_MODULE: No such built-in module: node:sqlite`.
- **Separación de módulos:**
  - `src/server/persistence.ts`: mantiene exclusivamente la persistencia JSON de `server_db.json`, con cero dependencias de SQLite.
  - `src/server/sqlitePersistence.ts`: contiene las utilidades de migración JSON ↔ SQLite y verificación con resolución diferida (`getDatabaseSync()`). Si se invoca en un entorno sin soporte, emite un error explícito indicando que las utilidades SQLite requieren Node.js 22.13 o posterior (versión donde `node:sqlite` dejó de requerir `--experimental-sqlite`).
  - `server.ts`: importa persistencia JSON de `persistence.ts` y re-exporta las utilidades de `sqlitePersistence.ts` utilizando imports de tipos (`import type`) donde corresponde, sin dependencias circulares y sin cargar SQLite al arrancar (`process.moduleLoadList` no contiene módulos `sqlite`).
- **Verificación en Node.js 20 real:**
  - Suite dedicada `test/node20_json_server_compatibility.test.ts` ejecutada y aprobada en Node.js v20.20.2 real (arranque, salud, sesión anónima, autenticación, estado público y escritura atómica JSON en disco temporal).
  - La suite completa de pruebas cuenta con 118 suites en `npm run test:all` (117 en `npm test` más 1 en `test:browser`) y más de 230 aserciones unitarias/integración, todas en verde (118/118).

**Límites mantenidos en esta etapa:**
- El almacenamiento activo del servidor sigue siendo `server_db.json`. No se modificó `DEFAULT_DB_FILE` ni `createApp()`.
- La base oficial `server_db.json` se mantuvo intacta sin modificar su hash SHA-256.

### Adaptador optativo de instantánea completa SQLite (SqliteStateStore - 2026-10-17)

Implementación de la etapa inicial de persistencia SQLite como adaptador optativo de instantánea completa, preservando intacto el motor predeterminado JSON:

- **Arquitectura y alcance del puente de persistencia:**
  - `SqliteStateStore` implementa la interfaz `StateStore` (`src/server/sqliteStateStore.ts`) para almacenar el estado del servidor en una base SQLite.
  - **No es un repositorio SQL por entidad ni una migración relacional terminada:** Las rutas HTTP en `server.ts` leen y mutan directamente `appState` en memoria. `SqliteStateStore` actúa como un puente de persistencia que expone la referencia mutable requerida y serializa atómicamente la instantánea completa en SQLite.
- **Representación canónica y versionada (`state_snapshot`):**
  - La única fuente de verdad en SQLite es la tabla versionada `state_snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), schema_version INTEGER NOT NULL, state_json TEXT NOT NULL, updated_at TEXT NOT NULL)`.
  - Preserva el 100% de las 14 propiedades de `ServerDatabaseState`, incluyendo campos opcionales (`competition`, `judgeActiveDancers`, `dismissedDebateVoteIds`, `tieResolutions`, `processedOperations`, `auditLog`), el orden ordinal de todos los arreglos, `passwordHash`, versiones e idempotencia.
  - **Desacoplamiento de tablas relacionales:** Las 12 tablas relacionales generadas por `migrateJsonToSqlite` en `sqlitePersistence.ts` pertenecen a las herramientas de migración y exportación; **no se mantienen como fuente de verdad de runtime en esta etapa ni se actualizan en cada `persist()`**. Si se abre una base de datos proveniente de `migrateJsonToSqlite`, `SqliteStateStore` extrae su contenido vía `exportSqliteToJson` y canoniza el snapshot en el primer guardado sin destruir las tablas legadas.
- **Transaccionalidad inmediata y rollback en memoria:**
  - La persistencia se ejecuta bajo una transacción SQLite inmediata (`BEGIN IMMEDIATE; ... COMMIT;`).
  - Si ocurre un fallo en la serialización o en la ejecución SQL, se revierte la transacción (`ROLLBACK;`) y se restaura el objeto mutable en memoria en el mismo espacio de referencia (`delete` de claves y `Object.assign`), garantizando que las rutas HTTP nunca observen un estado no persistido ni lo presenten como durable.
- **Respaldo y restauración seguros:**
  - Respaldo mediante `VACUUM INTO` a un archivo temporal aislado, evitando la copia directa del archivo principal mientras el diario WAL está activo.
  - Verificación rigurosa de integridad (`PRAGMA integrity_check`) y tamaño físico (> 512 bytes) antes de consolidar el respaldo (`fs.renameSync`). No se asume disponible la API Node `backup()`.
  - Restauración validada: comprueba la integridad y el snapshot del archivo antes de reemplazar el estado vigente, protege las credenciales de usuarios (`passwordHash`) para que un respaldo con datos saneados no bloquee el acceso, genera un respaldo previo de seguridad y revierte tanto en disco como en memoria si la persistencia falla.
- **Cierre limpio del ciclo de vida:**
  - El cierre del servidor (`server.on('close')`) libera la conexión SQLite (`store.close()`) y desbloquea los archivos WAL, sin alterar el ciclo de vida del modo JSON donde `close()` es un no-op.
- **Compatibilidad de entornos Node.js:**
  - El servidor JSON continúa funcionando como motor predeterminado en Node.js 20.19+ sin cargar `node:sqlite`.
  - El adaptador `SqliteStateStore` requiere Node.js 22.13 o posterior y rechaza versiones incompatibles con un mensaje de error claro y descriptivo.
- **Límites y ruta hacia la migración por entidad (Pasos futuros requeridos):**
  - Desacoplar `appState` en repositorios por entidad (`UserRepository`, `ScoreRepository`, `AuditRepository`, etc.).
  - Reescribir las rutas HTTP para que ejecuten consultas SQL granulares por caso de uso en vez de serializar el estado completo en cada mutación.
  - Establecer claves foráneas declarativas con integridad referencial a nivel de motor de base de datos.

## 5. Configuración de competencias y operación de evento

- Herramientas de superadmin para crear competencia, categorías/subcategorías, modalidades, rondas, rúbricas, paneles variables de jueces por ronda, invitaciones/credenciales y permisos.
- Herramientas para admin y superadmin para registrar participantes e importar listados por categoría y/o modalidad desde Excel/CSV y tablas de Word. Incluir mapeo de columnas, previsualización, validación de campos requeridos y duplicados, reporte de errores y confirmación antes de guardar. Como base, contemplar nombres, apellidos, escuela/academia y dorsal; permitir campos adicionales configurables.
- Ordenar presentaciones, abrir/cerrar rondas y comunicar incidencias según permisos.
- Formularios de calificación para todos los jueces con los mismos criterios por ronda, ingreso manual decimal y botones de incremento configurables (incluyendo 0.25 y 0.50).
- Panel compartido de progreso, evaluaciones recibidas/faltantes, empate, solicitud de debate, decisiones y publicación de resultados.
- **Salida:** ensayo de un evento completo desde creación hasta exportación de resultados.

## 6. PWA y compatibilidad responsive

- Configurar service worker y caché/versionado seguros; app shell y datos esenciales disponibles sin conexión.
- Indicadores claros de conectado, LAN, sin conexión, pendientes de enviar y conflicto.
- Comprobar instalación/actualización PWA y persistencia en navegadores objetivo de móviles/tabletas/PC.
- Revisar flujos operativos con una mano, teclado, lectores de pantalla, contraste y tamaños táctiles; asegurar layout adaptable.
- **Salida:** matriz de dispositivos/navegadores y escenarios offline documentados.

### Avance 2026-10-16 (service worker, iconos y tamaños táctiles)

**Completado en esta pasada:**

- `vite.config.ts` registra `VitePWA` con `registerType: 'autoUpdate'`. Antes la
  dependencia estaba declarada e instalada pero **sin configurar**: no existía service
  worker, la app no era instalable ni funcionaba sin conexión.
- Estrategia de caché: el shell navega con `NetworkFirst` (con red manda el HTML del
  servidor) y `/assets/` con `CacheFirst` (los bundles llevan hash en el nombre).
- `/api/*` queda en `navigateFallbackDenylist` y **no se cachea nunca**: el estado de
  competencia siempre viene del servidor, para no mostrar datos obsoletos como si fueran
  resultados actuales.
- Iconos PNG reales generados desde `public/icon.svg`: `icon-192.png`, `icon-512.png`,
  `icon-180.png` (apple-touch-icon) e `icon-512-maskable.png` con zona segura respetada.
  `index.html` referenciaba `/icon-192.png`, que **no existía**; en iOS eso impedía
  completar la instalación.
- `manifest.webmanifest` actualizado a iconos PNG (antes declaraba un SVG con `sizes` de
  bitmap, que no cumple el criterio de instalabilidad en varios navegadores móviles).
- Auditoría responsive en 320, 360, 390, 430, 768, 1024, 1280 y 1440 px sobre login,
  planilla de juez y podio. **Sin desbordamiento horizontal** en ningún tamaño.
- Objetivos táctiles elevados a **44×44 px mínimo** (antes 27–42 px) en navegación,
  alertas, cierre de sesión, pestañas de podio/debate, selectores y "Volver a categorías".
- Anillo de foco visible (`focus-visible`) en los controles tocados y etiquetas
  `aria-label` en botón de alertas, cierre de sesión, mostrar/ocultar contraseña y
  selectores de categoría/modalidad.

**Pendiente en esta etapa (no verificado):**

- Matriz de dispositivos/navegadores reales: la auditoría se hizo con Chromium headless.
  Falta comprobar instalación, actualización y persistencia en **iOS Safari** y en
  navegadores de móvil reales.
- Comportamiento al actualizar una PWA que ya tenía caché en un dispositivo instalado.
- Indicadores de estado de conexión/LAN/conflicto visibles en la interfaz.

**Corregido como efecto colateral:** el Header usaba el breakpoint `xs:`, que no existe
en Tailwind v4, por lo que la etiqueta de alertas nunca se ocultaba como se pretendía.

### Monitoreo de desalineación y traslado de calificación (2026-10-16)

**Monitoreo de la mesa de jueces** — `GET /api/monitoring/judges` (admin/superadmin).
Detecta que los jueces no estén calificando al mismo participante. El riesgo no es
detectar, es **falsar positivos**: por eso un juez que califica despacio NO es una
desalineación y uno que cerró el navegador NO está presente. Ambos van a listas aparte.
La presencia se refresca con el ciclo de sondeo ya existente (cada 2,5 s), sin peticiones
nuevas. Umbral de "activo": 30 s.

**Traslado de calificación** — `POST /api/scores/transfer` (admin/superadmin, motivo
obligatorio). La autoría NO se transfiere: el traslado mueve la ubicación, no el autor.
Con la Decisión A, la clave de idempotencia de la nota trasladada queda consumida, de modo
que un reintento del juez desde su cola local no resucite la nota original.

### Seis defectos corregidos (revisión de código, 2026-10-16)

Una revisión encontró nueve problemas. Seis eran reales y graves; todos estaban cubiertos
por pruebas que PASABAN.

1. **Restaurar reseteaba las contraseñas (crítico, seguridad).** En modo desarrollo
   `migrateState` derivaba la contraseña desde `username`; el arreglo anterior conservaba el
   hash *después* de migrar y por tanto nunca se ejecutaba. Restaurar un respaldo
   exportado desde `/api/state` dejaba a cada cuenta no-demo con su nombre de usuario como
   contraseña. Corregido rellenando el hash vigente ANTES de migrar.

2. **Reportar ausencia borraba una corrección administrativa.** `POST /api/scores/absent`
   reemplazaba la nota sin mirar `revision` ni `isAdministrativeCorrection`: la corrección
   oficial desaparecía sustituida por ceros, sin 409 y sin asiento. Además dejaba
   `revision` en `undefined`, anulando la puerta de concurrencia de esa nota.

3. **`previousValue` idéntico a `newValue`.** Se leía después de sobrescribir, con lo que
   la auditoría no podía reconstruir qué cambió.

4. **Todo guardado se etiquetaba `score_conflict_resolved`.** La heurística
   `expectedRevision > 0` no distingue un guardado normal de una resolución de conflicto.
   Ahora el cliente marca `resolvesConflict` de forma explícita.

5. **La presencia confiaba en `categoryId`/`modalityId` del cliente.** Como son la clave de
   agrupación del monitoreo, un juez podía salirse de su ronda u ocultar una desalineación
   reportando el participante de la mayoría. Ahora se valida panel y pertenencia, y el nombre
   del participante sale del servidor.

6. **El traslado arrastraba metadatos ajenos.** `...source` copiaba `didNotShow` y el
   motivo de una corrección administrativa sobre **otro** participante. Ahora la ausencia no
   se traslada y la nota declara su origen con `transferredFrom`.

Regresiones en `test/code_review_regressions.test.ts` (12 casos).

### Un defecto corregido en el cliente

El botón "Cargar la versión del servidor" del diálogo de 409 no surtía efecto: el ítem
`failed_terminal` se reinyectaba sobre el estado remoto en cada sondeo, dejando la nota
rechazada encima de la corrección. Un rechazo por 409 no es una captura pendiente y ya no se
fusiona. Cubierto por `test/conflict_discard_local_state.test.ts`.

### Transición de persistencia: Etapa 1 — Abstracción StateStore y JsonStateStore

Se diseñó e implementó la primera etapa de la transición de persistencia para desacoplar el servidor del almacenamiento físico en disco sin alterar las reglas de negocio, endpoints HTTP ni el comportamiento activo:

- **Contrato de dominio (`StateStore`):** interfaz en `src/server/stateStore.ts` que abstrae el acceso al estado en memoria (`getState`, `setState`), persistencia sincrónica/atómica (`persist`), creación y restauración de respaldos (`createBackup`, `restoreBackup`), metadatos (`getFilePath`, `isInMemory`) y cierre limpio de recursos (`close`).
- **Implementación JSON (`JsonStateStore`):** encapsula la persistencia activa de `server_db.json`, utilizando las funciones robustas ya existentes (`loadDatabaseState`, `atomicWriteFileSync`, `createDatabaseBackup`, `restoreDatabaseFromBackup`). Conserva el comportamiento de abortar el arranque ante archivos corruptos o vacíos (`DatabaseCorruptError`), respaldo automático inicial antes de modificar un archivo preexistente y preservación de credenciales y auditoría.
- **Desacoplamiento en `createApp()`:** `createApp({ store?: StateStore, ... })` permite inyectar cualquier implementación de `StateStore`. Si no se especifica, instancia por defecto `JsonStateStore` con `DEFAULT_DB_FILE` (`server_db.json`), manteniendo intacta la firma pública y el funcionamiento por defecto.
- **Trazabilidad y operaciones:** la sincronización tras `/api/admin/restore` y la persistencia en `persistState()` delegan directamente en los métodos del store (`setState` y `persist`).
- **Compatibilidad con Node.js 20.19+:** la persistencia JSON permanece 100% aislada de `node:sqlite`.
- **Cobertura de pruebas:** `test/json_state_store.test.ts` (11 pruebas de integración y caja negra) verifica el arranque, detección de corrupción, escrituras atómicas, aislamiento entre servidores concurrentes en puertos dinámicos con bases de prueba temporales, endpoints de sesión, calificación con idempotencia, trazabilidad en auditoría y restauración segura.

Cobertura: `test/json_state_store.test.ts` (11 casos).

### Transición de persistencia: Etapa 2 — SqliteStateStore optativo de instantánea

Se añadió un adaptador SQLite optativo que implementa el contrato `StateStore` sin activar SQLite como motor predeterminado:

- `src/server/sqliteStateStore.ts` conserva el estado mutable completo que esperan las rutas actuales y lo persiste como JSON canónico versionado en `state_snapshot`, dentro de una transacción `BEGIN IMMEDIATE`/`COMMIT`.
- Si una escritura falla, se revierte la transacción y se restablece en sitio la misma referencia raíz que `createApp()` conserva, evitando que una mutación fallida siga apareciendo en memoria como si se hubiera guardado.
- Las bases producidas por las utilidades JSON→SQLite pueden cargarse como formato legado. Tras el primer guardado, `state_snapshot` se convierte en la fuente canónica; las tablas relacionales heredadas no se actualizan en runtime y no deben tratarse como fuente vigente después de ese punto.
- `exportSqliteToJson()` prioriza el snapshot canónico cuando existe. La restauración valida `PRAGMA integrity_check`, el esquema y el estado antes de escribir; el reemplazo en memoria ocurre solo tras el commit.
- Los respaldos usan `VACUUM INTO` a una ruta temporal y se verifican antes del renombrado. No se copia el archivo principal mientras WAL está activo. `close()` libera la conexión; `startServer(options)` cierra el store al cerrar HTTP y admite inyección explícita.
- SQLite requiere Node.js 22.13 o posterior en este proyecto. El modo JSON conserva la compatibilidad documentada con Node.js 20.19+ y continúa siendo el único modo predeterminado. No hay auto-migración ni cambio de motor.

**Límite del puente:** las rutas aún leen y mutan `appState` directamente. Este adaptador escribe una instantánea completa y no aporta consultas SQL por entidad, bloqueo optimista entre procesos ni consistencia de varias instancias. Antes de activar SQLite en una competencia, falta completar verificación de integración/recuperación y después decidir si se migra a repositorios SQL por operación.

Cobertura añadida: `test/sqlite_state_store.test.ts`; no se considera aprobado ni listo para producción hasta ejecutar y revisar las comprobaciones de la fase.

### Persistencia SQLite: adaptador de instantánea (2026-10-17)

Se ha construido el adaptador `src/server/sqliteStateStore.ts`: guarda el estado completo
como una fila JSON canónica en la tabla `state_snapshot`, de forma atómica y transaccional.
No es un repositorio SQL por entidad; las rutas HTTP siguen leyendo y modificando `appState`
en memoria, y este adaptador负责 persistir esa referencia mutable.

Estrategia de caché: `NetworkFirst` para el shell, `CacheFirst` para `/assets/`, y
`/api/*` **nunca cacheado** — el estado de competencia siempre viene del servidor, para no
mostrar datos obsoletos como resultados actuales.

**Defecto corregido (2026-10-17).** La validación de la base SQLite lanzaba error cuando
encontraba la tabla `state_snapshot` **sin fila**. Pero eso es exactamente lo que produce
una base creada por `migrateJsonToSqlite`: el esquema se crea con `CREATE TABLE IF NOT
EXISTS` y la migración escribe en las tablas normalizadas, nunca en el snapshot. Resultado:
**una base ya migrada a SQLite se negaba a arrancar**, y el camino de migración que hay que
usar en producción quedaba roto desde el primer paso. Ahora, si no hay fila pero existe
`_metadata` de una migración previa, se sigue por la extracción legada.

**Segundo defecto corregido (2026-10-17), encontrado al verificar el trabajo del agente.**

Una base SQLite que **ya existía** pero no contenía ni instantánea ni esquema de migración
se abría en silencio con `emptyState()`. El siguiente `persist()` la sobrescribía: un
archivo equivocado, truncado o de otra aplicación se convertía en "una base válida pero
vacía", y los datos se perdían sin aviso. `validateSnapshotDatabase()` solo se invocaba en
respaldo y restauración, **nunca al abrir**.

Ahora un archivo **inexistente** puede arrancar vacío (es una base nueva), pero uno que ya
existía y no tiene nada que extraer se rechaza con un mensaje que dice qué hacer.

Verificado con `test/sqlite_migrated_db_can_open.test.ts`, que además comprueba de extremo a
extremo el camino real de migración: `migrateJsonToSqlite` → abrir con `SqliteStateStore` →
conservar hash, idempotencia, auditoría y revisión → persistir y canonizar. Ese recorrido es
el paso 1 de usar SQLite en producción y antes no estaba cubierto por ninguna prueba.

**La migración NO se ha ejecutado sobre datos reales.** `server_db.json` sigue siendo la
fuente de verdad y permanece intacto. Nada de lo hecho hasta ahora ha tocado datos de
competencia.

**Pendiente antes de usar esto en un torneo:**
- Ejecutar la migración sobre una **copia** y verificar fila por fila.
- Los 3 riesgos históricos de `migrateJsonToSqlite` quedaron **cerrados en Step 3G**
  (corrección documental AC-3G-15): (a) `processedOperations` ya no es el único camino —
  se proyecta a la tabla `processed_operations` y se verifica por igualdad profunda;
  (b) la verificación de conteo **incluye** `judge_active_dancers`,
  `dismissed_debate_vote_ids` y `tie_resolutions`; (c) `exportSqliteToJson` reconstruye por
  lectura relacional tipada con diagnóstico por clave, no con `.map()` directos.
  Lo que **sigue pendiente** es la ejecución sobre datos reales y la verificación física en
  Node 20 (no realizada).
- Prueba de restauración real desde respaldo, no solo de escritura.

### Cierre formal de la etapa: Adaptador SQLite StateStore

**STATUS:** READY WITH WARNINGS  
**Implementation:** CLOSED  
**Verification:** PASS WITH WARNINGS  
**Production migration:** NOT PERFORMED  
**Node 20 physical verification:** PENDING  

#### Evidencia de verificación:
- 50 test suites
- 275 tests / 0 failures
- lint PASS (`tsc --noEmit`)
- build PASS (Vite + PWA)
- snapshot fidelity PASS
- rollback PASS
- migrated DB PASS (`test/sqlite_migrated_db_can_open.test.ts`)
- backup PASS
- restore PASS
- credential preservation PASS
- clean shutdown PASS
- JSON regression PASS (`test/json_state_store.test.ts`)

#### Estado arquitectónico:
- `SqliteStateStore` (`src/server/sqliteStateStore.ts`) permanece estrictamente como adaptador OPCIONAL.
- La configuración JSON existente (`JsonStateStore` con `server_db.json`) continúa siendo el comportamiento predeterminado.
- `server_db.json` continúa intacto y no se realizó migración de producción (**NOT PERFORMED**).

#### Advertencias aceptadas y limitaciones conocidas:
1. **Verificación física en Node 20 pendiente:** No existe un binario Node 20.x instalado físicamente en el entorno de desarrollo actual (ejecutado bajo Node v24.18.0). La compatibilidad/rechazo de versiones fue verificada dinámicamente, pero la ejecución física bajo Node 20.19+ queda pendiente para CI o un entorno que disponga de Node 20.
2. **Limitación de proceso único en SQLite:** El adaptador SQLite actual está diseñado para un único proceso Node; no debe considerarse sincronización multi-proceso sobre una misma base SQLite.
3. **Escalabilidad de la serialización por snapshot completo:** El adaptador utiliza snapshot completo; la serialización completa del estado en cada `persist()` puede requerir una futura arquitectura de repositorios granulares para eventos de escala muy grande.

### Cierre formal de la etapa: UX-006 — Results Export Center (Official Results, Reports & Data Export)

**STATUS:** READY  
**Implementation:** CLOSED  
**Verification:** PASS  
**Canonical Invariant:** Estricta paridad con `calculateRoundResults()`. Ningún exportador recalcula ranking, puntaje, podio, medallas, empates, resolución humana, ausencias ni didNotShow.

#### Evidencia de verificación:
- 55 test suites
- 364 tests / 0 failures (`npm test`)
- Browser real test PASS (Playwright Chromium IndexedDB nativo, `npm run test:browser`)
- Lint PASS (`tsc --noEmit`, 0 errores)
- Build PASS (Vite + PWA, chunk `xlsx` lazy-loaded y estrictamente excluido del precache de Service Worker)
- `server_db.json` SHA256 verificada intacta (`36dc7e7957b255dc1edd000af9ab5abcdf3de874637ea0980af4b1777667fc5f`)
- 0 regresiones en FOUNDATION-001 y UX-007

#### Capacidades implementadas y verificadas:
1. **Consumo Canónico:** `calculateRoundResults()` actúa como única autoridad. Los exportadores (CSV, XLSX, JSON, HTML/Print) consumen contratos canónicos (`ExportTable`, `OfficialJsonExportEnvelope`) sin recalcular ningún ranking ni estado.
2. **Formatos soportados:**
   - **CSV:** Formato RFC 4180 con UTF-8 BOM (`\uFEFF`), delimitador configurable (`;` / `,`), protección activa contra inyecciones de fórmulas (CWE-1236) mediante apóstrofe prefijo para disparadores `=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, respetando números negativos legítimos.
   - **XLSX:** Soporte multi-hoja (por modalidad y por ámbito torneo/categoría), anchos de columna automáticos, carga diferida (`loadXLSX()`) con SheetJS excluido del precache de PWA.
   - **JSON:** Envolvente oficial (`OfficialJsonExportEnvelope`) con metadatos de certamen, usuario exportador, resumen de participación, reglas de dorsal y resultados ordenados canónicamente.
   - **HTML / Impresión Oficial:** Vista para navegador y `@media print` estilizada con cabecera oficial, tipografía tabular de alta legibilidad, ocultamiento de controles de navegación y protección contra XSS vía `escapeHtml`.
3. **Regla de Dorsales (`usesBibNumber`):** Herencia estricta (`Modalidad → Categoría → Competencia → true`). Si es `false` (ej. Salsa), la columna se omite completamente y nunca se fabrican números de dorsal artificiales.
4. **Accesibilidad y UX (WCAG 2.1 AA / 2.1.2):** Modal `ResultsExportCenter.tsx` con trampa de foco por teclado (`Tab`/`Shift+Tab`), cierre por Escape con foco devuelto al origen, selector de ámbito (`modality`, `category`, `competition`), tarjetas interactivas de formato con objetivos táctiles ≥ 44px, previsualización en vivo y feedback de estados (FSM: `READY`, `GENERATING`, `SUCCESS`, `ERROR`).

## 7. Verificación preproductiva

- Añadir y ejecutar pruebas unitarias de cálculo/desempate/permisos/migraciones, integración de API, concurrencia, sincronización/offline y flujos críticos de interfaz.
- Revisar seguridad y privacidad, copias de seguridad/restauración, acceso, actualización de PWA, logs y plan de recuperación del evento.
- Hacer ensayo con datos ficticios en al menos dos dispositivos de la LAN sin internet y un dispositivo aislado.
- Validar con organizadores las reglas, nombres, escalas y resultados exportados; nunca considerar el reglamento de ejemplo como sustituto de aprobación.
- **Salida:** lista de aceptación aprobada, versión congelada, respaldo restaurable y plan de reversión antes de producción.

## 8. Refinamiento visual y lanzamiento

- Después de estabilizar el flujo funcional, ajustar identidad, jerarquía visual, accesibilidad y responsive con usuarios reales.
- Desplegar inicialmente a un entorno de ensayo; revisar telemetría y recuperación antes del evento productivo.
- **Salida:** publicación controlada únicamente después de la aprobación funcional y operativa.
