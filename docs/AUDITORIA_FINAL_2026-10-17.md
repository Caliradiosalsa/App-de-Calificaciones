# Auditoría final — estado del sistema

**Fecha:** 2026-10-17
**Rol:** REVIEWER (solo lectura). No se modificó código.
**Alcance:** consolidado de la sesión. Cubre el camino de producción por defecto (JSON), que es el que se usa. SQLite se trata aparte por estar inactivo.

---

## La respuesta corta

**El sistema es usable para trabajar con datos, con una condición:**

> Antes de ponerlo delante de jueces reales, arregla `npm start`. Hoy arranca con cuentas de contraseña conocida y **no sirve la PWA compilada**.

Es un cambio de una línea. Todo lo demás que encontré es condicional, documental, o está inactivo.

**Tus ensayos físicos (offline, LAN, móvil) están bien diferidos.** No bloquean nada y no los cuento como pendiente: son pruebas de despliegue, no de corrección. El código funciona igual en un portátil que en un router.

---

## 🔴 BLOQUEANTE ÚNICO — `npm start` arranca en modo desarrollo

### Evidencia ejecutada ahora mismo

```
curl -X POST /api/auth/login {"username":"admin","password":"admin"}
  -> HTTP 200
curl -X POST /api/auth/login {"username":"juez1","password":"juez1"}
  -> HTTP 200
```

**El servidor que tienes corriendo en `:3000` acepta `admin/admin` y `juez1/juez1`.**

### Por qué

| Evidencia | Valor |
|---|---|
| `package.json:7` | `"dev": "tsx server.ts"` |
| `package.json:9` | `"start": "tsx server.ts"` — **el mismo comando** |
| `grep -rn dotenv src/ server.ts` | **cero resultados** — declarado en `package.json:21`, nunca importado |
| `server.ts:2772` | `isProduction = process.env.NODE_ENV === 'production'` → falso por omisión |
| `server.ts:193-206` | con `isProduction=false` siembra `INITIAL_USERS` con contraseña por omisión |
| `server.ts:2774-2779` | sin producción monta **Vite en desarrollo**; `dist/` no se sirve |

### Tres consecuencias

1. **Cuentas de contraseña conocida.** `admin/admin`, `juez1..juez10/juez1..10`, `superadmin/super`. Cualquiera que las conozca tiene acceso.
2. **La PWA compilada nunca llega al cliente.** Entra el middleware de Vite. Sin service worker, sin caché offline — el modo sin conexión no existe en ese arranque.
3. **`npm start` y `npm run dev` son lo mismo.** No hay forma de distinctions por comando.

### El arreglo

`package.json`:
```json
"start": "NODE_ENV=production tsx server.ts"
```

Y decidir qué hacer con `dotenv`: cablearlo (`import 'dotenv/config'`) o quitarlo de las dependencias. Hoy es una dependencia que no hace nada.

**Verificación después del arreglo:** `NODE_ENV=production npx tsx server.ts` y comprobar que `admin/admin` devuelve 401.

**Nota sobre alcance:** esto **no** es un defecto de SQLite ni de la lógica de competencia. Es un comando de arranque mal definido. Lleva presente desde antes de esta sesión de trabajo y nadie lo había ejecutado como lo que es: un despliegue.

---

## 🟡 CONDICIONAL — solo si configuras una escala distinta de 10

`server.ts:1726-1742`, en el validador de desempate:

```ts
const crit = curr.totalCriteria > 10
  ? Math.round((curr.totalCriteria / 10) * 100) / 100   // asume escala de 10
  : curr.totalCriteria;
...
Math.min(10.0, Math.max(minScore, ...))                 // techo fijo
```

Y `PUT /api/competition` (`:2183-2221`) valida **solo** `minScore` (0-10) y `maxPenalty`; reparte el resto del cuerpo en `appState.competition` sin comprobar nada. Un administrador puede fijar `maxScore: 25` sin validación, y tampoco se comprueba que `maxScore >= minScore`.

**Con `maxScore = 10` (por omisión) no hay ningún problema.** Si algún día configuras otra escala, los desempates se **fabrican o se destruyen en el servidor** mientras la pantalla del jurado muestra el valor real. Una resolución legítima del jurado se rechaza con `400 "No se detecta ningún empate relevante"`.

**`getEffectiveMaxScore` sí existe y sí implementa la jerarquía Modalidad → Categoría → Competencia** (`src/types/scoring.ts:266-282`), y el cliente la respeta. Solo el desempate del servidor no la usa.

**Sin ninguna prueba:** todos los tests de empate usan escala 10. `getEffectiveMaxScore` **no aparece en ningún fichero de `test/`**.

---

## 📋 Lo que has diferido tú — correctamente, y no cuenta como bloqueo

| Ensayo | Estado |
|---|---|
| LAN Wi-Fi aislada con hardware real | Diferido por ti, para lo último |
| Instalación PWA en iOS/Android físicos | Diferido por ti |
| Dirty shutdown en hardware | Diferido por ti |
| Desalojo de almacenamiento móvil | Diferido por ti |

**Correcto.** Son pruebas de **despliegue**, no de corrección: el código no cambia, cambia el entorno donde corre. Ninguna ha revelado un defecto y ninguna es condición para que el sistema funcione.

Lo que sí conviene saber: el modo **aislado sin red** tiene dos niveles distintos, y solo uno está verificado.

- **Verificado:** captura local con cola durable e idempotencia. `test/offline_queue_and_idempotency.test.ts` (17 pruebas), `test/conflict_discard_local_state.test.ts`, `test/optimistic_concurrency_revision.test.ts`.
- **Simulado:** dos clientes locales simultáneos con reinicios y reintentos. `test/two_clients_local_integration.test.ts`.
- **Sin verificar:** si el service worker sirve el shell cuando el servidor no responde. El ensayo físico lo cubrirá.

---

## 🗄️ Lo inactivo por secuencia: SQLite

**No está en uso.** `createApp` construye `JsonStateStore` por omisión (`server.ts:305-311`); los únicos `new SqliteStateStore(...)` están en pruebas. No existe ningún `.sqlite` en el repositorio. La migración nunca se ejecutó sobre datos reales.

Sus seis defectos de fidelidad —pérdida silenciosa del acta, pérdida de idempotencia, usuario fantasma, truncamiento de presencia y empates, verificador que no verifica— están documentados en `docs/AUDITORIA_SQLITE_2026-10-17.md`, con la especificación de corrección en `docs/superpowers/plans/2026-10-17-sqlite-migration-risks.md`.

**Ninguno está perdiendo datos.** No son bloqueantes mientras SQLite no se active. Cuando se active, la Tarea 0 de ese plan (documentación) va primero, y después hay un requisito que sigue pendiente: **decidir cuál es la fuente canónica** entre `state_snapshot` y las tablas legacy.

---

## 📄 Hallazgo documental — el único activo en el código de reglas

`AGENTS.md:30` afirma que *"la verificación de conteo omite `judge_active_dancers`, `dismissed_debate_vote_ids` y `tie_resolutions`"*.

**Es falso.** Las doce tablas están en `expectedCounts` (`sqlitePersistence.ts:755-776`) y el bucle **lanza** ante discrepancia (`:778-784`).

**Por qué importa si no tocas SQLite:** `AGENTS.md` es lo primero que lee cualquier agente. Esa regla invita a **borrar tres tablas que funcionan bien**. No he hecho ese cambio: los está editando otro agente.

También persiste un token chino/español mezclado en `docs/ROADMAP.md:489`.

**Arreglo en una línea, cuando el árbol esté quieto.**

---

## ✅ Lo que está verificado y es sólido

Comprobado en el código, no supuesto:

| Área | Estado |
|---|---|
| `passwordHash` nunca viaja en `/api/state` | `server.ts:330-341` reconstruye `users` campo a campo. `/api/state` **devuelve 401** sin sesión — comprobado por HTTP |
| Bootstrap en tiempo constante | SHA-256 de longitud fija + `crypto.timingSafeEqual` (`auth.ts:48-53`), falla cerrado |
| `auditLog` append-only | Sin `PUT`/`DELETE` sobre él. Sin entrada → sin operación, no se edita |
| `auditLog` no viaja en `/api/state` | Probado en dos suites |
| Sesiones | Solo cookie, `randomBytes(32)`, HttpOnly, SameSite, descartadas al reiniciar |
| Concurrencia | `revision` + `expectedRevision`, 409 solo ante corrección administrativa, marca `resolvesConflict`. Coincide con el matiz de `AGENTS.md` |
| Persistencia JSON | `atomicWriteFileSync` con `fsyncSync`, SHA-256 en respaldos, rechaza archivos corruptos |
| Ausencia | Pasa el mismo criterio de concurrencia que el resto de escritores |
| Traslado de notas | Conserva la autoría y marca `transferredFrom` |
| Importación | XLSX perezoso, límite de 25 MB, sin import estático |
| Accesibilidad | Objetivos táctiles, foco visible, `sr-only` — verificado por lectura, sin prueba automatizada |

**Suite: 275/275 verdes. Lint: 0 errores. `server_db.json` intacto** (md5 `58b1f6b8cc459882e22ba7ea464794ec`, sin cambios desde el 15 de octubre). **Nada commiteado**: HEAD sigue en `4122f97`.

---

## Lista de acciones, por orden

| # | Acción | Tiempo | Bloquea uso real |
|---|---|---|---|
| 1 | `"start": "NODE_ENV=production tsx server.ts"` | 1 min | **Sí** |
| 2 | Decidir `dotenv`: cablearlo o quitarlo | 2 min | No, pero es deuda |
| 3 | Corregir `AGENTS.md:30` con los hechos verificados | 5 min | No |
| 4 | Reparar el token de `docs/ROADMAP.md:489` | 1 min | No |
| 5 | Usar `getEffectiveMaxScore` en el desempate + validar `maxScore` | 20 min | Solo si usas escala ≠10 |
| 6 | Probar que `NODE_ENV=production` rechaza `admin/admin` | 10 min | No |

**Los ensayos físicos, cuando puedas.** No bloquean nada.

---

## Una observación de método

Esta sesiónAuditoré cinco defectos que ninguna prueba verde detectaba. El patrón fue siempre el mismo: **una protección correcta en el código, con ninguna ruta que la activara**, o **una afirmación en la documentación que el código desmiente**.

Los seis casos:

1. `validateSnapshotDatabase` nunca se llamaba al abrir
2. La base huérfana se abría vacía y el `persist()` la sobrescribía
3. La regla de AGENTS.md describía un conteo que sí cubría las 12 tablas
4. `navigateFallbackDenylist` no es lo que impide cachear `/api/*` (aunque el resultado sea correcto)
5. `getEffectiveMaxScore` sin una sola prueba, con una hermana que tiene cuatro
6. `npm start` idéntico a `npm run dev`

**La lección que ya está escrita en `AGENTS.md` —"seis defectos estaban cubiertos por pruebas verdes"— sigue siendo la regla operativa más importante de este repositorio.** Una suite verde no dice que el sistema sea correcto; dice que nadie probó el camino que falla.

Y lo que funciona en esta sesión es lo contrario de eso: cada hallazgo quedó verificado ejecutando el código, y cada error mío —tres versiones de un plan, un vigilante que se mataba solo, una corrección que era justo la que había criticado— salió de mirar con ojos frescos en vez de releerme.