# Next essential acceptance: printed-image local OCR

Requirements: AI-01 browser-first extraction, AI-02 provisional output, AI-04 external-processing boundary and AI-06 original preservation. This follows the passed embedded-PDF saved-text journey and exercises the existing image OCR controls, not a new feature.

## Proposed bounded live scope

Use the same two configured dedicated test identities and existing development Supabase/API/R2. Generate one small high-contrast PNG locally with only printed English synthetic nonmedical text and an opaque run marker. Its search term must not appear in the filename.

Through the existing UI: upload the PNG; prove content search has no match before saving; open Recognize text (OCR), explicitly Start OCR, wait for local output; verify the synthetic marker and unverified labeling; save one unverified source-bound snapshot; reopen Saved text; verify content-only search; download and compare original SHA; put only that PNG in Trash; verify search/read denial and sign out both app sessions. The unauthorized delegate must be denied extraction reads and content search. Observe browser-context HTTP origins passively; no interception or external processing. Check source SHA, lifecycle, revision, image-ocr method and actual configured engine version. Do not weaken evidence to tolerate an incorrect OCR result.

No clinical data, clinical confirmation, metadata suggestion, permission grant, public link, provider enablement, permanent purge, migration, dependency or unrelated-record change. Retain a separate private metadata-only journal and refuse uncertain replay. If OCR fails, retain the exact fixture evidence, establish its state and report the failure without creating another upload blindly. Original saving/opening must remain independent of OCR success.

## Approval boundary

Preparation and local synthetic checks are authorized. A new hosted original and saved snapshot are separate hosted writes under AGENTS.md; request explicit approval before executing this proposed journey. The completed PDF approval does not authorize this image upload. No credential setup is needed from the user.

## Completion evidence

Report actual passed steps, access denials, original hash, local-only processing observation, final Trash and session cleanup. This single printed-image test does not establish handwriting accuracy, multilingual quality, scanned-PDF coverage, clinical correctness, physical-device acceptance, independent restore protection or whole-application completion.
