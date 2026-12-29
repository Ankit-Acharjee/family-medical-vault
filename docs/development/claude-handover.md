# Claude Code handover — 29 December 2026 snapshot

The user is handing work directly to a Claude Code session they launch themselves. Read
[project-context.md](project-context.md) for the stack, invariants and command map. Every status below is dated and
backed by evidence. Re-verify local state before acting on it. **Asking for these handover docs did not authorize any
hosted action.**

## 1. Snapshot (29 Dec, local state)

- At this snapshot: branch `develop`, tracked worktree clean. `HEAD` was `50d8085` (docs-only checkpoint), local
  `origin/develop` was `ca23a67` (**ahead by 1**). This was local tracking state, not a fresh remote query, and may have
  changed by the time you open the repo — do not assume `50d8085` is still pending.
- `ca23a67` (UI polish) **was pushed on 24 Dec**, together with earlier local commits including `0f7ffff`. Earlier
  "0f7ffff unpushed" text is obsolete. At snapshot time `50d8085` had failed to push (transient SSH "no route").
- Node 24.14.0 and pnpm 10.33.0. There are 36 local migration directories; the latest is
  `20261201000100_emergency_qr`. **Hosted DB migration status was not queried on 29 Dec.**
- Ignored local files exist (only their presence was checked; no values were read): `.env`, `.local/live-e2e.env`,
  `.local/reconcile-expired-edit-fixture-v2.mjs`.
- On 29 Dec ports 3000 and 5173 had no listeners; no other inheritance was proven. Recheck ports before any run.
- Temporary `/private/tmp` artifacts are not portable. Only the old 24 Dec UI worker path was checked and found absent;
  other 24 Dec logs were not checked. Never treat temp artifacts as evidence or prerequisites.

## 2. Exact first-read / first-action sequence

1. Read `CLAUDE.md` → `AGENTS.md` (imported) → `project-context.md` → this file. Read domain docs only per task.
2. Run read-only local checks: `git status`, `git log --oneline -3`, `git rev-list --count origin/develop..HEAD`.
   Do not fetch-and-reset, and do not rewrite history.
3. Check the remote state read-only (e.g. `git status -sb`, `git ls-remote origin develop`). Only if approved local
   commits are still unpublished, push them with a normal `git push origin develop` (standing push approval). If it
   fails, report it in one line and continue local work.
4. Check that the ports you need are free (5173, 3000, any runner ports) before starting a dev or test server. Stop
   anything you start.
5. Live-journal safety (§3): check **metadata only**. Do not open or print journal contents.
6. Select work from §4. A hosted dev/prod write proceeds only within an existing approval's exact scope; anything
   new or expanded pauses for fresh explicit user approval naming that scope.

## 3. Partial journal safety and old-approval boundary

Journal metadata as reported on 29 Dec (no IDs, account names or config copied):

| Journal (ignored, private) | status | step | leftInTrash |
|---|---|---|---|
| `.local/live-access-run.json` | completed | cleanup | true |
| `.local/live-text-run.json` | completed | cleanup | true |
| `.local/live-ocr-run.json` | completed | cleanup | true |
| `.local/live-scan-run.json` | completed | cleanup | true |
| `.local/live-edit-run.json` | **needs_review** | **approve** | false |

The initial owner journey (7 Dec) has a durable report but no journal-path assertion.

- **Keep `live-edit-run.json` at `needs_review`.** Never delete, archive or edit it to unblock a rerun. Existing or
  partial journals intentionally block replay ([runbook](live-edit-e2e.md)).
- The last authoritative state (24 Dec, historical, not fresh 29 Dec host state): the old Edit fixture's grant was
  **expired and unrevoked**, and the title was unchanged from the original. No cleanup or business write succeeded on
  24 Dec because of intermittent 503s ([report](../../.tasks/dec24-core-acceptance-report.md)).
- The **8 Dec authorization covers only the original exact scope**, including cleanup of that exact fixture/grant
  once revalidated. Do not ask again for that same scope. It does **not** cover a new/replacement fixture, a renewed
  grant or any scope expansion: those need fresh approval. Asking for these docs authorizes no hosted execution now.
- Cleanup of the exact original fixture (revoke that grant, Trash that fixture) must first be **revalidated
  read-only** against current host state, then run as a bounded mutation within that original scope. The ignored
  `.local/reconcile-expired-edit-fixture-v2.mjs` helper exists. Its live execution was blocked at the owner-profile
  503. Review it before any approved use.

## 4. Pending-work priorities (evidence-qualified)

Before this handover, the 24 Dec UI polish had finished and the essential next work was **live availability diagnosis
plus cleanup of the exact old Edit fixture**.

1. **Diagnose live availability (read-only first).** Matching failures were Prisma P2028 transaction acquisition
   at about 5s, which surfaced as profile/document 503s. The final acquisition trace (39 successes, max 887 ms) did
   **not** reproduce or explain the failure. Make **no speculative pool, timeout, RLS or provider-liveness changes**.
   Any hosted probe follows the existing read-only, signed-out patterns. Evidence:
   [24 Dec report](../../.tasks/dec24-core-acceptance-report.md), [core report](../../.tasks/live-core-journey-report.md).
   **29 Dec source-only diagnosis** ([report](../../.tasks/dec29-p2028-availability-diagnosis.md)): likely cause is
   cold pooler connects inside the 5s acquisition budget, made worse by 17 per-service pools (42 max) on one session
   pooler and by document transactions that hold connections across nested access transactions and R2 IO. Unproven
   until the report's read-only checks (pooler settings, `pg_stat_activity` counts, cold-vs-warm acquisition split)
   are run. Fix options are listed there and need a user decision; none was applied.
2. **Clean up the exact old Edit fixture.** Revalidate read-only, then make a bounded mutation within the original
   authorized scope (§3).
3. **Live positive Edit/Export acceptance.** Only after 1–2, and only with **fresh approval** for any new fixture/grant
   ([runbook](live-edit-e2e.md)).
4. **Monitor reliability:** the unreproduced first OCR reopen failure and the scan read-503 are observations, not fixed
   defects ([OCR](../../.tasks/live-ocr-journey-report.md), [scan](../../.tasks/live-scan-journey-report.md)).
5. **Push** any approved commits still unpublished after the §2 step 3 check.
6. **Release validation:** Safari/Firefox/real-device responsive and accessibility QA (required, not optional).

## 5. Completed live journeys vs unverified flows

All runs used the dedicated development Supabase/API/R2 and synthetic non-medical fixtures. The owner/anonymous core
used an owner plus anonymous access; two dedicated test accounts were used only where applicable.

| Journey | Date | Outcome | Evidence |
|---|---|---|---|
| Owner/anonymous core: upload, search, preview, download SHA, 1h share, revoke, Trash/Restore, sign-out | 7 Dec | all 11 steps passed in a fresh run (an earlier interrupted upload was recovered, not counted) | [core](../../.tasks/live-core-journey-report.md) |
| Two-account private-by-default isolation | 8 Dec | passed (cross-patient 404) | [baseline](../../.tasks/live-access-baseline-report.md) |
| Exact-document View-only invite, claim, approval, denials, revoke | 8 Dec | 9/9 passed | [access](../../.tasks/live-access-journey-report.md) |
| PDF saved text | 8 Dec | 8/8 passed | [text](../../.tasks/live-text-journey-report.md) |
| Printed-image OCR | 8 Dec | completed via guarded continuation; first reopen failure unreproduced | [OCR](../../.tasks/live-ocr-journey-report.md) |
| Scanned PDF + context-timeout fix | 8 Dec | completed after fix and continuation | [scan](../../.tasks/live-scan-journey-report.md) |
| Caregiver Edit/Export | 8–24 Dec | **INCOMPLETE**; journal `needs_review` | [runbook](live-edit-e2e.md), [24 Dec](../../.tasks/dec24-core-acceptance-report.md) |

**Unverified:** whole-app E2E; Edit/Export; other permission combinations (Upload/Manage, patient-wide); waiting out a
real expiry; clinical/lab/medication/summary/emergency flows on live services; hosted consent UI flow; physical
devices; Safari/Firefox; general OCR/handwriting/clinical accuracy; independent restore protection; production hosting,
SMTP and backups.

## 6. Historical test results (not re-run 29 Dec)

- **24 Dec hardening:** server 444, infra 136, native 33 + synthetic recovery, family browser 8, security 9 passed.
  Build, types, lint, format, secrets and frozen install passed. No high/critical audit findings; 2 moderate dev-only
  `minimatch` findings remain.
- **24 Dec UI polish** (Chrome only, intercepted synthetic APIs). Broad run: 432 cases → 426 pass, 2 intentional project
  skips, 4 stale Upload-test failures. The HEAD baseline reproduced the disabled-Create prerequisite. The repaired
  Upload spec passed 16/16; visual 10/10; final measurement + visual 38 active pass with 10 duplicate-project skips.
  Proxy 70/70. Build, web types, root lint, format and secrets passed. **Aggregate:** 430 existing + 10 new unique cases
  have passing evidence *across runs*, not as one 440-case suite. **The full ~1,054-case suite was not completed.**
- Earlier live-journey infra counts (105–129) are recorded in their reports.

## 7. Release / P3 / P6 gaps (need review, not a mandate for new infrastructure)

- **P3 (historical):** the readiness checkpoint listed no whole-document OCR batching, no durable extraction job queue,
  no canonical accepted organization, no general clinical parsing, no external processing dispatch
  ([checkpoint](../../.tasks/p3-readiness-checkpoint.md)). Verify current code and requirement relevance first; these
  are not automatic feature mandates (no extra queues or whole-document inference by default).
- Features already implemented (project-context §4) are not gaps or to-dos.
- **P6:** link revocation protection stays `pending`. Independent confirmation and retention, full backup publication,
  restore of all originals/Auth, and safe production reopen remain incomplete or operationally unverified
  ([link](../../.tasks/p6-link-protection-status-report.md), [recovery](../../.tasks/p6-signed-recovery-integration-report.md)).
  Treat these as documented release blockers. No Lambda, signing service or new provider without explicit approval.
- **Release (G0–G6, P7):** hosting, SMTP/domain, B2 backup capacity, scheduler, legal/consent review
  ([open validations](../architecture/open-decisions.md), roadmap §4 — a planned reference only).
- **Release validation (required):** Safari/Firefox/real-device responsive, accessibility and device QA.

## 8. Optional / deferred (not release gates)

Optional MFA and recovery expansion; external AI providers; new infrastructure; performance refactors (e.g. Vite
chunk-size warnings); a degraded-scan OCR corpus; reconciling stale canonical docs (§9 of the context file), which
needs user decisions.

## 9. Portable vs local-only artifacts

- **Portable (tracked):** source, `docs/`, `.tasks/*.md` reports, `AGENTS.md`, `CLAUDE.md`, the package manifests and lockfile.
- **Local-only (ignored, will not travel with a clone):** `.env`, `.local/*` (live config, journals, reconcile helper,
  `compose.env`, CI tool cache), `.local/ui-polish/{before,after}` screenshots (not reviewed for this handover), Docker
  volumes; also `/private/tmp` logs. Never copy private values into docs, prompts or external services; synthetic
  UI screenshots may be viewed locally.

## 10. Ready-to-paste start prompt

From the repository root, launch the user-selected model at medium effort:

```sh
claude --model claude-opus-5-5 --effort medium
```

These session flags and the `CLAUDE.md` memory import follow the [official CLI reference](https://code.claude.com/docs/en/cli-reference) and [memory documentation](https://code.claude.com/docs/en/memory), checked through Context7 on 29 December. They do not bypass permissions or change account settings. The model was successfully used by the documentation author in this session.

Then paste:

```text
Continue Family Medical Vault as the direct Claude Code owner (Opus 5.5, effort medium). Read CLAUDE.md,
docs/development/project-context.md and docs/development/claude-handover.md. Verify git/remote state read-only, push
any approved commits still unpublished, and keep .local/live-edit-run.json at needs_review. Then take the next
runnable local/source task from handover §4. Existing approvals cover only their exact original scope; do not
create/renew fixtures or grants, expand hosted scope, deploy, purge or change security policy/providers without my
fresh explicit approval. Make no speculative
pool/timeout/RLS changes. Keep progress minimal and the final summary to 5 lines or fewer.
```
