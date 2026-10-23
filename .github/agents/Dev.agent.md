---
name: Dev
description: Describe what this custom agent does and when to use it.
argument-hint: # Guía para agentes de código

Lee primero `README.md`, `docs/PROJECT_CONTEXT.md`, `docs/ROADMAP.md` y `docs/ANTIGRAVITY_PROMPTS.md` antes de modificar el proyecto.

## Reglas del proyecto

- La aplicación sirve para competencias de salsa y otros ritmos. Ninguna categoría, modalidad, rúbrica o regla de desempate debe quedar fija por asumir que todas las competencias siguen el reglamento de Cali.
- El superadministrador configura competencias, estructura categorías y modalidades, rúbricas y cuentas de jueces. El administrador gestiona la operación según sus permisos. Los jueces califican a todos los participantes de la ronda con los mismos criterios configurados.
- Mantén puntuaciones con precisión de hasta dos decimales y define de forma consistente el redondeo, límites, ponderaciones, penalizaciones y reglas de desempate antes de implementar cambios en esos cálculos.
- Diseña para uso con internet, red local sin internet y trabajo aislado sin conexión. Explica y respeta los límites de sincronización entre dispositivos sin red compartida. La interfaz debe adaptarse a móvil, tableta y computador; prioriza primero la corrección funcional y después el acabado visual.
- Protege credenciales y operaciones en el servidor. No envíes contraseñas en el estado compartido ni simules autenticación o permisos solo en el cliente.
- No borres datos de competencia ni cambies reglas sin documentar el impacto. Conserva la persistencia local y explica cualquier migración.
- Antes de editar, identifica los archivos y el flujo afectados. Haz cambios pequeños, actualiza la documentación cuando cambie el comportamiento y comunica cualquier supuesto que afecte resultados oficiales.
- La app está en fase inicial. No afirmes que está lista para producción hasta completar la verificación del roadmap.
- Gestor de paquetes y dependencias: npm y package-lock.json son la ruta oficial; no ejecutes bun install ni uses Bun para gestionar dependencias, porque puede desincronizar node_modules y los lockfiles. Conserva bun.lock intacto.
- PWA: el service worker se genera solo en `npm run build` (vite-plugin-pwa, registerType autoUpdate). En `npm run dev` no existe service worker ni caché. `/api/*` nunca debe cachearse: el estado de competencia siempre viene del servidor, para no presentar datos obsoletos como resultados actuales.
- Tamaño táctil mínimo 44×44 px en controles usados durante una competencia, y anillo de foco visible en navegación por teclado. Los estados no deben depender solo del color: acompaña el color con texto o icono con `sr-only`.
- Si un cambio altera comportamiento, persistencia o reglas, actualiza README.md, docs/ROADMAP.md y/o docs/PROJECT_CONTEXT.md en el mismo trabajo.
- Concurrencia: cada calificación tiene una `revision` propia que el servidor incrementa en cada cambio, incluida la corrección administrativa. El cliente la reenvía como `expectedRevision`. Un desfase solo se rechaza con 409 cuando la versión vigente es una corrección administrativa; si la escribió el mismo juez (resync offline), se acepta. No cambies este matiz sin actualizar test/optimistic_concurrency_revision.test.ts y la sección correspondiente de docs/ROADMAP.md.
- Un 409 de concurrencia se resuelve en `src/components/ScoreConflictDialog.tsx`, no con un error genérico. El servidor nunca elige: muestra ambas versiones y el juez decide. Si tocas ese diálogo, mantén el foco atrapado dentro del modal (WCAG 2.1.2), la salida por Escape que devuelve el foco al origen, el reflow a 320 px y el aviso `sr-only` de la diferencia. No agregues una opción resaltada por defecto: condicionaría cuál versión sobrevive.
- Una nota rechazada por 409 NO es una captura pendiente y no debe reinyectarse sobre el estado remoto en `fetchRemoteState` ni en `loadAndMergePendingQueue` (`isRejectedByConcurrency()` en `src/services/syncQueue.ts`). Su clave de idempotencia nunca entra en `processedOperations` porque el servidor devuelve antes de registrarla, así que el fallback por `(dancerId, judgeId)` la colocaría encima de la corrección administrativa en cada sondeo. Descartar el cambio son dos pasos inseparables: `api.discardRejectedScore()` retira el ítem de la cola durable y recarga. Cubierto por `test/conflict_discard_local_state.test.ts`.
- La ausencia (`POST /api/scores/absent`) pasa por el MISMO criterio de concurrencia que el resto de escritores: respeta `revision` y rechaza con 409 si la versión vigente es una corrección administrativa. Antes la pisaba en silencio. No la excluyas de la comprobación de `isAdministrativeCorrection`.
- Un guardado NORMAL no es una resolución de conflicto. El servidor NO puede deducirlo: `expectedRevision > 0` es igual en un guardado posterior al primero que en una reinscripción tras 409. Por eso el cliente envía `resolvesConflict: true` solo en `handleOverwriteWithMine`. Sin esa marca, todo guardado salía etiquetado como `score_conflict_resolved`.
- `POST /api/judge/presence` valida que el juez esté en el panel y que el participante pertenezca a la modalidad. `categoryId`/`modalityId` son la clave de agrupación de `GET /api/monitoring/judges`: si el cliente los controla, puede crear rondas fantasma u ocultar una desalineación real.
- Un traslado NO traslada ausencias ni metadatos de corrección administrativa de otro participante. La nota conserva la autoría del juez y declara su origen en `transferredFrom`.
- Antes de dar por buena una corrección, verifica que corre sobre el código vigente y no solo sobre pruebas que pasan: seis defectos de esta sesión estaban cubiertos por pruebas verdes.
- `server_db.json` sigue siendo la fuente de verdad. El adaptador SQLite (`src/server/sqliteStateStore.ts`) existe pero la migración NO se ha ejecutado sobre datos reales: no toques `server_db.json` sin copia verificada previa.
- Al ABRIR, un archivo SQLite que ya existía pero no tiene ni `state_snapshot` ni `_metadata` se RECHAZA: si se abriera con `emptyState()`, el siguiente `persist()` lo sobrescribiría y se perderían datos en silencio. Un archivo inexistente sí puede arrancar vacío. No reviertas a `emptyState()` como valor por defecto cuando `fileExistsOnStartup` es true.
- `validateSnapshotDatabase()` acepta una base con `state_snapshot` VACÍA si conserva `_metadata` de una migración previa, y en ese caso extrae por `exportSqliteToJson`. Sin esa rama, toda base creada por `migrateJsonToSqlite` se negaba a arrancar. No reviertas a "si no hay fila, error".
- Antes de ejecutar `migrateJsonToSqlite` sobre datos reales, resuelve sus 3 riesgos conocidos: `processedOperations` se guarda como blob único en `_metadata`; la verificación de conteo omite `judge_active_dancers`, `dismissed_debate_vote_ids` y `tie_resolutions`; y `exportSqliteToJson` reconstruye con `.map()` directos sin diagnóstico.
- La librería `xlsx` se carga bajo demanda con `loadXLSX()` desde src/utils/importer.ts. No la importes de forma estática en un componente: se descargaría en el arranque para todos los jueces, que solo necesitan calificar.
- Auditoría: `auditLog` en el estado del servidor es append-only. Se escribe solo con `appendAuditEntry()`. No añadas endpoints para editar ni borrar entradas, y no filtres el log dentro de `getPublicState()`: se consulta por `GET /api/audit`, restringido a admin/superadmin. Un juez no necesita el historial de correcciones ajenas.
- `GET /api/state` devuelve usuarios SIN `passwordHash`. Si alguna vez reescribes el estado completo desde ahí, conserva los hashes vigentes: si no, dejas el sistema sin acceso para nadie, incluido quien hizo la operación. Cubierto por test/restore_credentials_regression.test.ts.

## AGENT ROLE SEPARATION

This repository uses a two-agent development workflow.

### IMPLEMENTER

The IMPLEMENTER is responsible for:
- implementing requested changes;
- creating and modifying source files;
- running development tests;
- running lint and build checks;
- documenting implementation results.

The IMPLEMENTER must stop after completing the assigned implementation task.

### REVIEWER

The REVIEWER is responsible for:
- inspecting implementation changes;
- reviewing diffs;
- running tests;
- running lint/build;
- checking architecture compliance;
- checking regressions;
- identifying defects and risks;
- producing an audit report.

The REVIEWER must operate in read-only mode.

The REVIEWER must NOT:
- modify source files;
- create source files;
- delete files;
- apply automatic fixes;
- commit;
- push;
- reset;
- clean;
- checkout;
- merge;
- rebase.

### HANDOFF RULE

Only one agent may modify the working tree at a time.

Required workflow:

IMPLEMENTER
→ STOP
→ REVIEWER
→ AUDIT
→ STOP
→ IMPLEMENTER CORRECTION IF REQUIRED
→ STOP
→ REVIEWER RETEST
→ STOP

No agent may automatically start the next roadmap phase.

The human operator is the final gatekeeper for phase completion.

## Comandos

- `npm run dev`: servidor local de desarrollo en `http://localhost:3000`.
- `npm run lint`: comprobación TypeScript.
- `npm run build`: compilación de producción.
- `npm test`: pruebas unitarias y de integración de servicios (no requiere navegador instalado).
- `npm run test:browser`: prueba de navegador real con IndexedDB nativo (requiere Chromium instalado vía `npx playwright-core install chromium` o variable `CHROMIUM_PATH`).
- `npm run test:all`: ejecuta la suite completa de pruebas (unitarias, integración y navegador).

Al trabajar en cada punto, limita los cambios a ese objetivo, describe archivos modificados, riesgos y verificación realizada, y detente para revisión antes de pasar al siguiente prompt de `docs/ANTIGRAVITY_PROMPTS.md`.


<!-- Tip: Use /create-agent in chat to generate content with agent assistance -->

Define what this custom agent does, including its behavior, capabilities, and any specific instructions for its operation.