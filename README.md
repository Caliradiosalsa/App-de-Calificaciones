# DanzaJuez — sistema de calificación de competencias

Aplicación en etapa inicial para registrar y revisar calificaciones de competencias de baile. Debe configurarse para distintos festivales, ritmos, categorías, modalidades, rondas y rúbricas. Las notas, los resultados y las reglas de empate se calculan para la ronda seleccionada; una nota histórica sin ronda solo se atribuye a la ronda legacy predeterminada, no a todas las rondas de la modalidad. El reglamento del Festival Mundial de Salsa de Cali se toma como referencia de ejemplo, no como estructura universal.

## Ejecutar localmente

Requisitos: Node.js 20.19+ (o 22.12+) y npm. La configuración actual utiliza Vite 8.

```bash
npm install --legacy-peer-deps
npm run dev
```

La instalación con npm requiere `--legacy-peer-deps` porque las versiones actuales declaradas de Vite y esbuild tienen un conflicto de peer dependencies. La primera ejecución crea `server_db.json` junto al código y guarda allí el estado local. Ese archivo contiene datos de la aplicación; no lo publiques ni lo compartas si tiene información real. Para reiniciar los datos de demostración, detén el servidor y elimina `server_db.json` solo si estás seguro de que no contiene datos que necesites.

Para abrir el servidor desde otro dispositivo de la misma red local, usa la dirección IP local de este computador y el puerto `3000`. Eso permite comunicación en la LAN sin internet, pero requiere que ambos dispositivos estén conectados a esa red. Sin red compartida cada dispositivo conserva su propio almacenamiento local y no puede ofrecer sincronización en tiempo real.

## Pruebas y verificación

El proyecto separa las pruebas unitarias y de integración de servicios de las pruebas de navegador real con persistencia en IndexedDB nativo:

- `npm test`: ejecuta todas las pruebas unitarias, de cálculo, permisos, sesiones e integración local de dos clientes concurrentes. Es rápido y no requiere un navegador instalado.
- `npm run test:browser`: ejecuta la prueba de navegador real con Chromium y almacenamiento nativo en IndexedDB. Valida que una calificación capturada sin conexión sobrevive al cierre total del navegador y conserva intacta su clave de idempotencia al reabrirse.
- `npm run test:all`: ejecuta la suite completa (pruebas unitarias + navegador).

Los scripts descubren archivos `.test.ts` mediante `scripts/run-tests.mjs`, sin depender de expansión de comodines del shell. La ejecución completa de las pruebas requiere Node.js 22.13 o posterior porque la suite incluye pruebas de migración SQLite con `node:sqlite`; el servidor con persistencia JSON sigue siendo compatible con Node.js 20.19 o posterior.

### Requisitos para la prueba de navegador (`npm run test:browser`)

Para ejecutar la prueba de navegador en una máquina de desarrollo o en CI:
1. Instalar el binario de Chromium con el CLI de `playwright-core` (declarado en `devDependencies`):
   ```bash
   npx playwright-core install chromium
   ```
2. Alternativamente, definir la variable de entorno `CHROMIUM_PATH` apuntando a un binario compatible de Chromium o Chrome:
   ```bash
   CHROMIUM_PATH=/usr/bin/google-chrome npm run test:browser
   ```
Si Chromium no está disponible en el entorno, la prueba falla explícitamente con instrucciones claras de instalación sin omitirse en silencio.

### Gestor de paquetes y lockfile

El proyecto adopta **Node.js (20.19+ o 22.12+) y npm** como su entorno y gestor de paquetes estándar y documentado.
- La ruta oficial de instalación es `npm install --legacy-peer-deps`, que utiliza y mantiene sincronizado `package-lock.json`.
- El archivo `bun.lock` presente en la raíz del repositorio proviene del andamiaje inicial del template y se conserva intacto para evitar alteraciones accidentales del historial Git, pero el flujo operativo y de CI oficial utiliza exclusivamente `npm` y `package-lock.json`.

> [!NOTE]
> Las pruebas automatizadas de integración local verifican la interacción de dos clientes concurrentes contra el servidor en `127.0.0.1`. No sustituyen el ensayo en hardware físico con dispositivos móviles y router Wi-Fi sin acceso a internet (WAN), el cual debe realizarse manualmente según el protocolo documentado.

## PWA y funcionamiento sin conexión

La app se compila como PWA instalable. El service worker se genera en `npm run build`
(`vite-plugin-pwa`, `registerType: 'autoUpdate'`) y solo existe en la build de producción:
en `npm run dev` no hay caché ni service worker, porque el servidor de desarrollo sirve el
frontend directamente.

Estrategia de caché:

| Recurso | Estrategia | Motivo |
| :--- | :--- | :--- |
| Navegación (shell) | `NetworkFirst`, 3 s de margen | Con red manda siempre el HTML del servidor |
| `/assets/*` (bundles) | `CacheFirst`, 30 días | Llevan hash en el nombre, se versionan solos |
| `/api/*` | **Sin caché** | El estado de competencia nunca se sirve desde caché |

Los datos de competencia nunca se sirven desde la caché del service worker. Si el
dispositivo pierde la red, la app abre y se ve el shell, pero **no se muestran notas ni
podios de origen local**: esos llegan por la cola durable de `src/services/storage.ts` y
`src/services/syncQueue.ts`, que marca cada operación como pendiente, confirmada o
rechazada. Nunca se presenta como sincronizada una escritura sin confirmar.

Una nota rechazada por conflicto de concurrencia (409) es un caso aparte: el servidor tiene
otra versión vigente de esa misma calificación, así que el valor local no se reinserta nunca
sobre el estado remoto, ni al arrancar ni en el sondeo. El juez decide en
`src/components/ScoreConflictDialog.tsx`: o bien carga la versión del servidor y su nota sale
de la cola local, o bien la reinscribe sobre la revisión vigente. El intento rechazado queda
registrado en la bitácora de auditoría del servidor.

Iconos: `icon-192.png`, `icon-512.png`, `icon-180.png` (apple-touch-icon) e
`icon-512-maskable.png`, generados desde `public/icon.svg`.

> [!NOTE]
> La instalación y la actualización se han verificado solo con Chromium headless. Falta
> el ensayo en iOS Safari y en navegadores de móvil reales, y comprobar el
> comportamiento al actualizar una PWA que ya tenía caché en un dispositivo instalado.

## Estado actual

Este directorio está conectado al repositorio GitHub `Caliradiosalsa/App-de-Calificaciones`, en `main` siguiendo `origin/main`. El código base local parte del commit `87692645e59fc7c137e13904f8e527dbd43d04db` (`feat(3i): complete tie resolution invalidation and result integrity`). Los documentos de contexto y roadmap (`docs/ROADMAP.md`, `docs/PROJECT_CONTEXT.md`) y los contratos e informes de cada etapa están versionados en ese mismo commit.

La app existente es React + TypeScript + Vite, servida por Express. La vista local es útil para explorar la fase inicial; aún no debe usarse para una competencia oficial: las reglas oficiales de puntuación, desempate, ausencia y cierre siguen pendientes de aprobación del comité organizador (`docs/PROJECT_CONTEXT.md` §6). La autenticación, la sincronización de cambios concurrentes y la operación PWA sin red requieren trabajo. La **integridad del podio** avanzó en Step 3I: la resolución de empate dejó de ser una autorización permanente (firma material del resultado, estados persistidos `active`/`superseded`/`invalidated`, guarda de finalización antes de publicar, ámbito premiado congelado en la exportación). Siguen abiertos el diferido `DEFERRED-3I-08` (corrección administrativa sobre una ronda ya publicada, sin guarda de estado) y los hallazgos de integridad registrados en `docs/ROADMAP.md` bajo el Discovery de la etapa siguiente, cuyo alcance todavía no está definido.

## Documentación de trabajo

- [`AGENTS.md`](AGENTS.md): instrucciones para Antigravity y otros agentes.
- [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md): objetivo, roles, reglas y estado del código.
- [`docs/ROADMAP.md`](docs/ROADMAP.md): proceso completo, por etapas y con criterios de salida.
- [`docs/ANTIGRAVITY_PROMPTS.md`](docs/ANTIGRAVITY_PROMPTS.md): prompts para ejecutar punto por punto.

Empieza en el prompt 0 y revisa cada resultado antes de ejecutar el siguiente. No pegues todos los prompts en una sola ejecución.
