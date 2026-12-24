# Agent routing

## Current primary engine — 24 December 2026
- Primary engine: Claude Code 2.1.358 with Opus 5.5; tools disabled, source-only.
- Effort: always pass `--effort medium`; raise it only at the user’s explicit request.
- Outbound to team account: only necessary source/diff, per user approval.
- Never sent: credentials, private config, or records.
- Coordinator owns local execution, Git, and hosted gates.
- No fallback to any other engine without explicit permission.


## Earlier mixed-agent routing — 30 November 2026

User adds Antigravity CLI to the existing Codex/OpenCode pool. This is workflow tooling, not an application dependency or hosted service. The routing plan is approved; AUTH-07 implementation has resumed. Bounded Flash High and Hydrogen reviews plus a Hydrogen Medium presentation implementation have completed; broader model roles remain provisional.

## Heavy implementation routing — user update, 1 December 2026

Use AGY for substantial implementation, not only small components or reviews. Assign a complete coherent non-security feature slice—its screens/components, hooks, ordinary domain logic and tests—with frozen interfaces and a vetted minimal source export. “Bounded” means clear ownership and acceptance criteria, not artificially tiny tasks. Keep effective repository/credential isolation; let workers edit and test only within the sanitized workspace when those capabilities have been verified. Supervisor integrates and independently verifies the returned changes.

| Role | Preferred assignment |
| --- | --- |
| Heavy multi-file implementation | Claude Sonnet Thinking when the current CLI exposes it and inference is verified; otherwise Gemini Hydrogen High/XHigh |
| Complex independent review | Claude Opus Thinking when verified available; otherwise a separate Gemini Hydrogen High/XHigh reviewer |
| Routine implementation and tests | Gemini Hydrogen Medium; use smaller models only when the current catalog confirms availability |
| Requirements, auth/authorization, migrations, secrets, final security decisions and Git | Codex supervisor; native Astra review when available, without retrying exhausted quota |

Prefer one substantial implementer plus one independent reviewer/test worker for the feature. Codex should not pre-implement most of a delegatable feature and leave AGY only a cosmetic fragment. Track actual acceptance, corrections and elapsed time; no promised token savings or quota assumptions. Existing two-worker/resource limits and no-paid-overage rules remain.

Current catalog observation: this session's1December `agy models` output currently lists four Gemini Hydrogen variants only. The earlier user catalog included Claude, but Claude availability/inference is not verified in this current CLI session. Do not claim Claude has been used, repeatedly try unlisted IDs, or block substantial Gemini work while waiting for Claude access. Recheck the catalog when availability changes.

## Verified availability, not benchmarked capability

Local `agy --help` and `agy models` were checked. CLI language-server version1.5.20 reported the following exact catalog IDs. Listing a model does not prove usable quota, successful inference, vision input or suitability for this repository.

| Model | Proposed initial assignment |
| --- | --- |
| `gemini-3.8-flash-low` | Mechanical documentation/formatting and small structured tasks |
| `gemini-3.8-flash-medium` | Bounded fixtures, simple test additions and routine analysis |
| `gemini-3.8-flash-high` | Focused regression tests and non-sensitive bug reproduction |
| `gemini-4-hydrogen-low` | Small implementation with a frozen interface and clear existing pattern |
| `gemini-4-hydrogen-medium` | Default candidate for bounded non-sensitive feature implementation |
| `gemini-4-hydrogen-high` | Complex implementation or UI/layout work after coding/vision verification |
| `gemini-4-hydrogen-xhigh` | Escalation for difficult bounded reasoning; not the routine default |
| `claude-sonnet-4-6` | Alternative implementation lead for multi-file changes/debugging |
| `claude-opus-4-6-thinking` | Selective independent second opinion on sanitized designs/diffs |
| `gpt-oss-120b-medium` | Benchmark-only secondary candidate; no default critical ownership |

Codex supervisor retains requirements, security/authorization/migrations, integration, final validation and Git mutations. Native Astra remains the critical architecture/security reviewer; native Sol remains available for implementation/test reliability. OpenCode GLM/DeepSeek remain authorized fallbacks for suitable sanitized tasks, not mandatory extra agents on each feature. Do not use Beam/Nemotron by default.

These assignments are hypotheses, not model rankings. Compare the default implementation/test candidates on small representative sanitized tasks before relying on them. Track acceptance without rewrite, failed regressions, corrections, elapsed time, quota consumption where exposed and supervisor review effort. Escalate after one ineffective correction; never repeatedly exhaust the same worker. Use one implementer and one independent reviewer/test worker as needed, not every model on every task.

## Workflow

1. Supervisor selects the next approved ready requirement and fixes interfaces/allowed files.
2. Route by risk and observed performance: assign substantial non-security feature implementation to the suitable available AGY worker, with a separate reviewer/test worker as warranted; keep sensitive boundaries supervisor-owned.
3. Give each worker only vetted required source and a short acceptance brief. Return a diff, tests/results, limitations and blockers.
4. Supervisor inspects/integrates; run existing build/types/lint/security/native/browser checks appropriate to the change.
5. Independent review when warranted; repair and rerun affected checks, then supervisor commits/pushes develop and selects the next task. Hosted writes/deployments retain their existing gates.

Default resource limit: supervisor plus at most two workers. Serialize browser, native database and heavy builds; no Docker or competing shared-file edits. Antigravity workers are separate CLI processes, not extra native Codex collaboration slots. No resident orchestration server is needed.

## Execution and data boundary

Verified CLI supports `--model`, `--print`, `--print-timeout`, `--output-format`, `--mode` and `--sandbox`. Before execution, validate permissions/file access and inference in a sanitized task directory; do not launch workers from this secrets-bearing repository or its parent. A Git worktree and prompt prohibitions alone are not isolation. Terminal sandbox support alone does not prove all file/tool access is restricted. Supply no `.env*`, credentials, recovery keys, private configuration, real records or unnecessary history. Native supervisor alone handles sensitive auth implementation and production credentials.

Never use `--dangerously-skip-permissions`, enable remote agents or alter account/billing/overage settings automatically. Use only authorized subscription access; no API-key/pay-as-you-go fallback or purchased credits without explicit authorization. Quotas may be shared; model IDs/effort levels are not assumed independent quota pools. Use `/usage` and `/credits` interactively for actual availability; do not claim unlimited/free usage or projected savings without measurements.

References: [CLI reference](https://antigravity.google/docs/cli/reference/), [sandbox](https://antigravity.google/docs/sandbox/?tab=cli), [plans and quotas](https://antigravity.google/docs/plans/), [CLI credits](https://antigravity.google/docs/cli/credits).

## First bounded trial

On 30 November, `gemini-3.8-flash-high` completed a sanitized, text-only account-lifecycle UX acceptance review. A macOS process sandbox denied repository and unrelated credential-directory access; a denial probe passed before invocation. CLI file access outside its isolated temporary workspace was disabled; command/write/web/MCP tools and credit overage were disabled. No repository source, credentials or records were supplied. Useful findings covered focus, double submission, uncertain outcomes, stale responses and narrow-width controls. Supervisor retained canonical touch-target requirements over the worker’s suggested48px. This establishes one review completion, not implementation/vision performance or measured savings.


## Verified follow-through — 1 December 2026

AGY `gemini-4-hydrogen-medium` completed a sanitized QR-component review and then implemented the standalone `ManagedDuplicateWarning.tsx` presentation component from frozen synthetic props. `gemini-4-hydrogen-high` independently reviewed the managed form lifecycle; supervisor accepted three lifecycle findings, rejected one finding contradicted by the shared Button default, and validated corrections with browser checks. Supervisor retains contracts, authorization, migrations, API/database tests and Git integration. This is evidence of bounded implementation/review, not a blanket capability benchmark.

The updated local CLI rejected the previously listed `gemini-3.8-flash-high` identifier before inference and listed Hydrogen variants instead. Do not assume the30November catalog is still current or repeatedly retry that stale identifier. Medium/High actually returned results; other listed models require rediscovery before use. OS repository-read denial was verified, outside-workspace access and command/write/web/MCP tools denied, paid credits disabled, no records/credentials/history supplied. Worker results do not expose trustworthy token/quota accounting; do not infer usage or savings from the client's100% quota display.
