import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import test from 'node:test';
import { URL } from 'node:url';

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const source = read('apps/web/security-headers.ts');
const caddy = read('infra/deploy/Caddyfile');

function webHeaders() {
  const list = source.slice(
    source.indexOf('const csp = ['),
    source.indexOf("].join('; ')"),
  );
  const csp = [...list.matchAll(/^\s+(["'])(.+?)\1,/gm)]
    .map((m) => m[2])
    .join('; ');
  const headers = Object.fromEntries(
    [...source.matchAll(/^\s+'([A-Za-z-]+)':\s*'([^']+)',/gm)].map((m) => [
      m[1],
      m[2],
    ]),
  );
  return { ...headers, 'Content-Security-Policy': csp };
}

test('Caddy serves exactly the web security headers the preview e2e verifies', () => {
  const headers = webHeaders();
  assert.deepEqual(Object.keys(headers).sort(), [
    'Content-Security-Policy',
    'Cross-Origin-Opener-Policy',
    'Permissions-Policy',
    'Referrer-Policy',
    'X-Content-Type-Options',
  ]);
  for (const [name, value] of Object.entries(headers))
    assert.ok(caddy.includes(`\t\t${name} "${value}"\n`), `${name} drifted`);
  assert.match(caddy, /Strict-Transport-Security "max-age=31536000"/);
  assert.match(caddy, /header \{\n\t\tdefer\n/);
});

test('Caddy keeps the API same-origin, local-only and size-bounded', () => {
  assert.match(
    caddy,
    /handle \/api\/\* \{[\s\S]*?reverse_proxy 127\.0\.0\.1:3000\n/,
  );
  assert.match(caddy, /max_size 30MB/);
  assert.match(caddy, /try_files \{path\} \/index\.html/);
  assert.doesNotMatch(caddy, /reverse_proxy (?!127\.0\.0\.1:3000)/);
});
