# Live scanned-PDF acceptance and Save fix — 8 December 2026

Requirements: AI-01 browser-first scan processing, AI-02 unverified output, AI-04 external-processing boundary and AI-06 original preservation.

## Actual outcome

The approved one-file journey completed on the exact original fixture after diagnosing and fixing a genuine client timeout. It was not a clean single-run pass, and no second upload or duplicate save was performed.

Initial run79942 passed allocation/content/finalization201/200/201, no saved-content match, actual embedded extraction reporting no text, and explicit local page1 OCR with the synthetic marker/unverified output. Save timed out before any recorded PUT. Both app sessions signed out.

Read-only diagnostic73380 verified unchanged source SHA/lifecycle, snapshot:null, revision0 and owner canSave:true. Local OCR completed with Save disabled and Saving unavailable; the context request was aborted at3001ms. The three-second optional metadata budget discarded valid source context before reading original bytes, leaving no source-bound save attempt.

The narrow product fix raises only that bounded context wait to ten seconds. Pre-byte context capture, parent abort, null fallback and immutable source/revision/lifecycle attempt remain unchanged; there is no fresh-context fetch or silent rebase at Save. A hanging metadata request still permits local extraction and keeps Save disabled.

First continuation35176 encountered a read-only503 before saving and signed out. Subsequent guarded continuation64520 re-established the exact original and authoritative revision0/no snapshot, observed valid context200 at6447ms, completed one UI save and verified revision1, source/lifecycle, pinned pdf-page-ocr engine, unverified:true and selected-page partial coverage. Actual Saved text reopen, exact content-only search, unauthorized delegate extraction/search404, original download SHA, final UI Trash, post-Trash search exclusion/read404 and both app signouts passed. Owned browser/services closed. No repeated upload, new grant, external processing, clinical fact, permanent purge or unrelated mutation occurred.

The completed private journal is retained to block replay. The original and derived snapshot remain recoverable in Trash. The transient read503 was not diagnosed as a fixed backend defect; this remains a development-service reliability observation.

## Changes and verification

Reuse the existing OCR UI driver with a scanned-PDF mode, actual no-embedded-text proof and explicit page1/range-off checks. The fixture factory draws harmless printed English synthetic text to JPEG and creates a one-page image-only PDF with correct binary stream lengths/xref and SHA, without embedded text/font commands. Shared native guards require exact source/revision/lifecycle and selected-page partial semantics; complete PNG/PDF-text defaults remain intact. Separate private journal and passive browser-context HTTP observation protect replay/privacy boundaries.

Native Codex implemented fixture/tests and reviewed integration; isolated AGY Gemini Hydrogen Medium reviewed sanitized source after repository-read denial and tool/credit restrictions, with no material findings. Supervisor retained authentication, source/authorization, live writes, journal and Git decisions. No private record or credential was sent to workers.

Validation:129 infrastructure tests;20 desktop/mobile browser checks including slow4500ms valid context, cold hanging-context fallback, close-during-context cancellation, source binding, read-only/denied/malformed/conflict and identical-request retry. Web typecheck/build, lint, formatting and secret checks passed. Actual resumed live context6447ms/save proves the fix beyond intercepted fixtures. No schema or dependency changes.

This establishes this bounded synthetic scan workflow with a repaired failure, not general OCR/handwriting/language quality, clinical correctness, physical-device compatibility, independent restore protection or whole-application completion.
