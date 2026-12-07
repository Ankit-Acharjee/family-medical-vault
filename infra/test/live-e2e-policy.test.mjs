import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { URL, URLSearchParams } from 'node:url';
import {
  backendEnvironment,
  developmentProject,
  liveSteps,
  parseLiveArgs,
  safeLiveResult,
  validateCredentialFile,
  validateLiveEnvironment,
} from '../e2e/live-policy.mjs';

function fixture() {
  const database = new URL('postgresql://localhost/postgres');
  database.username = `fmv_app.${developmentProject}`;
  database.password = 'test-only-not-a-secret';
  database.hostname = 'test.pooler.supabase.com';
  database.port = '5432';
  database.search = new URLSearchParams({
    schema: 'fmv',
    sslmode: 'verify-full',
    sslrootcert: '/test/ca.crt',
  }).toString();
  return {
    AUTH_ENABLED: 'true',
    R2_ENABLED: 'true',
    AUTH_ORIGIN: 'http://127.0.0.1:5173',
    SUPABASE_URL: `https://${developmentProject}.supabase.co`,
    DATABASE_URL: database.href,
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    AUTH_SESSION_KEY: 'a'.repeat(64),
    R2_ACCOUNT_ID: 'b'.repeat(32),
    R2_BUCKET: 'synthetic-fixtures',
    R2_ACCESS_KEY_ID: 'fixture-key',
    R2_SECRET_ACCESS_KEY: 'fixture-secret',
  };
}
test('live mode is explicit and ambiguous or credential-bearing arguments are rejected', () => {
  assert.equal(parseLiveArgs([]), 'check');
  assert.equal(parseLiveArgs(['--run', '--confirm-development-writes']), 'run');
  for (const args of [
    ['--run'],
    ['--check', '--run'],
    ['--check', '--check'],
    ['--confirm-development-writes'],
    ['--password=private'],
  ])
    assert.throws(() => parseLiveArgs(args), /^Error: LIVE_/);
});
test('production, mismatched targets, TLS weakening and endpoint overrides fail closed without values', () => {
  assert.equal(validateLiveEnvironment(fixture()).profileName, 'FMV E2E OWNER');
  for (const changes of [
    { NODE_ENV: 'production' },
    { CI: 'true' },
    { AUTH_ENABLED: 'false' },
    { R2_ENABLED: 'false' },
    { AUTH_ORIGIN: 'https://example.invalid' },
    { SUPABASE_URL: 'https://other.supabase.co' },
    { R2_ENDPOINT: 'https://example.invalid' },
    { VITE_R2_SECRET: 'private-marker' },
  ])
    assert.throws(() => validateLiveEnvironment({ ...fixture(), ...changes }), {
      message: 'LIVE_DEVELOPMENT_CONFIG',
    });
  for (const mutate of [
    (u) => {
      u.username = 'postgres';
    },
    (u) => {
      u.hostname = 'example.invalid';
    },
    (u) => {
      u.searchParams.set('sslmode', 'require');
    },
    (u) => {
      u.searchParams.append('sslmode', 'verify-full');
    },
    (u) => {
      u.searchParams.set('sslrootcert', 'relative.crt');
    },
    (u) => {
      u.searchParams.set('ssl', 'false');
    },
  ]) {
    const env = fixture(),
      u = new URL(env.DATABASE_URL);
    mutate(u);
    env.DATABASE_URL = u.href;
    assert.throws(() => validateLiveEnvironment(env), {
      message: 'LIVE_DEVELOPMENT_CONFIG',
    });
  }
});
test('children receive runtime credentials only, never owner or test-account credentials', () => {
  const filtered = backendEnvironment({
    ...fixture(),
    MIGRATION_DATABASE_URL: 'owner-marker',
    FMV_E2E_OWNER_PASSWORD: 'test-marker',
    NODE_OPTIONS: '--inspect',
    VITE_SECRET: 'marker',
  });
  for (const key of [
    'MIGRATION_DATABASE_URL',
    'FMV_E2E_OWNER_PASSWORD',
    'NODE_OPTIONS',
    'VITE_SECRET',
  ])
    assert.equal(key in filtered, false);
  assert.equal(filtered.HOST, '127.0.0.1');
  assert.equal(filtered.PORT, '3000');
});
test('private test settings reject unknown keys/placeholders without exposing values', () => {
  const valid = {
    FMV_E2E_OWNER_EMAIL: 'fixture@example.invalid',
    FMV_E2E_OWNER_PASSWORD: 'private-marker',
  };
  assert.equal(validateCredentialFile(valid).email, valid.FMV_E2E_OWNER_EMAIL);
  for (const values of [
    {},
    { ...valid, EXTRA: 'private-marker' },
    { ...valid, FMV_E2E_OWNER_PASSWORD: 'replace_locally' },
  ])
    assert.throws(() => validateCredentialFile(values), {
      message: 'LIVE_PRIVATE_SETTINGS',
    });
});
test('partial, reordered and uncertain cleanup reports cannot pass', () => {
  const result = {
    completedSteps: [...liveSteps],
    leftInTrash: true,
    protectionPending: true,
    cleanupRequired: false,
  };
  assert.equal(safeLiveResult(result, liveSteps), true);
  assert.equal(
    safeLiveResult({ ...result, cleanupRequired: true }, liveSteps),
    false,
  );
  assert.equal(safeLiveResult(result, liveSteps.slice(1)), false);
  assert.equal(
    safeLiveResult(
      { ...result, completedSteps: [...liveSteps].reverse() },
      liveSteps,
    ),
    false,
  );
});
test('missing live confirmation exits before private configuration or network', () => {
  const r = spawnSync(
    process.execPath,
    ['infra/scripts/live-e2e.mjs', '--run'],
    { encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 5000 },
  );
  assert.equal(r.status, 1);
  assert.match(r.stdout, /prior development-test approval/);
  assert.equal(r.stderr, '');
});

test('driver rejects invalid context and redacts browser failures without replaying writes', async () => {
  const { runOwnerJourney } =
    await import('../../apps/web/e2e-live/owner-journey.mjs');
  const { createSyntheticDocument } =
    await import('../e2e/synthetic-document.mjs');
  let navigations = 0;
  const page = {
    goto: async () => {
      navigations++;
      throw Error('private-marker-password-and-link');
    },
    getByRole: () => {
      throw Error('private-marker');
    },
  };
  const args = {
    ownerPage: page,
    recipientPage: {},
    baseURL: 'http://127.0.0.1:5173',
    patientName: 'FMV E2E OWNER',
    fixture: createSyntheticDocument('a'.repeat(32)),
  };
  await assert.rejects(
    runOwnerJourney({ ...args, patientName: 'Personal account' }),
    (e) =>
      e.message === 'LIVE_STEP_select_patient' && e.cleanupRequired === false,
  );
  assert.equal(navigations, 0);
  await assert.rejects(
    runOwnerJourney(args),
    (e) =>
      e.message === 'LIVE_STEP_select_patient' &&
      e.cleanupRequired === false &&
      !JSON.stringify(e).includes('private-marker'),
  );
  assert.equal(navigations, 1);
});

test('readonly account preflight shares browser request context and disposes private response bodies', async () => {
  const { readJson } = await import('../scripts/live-e2e.mjs');
  let disposed = 0,
    seen;
  const page = {
    url: () => 'http://localhost:5173/#documents',
    request: {
      get: async (url, options) => {
        seen = { url, options };
        return {
          ok: () => true,
          json: async () => ({ valid: true }),
          dispose: async () => {
            disposed++;
          },
        };
      },
    },
  };
  assert.deepEqual(await readJson(page, '/api/auth/account'), { valid: true });
  assert.equal(seen.url, 'http://localhost:5173/api/auth/account');
  assert.equal(seen.options.maxRedirects, 0);
  assert.equal(disposed, 1);
  page.request.get = async () => ({
    ok: () => false,
    status: () => 403,
    dispose: async () => {
      disposed++;
    },
  });
  await assert.rejects(
    readJson(page, '/api/auth/account'),
    (e) => e.message === 'LIVE_TEST_ACCOUNT' && e.readStatus === 403,
  );
  assert.equal(disposed, 2);
});

test('signout uses the actual account route and confirms unauthorized account access', async () => {
  const { signOut } = await import('../scripts/live-e2e.mjs');
  const visited = [];
  const page = {
    goto: async (url) => {
      visited.push(url);
    },
    getByRole: () => ({ click: async () => {}, waitFor: async () => {} }),
    evaluate: async () => true,
  };
  assert.equal(await signOut(page, 'http://localhost:5173'), true);
  assert.deepEqual(visited, ['http://localhost:5173/#account']);
});

test('login response finishes before private preflight; missing profile remains a distinct safe gate', async () => {
  const { signInAndCheck } = await import('../scripts/live-e2e.mjs');
  const events = [];
  const page = {
    on: () => {},
    off: () => {},
    goto: async () => {},
    url: () => 'http://localhost:5173/#overview',
    getByLabel: () => ({ fill: async () => {} }),
    getByRole: () => ({
      click: async () => {
        events.push('click');
      },
    }),
    waitForResponse: async () => {
      events.push('wait');
      return {
        status: () => 200,
        ok: () => true,
        finished: async () => {
          events.push('finished');
          return null;
        },
      };
    },
    request: {
      get: async (url) => {
        assert.ok(events.includes('finished'));
        return {
          ok: () => true,
          dispose: async () => {},
          json: async () =>
            url.endsWith('/account')
              ? { email: 'fixture@example.invalid' }
              : { person: null },
        };
      },
    },
  };
  await assert.rejects(
    signInAndCheck(
      page,
      'http://localhost:5173',
      { email: 'fixture@example.invalid', password: 'synthetic-only' },
      'FMV E2E OWNER',
    ),
    (e) =>
      e.message === 'LIVE_TEST_ACCOUNT' &&
      e.accountCheck === 'profile_missing' &&
      e.loginStatus === 200,
  );
  assert.ok(events.indexOf('wait') < events.indexOf('click'));
});

test('profile creation flag requires explicit confirmed live mode', () => {
  for (const args of [
    ['--create-test-profile'],
    ['--check', '--create-test-profile'],
    ['--run', '--create-test-profile'],
  ])
    assert.throws(() => parseLiveArgs(args));
  assert.equal(
    parseLiveArgs([
      '--run',
      '--confirm-development-writes',
      '--create-test-profile',
    ]),
    'run',
  );
});

test('approved onboarding creates only a missing profile and does not recreate an existing one', async () => {
  const { signInAndCheck } = await import('../scripts/live-e2e.mjs');
  const name = 'FMV E2E OWNER',
    id = '00000000-0000-4000-8000-000000000001';
  let exists = false,
    creations = 0,
    currentUrl = '';
  const response = {
    status: () => 200,
    ok: () => true,
    finished: async () => null,
  };
  const page = {
    on: () => {},
    off: () => {},
    goto: async (url) => {
      currentUrl = url;
    },
    url: () => 'http://localhost:5173/#overview',
    getByLabel: (label) => ({
      fill: async (value) => {
        if (label === 'Your name') {
          assert.equal(currentUrl, 'http://localhost:5173/#account');
          assert.equal(value, name);
        }
      },
    }),
    getByRole: (_role, options) => ({
      click: async () => {
        if (options.name === 'Create my profile') {
          exists = true;
          creations++;
        }
      },
    }),
    waitForResponse: async () => response,
    request: {
      get: async (url) => ({
        ok: () => true,
        dispose: async () => {},
        json: async () => {
          if (url.endsWith('/account'))
            return { email: 'fixture@example.invalid' };
          if (url.endsWith('/person'))
            return { person: exists ? { id, displayName: name } : null };
          if (url.endsWith('/patients'))
            return {
              patients: [{ id, displayName: name, relationship: 'self' }],
            };
          return { documents: [], storageReady: true };
        },
      }),
    },
  };
  const credentials = {
    email: 'fixture@example.invalid',
    password: 'synthetic-only',
  };
  await signInAndCheck(page, 'http://localhost:5173', credentials, name, true);
  await signInAndCheck(page, 'http://localhost:5173', credentials, name, true);
  assert.equal(creations, 1);
});
