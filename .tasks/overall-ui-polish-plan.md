> Initial implementation plan; independent review and the delivery report record subsequent refinements.

# Overall UI polish — plan

Source-only pass. Authority: `docs/design/design-system.md` (Arctic Blue / Obsidian & Electric Blue, Inter, Lucide, existing Radix/shadcn primitives) > screen-spec > skills. Overview is the visual benchmark and keeps its illustration, hero gradient and composition untouched.

Image inspection works in this session: `reference/screens-before/overview-1440-light.png` and `overview-390-dark.png` were viewed. Additional synthetic Medications and Trends baseline captures were subsequently provided for further review; do not assume they have been inspected yet.

## Screen inventory (implemented)

| Screen / surface | Source |
|---|---|
| Shell: rail, topbar, patient switcher, search strip, mobile nav, upload dialog host | `App.tsx`, `styles.css`, `overview.css` |
| Overview (benchmark) + Recent documents | `App.tsx`, `overview.css`, `components/overview/RecentDocuments.tsx` |
| Documents: toolbar, view switcher, filters, list rows, trash rows, preview/edit/trash dialogs | `features/documents/index.tsx`, `DocumentBrowserControls.tsx`, `DocumentTrashPresentation.tsx`, `DocumentSearchNotice.tsx`, `upload.css` |
| Upload dialog (patient card, category, file picker, queue) | `DocumentUploadForm` in `features/documents/index.tsx`, `upload.css` |
| Patient picker dialog + managed profile form | `features/patients/index.tsx`, `ManagedProfileForm.tsx` |
| Family Access: entries, invitation/request review, proposal form, link, invitations/grants | `features/access/index.tsx`, `activity/AccessActivityEntry.tsx`, `emergency/EmergencyProfileEntry.tsx`, `activation/ActivationIssuerEntry.tsx` |
| Trends + manual readings | `features/measurements/index.tsx`, `features/manual-readings/*` |
| Medications | `features/medications/index.tsx` and dialogs |
| Auth / account / reactivation | `features/auth/*`, `auth-panel.css`, `account.css` |
| Shared primitives | `components/ui/button.tsx`, `input.tsx`, `dialog.tsx`, `resource-state.tsx` |

## Observed defects (source evidence)

1. **Family Access is effectively unstyled.** Raw `<input>`, `<select>`, number input and checkboxes have no classes; Tailwind preflight strips their borders/background, so fields are invisible boxes on the canvas. Buttons, labels, inputs and lists flow inline as one paragraph; invitations/grants are run-on text with inline buttons.
2. **Document rows**: up to nine ghost buttons are emitted inline with `{' '}` separators, interleaving destructive (`Move to Trash`) between `Edit title` and `Preview`. No row layout, meta hierarchy or action grouping.
3. **Documents toolbar**: `Patient: …`, `Export originals`, `Share originals`, the view switcher and `Upload documents` stack/flow arbitrarily inside `space-y-4`; Upload sits after a storage notice, far from the other actions. Loading, error and empty states are bare paragraphs.
4. **Preview dialog**: the PDF `<iframe>` has no size (browser default 300×150) inside a 512px dialog; images are unconstrained.
5. **Secondary button variant** is `bg-secondary` (`#F7FAFD`) on a white card — practically invisible (Clear filters, Cancel, active view tab). Outline uses the softest border.
6. **Inputs use 14px text**, which triggers iOS zoom-on-focus on the 390px target; raw native controls lack a themed baseline.
7. **Patient picker**: list items are unstyled ghost buttons with no boundary or selected affordance; the create-managed-profile form renders *before* the list of choices, inverting the dialog's primary task.
8. **Shell inconsistency**: mobile topbar (88px/20px padding) and bottom nav (14px labels, 56px items) differ between Overview and other routes; non-overview main padding differs (40px vs 28px). `destination-empty` forces `min-height: 280px` (spec: compact empty states).
9. **Dialogs**: title/description spacing is generic, overlay elevation is nearly invisible in light theme, no narrow-screen padding step.
10. **Family Access entry buttons** each sit in their own `my-4` block, producing a ragged vertical stack of single buttons.
11. **Account**: the lifecycle card is nested inside the account card with no top spacing (touches the action row) — card-in-card.
12. **Recent documents** title buttons use ghost hover backgrounds with zero padding (background hugs text).
13. Upload success notice in the shell is plain muted text; queue/picker typography uses 12–13px for essential guidance.

## Design decisions

- **No palette change.** Only semantic tokens; add `--fmv-overlay-elevation` and a `border-strong` Tailwind color mapping.
- **Base layer for native controls** (`@layer base` in `styles.css`): themed border, background, radius, 44px min height and 16px text for raw text inputs/selects/textareas; `accent-color` for checkboxes. Layered so every existing Tailwind utility on classed controls still wins.
- **Shared feature-surface classes** in `styles.css` (one cohesive section, no new stylesheet): `page-toolbar`, `panel`, `item-list`/`item-row` (title, meta, grouped actions), `field`, `inline-note` tones, `status-line`, `segmented`, `check-chip`. Reused by Documents, Family Access and patient picker.
- **Documents**: toolbar row (patient context left; Upload / Share / Export right); segmented Active/Trash switch; rows with title + meta + one action bar grouped as *Open* (Preview, Download) · *Text* (Extract, OCR, Saved text) · *Manage* (Related, Consent, Edit title) · *Move to Trash* last and danger-tinted. All buttons, names, conditions and handlers unchanged; only order within the row and wrappers change. Page Upload becomes outline to avoid competing with the header's primary Upload.
- **Preview dialog**: wider (`max-w-4xl`), iframe sized to `min(72dvh, 900px)` with a neutral frame; images contained. PDF pixels are not inverted.
- **Family Access**: grouped panels (invitation review, request review, proposal fieldset, generated link, patient access lists) using existing labels/legends only — no new headings or roles (tests rely on a single `status`/`alert`). Run-on text preserved verbatim; actions moved into a trailing action row. Entry buttons share one wrapping tool row.
- **Patient picker**: choices first, selectable rows with pressed state; managed-profile creation follows as a secondary block.
- **Shell**: unify mobile topbar and bottom nav with the Overview benchmark values across routes; compact empty states; consistent main padding.
- **Primitives**: secondary = tinted + visible border; outline uses strong border; Input 16px on mobile, 14px ≥640px; dialog spacing, elevation, mobile padding.
- **Account**: lifecycle section separated by a divider instead of a nested card.
- Trends/Medications already use a coherent card system; only shared primitive improvements reach them (no restructuring, to protect clinical layout and dialog-height tests).

## Files to change

`src/styles.css`, `src/App.tsx`, `src/components/ui/{button,input,dialog}.tsx`, `src/components/overview/RecentDocuments.tsx`, `src/features/documents/{index.tsx,DocumentBrowserControls.tsx,DocumentTrashPresentation.tsx,upload.css}`, `src/features/patients/index.tsx`, `src/features/access/index.tsx`, `src/features/{activity/AccessActivityEntry,emergency/EmergencyProfileEntry,activation/ActivationIssuerEntry}.tsx`, `src/features/auth/{AccountLifecyclePanel.tsx,auth-panel.css}`, new test `e2e/ui-polish-visual.spec.ts`.

## Verification (authored, not run here)

New Playwright spec with all API routes intercepted before navigation: Documents (rows, trash, preview dialog, upload dialog with queued file), Family Access (manager), patient picker; desktop 1440×1000 and mobile 390×844 in both themes with screenshots; 320px overflow checks; 44px target checks on row actions; axe on representative states. Coordinator must run lint, typecheck, the full e2e suite and inspect screenshots.
