## 2026-12-02 — Owner requires ONE composition language across modules, not dashboard-only polish

The owner explicitly rejected the risk of modules appearing to be different systems. Keep #235 draft. Reviewed the real private reference montage (all 19 originals), user's live dashboard feedback, and a six-route montage of actual authenticated synthetic QA screenshots from #233 artifact 15614336919 (dashboard/reports/sales/customers/pipeline/activities), plus project UI/UX Pro Max guidance for hierarchy, reflow and mobile-first. Confirmed structural divergence: independent summary in Pipeline, shared standalone cards elsewhere, oversized Sales panels, inconsistent report headings and grids. Do not interpret shared colors as approval. Scope: shared composition primitives and actual consumers, with business behavior, auth and data untouched. Candidate built from #235 HEAD a5635d71372490d0fc3f97fd44f2f53942bfa42e, main 4aaaa59bc463b1f1c0d5b1e8970d4a0f456efb9b. The earlier CI 46909820109 failed a stale literal accessible-name assertion after the mode-dependent label change; fix test to verify both actual names, aria-expanded and aria-controls, not weaken accessibility. Earlier B4 46909819837 remains independent evidence; preserve run. New WorkspaceComposition exports frame/grid/panel/header, semantic spans and a shared token-owned grid (one column narrow, 12 columns wide), shared panel surface/padding/header, shared chart height; no per-route geometry for migrated analytics. StatsGrid has one band presentation across every consumer, compact density only for Pipeline, not different local summary markup. Migrate real Dashboard, Pipeline, Reports and Sales overview; add catalog examples in /design-preview. Add source contract and computed cross-workspace geometry/header checks in real authenticated QA, retain all 50 named product journeys and previous accessibility/route coverage. Subsequent families: directories/tables and kanban, details/forms/drawers, inbox/service desk and settings/automations; explicit variants only for functional need. Full cross-module visual acceptance is still OPEN, no proof from source inspection alone. Design decision: unified band and 7/5, 6/6, quarter/full roles are proposed based on references; require owner review and exact-SHA screenshots across modules and themes before release. No new database migrations, production writes, deployment or automatic merge. Backup deferred.

## 2026-12-01 — PR #228 native select contrast remediation and integration

Exact authenticated baseline 81763ef2 / run 46641803456 / artifact 15486242731: 41/41 product journeys passed, 132 typography check rows passed (88 workspace + 44 tablet, 4,038 visible observations). Route audit failed in 22 cases with 122 additional findings; 18 tablet failures were axe findings, four Goals interaction failures were the statement select contrast diagnostic. Sanitized artifact samples and Goals logs identify color-contrast incomplete on the select gradient, not a verified failing contrast ratio. Examined authenticated statement screenshot and private reference montage. UI/UX Pro Max guidance executed. Do not exclude rules or claim visual acceptance.

Combine the prepared Vitest relative import and operational control normalization with a shared NativeSelect component: keep native form properties, event handlers, ref and children; move the actual decorative chevron outside the text-bearing select into an aria-hidden, pointer-transparent border icon. Layout utilities are forwarded to the wrapper; native field retains focus and semantic typography. Existing external chevrons stay intact. Replace 16 select implementations across ten files (including ThemeSelect), require every native select to have a shared or explicit external indicator, and extend the synthetic browser probe to check background-free field, icon geometry, forced-colors fallback and keyboard. No image/gradient on the field, no relaxed WCAG or exact typography expectation.

Local isolated Chromium HTML representatives of the new CSS: 24 controls (4 x 6 viewport/theme combinations) passed 14px/500/17.5px, no background image, indicator within reserved padding, no overflow, native keyboard selection, FormData and forced-colors fallback. This isolated test does not render the full React app or run axe; exact integrated CI and authenticated evidence remain mandatory. Advance the existing draft PR by fast-forward, no new PR, no production/database/credential changes, no merge. P1 visual acceptance remains open.

## 2026-12-01 — PR #228 complete operational form typography ownership

Follow-up after baseline 81763ef2 and prepared Vitest import correction 76600a00. AST inventory located 94 native operational controls (52 inputs, 16 textareas, 26 selects, excluding checkbox/radio/hidden/range/color/file). Ninety class fragments across 39 UI files required normalization, including the shared Textarea. Assign a single ds-type-control role (14px/500/1.25 via centralized tokens), remove local size/weight/leading conflicts, retain existing layout, color, behavior and form bindings. Normalize Radix Select trigger/label/items and TabsTrigger. Preserve ten existing external select arrows through the centralized ds-select-external-indicator modifier; other selects use the central native arrow with forced-colors fallback. Two technical identifier controls retain central monospaced family through ds-control-code. Fixed-layout printable proposals are untouched; proposal editing controls participate in the operational UI contract.

Prevention: add an AST test that requires the explicit control role for all native text fields and selects, and move focused computed typography checks of eight real shared primitives into the synthetic browser preflight. Keep existing authenticated QA and accessibility assertions; extend synthetic preflight to tablet and verify keyboard/forced colors. Local AST assertion checked all 94 native controls; syntax checked 44 TS/TSX files, E2E script syntax, diff check, five source guard tests and zero categorized inventory passed. Isolated Chromium using actual candidate CSS and probe on HTML representatives passed eight type tuples in all six viewport/theme combinations, keyboard selection, no duplicate arrow, monospaced modifier, forced-colors fallback and negative override detection. These are local isolated tests, NOT the full React fixture or integrated CI; npm dependencies remain unavailable locally. Exact successor CI, authenticated 22-route QA, PDF regression and visual review are required.

Keep the work in the same consolidated PR #228. Preserve any in-progress authenticated baseline run and collect its evidence before fast-forwarding to the prepared successor; do not transfer acceptance from another SHA. No changes to production, the database, migrations, prices, data, secrets or merge. P1 visual acceptance remains open.

## 2026-12-01 — PR #228 runtime typography ownership and native select

Exact baseline `18766397d0b5c40e49443b8c3c5585715c273c7e`: validation 46638186560 PASS (661/661, build, PDFs and both source guards); authenticated run 46638186749 FAILED, downloaded artifact 15483988263 and inspected both results files. 66 failures (44 desktop/mobile and 22 tablet combinations) across 11 admin routes, all in token/typography phase; 41/41 product journeys PASS, no extra a11y findings reported, but incomplete route coverage is NOT accessibility certification. Examined representative desktop/mobile baseline captures and all 19 private reference images; executed project UI/UX Pro Max search. Keep references private.

Two independently reproduced causes using the exact candidate CSS in isolated Chromium: legacy utility layer overrides shared semantic labels/badges (label 12px/600 instead of 13px/500; badge 600 instead of 500); native single-select appearance:auto returns line-height normal instead of 17.5px. Fix the central cascade and cn composition, enforce one explicit role, preserve colors/layout/descendant and document styles, and replace native select arrow with theme-aware CSS while preserving the actual native element, keyboard and forced-colors fallback. Do not relax typography expectations. Improve bounded role/size/weight/line diagnostics and phase separation; include visible form controls in exact browser probes. No commercial behavior, database, credentials, deployment or merge changes.

Local isolated Chromium comparison passed six viewport/theme combinations (390/768/1440, light/dark), keyboard selection and forced colors fallback; pure class-composition assertions, TS parser, node syntax and five existing guard tests passed. Global source inventory still zero; full npm ci offline unavailable (uncached dependency). These are targeted reproductions, not exact authenticated successor certification. New Vitest cases and full CI/QA must pass on the successor. P1 visual acceptance remains open. Same consolidated draft PR #228 and human merge gate.

## 2026-12-01 — PR #228 authenticated findings and semantic-role enforcement

Baseline candidate `a4c86dcb3f3c0d230a33b631683383680dc46b98`: validation 46573832783 passed TypeScript and 658/659 unit tests; the failing source assertion still expected a local color class in HealthWidget after migration to shared Button. Its later CI steps did not run. Authenticated local QA 46573832814 passed 508 route/interface entries, 3,492 typography observations, and 41/41 commercial journeys on the isolated fixture. Inspected the 19 private reference images and representative real rendered QA captures, including desktop-light states and mobile Dashboard; private references remain outside GitHub. This is not a production visual acceptance.

Remaining visual findings: recommendation heading inconsistent with other Dashboard sections, detached recommendation action, empty contact suggestion widget leaving a floating drag handle. Resolve via shared heading/button/card, integrated footer and explicit Dashboard-only empty/loading state; preserve Inbox behavior. Visible-widget reorder preserves hidden configuration slots; drag handles remain accessible at tablet widths. Restore semantic task row keyboard interaction. Add focused tests and strengthen rendered coverage of widget headers, recent-deal identity, drag content and overlap.

Source audit identified 246 static conflicting/redundant typography fragments across 35 files. Normalize roles without changing commercial logic; resolve an additional double-role description in LostDealModal. Add centrally defined body emphasis and metadata emphasis, and enforce one explicit semantic role with no local size/weight/leading override. Preserve independent fixed-layout document boundary and original visual hardcode checks. Browser audit now verifies exact computed size, weight and line-height for rendered semantic roles, not just upper/lower bounds.

The local AST normalization was syntax-checked, but the integrated successor still requires exact-SHA TypeScript, tests, build, document regression, authenticated journeys, responsive screenshots and visual review. Keep PR #228 draft until evidence passes. P1 visual acceptance remains open. No production, database, migration or credential changes.

## 2026-12-01 — System-wide operational typography recovery

Owner request: re-audit and standardize the entire CRM after the Dashboard screenshot showed inconsistent typographic emphasis, missing recent-deal names and a detached chart disclosure. Baseline main: `af91f8472ee333310b4d5f8ef3e3570643e97f9f`. Branch: `design-system/central-semantic-core-typography-20261201`.

The correction preserves the Infodive identity, Inter, existing domain contracts, RBAC, databases and production. 110 operational TSX files were selected in the source audit for 1,729 decorative legacy class occurrences (counts are audit occurrences, not an independent number of bugs). Normalize weight, letter spacing, casing and compressed leading. Centralize semantic record, badge, heading, metric and action roles. Use 14px body/table/control, 12px metadata, 18px section heading, 24px metric, 24/28px page heading and 400/500/600 weights. The type scale no longer follows viewport geometry shrink. Fixed-layout proposal documents retain a separate typography boundary; the original global seven-category guard remains unchanged for them.

Dashboard: common widget titles and surfaces; shared actions; typed recent-deal projection using name/account_name; explicit empty and unavailable states, accessible row actions and responsive period selector; chart disclosure inside its layout. Do not alter commercial calculations or proposal documents. Extend source gate to reject operational local casing, tracking, heavy weights and compressed line heights; include computed-style checks in isolated authenticated route audit, and run existing commercial fixtures and product journeys on the same candidate.

Evidence: prior authenticated baseline screenshots and private Clinia references were reviewed in the preceding audit; UI/UX Pro Max design-system query executed as guidance, not brand replacement. Bulk replacement syntax checked with TypeScript parser locally; final integrated build, complete authenticated QA, responsive screenshots, keyboard/axe and PDF regression remain required on the exact new SHA. Do not mark this candidate visually accepted from source inspection. Human merge gate, no production deployment/migration, no private screenshots or production data in repository. Consolidated draft PR, not isolated Dashboard styling.

## Final integrated audit candidate (25 November 2026)

The shared spacing scale is explicitly configurable through `--ds-spacing-unit`; command palette spacing/icon geometry and keyboard font use centrally named tokens. The existing historical seven-category inventory remains unchanged. Cross-route computed-style propagation and tablet coverage are added to the isolated authenticated proof.

---

## DS12 graduation and verification

The global design-system guard now requires zero categorized local decisions across every inventoried file in `src/app` and `src/components`, with no exclusions. See `npm run design-system:inventory` for the full matrix and `npm run lint:design-system` for the enforced gate. The historical seven categories are unchanged, not a comprehensive parser for every possible styling syntax. Keep all web theme values in `tokens.css`, and use `proposal-document-colors.ts` for stable, printable proposal defaults and organization brand overrides. Editable business-domain fallback colors are separately named in `domain-visual-defaults.ts`; they are not a runtime web-theme editor.

All acceptance is SHA-bound. The candidate bf71c217 failed TypeScript and the actual isolated browser build at TemplateCard.tsx:70, before any new runtime QA. An empty conditional remained after removing a purely decorative gradient. This follow-up removes the empty expression and uses semantic foreground and pressed state on the existing template selection button. The replacement must independently pass CI, authenticated browser QA, and proposal rendering; do not inherit earlier PASS results.

---

## DS4 compatibility and verified propagation (2026-11-24)

**One source of truth:** edit values in `src/design-system/tokens.css`, never in a feature screen. The `@theme inline` compatibility bridge maps both new semantic classes and remaining Tailwind built-ins (`text-sm`, `text-lg`, `rounded-lg`, `shadow-md`) to `--ds-*` primitives. This bridge means a source value can propagate to old pages without falsely marking those pages fully migrated.

**For KPI cards:** feature screens now pass `tone: 'primary' | 'info' | 'success' | 'warning' | 'destructive' | 'neutral'`, defined once in `src/design-system/stat-tones.ts`. Do not pass raw `color`, `gradient` or `border` class strings to `StatsGrid`. Shared card geometry is configured via `--ds-stat-*` values.

**Automated acceptance:** `test/e2e/run-authenticated-smoke.mjs` temporarily changes and restores nine primitives in authenticated, isolated Leads, Contacts and Activities views, on desktop/mobile and light/dark. The probe verifies actual computed color, page-title size, panel radius, card shadow, body font, highlight gradient and legacy utility changes. `scripts/check-design-token-policy.mjs` rejects any measured hardcode in twelve fully migrated cross-family components. Global debt across remaining modules is separately listed by `npm run design-system:inventory`. These gates are technical proofs; human UX review remains necessary.

**User-vs-org theme:** individual light/dark preference exists; organization-wide default theme **does not yet persist**. The settings panel is now explicit instead of falsely confirming an unimplemented save. That capability requires separate schema, RBAC and contrast/rollback authorization. No per-tenant theme editor is delivered by this block.

---

# Infodive CRM Design System core

**Default visual values live in one file:** tokens.css (colors, light/dark, typography, radii, shadows, gradients, spacing, control sizes). src/app/globals.css imports it.

### Layers
- Configurable primitives: --ds-base-*, --ds-font-family-*, --ds-type-*, --ds-shadow-*, --ds-gradient-*, --ds-card-*, --ds-control-*.
- Semantic aliases: --background, --primary, --surface, --success-readable, --stage-won, etc. Existing modules keep functioning while they migrate.
- Tailwind v4: @theme inline translates the aliases to semantic utilities, with no duplicate hardcoded values in a JavaScript theme.
- Components: Typography, Button, Card, Input, Table, Dialog and PageHeader consume tokens.
- Domains: semantic special states (sales stage, success, error) can have roles; no feature gets its own ungoverned palette.

### Examples
- Primary color: edit --ds-base-primary in :root and .dark. Every bg-primary consumer updates.
- Page heading: edit --ds-type-page-title-size. Typography variant="pageTitle" follows.
- Panel radius: edit --ds-base-radius-panel. All consumers of var(--radius-panel) update.
- Financial gradient: edit --ds-financial-start/--ds-financial-end, never local "from-blue-50".
- Shared component heights: edit --ds-control-height-default.

### Status and exclusions
This initial core does NOT mean all legacy screens are migrated. The new guard prevents INCREASES while the reporter exposes remaining debt. Never declare global completion from these core files or from a green CI run alone.

This change is source-controlled configuration. It does NOT implement a production-facing theme editor, per-tenant runtime CSS overrides, any new organization setting, or new font-file licensing. Those need a separate gated implementation with validation and rollback.
