# Account lifecycle readiness — 30 November 2026

AUTH-07 requires login deactivation to remain separate from Person/profile deletion. The existing account model has no deactivation state; no new lifecycle behavior is implemented by this note.

Pending product decision: reversible self-deactivation of app access, all-session revocation and explicit reactivation after fresh verified sign-in, preserving Person IDs, originals and caregiver grants, versus deferring this feature. The user question is pending; do not infer consent from its recommended option or elapsed time.

If approved, design the narrow enforcement boundary before delegating UI: every protected operation must reject a deactivated principal, old/rotating/concurrent sessions must not resurrect access, and only a minimal self-status/reactivation flow may remain available after fresh verification. Inspect AuthService/AuthStore, application account resolution, permission snapshots, Person onboarding and activation before choosing schema changes. Preserve existing owner/caregiver distinctions, provider-independent Person IDs, all immutable history and other users' grants.

Do not disable a Google account, delete a Supabase user, erase records, transfer ownership or revoke caregivers as a side effect. Do not assume provider administrative credentials are available or introduce a new service. Any necessary hosted migration retains separate review and explicit approval. Cover concurrent deactivation/login/refresh, stale sessions, unauthenticated requests, wrong-account attempts, failed writes/retry and same-identity recovery using synthetic tests.
