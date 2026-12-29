# Family Medical Vault — Implementation Roadmap

**Document ID:** FMV-ROADMAP-001

**Version:** 1.0 · 04 November 2026

**Status:** Proposed execution plan; approved requirements remain authoritative

**Companion sources:** `Family_Medical_Vault_SRS_v1.0.md`, `AGENTS.md`, `docs/product/requirements-index.md`, `docs/architecture/decisions.md`, `docs/design/design-system.md`

> This roadmap sequences *implementation*; it does not expand or rewrite scope. Requirement IDs refer to the canonical SRS/Codex documentation. If the roadmap and SRS conflict, **the SRS wins**. Never infer an implementation detail or claim free-tier capabilities without validating them.

## 1. Delivery approach

**Target:** A private, responsive, easy-to-use medical vault for an initial family cohort (~20–30 people), designed to grow without premature microservices.

**Approved stack:** `pnpm` monorepo; `apps/web` = React + Vite + TypeScript; `apps/server` = NestJS + TypeScript REST/OpenAPI modular monolith; `packages/contracts` = shared API contracts; PostgreSQL + Supabase Auth; private Cloudflare R2; Docker/Compose; Cloudflare Pages frontend; Oracle Always Free backend preferred (Render fallback); GitHub Actions weekly backup runner; browser-first PDF/OCR; optional external AI only with explicit consent.

**Approved design:** adaptive monochrome; near-white light theme default, polished graphite dark theme; user-supplied desktop/mobile references; restrained icons/colors, accessible, straightforward flows. Earlier teal-accented drafts are superseded.

**Delivery principles:**
- Ship **small vertical slices**: authenticated UI + API + schema + authorization + tests together, rather than finishing all backend work before starting the frontend.
- Keep **one canonical owner per requirement**, and ask Codex to load only task-relevant domain files.
- Establish security/integrity from the first working feature; later security work covers audit, review, drills and hardening.
- Keep patient documents functional without AI. Never treat unverified clinical extraction as trusted data.
- Treat zero recurring cost as a **target, not a guarantee**. Don't silently enable a billable service or weaken retention/security.
- Use local PostgreSQL and local S3-compatible storage for development where practical; production services remain Supabase and R2.
- No artificial delivery dates. Each phase finishes when its acceptance gate passes, not when a calendar estimate expires.

## 2. Dependency and release sequence

```text
P0 Foundations
  └─ P1 Identity + authorization
       └─ P2 Secure document vault ──→ first useful private-vault milestone
            ├─ P3 OCR and extraction
            │    └─ P4 Medical data / trends / medications / summaries
            └─ P5 Secure sharing + emergency + profile lifecycle
                 └─ P6 Retention / backup / disaster recovery hardening
                      └─ P7 Production validation and family release
```

P5 may begin after P2 independently of P3/P4, but release gates must still honor relevant data dependencies. Audit event emission, secure deletion states, and backup-aware identifiers are introduced as their respective underlying features are built, not deferred wholesale to P6.

## 3. Phase-by-phase delivery plan

### P0 — Repository, design system, local environment and quality gates

**Outcome:** One command starts a usable local frontend/backend development system and creates a repeatable, tested foundation.

**Work packages**
1. Create `apps/web`, `apps/server`, `packages/contracts`, `infra/`, `docs/`, `AGENTS.md` in a `pnpm` workspace; fix tooling/formatting and TypeScript strictness.
2. Add Dockerfiles and local Compose setup (server + PostgreSQL + optional S3-compatible storage). Keep production database/object storage external.
3. Establish NestJS module boundaries and OpenAPI generation; create structured error responses, health endpoint, request IDs and sensitive-field log redaction.
4. Implement Tailwind/shadcn/ui/Lucide primitives, semantic monochrome tokens, light-default/theme switching, navigation shell, responsive layouts and accessibility baseline.
5. Configure CI for typecheck, lint, unit tests, build, dependency scanning and secret detection; example environment files without credentials.
6. Establish migration workflow and database integration test harness. Document production environment/secret boundaries.

**Done when**
- A new clone can run the local stack from documented commands without committing secrets.
- Web and API build independently; OpenAPI contract is generated; CI rejects failing checks.
- Baseline UI is keyboard usable in mobile/desktop layouts and both themes.
- No medical data appears in application logs or demo fixtures.

**Requirements:** UX-01–UX-05, SEC-05, REL-01; foundational cross-cutting architecture decisions.

### P1 — Authentication, permanent Person IDs and caregiver authorization

**Outcome:** A user can securely create an account and access only records of authorized persons.

**Work packages**
1. Integrate Supabase Auth Google OIDC + verified email/password, session handling, refresh/revocation, login/logout and account recovery interface.
2. Introduce provider-independent Person IDs, account↔Person linkage, managed profiles, safe household association and private duplicate-review signals.
3. Implement a **central server-side permission policy**: patient-scoped view/upload/edit/export/manage, category and document restrictions, expiry and revocation.
4. Implement patient-generated invitations and caregiver-generated requests with explicit approval, short-lived single-use links, token hashing, and audit events.
5. Build patient profile switcher with unmistakable selected-person context; minimal access-management UI and denied/expired states.
6. Add authorization tests for IDOR, cross-patient access, stale token/grant, malicious link re-use, accidental privilege escalation and account enumeration.

**Done when**
- Unauthorized users cannot list or infer another patient's data.
- Caregiver request links grant no access until approval.
- Revocation prevents all **subsequent** protected API operations without reliance on stale JWT grants.
- Managed Person identity is stable independent of login identities.

**Requirements:** AUTH-01–AUTH-07; ACCESS-01–ACCESS-07; SEC-02, SEC-06.

**Dependency:** P0. **Important:** Account recovery and public registration require verified email delivery; a test provider is acceptable for local development, but production signup is blocked until SMTP/domain validation succeeds.

### P2 — Secure medical document vault (first meaningful end-to-end product)

**Outcome:** A permitted person can upload, find, preview and download original documents without mandatory metadata forms.

**Work packages**
1. Design document metadata, owner Person ID, object manifest, file integrity hash, processing state and upload idempotency key.
2. Implement private R2 access using short-lived, patient-authorized operations; validate file type/size and ensure opaque object keys.
3. Implement single, bulk and camera-friendly uploads with resumable/retry-safe or recoverable incomplete operations; create/remove orphaned objects safely.
4. Implement file list, preview, filters, basic chronological timeline, document metadata edit and accessible empty/error/loading states.
5. Support opaque metadata storage, initial filename/category/date fields, duplicate detection and optional grouping without required manual consultation records.
6. Integrate current permission checks in every file operation; separate **view** from **export/download** permission as approved.
7. Start emitting document access and change events and mark deleted items inaccessible immediately; full retention workflows complete in P6.

**Done when**
- Upload→browse→preview→authorized download works on desktop and mobile.
- Failed/retried uploads do not create phantom READY documents, lost originals or duplicates.
- Invalid/cross-patient links cannot retrieve private files.
- A document is useful without OCR, classification, AI or consultation metadata.

**Requirements:** DOC-01–DOC-07; ACCESS-04–ACCESS-05; SEC-01–SEC-03; UX-03, UX-04.

**Dependency:** P1. **Milestone:** A usable, secure baseline Medical Vault.

### P3 — Browser-first document intelligence and verification

**Outcome:** Uploads receive useful organization/extraction assistance without placing clinical safety or document availability at risk.

**Work packages**
1. Extract digital PDF text (PDF.js) and perform browser-side OCR for image/scanned documents where feasible; preserve source and version.
2. Design safe extraction lifecycle: pending, processing, provisional, review-needed, verified, failed; support restart/retry and deletion cancellation.
3. Add metadata suggestions (type, date, lab/provider, related pages/documents) and basic searchable extracted text.
4. Introduce source-position/provenance and field-level review for diagnosis, medication/dose and lab values; batch or deferred verification.
5. Build consent ledger and provider-vetting interface/infrastructure boundary; **do not enable any external AI** until a provider is explicitly approved and consent requirements are verified.
6. Add processing accuracy tests on synthetic/consented documents, negative tests for handwritten prescriptions, prompt injection and sensitive-data leakage.

**Done when**
- Digital PDFs can be searched by successfully extracted text; unsupported scans remain safely viewable.
- Unverified clinical statements never power trusted summaries/trends or medication lists.
- A user can postpone verification without preventing document access.
- Deleting a document prevents pending jobs from republishing derived data.

**Requirements:** AI-01–AI-06; DOC-03–DOC-05; LAB-02; SEC-07.

**Dependency:** P2.

### P4 — Health timeline, laboratory trends, medications and summaries

**Outcome:** Verified records provide usable, source-linked longitudinal medical context.

**Work packages**
1. Define verified/provisional measurement models with analyte, value type, unit, method/specimen, original source representation, reference range and observation timestamp.
2. Add manual health measurements and historical lab charts that preserve units/comparability boundaries and show source documents.
3. Create medication history and current medication list; support medication reconciliation, schedules, inventory, expiry and refill data without mandatory per-dose adherence tracking.
4. Build chronology/episode linking without forcing manual encounter creation.
5. Generate summaries only from source-linked, verified or clearly labeled user-reported information; never infer or prescribe diagnoses.
6. Add responsive, accessible views for charts, medications, timelines and summaries; test clinical units and dates thoroughly.

**Done when**
- Verified labs produce accurate trends; incompatible measurements are not silently combined.
- Medications distinguish current/historical/pending verification and retain source links.
- Summaries are traceable and clearly state uncertainty or missing information.
- No manual consultation notes, financial features or autonomous medical diagnosis were added.

**Requirements:** LAB-01–LAB-05; MED-01–MED-05; SUM-01; UX-06.

**Dependency:** P3 for extracted data; manual readings/verified-entry foundations can be built earlier after P2.

### P5 — Sharing, emergency information and patient identity lifecycle

**Outcome:** Records can be shared selectively without weakening patient control; managed profiles can be safely activated.

**Work packages**
1. PDF/ZIP export of permitted selections; authorization checked at generation and download; clearly warn downloaded copies cannot be revoked.
2. Temporary scoped share links, expiry, revocation, access logs, token confidentiality and safe recipient experience without obligatory doctor signup.
3. Optional private emergency profile and explicitly opt-in revocable minimal emergency QR card; never expose the entire record vault.
4. Secure managed-profile activation and identity reconciliation workflows, retaining Person ID, handling duplicate ambiguity without automatic merges.
5. Document-level/category-level sharing test matrix, authorization revalidation, accessible confirmation and clear permissions UI.

**Done when**
- A patient can selectively share/export then revoke **future application access**.
- Public/expired/revoked links cannot enumerate patients or retrieve unshared documents.
- A managed profile can activate without moving or copying its medical documents.
- Emergency information stays private until explicitly enabled, and can be revoked.

**Requirements:** SHARE-01–SHARE-02; EMG-01; AUTH-04–AUTH-07; ACCESS-01–ACCESS-05.

**Dependency:** P2 and P1; summary exports may depend on P4.

### P6 — Audit, deletion propagation, backup/restore and operations

**Outcome:** The medical vault has demonstrable privacy retention behavior and recoverable, independently encrypted backups.

**Work packages**
1. Complete detailed patient-visible audit view for document reads/downloads/shares and permission changes; enforce **90-day retention for ordinary document-access events**.
2. Define and implement separate justified retention for critical security events; minimize identifiers and medical data in logs; document erasure handling.
3. Implement 30-day Trash, restore, primary purge, derived-index/timeline/summary invalidation, share-link cancellation and processing-job suppression.
4. Create independently protected deletion/revocation ledger and restore reconciliation before service reopens after a backup restoration.
5. Build provider-independent encrypted backup script: consistent PostgreSQL dump + R2 object/version manifest + needed source files, integrity verification, encryption, configurable independent destination and retention policy.
6. Use GitHub Actions as a **candidate** weekly scheduler; apply **rolling 90-day backup retention**, missed-run alerting and failure-safe retention. Keep the runner replaceable.
7. Test full restore including grants and deletion tombstones, data integrity and documented recovery results. Confirm that a stale backup cannot re-enable revoked access.
8. Implement capacity/usage warnings, quota gates, operational alerting, backup key recovery and secret rotation procedures.

**Done when**
- Patient-visible document-access entries expire at 90 days; critical security events follow a separate defined policy.
- Deleted documents disappear immediately from normal views and are recoverable for 30 days; permanent deletion propagates to primary/derived stores.
- Weekly encrypted backups can be restored as consistent recovery points; 90-day retention is verified.
- Disaster recovery does not re-expose deleted information or revoked permissions.
- An independent backup destination has **proven** sufficient capacity/permissions; never claim success based only on a successful CI job.

**Requirements:** SEC-03–SEC-06; DEL-01–DEL-03; BACKUP-01–BACKUP-04; REL-01–REL-02.

**Dependency:** Core data flows P1–P5. Essential secure audit events, deletion state and recovery metadata start earlier.

### P7 — Production validation, pilot and release

**Outcome:** A tested family deployment accessible through HTTPS, with documented operational ownership and known limits.

**Work packages**
1. Validate Cloudflare Pages for SPA; Dockerized NestJS deployment on Oracle Always Free if an eligible VM is actually available; otherwise document and approve fallback limits before using Render.
2. Confirm Supabase database/Auth production project behavior, service pausing, production migrations, constrained credentials and authorized R2 private-bucket access.
3. Establish stable HTTPS API endpoint and authentication redirect URLs; validate SMTP sender authentication and email delivery using Resend/Brevo or an approved alternative.
4. Perform end-to-end authorization and abuse tests, security headers/CORS/CSRF review as relevant, secrets handling, file scanning/validation, dependency and supply-chain checks.
5. Exercise family UX on phones and desktops, light/dark themes, keyboard/screen reader navigation, accessible lab charts and high-value upload/search flows.
6. Execute a restoration drill and a quota exhaustion drill; confirm backup failure notifications reach an accountable person.
7. Pilot with a small explicitly consenting cohort, gather issues, fix P0/P1 risks, then broaden to intended family users.
8. Document operations: troubleshooting, account recovery, backup recovery and incident handling. Assess applicable law before any public release.

**Done when**
- Hosting, storage, database, sender-domain and backup-destination feasibility have been verified, not assumed.
- High-severity privacy, authentication, data-integrity and recovery issues are resolved.
- Real medical content is never used as a development fixture or pushed into public logs and CI artifacts.
- Essential flows pass from a mobile browser and desktop; business and technical owners agree the pilot is ready.

**Requirements:** All requirements; specific emphasis on SEC, ACCESS, BACKUP, UX and REL.

**Dependency:** P0–P6.

## 4. Release gates (practical checkpoints)

| Gate | Product capability | Hard blockers |
|---|---|---|
| G0 | Reliable local development foundation | Failing CI, insecure secrets, missing contract/migration approach |
| G1 | Authentication + caregiver access | Cross-patient access, stale grant acceptance, insecure activation flows |
| G2 | Private document vault usable | Unprotected objects, broken upload integrity, false-success uploads |
| G3 | OCR + verified medical data useful | Unverified clinical facts promoted to trusted, AI consent violations |
| G4 | Sharing + medication/trends/summaries complete | Excessive share scope, clinical source loss, irrecoverable patient identity issues |
| G5 | Recovery and privacy policy demonstrable | Failed restore, missing deletion reconciliation, backup retention/monitoring failures |
| G6 | Family release | Unverified SMTP/domain/host, unresolved critical security bugs, inaccessible key workflows |

## 5. Shared definition of done (every feature)

- Requirement IDs explicitly identified and no out-of-scope behavior added.
- API request/response schema and input validation maintained; database migration tested and reversible where possible.
- Current server-side patient authorization checked; negative and cross-patient tests present.
- UI follows approved monochrome design tokens, mobile/desktop layout and accessibility rules.
- Loading, empty, failure, retry, expired and permission-denied states are intentional.
- No medical content or secrets in telemetry, logs, CI artifacts, analytics or fixtures.
- Idempotency, partial failure, deletion effects and provenance tested where relevant.
- Only approved docs are updated; unrelated domains untouched; relevant docs linked instead of copied.
- Any unresolved infrastructure assumption is documented as *unverified* and does not get silently treated as complete.

## 6. Dependencies and risk register

| Risk / decision to validate | Why it matters | Proposed gate |
|---|---|---|
| Oracle Always Free capacity and ARM Docker compatibility | VM may be unavailable or reclaimed; fallback may sleep | Before external pilot |
| Free usable HTTPS API domain | Needed for stable redirects and client/server TLS | Before auth production test |
| Verified SMTP sender identity | Supabase email verification/recovery cannot depend on unverified default SMTP | Before public signup |
| R2 billing / storage growth | 10 GB-month free storage is not a guaranteed hard cap | Before upload rollout |
| Independent free backup storage for 90 days | Could exceed free capacity; reserve format and monitor size | Before any real medical data is entrusted |
| GitHub Actions missed schedules | Weekly job may not run; independent heartbeat/alerts necessary | Before release |
| Cross-service consistent restore | Database and objects can diverge | Before release |
| Supabase free-project inactivity | Occasional family usage may trigger service pause | Before release |
| Critical-event audit retention | Ordinary events are fixed at 90 days, critical category retention still needs governed decision | Before release |
| External AI provider privacy review | No provider preapproved | Before enabling external AI (optional) |
| Data protection compliance | Deployment and eventual public offering can have legal obligations | Before public launch |

**Go/no-go rule:** If a free-tier limit blocks a privacy-critical requirement, report the incompatibility and seek an approved architecture/cost decision; do not weaken security or silently introduce paid resources.

## 7. Work organization for Codex (low-token, low-hallucination)

1. Use `AGENTS.md` as the single starting point; reference this roadmap only when deciding task order.
2. Work one clearly scoped **vertical slice** per issue/PR; include required SRS IDs, dependent tasks, acceptance tests and touched paths.
3. Read one domain owner file, any applicable security/design document and the relevant OpenAPI/schema contract—**not the entire SRS** for routine tasks.
4. Before coding, explicitly identify unknowns and whether they are unverified implementation assumptions; don't invent provider settings or patient consent rules.
5. Have the agent return a short summary: requirement IDs addressed, files changed, commands/tests run, decisions still open.
6. Put architecture decisions only in `docs/architecture/decisions.md`; unresolved validations only in `docs/architecture/open-decisions.md`.
7. Keep phase checklists in this roadmap rather than duplicating requirements. If source requirements change through explicit approval, update the SRS and domain owner file first, then adjust roadmap dependencies.

### Recommended issue format

```md
## Task: <small working slice>
Requirement IDs: <IDs from SRS>
Phase / prerequisite: <P# / task or gate>
Read: <specific docs/domains/*.md + necessary security/design docs>
In scope: <specific behavior>
Out of scope: <explicit exclusions>
Acceptance: <observable success, denial and failure cases>
Security: <patient scope, authorization, logging, retention>
Tests: <unit, integration, E2E or restore as appropriate>
Open decisions: <none, or exact item from docs/architecture/open-decisions.md>
```

## 8. First actionable development batch (after approval of roadmap)

1. Initialize pnpm workspace with `apps/web`, `apps/server`, `packages/contracts`, Docker/Compose, scripts, TS config and CI.
2. Implement frontend shell and approved monochrome tokens; validate desktop and mobile navigation with empty fixture data only.
3. Create NestJS base modules + OpenAPI endpoint + local PostgreSQL migrations and tests.
4. Add Supabase Auth integration in a vertical login/identity slice with negative access tests.
5. Do **not** start R2 uploads or external medical AI until auth, person ownership and file authorization contracts are in place.

**No schedules or effort estimates are asserted.** This document is a sequenced execution plan, not a commitment to any deadline or guarantee of free service availability.
