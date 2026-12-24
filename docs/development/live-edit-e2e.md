# Live caregiver Edit/Export acceptance

The agent runs this with the two existing private test accounts. The user approved this one-file, document-only, one-hour grant journey on 8 December 2026; no new signup or credential setup is needed.

One generated nonmedical PDF is uploaded privately. The existing invitation UI selects View, Edit and Export only for that exact document, with Upload and Manage excluded and one-hour expiry. The delegate claims the link without gaining access; the owner separately approves. The delegate previews and downloads the original for SHA verification, changes only its display title, and downloads again to prove byte integrity. The owner revokes the exact grant; stale UI must clear, fresh list/preview/download/title operations must deny, then the owner moves only this fixture to Trash. Both app sessions sign out.

`pnpm e2e:edit --check` checks local private configuration without network. After the scoped approval, `pnpm e2e:edit --run --confirm-development-writes` owns its local services/browser and runs real development API/Supabase/R2 acceptance. It reuses the View-only driver's lifecycle and preserves default View-only behavior.

The supervisor checks both identities, exact recipient, exactly three distinct actions, document scope, expiry, claim/approval separation, source originalTitle/bytes/MIME, excluded rights, authoritative revocation and final Trash. Denied Upload reuses the original allocation body/idempotency key; denied Edit probes use the unchanged current title, avoiding new data if a denial regresses. Actual browser downloads compare the original SHA and delete their temporary local copy.

Display title is another deterministic distinct generated test filename, so the dedicated profile's synthetic-only preflight remains usable. Document identity and original filename remain unchanged. Separate ignored private `.local/live-edit-run.json` stores fixture/invitation/grant/title-attempt metadata, never secret invite links, passwords, cookies or source contents. Existing or partial journals block replay. Reconcile the exact affected fixture/invitation/grant after any uncertain outcome; never upload or invite again blindly.

Audit history and the recoverable original remain; no public link, new account, clinical content, patient-wide permission, permanent purge, schema or dependency is introduced. This bounded scope does not establish every permission combination, actual one-hour expiry waiting, physical-device acceptance, independent restore protection or whole-app completion.
