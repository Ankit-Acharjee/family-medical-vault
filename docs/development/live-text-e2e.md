# Live saved-text acceptance

The agent runs this using the existing two private test logins. No new signup, credential sharing, provider or setup is needed. The user approved this scope on8December2026.

One generated PDF contains only SYNTHETIC TEST - NO MEDICAL DATA and an opaque run marker; the search term is absent from its filename. The owner uploads it, proves no saved-text match exists, extracts embedded text locally, saves one unverified snapshot, reopens it, searches its content, checks original downloaded bytes against the generated SHA, and puts only that fixture inTrash. A second unauthorized test identity must not read/search its saved text. No OCR provider, external AI, clinical fact, metadata suggestion or clinical verification is created.

Commands: `pnpm e2e:text --check` validates private local settings without network; after explicit approval, `pnpm e2e:text --run --confirm-development-writes` starts/stops only its own local services and runs real browser/API/Supabase/R2 acceptance. Private owner/delegate files and runtime target/TLS/role guards are shared with the existing live runners. The browser reads and extracts the original locally; saving goes only to the approved app/database. HTTP request origins are passively observed without interception; off-origin HTTP fails the test. No screenshot, trace, storage state or extracted text is exported.

The supervisor verifies source SHA, unchanged lifecycle, exact revision1, pdf-text engine, complete one-page unverified output, content-only search and access denials. The original download hash must remain unchanged. AfterTrash, active search must exclude the source and even owner saved-text reads must fail. This does not permanently purge the recoverable original or derived snapshot.

Ignored0600 `.local/live-text-run.json` stores only generated fixture/identity metadata, revision and save-attempt identifiers, never body text, passwords, cookies, or capabilities. Any existing or `.new` journal blocks another run, including completed evidence. Reconcile/archive explicitly; never remove unknown evidence to force a replay. The common private-journal helper is tested against stale files, wrong permissions and symlinks (including dangling links).

Only reported passed steps are established. This is not scan/OCR quality, clinical correctness, physical-device acceptance, independent restore protection or whole-app completion.
