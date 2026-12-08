# Live printed-image OCR acceptance

The agent runs this with the two existing private test logins. No account or credential setup is needed. The user approved this bounded hosted-write journey on 8 December 2026.

One locally generated PNG contains only printed English synthetic nonmedical text and a run marker. The existing UI uploads it, proves no content match before saving, explicitly starts local OCR, verifies the marker and unverified output, saves and reopens one snapshot, searches its content, compares the original download SHA and moves only that image to Trash. The unauthorized delegate must be denied extraction reads and content search; after Trash even owner saved-text reads must fail. Both app sessions sign out.

`pnpm e2e:ocr --check` checks private local configuration without network. Only after separate approval, `pnpm e2e:ocr --run --confirm-development-writes` runs the actual development browser/API/Supabase/R2 flow and closes its own local services. Engine assets and recognition remain local; a passive browser-context HTTP observer rejects off-origin processing requests. No request interception, external AI, clinical facts, clinical confirmation, permissions or public links are introduced.

The shared saved-text runner retains the source SHA/lifecycle/revision and denied-access checks, with the image-ocr method and pinned engine required. Separate ignored private `.local/live-ocr-run.json` records fixture/source metadata and mutation identifiers only. Existing or partial journals block replay; never delete uncertain evidence to create another upload. No extracted text, credential, session cookie or capability is written to the journal or report.

Passing this synthetic printed-image journey is not proof of handwriting, multilingual or scanned-PDF quality, clinical accuracy, physical-device compatibility, independent restore protection or whole-app completion. Final Trash preserves recoverability; it is not permanent deletion.
