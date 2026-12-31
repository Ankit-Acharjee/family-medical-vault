# Identity & Authentication

**Canonical owner:** This file owns the requirement IDs below. Consult adjacent domain docs only for cross-domain work.

## AUTH-01 — Open registration
**Requirement:** Support Google OIDC and verified email/password registration.

**Acceptance check:** A user can create an account by either supported method; unverified email/password identities cannot access protected functions.

## AUTH-02 — Stable Person identity
**Requirement:** Issue a provider-independent immutable Person ID separate from login identity and household membership.

**Acceptance check:** Medical records continue to resolve to the same Person ID after login provider changes or caregiver activation.

## AUTH-03 — Managed profiles
**Requirement:** Authorized caregivers may establish profiles for people without login accounts.

**Acceptance check:** Creating a managed profile does not automatically create credentials or expose the profile publicly.

## AUTH-04 — Profile activation
**Requirement:** Support expiring, single-use caregiver-issued activation links redeemed by an authenticated and verified claimant, with secure approval/identity reconciliation.

**Acceptance check:** Existing documents remain attached to the same Person ID; replay or expired link fails.

## AUTH-05 — Duplicate safeguards
**Requirement:** Use private possible-duplicate signals, never name+DOB uniqueness or automatic merge; avoid account enumeration.

**Acceptance check:** Ambiguous identity matches require authorized review; two people with the same name and DOB can coexist.

## AUTH-06 — Account security
**Requirement:** Secure sessions, token rotation/revocation, rate limits, verification, password recovery and optional stronger authentication.

**Acceptance check:** Signing out and forced session revocation prevent continued authenticated requests.

### Sign out everywhere — 31 December 2026

A signed-in user can sign out of every device at once. All of that identity's app sessions are invalidated and the provider is asked to sign out globally; requests already admitted may finish, every later request with an old cookie is rejected. Sensitive actions (export all originals, emergency QR publish, account deactivation, granting or approving access) need a credential presented within the last 10 minutes; Google users confirm with Google. Revoking access is never gated. MFA and households remain out of scope.

## AUTH-07 — Account/profile lifecycle
**Requirement:** Keep login deactivation separate from Person/profile deletion and reconcile individually registered and managed profiles securely.

**Acceptance check:** Disabling credentials does not automatically delete medical history.

### Approved reversible app-access deactivation — 30 November 2026

A verified user may explicitly deactivate only their own application login. Invalidate all of that identity's app sessions, preserving Person IDs, medical records, ownership and existing caregiver grants. This is not provider-account deletion, profile deletion or sharing revocation. Fresh verified sign-in may grant a short-lived, restricted opportunity to explicitly reactivate app access; it must not automatically reactivate the account or disclose patient data. Recovery and stale sessions/flows must never substitute for that fresh sign-in or regain access after a transition. Preserve transition history and use current server-side lifecycle checks. Reactivation issues a new app session; old cookies remain invalid.

Session revocation blocks subsequent authenticated admissions. Work already authorized before a transition may complete; this feature does not cancel in-flight uploads or recall downloaded data. Password recovery invalidates app sessions and fences authentication attempts begun before recovery consumption, without reactivating an inactive identity. Initial rollout must drain old API processes; existing legacy cookies require fresh sign-in.

## Approved initial managed-profile creation authority — 18 November 2026

A verified user with an existing personal Person may create a private managed Person without login credentials and receive explicit patient-wide View, Upload, Edit, Export and Manage grants. The creator remains a caregiver, not that Person's owner. Existing owner-only clinical verification, emergency-profile editing and external-link issuance remain unavailable until activation establishes ownership under its separately defined policy. Do not infer guardian clinical authority, public exposure or automatic identity merging from these caregiver grants.

## Approved initial activation authority and identity safeguards — 19 November 2026

Only the original managed-profile creator, while retaining current patient-wide View and Manage, may initially issue, approve or revoke activation links. Other delegates' Manage grants do not transfer Person ownership. A verified authenticated claimant must claim the expiring single-use activation link; possession alone grants no ownership or record access. Require distinct explicit issuer approval of that claimant before ownership changes. Claimants already owning a personal Person are deferred for identity review, without automatic merging, moving originals or replacing Person IDs. Activation preserves the managed Person and its records; the creator remains a caregiver under current explicit grants afterward.


## Approved initial private duplicate warning — 1 December 2026

Managed-profile creation may warn about matching normalized display names only among profiles the creator already has current patient-wide View permission to see. The warning does not establish the same identity and must still allow a separate Person with the same name after explicit acknowledgement. Recheck candidates and current access before creation. No global search, DOB collection, automatic merging, ownership changes or record transfers are authorized; existing-account activation reconciliation remains deferred.
