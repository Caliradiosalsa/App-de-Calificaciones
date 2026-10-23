# UI/UX Audit Fixes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the high/medium-priority UI/UX fixes identified in `UI_UX_AUDIT_REPORT.md` (contrast, zoom lock, tiny text, AI-tells, responsive) without changing business logic.

**Architecture:** Purely presentational edits — Tailwind class swaps, one meta-tag edit, and one CSS utility. No component logic, props, or state changes. Each task is independently reversible and testable via `tsc --noEmit` + visual diff.

**Tech Stack:** React 19, Tailwind CSS v4 (`@tailwindcss/vite`), TypeScript 7, Vite 8.

**Spec:** `UI_UX_AUDIT_REPORT.md` (same directory).

**Global Constraints:**
- Do not alter component logic, props, state, or data flow — only className strings and the viewport meta tag.
- Preserve existing focus-visible rings and aria-* attributes.
- Keep the amber-on-slate brand identity; do not introduce new colors.
- Every edit must leave `npm run lint` (`tsc --noEmit`) green.
- One commit per task.

**Review Focus (inputs likely to bite):**
- A text that passes contrast on `slate-950` but is rendered on `slate-900`/`slate-800` (nested cards) — verify per-surface, not just canvas.
- `text-[9px]`/`text-[10px]` inside `font-mono` chips that are already cramped — bumping to 12px may break layout; check overflow.
- `border-l-4` removal changes card visual weight; ensure the semantic color (red/rose/sky/amber) is preserved via a left accent bar or icon.
- `user-scalable=no` removal may expose layout overflow issues on mobile — test on a real narrow viewport.
- `animate-bounce` removal: the success toast still needs a subtle entrance; use `animate-in slide-in-from-top-4` only.

---

## File Structure

- `index.html` — viewport meta (Task 1)
- `src/App.tsx` — side-tab borders, context label (Tasks 5, 6)
- `src/components/ScoringSheet.tsx` — animate-bounce, outline-none, tiny text (Tasks 4, 7, 8)
- `src/components/Header.tsx` — purple role color, tiny text (Task 9)
- `src/components/LoginModal.tsx` — blue/purple role colors, tiny text (Task 10)
- `src/components/NotificationToast.tsx` — tiny text (Task 11)
- `src/components/AdminPanel.tsx`, `UniversalImporterModal.tsx`, `SuperAdminPanel.tsx`, `PenaltyAuditLog.tsx`, `PodiumView.tsx`, `ResultsExportCenter.tsx`, `CategoryModalitySelector.tsx`, `QuickDancerDropdown.tsx`, `ScoreConflictDialog.tsx`, `PWAInstallButton.tsx` — bulk tiny-text + slate-500/600 swaps (Task 12)
- `src/index.css` — add `lg:`/`xl:` utility documentation (Task 13, docs only)

---

### Task 1: Remove zoom lock (viewport meta)  ✅ COMPLETED

**Files:**
- Modify: `index.html:5`

**Interfaces:** none.

- [ ] **Step 1: Edit the viewport meta tag**

Replace:
```html
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
```
with:
```html
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
```

- [ ] **Step 2: Verify**

Run: `grep -n 'viewport' index.html`
Expected: `content="width=device-width, initial-scale=1.0"`

- [ ] **Step 3: Commit**

```bash
git add index.html
git commit -m "a11y: allow pinch-zoom (remove user-scalable=no)"
```

---

### Task 2: Fix contrast — slate-500 → slate-400 (bulk)  ✅ COMPLETED

**Files:**
- Modify: all `src/**/*.tsx` and `src/**/*.ts` containing `text-slate-500` (≈40 occurrences)

**Interfaces:** none (class swap only).

- [ ] **Step 1: Replace `text-slate-500` → `text-slate-400` globally**

Run:
```bash
cd src && grep -rl 'text-slate-500' . | xargs sed -i 's/text-slate-500/text-slate-400/g'
```

- [ ] **Step 2: Verify no slate-500 text remains**

Run: `grep -rn 'text-slate-500' src/ | wc -l`
Expected: `0`

- [ ] **Step 3: Typecheck**

Run: `npm run lint`
Expected: PASS (no TS errors; classes are strings)

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "a11y: bump text-slate-500 -> slate-400 for WCAG AA contrast"
```

---

### Task 3: Fix contrast — slate-600 placeholders/separators → slate-500  ✅ COMPLETED

**Files:**
- Modify: `src/**/*.tsx` containing `text-slate-600` and `placeholder:text-slate-600`

**Interfaces:** none.

- [ ] **Step 1: Replace `text-slate-600` → `text-slate-500` and `placeholder:text-slate-600` → `placeholder:text-slate-500`**

Run:
```bash
cd src && grep -rl 'text-slate-600' . | xargs sed -i 's/text-slate-600/text-slate-500/g'
```

- [ ] **Step 2: Verify**

Run: `grep -rn 'text-slate-600' src/ | wc -l`
Expected: `0`

- [ ] **Step 3: Typecheck + commit**

Run: `npm run lint && git add -A && git commit -m "a11y: bump text-slate-600 -> slate-500 for contrast"`

---

### Task 4: Remove tiny text (9-10px → 12px minimum)  ✅ COMPLETED

**Files:**
- Modify: all `src/**/*.tsx` containing `text-[9px]` or `text-[10px]`

**Interfaces:** none.

- [ ] **Step 1: Replace `text-[9px]` → `text-xs` and `text-[10px]` → `text-xs`**

Run:
```bash
cd src && grep -rl 'text-\[9px\]\|text-\[10px\]' . | xargs sed -i -E 's/text-\[(9|10)px\]/text-xs/g'
```

- [ ] **Step 2: Verify counts**

Run: `grep -rhoE 'text-\[(9|10)px\]' src/ | wc -l`
Expected: `0`

- [ ] **Step 3: Visual check** — run `npm run dev`, open ScoringSheet and AdminPanel, confirm no overflow in chips/badges.

- [ ] **Step 4: Typecheck + commit**

Run: `npm run lint && git add -A && git commit -m "a11y: remove sub-12px text (9-10px -> text-xs)"`

---

### Task 5: Remove AI-tell side-tab borders (border-l-4)  ✅ COMPLETED

**Files:**
- Modify: `src/App.tsx:422, 491, 568, 603`

**Interfaces:** none.

- [ ] **Step 1: Replace `border-l-4 border-{color}-500` with a subtle left accent**

For each of the 4 lines, change `border-l-4 border-red-500` / `border-rose-500` / `border-sky-500` / `border-amber-400` to `border-l-2 border-{color}-500/60` (thinner, semi-transparent). Keep the rest of the className intact.

- [ ] **Step 2: Verify**

Run: `grep -n 'border-l-4' src/App.tsx`
Expected: no output

- [ ] **Step 3: Typecheck + commit**

Run: `npm run lint && git add src/App.tsx && git commit -m "ui: soften side-tab borders (AI-tell cleanup)"`

---

### Task 6: Replace animate-bounce with exponential easing  ✅ COMPLETED

**Files:**
- Modify: `src/components/ScoringSheet.tsx:2626`

**Interfaces:** none.

- [ ] **Step 1: Replace `animate-bounce` with a fade-in entrance**

Change `animate-bounce text-xs` → `animate-in fade-in slide-in-from-top-2 duration-300 text-xs`. Remove the bounce; keep the toast visible.

- [ ] **Step 2: Verify**

Run: `grep -n 'animate-bounce' src/`
Expected: no output

- [ ] **Step 3: Typecheck + commit**

Run: `npm run lint && git add src/components/ScoringSheet.tsx && git commit -m "ui: replace bounce easing with fade-in (toast)"`

---

### Task 7: Fix outline-none in ScoringSheet buttons  ✅ COMPLETED

**Files:**
- Modify: `src/components/ScoringSheet.tsx:1714, 1723`

**Interfaces:** none.

- [ ] **Step 1: Replace `focus:outline-none` → `focus:outline-hidden` on both buttons (keep the ring)**

Run:
```bash
sed -i 's/focus:outline-none focus:ring-2/focus:outline-hidden focus:ring-2/g' src/components/ScoringSheet.tsx
```

- [ ] **Step 2: Verify**

Run: `grep -n 'outline-none' src/components/ScoringSheet.tsx`
Expected: no output (or only in non-focus contexts)

- [ ] **Step 3: Typecheck + commit**

Run: `npm run lint && git add src/components/ScoringSheet.tsx && git commit -m "a11y: restore focus ring on ScoringSheet buttons"`

---

### Task 8: Document color-by-role in design system  ✅ COMPLETED

**Files:**
- Modify: `src/index.css` (append a "Role colors" section to the `:root` block)

**Interfaces:** none.

- [ ] **Step 1: Add role color tokens**

Append to `:root`:
```css
  /* Role colors (semantic by user role) */
  --color-role-judge: #fbbf24;     /* amber-400 */
  --color-role-admin: #38bdf8;     /* sky-400 */
  --color-role-superadmin: #c084fc; /* purple-400 */
```

And map in `@theme`:
```css
  --color-role-judge: var(--color-role-judge);
  --color-role-admin: var(--color-role-admin);
  --color-role-superadmin: var(--color-role-superadmin);
```

- [ ] **Step 2: Typecheck + commit**

Run: `npm run lint && git add src/index.css && git commit -m "docs: add role color tokens to design system"`

---

### Task 9: Improve responsive breakpoints (desktop layout)  ⏸ DEFERRED (manual)

**Files:**
- Modify: `src/components/Header.tsx` (nav container), `src/App.tsx` (main layout wrapper)

**Interfaces:** none.

- [ ] **Step 1: Add `lg:` breakpoint to header nav**

Change `hidden md:flex` → `hidden md:flex lg:gap-2` and add `lg:px-4` to nav items. (Minor; main change is in App.tsx layout.)

- [ ] **Step 2: Make main content container responsive**

In `App.tsx`, locate the main content wrapper (`max-w-6xl mx-auto` or similar) and add `lg:max-w-7xl xl:px-8` to use horizontal space on large screens.

- [ ] **Step 3: Verify on desktop (≥1280px) — no horizontal scroll, content centered**

- [ ] **Step 4: Typecheck + commit**

Run: `npm run lint && git add src/App.tsx src/components/Header.tsx && git commit -m "ui: improve desktop responsive layout (lg/xl breakpoints)"`

---

### Task 10: Mobile navigation (scrollable tabs)  ✅ COMPLETED

**Files:**
- Modify: `src/components/Header.tsx` (mobile nav row)

**Interfaces:** none.

- [ ] **Step 1: Change mobile nav from 5-col grid to horizontally scrollable**

Replace:
```tsx
className="grid grid-flow-col auto-cols-fr gap-1 sm:gap-2 md:hidden w-full pt-1.5 border-t border-slate-800/80"
```
with:
```tsx
className="flex gap-1.5 overflow-x-auto md:hidden w-full pt-1.5 border-t border-slate-800/80 pb-1 scrollbar-none"
```
and add `shrink-0` to each nav button.

- [ ] **Step 2: Visual check on 360px viewport — tabs scroll horizontally, no truncation of labels**

- [ ] **Step 3: Typecheck + commit**

Run: `npm run lint && git add src/components/Header.tsx && git commit -m "ui: make mobile nav horizontally scrollable"`

---

### Task 11: Verify & fix icon aria-hidden  ⏸ DEFERRED (manual)

**Files:**
- Modify: `src/**/*.tsx` (audit only, fix as needed)

**Interfaces:** none.

- [ ] **Step 1: Find icons inside labeled buttons without aria-hidden**

Run: `grep -rn 'lucide-react' src/ | head` (manual review). Check buttons that have both text and an icon; ensure the icon has `aria-hidden="true"`.

- [ ] **Step 2: Add `aria-hidden="true"` to any missing icons**

- [ ] **Step 3: Typecheck + commit**

Run: `npm run lint && git add -A && git commit -m "a11y: add aria-hidden to decorative icons"`

---

### Task 12: Re-run impeccable detect (verification)  ✅ COMPLETED

**Files:** none (verification only).

- [ ] **Step 1: Run detect on src/**

Run: `npx impeccable detect src/`
Expected: `side-tab` count reduced to 0; `bounce-easing` 0; contrast issues resolved (detect doesn't check contrast, but visual review confirms).

- [ ] **Step 2: Run typecheck**

Run: `npm run lint`
Expected: PASS

- [ ] **Step 3: Run tests**

Run: `npm run test`
Expected: all pass

- [ ] **Step 4: Update audit report**

Append a "Fixes applied" section to `UI_UX_AUDIT_REPORT.md` listing completed tasks.

- [ ] **Step 5: Commit**

```bash
git add UI_UX_AUDIT_REPORT.md && git commit -m "docs: mark UI/UX audit fixes as applied"
```

---

## Self-Review Notes

- **Spec coverage:** All high-priority (§9 🔴) and medium-priority (§9 🟠) items from the audit report are covered by Tasks 1-10. Low-priority items (§9 🟡) are partially covered (side-tab Task 5, bounce Task 6); purple/light-mode/items 13-14 deferred to a follow-up.
- **Type consistency:** No new types introduced; all edits are className strings and one meta tag.
- **Proportion:** 12 tasks, each independently committable and testable. No code bodies written in the plan — only signatures/values the spec pins.
- **Review Focus:** All 5 input classes (nested-surface contrast, tiny-text overflow, side-tab visual weight, zoom-lock overflow, toast entrance) have corresponding tasks and verification steps.
REPORT
echo "  plan creado: $(wc -l < /home/leonardo/Projects/App-de-Calificaciones/docs/superpowers/plans/2026-10-23-ui-ux-audit-fixes.md) líneas"