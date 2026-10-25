# PHASE 3 — STEP 3H — IMPLEMENTATION REPORT

> Estado: implementado y verificado. **Sin commit ni push.**
> Contrato: `docs/PHASE 3 — STEP 3H — ARCHITECTURE CONTRACT.md`.

## 1. Baseline

```text
HEAD = origin/main = 34bd1e65d857a09db8f6196d33678d6569d53ddf · rama main
server_db.json md5 7ea3a9cd4e475ad9a17a9b0c6e80c4f0 (intacto antes y después)
```

## 2. Workstreams ejecutados

```text
WS-A  N-1  filtrado de `scoreReviewRequests` en `getPublicState(role, userId)`      DONE
WS-B  N-2  omisión de los 5 campos privilegiados en `sanitizeRoundForRole`          DONE
WS-C  N-3  ámbito de premios CONGELADO en `POST /api/podium/tie-resolution`         DONE
WS-D  Tests deterministas N-1/N-2/N-3 (7 casos)                                     DONE
WS-E  Auditoría de seguridad independiente read-only                                DONE (0 P0/P1)
WS-F  Este informe                                                                  DONE
```

## 3. Archivos cambiados

```text
M  server.ts
?? docs/PHASE 3 — STEP 3H — ARCHITECTURE CONTRACT.md
?? test/step3h_integrity_hardening.test.ts
```

## 4. N-1 — visibilidad de `scoreReviewRequests`

```text
`getPublicState(role, userId)`:
   juez                 → solo `r.judgeId === sessionUserId` (identidad de SESIÓN)
   admin / superadmin   → todas
Se conserva `GET /api/scores/review-requests` con su semántica original (misma regla).
El estado persistido no cambia: es un recorte de proyección.
```

## 5. N-2 — campos privilegiados de ronda

```text
Para role=judge se omiten: quorumOverridden · overrideReason · overrideByUserId ·
closedByUserId · publishedByUserId.
Se conservan: status · type · name · sequenceOrder · rulesetVersionId · closedAt ·
publishedAt · membresía (`assignedJudgeIds`) · snapshot permitido · `medalScope`.
Admin/superadmin conservan los 5 campos.
Ningún componente de UI los leía (verificado).
```

## 6. N-3 — ámbito de premios congelado

```text
`POST /api/podium/tie-resolution` pasa `additionalMedalists` resuelto por la MISMA
autoridad server-side que el perfil de visibilidad: snapshot embebido o
`state.roundSnapshots[round.id]` → modalidad → categoría → 0.
Sin criterio de desempate nuevo; la deliberación humana y la autorización de panel
quedan intactas. Sin snapshot se conserva el comportamiento previo.
```

## 7. Tests

```text
test/step3h_integrity_hardening.test.ts · 7/7 PASS
  TEST-N1-01..04 visibilidad por rol · TEST-N1-05 endpoint dedicado
  TEST-N2-01..05 juez sin los 5 campos · TEST-N2-06/07 mesa los conserva
  TEST-N3-01/02 congelado manda sobre config viva · TEST-N3-03/04 panel/humano
  TEST-N3-05 ronda inexistente sigue 404
```

## 8. Verificación

```text
npm test             913/913 · 160 suites · 0 fail · 0 cancelled · 0 skipped
npm run test:all     915/915 · 162 suites · 0 fail
npm run test:browser 2/2
npm run lint         PASS
npm run build        PASS
Step 3E              52/52
Step 3F              25 suites / 180 pruebas (sin cambios)
Step 3G              step3g_* + browser (sin cambios)
```

## 9. Auditoría de seguridad (independiente, read-only)

```text
1. ¿Juez obtiene review requests ajenas?          NO (una sola proyección, fail-closed)
2. ¿Juez obtiene justificación de dispensa?       NO
3. ¿Juez obtiene IDs de actores?                  NO
4. ¿Juez obtiene closedBy/publishedBy?            NO
5. ¿Config viva pisa el ámbito congelado?         NO en el endpoint de desempate
6. ¿GATE-A cambió?                                NO (mismos campos, membresía + medalScope)
7. ¿GATE-C cambió?                                NO (frozen autoritativo)
8. ¿Información visible se amplió?                NO (solo se estrechó)
REMAINING P0/P1: none
```

## 10. Persistencia

```text
schemaVersion 3 (sin cambios) · whitelist 26 (sin cambios) · sin migración
JSON sigue siendo Source of Truth · SQLite test-only · `server_db.json` intacto
```

## 11. Riesgos y diferidos

```text
P2 (no bloqueantes, documentados)
  · `round_version_conflict` devuelve `currentRound` completo; hoy solo rutas admin
    pueden dispararlo (si un día una mutación de juez lo dispara, filtrar).
  · Vistas de exportación admin siguen calculando empates con config viva (display).
  · `/api/rounds/:id/qualification` entrega `rule.maxQualifiers` a un juez del panel
    en rondas publicadas (dato de resultado 3F; decisión de contrato pendiente).
DEFERRED-3H-01..06 según contrato (auditoría de lecturas, competitions list,
deuda documental 3G, `_metadata.source_hash`, capacidades diferidas de 3E/3F/3G).
```

## 12. Git

```text
Sin commit · sin push · staging vacío · 1 modificado + 2 nuevos
```

## 13. Veredicto

```text
READY / CLOSED
```

AC-3H-01..17 cumplidos; sin P0 ni P1; gates 3E/3F/3G intactos; persistencia sin cambios;
`server_db.json` intacto. Cierre de Git pendiente de autorización explícita.
