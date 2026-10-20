# AUDITORÍA INTEGRAL — CALIRADIOSALSA APP DE CALIFICACIONES

**Fecha:** 2026-10-17
**Rol:** REVIEWER — solo lectura, ningún archivo modificado
**Baseline:** `4122f97` (`main`, 0 ahead / 0 behind de `origin/main`)
**Método:** inspección mecánica propia (git, tests, lint, build, deps, auditoría) + 4 auditores independientes con contexto fresco. Tres de ellos con instrucción explícita de **refutar** mis hipótesis.

---

## 1. Executive Summary

**Cuatro bloqueadores impiden usar el sistema. Ninguno requiere hardware.**

**P0-1 — No se puede registrar ni una calificación.** `assignedJudgeIds` se lee en ~35 sitios del código de producción y **se escribe en ninguno**. `server.ts:582-587` rechaza con 400 toda nota sin panel. `server_db.json` tiene **25 modalidades y 0 con panel**. No hay campo en ningún panel de administración. Los tests siembran el panel en sus fixtures, y por eso 275/275 pasan.

**P0-2 — `npm start` arranca en modo desarrollo.** Es idéntico a `npm run dev`. Verificado por HTTP: `admin/admin` → **200**. Siembra 12 cuentas con contraseña conocida, quita `Secure` a la cookie, monta Vite dev en `0.0.0.0` (expone HMR y código fuente), y **nunca sirve `dist/`** — la PWA no llega al cliente.

**P0-3 — Cualquier juez puede escribir una nota arbitraria.** `criteriaScores` no se valida ni por tipo ni por rango. Medido: `{"c":"99999"}` → **200 con `finalScore: 99999`**. Un string defeat la guarda porque `0 + "99999"` coacciona. `{}` fabrica `minScore`. `NaN < minScore` es `false`, así que toda la puerta se evade.

**P0-4 — Un restore resucita las 12 cuentas demo.** Sin `users` en el cuerpo → `initializeUsers(false)` → `admin/admin`, `superadmin/super`. Encadenado con P0-2, da una puerta trasera persistente y sin auditar.

**Los cuatro son el mismo patrón:** una protección escrita y probada, **sin ninguna ruta que la active**. Y la suite verde no vio ninguno, porque los tests construyen a mano el estado que la aplicación no sabe construir.

---

## 2. Git State

| | |
|---|---|
| Rama | `main` |
| HEAD | `4122f97818ec2b20ef810cf4387a0148ab99cb41` |
| origin/main | Idéntico — **0 ahead, 0 behind** |
| Modificados (tracked) | 21 ficheros, **+6970 / −617** |
| Nuevos sin trackear | 15 entradas |
| Eliminados / staged | 0 / 0 |

**Riesgo de pérdida: ALTO.** 36 entradas sin commitear y `HEAD == origin/main`. Un `git checkout .` las destruye.

**`package-lock.json` está sin trackear** — el build no es reproducible desde el repo, pese a que `AGENTS.md` declara npm + lockfile como ruta oficial.

`.gitignore` modificado para añadir `node_modules/`, `dist/`, `server_db.json`. Apropiado.

Ficheros generados accidentales: **ninguno**.

`server_db.json`: ignorado, no tracked, sin cambios desde el 15/10.

---

## 3. Architecture

| Capa | Estado |
|---|---|
| Frontend (React 19 + Vite 8, 13 componentes) | IMPLEMENTADO |
| Backend (Express, 32 rutas) | IMPLEMENTADO |
| Persistencia | IMPLEMENTADO (JSON atómico); SQLite es adaptador **inactivo** |
| Autenticación | IMPLEMENTADO |
| RBAC (judge/admin/superadmin) | IMPLEMENTADO — **sin escalación vertical** |
| Scoring | PARCIAL — fórmula duplicada en 5 sitios |
| Entidad `Round` | **NO IMPLEMENTADO** — clave calculada `catId_modId` |
| `Rubric` versionada | **NO IMPLEMENTADO** — solo en tipos, sin consumidores |
| Panel de jueces por ronda | **NO IMPLEMENTADO — BLOQUEADOR** |
| Quórum / cobertura | **NO IMPLEMENTADO** — `evaluateRoundQuorum` completa, probada, **cero llamadas** |
| Apertura/cierre de rondas | **NO IMPLEMENTADO** |
| Auditoría | IMPLEMENTADO en servidor; **sin UI**; incompletísima |
| Idempotencia | IMPLEMENTADO |
| Concurrencia | IMPLEMENTADO |
| Offline | IMPLEMENTADO — **real, no simulación** |
| PWA | PARCIAL — update strategy rota |
| Import/Export | PARCIAL — mapeo de columnas roto |

**Source of Truth: `server_db.json`.** SQLite está inactivo por cuatro pruebas independientes: `startServer()` sin argumentos → `createApp({})` → `JsonStateStore` por omisión → cero `new SqliteStateStore` fuera de tests → no hay CLI ni `.sqlite`.

---

## 4. Roadmap Compliance

| Fase | Requisito | Realidad |
|---|---|---|
| Etapa 4 | Panel de jueces por ronda | **NO IMPLEMENTADO** |
| Etapa 4 | Quórum contra panel | **NO IMPLEMENTADO** |
| Etapa 5 | Apertura/cierre de rondas | **NO IMPLEMENTADO** |
| Etapa 5 | Rúbricas versionadas | **NO IMPLEMENTADO** |
| Etapa 6 | PWA installable | PARCIAL — botón oculto bajo `xl` |
| Etapa 7 | Verificación | INCOMPLETA |

`PROJECT_CONTEXT.md:626-631` declara el cálculo final y el podio *"estrictamente bloqueados"* hasta definir panel y quórum. **Esa sigue siendo la regla oficial**, y el código la asume en silencio.

---

## 5. Domain & Business Logic

Dos modelos de dominio en paralelo, sin reconciliar: `src/types/scoring.ts` (vivo) y `src/types/domain.ts` (declarado, **cero consumidores**).

`Round`, `Rubric`, `RubricCriterion`, `Subcategory`, `PenaltyRecord`, `RoundResult` existen **solo como tipos**.

**En vivo:** `Criterion` es una lista plana **global sin peso ni escala** (`scoring.ts:28-33`). Todos los criterios pesan igual por construcción. No hay rúbrica por ronda.

El código lo admite en `server.ts:744`:
```ts
// NO se rellena roundId: el modelo no tiene entidad Round en el estado
```

`roundKey` no es inyectivo y se parsea con `split('_')`. Un id con `_` desvía notificaciones.

---

## 6. Scoring

**El score final se calcula de cinco maneras distintas:**

| Sitio | Clamp mín | Clamp máx | `/10` |
|---|---|---|---|
| `PodiumView.tsx:169-179` | ✅ | ✅ `getEffectiveMaxScore` | no |
| `server.ts:1733-1742` | ✅ | ❌ **`10.0` fijo** | **sí** |
| `App.tsx:119-122` | ❌ | ❌ | **sí** |
| `SuperAdminPanel.tsx:380-384` | ✅ | ❌ **`10.0` fijo** | **sí** |
| `api.ts:811`, `ScoringSheet.tsx:331` | ✅ | ❌ | no |

Lo que ve el jurado, lo que graba el servidor como oficial y lo que alerta al admin **pueden dar tres números distintos del mismo estado**.

**Bien:** redondeo consistente, 2 decimales validados en penalizaciones, `detectTies` **centralizado**, orden descendente consistente, ausencia correctamente separada de penalización.

**`getEffectiveMaxScore` no aparece en ningún fichero de test.** Su hermano `getEffectiveMinScore` tiene cuatro. Por eso el techo `10.0` nunca se ejercita.

---

## 7. Penalties

**Jerarquía `modality → category → competition → 3.00`: IMPLEMENTADO** y centralizada (`scoring.ts:334-376`).

Correcto: default 3.00 · `0.00` distinguible de "no definido" (probado) · mínimo 0.30 · 2 decimales · validación en los tres endpoints.

**Dos vías la evaden:** `batch-import` y `restore` no validan nada. Un `maxPenalty: 0.15` explícitamente inválido entra en la jerarquía y el resolver **lo ignora silenciosamente**.

---

## 8. Authentication & Security

### Verificado correcto

Un auditor sondeó **los 27 endpoints con sesiones reales de los tres roles**. El resultado decisive:

> **No existe escalación de privilegios vertical.**

```
judge → /api/users, /api/admin/reset, /api/admin/restore    403 en todos
admin → /api/users, /api/admin/reset, /api/admin/restore    403 en todos
admin → DELETE /api/scores/:id                              403 (bien)
```

También: entropía de sesión 256 bits · **sin fijación de sesión** · logout invalida en servidor · **mensaje de login uniforme** (sin enumeración) · scrypt con salt aleatorio por usuario · `timingSafeCompare` constante · bootstrap **falla cerrado** y es **de un solo uso** · **`judgeId` derivado del servidor** · identidad de panel resuelta **desde el bailarín en el servidor** · **sin XSS** · **sin contaminación de prototipo** (verificado) · **sin CORS** · **sin path traversal** · cache de idempotencia **vinculado al usuario** · `POST /api/state` deshabilitado · `passwordHash` nunca en respuesta · `auditLog` append-only en flujos normales.

**El núcleo de autorización está bien construido.**

### P0-3 en detalle

```ts
// server.ts:658-662
const criteriaVals = Object.values(submission.criteriaScores || {});
const avg = criteriaVals.length > 0
  ? criteriaVals.reduce((a, b) => a + b, 0) / criteriaVals.length
  : submission.totalCriteria || minScore;
// server.ts:670 — única guarda
if (net < minScore) { /* rechaza */ }
```

`penalty` **sí** se valida a fondo (`Number.isFinite`, `< 0`, 2 decimales, `maxPenalty`). `criteriaScores` no recibe nada de eso.

### Otros hallazgos

| | Hallazgo |
|---|---|
| **P1-1** | **La corrección administrativa no audita nada**, pese a declarar que sí. Cero `appendAuditEntry` en 175 líneas. Su hermano `PUT /api/scores/:id` sí audita |
| **P1-2** | **El `auditLog` es forgeable**: el restore acepta el `auditLog` del archivo. Una entrada fabricada de 1999 quedó consultable |
| **P1-7** | **Sesiones no se invalidan al cambiar el rol.** Degradado conserva superadmin 24 h. `/api/auth/me` dice `judge`, la API autoriza `superadmin` — **la UI miente al operador** |
| **P1-8** | **Sin rate limit + `scryptSync` bloqueante.** 30 intentos fallidos = **1989 ms de bloqueo**. ~15 sockets concurrentes pegan el hilo Node **durante una ronda** |
| P1-11 | `GET /api/podium/vote` **sin comprobar panel** — un juez vota rondas ajenas |
| P1-12 | `POST /api/debate/messages`: cualquier rol, cualquier ronda, 2 MB, sin auditoría → **DoS de almacenamiento** |
| H3 | `BOOTSTRAP_SECRET` acepta **1 carácter** |
| H4 | **Stack traces con rutas absolutas** en cada 500 |
| H5 | **Cero cabeceras de seguridad.** Sin CSP, `nosniff`, HSTS |
| H6 | `PUT /api/users` sin unicidad → **shadowing**; sin allow-list de rol; **borrado por omisión**; sin auditoría |
| H8 | `initialPassword` sin `Cache-Control: no-store` (0 en el servidor). **No existe cambio de contraseña** |
| M1 | Solo **7 de ~28** clases de evento auditadas. Sin login fallido, cambio de rol, cuentas, cambio de reglas, voto |
| M10 | `PUT /api/competition` cambia reglas **sin auditoría**, alterando retroactivamente notas ya enviadas |

### Los dos patrones

> **`isProduction` sostiene nueve propiedades de seguridad** y **ninguna orden documentada lo activa**.

> **El rastro es tan fiable como su escritor menos auditado** — y ahora además es **forgable**.

---

## 9. Persistence

**Ruta JSON sólida:** `atomicWriteFileSync` con `fsync` de fichero **y** directorio; respaldo previo verificado por SHA-256; si falla, **aborta la escritura**. Toda corrupción se niega a arrancar.

| | Hallazgo |
|---|---|
| P1-3 | **Restore fallido reporta éxito.** `express.json({limit:'10mb'})` + `auditLog` sin podar → 413 → retorno silencioso → `alert('¡restaurada con éxito!')` |
| P0-4 | Restore sin `users` → `[]` en producción → **bloqueo total sin superadmin** |
| — | **Sin bloqueo entre procesos.** Cero `flock`/`O_EXCL`. Dos servidores: el último `persist()` borra el trabajo del otro, sin error ni log |
| — | `auditLog` y `processedOperations` **sin podar**; cada mutación reescribe el archivo entero con `fsync` en el event loop |
| — | SQLite: 5 defectos de pérdida silenciosa, **latentes**. Ver `AUDITORIA_SQLITE_2026-10-17.md` |

**Corrección a un informe previo:** un auditor refutó mi hallazgo de que `processed_operations` con tabla vacía perdía idempotencia. **Tenía razón** — la rama `else if` es código muerto. Retirado.

---

## 10. Concurrency

**Correcto:** revisión obsoleta rechazada **solo** ante corrección administrativa; escritura del mismo juez aceptada; `resolvesConflict` solo donde debe.

**Sin race intra-proceso**, y es estructural: **un solo `await` en todo `server.ts`**.

**P1-5 — La protección de ausencia es código muerto.** El cliente **nunca envía `expectedRevision`** en `markDancerAbsent` (`api.ts:1005`), así que `server.ts:996` nunca dispara. Y `markDancerAbsent` lanza `Error` genérico en vez de `ScoreConflictError` (`api.ts:1024`), así que el diálogo **nunca se abre**. Un juez puede **pisar una corrección administrativa**.

**Por qué la suite está verde:** `test/code_review_regressions.test.ts:198` construye a mano un `fetch` con `expectedRevision: 1` — una forma que el cliente real nunca produce.

---

## 11. Offline & Sync

**REAL IMPLEMENTATION.** IndexedDB con resolución en `tx.oncomplete`; encola **antes** de tocar estado local; rechaza si el store no es durable; FIFO por `createdAt`; filtra 409 con `isRejectedByConcurrency`; descarte en dos pasos inseparables.

**SIMULATION:** concurrencia en un solo host.
**NOT VERIFIED:** comportamiento con el servidor caído.

---

## 12. PWA

**SOFTWARE VERIFIED:** manifest completo · **los 6 iconos existen** · precache de 17 entradas · SW solo en build.

| | Hallazgo |
|---|---|
| — | **`navigateFallbackDenylist` no protege `/api/*`.** Solo suprime el fallback de navegación; no gobierna `runtimeCaching`. La garantía real es la *ausencia* de regla. Una futura regla para `/api/state` **no fallaría nada** |
| — | **`autoUpdate` no entrega el bundle nuevo.** `registerSW.js` no tiene listener de `controllerchange` ni `reload()`. El SW toma control pero sigue el bundle viejo |
| — | **Botón de instalar inalcanzable en móvil y tableta.** `Header.tsx:175` lo envuelve en `hidden xl:flex`. Por debajo de 1280 px no se renderiza jamás |
| — | Presets de puntuación `h-6` (24 px) y steppers `h-7` (28 px) — bajo el mínimo de 44 px |

---

## 13. UI/UX

| | Hallazgo |
|---|---|
| **P1-9** | **"Forzar Calificación Válida" puntúa al participante equivocado.** `requestChangeDancer` fija el alert con el bailarín nuevo; el modal envía `currentDancer`. **Un juez sobrescribe la nota de A con lo que pretendía para G** |
| **P1-10** | **Una resolución de empate rechazada se anuncia como registrada** a todo el panel. No existe en `tieResolutions` |
| — | **Presets de penalización de salsa hardcodeados** (`ScoringSheet.tsx:1325`): `-0.3 (Tiempo leve)`, *"Falta al código de vestuario"*. `AGENTS.md` lo prohíbe explícitamente. **Es lo que los jueces realmente eligen** |
| — | **8 modales sin Escape, sin backdrop, sin trampa de foco** |
| — | **Sin error boundary** → un throw en render deja la pantalla en blanco |
| — | El log de penalizaciones dice ser inmutable y se deriva del array mutable |
| — | `GET /api/audit` **sin UI** |
| — | Dos números de progreso contradictorios en la pantalla del juez |
| — | Exportación a Excel muerta (solo admins la ven, pero `ScoringSheet` es solo de jueces) |

---

## 14. Import/Export

**P1-4 — La plantilla oficial produce dorsales erróneos** (`importer.ts:87`). El regex `/dorsal|numero|num|orden|no|id|bib/` no está anclado, y `no` casa dentro de `"nombre"`.

Trazado sobre los headers de la propia plantilla:

| Header | Casa primero en | Efecto |
|---|---|---|
| `Nombre del Artista / Grupo` | **bib** (`no` de *nombre*) | name branch saltado |
| `Modalidad` | **bib** (`id` en índice 5) | **`bibKey = 'Modalidad'`** |

**Admin descarga la plantilla, la sube sin cambios, y cada participante recibe `bibNumber = "Solista Femenino"`** en vez de `"101"`. La vista previa lo muestra así y **el botón de confirmar está habilitado**. El dorsal es la clave impresa en la hoja del juez.

Además: sin detección de duplicados · sin reporte de filas inválidas (se descartan en silencio) · `.docx` evita el tope de 25 MB · `batch-import` no valida nada en servidor · exportaciones **no auditadas**.

---

## 15. Audit Trail

**Append-only confirmado** en flujos normales: cero `PUT`/`DELETE`. Admin-only. El restore preserva el historial.

**Pero:** la corrección administrativa **no audita** (P1-1) · solo 7 de ~28 clases de evento (M1) · **`auditLog` forgeable** vía restore (P1-2) · sin UI para `GET /api/audit` · exportaciones no auditadas.

**El acta oficial no puede reconstruirse desde el log, y además puede falsificarse.**

---

## 16. Automated Tests

| Comando | Resultado |
|---|---|
| `npm run lint` | **exit 0**, 0 errores |
| `npm test` | **275/275**, 50 suites, 0 skipped |
| `npm run build` | **exit 0**; PWA 17 entradas; aviso de chunk >500 kB |
| `npm run test:all` | ⚠️ **INTERMITENTE — falló 2 de 5 ejecuciones** |

El fallo es el test de navegador bajo carga paralela con las otras 50 suites. **No** es colisión de puertos (los tests usan `listen(0)`) sino contención con Chromium.

`PREPRODUCTION_AUDIT.md` declara "FAILED: 0".

Las cifras del documento (51 suites / 276 tests) **son correctas** con `test:all`.

---

## 17. Test Coverage Gaps

| Sin cobertura | Por qué importa |
|---|---|
| **Ningún componente de UI** (0 de 13) | Sin jsdom ni testing-library. **P1-4, P1-9, P1-10 y los fallos de escritura son invisibles a CI** |
| `getEffectiveMaxScore` | Su hermano `getEffectiveMinScore` tiene 4. Por eso el techo `10.0` nunca falla |
| `POST /api/scores` con criterio fuera de rango | **Por eso P0-3 pasa** |
| Camino de arranque de producción | Solo se prueba `createApp`, nunca `startServer`. **Por eso P0-2 pasa** |
| Asignación de panel de jueces | Los tests la siembran. **Por eso P0-1 pasa** |
| Reglas de caché del PWA | Por eso el denylist inerte sobrevive |
| `src/utils/importer.ts` completo | 0 tests. Por eso el mapeo roto sobrevive |
| `markDancerAbsent` a nivel de cliente | Solo el endpoint |

**Y dos tests verdes que ocultan defectos reales:** `code_review_regressions.test.ts:198` construye una petición que el cliente nunca produce.

---

## 18. Documentation Drift

| Afirmación | Realidad |
|---|---|
| `AGENTS.md:30` "el conteo omite 3 tablas" | **Falso.** Las 12 están, y lanza |
| `AGENTS.md:30` "blob único" | **Falso.** Filas + blob; filas ganan |
| `PREPRODUCTION_AUDIT` "Características Verificadas" (SQLite) | Ese camino pierde datos en silencio |
| `PREPRODUCTION_AUDIT` "FAILED: 0" | `test:all` falla el 40 % |
| `PREPRODUCTION_AUDIT` "nunca se exponen contraseñas" | `POST /api/users` sí devuelve `initialPassword` |
| `PREPRODUCTION_AUDIT` `database_restored` | Es `bundle_imported` |
| `PREPRODUCTION_AUDIT` id del manifest | El construido tiene `"id": "/"` |
| `PROJECT_CONTEXT.md:35` "el quórum se calcula" | **No implementado.** Función con cero llamadas |
| `docs/ROADMAP.md:489` | Token chino: `este adaptador负责 persistir` |

---

## 19. Dependencies & Build Health

- **`xlsx@0.18.5` — HIGH**: prototype pollution (CVSS 7.8) + ReDoS (7.5). **Sin parche.** Impacto acotado al navegador del admin (import dinámico), pero el input natural es un archivo recibido por correo.
- **`dotenv` declarado y nunca importado** — además impide fijar `NODE_ENV`.
- **`engines` no declarado**, pese a que SQLite exige Node 22.13+.
- **`mammoth` estático** en el módulo con `xlsx` deliberadamente perezoso — los jueces descargan el parser de Word sin necesitarlo.
- **`package-lock.json` sin trackear.**

---

## 20. Technical Debt

| Impacto | Hallazgo |
|---|---|
| Alto | Final score duplicado en 5 sitios |
| Alto | `auditLog` y `processedOperations` sin podar + reescritura síncrona total |
| Medio | Lista de 12 tablas escrita **3 veces** en `sqlitePersistence.ts` |
| Medio | `restoreDatabaseFromBackup` es **código muerto**; no hay endpoint de backup |
| Medio | `JsonStateStore.restoreBackup` rompe la identidad del objeto raíz (SQLite lo hace bien) |
| Bajo | `Date.now()` dos veces al crear categoría → modalidad huérfana posible |
| Bajo | Texto duplicado contradictorio en `AdminPanel.tsx:1063` |

---

## 21. Preproduction Readiness

### `NOT READY`

Cuatro bloqueadores de software, todos corregibles sin hardware.

### `PHYSICAL VALIDATION PENDING` — correctamente diferidos por el operador

| Ensayo | Riesgo de software asociado |
|---|---|
| Instalación PWA en iOS/Android | Bajo, pero el botón está oculto bajo `xl` |
| LAN Wi-Fi aislada | Bajo |
| Dirty shutdown en hardware | Medio — sin bloqueo entre procesos |
| Desalojo de almacenamiento móvil | Bajo |

Ninguno ha revelado un defecto. **La decisión de diferirlos es correcta y ninguno bloquea el uso.**

---

## 22. P0 — Blockers

### P0-1 · No se puede asignar un panel de jueces
`assignedJudgeIds`: ~35 lecturas, **cero escrituras**. `server.ts:582` rechaza toda nota. BD: 25 modalidades, 0 con panel.
**Arreglo:** campo en `AdminPanel`, cableado a `PUT /api/categories` (hoy solo valida `maxPenalty`).
**Test:** `test/judge_panel_assignment.test.ts`.

### P0-2 · `npm start` arranca en modo desarrollo
`admin/admin` → 200. 12 cuentas conocidas, sin `Secure`, Vite dev en `0.0.0.0`, stack traces, `dist/` nunca servido.
**Arreglo:** `"start": "NODE_ENV=production tsx server.ts"` **y** fallar al arrancar si `NODE_ENV !== 'production'` y existe `dist/`. La línea sola es insuficiente.
**Test:** `test/production_start_path.test.ts`.

### P0-3 · Cualquier juez puede escribir una nota arbitraria
`criteriaScores` sin validar. `{"c":"99999"}` → 200 con `finalScore: 99999`.
**Arreglo:** rechazar no-números y no-finitos; validar `minScore <= valor <= maxScore`; exigir que las claves sean un subconjunto no vacío de los criterios activos.
**Test:** extender `security_and_concurrency` con valores fuera de rango.

### P0-4 · Restore resucita las 12 cuentas demo
Sin `users` → `initializeUsers(false)` → cuentas conocidas.
**Arreglo:** rechazar restore sin `users`; añadir `ALLOW_DEMO_SEED` explícito; **rechazar un `auditLog` entrante**.
**Test:** `test/restore_credentials_regression.test.ts`.

---

## 23. P1 — Critical

| | Hallazgo | Archivo |
|---|---|---|
| P1-1 | **La corrección administrativa no audita nada** | `server.ts:2005-2180` |
| P1-2 | **El `auditLog` es forgeable** vía restore | `server.ts:2689-2700` |
| P1-3 | **Restore fallido reporta éxito** | `api.ts:1422` + `SuperAdminPanel.tsx:575` |
| P1-4 | **La plantilla oficial produce dorsales erróneos** | `importer.ts:87` |
| P1-5 | **La ausencia pisa correcciones administrativas** | `api.ts:1005`, `server.ts:996` |
| P1-6 | **`maxScore` sin validar + techo `10.0` fijo** | `server.ts:1735`, `:2189` |
| P1-7 | **Sesiones no se invalidan al cambiar el rol** | `auth.ts:159` |
| P1-8 | **Sin rate limit + `scryptSync` bloqueante** | `auth.ts:30`, `server.ts:377` |
| P1-9 | **"Forzar Calificación Válida" puntúa al equivocado** | `ScoringSheet.tsx:698→1445` |
| P1-10 | **Empate rechazado se anuncia como registrado** | `App.tsx:574`, `PodiumView.tsx:488` |
| P1-11 | **Voto de podio sin comprobar panel** | `server.ts:1543` |
| P1-12 | **Debates sin rol, tope ni auditoría** | `server.ts:1815` |

---

## 24. P2 — Important

`test:all` intermitente (40 %) · sin bloqueo entre procesos · `auditLog` sin podar · final score duplicado · `batch-import` no valida · sin duplicados en import · `.docx` evita el tope de 25 MB · 8 modales sin foco · botón PWA bajo `xl` · `autoUpdate` sin recarga · presets de salsa hardcodeados · `GET /api/audit` sin UI · `xlsx` con 2 vulnerabilidades HIGH · `package-lock.json` sin trackear · `dotenv` muerto · `AGENTS.md:30` con dos afirmaciones falsas · token corrupto en `ROADMAP.md:489` · sin cabeceras de seguridad · stack traces en 500 · sin cambio de contraseña · sin rate limit de bootstrap.

---

## 25. P3 — Improvements

Progreso contradictorio en pantalla del juez · texto duplicado en `AdminPanel` · `LoginModal` sin estado de carga y con `users[2]` posicional · exportación a Excel muerta · sin estados vacíos · `startServer` puede discrepar con `createApp` sobre `isProduction` · listón de reconocimiento del podio fijo en 10 · `isDemoAllowed()` es código muerto.

---

## 26. P4 — Future

Quórum nunca aplicado (`evaluateRoundQuorum` completa y probada, cero llamadas) · entidad `Round` inexistente · `Rubric` versionada solo en tipos · apertura/cierre de rondas · 5 defectos latentes de SQLite · `restoreDatabaseFromBackup` muerto · lista de 12 tablas triplicada · `roundKey.split('_')` no inyectivo · `mammoth` no perezoso · sin unicidad de nombre de usuario.

---

## 27. Recommended Next Actions

1. **P0-1** — campo de panel de jueces + `PUT /api/categories`. Sin esto no hay aplicación.
2. **P0-2** — `"start": "NODE_ENV=production tsx server.ts"` + fallo al arrancar en desarrollo.
3. **P0-3** — validar `criteriaScores` por tipo y rango en los tres endpoints.
4. **P0-4** — validar `users` y rechazar `auditLog` entrante en restore.
5. **P1-1** — `appendAuditEntry` en la corrección administrativa.
6. **P1-4** — anclar los regex del mapeo; test con la plantilla real.
7. **P1-5** — enviar `expectedRevision` en `mark_absent`; lanzar `ScoreConflictError`.
8. **P1-6** — validar `maxScore`; sustituir los 5 literales `10.0`.
9. **Tests de barrera** para cada P0/P1, para que no vuelvan a pasar inadvertidos.

---

## 28. Final Verdict

### `NOT READY`

Lo que más pesa no es el recuento de hallazgos. Es que **los cuatro bloqueadores son del mismo tipo**: una protección escrita y probada, **sin ninguna ruta que la active**.

El panel se lee en 35 sitios y no se escribe en ninguno. `NODE_ENV` sostiene nueve propiedades de seguridad y ningún script lo fija. La corrección administrativa declara auditarse y no llama al auditor. El `auditLog` se define append-only y el restore lo acepta desde fuera.

**Y la suite verde no vio ninguno**, no porque los tests sean malos, sino porque **construyen a mano el estado que la aplicación no sabe construir**. `AGENTS.md` lo escribió: *"seis defectos estaban cubiertos por pruebas verdes"*. Esta auditoría lo confirma cuatro veces más.

**Lo que sí está bien merece crédito:** el núcleo de autenticación y autorización resiste un sondeo de 27 endpoints con los tres roles y **no concede escalación vertical**. La identidad del juez se deriva del servidor. La cola offline es real y durable. La persistencia es atómica y verificada por hash. Las colecciones primarias de SQLite fallan cerradas. Hay gente que sabe lo que hace aquí.

**Los ensayos físicos están bien diferidos. Ninguno de los cuatro bloqueadores los necesita.**

---

## Confirmación de no-modificación

| | |
|---|---|
| Ficheros modificados / creados / eliminados | **0 / 0 / 0** |
| Commits · Push · Dependencias | **0 · 0 · 0** |
| Operaciones destructivas de git | **0** |
| `server_db.json` | **NO** — md5 `58b1f6b8cc459882e22ba7ea464794ec` |

Único efecto: `dist/` regenerado por `npm run build` (ignorado por git).

---

## Documentos relacionados

| Fichero | Contenido |
|---|---|
| `docs/AUDITORIA_SQLITE_2026-10-17.md` | 6 defectos de fidelidad de la capa SQLite (latentes) |
| `docs/AUDITORIA_PREPRODUCTION_2026-10-17.md` | Verificación del documento `PREPRODUCTION_AUDIT.md` |
| `docs/AUDITORIA_FINAL_2026-10-17.md` | Estado consolidado previo a esta auditoría |
| `docs/superpowers/plans/2026-10-17-sqlite-migration-risks.md` | Especificación TDD de la corrección de SQLite |