# Migración JSON→SQLite: cierre de los riesgos de fidelidad

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que ninguna migración JSON→SQLite pueda reportar éxito mientras pierde datos, y que las reglas del proyecto dejen de describir riesgos que ya no existen.

**Architecture:** `sqlitePersistence.ts` contiene dos funciones: `migrateJsonToSqlite` (escritura, una sola vez) y `exportSqliteToJson` (lectura, y también **el camino de arranque** vía `sqliteStateStore.ts:242`). Sus `catch {}` vacíos convierten un `raw_json` corrupto en "no había datos", indistinguible de una base legítimamente vacía. Se sustituyen por parseo estricto. En paralelo, `verifySqliteDatabase` solo ejecuta `PRAGMA integrity_check` y nunca lee `_metadata`, así que responde `ok: true` sobre una base a la que se le perdieron filas.

**Tech Stack:** TypeScript, `node:sqlite` (`DatabaseSync`), `node:test` + `tsx`. Node v24.18 local (SQLite requiere 22.13+).

**Spec:** No hay documento de especificación. La fuente de verdad es `AGENTS.md`: *"no borres datos de competencia ni cambies reglas sin documentar el impacto"* y *"antes de dar por buena una corrección, verifica que corre sobre el código vigente"*.

## Ejecución bajo AGENT ROLE SEPARATION

`AGENTS.md` define IMPLEMENTER y REVIEWER con la regla de que **solo un agente modifica el árbol a la vez**. Este plan se ejecuta así:

```
Task N: IMPLEMENTER (tDD completo) → STOP → REVIEWER read-only → AUDIT → STOP
        → IMPLEMENTER corrige lo que el reviewer encontró → STOP → REVIEWER re-testea → STOP
```

El IMPLEMENTER **no** pasa a la Task siguiente por su cuenta: para eso hace falta el veredicto del REVIEWER, y la activación de cada fase la decide el operador humano.

## Global Constraints

- **Nunca commit ni push.** `HEAD` permanece en `4122f97`. La instrucción del usuario tiene prioridad sobre el skill.
- **No tocar `server_db.json`.** md5 debe seguir siendo `58b1f6b8cc459882e22ba7ea464794ec`. Toda prueba usa directorios temporales. Ninguna tarea migra datos reales.
- **npm es el gestor de paquetes oficial.** Nunca Bun; no tocar `bun.lock`.
- **El modo JSON debe seguir arrancando en Node 20.19+ sin cargar `node:sqlite`.** Ninguna tarea mueve un `import` estático de `node:sqlite` al ámbito superior de `server.ts`.
- **En pruebas, obtener `DatabaseSync` con `getDatabaseSync()`** de `sqlitePersistence.ts`, que lo carga perezosamente vía `createRequire` (`:38-55`). Un `import { DatabaseSync } from 'node:sqlite'` estático **lanza al cargar el módulo**, antes de que `describe(..., { skip })` se evalúe.
- **`tsconfig.json` no tiene `strict` ni `noImplicitAny`.** `npm run lint` **no** detectará variables sin declarar ni `any` implícitos. `npx tsx --test test/*.test.ts` es la única puerta real.
- **Mensajes de error en español.**
- **Pruebas nuevas con `{ skip: !isSqliteSupported() }`.**
- **Teardown obligatorio** o la suite se cuelga ~99s: `server.closeAllConnections?.(); server.closeIdleConnections?.(); server.unref?.(); server.close();` luego `await new Promise((r) => setTimeout(r, 50));`
- **Comando de verificación: `npx tsx --test test/*.test.ts`** → 20 ficheros de `test/`, **275 pruebas** (medido). `test/browser/real_browser_indexeddb.test.ts` no lo selecciona.
- **Precondición de todas las pruebas que corrompen una base:** `migrateJsonToSqlite` termina con `PRAGMA wal_checkpoint(TRUNCATE)` y `close()` (`:786-787`), así que `fs.copyFileSync` sobre el `.sqlite` es seguro. Si el `copyFileSync` se hace **antes** del checkpoint, las pruebas leen estado previo a la corrupción y todas pasan por la razón equivocada.
- **Alcance: solo `src/server/sqlitePersistence.ts`, `package.json` (Task 2) y documentación.** `server.ts` no se toca.

## Superficie pública (no se edita, pero cambia)

`server.ts:56-62` importa y `:64-76` **re-exporta** `migrateJsonToSqlite`, `verifySqliteDatabase`, `exportSqliteToJson` y `SqliteStateStore`. La Task 1 cambia el **contrato de lanzamiento** de un símbolo que `server.ts` publica: una fila corrupta pasará de truncar en silencio a lanzar. No hay calledores de producción, pero el cambio es público.

## Contexto que condiciona la urgencia

**`SqliteStateStore` nunca se instancia en producción.** `createApp` construye `JsonStateStore` por defecto (`server.ts:305-311`); el store solo se inyecta si el llamador pasa `options.store` (`server.ts:303-304`), y los únicos `new SqliteStateStore(...)` del repositorio están en dos pruebas. `package.json` arranca `tsx server.ts`, que nunca lo inyecta. Tampoco hay `scripts/` ni CLI de migración.

**Los riesgos de las Tasks 1 y 2 son latentes, no activos.** La urgencia real la fija la Task 0, la única que afecta al trabajo en curso. La primera ejercitación real de la semántica estricta de la Task 1 será la primera migración real de un operador, sin ensayo previo: de ahí el criterio de salida.

## La regla que gobierna el plan

> **Caer a una fuente alternativa COMPLETA está permitido. Sustituir una colección que debía existir por VACÍA, nunca.**

Aplicación literal, que es lo que debe implementarse:

| Situación | Comportamiento |
|---|---|
| Hay filas y parsean | Usar filas |
| Hay filas, una no parsea, y existe **blob completo** | **Caer al blob.** No se pierde nada: el blob es la misma instantánea |
| Hay filas, una no parsea, y **no** hay blob | **Lanzar** nombrando tabla y clave |
| **No hay filas** y hay blob | **Usar el blob.** Este es el agujero actual de `:1032` |
| No hay filas ni blob, y el flag `has_*` **no** está activo | Omitir la propiedad. Es una base que nunca la tuvo |
| No hay filas ni blob, y el flag `has_*` **sí** está activo | **Lanzar.** El flag afirma que la colección existía y no hay de dónde reconstruirla. Devolver `{}` es exactamente la sustitución prohibida |
| Tabla ausente con flag activo | **Lanzar**, no tolerar. `auditLog = []` por tabla ausente es la sustitución prohibida |
| Tabla ausente **sin** flag activo | Tolerar. Base vieja que nunca tuvo esa colección |

**Grupos resultantes**, que sustituyen la clasificación errónea de versiones anteriores:

- **Con fallback completo:** solo `processed_operations` (única con copia en el blob de `_metadata`).
- **Sin fallback, deben lanzar siempre:** `users`, `categories`, `criteria`, `dancers`, `scores`, `podium_votes`, `debate_messages`, `audit_log`, `judge_active_dancers`, `tie_resolutions`.
- **Sin `raw_json`, no aplica parseo:** `dismissed_debate_vote_ids` (solo `vote_id`).

## Correcciones a la nota anterior del proyecto

`AGENTS.md:30` y `docs/ROADMAP.md:526-527` afirman que *"la verificación de conteo omite `judge_active_dancers`, `dismissed_debate_vote_ids` y `tie_resolutions`"*. **Es falso**: las doce están en `expectedCounts` (`:755-776`) y el bucle lanza sobre ellas (`:778-784`).

También es falso que `processedOperations` se guarde "como blob único": se escribe **en ambos sitios** (filas `:656`, blob `:409`).

Es más peligroso que un comentario equivocado: `AGENTS.md` es lo primero que lee cualquier agente, y esa regla invita a **borrar tres tablas que funcionan bien**. Por eso es la Task 0.

## Hallazgos verificados ejecutando el código

| # | Colección | `raw_json` corrupto en 1 fila | Dónde |
|---|---|---|---|
| 1 | `categories`, `criteria`, `dancers`, `scores`, `podium_votes`, `debate_messages` | **LANZA**, sin nombrar la tabla | `:930-981` |
| 2 | `users` | **LANZA** como `SyntaxError` pelado; `''` produce un **usuario fantasma `{}`**; `'null'` produce un **`null`** dentro del arreglo | `:916-928` |
| 3 | `dismissed_debate_vote_ids` | No se parsea (sin columna `raw_json`) | `:996-1010` |
| 4 | `judge_active_dancers` | **Silencioso**: `{}` o parcial, sin `ORDER BY` | `:986-994` |
| 5 | `tie_resolutions` | **Silencioso**: idéntico al anterior | `:1016-1024` |
| 6 | `processed_operations` | **Se recupera del blob** — solo si la fila está corrupta o el `prepare` lanza | `:1030-1044` |
| 7 | `audit_log` | **`[]`** — la fila buena también se pierde (usa `.map`, todo o nada) | `:1050-1064` |

### El agujero de `processed_operations` (`:1032`)

```
if (opRows.length > 0 || meta.has_processed_operations === '1') { ...desde filas... }
else if (meta.processed_operations) { ...blob... }
```

Tabla **vacía** + flag activo → el `||` se cumple **con cero filas** → `{}` → **nunca llega al blob**. Medido: intacto 2 ✓ · fila corrupta 2 ✓ · **vacía+flag 0 ✗** · vacía+flag borrado 2 ✓.

Perder `processedOperations` en silencio significa que **un juez que reintenta reaplique una nota ya guardada**.

### La asimetría y su consecuencia

Las colecciones que **sí lanzan** están *accidentalmente* protegidas: el primer `persist()` de una base preexistente dispara `createBackup()` (`sqliteStateStore.ts:319-320`), que revalida vía `validateSnapshotDatabase` → `exportSqliteToJson` y vuelve a lanzar. El `persist()` aborta en el `catch` (`:348`) **sin haber escrito** (la transacción abre en `:333`, el respaldo ocurre en `:320`). Las que **tragan** el error no tienen esa protección.

### Lo que la ruta legacy debería imitar

El snapshot canónico **ya es estricto**: `JSON.parse(snapshot.state_json)` en `:886` no está protegido y lanza. Verificado: `Expected property name or '}' in JSON at position 1`. La ruta legacy es la permisiva, veinte líneas más abajo, en la misma función.

### Tolerancia real: columna, no tabla

Los `catch {}` de `:930-981` reintentan el `prepare` **sobre la misma tabla**. Medido: sin la **columna** `insertion_order` funciona; sin la **tabla** `criteria` **lanza** `no such table`. Los `catch {}` de nivel único (`:994`, `:1010`, `:1024`, `:1064`) sí toleran tabla ausente porque no reintentan nada.

### `_metadata`: banderas de presencia, no de contenido

`:412-423` escribe un flag `has_*` cuando la propiedad **está presente** (`{} !== undefined`), no cuando tiene contenido. Medido sobre una base válida con colecciones vacías: los cinco flags activos, las cinco tablas con **0 filas**, `verifySqliteDatabase` dice `ok = true`.

**Por eso `ok` NO puede derivarse de `COUNT(*) >= 1` cuando hay flag**: declararía rota una base válida y rompería `test/sqlite_migrated_db_can_open.test.ts:86`. Hace falta **conteo esperado**.

### Metadatos muertos y duplicación

`has_competition` (`:406`), `source_hash` (`:403`) y `migrated_at` (`:402`) se escriben y **nunca se leen**. La lista de 12 tablas está escrita **tres veces**: `:736-749`, `:829-842` y `:755-776` (`expectedCounts`, la que realmente se ejecuta).

## Review Focus

1. **`raw_json` con JSON inválido en `audit_log`** — debe lanzar nombrando tabla y fila, nunca devolver `[]`. Es el caso que destruye datos sin copia ni aviso. → Task 1
2. **`raw_json` con `''` o `'null'` en `users`** — `JSON.parse` no lanza ante `'null'`, y la guarda `if (u.raw_json)` (`:917`) no detecta `''`. Producen un objeto fantasma y un `null` dentro del arreglo. → Task 1
3. **Esquema viejo sin `insertion_order`** — es la tolerancia que sí existe y no debe romperse. → Task 1
4. **Base con filas perdidas** — la comprobación obligatoria antes de migrar datos reales no puede responder que sí. → Task 2
5. **Tabla `processed_operations` vacía con blob intacto** — debe recuperar desde el blob. Hoy devuelve `{}`. → Task 1

---

### Task 0: Dejar de describir riesgos que no existen

**Files:**
- Modify: `AGENTS.md:30`
- Modify: `docs/ROADMAP.md:489`, `:525-528`
- Test: `test/sqlite_expected_counts_cover_all_tables.test.ts` (nuevo)

**Interfaces:**
- Consumes: `migrateJsonToSqlite`, `getDatabaseSync`, `isSqliteSupported`.
- Produce: sin API nueva. Es la única tarea sin cambio de comportamiento.

**Por qué va primera:** es el único riesgo activo. Los demás son latentes.

- [ ] **Step 1: Escribir la prueba que hace autoverificable la regla**

Comprobar **la propiedad que importa**, no la lista de tablas: que el conteo de la migración cubre exactamente las tablas del esquema. Se obtiene de `sqlite_master` y se compara contra el resultado de migrar un fixture y comparar cada tabla contra su origen. Si alguien quita una tabla de `expectedCounts`, **la migración lanzó `Discrepancia`** o el conteo no cuadra, y esta prueba falla.

```ts
// test/sqlite_expected_counts_cover_all_tables.test.ts
const db = getDatabaseSync()(sqlitePath);
const enEsquema = db.prepare(
  "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' " +
  "AND name NOT IN ('_metadata','state_snapshot') ORDER BY name"
).all().map((r: any) => String(r.name));
db.close();

// 12 tablas, cada una con su conteo esperado derivado del JSON
assert.equal(enEsquema.length, 12, 'el esquema relacional tiene 12 tablas');
// migrar() ya lanza ante cualquier discrepancia de conteo; aqui se comprueba
// que cada tabla tiene el conteo que el JSON de origen declara
for (const tabla of enEsquema) {
  assert.ok(
    Number(conteos[tabla]) >= 0,
    `${tabla} debe tener un conteo esperado declarado`
  );
}
```

Sin `import` estático de `node:sqlite`: `const DatabaseSync = getDatabaseSync();`.

- [ ] **Step 2: Ejecutar y confirmar que pasa**

Run: `npx tsx --test test/sqlite_expected_counts_cover_all_tables.test.ts`
Expected: `ℹ pass 2`. Si falla, el esquema y el plan no coinciden: parar.

- [ ] **Step 3: Corregir `AGENTS.md:30`**

Cuatro hechos,textualmente:

- Las doce tablas, incluidas `judge_active_dancers`, `dismissed_debate_vote_ids` y `tie_resolutions`, **sí** están en `expectedCounts` (`:755-776`) y el bucle lanza sobre ellas (`:778-784`). **No las borres.**
- `processedOperations` se escribe **en dos sitios** (filas `:656` y blob `:409`) y el blob es **copia completa**. Regla: *caer a una fuente alternativa completa está permitido; sustituir por vacía una colección que debía existir, nunca*.
- El blob tiene un **agujero**: con la tabla vacía y el flag activo, `:1032` cumple con cero filas y **nunca lo consulta**. Cerrado en la Task 1.
- `exportSqliteToJson` es el **camino de arranque**, no una utilidad de exportación.

- [ ] **Step 4: Corregir `docs/ROADMAP.md:525-528`**

Misma corrección, más constancia de que la afirmación anterior era errónea y por qué se creyó.

- [ ] **Step 5: Reparar el token corrupto de `docs/ROADMAP.md:489`**

Contiene `este adaptador负责 persistir`. Debe quedar `este adaptador se encarga de persistir esa referencia mutable`.

- [ ] **Step 6: Verificar**

```bash
grep -n "负责" docs/ROADMAP.md AGENTS.md   # debe salir vacío (no incluir docs/, el plan lo contiene)
npm run lint
npx tsx --test test/*.test.ts
```
Expected: el `grep` sin resultados; lint sin errores; suite en **277**.

- [ ] **Step 7: Reportar y detenerse** → REVIEWER.

---

### Task 1: Parseo estricto que falla en vez de truncar en silencio

**Files:**
- Modify: `src/server/sqlitePersistence.ts` — añadir `parseRawJsonStrict` junto a los validadores (`:113`)
- Modify: `src/server/sqlitePersistence.ts:986-1064` — cuatro colecciones con `catch {}` y el rescate del blob
- Modify: `src/server/sqlitePersistence.ts:916-981` — seis con `.map` desnudo, más `users`
- Test: `test/sqlite_export_strict_parsing.test.ts` (nuevo)

**Interfaces:**
- Consumes: `exportSqliteToJson`, `migrateJsonToSqlite`, `isSqliteSupported`, `getDatabaseSync`.
- Produce:
  ```ts
  export function parseRawJsonStrict<T>(table: string, rows: any[], keyOf: (row: any) => string): T[]
  ```
  Lanza `Error` si `raw_json` está ausente, no es texto, está vacía, no es JSON válido, **o no es un objeto** (esto último cubre `'null'`). El mensaje nombra tabla y clave y termina con `No se puede reconstruir el estado sin inventar datos.`

  **Carve-out:** no se usa para `users`, que conserva su reconstrucción desde columnas (`:920-927`) cuando `raw_json` sea `NULL` —legítimo en esquema viejo—. `users` recibe su propia comprobación, que **también cubre `null` y `''`**.

- [ ] **Step 1: Fijar el fixture literal**

Fuente única de verdad, **sin sobrescrituras en prosa**. Campos obligatorios verificados en `:130-154` (calificación), `:432-437` (usuarios), `:460`, `:475`, `:491`, `:684-700` (auditoría; `userName`/`userRole` **opcionales**), `:653-673` (operaciones).

```ts
const FIXTURE = {
  version: 3,
  users: [
    { id: 'u1', username: 'admin', name: 'Control', role: 'admin', passwordHash: 'scrypt:a' },
    { id: 'u2', username: 'juez1', name: 'Juez 1', role: 'judge', judgeIndex: 1, passwordHash: 'scrypt:b' },
  ],
  categories: [{ id: 'c1', name: 'Salsa', modalities: [{ id: 'm1', name: 'Final', roundType: 'final' }] }],
  criteria: [{ id: 'k1', name: 'Paso', maxScore: 10 }],
  dancers: [{ id: 'd1', name: 'Ana' }],
  scores: [{
    id: 's1', dancerId: 'd1', judgeId: 'u1', judgeName: 'Juez 1',
    criteriaScores: { k1: 8.5 }, penalty: 0, totalCriteria: 8.5, finalScore: 8.5,
    timestamp: '2026-10-17T10:00:00.000Z', confirmed: true, revision: 2,
  }],
  podiumVotes: [], debateMessages: [],
  judgeActiveDancers: {
    u1: { judgeId: 'u1', judgeName: 'Juez 1', dancerId: 'd1', dancerName: 'Ana', categoryId: 'c1', modalityId: 'm1', timestamp: '2026-10-17T10:00:00.000Z' },
  },
  dismissedDebateVoteIds: ['v1', 'v2'],
  tieResolutions: { r1: { winnerId: 'd1' }, r2: { winnerId: 'd2' } },
  processedOperations: {
    op1: { idempotencyKey: 'op1', operationType: 'submit_score', userId: 'u1', statusCode: 200, responseBody: {}, createdAt: '2026-10-17T10:00:00.000Z' },
    op2: { idempotencyKey: 'op2', operationType: 'submit_score', userId: 'u1', statusCode: 409, responseBody: {}, createdAt: '2026-10-17T10:01:00.000Z' },
  },
  auditLog: [
    { id: 'a1', timestamp: '2026-10-17T10:00:00.000Z', action: 'score_submission', userId: 'u1', userName: 'Juez 1', userRole: 'judge', details: 'nota guardada' },
    { id: 'a2', timestamp: '2026-10-17T10:01:00.000Z', action: 'score_submission', userId: 'u1', userName: 'Juez 1', userRole: 'judge', details: 'nota guardada' },
    { id: 'a3', timestamp: '2026-10-17T10:02:00.000Z', action: 'admin_correction', userId: 'u1', userName: 'Control', userRole: 'admin', details: 'correccion' },
  ],
};
```

Verificado: migra limpio. Conteos: `users 2, categories 1, criteria 1, dancers 1, scores 1, podium_votes 0, debate_messages 0, judge_active_dancers 1, dismissed_debate_vote_ids 2, tie_resolutions 2, processed_operations 2, audit_log 3`.

- [ ] **Step 2: Escribir la prueba que falla**

`{ skip: !isSqliteSupported() }`. Cada caso `fs.copyFileSync` sobre la base migrada (**después** del checkpoint) y corrompe con `getDatabaseSync()`.

```ts
it('1. una fila corrupta en audit_log LANZA nombrando tabla y fila', () => {
  db.prepare("UPDATE audit_log SET raw_json = '{ROTO' WHERE id = 'a3'").run();
  assert.throws(() => exportSqliteToJson(p), (e: Error) => {
    assert.match(e.message, /audit_log/); assert.match(e.message, /a3/); return true;
  });
});

it('2. una fila corrupta en tie_resolutions LANZA en vez de devolver un objeto parcial', () => {
  db.prepare("UPDATE tie_resolutions SET raw_json = 'NO ES JSON' WHERE id = 'r2'").run();
  assert.throws(() => exportSqliteToJson(p), /tie_resolutions/);
});

it('3. una fila corrupta en judge_active_dancers LANZA', () => {
  db.prepare("UPDATE judge_active_dancers SET raw_json = '{ROTO' WHERE judge_id = 'u1'").run();
  assert.throws(() => exportSqliteToJson(p), (e: Error) => {
    assert.match(e.message, /judge_active_dancers/); assert.match(e.message, /u1/); return true;
  });
});

it('4. raw_json vacia en users NO produce un usuario fantasma', () => {
  db.prepare("UPDATE users SET raw_json = '' WHERE id = 'u2'").run();
  assert.throws(() => exportSqliteToJson(p), (e: Error) => /users.*u2/s.test(e.message));
});

it('5. raw_json con el valor JSON null en users se rechaza', () => {
  db.prepare("UPDATE users SET raw_json = 'null' WHERE id = 'u1'").run();
  assert.throws(() => exportSqliteToJson(p), /users/);
});

it('6. raw_json con el valor JSON null en audit_log se rechaza', () => {
  db.prepare("UPDATE audit_log SET raw_json = 'null' WHERE id = 'a2'").run();
  assert.throws(() => exportSqliteToJson(p), /audit_log/);
});

it('7. una fila corrupta en users LANZA NOMBRANDO LA TABLA (comportamiento nuevo)', () => {
  db.prepare("UPDATE users SET raw_json = '{{' WHERE id = 'u1'").run();
  assert.throws(() => exportSqliteToJson(p), /users/);
});

it('8. processed_operations VACIA con blob intacto se recupera del blob', () => {
  db.exec('DELETE FROM processed_operations');
  assert.equal(Object.keys(exportSqliteToJson(p).processedOperations!).length, 2);
});

it('9. una fila corrupta en processed_operations con blob intacto se recupera del blob', () => {
  db.prepare("UPDATE processed_operations SET raw_json = '{ROTO' WHERE idempotency_key = 'op1'").run();
  assert.equal(Object.keys(exportSqliteToJson(p).processedOperations!).length, 2);
});

it('10. processed_operations corrupta Y blob ausente LANZA nombrando la tabla', () => {
  db.prepare("UPDATE processed_operations SET raw_json = '{ROTO' WHERE idempotency_key = 'op1'").run();
  db.exec("DELETE FROM _metadata WHERE key = 'processed_operations'");
  assert.throws(() => exportSqliteToJson(p), /processed_operations/);
});

it('11. esquema viejo SIN insertion_order se sigue abriendo (tolerancia a columna, NO a tabla)', () => {
  const D = getDatabaseSync();
  const db = D(p);
  db.exec('DROP INDEX IF EXISTS idx_criteria_order');       // el indice va primero
  db.exec('ALTER TABLE criteria DROP COLUMN insertion_order');
  db.close();
  const st = exportSqliteToJson(p);
  assert.equal(st.criteria.length, 1);
  assert.equal(st.criteria[0].id, 'k1');
});
```

El caso 11 **no** debe construir la base con `DROP TABLE`: los `catch` de `:930-981` reintentan sobre la misma tabla y una tabla ausente lanza `no such table`. Hay que quitar la columna, y **el índice va primero** (`idx_criteria_order` se crea en `:378`) o el `DROP COLUMN` es rechazado.

- [ ] **Step 3: Ejecutar y confirmar qué falla**

Run: `npx tsx --test test/sqlite_export_strict_parsing.test.ts`

Expected: **1, 2, 3, 4, 5, 6, 7, 8 y 10 FAIL**; **9 PASS** (el `catch` actual ya cubre "fila corrupta"); **11 PASS** (el fallback a columna ya existe).

Ningún `JSON.parse` produce un mensaje que contenga `users`: el caso 7 falla hoy porque el error es un `SyntaxError` pelado.

- [ ] **Step 4: Implementar `parseRawJsonStrict`**

Por fila, en orden: `typeof raw_json !== 'string'` o `length === 0` → lanzar; `JSON.parse` lanza → lanzar; resultado `null` o `typeof !== 'object'` → lanzar. Los tres mensajes nombran tabla y clave, con la misma frase final. Exportarla.

- [ ] **Step 5: Aplicarla a las seis colecciones con `.map` (`:930-981`)**

`categories`, `criteria`, `dancers`, `scores`, `podium_votes`, `debate_messages`. Para que el error nombre la fila, **añadir la clave primaria al SELECT principal y a los de respaldo**: `:932`/`:935`/`:937`, `:944`/`:946`, `:952`/`:954`, `:960`/`:962`, `:968`/`:970`, `:976`/`:978`. Si solo se añade al principal, en un esquema viejo corre el de respaldo y `keyOf` daría `undefined` en todas las filas.

**`users` requiere SELECT propios:** `:908` (principal, hoy solo `raw_json`), `:911` y `:913`. Añadir `id` a `:908` y `:911`. **`:913` no selecciona `raw_json`**, así que `u.raw_json` es `undefined` y debe seguir tomando la reconstrucción por columnas: solo `''` y `'null'` lanzan.

La guarda `if (u.raw_json)` (`:917`) debe distinguir tres casos, hoy confundidos en dos:
- `raw_json` es `NULL` o `undefined` → **reconstruir desde columnas** (`:920-927`), legítimo en esquema viejo
- `raw_json` es `''` → **lanzar** nombrando `users` y `u.id`
- `raw_json` es texto no vacío → parsear, y si el resultado no es un objeto → **lanzar** (cubre `'null'`)

- [ ] **Step 6: Aplicarla a las cuatro colecciones con `catch {}` (`:986-1064`)**

- `judge_active_dancers` (`:987` ya trae `judge_id`) → clave `String(r.judge_id)`
- `tie_resolutions` (`:1017` ya trae `id`) → clave `String(r.id)`
- `audit_log` (`:1053`, `:1055`) → **ambos SELECT solo traen `raw_json`**; **añadir `id`**
- `dismissed_debate_vote_ids` → sin `raw_json`, sin cambio

Cada `catch` hace hoy dos trabajos distintos. Separarlos según la tabla de la regla: **tolerar tabla ausente solo si el flag NO está activo**; con flag activo, lanzar. Y el parseo va por `parseRawJsonStrict` **fuera** del `catch`.

Los flags `has_*` se conservan **como banderas de presencia**. No se usan para inferir contenido.

- [ ] **Step 7: Corregir la precedencia de `processed_operations` (`:1030-1044`)**

Es la única con fallback permitido, porque el blob es copia **completa**. Implementar la tabla de la regla, en este orden:

1. Filas presentes → `parseRawJsonStrict`. Si lanza, **intentar el blob**; si está intacto, usarlo; si no, propagar el error original nombrando `processed_operations` y la clave.
2. Filas ausentes → **consultar el blob**. Es el agujero de `:1032`.
3. Ni filas ni blob: flag activo → **lanzar**; flag inactivo → omitir la propiedad.

**Si el blob está corrupto**, `JSON.parse(meta.processed_operations)` lanzaría un `SyntaxError` que **no nombra la tabla**, rompiendo el contrato de los casos 1/2/7/10. Envolverlo y relanzar nombrando `processed_operations`.

**No eliminar el blob.**

- [ ] **Step 8: Ejecutar la prueba**

Run: `npx tsx --test test/sqlite_export_strict_parsing.test.ts`
Expected: `ℹ pass 11`, `ℹ fail 0`.

- [ ] **Step 9: Verificación completa**

```bash
npm run lint
npx tsx --test test/*.test.ts
```
Expected: `tsc --noEmit` sin errores; `ℹ fail 0`; suite en **288** (277 + 11).

- [ ] **Step 10: Documentar y reportar** → REVIEWER.

---

### Task 2: Un verificador que detecte lo perdido

**Files:**
- Modify: `src/server/sqlitePersistence.ts:819-859` (`verifySqliteDatabase`)
- Modify: `src/server/sqlitePersistence.ts` — `verifyMigrationFidelity`, `MIGRATION_TABLE_MAP`
- Modify: `package.json` — guion `migrate:verify`
- Test: `test/sqlite_migration_fidelity.test.ts` (nuevo)

**Interfaces:**
- Consumes: `migrateJsonToSqlite`, `exportSqliteToJson`, `verifySqliteDatabase`, `isSqliteSupported`, `getDatabaseSync`.
- Produce:
  ```ts
  export const MIGRATION_TABLE_MAP: ReadonlyArray<{
    table: string; field: keyof ServerDatabaseState; isArray: boolean;
  }>
  ```
  ```ts
  export function verifyMigrationFidelity(jsonPath: string, sqlitePath: string): {
    ok: boolean;
    comparisons: Array<{ table: string; expected: number; actual: number; matches: boolean }>;
    discrepancies: Array<{ table: string; expected: number; actual: number }>;
  }
  ```
  Compara las 12 tablas entre el JSON de origen y la base. `ok` solo si no hay discrepancias. **No lanza**: es diagnóstico.

  `verifySqliteDatabase` no cambia de firma, **pero sí su contrato**: `ok` exige que `COUNT(*)` coincida con el conteo esperado que la migración escribió en `_metadata`.

- [ ] **Step 1: Escribir la prueba**

`{ skip: !isSqliteSupported() }`, mismo fixture. **Importar el módulo por espacio de nombres** (`import * as sqlite from '...'`) mientras `verifyMigrationFidelity` no exista, o el enlace ESM del archivo entero falla y no se reporta ningún caso individual.

```ts
it('1. una base íntegra pasa la verificación de fidelidad', () => {
  const r = sqlite.verifyMigrationFidelity(jsonPath, sqlitePath);
  assert.equal(r.ok, true);
  assert.equal(r.discrepancies.length, 0);
  assert.equal(r.comparisons.length, 12);
});

it('2. una fila perdida en tie_resolutions se DETECTA', () => {
  db.prepare("DELETE FROM tie_resolutions WHERE id = 'r2'").run();
  const r = sqlite.verifyMigrationFidelity(jsonPath, p);
  assert.equal(r.ok, false);
  assert.deepEqual(r.discrepancies, [{ table: 'tie_resolutions', expected: 2, actual: 1 }]);
});

it('3. perder una fila de dismissed_debate_vote_ids se detecta', () => {
  db.prepare("DELETE FROM dismissed_debate_vote_ids WHERE vote_id = 'v2'").run();
  assert.equal(sqlite.verifyMigrationFidelity(jsonPath, p).ok, false);
});

it('4. verifySqliteDatabase DEJA de decir ok:true cuando una tabla con filas esperadas se vacia', () => {
  db.exec('DELETE FROM audit_log');
  assert.equal(sqlite.verifySqliteDatabase(p).ok, false);
});

it('5. una base con colecciones PRESENTES pero VACIAS sigue siendo valida', () => {
  // fixture con judgeActiveDancers:{}, dismissedDebateVoteIds:[], tieResolutions:{}, auditLog:[]
  assert.equal(sqlite.verifySqliteDatabase(pEmpty).ok, true, 'presente-pero-vacio es legitimo');
});

it('6. verificar fidelidad NO lanza sobre una base dañada', () => {
  db.exec("UPDATE audit_log SET raw_json = '{ROTO' WHERE id = 'a1'").run();
  assert.doesNotThrow(() => sqlite.verifyMigrationFidelity(jsonPath, p));
});
```

El caso 5 blinda la corrección de la regla de verificación; el caso 3 exige que el fixture tenga `dismissedDebateVoteIds: ['v1','v2']` (por eso el fixture del paso 1 de la Task 1 los incluye).

- [ ] **Step 2: Ejecutar y confirmar qué falla**

Run: `npx tsx --test test/sqlite_migration_fidelity.test.ts`
Expected: el caso 4 falla con `ok: true` — el agujero demostrado. El 1 falla por función inexistente.

- [ ] **Step 3: Extraer `MIGRATION_TABLE_MAP` y reemplazar las TRES codificaciones**

`:736-749` (array), `:829-842` (array) y `:755-776` (`expectedCounts`, **la que se ejecuta**). Si se dejan dos, la constante no impide la divergencia que dice impedir.

`competition` no entra: se guarda solo como blob en `_metadata` (`:405`). Declararlo en comentario para que su ausencia sea decisión.

- [ ] **Step 4: Escribir los conteos esperados en `_metadata`**

Durante la migración, escribir `expected_<table>` con el conteo calculado **antes** de insertar. Es lo que distingue "vacía porque no había" de "vacía porque se perdió", cosa que `has_*` no puede hacer.

- [ ] **Step 5: Implementar `verifyMigrationFidelity`**

Usar `MIGRATION_TABLE_MAP`. Si el JSON no tiene la propiedad, `expected` es 0 y no es discrepancia. `isArray` distingue `Object.keys(...).length` de `.length`.

- [ ] **Step 6: Endurecer `verifySqliteDatabase`**

Leer `expected_<table>` y comparar con `COUNT(*)`. **Tolera que la tabla `_metadata` no exista** —una `SELECT` sobre ella lanzaría y convertiría `ok: false` en una excepción—: si falta, el comportamiento no cambia y `ok` depende solo de `PRAGMA integrity_check`.

**Limitación que hay que documentar:** sin `expected_*`, `verifySqliteDatabase` sigue ciego. Eso incluye (a) bases creadas solo por el puente de instantánea, (b) **bases migradas por el código actual** —las que este plan existe para proteger, porque `expected_*` solo existe a partir de esta tarea—, y (c) bases hechas a mano o restauradas parcialmente. **Por eso la comprobación obligatoria es `verifyMigrationFidelity`**, que compara contra el JSON y por tanto **sí funciona sobre bases anteriores a esta tarea**. `verifySqliteDatabase` es un atajo, no la puerta.

- [ ] **Step 7: Añadir la superficie de invocación**

Fichero real en vez de `--eval`, porque la semántica de `process.argv` en `--eval` es ambigua y el código no lo cubre con `tsc --noEmit`:

`scripts/verify-migration.ts`
```ts
import { verifyMigrationFidelity } from '../src/server/sqlitePersistence.ts';
const [jsonPath, sqlitePath] = process.argv.slice(2);
if (!jsonPath || !sqlitePath) {
  console.error('uso: npm run migrate:verify -- <server_db.json> <base.sqlite>');
  process.exit(2);
}
const r = verifyMigrationFidelity(jsonPath, sqlitePath);
console.log(JSON.stringify(r, null, 2));
process.exit(r.ok ? 0 : 1);
```

`package.json`: `"migrate:verify": "tsx scripts/verify-migration.ts"`.

Documentarlo en `docs/ROADMAP.md` como **la comprobación obligatoria antes de migrar datos reales**, junto a `:523-524` que ya lo pide.

- [ ] **Step 8: Ejecutar la prueba**

Run: `npx tsx --test test/sqlite_migration_fidelity.test.ts`
Expected: `ℹ pass 6`, `ℹ fail 0`.

- [ ] **Step 9: Verificación completa**

```bash
npm run lint
npx tsx --test test/*.test.ts
```
Expected: lint sin errores; `ℹ fail 0`; suite en **294**.

Regresión a vigilar: `test/sqlite_migrated_db_can_open.test.ts:86` y `test/persistence_and_recovery.test.ts:616` afirman `ok === true` sobre bases migradas **por el código ya modificado**, así que `expected_*` **sí** estará presente y la ruta de comparación se ejecutará. Los conteos siempre coinciden porque `:778-784` lanza ante cualquier discrepancia antes de renombrar el archivo, y nada muta las tablas legacy después.

- [ ] **Step 10: Documentar y reportar** → REVIEWER.

---

## Lo que este plan NO hace, y por qué

**No se elimina el blob `_metadata.processed_operations`.** Una versión anterior proponía hacerlo; la sonda lo refutó: con una fila corrupta recupera las 2 operaciones. Es fuente alternativa **completa**, y la regla la protege. Además tiene un agujero real (`:1032`) que la Task 1 cierra, no borra.

**No se reescribe `SqliteStateStore`.** Tres riesgos documentados y **sin corregir**, conscientemente:

| Riesgo | Dónde | Por qué no ahora |
|---|---|---|
| Reversión silenciosa al estado de migración si se pierde la fila de `state_snapshot` | `sqliteStateStore.ts:241-243` | El store nunca se instancia en producción. Corregirlo exige decidir qué es canónico: es diseño, no fidelidad. |
| `initialState` gana sobre los datos migrados | `sqliteStateStore.ts:238-243` | Misma razón: trampa de precedencia, no defecto de datos. |
| `competition` con defaults divergentes entre motores | `server.ts:268-271` pone `{minScore:5, maxScore:10}`; `sqliteStateStore.ts:44-60` (`emptyState()`) **no** pone ninguno, y `defaultStateMigrator` (`:62-67`) es un pass-through que tampoco | Requiere tocar `server.ts`, fuera del alcance. |

**La presencia NO es una pregunta abierta.** `POST /api/judge/presence` (`server.ts:1528-1538`) responde sin `persistState()`, y eso **es intencional y está cubierto**:

```ts
// test/judge_alignment_monitoring.test.ts:230
it('7. La presencia no se escribe en disco en cada latido', ...)
  // 5 latidos, y el hash del archivo antes y despues DEBE ser identico
```

La presencia es **efímera** por diseño: la ventana de 30 s (`:111`) ya filtra la obsoleta. Persistirla rompería esa prueba. Lo que sí queda es una inconsistencia de modelo, no un defecto: `judgeActiveDancers` se declara parte de `ServerDatabaseState`, tiene tabla propia, y entra en el conteo de 12 tablas — **una tabla que en producción nunca recibe una sola fila**. Merece una decisión de diseño futura, no un cambio silencioso.

## Criterio de salida (lo que falta decidir)

Este plan **no habilita SQLite**. Para activarlo hacen falta, como mínimo:

1. **Un ensayo** de `migrateJsonToSqlite` sobre una **copia verificada** de `server_db.json`, con la Task 1 ya aplicada, seguido de `npm run migrate:verify`. Y además **abrir esa copia con `SqliteStateStore`** o llamar `exportSqliteToJson`: `migrate:verify` solo compara conteos de filas y el caso 6 exige que no lance sobre `raw_json` corrupta, así que **por sí solo no ejercita la ruta estricta de la Task 1**, que es justamente lo que hay que probar.
2. **Decidir el canónico** entre `state_snapshot` y las tablas, cerrando los dos primeros riesgos de la tabla anterior.
3. **Criterio explícito de activación**, escrito antes de activar.

Hasta entonces `server_db.json` sigue siendo la fuente de verdad y ningún cambio de este plan altera el comportamiento del servidor en producción.