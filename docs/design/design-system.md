# Family Medical Vault — Canonical Design System

**Status:** FINAL — approved visual direction.  
**Version:** 3.0 (2026-12-30)  
**History:** Arctic Blue, Obsidian & Electric Blue, adaptive monochrome / graphite, and the earlier teal palettes are deprecated.  
**Approved themes:** **Ink** (light, default) + **Ink dark**.  
**Reference:** User-approved Calm clinical / Ink redesign. Linear's precise layout and Apple Health's accessible medical presentation remain *interaction inspiration*, not a license to copy product content.

> **Scope:** This document governs visual and interaction presentation. It does **not** supersede product functionality, permissions, privacy, API contracts, medical verification, or the approved technology stack. Preserve existing completed workflows and routes while migrating styling.

## 1. Design objective and non-negotiables

**Premium, clear, trustworthy, subtly expressive.** Quiet neutral surfaces, selective blue accents, and purposeful depth should provide personality without looking like a gaming dashboard, fintech app, or a bland administrative template.

1. **Calm, not flat:** distinguish app canvas, shell, surface, raised surface, and selected states through controlled contrast, borders, and slight elevation.
2. **Blue is intentional:** reserve blue for primary actions, active navigation, links, focus, and a few meaningful illustrations. Avoid multiple competing primary CTAs.
3. **Clinical meaning over aesthetics:** values, units, dates, source, verification status, errors, and permission context remain legible. Never fake medical insights or dashboard data.
4. **Minimal clicks, not missing information:** one obvious next action, progressive disclosure for secondary details, accessible destinations.
5. **One product, two modes:** consistent information architecture, spacing, components, and states. Only the appearance tokens change between themes.
6. **Functional-first migration:** preserve all implemented routes, interactions, tests and working layouts unless a separately approved UX change is required.
7. **Polish without spectacle:** no large gradients on normal cards, neon outlines, glassmorphism, flashing indicators, excessive shadows, random decorative elements, or animated dashboard fillers.

## 2. Design token contract

Use **semantic CSS custom properties** through Tailwind/shadcn theme mappings. Components MUST NOT hardcode hex colors. When using shadcn, map its `background`, `foreground`, `card`, `popover`, `primary`, `secondary`, `muted`, `accent`, `border`, `input`, `ring`, `destructive` variables to these values (don't create two conflicting token systems). `--accent` maps to the neutral hover surface. Use `--fmv-primary` for the brand accent and `--fmv-primary-solid` for filled actions.

### 2.1 Canonical palette and surface tokens

Ink dark inherits the light values where the dark block has no override. The table shows those inherited values in both columns.

| Token | Ink (light) | Ink dark |
|---|---|---|
| `--fmv-bg` | `#f6f6f3` | `#0e1013` |
| `--fmv-bg-subtle` | `#efefea` | `#121418` |
| `--fmv-surface` | `#ffffff` | `#171a1f` |
| `--fmv-surface-muted` | `#f9f9f6` | `#1b1f25` |
| `--fmv-surface-hover` | `#efefea` | `#1e2228` |
| `--fmv-border` | `#e2e2dc` | `#272b32` |
| `--fmv-border-soft` | `#ecece7` | `#1f2329` |
| `--fmv-border-strong` | `#d0d0c8` | `#353a43` |
| `--fmv-text` | `#15171b` | `#ededea` |
| `--fmv-text-secondary` | `#474b53` | `#b6b9bf` |
| `--fmv-text-tertiary` | `#62666e` | `#8d9198` |
| `--fmv-on-primary` | `#ffffff` | `#0e1013` |
| `--fmv-primary` | `#2450b8` | `#9bb8f7` |
| `--fmv-primary-hover` | `#1d439c` | `#b5cbfa` |
| `--fmv-primary-soft` | `#e8edf8` | `#1a2336` |
| `--fmv-primary-strong` | `#1a3d91` | `#b5cbfa` |
| `--fmv-focus` | `#6f95e0` | `#9bb8f7` |
| `--fmv-success` | `#1e8a5a` | `#82cba2` |
| `--fmv-success-soft` | `#e5f2ea` | `#13281d` |
| `--fmv-warning` | `#c98a1a` | `#e6b45f` |
| `--fmv-warning-soft` | `#fbf1dd` | `#2e2410` |
| `--fmv-danger` | `#b3261e` | `#f28b82` |
| `--fmv-danger-soft` | `#fbeae8` | `#3a1f1d` |
| `--fmv-info` | `#2450b8` | `#9bb8f7` |
| `--fmv-info-soft` | `#e8edf8` | `#1a2336` |
| `--fmv-focus-strong` | `#1a3d91` | `var(--fmv-focus)` |
| `--fmv-danger-text` | `#a1221b` | `var(--fmv-danger)` |
| `--fmv-success-text` | `#1d6b47` | `var(--fmv-success)` |
| `--fmv-warning-text` | `#8a5a00` | `var(--fmv-warning)` |
| `--fmv-input-border` | `#85888e` | `#7d828b` |
| `--fmv-overlay` | `rgb(14 17 22 / 50%)` | `rgb(14 17 22 / 50%)` |
| `--fmv-elevation` | `0 1px 2px rgb(20 24 30 / 5%), 0 6px 16px rgb(20 24 30 / 6%)` | `none` |
| `--fmv-overlay-elevation` | `0 24px 56px rgb(20 24 30 / 18%)` | `0 24px 56px rgb(0 0 0 / 45%)` |
| `--fmv-surface-sunk` | `#ecece7` | `#1e2228` |
| `--fmv-primary-solid` | `#2450b8` | `#3a66d1` |
| `--fmv-on-primary-solid` | `#ffffff` | `#ffffff` |
| `--fmv-primary-solid-hover` | `#1d439c` | `#3159bd` |
| `--fmv-panel` | `#172440` | `#1d2d52` |
| `--fmv-panel-text` | `#f5f1e8` | `#f5f1e8` |
| `--fmv-panel-text-muted` | `rgb(245 241 232 / 72%)` | `rgb(245 241 232 / 72%)` |
| `--fmv-panel-line` | `rgb(245 241 232 / 14%)` | `rgb(245 241 232 / 14%)` |
| `--fmv-panel-edge` | `transparent` | `rgb(155 184 247 / 22%)` |
| `--fmv-gold` | `#f2c14e` | `#f2c14e` |
| `--fmv-doc-lab` | `#2450b8` | `#9bb8f7` |
| `--fmv-doc-rx` | `#c98a1a` | `#e6b45f` |
| `--fmv-doc-visit` | `#8c8f96` | `#7d828b` |
| `--fmv-paper` | `#ffffff` | `#e9e7e1` |

**Accessibility gate:** These are brand starting values. Check the **rendered foreground/background pairs** against WCAG 2.2 AA (normal text 4.5:1, large text 3:1; non-text UI indicators 3:1). If a specific color pairing fails, derive a contrast-compliant *semantic variant* and document it centrally; don't silently change the entire palette or ship low-contrast text. In particular, status colors should not be assumed to work as text over white, and check `--fmv-on-primary` on `--fmv-primary` and `--fmv-on-primary-solid` on `--fmv-primary-solid` in both themes.

### 2.2 Implementation reference: CSS variables

[`apps/web/src/styles.css`](../../apps/web/src/styles.css) defines the tokens in `:root` and overrides them under `.dark` and `[data-theme='dark']`.

Theme selection defaults to **Ink**. The header control switches between Ink and Ink dark. Honor the saved choice across routes and apply it before rendering the app. Ensure native inputs, document preview chrome, scrollbars, and chart tooltips follow the active theme. Display PDF pages faithfully (do not invert medical document pixels in dark mode).

### 2.3 Elevation and illustrative decoration

- Layer the canvas, content surfaces, and sunk fills with soft shadows, thin borders, and controlled contrast. In Ink dark, standard surfaces rely on contrast and borders for depth.
- The navy Today panel uses `--fmv-panel` and `--fmv-panel-text` with a soft layered shadow. Paper-sheet thumbnails use `--fmv-paper` with a subtle paper edge and shadow.
- Keep gradients subtle and localized to accent surfaces such as the account background. Use the overlay elevation token to separate dialogs from the dimmed page.
- Decorative illustrations: optional, compressed and responsive, alt text appropriate; decorative artwork is `aria-hidden` and cannot replace text.

## 3. Typography, geometry, motion

- **Instrument Serif** for h1, page and section headings, dialog titles, and italic accents. **Instrument Sans** for UI and body text.
- Both fonts are bundled locally through Fontsource 5.3.0 (`@fontsource/instrument-serif` and `@fontsource-variable/instrument-sans`). Licences are in [`apps/web/public/licenses/fonts`](../../apps/web/public/licenses/fonts). Inter was removed. Fonts load without remote requests.
- Medical results: `14–16px` minimum usable size, tabular numerals, no clipped units, show report date and source.
- Spacing: 4px base, canonical scale `4, 8, 12, 16, 20, 24, 32, 40, 48, 64`.
- Corners: `10px` small, `12px` controls, `16px` standard cards, `20px` large panels. Avoid a different radius on each page.
- Touch targets: target at least **44 × 44px** on mobile (WCAG minimum plus usability), even if visual icon is 20px.
- Content: avoid a very tall empty-state hero; use 16–24px typical mobile page padding and visually consistent vertical rhythm.
- Motion: 120–180ms standard hover/selection, 180–240ms overlays; no motion required to understand data; honor `prefers-reduced-motion`.

## 4. App shell and navigation

**Desktop:** the left rail contains the brand, Overview, Documents, Health, Family Access, the **Viewing records of** list, and Account in the footer. Keep the active destination and selected person visible, and keep search and upload easy to reach.

**Phone:** the top bar contains the person switcher and theme control. The labeled bottom tab bar contains Home, Documents, a central Upload action, Health, and Family. Respect safe areas and keyboard overlap. The header has no notification bell.

**Health:** Trends and Medications are segments of one page. The `#trends` and `#medications` hashes still open the corresponding segment. Security Activity and Settings remain secondary destinations.

**Patient context:** the signed-in user's own profile opens by default when available. Every patient-scoped route, download, upload, sharing action and edit MUST visibly identify the active patient. If no patient is selected, show a useful empty state and disable patient-dependent actions without causing confusing errors. Don't automatically select a different person when a permission changes.

**Breakpoints:** the phone shell and phone dialog layout apply through 767px. Documents uses a details panel at 1024px and above and a bottom sheet below 1024px, including tablet widths. Support 200% browser zoom and narrow viewports. Don't assume all tablets are landscape or all phones have safe-area insets.

**Installation:** the app is an installable PWA with a web app manifest, app icons, and safe-area support. It has no service worker or offline medical cache.

## 5. Shared component specification

| Component | Appearance | Interaction, semantics, states |
|---|---|---|
| `Button/Primary` | Solid blue using `--fmv-primary-solid`, restrained elevation, 12px radius | One dominant CTA per content area; disabled/loading visibly distinct; contrast check required |
| `Button/Secondary` | Tinted/outlined neutral surface | Never visually compete with primary; clear hover/focus |
| `Button/Ghost` | No card treatment at rest | Toolbars, menu actions, icon+accessible label |
| `Button/Destructive` | Semantic red on confirmation | Explicit target, consequence and permission; avoid accidental click |
| `PatientSwitcher` | Compact named identity + chevron | Accessible selector with search where needed; clear patient role; empty state |
| `Search` | Balanced input, not oversized | Label, keyboard shortcut optional, patient scope visible, zero-results state |
| `DocumentRow` | Month-grouped responsive list with paper-sheet thumbnails | Type, title, date, optional verification state; click target and actions clear |
| `DocumentDetail` | Side panel at 1024px and above, bottom sheet below | Original file preview, safe metadata, privacy-aware loading |
| `Panel/Card` | Layered surface, soft border, 16px radius | No random metrics/decoration; predictable padding |
| `Badge` | Neutral/semantic tint + text | Only meaningful statuses: Pending, Verified, Failed, Revoked, Expiring |
| `Dialog` | Focused overlay on desktop, bottom sheet on phones | Clear title, focus trap, escape behavior, safe destructive confirmations |
| `UploadDialog` | Scan on touch devices, photo and files | Keep the target patient visible and preserve upload progress, cancel and retry states |
| `Drawer` | Supporting details | No nested drawer/dialog stacks for common flows |
| `Tabs` | Subtle underline/selected surface | Use for closely-related content, not mandatory primary navigation |
| `Table` | Compact row dividers | Desktop; header, sort/filter, horizontal strategy if needed |
| `MobileList` | Responsive alternative to table | Retain units and source/date, not a truncated summary of clinically important results |
| `Chart` | One subtle blue primary series; semantic alerts only | Units, dates, legend/status, accessible data table, reference/comparability notes |
| `Toast` | Quiet, short | No patient names, diagnoses, report titles, tokens or medical values in lock-screen style previews |
| `Skeleton` | Shape-preserving neutral surfaces | Never imply trusted data has loaded; reduced-motion alternative |
| `EmptyState` | Compact, informative | Short headline, one actionable CTA; illustration optional, never dominant |

Use shadcn/ui standardized via Tailwind semantic variables and shared wrappers. **Lucide React** outline icons, usually 18–20px with consistent ~1.75–2px stroke. Icons convey purpose, not decoration; no emoji navigation and no second icon family.

## 6. Screen hierarchy and behavior guardrails

Canonical screen layouts and states are documented in **[`screen-spec.md`](./screen-spec.md)**. It is normative for UI composition **only**; it may not override the SRS, authorization rules, API contracts, or existing completed feature behavior.

Global hierarchy: **current patient → page title/context → primary action/search → relevant content → secondary controls**. Do not render filler analytics when the selected patient has no records. If there is no active patient, the overview's main hero should have a compact call to action rather than a giant block.

Empty, loading, failure, insufficient permission, offline, no patient, processing pending, verified/unverified, and success states must all have intentional visual patterns. Keep the distinction between storage success and OCR success explicit.

## 7. Medical accessibility and privacy

- Target **WCAG 2.2 AA**: semantic regions, labeled controls, keyboard traversal, focus visibility, screen-reader status, contrast, reduced motion, non-color-only interpretation, 200% zoom and responsive reflow.
- Data charts must not imply diagnostic conclusions; clearly differentiate manually entered, OCR-extracted, and verified data; retain test units, reference intervals and source report links.
- Respect active patient and caregiver permissions on every sensitive action; never display protected data as background placeholder or mocked content in production.
- Don't persist document previews/medical details in service-worker cache or browser offline storage by default; redact sensitive toast and analytics payloads.
- Secure sharing, AI consent and account recovery must prioritize clear language over clever interface patterns.

## 8. Migration rules for an already-implemented application

These rules apply **now**, because development is underway and roadmap **P1.2 is complete**.

1. **Do not scaffold a new app or rebuild functioning views.** Inspect existing styles, tokens, components, routing, responsiveness and test coverage first.
2. Make a single design-token update; adapt existing shared components rather than adding parallel UI libraries.
3. Migrate shared shell first, then screens incrementally. A screen's behavior, routes, API calls, permissions and form validation must remain unchanged unless the SRS requires otherwise.
4. Preserve user-facing labels and workflows unless the wording/structure violates an explicit design requirement; do not add placeholder medical data.
5. Avoid mass restyling without screenshots at mobile + desktop widths in light + dark.
6. Document accepted exceptions (e.g., missing APIs/empty state) instead of inventing new functionality.
7. Do not declare redesign complete solely on passing TypeScript/lint. Review contrast, both themes, screen states, mobile viewport, focus and functionality.
8. Existing UI approved implementation takes precedence over speculative layout changes; escalate conflicts instead of silently changing scope.

## 9. Design QA checklist / acceptance

- [ ] Ink (default light) and Ink dark render using semantic tokens, including the Today panel and paper-sheet thumbnails, on each principal view.
- [ ] Instrument Serif headings and Instrument Sans UI text load locally with no remote font requests.
- [ ] Switching themes doesn't change data, navigation, authorization or medical behavior.
- [ ] The signed-in user's own profile opens by default when available. Active patient name/context is prominent and the no-patient state never exposes unrelated patient data.
- [ ] Primary CTA and active navigation visually prominent without multiple competing neon elements.
- [ ] Search, lists, charts, buttons, badges, dialogs and empty/error/loading states coherent across themes.
- [ ] The desktop rail and phone top and bottom bars show the expected controls. Health segments and both legacy hashes open the corresponding content.
- [ ] At the 767px shell breakpoint, phone dialogs become bottom sheets. Documents stays month-grouped and switches from a details sheet to a side panel at 1024px.
- [ ] Upload offers photo and files on all supported devices and scan only on touch devices. Check picker cancellation, retry and focus restoration.
- [ ] Keyboard, focus, contrast, zoom, mobile safe areas and responsive width checked.
- [ ] Check PWA installation, icons, standalone display and safe areas. Verify absence of a service worker and offline medical caching.
- [ ] No arbitrary palette additions, random gradients, overlarge empty-state headlines or filler stats.
- [ ] Clinical data always displays provenance, units, dates and verification as applicable.
- [ ] Existing P1.2 interactions and tests remain operational after style migration.

**Conflict order:** SRS and security requirements → approved architecture/API contracts → this canonical design system → screen-specific presentation spec → individual mockups. Mockups illustrate appearance, not undocumented features or permissions.
