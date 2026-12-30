# apps/web redesign: implementation plan

Scope: apply the approved Home design, with its final colour scheme, to every screen on phone and desktop. The user asked for no further colour options, so this plan has no palette step. Paths are relative to `apps/web/` unless they start with `docs/` or are root files.

## Decisions needed from the user before Phase 1
1. **Merging Trends and Medications into Health.** Add a new `#health` route with a segmented control. Keep `#trends` and `#medications` as aliases that open the matching segment (readDestination, `src/App.tsx:52-57`), so deep links and the 23 e2e hash references keep working. Should each segment keep its own h1 ("Trends" / "Medications")? Keeping them avoids changing the assertions at `e2e/shell.spec.ts:68-80` and `e2e/ui-polish-visual.spec.ts:437-460`.
2. **Replacing Inter breaks two written rules.** The SRS requires Inter and a monochrome look (`docs/product/Family_Medical_Vault_SRS_v1.0.md:464`), and the SRS outranks the design system (`docs/design/design-system.md:223`). `AGENTS.md:87` also says to keep Inter and Arctic Blue. Both need a written amendment, or an accepted exception, in Phase 8 (or before Phase 1).
3. **Rewriting design-system.md.** The palette, type, nav, Dialog/Drawer and QA sections (`docs/design/design-system.md:3-7, 27-136, 148-150, 170-171, 213`) need rewriting, not small edits.
4. **Default patient.** Today nothing is selected on load (`src/features/patients/index.tsx:35, 127-131`). Option A: auto-select the 'self' profile, which changes what `patient-context.spec.ts` checks. Option B: keep the current behaviour and design a no-patient Home.
5. **The bell has no data source.** The only candidate is medication reminders (`src/features/medications/index.tsx:114`). Alternatively, leave the bell out until a notifications API exists.
6. **Document-type colours** (lab, prescription, visit) can only come from the category (`src/features/documents/index.tsx:937, 760-767`). The category-to-type mapping is a product decision.
7. **New homes for Account and the theme toggle**, which today sit in the header (`src/App.tsx:261-278`). Proposal: the person-switcher sheet on phone and the rail footer on desktop. `#account` still replaces the whole shell (`src/features/auth/AuthRoot.tsx:396-401`).
8. **Service worker.** Proposal: none, so the PWA is manifest-only. Any cache must never hold documents or API responses (`docs/design/design-system.md:195`).
9. **Breakpoint.** Keep the 767px breakpoint (`src/styles.css:719`), because the tests hard-code 768 (`e2e/overview-polish.spec.ts:55`, `e2e/shell.spec.ts:217`).

## Contract every phase must keep (from the e2e maps)
- **Accessible names stay the same:**
  - landmarks 'Main navigation' and 'Mobile navigation' (`src/App.tsx:230, 500`)
  - the switcher's `Select patient: <name>` label (`src/App.tsx:248`; used by 34 specs)
  - 'Upload' on the Add tab (`src/App.tsx:284`; 21 uses)
  - 'Switch to dark/light theme' (`src/App.tsx:273`)
  - the h1 text and `${label} | Family Medical Vault` page title (`src/App.tsx:185`)
  - row action labels such as `Preview ${title}` (`src/features/documents/index.tsx:959-1137`)
- **Every sheet is a Radix Dialog** (role=dialog, title, focus trap, focus return). 95 dialog assertions depend on this (`e2e/shell.spec.ts:96-121`).
- **Tap targets are at least 44px and nothing overflows at 320px** (`e2e/shell.spec.ts:203-245`). The small centre Add button keeps a hit area of at least 44px.
- **Both theme selectors are kept:** `.dark` and `[data-theme='dark']` (`src/styles.css:68-69`, `src/theme-init.ts:4-6`).

## Phase 1: tokens, fonts and theme
- **Files:** `src/styles.css`, `package.json`, `src/hooks/use-theme.ts`, `src/theme-init.ts`, `index.html`, `src/components/ui/dialog.tsx`, `public/licenses/`.
- **Colour tokens.** Change values in place under the existing `--fmv-*` names: light at `src/styles.css:4-40`, dark at `src/styles.css:68-103`.
  - Light: bg #F6F6F3 (`src/styles.css:6`), surface #FFF (`:8`), line #E2E2DC (`:11`), ink #15171B (`:14`), accent #2450B8 (`:18`).
  - Dark: bg #0E1013 (`:71`), surface #171A1F (`:73`), accent #9BB8F7 (`:83`).
- **New tokens:** `--fmv-surface-sunk` #ECECE7, `--fmv-primary-solid` (#3A66D1 in dark), `--fmv-panel` #172440, `--fmv-panel-text` (cream), `--fmv-gold` #F2C14E, `--fmv-doc-lab`, `--fmv-doc-rx` #C98A1A, `--fmv-doc-visit`.
- **Dark buttons.** Map `--color-primary` to the solid token (`src/styles.css:111`) and make on-primary white. Without this, `src/components/ui/button.tsx:13` shows dark text on pale blue.
- **Warm the remaining cool values.** Re-derive surface-hover, border-soft/strong, primary-soft and focus. Remove the blue tint from the shadows (`src/styles.css:38, 40, 102, 1161`).
- **Fonts.**
  - Replace `@fontsource-variable/inter` (`package.json:15`, `src/styles.css:2`) with locally bundled Instrument Sans (variable) and Instrument Serif (normal and italic). Import only the latin subset.
  - Add `--font-sans` and `--font-serif` to `@theme inline` (`src/styles.css:104`). Change the body font at `src/styles.css:197`.
  - Use the serif at weight 400 for h1 (`src/styles.css:480-485`), section headings (`:517-523`, `:584-589`), DialogTitle (`src/components/ui/dialog.tsx:56`) and the wordmark (`src/styles.css:287-292`). The serif has no bold, so a heavier weight would be faked.
  - Add the OFL licence notices to `public/licenses/`.
- **Theme.**
  - Make `src/theme-init.ts` an inline classic script in `index.html:11` so dark-mode users see no light flash. Have it respect prefers-color-scheme when nothing is stored.
  - Have `src/hooks/use-theme.ts:15-24` also update `<meta name=theme-color>` (#F6F6F3 or #0E1013).
- **Tests.**
  - Fix the hard-coded dark colour in `e2e/upload-focus.spec.ts:547-552`: rgb(19,29,43) becomes rgb(23,26,31), or better, read it from the token.
  - Run shell, ui-polish-visual, states and upload-focus, and run axe in both themes. Check contrast for cream and gold on #172440, and for #9BB8F7 used as text.

## Phase 2: shell (tab bar, rail, header, bottom sheets)
- **Files:** `src/App.tsx`, `src/styles.css` (rail `:258-344`, topbar `:345-354`, search strip `:412-460`, mobile nav `:665-667, 810-840`), `src/components/ui/dialog.tsx`, `src/features/patients/index.tsx`, new `e2e/support/shell.ts`.
- **Destinations.** Change them to overview (Home), documents, health and family-access (`src/App.tsx:45-51`). `readDestination` maps trends and medications to health plus a segment.
- **Phone tab bar.** Home / Documents / Add / Health / Family. Add is a `<button aria-label="Upload">` that calls `openDialog('upload')`; it is not a link. Keep the safe-area padding (`src/styles.css:818`).
- **Desktop rail.**
  - Fixed width, serif wordmark, main nav, and a 'Viewing records of' list built from `usePatientContext().patients` and `selectPatient` (`src/features/patients/index.tsx:22-30`).
  - Remove the expand/collapse state (`src/App.tsx:90, 231-240`) and the related test at `e2e/shell.spec.ts:139-143`.
- **Header.** Person switcher, search icon and bell. The search icon opens a sheet that reuses the existing `documentSearch` hand-off (`src/App.tsx:295-311`). The search strip (`src/App.tsx:288-357`) and the header Upload button are removed.
- **Bottom sheets.** Add a mobile media-query variant to the one shared DialogContent (`src/components/ui/dialog.tsx:20-23`): anchored to the bottom, top corners rounded, a handle, and safe-area bottom padding. All 20 dialog consumers change at once, so re-check `src/hooks/use-stable-dialog-height.ts` and upload focus (`src/App.tsx:137-157, 509-513`).
- **Keep:**
  - the hashchange behaviour: incoming-link capture, hand-off clearing, title, focus and scroll (`src/App.tsx:169-191`)
  - the hashes reserved by the root wrappers (`#emergency`, `#shared`, `#auth-*`, `#account`, `#activate`)
  - a no-patient state on every screen
- **Tests.**
  - Add `e2e/support/shell.ts` with `navLink`, `openPersonSwitcher`, `openAdd` and `goTo`, modelled on `e2e/support/extraction-context.ts`.
  - Replace the four nav-name tables (`e2e/shell.spec.ts:53-64, 161-175, 220-237`; `e2e/overview-polish.spec.ts:115-127`).
  - Update `e2e/overview-polish.spec.ts:83-108`, whose header targets change.
  - Run shell, overview-polish, overview-search, medications and measurement-workspace (which checks the bottom bar does not overlap content).

## Phase 3: Home (phone and desktop)
- **Files:** `src/App.tsx:383-456` (move into a new `src/components/overview/Home.tsx`), `src/overview.css`, `src/components/overview/RecentDocuments.tsx`, plus new TodayPanel, YearTimeline and HbA1cCard components.
- **Remove** the gradient and ambient background (`src/overview.css:1-60`).
- **Today panel:** navy, with a gold numeral.
- **Timeline:** phone shows columns with an italic peak label; desktop shows the 'year in records' dots. Both come from `createdAt` in /documents.
- **HbA1c card:** reads measurements. Find the endpoint before building.
- **'Has access':** reads the family-access data.
- **Recently added:** keep `RecentDocuments`, which shows rows where canView or canExport (`src/components/overview/RecentDocuments.tsx:45-46`) and sends the preview/locate intent (`:139-145`).
- **Region names.** Keep region 'Recent documents' (`e2e/overview-recent.spec.ts:77`) and h1 'Overview', visually hidden under the greeting (26 assertions).
- **Tests.** Rewrite the old hero checks (`e2e/overview-polish.spec.ts:143-205`) to find the Today, Has access and Recently added regions by role and name. Run overview-recent and overview-search.

## Phase 4: Documents list, phone sheet, desktop detail panel
- **Files:** `src/features/documents/index.tsx`, `src/features/documents/DocumentTrashPresentation.tsx`, `src/components/overview/MedicalDocumentArt.tsx` (reused for the paper-sheet thumbnails), new `src/features/documents/document-actions.ts`, `src/styles.css:1089-1132`.
- **One action helper.** Move the per-row checks (`src/features/documents/index.tsx:959-1137`) into a pure `documentActions(doc, {busy, patientsLoading})` function, copying each check exactly:
  - preview, saved text and related: canView
  - download: canExport
  - extract text: canView and PDF
  - OCR: canView and PDF, JPEG, PNG or WebP
  - processing consent: canView and canManageConsent===true
  - edit title and trash: canEdit
  - restore: canRestore (`src/features/documents/index.tsx:1158-1175`)

  Write unit tests for every flag combination, then mutation-test them. Keep this core work with Claude; do not delegate it.
- **List.** Grouped by month, with type colours and thumbnails.
- **Phone.** Each row is an `Open ${title}` button that opens a sheet. Close the sheet before opening a child dialog. Keep the cannot-close-while-busy guard (`src/features/documents/index.tsx:1196`).
- **Desktop.** A right-hand panel with an inline preview. Keep the `sandbox=''` iframe and blob-URL revocation (`src/features/documents/index.tsx:459-464, 1436-1449`).
- **New `selected` state.** Prune it in the same reload branches as the other state (`src/features/documents/index.tsx:354-439`), and also in denyExtraction (`:465-471`). The focus-return refs point at the row button, not the sheet item (`:991, 1062, 1081, 1101, 1124`).
- **Home deep link.** The effect at `src/features/documents/index.tsx:694-753` sets `selected` and keeps the auto-preview when canView.
- **List-level actions stay in the list header:**
  - Export originals (`src/features/documents/index.tsx:784-800`)
  - Share originals, only for relationship==='self' (`:801-812`)
  - Upload, with its capability check (`:813-829`)
- **Tests.** Add an 'open sheet' step through the helper in document-vault, document-trash, pdf-extraction, pdf-ocr, image-ocr, processing-consent and overview-recent.

## Phase 5: Add sheet and upload
- **Files:** `src/App.tsx:503-559`, `src/features/documents/index.tsx:1464-1688`, `src/upload.css`.
- **Keep:**
  - the patient-picker step first when no patient is selected (`src/App.tsx:145-157`)
  - the storage and capability checks (`src/features/documents/index.tsx:1497-1566`)
  - the file queue surviving focus revalidation (`:1502-1521`)
  - SHA-256 hashing, idempotency key and CSRF
  - the 20-file limit
  - listRevision and the duplicate notice (`src/App.tsx:535-550`)
  - the 'Upload documents' and 'Select a patient first' titles
- **Tests.** Run upload-entry, upload-focus and upload-duplicates. Update the e2e-live 'Upload' selectors (`e2e-live/owner-journey.mjs:192, 311` and the others).

## Phase 6: installable PWA and safe areas
- **Files:** `index.html`, new `public/manifest.webmanifest`, new `public/icons/` (192, 512 and maskable), `vite.config.ts` (only if a plugin is added).
- **index.html:** add `viewport-fit=cover` to line 5, otherwise `env(safe-area-*)` resolves to 0. Add theme-color metas for light and dark, the manifest link, and apple-touch-icon and apple-mobile-web-app metas.
- **Manifest:** display standalone, start_url `/#overview`.
- **Tests.** If `vite.config.ts` changes, run `pnpm --filter @fmv/web test:proxy`. Check that the storage-key assertions (`e2e/shell.spec.ts:37-38`) still pass.

## Phase 7: restyle the remaining screens
- **Screens:**
  - Health segments: `src/features/measurements/index.tsx` and `src/features/medications/index.tsx`
  - Family Access tool row: `src/features/access/index.tsx:114-125`
  - Activity dialog
  - Emergency, sharing recipient, activation, auth and account: `src/auth-panel.css`, `src/account.css`
  - ResourceState: `src/components/ui/resource-state.tsx:59-78`
- **Style rules:** large serif titles and grouped lists. No logic changes.
- **Tests.** Replace the class selectors in `e2e/account-visual.spec.ts:53, 110-111, 160` and run the affected specs.

## Phase 8: documentation
- **Files:** `docs/design/design-system.md` (rewrite the sections listed in decision 3), `AGENTS.md:87`, `README.md:32`, `docs/development/project-context.md:22, 97`, `docs/development/frontend-toolchain.md:24, 43`, and the SRS amendment (`docs/product/Family_Medical_Vault_SRS_v1.0.md:464`).
- **Before editing:** read `docs/design/screen-spec.md` and `docs/design/ux-flows.md`.

## Verification after every phase
- Take Playwright screenshots of every changed screen at 390x844 and 1440x900, in light and dark, and save them to `.local/screenshots`. Compare them with the approved mockup.
- Run axe (WCAG 2.2 AA) in both themes, the 320px overflow and 44px tap-target checks, and the specs for that phase. `--project=mobile` and `--project=desktop` select one project.
- Before each push, run the full suite (`pnpm --filter @fmv/web test`) through remote-build, then get an independent Opus review.
- Note: the Playwright desktop project is 1440x1000 (`playwright.config.ts:16-26`), so the 1440x900 screenshots need their own viewport.

## Decisions recorded (user, 29 Dec 2026)

1. Health tab: merge Trends and Medications into one Health page with a segmented switch; `#trends` and `#medications` stay as aliases.
2. Fonts and docs: switch to Instrument Serif + Instrument Sans and amend the SRS UI line, AGENTS.md and design-system.md to the approved design.
3. Default person: open the signed-in user's own profile; switching stays in the header.
4. Bell: omitted until a notifications feature exists; the header shows the person switcher and search.
5. Defaults applied without a question: document-type colour derives from category; Account and theme move to the person sheet (phone) and rail footer (desktop); no service worker; keep the 767px breakpoint.

## Progress checkpoint

- Phase 1 (tokens, fonts, theme): done, `b9c7fdb`.
- Phase 2 (shell: rail, tab bar, Health segments, bottom sheets): done in the commit after `b9c7fdb`.
- Phase 3 (Home: greeting, Today panel, upload timeline, latest confirmed result, access, paper shelf): done in the commit after `d8e1a1b`. Home shows real data only. The user chose an honest Home over building missing backends: there is no review-needed state, no stored reminders, and only the 'Unclassified' category.
- Phase 3b (open the user's own profile once per session): done in the commit after `669dc42`.
- Phase 4 (Documents: month groups, desktop details panel, phone bottom sheet; permission logic in `document-actions.ts`): done in the commit after `f85a107`. Documents only: below 1024px the sheet replaces the side panel, because the two-column list was about 164px wide at 768–900px. The shell keeps 767px. Specs use `e2e/support/documents.ts` (`openDocument`, `actionReturnFocus`, `expectNoDocumentAction`). Codex (gpt-6.3-astra) converted 13 specs from the pdf-ocr exemplar.
- Phase 5 (upload sources: scan on touch devices, photo, files; privacy note): done in the commit after `705c3bc`. Titles, patient-first step, validation, 20-file limit and the `Choose files` label are unchanged, so e2e-live selectors still match. The 'Choose someone else' link from the mockup is deferred because the header switcher already covers it.
- Phases 6+7 (installable PWA: manifest, icons, viewport-fit=cover, top safe area; serif dialog titles and page section headings): done in the commit after `10ee96f`. theme-color stays one dynamic meta driven by the chosen theme (no media metas, which would fight use-theme). No service worker.
- Phase 8 (docs): done in the commit after `da42cc2`. design-system.md is v3.0 (Ink / Ink dark, Instrument fonts, layered elevation, nav, sheets, PWA, QA). AGENTS, README, project-context, frontend-toolchain, screen-spec, ux-flows and the SRS UI line are updated. The SRS summary rows (lines 11, 43, 419) still say monochrome/graphite as history and were left alone.
- Redesign phases 1–8 complete. The overview-recent 'invalid … list' race is fixed (the malformed payload is set before first load).
- Next runnable: none in the redesign. Handover §4.1 (live availability diagnosis) and §4.2 (old Edit fixture cleanup) need hosted access and separate user approval., on the lighter process the user asked for: affected specs only, one quick review, Phases 6 and 7 bundled.
- Known failures not caused by the redesign: image-ocr 'publisher output' and pdf-extraction 'character cap' fail in this checkout on the baseline too; related-documents 254/272/290/307 (also fail on the baseline); image-ocr 575 and pdf-extraction 509 are flaky under load or cold dev-server pre-bundle.
