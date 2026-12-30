# P2028 availability diagnosis — 29 December 2026 (source-only)

Scope: read-only review of `apps/server/src` (excluding `src/generated`), `docs/` and `.tasks/` reports. No edits, commands, DB or network access. All paths below are relative to `apps/server/src` unless they start with `docs/` or `.tasks/`.

## Most likely cause
The likely cause is the 5s budget for getting a connection, combined with a fragmented pool layout against the Supabase session pooler. Two mechanisms make it worse.

1. **Cold connects get only 5s (primary for person).** Every pool sets `connectionTimeoutMillis 5000` and every interactive transaction sets `maxWait 5000` (person.store.ts:25-32,46,74; access.store.ts:76-84,115,162). No pool sets `idleTimeoutMillis`, `min`, `keepAlive` or `$connect` (grep of src, generated excluded). So connections open lazily, pg's default 10s idle close applies, and the first transaction after a pause, or in a fresh process, has to open a new TLS session-pooler connection inside that 5s window. One slow connect (pooler admission, TLS, DNS) produces exactly "unable to start a transaction" at about 5s, with no lock waits (.tasks/dec24-core-acceptance-report.md:40). This is the only mechanism found that explains a **person** P2028 for one client: in-process person demand peaks at 1 against max 2 (auth.controller.ts:122-131; person.store.ts:34-48).
2. **17 pools against one session pooler.** 16 singleton providers (auth/auth.module.ts:171-298) build 17 PrismaClient/PrismaPg pools, because document.store.ts:255 and :266 build two. Their maxes add up to 42 per process. In session mode each open client connection holds a pooler slot, and every process or tool using `fmv_app` shares that cap. The config and docs require the session pooler (auth/auth.config.ts:41,44; docs/development/live-core-e2e.md:16). Pooler saturation would turn routine connects into 5s timeouts. This is plausible but unproven: the cap of about 15 comes from outside knowledge, and real concurrent demand is well under 42.
3. **Concurrent bursts hold connections longer (main driver for documents and access).** Document transactions call `authorize` twice inside the transaction. Each call runs a full access-pool transaction while the document connection and row locks stay held (related-documents.store.ts:122,134,182 → documents.service.ts:144 → permission.service.ts:68 → access.store.ts:87,115). `withLock` holds a document connection, with a 60s transaction timeout, across R2 get/put calls that can take up to 8s (document.store.ts:393-465; intake.ts:280,310,367; r2-object-store.ts:22). A parallel document-detail page load or a tab refocus can therefore push the max-3 document and access pools past 5s. Access P2028 is turned into a 503 at permission.service.ts:69-71, which matches the "documents 503" symptom.

Overall confidence is medium. The code facts are verified. Pooler-side behaviour has not been measured.

## Why the 39-acquisition trace missed it
- It ran one request at a time, so each pool had about one connection open. That cannot cause queueing in the app's pools or pressure on the pooler (.tasks/dec24-core-acceptance-report.md:44).
- 39 samples (max 887ms) measure the typical connect latency, not the tail. The trace also did not mark which acquisitions were cold.
- The report itself says the run "does not reproduce or explain the earlier timeout" and "does not establish client/pooler headroom" (.tasks/dec24-core-acceptance-report.md:40,44).

## Supporting evidence (file:line)
- Pool maxes: auth 4 (auth.store.ts:54). Max 3: access.store.ts:80, caregiver.service.ts:62, document.store.ts:259, grounded-summary.service.ts:64, manual-readings.service.ts:74, measurement-comparisons.service.ts:48, medication-reconciliation.service.ts:89. Manifests 1 (document.store.ts:270). Max 2: person.store.ts:28, managed-profiles.service.ts:35, profile-activation.service.ts:61, access-activity.service.ts:60, emergency-profile.service.ts:35, emergency-qr.service.ts:73, temporary-links.service.ts:76, original-export.service.ts:89.
- The person pool has no `-c timezone=UTC` startup option (person.store.ts:26-30). The other pools have it, for example access.store.ts:80.
- Lifecycle is not the problem. Each client is created once (app.module.ts:23; auth.module.ts:171-319) and disconnected in onModuleDestroy (auth.service.ts:69-72; auth.store.ts:198-200; access.store.ts:177-179; person.store.ts:77-79; document.store.ts:582-584). Shutdown hooks are enabled at application.ts:70. Duplication can only come from multiple processes (watch restarts, live-e2e API, scripts).
- Auth hold-and-wait. `locked()` holds an auth connection, the shared lifecycle advisory lock and the session row FOR UPDATE (auth.store.ts:142-160,76; lifecycle.ts:27) across a Supabase refresh with an 8s timeout (auth.service.ts:303,345-349; supabase.provider.ts:49,95-96). This runs on every principal()/account() call (auth.service.ts:379-409). Requests on one cookie serialize. A 5th concurrent request fails at about 5s, but as a 500 from the auth pool (no catch around locked()), not as an access/person P2028.
- Indirect stall. A concurrent identity() takes the exclusive lifecycle lock (auth.store.ts:111-114). Postgres queues new shared `assertActivePrincipal` locks behind it (lifecycle.ts:52), inside access/person transactions that set no lock_timeout (access.store.ts:89,121; person.store.ts:38,53). This needs a login, callback, reactivate, deactivate or takeUser call at the same moment.
- Browser bursts. Focus and visibilitychange trigger about 5 concurrent guarded requests, and AuthRoot retries on 5xx (web AuthRoot.tsx:143-156,192-205; patients/index.tsx:155-161; documents/index.tsx:438). Steady-state demand on every pool is 1 or less.
- 503 mapping: auth.controller.ts:123-129, permission.service.ts:56-60,69-71, documents.service.ts:162-168.
- Open validation items: docs/architecture/decisions.md:34 and docs/operations/auth-development-setup.md:50 list pooler compatibility as not yet verified.
- Ruled out: set_config/RLS, nested `$transaction` on the same client, Promise.all inside one transaction, and network calls inside other services' transactions.

## Read-only hosted checks (signed-out or metadata-only, no secrets printed)
1. Supabase dashboard, Database → Connection pooling: record the pooler mode, pool size and max client connections for the project. No credentials are printed.
2. Supabase logs (Pooler/Supavisor) around the failure timestamps in the .tasks reports: look for "max clients reached", "checkout timeout" or queueing messages for `fmv_app`.
3. Metadata-only query as an admin role: `SELECT usename, application_name, client_addr, state, count(*) FROM pg_stat_activity GROUP BY 1,2,3,4`, sampled during a live journey and at idle. This shows how many `fmv_app` sessions are open and which processes hold them.
4. Count the processes using the same `DATABASE_URL` at failure time (API, watch restarts, live-e2e API, scripts, Studio). Report counts only.
5. Cold-connect latency without credentials: time TCP connect and TLS handshake to the pooler host:port repeatedly, including after 10s or more of idle (for example with an SSLRequest probe). Look at p99 and max, not the median.
6. If instrumentation is approved later: log pool.connect() time separately from BEGIN time per pool, and flag cold versus warm acquisitions. That one split would confirm or refute mechanism 1.

## Candidate fix options (do not apply without confirmation; project rule: no speculative pool/timeout changes)
- **One shared PrismaClient/pool per process** instead of 17. This cuts pooler slots and the number of cold pools. Tradeoff: a broad refactor of the auth.module.ts factories, and pool sizing then needs one shared budget.
- **Keep connections warm** with `idleTimeoutMillis` above the request gap, plus `keepAlive`. Tradeoff: holds pooler slots longer, which makes saturation worse if the 17-pool layout stays.
- **Give acquisition more time than a connect needs** (maxWait above connectionTimeoutMillis, or a larger connect budget). Tradeoff: hides the real latency and makes failures slower for users. This is exactly the kind of speculative timeout change the rule forbids until the measurement in check 6 exists.
- **Transaction-mode pooler (6543) or a direct connection.** Tradeoff: compatibility with interactive transactions, advisory locks and prepared statements under adapter-pg is unverified (docs/architecture/decisions.md:34).
- **Shorten held sections.** Move `provider.refresh` out of `locked()` with a compare-and-set on the row; take the permission snapshot before the document transaction, or run it on the transaction's client; move R2 IO out of `withLock`. Tradeoff: changes concurrency and authorization-race semantics. This is risk-critical auth and concurrency code, so it stays with Claude plus an independent review.
- **Client-side de-duplication** of focus/visibility reloads, and backoff on AuthRoot retries. Tradeoff: low risk, but it only reduces bursts and does not fix single-client cold connects.

## Open questions
- What are the actual Supavisor pool size, client cap and mode for this project, and how many `fmv_app` sessions are open at failure time?
- Was the 5283ms event (.tasks/live-core-journey-report.md:15) an acquisition timeout or an execution timeout? It happened before find's timeout was raised to 20000 (person.store.ts:45-46).
- Are the failing acquisitions cold (first use after idle, or a fresh process) or warm?
- Was another API process, watch restart or script connected as `fmv_app` during the failing runs?
- Does the person pool's missing timezone option matter? It has no bearing on timing, but it is inconsistent with the other pools.

## Read-only hosted checks: results (30 Dec 2026, user-approved)
Scope: approved checks 3–5, using only the restricted `fmv_app` session-pooler URL. No migration-owner credential was used. Only metadata was printed: timings, counts and settings. No writes, config changes or deploys. The probe script was kept outside the repo.

- **Connection setup.** The supabase-pooler host on port 5432 runs in session mode with `sslmode=verify-full`.
- **Check 5 (cold-connect latency).**
  - Raw TCP+SSLRequest+TLS: p50 275 ms, max 937 ms (15 warm). After 12 s idle: max 289 ms (6 samples).
  - Authenticated `pg` connect: warm p50 562 ms, max 648 ms (8 samples). After 12 s idle: p50 539 ms, max 660 ms (6 samples).
  - No sample was near 5 s and none failed.
  - Result: cold connects in isolation are about 0.5–0.7 s. This weakens mechanism 1, where a single slow cold connect explains the 5 s timeout. It does not rule out an occasional tail: there were only 14 samples, all at a quiet time.
- **Check 3 (session metadata).** `max_connections` = 60, which matches a small Supabase compute size. `fmv_app` has no role connection limit. At idle the database had 1 client backend: the probe's own session, through Supavisor.
- **Check 4 (local processes).** No server, Prisma Studio or live-e2e processes were running at check time. The earlier failures happened during live journeys, where a local API (and watch restarts) shared the same pooler URL.
- **Assessment.** Raw connect latency is not the bottleneck when the system is quiet. The leading explanation is now mechanism 2 plus 3: per-process pools of up to 42 connections, plus a second process, against the session pooler's pool size. Session mode holds one server connection per open client, so a burst queues for pooler slots and exceeds the 5 s budget. Still unknown: the Supavisor pool size and max clients (check 1) and the pooler logs at the failure times (check 2). Both need the Supabase dashboard.
- **Not run (needs separate approval).** A small concurrency probe: open N parallel `fmv_app` connections (e.g. 5/10/15/20) and record when acquisition starts to queue or fail. It loads the shared hosted pooler briefly, which is beyond read-only observation.

### Dashboard values (user-supplied, 30 Dec 2026)
- **Check 1.** Compute size is Nano. The shared pooler configuration has a pool size of **15 server connections per user+db**, which applies to `fmv_app`. Max client connections is 200 and is fixed.
- **Check 2.** The visible Supavisor log lines (14:28–14:30 on 30 Dec) are this probe's own connect/terminate events plus a "No subscribers for pool" idle shutdown. The earlier failure windows are outside the dashboard's log retention, so check 2 cannot be answered for those incidents.
- **Updated assessment (mechanism 2 confirmed as a capacity mismatch).**
  - In session mode every open client connection holds one of the 15 server slots for as long as it stays open. pg keeps idle clients for about 10 s after use.
  - A single API process can open up to 42 client connections across 17 pools, so the 16th concurrent connection waits for a slot.
  - That wait counts against `connectionTimeoutMillis` 5000 and Prisma `maxWait` 5000. When it runs out, the error is P2028 "unable to start a transaction" at about 5 s, matching the reports.
  - Reaching 15 is easy: page loads fan out across several services; document transactions nest access transactions, which uses 2 connections each; refocus revalidation adds more; and a second process (live-e2e API or watch restart) shares the same 15.
  - Mechanism 1 (slow cold connects) is unlikely given 0.5–0.7 s measured connects.
- **Fix options (need a user decision; no speculative changes):**
  - (a) Use one shared PrismaPg pool per process with max ≤ about 8–10, so one process can never exceed the pooler. This is the root fix and addresses mechanism 3's nested acquisition too.
  - (b) Set a short `idleTimeoutMillis` (e.g. 1–2 s) so idle clients release slots sooner. This is a mitigation only.
  - (c) Move the app to the transaction-mode pooler (6543). This frees slots between transactions but needs Prisma/pg compatibility checks (prepared statements, session settings such as timezone).
  - (d) Raise the pooler pool size. Nano `max_connections` is 60 and Supabase services need their own share, so the headroom is limited. A dashboard change is a hosted write and needs approval.

### Fix A implemented (30 Dec 2026, user-approved)
- Every PrismaClient now comes from `apps/server/src/common/database-pool.ts`. That module keeps process-wide, reference-counted pg pools by tier:
  - primary 4
  - documents 3
  - access 3
  - manifests 1
  - **Total: 11 connections per process.** Before: 17 pools, up to 42 connections.
- **Deadlock rule.** Only document transactions wait on access (permission checks) or manifests, and those two tiers wait on nothing. Every other service authorizes on its own transaction (`TransactionAccessStore`).
- **Long document holds stay confined.** Document reads and uploads hold a connection across R2 IO of up to about 8 s. Their tier keeps that from starving auth or other requests, which the independent review flagged.
- **Unchanged:** `connectionTimeoutMillis` 5000, transaction `maxWait`/`timeout`, and the UTC session timezone (now also on the person store, which lacked it).
- **Verified:**
  - Server unit tests: 444/444.
  - Disposable native Postgres integration: 34/34, including a new shared-pool stage. It checks real store wiring, runs 18 nested document transactions alongside other requests, and bounds per-tier totals and DB sessions.
  - Mutation checks: collapsing tiers fails the existing intake stage (nested starvation). Wiring the access store to primary fails the existing access-acquisition stage.
- **Still open:** hosted confirmation needs a live E2E run, which requires separate approval. The second-process case (live-e2e API plus dev server sharing the 15 slots) is now 2 × 11 = 22 in the worst case, versus 84 before. Saturation needs both processes fully busy.
- **30 Dec live core run (approved):** `pnpm e2e:live --run` stopped at the sign-in precondition `accountCheck: empty_documents`. Login returned 200, and the account, person, patients and documents reads all succeeded with no 503. No fixture was uploaded, and the session was signed out. The owner account still holds the old Edit fixture as an active document (handover §4.2), which blocks the core journey by design. The guarded cleanup helper `.local/reconcile-expired-edit-fixture-v2.mjs` was not run: the local permission classifier denied the hosted mutation, so it needs the user to run it or allow it. Hosted confirmation of the pool fix is still open.
- **30 Dec live reruns (after the user ran the Edit fixture cleanup):**
  - Run 2 passed upload, search and preview, then timed out on owner download (20 s download-event budget). The fixture was left in Trash and the session was closed. That runner did not record status codes, so the cause is unknown: a slow read, a non-2xx response, or a dropped request.
  - The runner now records `documentReadResponses` for owner preview and download: operation, status and time to response headers only.
  - Run 3 passed all 11 steps with no 503s. Upload returned allocate 201, content 200 and finalize 201. Preview returned 200 at 6076 ms and download 200 at 5613 ms. The fixture was left in Trash and the session was signed out.
  - Assessment: the pool fix showed no P2028/503 in run 3. Run 2's download timeout is unexplained, so one clean run is not proof of the fix.
  - Open: reads take 5.6–6 s for a one-page PDF. `DocumentsService.read` runs several sequential permission checks, a documents transaction with nested access checks, an R2 GET and an audit write. Each is a round trip to the remote pooler, and each tier may reconnect cold after pg's 10 s idle timeout. This is a hypothesis; it needs server-side timing before any change.
- **30 Dec request-cost fix (`e015b49`) and live run 4 (approved):**
  - Locally measured on the native DB: preview went from 61 to 35 queries and the list from 28 to 18. Provider refreshes went from 1 per request to 0 within 5 minutes.
  - Live run 4 passed all 11 steps with no 503s. Preview returned 200 at 3129 ms and download 200 at 3160 ms, down from 6076 and 5613 ms in run 3.
  - What remains: about 34 sequential round trips at roughly 90 ms each to the hosted pooler. The five permission re-checks per read are deliberate. Next step if needed: a VOLATILE SQL function that does the lock and snapshot in one round trip. That needs a migration, and applying it to the hosted DB needs approval.
