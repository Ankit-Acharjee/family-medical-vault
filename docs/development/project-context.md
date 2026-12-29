# Project context — Family Medical Vault

Snapshot as of **29 December 2026**. This orients a Claude Code session. It **does not replace** the canonical
specifications: when they disagree, follow the canonical owner documents and the actual source, and report the conflict.
For pending work and the order to do things in, see [claude-handover.md](claude-handover.md).

## 1. Purpose and non-goals

- Private-first medical records vault for individuals and authorized family caregivers (~20–30 family users at first),
  responsive web/PWA only. ₹0 recurring cost is a **target**, not a guarantee. Source: [scope](../product/scope.md).
- Success focus: a family member can upload, find, view, share and understand existing medical documents easily.
- Non-goals: expenses/insurance/billing, manual visit/symptom/consultation notes, recordings/transcription, hospital
  administration, native apps, per-dose adherence dashboards, autonomous diagnosis or prescribing.

## 2. Actual stack and module map

Taken from the installed `package.json` files, not from older decision text.

| Area | Actual |
|---|---|
| Runtime | Node 24.14.0, pnpm 10.33.0 (checked 29 Dec); `engines` node 24.x / pnpm 10.33.x |
| `apps/web` | React 19, Vite 8, TypeScript, Tailwind 4, Radix Dialog/Slot (shadcn conventions), Lucide, Inter (bundled locally), pdfjs-dist, tesseract.js (local OCR), qrcode-generator; tested with Playwright + axe |
| `apps/server` | NestJS 12 modular monolith, REST/OpenAPI (Swagger only outside production), Prisma 7 + `@prisma/adapter-pg`, AWS S3 SDK (for R2), yazl (export zips) |
| `packages/contracts` | Shared validated API schemas (built before web/server typecheck) |
| `infra/` | Local scripts (`infra/scripts/*.mjs`), CI tools, live E2E runners, backup/recovery drill tooling |
| Data | One primary PostgreSQL (`fmv` schema; Supabase in hosted). 36 local migration directories, latest `20261201000100_emergency_qr` (local count only; hosted status **not queried** 29 Dec) |
| Hosted (dev) | Supabase PostgreSQL + Supabase Auth, private Cloudflare R2. Production hosting is still an open validation |

**Not installed:** TanStack Query, although [decisions.md](../architecture/decisions.md) lists it. Do not install it to
"match" the doc; flag the conflict instead (see §8).

## 3. Identity, access, source and privacy invariants

Canonical owners: [AGENTS.md](../../AGENTS.md) (Non-negotiable), [scope](../product/scope.md) (Invariants),
[requirements index](../product/requirements-index.md).

- Immutable app-managed Person ID. No record exists without an owning Person ID. No ambient admin access.
- Enforce current patient authorization on **every** protected backend operation. A JWT patient ID or client-supplied
  Person ID is never permission. Keep one authoritative authorization store.
- The browser holds no provider tokens: opaque HttpOnly same-origin sessions, with encrypted server-side Supabase credentials.
- Revocation blocks future access immediately. Backups must not bring back deleted or revoked state.
- Originals are preserved independently of OCR/AI success until an authorized purge.
- Browser/local OCR output and saved text are **unverified**. Source attestations are separate from clinical diagnosis
  and from the current medication regimen. Only verified clinical facts feed trusted automation.
- No external AI without explicit documented consent. External AI providers are disabled and none is vetted.
- No medical content in logs, analytics or unencrypted backups. Use only synthetic data in development and tests.
  Do not load raw `.env*` or private journal contents into model prompts, and never print them or
  `docker compose config`. Authorized local execution may consume existing private config without printing it and
  emit whitelisted metadata only. Synthetic UI screenshots and local public reports may be read.

## 4. Implemented feature inventory (source/test evidence)

"Implemented" means it exists in source, with local and/or synthetic (intercepted) tests. That is **not** live
end-to-end or release acceptance of the whole feature (live evidence: §5). These features are **not missing work**:
do not list them as to-dos. Read the current feature reports below, not older readiness files alone, which can
predate the implementation.

- **Foundation:** workspace tooling, API foundation (request IDs, sanitized errors and logs), app shell, local
  infrastructure and migrations, CI workflow.
- **Identity:** P1.1 session boundary; personal and separate managed profiles
  ([AUTH-03](../../.tasks/p5-managed-profile-report.md)); issuer-approved managed-profile activation, with
  existing-owned identity merge **deferred** ([activation](../../.tasks/p5-activation-ui-report.md)); reversible
  self deactivation/reactivation, not record deletion ([AUTH-07](../../.tasks/account-lifecycle-report.md)).
- **Access:** invitations with claim plus separate owner approval, exact-document or patient grants with
  View/Edit/Export/Upload/Manage rights, expiry, revocation, access activity view.
- **Documents:** allocate/content/finalize upload, exact-byte duplicate warnings (no auto-dedupe;
  [DOC-06](../../.tasks/document-duplicate-warnings-report.md)), preview, original download, saved-text GIN search,
  Trash/Restore.
- **Extraction (P3):** PDF.js text, image OCR, selected PDF page OCR (up to 5 consecutive pages), conservative
  type/date/provider hints, opt-in related-document lookup, lab correction/confirmation, diagnosis source-only and
  prescription source-field review, owner-only external-processing consent ledger (no provider). See
  [P3 checkpoint](../../.tasks/p3-readiness-checkpoint.md).
- **Labs:** owner-confirmed lab comparison sets, manual readings, measurements/trends (UI-polished 24 Dec).
- **Medications:** source attestation ([P3 review](../../.tasks/p3-medication-review-report.md)) kept separate from
  explicit owner reconciliation with current/history status ([P4 owner UI](../../.tasks/p4-medication-owner-ui-report.md));
  medication [inventory](../../.tasks/p4-medication-inventory-report.md), [schedules](../../.tasks/p4-medication-schedule-ui-report.md) and [open-page generic reminders](../../.tasks/p4-open-page-reminders-report.md).
- **Summary/export:** [source-grounded summaries](../../.tasks/p4-grounded-summary-backend-report.md) and [summary exports](../../.tasks/p5-summary-export-report.md).
- **Sharing/emergency:** temporary selected-original links with revocation. Link protection stays `pending` with no
  independent confirmation ([report](../../.tasks/p6-link-protection-status-report.md)). Contact-only, opt-in,
  expiring, revocable emergency QR ([EMG-01](../../.tasks/emergency-qr-report.md)); physical scan and live use unverified.
- **Recovery (synthetic only):** disposable encrypted DB dump plus one original, with a signed metadata receipt
  ([report](../../.tasks/p6-signed-recovery-integration-report.md)). No real backup publication or scheduler.
- **Hardening (24 Dec):** limiter 503/429 separation, 5s admission/execution timeouts
  ([report](../../.tasks/dec24-core-acceptance-report.md)).

## 5. Live E2E vs release acceptance

Completed bounded live journeys on the dedicated development Supabase/API/R2 used synthetic, non-medical fixtures:
owner/anonymous core (7 Dec), two-account isolation (8 Dec), View-only caregiver (8 Dec), PDF saved text (8 Dec),
printed-image OCR (8 Dec, recovered continuation) and scanned PDF (8 Dec, after a fix). **Live Edit/Export is
incomplete.** None of these is whole-app E2E, physical-device, clinical-accuracy, independent restore protection or
release (G1–G6) acceptance. Details and links: [handover §5](claude-handover.md#5-completed-live-journeys-vs-unverified-flows).

## 6. Theme and toolchain

- Visual authority: `docs/design/design-system.md`. **Arctic Blue** light (default) and **Obsidian & Electric Blue**
  dark, Inter, semantic tokens, Lucide, shadcn/Radix primitives. Monochrome/graphite and teal palettes are deprecated
  ([AGENTS.md](../../AGENTS.md)).
- Frontend workflow and standards: AGENTS.md "Frontend UI/UX Engineering Standards". Toolchain status:
  `docs/development/frontend-toolchain.md`.
- Browser verification so far is Chrome/Chromium only. Safari/Firefox/real-device responsive and accessibility QA is a
  **required release validation**, not optional.

## 7. Command map (from root/app `package.json`)

| Purpose | Command | Notes |
|---|---|---|
| Install | `pnpm install --frozen-lockfile` | |
| Build / types | `pnpm build`, `pnpm typecheck` | builds contracts + Prisma generate first |
| Lint / format | `pnpm lint`, `pnpm format:check` (`pnpm format` writes) | |
| Dev | `pnpm dev` (API+web, Docker-free), `pnpm dev:web` (127.0.0.1:5173), `pnpm dev:server` (127.0.0.1:3000) | server dev loads root `.env` if present |
| Web tests | `pnpm --filter @fmv/web test` (proxy + Playwright) | full suite ~1,054 cases; prefer targeted specs |
| Server tests | `pnpm --filter @fmv/server test` | |
| Infra / security | `pnpm test:infra`, `pnpm test:security`, `pnpm ci:lint`, `pnpm security:secrets`, `pnpm security:dependencies` | Docker-free |
| DB (local, Docker) | `pnpm local:up`, `pnpm local:down`, `pnpm local:status`, `pnpm db:migrate`, `pnpm db:status`, `pnpm test:db` | Docker only when necessary; stop afterwards; never reset volumes |
| OpenAPI | `pnpm openapi` | no listener |
| **Live E2E (hosted writes)** | `pnpm e2e:live`, `pnpm e2e:access`, `pnpm e2e:text`, `pnpm e2e:ocr`, `pnpm e2e:scan`, `pnpm e2e:edit` (separate scripts) | e.g. `pnpm e2e:edit --check` is local and network-free. `--run` needs **explicit user approval** for that exact scope ([runbook](live-edit-e2e.md)) |

## 8. Latest user preferences (29 Dec)

- The user-launched Claude Code session takes over directly. No Codex coordinator or old CLI worker is required. Use
  Opus 5.5 at `--effort medium`, with no OpenCode/AGY/native fallback unless the user asks for one.
- Minimal progress output: speak only for required input or a blocker; final summary at most 5 lines.
- Autonomous loop: plan → implement → review → fix → check → commit (descriptive brief body) → push `develop` →
  next runnable task, with no routine per-feature confirmation. `main` is for approved releases only.
- These keep their own separate gates: hosted writes, deploys, purge, security policy, providers, paid resources.
- Prefer Docker-free work. No Lambda and no added infrastructure or providers. B2 is the existing backup destination.
  Bitwarden is the user's optional personal store, not an app dependency.
- Optional/deferred (not release gates): MFA/recovery expansion, external AI providers, new infrastructure,
  performance refactors. Release gates such as Safari/Firefox/device QA are not deferred.
- Existing approvals cover their exact original scope (incl. its revalidated cleanup) without re-asking; new or
  expanded hosted scope needs fresh approval.

## 9. Stale and conflicting documentation

| Document | Stale claim | Current evidence |
|---|---|---|
| Root `README.md` body | P0-only status; "no patient, authentication, database, storage endpoints"; graphite/monochrome theme; contracts without domain schemas; Docker-first local start | Source has P1–P6 slices; blue themes per AGENTS.md; Docker-free `pnpm dev` preferred |
| `docs/architecture/decisions.md` | UX row "Monochrome light + graphite dark"; Frontend "TanStack Query" | AGENTS.md blue themes; TanStack Query not installed. **Flag, don't rewrite or install** |
| Roadmap v1.0 §1 design | adaptive monochrome | superseded by AGENTS.md / design system |
| `.tasks/dec24-core-acceptance-report.md` delivery | `0f7ffff` local/unpushed | included in the `ca23a67` push on 24 Dec |
| `docs/development/agent-routing.md`, AGENTS.md routing | Codex supervisor/coordinator, AGY/OpenCode pools | historical orchestration. Direct Claude takeover applies, and the security boundaries remain |
| `docs/development/live-edit-e2e.md` | 8 Dec approval implies a rerun is runnable | the 8 Dec approval covers only its exact original scope (incl. revalidated cleanup); a replacement fixture, renewed grant or expansion needs fresh approval |

Precedence: latest AGENTS.md and design system > older style text; actual source/slice evidence > older progress claims.

## 10. Reference index

- Canon: [AGENTS.md](../../AGENTS.md), [docs router](../README.md), [scope](../product/scope.md),
  [requirements index](../product/requirements-index.md), [decisions](../architecture/decisions.md),
  [open validations](../architecture/open-decisions.md).
- Planned reference only (not proof of implementation): [Implementation Roadmap v1.0](../product/Family_Medical_Vault_Implementation_Roadmap_v1.0.md). The supplied roadmap wording is preserved; metadata line-break whitespace was normalized for Git, and the parent-directory original is untouched.
- Development: [live Edit/Export runbook](live-edit-e2e.md), [agent routing (historical)](agent-routing.md).
- Evidence reports (`.tasks/`): [core](../../.tasks/live-core-journey-report.md),
  [isolation](../../.tasks/live-access-baseline-report.md), [View-only](../../.tasks/live-access-journey-report.md),
  [text](../../.tasks/live-text-journey-report.md), [OCR](../../.tasks/live-ocr-journey-report.md),
  [scan](../../.tasks/live-scan-journey-report.md), [24 Dec hardening](../../.tasks/dec24-core-acceptance-report.md),
  [UI polish](../../.tasks/overall-ui-polish-report.md), [P3](../../.tasks/p3-readiness-checkpoint.md),
  [P6 recovery](../../.tasks/p6-signed-recovery-integration-report.md),
  [P6 link protection](../../.tasks/p6-link-protection-status-report.md),
  [managed profiles](../../.tasks/p5-managed-profile-report.md), [activation](../../.tasks/p5-activation-ui-report.md),
  [account lifecycle](../../.tasks/account-lifecycle-report.md),
  [duplicates](../../.tasks/document-duplicate-warnings-report.md),
  [medication review](../../.tasks/p3-medication-review-report.md),
  [medication owner UI](../../.tasks/p4-medication-owner-ui-report.md), [emergency QR](../../.tasks/emergency-qr-report.md).
- Referenced by the canon but not reviewed for this snapshot: `docs/design/design-system.md`, `docs/domains/*`,
  `docs/security/access-control.md`, `docs/operations/backup-recovery.md`, `docs/architecture/auth-sessions.md`,
  `docs/development/frontend-toolchain.md`, `docs/development/live-core-e2e.md`, the SRS.
