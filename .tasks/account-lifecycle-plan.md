# AUTH-07 implementation — 30 November 2026

User approved reversible self-deactivation and explicit reactivation after fresh verified sign-in, preserving Person/records/grants. No provider administration or identity merge. Hosted migration remains separately gated.

Supervisor owns schema/auth enforcement; Astra reviews architecture/final code, native Sol supplies bounded tests, native UI worker owns the new presentation component. No records/secrets to workers, no new providers/dependencies or Docker.

Use separate authentication lifecycle state keyed by issuer/subject so verified sign-in does not create an AppAccount or alter onboarding eligibility. A database-ordered authentication-attempt marker precedes provider login/PKCE; transitions advance the same order. Bind sessions and internal principals to transition generation. Use consistent identity-lifecycle lock before auth session-row locks, and shared lifecycle checks inside business/Person/activation transactions. Transitions exclusively lock only identity lifecycle and invalidate sessions atomically, avoiding shared-to-exclusive upgrades.

Initial enabled rollout requires all old API processes drained. Legacy contexts are valid only at pristine lifecycle generation0; missing or stale generations deny after any transition. Reactivation is short-lived and purpose-restricted; reset/recovery and ordinary refresh cannot promote it. Account UI clears private context and suppresses late responses; no patient provider/onboarding renders for reactivation-only accounts.

Verify unit/HTTP CSRF/self-only/explicit-consent/error paths; native cross-instance login/refresh/callback/transition races, immutable audits, rollback and runtime grants; browser deactivation/reactivation, context clearing, retry/focus, both themes/mobile axe. Review all changed boundaries, then commit/push develop and request reviewed hosted migration approval with concrete preflight.
