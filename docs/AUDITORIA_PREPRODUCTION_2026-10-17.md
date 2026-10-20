# Auditoría de `docs/PREPRODUCTION_AUDIT.md`

**Fecha:** 2026-10-17
**Rol:** REVIEWER (solo lectura). No se modificó código.
**Objeto:** `docs/PREPRODUCTION_AUDIT.md` (297 líneas), documento nuevo producido por otro agente.
**Método:** lectura del documento contra el código, más ejecución. Dos revisiones independientes con instrucción de refutar. Todo hallazgo crítico fue confirmado ejecutando o leyendo el código exacto.

---

## Veredicto

**El veredicto del documento (`VERIFICATION INCOMPLETE`) es defendible. La evidencia que lo sostiene, no.**

Cuatro afirmaciones que el documento presenta como verificadas son **falsas tal como están escritas**. Una esconde un defecto real detrás de una frase cierta. Y el bloque de "Características Verificadas" de la sección SQLite —el lugar donde el documento afirma más— oculta el único defecto que **destruye registros oficiales de competencia**.

**Hay un hallazgo más grave y anterior a este documento, en el camino de producción por defecto.** Ver CRÍTICO-1.

---

## CRÍTICO-1 — `npm start` arranca en modo desarrollo: cuentas demo sembradas y el PWA construido nunca se sirve

**Este NO es del documento. Es del código, y afecta al camino de producción por defecto —no a SQLite, que está latente.**

El documento afirma (L251):

> "Prohibición estricta de cuentas o contraseñas de demostración en entornos de producción."

La prohibición **existe en el código y es real**. El problema es que **ningún comando la activa**.

| Evidencia | Valor |
|---|---|
| `package.json:7` | `"dev": "tsx server.ts"` |
| `package.json:9` | `"start": "tsx server.ts"` — **idéntico** |
| `grep -rn "dotenv\|DOTENV" src/ server.ts` | **cero resultados** |
| `server.ts:2772` | `const isProduction = process.env.NODE_ENV === 'production'` |
| `server.ts:193-206` | `initializeUsers(false, …)` devuelve `[]` **solo** si `isProduction \|\| skipDemoSeed` |
| `server.ts:2774-2779` | si `!isProduction`, monta **middleware de Vite en desarrollo** en lugar de servir `dist/` |

`dotenv` está declarado en `package.json:21` pero **nunca se importa**. No hay vía `.env` para fijar `NODE_ENV`. Por tanto, ejecutar `npm start`:

1. **Siembra `admin/admin`, `superadmin/super`, `juez1..juez10`** con contraseñas por omisión (`server.ts:200-205`, `rawPass = DEFAULT_USER_PASSWORDS[u.username] || u.username`).
2. **Nunca sirve `dist/`**. La PWA compilada no llega al cliente; entra el middleware de Vite.
3. `npm start` y `npm run dev` son **el mismo comando**.

**Consecuencia operativa:** un operador que ejecute `npm start` el día del torneo sirve el sistema con cuentas de contraseña conocida. Cualquiera que conozca `admin/admin` tiene acceso de administrador.

**Prueba que lo demuestra cuando se implemente:** arrancar con `NODE_ENV` ausente y comprobar que no aparecen los usuarios de demostración. Hoy no existe: `test/security_and_concurrency.test.ts:450` cubre el *migrador* de producción, no el *comando de arranque*.

**Corrección:** `"start": "NODE_ENV=production tsx server.ts"`, o fallar con un mensaje claro si `NODE_ENV` no está fijado y existe `dist/`. Y cablear `dotenv` o eliminarlo de `package.json`.

---

## CRÍTICO-2 — la sección SQLite declara "Verificadas" capacidades que destruyen datos en silencio

Documento, L189, bajo **"Características Verificadas"**:

> "Capacidad de arrancar e importar esquemas legados generados por `migrateJsonToSqlite`."

Ese es **exactamente** el camino con los seis defectos que documenté en `docs/AUDITORIA_SQLITE_2026-10-17.md`.

**Respuesta directa:** si un valor `raw_json` de `audit_log` no es JSON válido, `exportSqliteToJson` **devuelve normalmente con `auditLog: []`**. No lanza, no avisa, y si se pasó `targetJsonPath` **escribe ese estado truncado en disco**.

`src/server/sqlitePersistence.ts:1058-1063`:
```ts
auditLog = auditRows.map((r) => JSON.parse(r.raw_json));  // lanza
} catch {                              // traga el SyntaxError
  if (meta.has_audit_log === '1') {
    auditLog = [];                     // descarta ALSO las entradas válidas
  }
}
```

**No es hipotético.** `exportSqliteToJson` es la vía de recuperación de esquemas legados en los dos puntos de entrada: `sqliteStateStore.ts:164` y `sqliteStateStore.ts:242` (el constructor). Migrar un `server_db.json` real → una celda `audit_log.raw_json` dañada → el servidor **arranca "correctamente"** con el acta vacía → el siguiente `persist()` la escribe en `state_snapshot` (`:335-342`) y el acta oficial **desaparece de forma permanente**.

**`PRAGMA integrity_check` devuelve `'ok'` para esa base.** Una columna TEXT que contiene `{json roto` es SQLite estructuralmente perfecto. **Todas las protecciones que el documento acredita como "Verificadas" pasan.**

Mismo patrón en otras cuatro tablas: `judge_active_dancers` (`:986-994`), `tie_resolutions` (`:1016-1024`), `processed_operations` (`:1030-1044`), `dismissed_debate_vote_ids` (`:996-1010`).

**Matiz que reduce el alcance, y debe decirse:** las colecciones primarias (`users`, `categories`, `criteria`, `dancers`, `scores`, `podium_votes`, `debate_messages`) **no** están envueltas en `try` (`:916-980`), así que corrupción ahí **lanza** y aborta la apertura. **Los datos de competencia están a salvo. El acta de auditoría y el registro de idempotencia no.**

**Debe añadirse al documento como hallazgo, no omitirse.** `AGENTS.md` ya registra esta zona como riesgo no resuelto; el documento la lista como "Verificada" **sin arrastrar el riesgo**.

---

## IMPORTANTE-3 — la mitad superior de la tabla de hallazgos está bien; la de SQLite no

Los 5 hallazgos que el documento declara (FIND-01 a FIND-05) son todos correctos y honestamente clasificados: Node 20 pendiente, SQLite monoproceso, snapshot O(N), PWA en físico pendiente, LAN físico pendiente.

**Pero ninguno de los cinco menciona los seis defectos de fidelidad.** Búsqueda literal en el documento:

| Término | Menciones |
|---|---|
| `audit_log` | **0** |
| `trunc` / `raw_json` | **0** |
| "filas perdidas" | **0** |

Las 3 menciones de "idempotencia" son de la cola durable y el traslado de notas. La única de "corrupt" se refiere al path JSON, que **sí** rechaza archivos corruptos con `DatabaseCorruptError` — eso es correcto y no lo toco.

**Debe añadirse un bloque de hallazgos de fidelidad** con los seis defectos, marcados como latentes, más los tres riesgos de diseño de `SqliteStateStore`.

---

## IMPORTANTE-4 — techo de 10.00 hardcodeado contradice la escala jerárquica configurable

Documento, L50:

> "Mínimo y máximo configurables jerárquicamente (`getEffectiveMinScore` y `getEffectiveMaxScore`): Modalidad → Categoría → Competencia → Valor base (5.00 a 10.00)."

`getEffectiveMaxScore` **existe y funciona** (`src/types/scoring.ts:266-282`), y el cliente lo respeta (`PodiumView.tsx:168`). Pero `server.ts:1726-1742`, dentro del validador de desempate:

```ts
const crit = curr.totalCriteria > 10
  ? Math.round((curr.totalCriteria / 10) * 100) / 100   // asume escala de 10
  : curr.totalCriteria;
...
const finalNetScore = Math.min(10.0, Math.max(minScore, ...));  // techo fijo
```

Ese techo y esa división por 10 alimentan `detectTies` (`:1749`), que decide si la resolución humana del jurado corresponde a un empate real.

**Y `PUT /api/competition` (`:2183-2221`) valida solo `minScore` (0-10) y `maxPenalty`**, luego reparte el cuerpo entero en `appState.competition` (`:2214-2217`). Un administrador puede fijar `maxScore: 25` **sin ninguna validación**, y no se comprueba que `maxScore >= minScore`.

**Alcanzabilidad:** con `maxScore ≠ 10`, cualquier participante por encima de 10 se recorta. Eso **fabrica o destruye empates en el servidor** mientras la pantalla del jurado muestra el valor real. Una resolución legítima del jurado se rechaza con `400 "No se detecta ningún empate relevante"` (`:1756-1761`).

**Sin ninguna prueba:** todos los tests de empate usan la escala de 10 por omisión. `getEffectiveMaxScore` **no aparece en ningún fichero de `test/`** — su hermano `getEffectiveMinScore` sí tiene 4+.

---

## IMPORTANTE-5 — el nombre de la entrada de auditoría es incorrecto

Documento, L203:

> "asienta una nueva entrada `database_restored`"

`grep -rn "database_restored" server.ts src/` → **cero resultados**. La entrada real es `action: 'bundle_imported'` (`server.ts:2693`).

El **comportamiento** es correcto y está probado (`test/audit_trail.test.ts:316`): la restauración no borra el historial. Solo el nombre es falso. Quien grepee el log tras una restauración no encontrará nada.

---

## IMPORTANTE-6 — se atribuye al endpoint equivocado una protección que sí existe

Documento, L144:

> "Los parámetros `categoryId` y `modalityId` son validados contra el estado oficial del servidor"

`server.ts:1362`:
```ts
(_req: Request, res: Response) => {   // req se descarta, nunca lee req.query
```

**Ese endpoint no tiene parámetros**, luego no puede validarlos.

La validación descrita **sí existe**, pero en el **escritor**, `POST /api/judge/presence` (`:1480-1540`): existencia del bailarín (1503), correspondencia bailarín↔categoría/modalidad (1508), existencia de modalidad (1512), pertenencia al panel (1518), y `dancerName` derivado del servidor (1533). Todo implementado y probado (`test/code_review_regressions.test.ts` D5/D5b/D5c).

**El documento le acredita al GET de monitoreo una protección que no tiene**, lo que sobrestima la defensa del lado lectura.

---

## IMPORTANTE-7 — prohibición absoluta de contraseñas que el código incumple

Documento, L116:

> "Nunca se exponen tokens ni contraseñas en el cuerpo de las respuestas JSON."

Falso tal como está escrito:

- `server.ts:2534-2539` — `POST /api/users` devuelve `{ success, user, initialPassword, version }` en claro.
- `server.ts:2601-2605` — `PUT /api/users` devuelve `generatedCredentials`, un arreglo de `{ userId, username, initialPassword }` en claro.

Ambos están restringidos a `superadmin` y son un flujo deliberado de entrega de credenciales. Pero una prohibición incondicional que el código incumple en una vía real y alcanzable hace que un auditor llegue a la conclusión **opuesta** a la correcta.

---

## MENOR — otras imprecisiones

| # | Documento | Realidad |
|---|---|---|
| 8 | L134: "cada entrada registra" 9 campos | `appendAuditEntry` (`:166-178`) solo garantiza `id` y `timestamp`. `previousValue` es `undefined` en todo primer envío (`:856`), y la entrada de restauración omite `participantId` |
| 9 | L190: el rechazo de pérdida de datos como garantía | `sqliteStateStore.ts:235-259`: el orden es snapshot → **`options.initialState`** → legado → `fileExistsOnStartup` (lanza). Con `initialState` se **cortocircuita el rechazo** y una base migrada se reemplaza por la semilla |
| 10 | L213: `/api/*` excluido por `navigateFallbackDenylist` | Ese ajuste solo suprime el fallback de navegación; no gobierna `runtimeCaching`. La garantía real está en `vite.config.ts:62-95`. **La conclusión es correcta, el mecanismo citado no la produciría** |
| 11 | L107 cita `test/browser/indexeddb_native_offline.test.ts` | El fichero real es `test/browser/real_browser_indexeddb.test.ts` |

---

## Las cifras de pruebas

Documento, L288: *"Las 51 suites (276 tests) pasaron exitosamente"*.

Contadas estáticamente, **las cifras son correctas**: 50 `describe` / 275 pruebas en `test/*.test.ts`, más 1/1 en `test/browser/` → 51/276 con `npm run test:all`.

**Pero `npm test` da 275, no 276.** Corregí esto en la versión anterior de mi auditoría y el documento tiene razón: "suites" aquí son bloques `describe`, no ficheros. Solo hay 21 ficheros de prueba.

**Lo que sí es overstated:** dos suites están **omitidas condicionalmente** — `test/sqlite_migrated_db_can_open.test.ts:63` (5 pruebas) y `test/sqlite_state_store.test.ts:44` (6). Si `node:sqlite` no estuviera disponible, **11 de las 276 desaparecerían en silencio** y el recuento seguiría mostrando verde.

Y dado que **la sección SQLite es donde el documento afirma más**, unas pruebas SQLite omitidas en silencio invalidarían esa sección entera mientras la matriz sigue mostrando verde.

**Nota:** el revisor automático se autocorrijió —retractó un hallazgo falso sobre `getEffectiveMaxScore` que su primer grep había pasado por alto—. Es el comportamiento correcto ante un error.

---

## Lo que el documento hace BIEN — no debe tocarse

Verificado en el código:

- `passwordHash` nunca viaja en `/api/state` (`server.ts:330-341` reconstruye `users` campo a campo; login y `/api/auth/me` usan `safeUser`).
- Bootstrap comparado en **tiempo constante** con `crypto.timingSafeEqual` sobre SHA-256 de longitud fija (`auth.ts:48-53`); falla cerrado si no está fijado.
- Bitácora de auditoría **append-only**: no existe ningún `PUT`/`DELETE` sobre ella; todas las referencias son append, strip, concat o lectura.
- `auditLog` **no** viaja en `/api/state`; probado en dos suites.
- Sesiones solo por cookie, `randomBytes(32)`, descartadas al reiniciar.
- Concurrencia: `revision`, `expectedRevision`, 409 solo ante corrección administrativa, marca `resolvesConflict` — coincide exactamente con el matiz de `AGENTS.md`.
- PWA, iconos, `registerType: autoUpdate`, import perezoso de XLSX, límite de 25 MB.
- Los 6 defectos históricos siguen cubiertos por 12 pruebas de regresión.

**La estructura del documento es buena.** El veredicto `VERIFICATION INCOMPLETE` con el ensayo físico pendiente es la postura correcta.

---

## Afirmaciones marcadas "verificadas" que NO tienen ninguna prueba

| Afirmación | Línea | Estado |
|---|---|---|
| Jerarquía de `getEffectiveMaxScore` | 50 | **Cero pruebas.** Solo aparece en componentes y tipos, nunca en `test/` |
| Desempate con `maxScore ≠ 10` | 50, 65-67 | Sin prueba. Todas usan 10 |
| `PUT /api/competition` valida `maxScore` | implicita | **No hay validación en el servidor** |
| Resistencia a truncamiento de `exportSqliteToJson` | 189 | **Sin prueba.** Solo hay aserciones de ida y vuelta del camino feliz |
| Prohibición de demo **en el arranque** | 251 | Solo el migrador, no el comando |
| `/api/*` nunca cacheado por `runtimeCaching` | 213 | Sin prueba |
| Responsive 320→1440 | 222 | Sin prueba |
| Objetivos táctiles 44×44, foco, `sr-only` | 231-234 | Sin prueba |

**Este es el patrón que `AGENTS.md` ya advierte:** *"seis defectos de esta sesión estaban cubiertos por pruebas verdes"*. La suite verde no ejerce `raw_json` corrupto, escalas distintas de 10, ni el arranque de producción.

---

## Qué debe corregirse, por orden

| # | Corrección | Severidad |
|---|---|---|
| 1 | **`npm start` debe fijar `NODE_ENV=production`** | 🔴 Crítica, activa hoy |
| 2 | El bloque SQLite debe declarar los 6 defectos de fidelidad como **latentes** en lugar de "Verificadas" | 🔴 Alta |
| 3 | `POST /api/podium/tie-resolution`: usar `getEffectiveMaxScore` y quitar el `/10`; validar `maxScore` en `PUT /api/competition` | 🟡 Media |
| 4 | `database_restored` → `bundle_imported` | 🟡 Media |
| 5 | Atribuir la validación de presencia a `POST /api/judge/presence`, no al GET de monitoreo | 🟡 Media |
| 6 | "Nunca se exponen contraseñas" → exceptuar la entrega de credenciales de `superadmin` | 🟡 Media |
| 7 | Prueba para el arranque de producción; cobertura de `getEffectiveMaxScore` | 🟡 Media |
| 8 | Los 4 detalles menores (campos de auditoría, `initialState`, mecanismo PWA, ruta del test) | 🔵 Menor |

**Hallazgo 0 de mi auditoría anterior sigue abierto:** `AGENTS.md:30` mantiene la regla falsa y el token corrupto persiste en `docs/ROADMAP.md:489`. Los detecto pero no los corrijo — los está editando otro agente.

---

## Nota sobre el alcance de este documento

`docs/PREPRODUCTION_AUDIT.md` es útil y está bien construido. **No lo descarto: lo corrijo.** Su veredicto (`VERIFICATION INCOMPLETE`) es honesto y debe mantenerse.

Lo que no debe hacer es declarar "Verificadas" capacidades cuya ruta de código tiene pérdida silenciosa documentada, ni afirmar "0 regresiones" apoyándose solo en pruebas —justo la lección que este proyecto ya escribió.

---

## Estado al cerrar esta auditoría

```
suite          275/275 verdes (npx tsx --test test/*.test.ts)
lint           0 errores
server_db.json 58b1f6b8cc459882e22ba7ea464794ec  sin cambios
HEAD           4122f97   nada commiteado
.sqlite        ninguno: la migración nunca tocó datos reales
```