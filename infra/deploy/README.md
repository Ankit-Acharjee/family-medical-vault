# Single-origin deployment (Caddy + API container)

Target: one small VM (Oracle Always Free A1, Mumbai) serving the built SPA and
proxying `/api/*` to the API on the same origin. The `__Host-` session cookies,
Origin checks and auth callback all require one origin.

- `Caddyfile`: TLS (automatic), security headers, SPA fallback, `/api/*` proxy,
  30 MB request cap. Headers are mirrored from `apps/web/security-headers.ts`;
  `infra/test/caddy-headers.test.mjs` fails if they drift, and
  `apps/web/playwright.preview.config.ts` runs the browser-heavy specs under them.
- Environment: `FMV_DOMAIN` (site address), `FMV_WEB_ROOT` (default `/srv/web`,
  the contents of `apps/web/dist`).

API container (from `apps/server/Dockerfile`), reachable only through Caddy:

```
docker run -d --name fmv-api --restart unless-stopped --read-only \
  -p 127.0.0.1:3000:3000 --env-file /etc/fmv/api.env fmv-api
```

`/etc/fmv/api.env` (mode 600) holds the existing server settings plus
`TRUST_PROXY=1`, so rate limits key on the client address Caddy forwards (Caddy
replaces any client-supplied `X-Forwarded-For`). Run exactly one API process:
it uses up to 11 of the 15 Supabase session-pooler connections.
In production the API refuses to start without `TRUST_PROXY` (use `0` only
with no proxy in front).

Do not turn on a CDN proxy (e.g. Cloudflare orange cloud) in front of Caddy
with this config: every user would share the CDN edge address. That needs
Caddy `trusted_proxies` limited to the CDN ranges, port 443 restricted to the
CDN, and `TRUST_PROXY=2`, changed together.

Server errors are logged as `http_request` events with a value-free
`errorKind` (class name or code such as `prisma:P2028`); pool failures as
`db_pool_error`. No messages, SQL values or records are logged.

Scripts:

- `host-setup.sh` (once, on the VM): Docker, Caddy, iptables 80/443, `/srv/web`,
  `FMV_DOMAIN` for Caddy. Then create `/etc/fmv/api.env` (600, `KEY=value`, no
  quotes): server settings with the production `AUTH_ORIGIN`, a fresh
  `AUTH_SESSION_KEY` and `TRUST_PROXY=1`. Never the migration credential.
- `deploy.sh ubuntu@<vm-ip>` (from a clean checkout): builds the API image on the
  VM from `HEAD`, restarts it with rollback to the previous image if the health
  check fails, then swaps the web bundle and Caddy config.
- Migrations are not run by the deploy; apply them first as a separately approved
  step.

Every hosted step (VM, DNS, Supabase redirect URLs, SMTP, deploy) needs explicit
approval before it runs.
