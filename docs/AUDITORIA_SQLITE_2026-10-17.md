# Auditoría: capa de persistencia SQLite

**Fecha:** 2026-10-17
**Rol:** REVIEWER (solo lectura). No se modificó código.
**Alcance:** `src/server/sqlitePersistence.ts`, `src/server/sqliteStateStore.ts`, `test/sqlite*.test.ts`, `server.ts` (regiones citadas), `AGENTS.md`, `docs/ROADMAP.md`.
**Método:** lectura del código más ejecución de sondas sobre bases migradas en directorios temporales. Cuatro revisiones independientes con contexto fresco, Bottomas a refutar, no a confirmar. Ninguna afirmación de este informe se sostiene solo en una lectura.

---

## Titular: hoy no se está perdiendo ningún dato

**Ninguno de los defectos de código de este informe está activo.** Son **latentes**: viven en el adaptador SQLite, que nunca se instancia en producción.

- `createApp` construye `JsonStateStore` por defecto (`server.ts:305-311`); el store SQLite solo se inyecta si el llamador pasa `options.store` (`:303-304`).
- Los únicos `new SqliteStateStore(...)` del repositorio están en `test/sqlite_state_store.test.ts` y `test/sqlite_migrated_db_can_open.test.ts`.
- `package.json` arranca `tsx server.ts`, que nunca inyecta el store.
- **No existe ningún `.sqlite`** en el repositorio. La migración nunca se ejecutó sobre datos reales.
- `server_db.json` sigue siendo la fuente de verdad, con md5 `58b1f6b8cc459882e22ba7ea464794ec` sin cambios.

**El único daño activo es documental** (Hallazgo 0) y puede provocar daño en el código por medio de un agente que obedezca una regla falsa.

Esto no significa que seanben Turnos. Significa que el orden correcto es: corregir la documentación **primero**, y las demás correcciones cuando SQLite se acerque a activarse.

---

## Hallazgo 0 — ACTIVO — una regla falsa en `AGENTS.md` invita a romper código que funciona

**Archivos:** `AGENTS.md:30`, `docs/ROADMAP.md:526-527`

`AGENTS.md:30` dice, textualmente:

> "Antes de ejecutar `migrateJsonToSqlite` sobre datos reales, resuelve sus 3 riesgos conocidos: `processedOperations` se guarda como blob único en `_metadata`; **la verificación de conteo omite `judge_active_dancers`, `dismissed_debate_vote_ids` y `tie_resolutions`**; y `exportSqliteToJson` reconstruye con `.map()` directos sin diagnóstico."

**Dos de las tres afirmaciones son falsas.**

| Afirmación | Realidad verificada |
|---|---|
| el conteo omite esas 3 tablas | **Falso.** Las doce están en `expectedCounts` (`sqlitePersistence.ts:755-776`) y el bucle de discrepancias **lanza** sobre ellas (`:778-784`) |
| `processedOperations` se guarda como blob único | **Falso.** Se escribe **en los dos sitios**: filas en `:656` y blob en `:409`. Las filas_gain |
| falta diagnóstico en `exportSqliteToJson` | **Cierto**, y la severidad es mayor de lo que dice (Hallazgos 1–4) |

**Por qué es peligroso.** `AGENTS.md` es lo primero que lee cualquier agente. Una regla que dice "la verificación omite tres tablas" invita a **borrar tres tablas que funcionan bien**, introduciendo un defecto que hoy no existe. La propia `AGENTS.md` exige *"antes de dar por buena una corrección, verifica que corre sobre el código vigente"* — y esta nota invitaba a cambiar algo sin verificarlo.

**Qué debe corregirse.** Sustituir la regla por los cuatro hechos verificados, y dejar constancia de que la afirmación anterior era errónea y por qué se creyó (se escribió antes de que `migrateJsonToSqlite` cubriera esas tablas).

**No lo he corregido yo:** `AGENTS.md` estaba siendo editado mientras terminaba esta auditoría. Lo dejo señalado.

### Hallazgo 0b — cosmético, mismo origen

`docs/ROADMAP.md:489` contiene texto mezclado chino/español: `este adaptador负责 persistir esa referencia mutable`. Debe quedar `este adaptador se encarga de persistir esa referencia mutable`.

---

## Hallazgos de código (latentes)

Todos están en `exportSqliteToJson`, que **no es una utilidad de exportación: es el camino de arranque** (`sqliteStateStore.ts:242`). El `persist()` siguiente escribe esa lectura en `state_snapshot` (`:335-342`), y desde entonces el snapshot manda siempre (`:875-895`). Sin copia en el log, sin error y sin aviso.

**Asimetría central.** Las colecciones que **sí lanzan** están *accidentalmente* protegidas: el primer `persist()` de una base preexistente dispara `createBackup()` (`:319-320`), que revalida y vuelve a lanzar, así que el `persist()` aborta en el `catch` (`:348`) sin escribir. Las que **tragan** el error no tienen esa protección: la misma validación devuelve "todo bien" sobre datos truncados. **La asimetría protege el caso visible y expone el invisible.**

### Hallazgo 1 — pérdida silenciosa y total de la bitácora de auditoría

`audit_log` usa `.map(JSON.parse)` (`:1058`) con `catch` en `:1060-1064`. **Una sola fila corrupta de tres → `auditLog: []`.**

La fila buena **también se pierde**: `.map()` es todo o nada. Medido:

```
auditLog con 2 entradas, 1 corrupta  ->  []
```

Viola la garantía de append-only de `AGENTS.md`. Sin copia en el log, sin error, sin aviso, y el siguiente `persist()` lo vuelve canónico.

**Qué debe corregirse:** parseo estricto por fila que lance nombrando tabla y fila. Requiere **añadir `id` al SELECT** (`:1053` y `:1055` hoy solo traen `raw_json`).

### Hallazgo 2 — pérdida silenciosa de idempotencia (el más grave)

`sqlitePersistence.ts:1032`:

```ts
if (opRows.length > 0 || meta.has_processed_operations === '1') { ...desde filas... }
else if (meta.processed_operations) { ...blob... }
```

Con la tabla **vacía** y el flag activo, el `||` se cumple **con cero filas** → reconstruye `{}` → **nunca llega al blob**. Medido:

| Escenario | Operaciones |
|---|---|
| Intacto | 2 ✓ |
| Una fila corrupta | 2 ✓ (el `catch` sí llega al blob) |
| **Tabla vacía + flag activo** | **0 — perdidas en silencio** |
| Tabla vacía + flag borrado | 2 ✓ |

El rescate funciona cuando la tabla está **corrupta** y falla cuando está **vacía** — que es justo lo que hace un `DELETE FROM processed_operations` o una restauración parcial.

**Impacto:** `processedOperations` es lo que impide que **un juez que reintenta reaplique una nota ya guardada**. Perderlo en silencio es exactamente el fallo que todo el sistema de idempotencia existe para evitar.

**Qué debe corregirse:** consultar el blob cuando las filas falten, no solo cuando `.map()` lance.

### Hallazgo 3 — usuario fantasma en la colección de usuarios

`users` tiene la guarda `if (u.raw_json)` (`:917`), que trata **`''` y `'null'`** como si fueran "sin datos" y reconstruye desde columnas que el SELECT principal (`:908`) ni pide.

Medido:
- `raw_json = ''` → un usuario **`{}`** con todos los campos `undefined`, sin error
- `raw_json = 'null'` → un **`null`** dentro del arreglo ( `'null'` es texto *truthy*, así que `JSON.parse` no lanza)

**Qué debe corregirse:** distinguir tres casos — `NULL`/`undefined` (reconstruir desde columnas: legítimo en esquema viejo), `''` (lanzar), texto no vacío cuyo resultado no sea objeto (lanzar).

### Hallazgo 4 — truncamiento silencioso en presencia y empates

`judge_active_dancers` (`:986-994`) y `tie_resolutions` (`:1016-1024`) usan `catch {}`. Sin `ORDER BY`, acumulan antes de parsear la siguiente fila: si la corrupta se itera primero, `{}`; si no, un objeto **parcial**. Nunca avisan.

**Qué debe corregirse:** parseo estricto nombrando `judge_id` e `id`, ya disponibles en los SELECT (`:987`, `:1017`).

---

## Hallazgo 5 — el verificador no verifica

`verifySqliteDatabase` (`:819-859`) deriva `ok` **solo** de `PRAGMA integrity_check` (`:852`). Los conteos por tabla los **reporta** pero no los compara con nada, y **nunca lee `_metadata`**.

Medido: borré una fila de `tie_resolutions` y una de `dismissed_debate_vote_ids`; respondió **`ok: true`**.

`PRAGMA integrity_check` es una comprobación de páginas B-tree. Devuelve `'ok'` sobre una base a la que se le ejecutó `DELETE FROM audit_log`. Es decir: **el instrumento que un operador usaría para preguntar "¿está bien mi base?" no puede ver la pérdida de datos.**

**Qué debe corregirse:**
1. Durante la migración, escribir `expected_<table>` en `_metadata`. Es lo que distingue "vacía porque no había" de "vacía porque se perdió".
2. `verifySqliteDatabase` compara `COUNT(*)` contra ese valor. Tolera que `_metadata` no exista.
3. Una comprobación aparte que compare el JSON de origen contra la base, porque **`verifySqliteDatabase` seguirá ciega en toda base migrada antes de este cambio** —incluidas precisamente las que esta tarea protegería—.

**Trampa a evitar:** los flags `has_*` **no** sirven para esto. Se escriben cuando la propiedad **está presente** (`{} !== undefined`), no cuando tiene contenido. Medido sobre una base válida con colecciones vacías: los cinco flags activos, las cinco tablas con **0 filas**, `verifySqliteDatabase` dice `ok = true`. Cualquier regla del tipo "con flag, exigir ≥1 fila" declararía rota una base perfectamente válida y rompería `test/sqlite_migrated_db_can_open.test.ts:86`.

---

## Hallazgo 6 — metadatos muertos y una tabla escrita tres veces

- `has_competition` (`:406`), `source_hash` (`:403`) y `migrated_at` (`:402`) se escriben y **nunca se leen**. `source_hash` es un SHA-256 del JSON original: **nada comprueba jamás que una base derive de un JSON dado**.
- La lista de 12 tablas está escrita **tres veces** en el mismo archivo: `:736-749`, `:829-842` y `:755-776` (`expectedCounts`, la que realmente se ejecuta). Añadir una tabla deja al menos una copia desincronizada, sin error de compilación ni prueba que falle.

---

## Qué está bien — para no generar alarma falsa

- **La precedencia `state_snapshot` sobre las tablas legacy es explícita, documentada y correcta** (`:872-895`, `sqliteStateStore.ts:235-243`). Ninguna ruta lee ambas a la vez.
- **La atomicidad, el manejo de WAL, el rollback en memoria y la validación de respaldos son sólidos** (`sqliteStateStore.ts:314-405`).
- **Los 14 campos de `ServerDatabaseState` sobreviven el viaje de ida y vuelta.** Ninguno se descarta estructuralmente.
- **La ruta JSON no tiene duplicación alguna**: `server_db.json` es fuente única, y `loadDatabaseState` se niega a arrancar ante un archivo no reconocido antes de inventar datos (`persistence.ts:198-250`).
- **La migración valida la entrada**: rechaza calificaciones incompletas, entradas de auditoría sin campos obligatorios y operaciones mal formadas.
- **La ruta del snapshot canónico ya es estricta**: `JSON.parse(state_json)` en `:886` no está protegido y lanza. La ruta legacy es la permisiva, veinte líneas más abajo, en la misma función. Arreglarla la alinea con una política que **ya existe**, no inventa una nueva.

---

## Riesgos documentados y NO corregidos (decisión consciente)

No los arreglo: son de diseño, y el store nunca se instancia en producción.

| Riesgo | Dónde | Por qué se deja |
|---|---|---|
| Reversión silenciosa al estado de migración si se pierde la fila de `state_snapshot` | `sqliteStateStore.ts:241-243` | Exige decidir qué es canónico. Diseño, no fidelidad |
| `initialState` gana sobre los datos migrados | `sqliteStateStore.ts:238-243` | Trampa de precedencia, no defecto de datos |
| `competition` con defaults divergentes entre motores | `server.ts:268-271` pone `{minScore:5, maxScore:10}`; `sqliteStateStore.ts:44-60` no pone ninguno y `defaultStateMigrator` (`:62-67`) es un pass-through | Requiere tocar `server.ts` |
| Las tablas legacy quedan congeladas en el instante de la migración, para siempre | `sqliteStateStore.ts:335-342` solo escribe `state_snapshot` | Es el diseño documentado. Consecuencia: el único verificador lee siempre el lado congelado |

---

## Un punto que NO es un defecto: la presencia no se persiste

`POST /api/judge/presence` (`server.ts:1528-1538`) muta `judgeActiveDancers` y responde **sin `persistState()`**. La lista de llamadas salta de `:1336` a `:1580`.

Lo revisé porque parecía un bug y **es intencional**, con prueba:

```ts
// test/judge_alignment_monitoring.test.ts:230
it('7. La presencia no se escribe en disco en cada latido', ...)
  // 5 latidos; el hash del archivo antes y después DEBE ser idéntico
```

La presencia es efímera por diseño: la ventana de 30 s (`JUDGE_ACTIVE_WINDOW_SECONDS = 30`, `server.ts:111`) ya filtra la obsoleta (`:1386`). **Persistirla rompería esa prueba.**

Lo que sí queda es una inconsistencia de modelo, no un defecto: `judgeActiveDancers` se declara parte de `ServerDatabaseState`, tiene tabla propia, y entra en el conteo de 12 tablas — **una tabla que en producción nunca recibe una sola fila**. Merece una decisión de diseño futura, no un cambio silencioso.

---

## Especificación de la corrección

`docs/superpowers/plans/2026-10-17-sqlite-migration-risks.md` contiene el plan TDD completo, en tres tareas, con fixture literal verificado y 11 + 6 + 2 casos de prueba.

Orden recomendado:

| Tarea | Corrige | Riesgo |
|---|---|---|
| **0** | `AGENTS.md:30`, `ROADMAP.md:526-527`, `ROADMAP.md:489` | **Activo** |
| **1** | Parseo estricto (Hallazgos 1–4) | Latente |
| **2** | Verificador real (Hallazgo 5) | Latente |

**Antes de migrar datos reales** hacen falta tres cosas que este plan no da:

1. **Un ensayo** sobre una **copia verificada** de `server_db.json`, con la Tarea 1 aplicada, seguido de la comprobación de fidelidad —y además **abrir esa copia con `SqliteStateStore`**, porque comparar conteos de filas **no** ejercita la ruta estricta que importa.
2. **Decidir el canónico** entre `state_snapshot` y las tablas.
3. **Un criterio explícito de activación**, escrito antes de activar.

---

## Verificación del estado al cerrar esta auditoría

```
suite          275/275 verdes
lint           0 errores
build          OK
server_db.json 58b1f6b8cc459882e22ba7ea464794ec  (sin cambios)
HEAD           4122f97   (nada commiteado)
.sqtile        ninguno: la migración nunca tocó datos reales
```

Las sondas que respaldan cada hallazgo están en `/tmp/opencode/` y **no son reproducibles por terceros**. Por eso la especificación de corrección deja cada hecho detrás de una prueba en el repositorio, no de una cita.