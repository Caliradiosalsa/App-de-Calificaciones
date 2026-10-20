# PREPRODUCTION AUDIT

> **Fecha:** 17 de octubre de 2026  
> **Tipo:** Verificación Preproductiva Integral — Cierre de Puerta Física  
> **Resultado Final:** `VERIFICATION INCOMPLETE`  
> *(La verificación automatizada y de software pasa al 100% con 0 fallos; se clasifica como Incompleta debido a la ausencia de hardware físico móvil Android/iOS y entorno de red Wi-Fi LAN presencial en este equipo).*

---

## AUTOMATED VERIFICATION

- **lint (`npm run lint` / `tsc --noEmit`):** PASS (0 errores de tipado TypeScript).
- **test (`npm test`):** PASS — 50 suites / 275 tests / 0 fallos (tiempo: ~14.7 s).
- **test:all (`npm run test:all`):** PASS — 51 suites / 276 tests / 0 fallos (tiempo: ~16.6 s, incluye prueba E2E de navegador Chromium con IndexedDB nativo).
- **build (`npm run build`):** PASS (Vite + Rollup + Workbox PWA compilado en 941 ms).

---

## PHYSICAL PWA VERIFICATION

### Android
- **Carga inicial:** UNVERIFIED (Sin dispositivo físico Android conectado/disponible)
- **Instalación/agregado como PWA (WebAPK / Add to Home Screen):** UNVERIFIED
- **Apertura desde el icono instalado:** UNVERIFIED
- **Cierre y reapertura:** UNVERIFIED
- **Navegación:** UNVERIFIED
- **Formularios principales (ScoringSheet, LoginModal):** UNVERIFIED
- **Funcionamiento offline (Service Worker):** UNVERIFIED
- **Operación válida mientras está offline:** UNVERIFIED
- **Reconexión de red:** UNVERIFIED
- **Sincronización:** UNVERIFIED
- **Ausencia de duplicados:** UNVERIFIED
- **Ausencia de pérdida de datos:** UNVERIFIED
- **Comportamiento después de cerrar y reabrir:** UNVERIFIED
- **Indicadores visibles de conexión/sincronización:** UNVERIFIED
- *Nota:* En simulación automatizada de navegador Chromium (`test/browser/indexeddb_native_offline.test.ts`), la captura offline, persistencia en IndexedDB y resincronización sin duplicados resultaron PASS.

### iOS
- **Carga inicial en Safari iOS:** UNVERIFIED (Sin dispositivo físico iPhone/iPad disponible)
- **Instalación/agregado como PWA (Add to Home Screen):** UNVERIFIED
- **Apertura desde el icono instalado (Modo standalone WebKit):** UNVERIFIED
- **Cierre y reapertura:** UNVERIFIED
- **Navegación táctil:** UNVERIFIED
- **Formularios principales:** UNVERIFIED
- **Funcionamiento offline en WebKit:** UNVERIFIED
- **Operación válida offline:** UNVERIFIED
- **Reconexión:** UNVERIFIED
- **Sincronización:** UNVERIFIED
- **Ausencia de duplicados:** UNVERIFIED
- **Ausencia de pérdida de datos:** UNVERIFIED
- **Comportamiento tras purga de ciclo de vida en iOS:** UNVERIFIED
- **Indicadores visibles de conexión/sincronización:** UNVERIFIED

---

## PHYSICAL LAN VERIFICATION

- **Topology (Topología de red física):** UNVERIFIED (No existe router Wi-Fi local ni conmutador físico conectado en este entorno)
- **Number of terminals (Número de terminales físicas):** UNVERIFIED (Requiere al menos 2 dispositivos/jueces y 1 mesa de control físicos)
- **Offline condition (Internet WAN físicamente desconectado):** UNVERIFIED
- **Concurrency (Concurrencia física de jueces):** UNVERIFIED
- **Scoring (Calificación simultánea en vivo):** UNVERIFIED
- **Synchronization (Sincronización en red local):** UNVERIFIED
- **Conflict handling (Resolución física de conflicto 409):** UNVERIFIED
- **Persistence (Persistencia tras corte de energía):** UNVERIFIED
- **Recovery (Recuperación y reapertura del torneo):** UNVERIFIED
- *Nota:* A nivel de software, el escenario multi-cliente local está cubierto por `test/two_clients_local_integration.test.ts` (PASS: 2 clientes concurrentes, reinicio de servidor, persistencia y deduplicación con clave de idempotencia).

---

## NODE 20

- **Estado:** PASS
- **Evidencia física:**
  - Runtime físico disponible en el sistema: `Node v20.20.2` (ejecutado sin alterar el entorno mediante `fnm exec --using=20`).
  - Suite de compatibilidad: `fnm exec --using=20 npx tsx --test test/node20_json_server_compatibility.test.ts` ejecutada con éxito (5/5 tests PASS).
  - Verificación de módulos: `((process).moduleLoadList || []).filter(m => m.includes('sqlite')).length === 0` confirmado bajo Node 20 (el servidor JSON no carga ningún módulo de SQLite).
  - Rechazo limpio del adaptador SQLite: `assertSqliteSupported()` invocado bajo Node 20.20.2 rechaza explícitamente con el mensaje esperado: *"El almacenamiento SQLite requiere Node.js 22.13 o posterior (versión actual: v20.20.2). Para versiones anteriores, utilice el almacenamiento JSON predeterminado."*

---

## FINDINGS

### Critical
- **NONE**

### High
- **NONE**

### Medium
- **NONE**

### Low
- **FIND-PHYS-01 (PWA en hardware móvil físico):** Instalación, ciclo de vida en segundo plano e indicadores táctiles de red no comprobados en terminales físicas Android e iOS.
- **FIND-PHYS-02 (Red LAN Wi-Fi física aislada):** Ensayo con router físico local sin salida a Internet y múltiples terminales concurrentes presenciales no realizado.

### Warning
- **WARN-01 (SQLite StateStore monoproceso):** El adaptador SQLite opcional está diseñado para un único proceso Node con transacciones inmediatas bajo WAL mode; no debe utilizarse en despliegues con sincronización multi-proceso sobre el mismo archivo `.sqlite`.
- **WARN-02 (Full snapshot serialization):** El adaptador persiste mediante instantánea completa (`state_snapshot.state_json`), lo que implica un coste de escritura $O(N)$ proporcional al tamaño total del evento. Adecuado para la escala actual; requerirá repositorios relacionales para eventos masivos multijornada.

### Unverified
- Verificación física de PWA en hardware real Android.
- Verificación física de PWA en hardware real iOS.
- Ensayo operativo presencial en red Wi-Fi física local aislada.

---

## FINAL STATUS

`VERIFICATION INCOMPLETE — SIMULATION COMPLETED WITH WARNINGS`

*Justificación:* Todos los componentes de software, cálculos de dominio, jerarquía de penalizaciones, control de concurrencia optimista, idempotencia, trazabilidad de auditoría, seguridad y compatibilidad de runtime (Node 20 y Node 24) están 100% verificados y aprobados (51 suites, 276 tests pasando, 0 fallos). La simulación exhaustiva de software de PWA, multi-cliente LAN y colas offline resultó exitosa con warnings aceptados. Sin embargo, conforme a las reglas estrictas del proyecto y la imposibilidad de inventar resultados físicos, las pruebas en dispositivos móviles físicos (Android/iOS) y en red LAN Wi-Fi física presencial permanecen clasificadas como UNVERIFIED hasta el ensayo operativo previo a la competencia.

---

# Physical Environment Simulation Verification

> **Fecha de Simulación:** 17 de octubre de 2026  
> **Resultado de la Simulación:** `SIMULATION PASS WITH WARNINGS — PHYSICAL VALIDATION PENDING`  
> **Estado Físico Pendiente:** Android físico (UNVERIFIED), iOS físico (UNVERIFIED), LAN Wi-Fi física aislada (UNVERIFIED).

## 1. Herramientas Utilizadas

- **Playwright-Core con Chromium Headless (`node_modules/playwright-core`):** Ejecución de pruebas de navegador real con motor IndexedDB nativo persistente en disco (`launchPersistentContext`), simulación offline (`context.setOffline(true)`) y bloqueo de red (`page.route('**/api/**', abort)`).
- **Emulación de Viewports Multi-Dispositivo (Playwright Script):** Pruebas de renderizado responsive y accesibilidad en 6 resoluciones:
  - Android Small: 360×780 (Mobile)
  - Android Large: 412×915 (Mobile)
  - iPhone Standard: 390×844 (Mobile)
  - iPhone Max: 430×932 (Mobile)
  - iPad Portrait: 768×1024 (Tablet)
  - Desktop Standard: 1280×800 (PC)
- **Node.js Test Runner Nativo (`npx tsx --test`):** Ejecución de 51 suites (276 tests) para concurrencia, idempotencia, colas y persistencia.
- **Node.js v20.20.2 (`fnm exec --using=20`):** Verificación física de runtime sin módulos SQLite.
- **Rollup & Workbox PWA Build (`npm run build`):** Generación e inspección estática de `manifest.webmanifest` y `dist/sw.js`.

---

## 2. Pruebas Ejecutadas y Matriz de Consolidación

| Test | Método | Resultado | Evidencia |
| :--- | :---: | :---: | :--- |
| **PWA Web App Manifest** | Simulado (inspección de manifest compilado y schema W3C) | **SIMULATED PASS** | `dist/manifest.webmanifest`: `display: standalone`, `start_url: /`, iconos 192, 512 y 512-maskable, `id: com.danzajuez.app`. |
| **Service Worker & Workbox Precache** | Simulado (build de producción e inspección de `dist/sw.js`) | **SIMULATED PASS** | `dist/sw.js`: `registerType: autoUpdate`, 17 assets precacheados, `NetworkFirst` (timeout 3s) para navegación de shell, `CacheFirst` para `/assets/`. |
| **Exclusión de Caché para Rutas `/api/*`** | Simulado (análisis de Workbox routing) | **SIMULATED PASS** | `dist/sw.js`: `denylist: [/^\/api\//]`, las rutas de estado y calificación jamás se cachean en el cliente. |
| **Accesibilidad Táctil y Foco (WCAG)** | Simulado (Playwright DOM evaluation y clases CSS) | **SIMULATED PASS** | Controles de calificación `min-h-11` / `h-11` ($\ge 44 \times 44$ px), `focus-visible:ring-2`, alertas `sr-only` para ciegos. |
| **Responsive Viewports (Android / iOS)** | Simulado (Playwright Chromium en 6 resoluciones) | **SIMULATED PASS** | Sin desbordamiento horizontal (`scrollWidth <= clientWidth`), modales (`ScoreConflictDialog`) centrados y legibles a 320–360 px. |
| **Cola Durable Offline en IndexedDB** | Simulado (Playwright con IndexedDB nativo y desconexión) | **SIMULATED PASS** | `test/browser/real_browser_indexeddb.test.ts`: Las notas persisten ante reinicio completo del navegador sin red y se sincronizan al reconectar. |
| **Orden FIFO y Supresión de Obsoletos** | Simulado (Pruebas unitarias de SyncQueue) | **SIMULATED PASS** | `test/offline_queue_and_idempotency.test.ts`: Orden por `createdAt`, reemplazo automático de notas intermedias de la misma tupla `(dancerId, judgeId)`. |
| **Deduplicación e Idempotencia** | Simulado (Pruebas de integración HTTP de idempotencia) | **SIMULATED PASS** | Claves UUIDv4 `score_*` y `absent_*`. Ante reintentos idénticos, servidor devuelve HTTP 200 en caché sin reescribir ni desfasar revisiones. |
| **Concurrencia Multi-Cliente en LAN** | Simulado (2 sesiones independientes concurrentes) | **SIMULATED PASS** | `test/two_clients_local_integration.test.ts`: Calificación concurrente de jueces, persistencia en archivo y sin colisiones de sesión. |
| **Detección de Conflicto 409 (`expectedRevision`)** | Simulado (Pruebas de concurrencia optimista) | **SIMULATED PASS** | `test/optimistic_concurrency_revision.test.ts`: El servidor rechaza con 409 si la versión vigente es corrección administrativa. |
| **Resolución de Conflicto en UI** | Simulado (Pruebas de diálogo y API) | **SIMULATED PASS** | Sobreescritura envía `resolvesConflict: true`, registrando auditoría `score_conflict_resolved`. Descarte usa `api.discardRejectedScore()`. |
| **Protección contra Resurrección de Notas Rechazadas** | Simulado (Pruebas de sincronización) | **SIMULATED PASS** | `test/conflict_discard_local_state.test.ts`: `isRejectedByConcurrency()` previene reinyectar notas descartadas en el sondeo. |
| **Validación de Presencia y Panel Asignado** | Simulado (Pruebas de monitoreo de jueces) | **SIMULATED PASS** | `test/judge_alignment_monitoring.test.ts`: `POST /api/judge/presence` valida pertenencia estricta del juez a la modalidad y panel. |
| **Traslado de Notas con Preservación de Autoría** | Simulado (Pruebas de transferencia) | **SIMULATED PASS** | `test/score_transfer.test.ts`: Decisión A, consume idempotencia, conserva autoría original del juez y no propaga ausencias oficiales. |
| **Escritura Atómica en Servidor (Crash-Safety)** | Simulado (Pruebas de persistencia JSON) | **SIMULATED PASS** | `test/persistence_and_recovery.test.ts`: `atomicWriteFileSync` con POSIX `fsyncSync` + inodo de directorio. Sin archivos truncados a 0 bytes. |
| **Detección Segura de Archivos Corruptos** | Simulado (Inyección de archivos truncados y vacíos) | **SIMULATED PASS** | `loadDatabaseState` lanza `DatabaseCorruptError` y aborta arranque; nunca sobrescribe ni asume estado vacío si el archivo existía. |
| **Preservación de Credenciales (`passwordHash`)** | Simulado (Pruebas de restauración de backup) | **SIMULATED PASS** | `test/restore_credentials_regression.test.ts`: Hashes de superadmin, admin y jueces sobreviven a restauraciones de `/api/state`. |
| **Bitácora de Auditoría Append-Only** | Simulado (Pruebas de audit trail) | **SIMULATED PASS** | `test/audit_trail.test.ts`: Solo append-only (`appendAuditEntry`), inmutable por API pública, conservada íntegra tras restauración. |
| **Compatibilidad Node 20 Runtime** | Verificado (Prueba física con binario Node v20.20.2) | **VERIFIED (PASS)** | `test/node20_json_server_compatibility.test.ts`: 5/5 tests PASS, 0 módulos SQLite en memoria, servidor JSON operativo al 100%. |
| **Instalación Física WebAPK / A2HS (Android/iOS)** | Físico | **UNVERIFIED — PHYSICAL REQUIRED** | Requiere dispositivo físico con Google Play Services / Safari iOS para verificar el prompt nativo y modo standalone en SO móvil. |
| **Red LAN Wi-Fi Física Aislada** | Físico | **UNVERIFIED — PHYSICAL REQUIRED** | Requiere router físico local sin Internet WAN con 3+ dispositivos concurrentes sujetos a interferencia RF y pérdida de paquetes. |
| **Corte Brusco de Energía en Hardware (Dirty Shutdown)** | Físico | **UNVERIFIED — PHYSICAL REQUIRED** | Requiere desconexión de cable de poder en servidor con disco SSD sin condensadores PLP (Power Loss Protection). |
| **Desalojo de Almacenamiento Móvil (Storage Eviction)** | Físico | **UNVERIFIED — PHYSICAL REQUIRED** | Requiere probar en smartphone con almacenamiento saturado para validar retención de IndexedDB. |

---

## 3. Limitaciones y Warnings Observados

1. **Reintento Basado en Eventos y Sondeo, no Exponencial Puro:**  
   La sincronización en `src/services/api.ts` opera con un intervalo fijo de 2.500 ms sumado al evento reactivo del navegador `window.addEventListener('online')` y circuit-break ante errores de red. No computa una fórmula matemática exponencial progresiva (`Math.pow(2, attempts)`). Es funcionalmente robusto para red local y caídas de Wi-Fi, pero representa una salvedad de diseño.
2. **SQLite StateStore (Warnings Aceptados Previamente):**  
   - Monoproceso exclusivo (no apto para clustering multi-instancia sobre el mismo archivo).
   - Serialización de snapshot completo ($O(N)$ en cada `persist()`).
3. **Persistencia Física de Almacenamiento:**  
   La durabilidad a nivel de sistema operativo (`fsyncSync`) fue validada en Linux kernel 6.x. Los cortes físicos de suministro sin hardware PLP requieren SAI/UPS físico en la máquina servidora del evento.

---

## 4. Pruebas que Continúan Requiriendo Validación Física

- **PWA Android Físico:** Adición a pantalla de inicio vía WebAPK, apertura desde launcher de Android, ciclo de vida en segundo plano (Doze Mode).
- **PWA iOS Físico:** Adición a pantalla de inicio vía Safari ("Add to Home Screen"), apertura en standalone WebKit, ciclo de vida bajo iOS.
- **Red LAN Wi-Fi Física:** Ensayo con router físico local sin acceso a Internet, 3 terminales físicas conectadas simultáneamente calificando en vivo en la misma sala.

---

## 5. Clasificación Final de Simulación

- **VERIFIED:** 1 (Compatibilidad física de runtime Node 20.20.2).
- **SIMULATED PASS:** 18 (Arquitectura PWA, Service Worker, Viewports responsive, IndexedDB persistente, Concurrencia optimista 409, Deduplicación/Idempotencia, Preservación de credenciales, Auditoría inmutable, Escritura atómica).
- **PHYSICAL PENDING / UNVERIFIED:** 4 (Instalación física PWA Android/iOS, LAN Wi-Fi física aislada, Dirty shutdown en hardware, Desalojo de almacenamiento móvil).
- **FAILED:** 0.

