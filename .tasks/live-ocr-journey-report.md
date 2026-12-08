# Live printed-image OCR acceptance — 8 December 2026

## Actual outcome

The approved one-image journey completed using a scoped continuation of its exact existing fixture. It was not a clean single-run pass. No second upload or repeated save was performed.

Initial real-service run: upload allocation/content/finalization201/200/201; no content match before saving; explicit local printed English OCR; marker and unverified labeling; exact source/lifecycle/revision1/image-ocr pinned-engine save all passed. The first reopen step failed with sanitized classification failed. Both app sessions signed out. The failure did not erase or alter the original or saved snapshot.

A read-only diagnostic verified the same SHA/lifecycle/revision and complete unverified snapshot and successfully opened Saved text through the actual UI (200, marker and unverified labeling present). The failure was not reproduced; no product defect/root cause was established and no application timeout was changed speculatively.

A guarded continuation then verified the same source again, reopened its saved text, found the exact content-only search match, denied the unrelated delegate's extraction reads/search404, downloaded and checked the original SHA, moved only this exact fixture to Trash, excluded it from search and denied saved-text reads after Trash. Both app sessions explicitly signed out. Runner-owned services/browser closed. CleanupRequired:false; leftInTrash:true. The original and derived snapshot remain recoverable in Trash; no permanent purge.

## Boundaries and changes

Initial OCR/save phase passively observed browser-context HTTP origins with no off-origin processing request detected; no request interception or external AI. Generated PNG contained only printed English synthetic nonmedical text. No clinical fact, clinical confirmation, metadata suggestion, permission, share, account, schema or dependency was introduced.

Test tooling reuses existing managed local services and the saved-text authorization/source/lifecycle guards. A separate private journal blocks replay. The original PDF factory/driver/method/engine/journal defaults remain intact. Dedicated-profile preflight now accepts only exact generated PDF or PNG Trash filenames; unrelated records still block the test.

Native Codex implemented the pure UI driver and independently reviewed integration. AGY Gemini Hydrogen Medium reviewed isolated sanitized driver/fixture source, after catalog and repository-read denial checks, with no material findings. Command/write/web/MCP tools and paid credits were disabled; no records or credentials were supplied. Supervisor owns auth, live target, access, source, journal and Git checks.

Validation:123 infrastructure tests,11 focused policy/driver tests, syntax, full/scoped lint, formatting and secret checks passed. This evidence covers one synthetic printed-image journey with a recovered read failure, not general OCR quality, handwriting/languages, scanned PDFs, clinical accuracy, physical devices, independent restore protection or whole-app completion. The unreproduced first reopen failure remains a reliability observation to monitor.
