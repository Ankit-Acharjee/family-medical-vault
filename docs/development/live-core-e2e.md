# Live core journey — dedicated development only

This opt-in acceptance runner exercises DOC upload/search/preview/original export, owner-selected temporary sharing/revocation, and reversible Trash/Restore through the real application. It uses existing development Supabase and private R2, not intercepted API responses. No new dependency, migration, provider, or production deployment is needed.

## Simple version — let the agent run it

You only need a separate verified test login and its credentials saved privately in `.local/live-e2e.env` (the agent can create the empty settings file). Never paste the password in chat. Ask the agent to run the test and approve its development changes. If the account has no personal profile, the agent can create **FMV E2E OWNER** with your separate approval. You do not need to run the commands below yourself.

The agent handles the local servers, upload, checks, revocation, Trash/Restore and sign-out. The sections below document its safeguards and manual commands for troubleshooting.

## Prepare the private test account

1. Use a **separate, verified development test account**, never your personal medical-record account. Sign up/verify manually through the existing app, then create its personal profile with the exact name **FMV E2E OWNER**. Leave its active documents empty. Existing Trash may contain only earlier uniquely named `FMV_E2E_<32 lowercase hex characters>.pdf` fixtures. The runner refuses other profiles or records; it does not create accounts, send signup emails, or provision profiles.
2. At the repository root run `pnpm e2e:live --init`. It creates ignored `.local/live-e2e.env` with mode 0600 and never overwrites an existing file.
3. Edit that file privately. Set `FMV_E2E_OWNER_EMAIL` and `FMV_E2E_OWNER_PASSWORD` to the dedicated account. Quote dotenv values containing spaces or `#`. Do not paste credentials in chat, screenshots, command arguments, Git, or worker prompts.
4. Root `.env` must also be private (0600), with existing enabled auth/R2 settings. Only dedicated Supabase project `nyjkrcznezyrgntwvpjj`, the restricted `fmv_app` session-pooler connection with certificate verification, and localhost/127.0.0.1 port 5173 are accepted. No migration owner credential is passed to the app. `pnpm e2e:live --check` checks local configuration only: **no network, browser, login, or hosted writes**. It cannot prove the bucket or provider is reachable.
5. Stop your normal development server so ports 3000 and 5173 are free. Installed Google Chrome and existing workspace dependencies are required. The runner builds and starts its own local API/frontend and stops only those processes. It does not start Docker, install packages, or kill existing services.

## Approve and run

Repository AGENTS.md requires separate approval for hosted writes. Review this exact scope before approving execution against development:

- Real email/password login creates normal session/rate-limit records; no admin bypass.
- Upload **one** generated, harmless one-page PDF with a random fixture name to the dedicated account's R2 namespace. No medical data is generated or read.
- Search and preview it; verify original downloads by SHA-256 in owner and separate anonymous browser contexts.
- Create **one 1-hour bearer link** to only that original, open it anonymously, revoke it, then verify fresh anonymous access is denied.
- Move only that uniquely named fixture to Trash, restore it, and finally leave it in Trash. No permanent deletion, broad cleanup, grant change, or unrelated record mutation.
- Sign out and check the account endpoint denies access. Provider audit/session history and the synthetic Trash object remain; downloaded copies cannot be recalled.

After explicit approval: `pnpm e2e:live --run --confirm-development-writes`.
The CLI confirmation is an accidental-run guard, not a replacement for approval.

If creating the test account's personal profile is **separately approved**, add `--create-test-profile`. It uses the existing “Your name” / “Create my profile” onboarding only when the authenticated account has no Person, creates exactly **FMV E2E OWNER**, and then rechecks ownership and empty records. It never renames an existing profile or creates another login account. Without this flag, missing profiles remain a blocking check.

## Results and limits

Only static step names and booleans are printed. Browser cookies/storage state, screenshots, video, tracing, emails, passwords, IDs, secret links, and server errors are not exported. Downloads are hash-checked and disposed. Do not enable debugging/tracing for a live credentialed run. The runner refuses DEBUG, PWDEBUG and NODE_OPTIONS environments to prevent browser-action logs from exposing passwords. If your terminal sets DEBUG, use a clean terminal or prefix the command with `env -u DEBUG`.

A failed/uncertain mutation is not automatically replayed. `cleanupRequired:true` means inspect the **dedicated test account** manually: revoke any remaining fixture link and move only its generated PDF to Trash. Do not broaden cleanup to other accounts or delete originals permanently. Interrupted runs may also leave a session until normal expiry; report `authSessionClosed:false` honestly.

`restoreProtectionConfirmed:false` remains explicit: immediate local revocation is tested, independent restore protection is unfinished. `wholeApplicationE2EVerified:false` remains explicit: this first slice does not cover caregiver accounts, clinical workflows, mobile devices, production email/hosting, or backup recovery. Preview checks the original iframe is present; it does not certify every browser's PDF renderer. Passing synthetic unit/browser tests alone is not live-service acceptance.
