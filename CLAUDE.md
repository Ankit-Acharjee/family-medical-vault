# CLAUDE.md — Family Medical Vault bootstrap

@AGENTS.md

`AGENTS.md` (imported above) is the canonical operating contract. This file only adds the Claude Code takeover notes.
Do **not** auto-import the specification tree. Read domain documents on demand, following the AGENTS.md "Read on
demand" list and [docs/README.md](docs/README.md).

## Read order

1. [docs/development/project-context.md](docs/development/project-context.md): stack, invariants, commands, stale-doc warnings.
2. [docs/development/claude-handover.md](docs/development/claude-handover.md): 29 Dec snapshot, priorities, blockers, start prompt.
3. Only the canonical domain files your task needs.

## Direct Claude Code takeover (latest user instruction, 29 Dec 2026)

- The user-launched Claude Code session now works directly. It **does not require** a Codex coordinator, supervisor or
  old CLI/AGY/OpenCode worker. AGENTS.md and `docs/development/agent-routing.md` describe that earlier orchestration
  as history. This supersedes those dependencies only.
- Use Opus 5.5 at `--effort medium`. Do not fall back to other engines unless the user asks.
- This does **not** weaken any gate:
  - Hosted writes, live E2E `--run`, deploys, purges, security policy, providers and paid resources each still need
    separate explicit user approval.
  - A request for docs or a plan is not approval, and asking for these docs authorizes no hosted execution now.
  - An existing approval covers only its exact original scope, including that scope's cleanup once revalidated
    read-only. Do not re-ask for the same authorized scope. A new/replacement fixture, a renewed grant or any scope
    expansion needs fresh approval.
- It does not grant unrestricted access to secrets or the repo. Do not load raw `.env*` or private journal contents
  into model prompts. Authorized local execution may consume existing private config without printing it and emit
  whitelisted metadata only. Synthetic UI screenshots and local public reports may be used. Never transmit
  credentials or medical records.
- It does not configure any permission bypass. Actual tool and account permissions still apply.
- The standing workflow is unchanged: commit with a descriptive brief body, then push to `develop`. `main` is for
  approved releases only.
- Keep `.local/live-edit-run.json` at `needs_review`. Never delete, archive or edit a journal to rerun.
