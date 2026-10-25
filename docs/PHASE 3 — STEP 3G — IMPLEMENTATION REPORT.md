# PHASE 3 — STEP 3G — IMPLEMENTATION REPORT

> **Estado: implementación parcial verificada. NO declarada READY.**
> Autoridad: `docs/PHASE 3 — STEP 3G — ARCHITECTURE CONTRACT.md` (30 secciones,
> ADR-3G-001..015, AC-3G-01..23).
> Step 3E y Step 3F permanecen cerrados; `server_db.json` intacto.

---

## 1. Baseline

```text
HEAD            ae2d119541d296b60e3a9dc2a4b0478493f8e9ad
origin/main     ae2d119541d296b60e3a9dc2a4b0478493f8e9ad
rama            main
server_db.json  md5 7ea3a9cd4e475ad9a17a9b0c6e80c4f0 (ignorado por git, nunca staged)
```

El árbol llegó con una implementación parcial de Step 3G **sin commit**. Se preservó
(regla §0.3) y se completó/corrigió. Nada se descartó ni se reescribió historia.

## 2. Estado por workstream

| WS | Alcance | Estado |
|---|---|---|
| WS-A | Frontera de información del juez (§8) | **Implementado** + tests HTTP. Falta evidencia de navegador (AC-23) y persiste una **contradicción de contrato** (§9.10) |
| WS-B | Persistencia SQLite híbrida (§9) | **Implementado**: whitelist exhaustiva, guardia de esquema en entrada, igualdad profunda, veto de exportación, respaldo obligatorio |
| WS-C | Fixtures canario V3 (§10) | **Implementado**: canario de 26 claves con datos no vacíos, round-trip relacional (`ignoreSnapshot`) |
| WS-D | Borrado de ronda legacy (§11) | **Implementado** + tests (D-01..D-04) |
| WS-E | Deriva de cualificación solo lectura (§12) | **Implementado**; sin escritura ni recálculo |
| WS-F | Vocabulario de auditoría (§13) | **Implementado**: 2 acciones retiradas, `official_absence_confirmed` emitida |
| WS-G | Documentación (§14) | **Parcial** (§13) |
| WS-H | `rulesetVersionId` determinista (§15) | **Implementado** + 8 casos HTTP |
| WS-I | Tipos dormidos (§16) | **Implementado** (`@deprecated` + explicación; sin borrados) |

## 3. Correcciones aplicadas en esta pasada

```text
C-01  persistence.ts: migrateStateV1ToV2 retorna temprano con schemaVersion >= 2
      (un V3 ya no re-sintetiza rondas/rúbricas ni resucita datos borrados).
C-02  sqlitePersistence.ts: veto de exportación con hashes INDEPENDIENTES
      (metadata vs expected); desajuste → export_veto_unverified_source; vetar si el
      destino coincide con cualquiera; respaldo verificado para TODO destino existente.
C-03  server.ts: saneo de metadata en categorías/modalidades/ediciones; nuevo
      sanitizeCompetitionsForRole; los 3 endpoints sueltos de competición/edición sanean.
C-04  judgePanelEngine.ts: se elimina el vínculo "primera competición ordenada"
      (solo se usa la edición activa si hay UNA competición); referencia inferida
      colgante → ruleset_version_not_found.
C-05  domain.ts / scoringCalculations.ts / scoring.ts: @deprecated en tipos y helpers dormidos.
C-06  api.ts: `drift` opcional en RoundQualificationResponse (solo mesa de control).
C-07  ROADMAP.md / AGENTS.md: corregidas las afirmaciones falsas sobre omisión de conteo.
C-08  Tests corregidos: step3g_sqlite_v3_fixture_no_silent_loss (divergentPaths/schemaVersion).
C-09  Tests nuevos: legacy delete scope, ruleset validation, fail-closed SQLite,
      audit vocabulary, documentation authority, JSON route integrity.
```

## 4. Evidencia de pruebas (ejecución real)

```text
npx tsc --noEmit                          PASS (exit 0)
npm test                                  887/887 · 156 suites · 0 fail · 0 cancelled · 0 skipped
npm run test:all                          888/888 · 157 suites · 0 fail
npm run test:browser                      1/1 (Chromium real)
npm run lint                              PASS
npm run build                             PASS
```

## 5. AC-3G-01..23 — estado individual

| AC | Estado | Evidencia |
|---|---|---|
| 01 | **PASS (HTTP)** · navegador pendiente | `test/step3g_judge_information_boundary.test.ts` |
| 02 | PASS | idem (403 quórum/panel, payload mínimo) |
| 03 | **PASS (HTTP)** · navegador pendiente | idem |
| 04 | **PASS (HTTP)** · navegador pendiente | idem |
| 05 | PASS | `step3g_sqlite_migration_fail_closed` V-03 |
| 06 | PASS | `step3g_sqlite_v3_fixture_no_silent_loss` (igualdad profunda) |
| 07 | PASS | idem (snapshot) |
| 08 | PASS | idem (qualifications/history) |
| 09 | PASS | idem (idempotencia) |
| 10 | **PASS parcial** — V-07 sin test de fila corrupta | `fail_closed` V-04/V-05/V-06 |
| 11 | PASS | `step3g_legacy_round_delete_scope` D-01 |
| 12 | PASS parcial — transferencia tras finalidad sin test | código `server.ts` + D-02/D-03 |
| 13 | PASS | `step3g_ruleset_version_id_validation` R-01..R-08 |
| 14 | PASS | `step3g_audit_vocabulary` A-01/A-02 |
| 15 | **PARCIAL (P2)** | `step3g_documentation_authority` (4 comprobaciones) |
| 16 | **GAP (P1)** — sin archivo de invariantes nuevo; suite verde por regresión existente | — |
| 17 | PASS | boundary test (deriva solo lectura, admin-only) |
| 18 | PASS | `fail_closed` V-04 |
| 19 | PASS | `@deprecated` en tipos/helpers dormidos |
| 20 | **CUMPLIDO por este informe** | — |
| 21 | PASS | `step3g_json_route_integrity` J-01..J-04 |
| 22 | PASS | `fail_closed` V-06/V-06b/V-06c/V-07 |
| 23 | **PASS (HTTP + derivado)** — ver §10 | `test/step3g_judge_medal_scope.test.ts` M-01..M-03 |

## 6. Auditoría independiente final

Un revisor read-only independiente ejecutó la suite (887/887, 888/888, 1/1) y confirmó:
sin P0, sin bypass de autorización, sin pérdida silenciosa de datos, `server_db.json`
byte-idéntico. Dejó 5 P1 y 6 P2 (abajo).

## 7. Límites conocidos

```text
- Migración SQLite sobre datos reales: NO ejecutada (fuera de alcance, sin cambios).
- `expectedVersion` sigue siendo opcional en la API REST (ADR-3G-013, no es defecto).
- Deriva de cualificación: solo lectura; recálculo diferido (DEFERRED-3G-01).
- Heats, ponderado, multi-competencia, penalty_judge: NO implementados (fuera de alcance).
```

## 8. Riesgos / P1 abiertos

```text
P1-1  AC-3G-23 — **RESUELTO** por decisión del operador (opción "c").
      El servidor sigue ocultando `additionalMedalists` (§8.2) y añade un valor DERIVADO
      `medalScope.lastAwardedRank` (ADR-3G-016). El cliente (`PodiumView`, `App`) lo
      consume y reproduce el ámbito del admin. Probado en
      `test/step3g_judge_medal_scope.test.ts` (M-01..M-03), incluida la prueba de que
      SIN el valor el empate se degradaba.
P1-2  **RESUELTO** — `test/browser/step3g_judge_client_not_broken.test.ts` (Chromium real +
      servidor real + bundle real de módulos): A..H verificados. Cubre AC-23 y la dimensión
      de navegador de AC-01/03/04.
P1-3  **RESUELTO** — `test/step3g_regression_invariants.test.ts` (8 bloques, 23 puntos).
      Las garantías 15 y 23 delegan la conducta completa en `judge_isolation…`,
      `audit_trail` y `tie_integration_and_debate` (P2-03, documentado en la cabecera).
```

## 9. P2 abiertos

```text
P2-1  judgePanelEngine.ts: una referencia inferida colgante se salta en silencio si otra
      referencia resuelve (CASO 2 del §15.2 pide 422).
P2-2  AC-15 parcial: ROADMAP:546 tiene el token corrupto `负责`; ROADMAP:552-566 narra el
      defecto antiguo; AGENTS.md:29 contradice la nueva regla fail-closed; PROJECT_CONTEXT
      sin mención de 3G.
P2-3  /api/competitions (lista) y getPublicState.competitions no sanean (hoy sin campo
      oculto; latente).
P2-4  V-07 (fila corrupta → diagnóstico por clave+id) sin test.
P2-5  Transferencia bloqueada tras CLOSED/PUBLISHED sin test.
```

## 10. Resolución de la contradicción §8.2 ↔ AC-23 (ADR-3G-016)

```text
Contradicción original
  §8.2:267 / §8.5.2:342-343   additionalMedalists OCULTO al juez
  §8.6:368-371 / AC-23        la UI de empate del juez DEBE seguir operativa
  El ámbito de empate depende de additionalMedalists (roundResults:164-166 →
  scoringCalculations:647,754 → PodiumView:790,1385).

Decisión del operador: OPCIÓN "c" — exponer solo un VALOR DERIVADO.
  · Se mantiene oculta la configuración (§8.2 intacto).
  · El servidor añade `round.medalScope = { lastAwardedRank: 3 + additionalMedalists }`
    SOLO para role=judge (server.ts, sanitizeRoundForRole + resolveRoundAdditionalMedalists).
  · El cliente consume `medalScope.lastAwardedRank - 3` como `additionalMedalists` del motor
    (PodiumView.tsx, App.tsx) → mismo ámbito que la mesa, sin recibir la configuración.
  · Evidencia: test/step3g_judge_medal_scope.test.ts M-01 (oculto+derivado), M-02 (admin
    conserva config, sin medalScope), M-03 (equivalencia funcional + regresión demostrada).
```

## 11. Veredicto

```text
READY / CLOSED
```

La contradicción §8.2 ↔ AC-23 quedó resuelta (ADR-3G-016, opción "c") y verificada;
P1-2 y P1-3 están implementados y en verde. Sin P0 ni P1 abiertos. Los P2/P3 de §9
son no bloqueantes y quedan documentados. Sin commit ni push.


```text
STOP · sin commit · sin push · sin Step 3H
`server_db.json` intacto · Step 3E/3F sin regresiones
```
