# Layered robustness round — 25 November 2026

## Resumed verification — 30 November 2026

Follow-on grant-revocation finding is now fixed and locally verified; see `grant-revocation-hardening-report.md` for the atomic SQL,97-grant rollback/replay proof and final API407/nativeDB30 results. The earlier NOT FIXED entry below describes the25November state.

Requirement mapping: DOC-07 recoverable intake, SEC-02 current authorization, SEC-05 privacy hygiene and SEC-06 abuse controls. This slice adds resource bounds without changing grant semantics.

Execution review is available again. Updated full API suite405/405 passed, native disposable database suite29/29 plus synthetic encrypted recovery drill passed, and two additional real loopback HTTP admission tests passed. Tiny chunked bodies prove two occupied slots reject a third before body iteration, missing/unauthorized reservations still deny, disconnection releases capacity, and complete bodies retain admission through object storage until retry succeeds. No real records or hosted writes were used; the recovery drill explicitly retains its independent-ledger/full-original limitations. Astra re-reviewed the pending upload/dependency source without material findings; Native Sol supplied the HTTP cases and next grant-revocation fixture draft.

Fresh dependency gate still passes with zero high/critical findings or exceptions; one moderate development-only minimatch advisory remains documented. Previous quota blockers below are historical, not current. After final lint/types/secrets/format checks, commit/push this bounded slice, then implement the separate atomic descendant-audit fix and native failure tests. No database migration is required for either change.

Final server typecheck, lint, formatting, secrets and diff checks passed. A missing explicit Node URL import in the new HTTP test was corrected after lint; it changes no application behavior. Both additional HTTP tests passed before that import-only cleanup.

## Authorized scope and boundaries

User requests robust feature completion and multiple levels of penetration/durability checks. Continue the approved implement/review/fix/verify/push loop. Use synthetic local tests and disposable PostgreSQL only; no Docker, real medical records, hosted attack traffic, destructive provider operations or new infrastructure. This round is application security review and bounded adversarial/fault-injection testing, not a completed independent penetration test or capacity certification.

## Layers

1. Supply chain and privacy: production/full dependency audit, secret scanner, fail-closed audit parsing; no advisory suppression.
2. API abuse: authentication/CSRF, cross-patient/resource IDs, independent View/Export/Edit authority, revoked/expired grants, token replay and no metadata disclosure.
3. Resource/failure behavior: chunked oversized/short/disconnected upload bodies, slow body deadline, aggregate admission, storage failure and slot recovery; archive output limits/cancellation.
4. Database integrity: runtime privilege/DDL limits, concurrent grant revocation, audit rollback, idempotent intake and source/version fences in a disposable native cluster.
5. Browser workflows: existing synthetic patient/permission refresh, stale response, draft/queue preservation, retries, keyboard/focus and both-theme responsiveness.
6. Later approved live validation: defined environment/targets, bounded request rates, consenting fixtures and recovery plan. No production penetration, provider load or actual disaster-recovery claim from local tests.

## Findings and implementation

- Astra source review found uploads buffered before exact reservation authorization, without aggregate admission. Added read-only exact reservation/category-authority preflight, a shared per-process two-slot/25MiB declared-byte budget, one bounded initialized-length buffer, exact-length rejection, a120-second absolute body deadline and finally release through storage completion. Existing write-time checks remain mandatory. The budget bounds retained bodies, not total RSS/cluster-wide load; native socket timeout may close a request without a JSON error response. No wire schema or migration.
- Current registry reported Effect3.20.0 ReDoS through Prisma configuration. Scoped override uses fixed3.22.1. Removed the expired picomatch exception entirely; all high/critical findings block dev/prod equally, malformed primitive advisory collections fail closed. Published sources and remaining moderate minimatch major-version compatibility work are in docs/security/dependency-exceptions.md.
- Astra also identified per-descendant audit round trips in caregiver grant revocation inside a15-second transaction. Broad legitimate trees/slow DB could repeatedly roll back revocation; no exploit threshold measured. NOT FIXED in this slice. Next bounded fix: one atomic recursive UPDATE RETURNING -> audit INSERT SELECT with native tests proving all descendant events and rollback on audit failure. Do not weaken the atomic denial/audit invariant.

## Actual evidence and current blockers

- Pre-change API baseline392/392 passed. Updated server build/Prisma generation succeeds with the scoped dependency patch. Native Sol wrote archive and upload-body tests; supervisor added direct controller tests.13 focused tests passed: ZIP exact-limit/central-directory overhead, cancellation/listener cleanup, upload capacity held through storage, byte/slot recovery, oversized/short/disconnected streams, absolute timeout despite incoming chunks, exact initialized bytes and preflight denial before reads. Direct-controller mocks exercise composition; they do not replace real HTTP/DB coverage.
- Security tooling9/9 passed; current production audit0 moderate/high/critical, full audit1 moderate/0 high/critical and0 exceptions. No live exploit or hosted writes performed. Astra final upload/dependency review found no blocking source issue after malformed-report and body-deadline fixes.
- Automatic approval review rejected the updated full API rerun because its quota was exhausted (message says retry at10:35PM). It explicitly says this is a review failure, not an unsafe-action determination; do not retry through an alternative execution path. Native DB/loopback regression and push remain pending until execution review is available. Native Sol also exhausted its quota; do not retry it before reset. Continue unaffected lint/types/format/secrets and direct non-network unit checks.
- Keep these changes unpushed until required checks pass. Resume full API tests, native disposable DB tests, final unfiltered dependency audit, inspect results, then commit/push develop. After that address broad grant-revocation audit batching with independent review and measured native tests; do not return to Lambda/signing infrastructure.
- Final unaffected checks completed successfully: server typecheck/build, lint, scoped formatting, secret scan, diff check, focused13/13 and security-tooling9/9. No failed required check was bypassed; updated full HTTP/native DB tests remain unrun because of the approval-review blocker.
