# Dependency advisory status

## No active exceptions — 25 November 2026

The owner-approved 18 November development-only picomatch exception expired and is retired. The current unfiltered registry audit no longer reports that advisory for this lockfile. `pnpm security:dependencies` audits production and all dependencies, with every high/critical finding blocking. Registry errors, malformed reports and process failures remain blocking. No advisory is ignored or automatically renewed.

The Prisma configuration tool's pinned Effect3.20.0 was reported under [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw). A scoped `@prisma/config>effect` override selects the published fixed3.22.1 release; CLI generation/build and regression checks must pass before delivery. This changes development tooling, not the application's clinical or authorization behavior.

The current moderate [minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249) remains visible through ESLint10.14.0. Its published fix is a major minimatch upgrade; it is not forced beneath ESLint without compatibility review. Production audit reports zero moderate/high/critical findings. This preserves the existing high/critical gate, not a new severity exemption. Build/lint glob inputs must remain trusted repository/configuration inputs.

## Patched cross-spawn — 1 December 2026

The registry gate detected critical [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), Windows batch-command argument injection, in existing cross-spawn7.0.6 paths through ESLint, tsc-watch and Prisma's foreground-child. The version-qualified override `cross-spawn@>=7.0.0 <7.1.0` pins the published fixed7.1.0 release. No advisory suppression or new application dependency is introduced. Generation, typecheck, build and lint verify the existing toolchain locally; Windows-specific execution has not been tested on this Mac. The full unfiltered audit passes the high/critical gate, with the existing moderate ESLint minimatch advisory still visible.

## Historical exception

- Advisory: [GHSA-fc5q-39xc-vjpf / CVE-2026-112366](https://github.com/advisories/GHSA-fc5q-39xc-vjpf), high severity picomatch repeated-extglob ReDoS. Upstream lists no patched release as reviewed on 18 November.
- Observed dependency: existing picomatch 4.0.7 through development tooling `typescript-eslint → typescript-estree → tinyglobby`. It predates the summary-export feature. Current application production dependency audit has zero advisories. Build/lint glob input is trusted repository/configuration input; never feed untrusted user patterns into these tools. This assessment does not make the vulnerable package safe in other contexts.
- Historical expiry: **25 November 2026 at 00:00 UTC**. Not renewed; the exception code was removed.
- Responsibility: project maintainer reviews/removes the exception. This does not authorize a hosted migration, production deployment, or future production exposure to the advisory.

A separate moderate minimatch development advisory remains visible under the existing high-severity gate; this change neither exempts it nor changes the established severity threshold.
