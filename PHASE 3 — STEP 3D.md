# PHASE 3 — STEP 3D
## PENALTY CONFIGURATION ENGINE AUDIT & IMPLEMENTATION REPORT

**Project:** DanzaJuez PRO / App de Calificaciones  
**Repository:** `Caliradiosalsa/App-de-Calificaciones`  
**Branch:** `main`  
**Previous Baseline:** Commit `eabe81712d2717355eb4472d34454ad1cc408c25`  
**Authoritative Database Checksum (`server_db.json` MD5):** `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` (Untouched & Preserved)  
**Execution Date:** 2026-10-21  

---

# 1. BASELINE GATE VERIFICATION

| Parameter | Baseline (Step 3C) | Step 3D Final State | Verdict |
| :--- | :--- | :--- | :--- |
| **Commit HEAD** | `eabe81712d2717355eb4472d34454ad1cc408c25` | `eabe81712d2717355eb4472d34454ad1cc408c25` | Intact |
| **Active Branch** | `main` | `main` | Clean tracking |
| **`server_db.json` MD5** | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` | `7ea3a9cd4e475ad9a17a9b0c6e80c4f0` | **100% Intact** |
| **Total Test Suites** | 94 suites | 108 suites (+14 suites) | **Passing (0 failures)** |
| **Total Tests** | 578 tests | 615 tests (+37 tests) | **100% Pass Rate** |
| **TypeScript / Lint** | 0 errors (`tsc --noEmit`) | 0 errors (`tsc --noEmit`) | **Verified Clean** |
| **Production Build** | Vite bundle + PWA SW | Vite bundle + PWA SW | **Verified Clean** |

---

# 2. EXECUTIVE SUMMARY & CRITICAL PRODUCT PRINCIPLES

Step 3D implements the canonical **Penalty Configuration Engine** on top of the foundation established in Step 3A, Step 3A-FIX, Step 3B, and Step 3C.

### Critical Product Principle: No Automated Violation Detection
The application **MUST NOT** determine whether a regulatory violation occurred.
The **JUDGE** determines:
1. whether a violation occurred;
2. which configured penalty applies;
3. whether to apply that penalty.

The application strictly:
- presents configured penalty options;
- records the judge's selected penalty;
- validates the deduction magnitude and policy limits;
- calculates the resulting deduction according to the approved scoring policy;
- preserves the applied penalty historically in `RoundSnapshot` and score records.

The engine **NEVER** infers violations from scores, criteria values, dancer data, timing, metadata, category, modality, or judge behavior.

---

# 3. CORE ARCHITECTURAL INVARIANTS

### 1. Multi-Competition Catalog Isolation
Each `PenaltyDefinition` belongs explicitly to a `RulesetVersion` (`rulesetVersionId`). A penalty catalog configured for *Festival Mundial de Salsa* (e.g., Llegada tardía 0.50, Vestuario no reglamentario 1.00, Incumplimiento coreográfico 1.50) is strictly isolated from *Buga Salsa Festival* (Falta reglamentaria A 1.00, Falta reglamentaria B 3.00). Cross-ruleset penalty application fails closed.

### 2. Penalty Magnitude Convention: Positive Deduction
Penalty deduction values are stored and validated as **positive magnitudes** (`deduction > 0`, finite, max 2 decimal places).
- Net score calculation follows: $\text{netScore} = \text{scoreBeforePenalty} - \text{deduction}$.
- Penalties are never stored as negative numbers.

### 3. Elimination of Universal 0.30 Minimum Penalty
There is **no hardcoded universal minimum penalty** (`MIN_PENALTY = 0.30`). The effective minimum deduction is governed dynamically by the configured `PenaltyPolicy.minPenalty` of the active `RulesetVersion`.
- Competitions configuring `minPenalty = 0.25` or `minPenalty = 1.00` operate without artificial rejection.
- The default 0.30 threshold is maintained strictly as a backward-compatible fallback for unconfigured legacy certámenes.

### 4. Explicit Empty Catalog Guarantee
If a `RulesetVersion` explicitly specifies an empty penalty list (`penaltyDefinitionIds = []`), the resolved catalog is **strictly empty** (`[]`). Zero default or legacy penalties are injected. Legacy seed fallback (`INITIAL_PENALTY_DEFINITIONS`) is confined strictly to unmigrated v1 certámenes lacking ruleset versions.

### 5. Dynamic Quick Penalties
Hardcoded quick penalty buttons (e.g. fixed presets of `-0.3`, `-0.5`, `-1.0`) are completely decoupled from regulatory authority. Quick penalties in `ScoringSheet.tsx` are derived dynamically via `useMemo` from `PenaltyDefinition.quickApply: true` (or `isQuickAction: true`) of the effective ruleset version catalog.

### 6. Historical Immutability & RoundSnapshot Deep Preservation
When a round concludes, `createRoundSnapshot` captures a deep JSON clone of the active scoring scale, penalty definitions, rubric, and judge panel. Subsequent modifications to the competition catalog do not retroactively alter concluded or ongoing rounds.

### 7. Anti-Forgery Protection on Score Submissions
When a judge submits a score with a `penaltyDefinitionId`:
- The server verifies that the definition exists in the effective round catalog.
- The server rejects inactive or archived penalty definitions (`status !== 'active'`).
- The server validates that the submitted `penalty` matches the authoritative configured `deduction` exactly, preventing client-side deduction tampering.

---

# 4. DOMAIN ENGINE & SERVICES IMPLEMENTATION

The canonical engine in `src/services/penaltyDefinitionEngine.ts` implements complete lifecycle operations:

1. **Validation:** `validatePenaltyDefinitionPayload` verifies required fields, codes, positive 2-decimal deductions, and valid ruleset version ownership.
2. **Creation:** `createPenaltyDefinition` adds definitions to unlocked ruleset versions, preventing duplicate codes.
3. **Modification:** `updatePenaltyDefinition` modifies code, name, description, deduction, quick action status, and order on unlocked versions.
4. **Lifecycle Toggles:** `activatePenaltyDefinition`, `deactivatePenaltyDefinition`, and `archivePenaltyDefinition`.
5. **Safe Deletion:** `deletePenaltyDefinition` enforces safe deletion rules:
   - Blocks deletion if parent ruleset version is locked (409 Conflict).
   - Blocks deletion if referenced in any historical `RoundSnapshot` (409 Conflict).
   - Blocks deletion if existing scores in `state.scores` reference the penalty ID (400 Bad Request; recommending deactivation/archival instead).
6. **Reordering:** `reorderPenaltyDefinitions` reassigns monotonic `displayOrder` across configured penalty IDs.
7. **Resolution:** `resolveEffectivePenaltyCatalog` implements a 5-tier deterministic resolution with source tagging (`round_snapshot`, `modality_override`, `ruleset_version`, `edition_active`, `state_penalties`, `legacy_seed`) and strict explicit empty catalog guarantees.
8. **Judge Anti-Forgery:** `validateJudgePenaltySubmission` validates judge submissions against authoritative definitions and policy constraints.

---

# 5. REST API & RBAC SPECIFICATION

All endpoints are registered in `server.ts` before the static file handler, with strict Express route precedence ensuring `/effective` and `/reorder` are matched before parametric `/:id` routes:

| Method | Endpoint | Authorization | Audit Action | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/penalties` | Authenticated | None | `200` |
| `GET` | `/api/penalties/effective` | Authenticated | None | `200` |
| `PUT` | `/api/penalties/reorder` | Admin / SuperAdmin | `penalty_definitions_reordered` | `200`, `400`, `403`, `409` |
| `GET` | `/api/penalties/:id` | Authenticated | None | `200`, `404` |
| `POST` | `/api/penalties` | Admin / SuperAdmin | `penalty_definition_created` | `201`, `400`, `403`, `409` |
| `PUT` | `/api/penalties/:id` | Admin / SuperAdmin | `penalty_definition_updated` | `200`, `400`, `403`, `409` |
| `POST` | `/api/penalties/:id/activate` | Admin / SuperAdmin | `penalty_definition_activated` | `200`, `403`, `404`, `409` |
| `POST` | `/api/penalties/:id/deactivate` | Admin / SuperAdmin | `penalty_definition_deactivated` | `200`, `403`, `404`, `409` |
| `POST` | `/api/penalties/:id/archive` | Admin / SuperAdmin | `penalty_definition_archived` | `200`, `403`, `404`, `409` |
| `DELETE` | `/api/penalties/:id` | Admin / SuperAdmin | `penalty_definition_deleted` | `200`, `400`, `403`, `404`, `409` |

---

# 6. VERIFICATION SUITE & RESULTS

The test suite in `test/step3d_penalty_configuration_engine.test.ts` executes 14 test suites covering 37 tests (T01 through T63), verifying:
- **Suite 1:** Catalog CRUD & Validation (T01 - T08)
- **Suite 2:** Ownership & Cross-Competition Isolation (T09 - T12)
- **Suite 3:** Policy & No Universal 0.30 Minimum (T13 - T17)
- **Suite 4:** Dynamic Quick Penalties & Explicit Empty Catalog (T18 - T21)
- **Suite 5:** Legacy Compatibility & Migration (T22 - T24)
- **Suite 6:** Version Locking & Immutability (T25 - T28)
- **Suite 7:** Judge Application & Anti-Forgery Security (T29 - T34)
- **Suite 8:** Historical Integrity & Snapshot Immutability (T35 - T39)
- **Suite 9:** Calculation Arithmetic & Canonical Engine (T40 - T43)
- **Suite 10:** Security, RBAC & Adversarial Resistance (T44 - T48)
- **Suite 11:** Audit Log & Version Monotonicity (T49 - T55)
- **Suite 12:** Multi-Competition Simulation: Festival Mundial vs Buga (Section 37)
- **Suite 13:** Regression & Physical Database Integrity (T58 - T63)

### Verification Summary
- `npm test`: **615 tests passing, 108 suites passing, 0 failures, 0 regressions**.
- `npm run lint`: **0 TypeScript errors (`tsc --noEmit`)**.
- `npm run build`: **Vite production build and PWA service worker successful**.
- `md5sum server_db.json`: **`7ea3a9cd4e475ad9a17a9b0c6e80c4f0` strictly unchanged**.
