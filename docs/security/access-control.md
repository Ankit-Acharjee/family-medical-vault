# Security & Audit

**Canonical owner:** This file owns the requirement IDs below. Consult adjacent domain docs only for cross-domain work.

## SEC-01 — Encryption
**Requirement:** Use TLS for transit and cloud-managed encryption at rest for database and private object storage.

**Acceptance check:** No public file URLs or unencrypted transmission of medical content.

## SEC-02 — Authorization enforcement
**Requirement:** All sensitive operations enforce current patient/resource grants server-side, not solely a signed token claim.

**Acceptance check:** Cross-patient ID manipulation returns deny without leaking existence.

## SEC-03 — Audit visibility
**Requirement:** Record patient-visible document views/downloads and permission, sharing, deletion and account changes; protect audit trail against tampering.

**Acceptance check:** Patient can inspect authorized activity without medical contents appearing in log records.

## SEC-04 — Audit retention
**Requirement:** Retain ordinary document access history for 90 days; critical event retention separately controlled and justified.

**Acceptance check:** Standard access events age out according to policy; critical records have a separately defined retention class.

## SEC-05 — Privacy hygiene
**Requirement:** Minimize logs, HTTP routes, object keys, client caches and analytics; never log document content or secrets.

**Acceptance check:** Application logs do not contain reports, diagnoses, credentials or signed URLs.

## SEC-06 — Sensitive operations
**Requirement:** Short-lived one-time activation tokens, secure session cookies, reauthentication where warranted and abuse rate limits.

**Acceptance check:** Token replay and expired links are rejected and audited.

## SEC-07 — External processing
**Requirement:** Consent ledger includes provider, processing purpose, data categories, scope, version and withdrawal.

**Acceptance check:** Disabling consent prevents new external submissions and triggers applicable processor deletion handling.

## Approved permission implementation — November 2026

The backend resolves the verified provider issuer/subject to an application account and reads the current Person owner and grants. The explicit owner policy grants all five independent actions for that owner's Person. Client-supplied patient IDs, capability hints, household membership and infrastructure roles confer no authority. Resource-scoped checks resolve document patient/category membership from the registry before authorization.

Creating or claiming an invitation grants nothing. Approval rechecks the approver's manage right and every proposed action for the exact scope at approval time; invitation approval also rechecks the original issuer. Show a short grouped check code derived from the Person ID (for example 7KQ-4MD) on both the requester's and the approver's screens, never the raw ID, for confirmation through another channel; a self-chosen display name is not identity proof.

A resulting grant is issued by its explicit approver. A manager-approved grant records the exact supporting grants for manage and each action; its expiry is capped at their earliest expiry. An owner-approved grant lasts until removed; only the invitation or request link expires (at most 7 days). Revocation atomically revokes dependent descendants and records audit events, preserving independent grants for the same recipient. An owner-approved grant is direct owner authority and remains independent of the invitation creator's earlier grants.

Runtime table privileges and FORCE RLS isolate the backend role, not individual patients: backend policy checks remain mandatory for every operation. Document access events have a 90-day retention deadline; a production purge schedule and critical-event retention policy remain operational release gates. Preview necessarily delivers original bytes and cannot guarantee prevention of saving them.

## Approved Trash permission policy — 12 November 2026

Owner authority or a current scoped **edit** grant permits moving an exact document to Trash and restoring it within its recovery window. Manage or upload alone does not permit either action. Trash-list metadata requires edit plus independent view or export permission for each record; edit alone reveals no file metadata. Ordinary document operations deny trashed records even for the owner. A restricted internal metadata/edit context supports recovery without granting byte access. Existing grants remain visible and revocable under current manage authority while a document is in Trash; creating or approving new document-scoped grants stays blocked. Physical purge and backup reconciliation remain separate DEL-02/DEL-03 work.

## Approved saved-extraction policy — 13 November 2026

The owner or a user with both current scoped **edit** and **view** authority for the exact document may save extracted text. Current **view** authority permits reading saved text; view alone permits local extraction but no shared persistence. Evaluate edit and view together against the same authoritative snapshot. Keep only the latest successful result; failures before a save do not replace it. Saved text follows the original document's Trash, restore and deletion lifecycle and never grants independent access. Browser-submitted text remains explicitly unverified; attaching the server's source hash does not attest transcription accuracy or verify clinical facts. No external AI processing is authorized by this policy.

## Approved saved-metadata policy — 14 November 2026

The owner or users with both current scoped **edit** and **view** may save unverified metadata suggestions; current **view** may read them. Evaluate both save actions against the same authoritative snapshot. Bind suggestions to the saved extraction revision and original source, and follow the document's Trash, restore and deletion lifecycle. This policy does not itself change any document field, category or verified clinical fact.

## Approved document-details policy — 31 December 2026

The owner or a user with both current scoped **edit** and **view** authority for the exact document may set its descriptive details: document type (a fixed list), the date on the document with its role, the provider name and up to six labels. Values are set only by an explicit accept or correction; saved suggestions are never applied automatically, and a value marked as coming from a suggestion must match the current saved suggestion snapshot. Current **view** permits reading the details; export-only, upload-only or edit-only access reveals none. Details never change the document's access category, so they cannot widen or narrow any grant, and they are not clinical verification. They follow the document's Trash, restore and deletion lifecycle, record a value-free `document.details_updated` event, and the confirmed date orders the document timeline and date filters (falling back to the upload day).

## Approved clinical-verification authority — 14 November 2026

Only the explicit Person owner may verify extracted clinical fields (laboratory values, diagnoses or medication fields). Scoped delegates may review unverified data under current View authority; Edit, View, Manage or their combination does not confer verification authority. Verification is an explicit source-linked action and never follows automatically from saving text or metadata.

## Approved clinical-confirmation withdrawal — 15 November 2026

Only the explicit Person owner may withdraw an incorrectly confirmed clinical entry, under current scoped View authority. Withdrawal must be explicit, retain prior confirmation/history and original source evidence, and exclude the withdrawn entry from future trusted use. Delegates cannot withdraw confirmations. This is a separate state transition, not erasure of historical records or a document-derived instruction.

## Approved diagnosis-confirmation meaning — 15 November 2026

Diagnosis confirmation attests the source statement as written, preserving negation, uncertainty, history and references to another person. It does not establish a current patient diagnosis, disease status or clinical code. Current explicit Person-owner authority and source-linked verification are still required; delegates cannot confirm. Confirmed source statements remain distinct from patient condition lists and from unverified extraction. Withdrawal preserves history under the existing approved policy.

## Approved medication-confirmation meaning — 15 November 2026

Medication confirmation attests prescription source fields exactly as written, retaining uncertainty, historical/stopped wording and source evidence. It does not create an active regimen or schedule, start/stop a medication, calculate a dose or establish prescribing intent. A separate explicit reconciliation step is required before activating a regimen or schedule. Current owner-only verification and history-preserving withdrawal policies still apply; delegates with current View may review source fields but cannot confirm or withdraw.

## Approved initial external-processing consent authority — 15 November 2026

Only the explicit Person owner, with current scoped View authority for the source document, may initially grant or withdraw external-processing consent. Delegate consent is deferred; View, Edit, Manage or combinations of those actions do not confer consent authority. This decision does not approve a provider or authorize any external processing. Consent and independently vetted provider policy are separate prerequisites; no external processor is currently approved, so processing remains disabled.

## Approved initial consent lifecycle — 15 November 2026

Initial processing consent covers one exact document and source version, with an explicit owner-chosen expiry. It becomes invalid after Trash/Restore, a source-version change or a provider-policy change. Withdrawal preserves historical evidence and remains possible for an expired or invalidated grant when the owner currently has access to the document. A later grant replaces the current consent intent; earlier grants must never become effective again by fallback. Provider approval, consent validity and actual processing enablement remain independent; no external provider is currently approved.

## Approved manual-reading authority — 17 November 2026

Manual observation writes are restricted to the explicit Person owner under the LAB-04 policy in `docs/domains/medical-data.md`. Existing patient-scope View controls reading patient-level manual observations/history; document/category grants do not grant patient-wide manual-data access. Recheck current authoritative ownership/grants at each operation, and preserve correction/withdrawal history without putting values in logs or audit metadata.

## Approved initial medication reconciliation authority — 17 November 2026

Medication reconciliation writes are owner-only under the MED-01/MED-02 policy in `docs/domains/medications.md`; View, Edit and Manage do not confer this authority. Source-field confirmation and reconciliation remain separate actions. The owner may read records/history; delegates require patient-wide View plus current View of each source. Document/category grants alone are insufficient. Enforce the approved exact-source lifecycle without inferring a current regimen from labels or extraction alone.

## Approved initial medication inventory authority — 17 November 2026

Optional quantity, expiry and refill records follow the owner-only write and medication-equivalent read policy in `docs/domains/medications.md`. Preserve correction history; View, Edit or Manage do not grant inventory-write authority. Recheck current patient and source permissions on every inventory/history operation.

## Approved initial informational schedule authority — 17 November 2026

Schedule creation, correction and retirement are owner-only under `docs/domains/medications.md`, with preserved history and medication-equivalent patient/source View for reads. View, Edit or Manage do not grant schedule-write authority. Recheck patient and source permissions for every schedule/history operation.

Schedule use also follows the approved source-bound lifecycle in the medication domain: medication/source changes require explicit owner review, without changing the recorded/retired state or implying that treatment stopped.

## Approved initial reminder authority — 18 November 2026

Open-page reminders follow the owner-only explicit opt-in policy in the medication domain. Revalidate current ownership and patient/source access before showing a due notice; stored client intent is not authority. Generic notices contain no medical details. No delegate reminder authority, background delivery, shared schedule mutation or adherence recording is introduced by local reminder preferences.

## Approved initial in-app summary read authority — 18 November 2026

An aggregate patient summary requires patient-wide View and current permission for each included source; the explicit Person owner remains allowed. Check aggregate authority and every source's current authorization/verification/lifecycle before disclosure. Never treat a client capability hint or a previously generated summary as permission, and do not infer export/share authority from summary read access.

## Approved initial summary export authority — 18 November 2026

Summary export requires patient-wide View and Export and current View and Export for each included source, with the explicit Person owner allowed. Current read permission, a client capability hint or an older generated artifact is insufficient. Recheck source/permission freshness before generation and before serving bytes; preserve independent original-document Export behavior. Downloaded copies are outside future application revocation.

## Approved initial aggregate activity authority — 19 November 2026

Only the explicit Person owner may initially read the aggregate patient document-access activity feed. Delegate activity access is deferred; View, Manage or their combination does not confer this authority. Enforce current ownership server-side before and after disclosure. Ordinary90-day access history remains separate from critical security-event retention and visibility.
