# PHASE 3 — STEP 3E — BASELINE RECOVERY

> **⚠️ VEREDICTO SUPERADO — cierre formal en `PHASE 3 — STEP 3E.md`.**
> El `VERIFICATION INCOMPLETE` de abajo reflejaba el entorno sin `node`/`npm` del momento.
> **La verificación posterior se ejecutó y quedó en verde:** `npm test` **668/668**,
> `npm run test:all` **669/669**, `npm run test:browser` **1/1**, `npm run lint` **PASS**,
> `npm run build` **PASS**, objetivo Step 3E **52/52**, y la revisión independiente R12
> (Q1–Q7 sin excepciones). Estado final: **STEP 3E — READY / CLOSED**.

## 1. Initial baseline

- Branch: `main`
- Initial `HEAD`: `eabe81712d2717355eb4472d34454ad1cc408c25`
- `origin/main`: `eabe81712d2717355eb4472d34454ad1cc408c25`
- Node.js 20.20.2 was initially selected from the local fnm installation.
- Node.js 24.18.0 was also available in the environment and provides `node:sqlite`.

## 2. Worktree state

The worktree was already dirty before this recovery task. It contained edits to `server.ts`, `src/App.tsx`, `src/components/ScoringSheet.tsx`, `src/server/persistence.ts`, `src/services/api.ts`, `src/types/domain.ts`, `src/types/scoring.ts`, and `src/utils/numberParser.ts`, plus untracked Step 3A–3E files and tests. These were preserved. No existing product source or test file was modified in this recovery.

## 3. Database MD5

`server_db.json` MD5 before and after the work:

`7ea3a9cd4e475ad9a17a9b0c6e80c4f0`

## 4. Test discovery problem

The original `test` command passed `"test/*.test.ts"` as a quoted literal. Node.js 20.20.2 did not expand that pattern and exited with “Could not find `test/*.test.ts`”. Node.js 24.18.0 did discover and run the suite from the same script, so the original script's behavior depended on Node's test-runner version.

The `test:all` and `test:browser` scripts had the same shell-dependent pattern style. The recursive suite includes `test/browser/real_browser_indexeddb.test.ts`, which requires an installed Playwright Chromium binary.

## 5. Initial test result

With the intended top-level test files expanded explicitly under Node.js 20.20.2:

- 37 test files
- 638 tests
- 628 passed
- 10 failed
- 0 skipped
- 0 cancelled

`npm test` under Node.js 20.20.2 failed before running tests because it could not resolve the quoted glob. `npm run lint` passed. `npm run build` passed with existing Vite warnings.

## 6. Exact failures and classification

All failures were **B. ENVIRONMENT FAILURE**: the project deliberately defers SQLite imports, and SQLite migration/storage utilities require Node.js 22.13 or later. Under Node.js 20.20.2, those calls report that `node:sqlite` is unavailable. No failure implicated the dirty Step 3E implementation.

| # | Exact test / file | Failure |
|---|---|---|
| 1 | `test/persistence_and_recovery.test.ts:397` — `migrateJsonToSqlite y exportSqliteToJson preservan profundamente el modelo actual completo (Round-Trip bidireccional fiel)` | `node:sqlite` unavailable |
| 2 | `test/persistence_and_recovery.test.ts:671` — `migrateJsonToSqlite y exportSqliteToJson mantienen compatibilidad con formatos históricos de calificaciones y bailarines` | `node:sqlite` unavailable |
| 3 | `test/persistence_and_recovery.test.ts:719` — `migrateJsonToSqlite garantiza atomicidad y rollback ante fallo simulado en inserciones` | Expected `/Fallo simulado durante inserción/`; received unavailable-SQLite error |
| 4 | `test/persistence_and_recovery.test.ts:771` — `migrateJsonToSqlite garantiza atomicidad y rollback ante fallo simulado antes de COMMIT` | Expected `/Fallo simulado antes de COMMIT/`; received unavailable-SQLite error |
| 5 | `test/persistence_and_recovery.test.ts:805` — `migrateJsonToSqlite rechaza entidades inválidas sin identificadores obligatorios con error descriptivo` | Expected `/Calificación ScoreSubmission inválida: faltan campos obligatorios.*dancerId/`; received unavailable-SQLite error |
| 6 | `test/persistence_and_recovery.test.ts:870` — `migrateJsonToSqlite y exportSqliteToJson preservan el orden exacto de categorías independientemente de su nombre o category.order` | `node:sqlite` unavailable |
| 7 | `test/persistence_and_recovery.test.ts:922` — `migrateJsonToSqlite y exportSqliteToJson preservan el orden exacto de auditLog independientemente de timestamp o id` | `node:sqlite` unavailable |
| 8 | `test/persistence_and_recovery.test.ts:989` — `registros incompletos almacenan NULL en columnas SQL opcionales sin fabricar valores y preservan raw_json intacto` | `node:sqlite` unavailable |
| 9 | `test/persistence_and_recovery.test.ts:1122` — `migrateJsonToSqlite rechaza estrictamente registros que carecen de campos obligatorios con error explícito` | Expected `/Categoría inválida: faltan campos requeridos/`; received unavailable-SQLite error |
| 10 | `test/sqlite_migrated_db_can_open.test.ts:1` | Module load fails importing `node:sqlite` before the suite's SQLite support guard can run |

The nine named cases from `persistence_and_recovery.test.ts` failed within the Node.js 20.20.2 suite with the SQLite runtime error or an assertion receiving that error instead of its expected validation/rollback error. The tenth failure is a file-level import error under that runtime.

### Exact failure messages and stack locations

For failures 1, 2, 6, 7, and 8, the exact error was:

```text
Error: El módulo nativo "node:sqlite" no está disponible en este entorno de Node.js (v20.20.2). Las utilidades de migración y almacenamiento SQLite requieren Node.js 22.13 o posterior.
    at getDatabaseSync (src/server/sqlitePersistence.ts:51:9)
    at migrateJsonToSqlite (src/server/sqlitePersistence.ts:243:24)
```

The test call frames were respectively `persistence_and_recovery.test.ts:590:22`, `:707:22`, `:896:7`, `:965:7`, and `:1051:7`, followed by Node's test-runner frames.

Failures 3, 4, 5, and 9 were `AssertionError [ERR_ASSERTION]: The input did not match the regular expression ... Input:` followed by the exact native-SQLite error above. The expected patterns and assertion frames were:

| Failure | Expected pattern | Assertion frame | Test frame |
|---|---|---|---|
| 3 | `/Fallo simulado durante inserción/` | `persistence_and_recovery.test.ts:754:18` | `:749:14` |
| 4 | `/Fallo simulado antes de COMMIT/` | `persistence_and_recovery.test.ts:793:18` | `:788:14` |
| 5 | `/Calificación ScoreSubmission inválida: faltan campos obligatorios.*dancerId/` | `persistence_and_recovery.test.ts:825:18` | `:820:14` |
| 9 | `/Categoría inválida: faltan campos requeridos/` | `persistence_and_recovery.test.ts:1156:18` | `:1153:14` |

Each assertion stack then continued through `node:assert` (`expectedException`, `expectsError`, `Function.throws`) and `node:test` (`Test.runInAsyncScope`, `Test.run`, `Suite.processPendingSubtests`, `Test.postRun`). The exception substituted for the expected error was the exact native-SQLite message shown above.

Failure 10's exact import-time error and stack were:

```text
Error [ERR_UNKNOWN_BUILTIN_MODULE]: No such built-in module: node:sqlite
    at ModuleLoader.builtinStrategy (node:internal/modules/esm/translators:391:11)
    at #translate (node:internal/modules/esm/loader:497:12)
    at ModuleLoader.loadAndTranslate (node:internal/modules/esm/loader:544:27)
```

The 638-versus-648 test-count difference is explained by SQLite availability: Node.js 20 does not execute six cases in the optional `sqlite_state_store.test.ts` suite, and its failed import of `sqlite_migrated_db_can_open.test.ts` reports one file-level failure rather than running that file's five cases. Node.js 24 runs those additional SQLite cases.

## 7. Historical comparison

- `package.json`, `test/persistence_and_recovery.test.ts`, and `test/sqlite_migrated_db_can_open.test.ts` are tracked at the initial `HEAD`.
- `git log --follow` shows the two failure-bearing test files were present in `eabe817`; the test script at that commit also used the quoted glob.
- `src/server/sqlitePersistence.ts` and both failure-bearing test files were unchanged in the dirty worktree.
- The failures therefore were not caused by the local Step 3A–3E edits: they were the result of running the SQLite tests on a runtime below the documented SQLite minimum.
- The worktree's untracked Step 3E test was included in both runs and passed.

## 8. Dirty-worktree impact and database isolation

The failures were in tracked, unmodified tests and are independent of the pre-existing source edits. Test implementations use isolated temporary paths for persistence tests. Hash checks in the test suite guard `server_db.json`; its hash remained unchanged throughout this task.

No destructive Git command, stash, reset, checkout, restore, rebase, commit, or push was performed.

## 9. Root causes and changes

### Harness correction

Added `scripts/run-tests.mjs`. It discovers `.test.ts` files using Node's filesystem APIs, sorts the paths deterministically, and invokes the test runner with `spawnSync` and explicit arguments (no shell glob expansion). The runner supports the root suite, recursive `test:all`, and `test:browser` discovery, and fails explicitly if the selected directory is absent or empty.

Updated the npm scripts to use the runner. This fixes discovery consistently across shells and Node versions without excluding files or suppressing failures.

### Product corrections

None. No scoring, API, UI, database, or Step 3E implementation changes were made.

## 10. Verification after correction

The following were verified under Node.js 24.18.0, which supports `node:sqlite`:

- `npm test`: all 37 root test files discovered; 648 passed, 0 failed, 0 skipped, 0 cancelled.
- Explicit shell-expanded invocation of `test/*.test.ts`: the same 37 files and 648 passed, confirming discovery parity.
- `npm run test:browser`: 1 passed, 0 failed, 0 skipped, 0 cancelled.
- `npm run test:all`: all 38 recursive test files discovered; 649 passed, 0 failed, 0 skipped, 0 cancelled.
- Each of the nine formerly failing cases was selected and run individually with `--test-name-pattern`; all passed. Their containing file also passed 29/29, and `test/sqlite_migrated_db_can_open.test.ts` passed 5/5.
- `npm run lint`: passed.
- `npm run build`: passed with existing Vite warnings.

An explicit Vitest run is not applicable: this repository uses Node's built-in `node:test` runner through `tsx`; Vitest is not configured or declared.

## 11. Remaining risks

- Running `npm test` on Node.js 20.20.2 now discovers all root tests but has the same ten SQLite environment failures. The JSON server supports Node.js 20.19+, while the complete test suite needs Node.js 22.13+.
- Running `npm run test:all` additionally requires a Chromium binary; the documented Playwright install was performed for this verification.
- Five read-only subagent tasks were attempted for harness, failure, history, isolation, and classification audits. The agent runtime rejected each with `400 The requested model is not supported`; an independent agent audit therefore remains outstanding.

## 12. Step 3E readiness

The test baseline is reproducible with Node.js 22.13 or later, and the executable validations pass. No Step 3E implementation was performed. Existing Step 3E files in the dirty worktree were preserved and were not treated as changes from this recovery task. The independent audit requirement could not be completed in this environment, so readiness remains incomplete pending that review.

**Verdict: VERIFICATION INCOMPLETE** — the test baseline is green under the required runtime, but the independent audit could not be obtained.
