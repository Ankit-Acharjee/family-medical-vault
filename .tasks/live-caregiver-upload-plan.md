# Next essential acceptance: caregiver Upload with independent action limits

Requirements DOC-01/02/07 and ACCESS-03/04/05: owner upload is verified; caregiver Upload success and the absence of implicit uploader Edit/Export authority still need live proof.

Proposed bounded test uses the existing dedicated owner/delegate accounts and an otherwise empty active test vault. Create one one-hour, patient-wide View + Upload invitation for the dedicated test profile only, explicitly excluding Edit, Export and Manage. Claim alone grants nothing; the owner separately approves. Patient scope is necessary for creating a new original and must be explicitly approved; existing generated Trash history is synthetic only.

The delegate then uploads ONE harmless generated PDF into that patient vault using existing UI. Verify both identities see the same single document; delegate may preview but cannot edit, download/export or manage access simply because they uploaded it. The owner downloads the original for actual SHA integrity. Revoke the exact grant, check stale UI and fresh list/preview/Upload denial using the existing idempotency body, move only the fixture to Trash through owner UI, and sign out both identities.

No owner upload before the caregiver upload, new account, clinical content, public share, permanent purge, schema, provider or ownership change. A separate private metadata-only journal must block uncertain replay. Verify exact recipient, two distinct actions, patient scope and expiry; retain revoked audit history and recoverable original only.

Preparation is authorized. This NEW patient-wide test grant and caregiver upload require separate hosted-write approval under AGENTS.md; current document-only Edit/Export approval does not cover them. No credential setup is needed. This slice does not prove every permission combination, actual expiry waiting, physical devices, independent restore protection or whole-app completion.
