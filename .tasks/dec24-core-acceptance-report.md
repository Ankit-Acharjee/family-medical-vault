# Core acceptance hardening — 24 December 2026

Supports AUTH-06, ACCESS-01–05 and DOC-02 acceptance without claiming completion.

Scope: production limiter hardening and grant tooling for ONE document with exactly THREE rights (View/Edit/Export).

## Behavior
- Limiter failures return 503 with the session retained; a resolved `false` returns 429.
- Timeouts: access admission 5s, execution 5s. Native contention regression covered.
- Tooling verifies original-download SHA before/after display-title edit, exact revocation checks, a journal whitelist, explicit refusal/`--help`, and callback propagation.

## Security
- Patched: Vite 8.3.7, cross-spawn 7.1.1, mysql2 3.25.0, es-toolkit 1.53.1.
- No high/critical audit findings; 2 moderate dev-only minimatch findings remain, with no audit exceptions.

## Validation
- Pass: server 444, infra 136, native 33 + synthetic recovery, family browser 8, security 9.
- Pass: build, types, lint, format, secrets, frozen install.
- Native ran before the transitive dependency security patch; no Prisma version change.

## Engine use
- Claude Code 2.1.358, Opus 5.5 primary; tools disabled, source-only.
- User approved sending necessary source/diff to the team account; never credentials, private config, or records.
- Coordinator handled local execution, Git, and hosted gates; no other engine fallback without permission.

## Grant state
- Old grant verified expired and unrevoked; title unchanged from original.
- Attempts stopped before any record writes on transient 503s: owner documents, delegate-owned vault, then owner profile. The preceding owner/delegate sessions and latest owner session signed out successfully. The first failed sign-in did not confirm signout.
- Cleanup-only correction separates owner revocation/Trash from delegate readiness and reconciles an already-trashed source on retry; syntax/source reviewed, live execution blocked at owner profile.

## Limits
- Full positive Edit/Export live test not complete; journal is `needs_review`.
- A new grant needs separate approval.
- Transient 503 root cause unproven.
- Full app, physical devices, and independent restore unverified.
- Formatting and secret checks passed after the documentation updates.
