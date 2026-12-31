import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createApplication } from '../dist/application.js';
import { digest, seal } from '../dist/auth/auth.crypto.js';
import { ProviderUnavailableResponse } from '../dist/auth/supabase.provider.js';
import {
  ReauthFailedException,
  ReauthRequiredException,
} from '../dist/auth/reauth.exception.js';
import { HttpErrorFilter } from '../dist/common/http-error.filter.js';
import { config, fixture } from './support/auth-fixture.mjs';

const email = 'fixture@example.test';
const password = 'synthetic-password';
const patient = '00000000-0000-4000-8000-000000000301';
const item = '00000000-0000-4000-8000-000000000302';

function strict(f) {
  const login = f.provider.login.bind(f.provider);
  f.provider.login = async (address, secret) => {
    if (secret !== password) throw new UnauthorizedException();
    return login(address, secret);
  };
  return f;
}
function age(f, id, minutes) {
  const row = f.store.rows.get(digest(id));
  const data = f.decode(row);
  data.authenticatedAt = Date.now() - minutes * 60_000;
  row.payload = seal(data, config.encryptionKey, row.idHash);
}
const userRows = (f) =>
  [...f.store.rows.values()].filter((r) => r.userId === 'fixture-user');

async function server(run) {
  const f = strict(fixture());
  const { app } = await createApplication({
    auth: f.auth,
    docs: false,
    log: () => {},
  });
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  const jar = new Map();
  const call = async (path, body, extra = {}) => {
    const res = await globalThis.fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(body === undefined
          ? {}
          : {
              'Content-Type': 'application/json',
              Origin: config.origin,
              'X-CSRF-Token': jar.get('fmv_csrf') ?? '',
            }),
        ...extra,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'manual',
    });
    for (const header of res.headers.getSetCookie()) {
      const pair = header.split(';')[0];
      const i = pair.indexOf('=');
      if (pair.slice(i + 1)) jar.set(pair.slice(0, i), pair.slice(i + 1));
      else jar.delete(pair.slice(0, i));
    }
    return res;
  };
  try {
    await call('/api/auth/bootstrap');
    assert.equal(
      (await call('/api/auth/login', { email, password })).status,
      200,
    );
    await run({ ...f, call, jar });
  } finally {
    await app.close();
  }
}

test('sign out everywhere ends every app session, bumps the generation and signs out globally at the provider', async () => {
  const f = strict(fixture());
  const phone = await f.auth.login(email, password);
  const laptop = await f.auth.login(email, password);
  assert.equal(userRows(f).length, 2);
  const before = f.store.lifecycle(config.providerUrl, 'fixture-user');
  const calls = [];
  const logout = f.provider.logout.bind(f.provider);
  f.provider.logout = async (access, global) => {
    calls.push({ global: Boolean(global) });
    return logout(access, global);
  };
  await f.auth.logoutAll(phone);
  assert.equal(userRows(f).length, 0);
  const after = f.store.lifecycle(config.providerUrl, 'fixture-user');
  assert.ok(BigInt(after.generation) > BigInt(before.generation));
  assert.deepEqual(calls, [{ global: true }]);
  await assert.rejects(f.auth.account(laptop), UnauthorizedException);
  await assert.rejects(f.auth.account(phone), UnauthorizedException);
  await assert.rejects(f.auth.logoutAll(phone), UnauthorizedException);
});

test('a provider outage during sign out everywhere still leaves every old session dead', async () => {
  const f = strict(fixture());
  const phone = await f.auth.login(email, password);
  const laptop = await f.auth.login(email, password);
  f.provider.logout = async () => {
    throw new ServiceUnavailableException();
  };
  await f.auth.logoutAll(phone);
  assert.equal(userRows(f).length, 0);
  await assert.rejects(f.auth.account(laptop), UnauthorizedException);
});

test('sign out everywhere works during a provider outage even when the provider re-check is due', async () => {
  const f = strict(fixture());
  const phone = await f.auth.login(email, password);
  await f.auth.login(email, password);
  f.staleProviderCheck();
  const before = f.store.lifecycle(config.providerUrl, 'fixture-user');
  f.provider.failure = new ProviderUnavailableResponse();
  await f.auth.logoutAll(phone);
  assert.equal(userRows(f).length, 0);
  const after = f.store.lifecycle(config.providerUrl, 'fixture-user');
  assert.ok(BigInt(after.generation) > BigInt(before.generation));
});

test('sign out everywhere refreshes an expired provider token once to sign out globally', async () => {
  const f = strict(fixture());
  const phone = await f.auth.login(email, password);
  const calls = [];
  const logout = f.provider.logout.bind(f.provider);
  let first = true;
  f.provider.logout = async (access, global) => {
    calls.push(access);
    if (first) {
      first = false;
      throw new UnauthorizedException();
    }
    return logout(access, global);
  };
  await f.auth.logoutAll(phone);
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0], calls[1]);
  assert.equal(f.provider.tokens.size, 0);
});

test('HTTP sign out everywhere keeps the cookie when it could not finish', async () =>
  server(async ({ call, jar, auth, store }) => {
    const other = await auth.login(email, password);
    const takeUser = store.takeUser.bind(store);
    store.takeUser = async () => {
      throw new ServiceUnavailableException();
    };
    const failed = await call('/api/auth/logout-all', {});
    assert.equal(failed.status, 503);
    assert.ok(jar.has('fmv_session'));
    assert.equal((await call('/api/auth/account')).status, 200);
    store.takeUser = takeUser;
    assert.equal((await call('/api/auth/logout-all', {})).status, 200);
    assert.ok(!jar.has('fmv_session'));
    await assert.rejects(auth.account(other), UnauthorizedException);
  }));

test('HTTP sign out everywhere requires origin and CSRF, clears the cookie and kills other devices', async () =>
  server(async ({ call, jar, auth }) => {
    const other = await auth.login(email, password);
    assert.equal(
      (await call('/api/auth/logout-all', {}, { Origin: 'https://evil.test' }))
        .status,
      403,
    );
    assert.equal(
      (
        await call(
          '/api/auth/logout-all',
          {},
          { 'X-CSRF-Token': 'x'.repeat(43) },
        )
      ).status,
      403,
    );
    assert.equal((await call('/api/auth/account')).status, 200);
    const done = await call('/api/auth/logout-all', {});
    assert.equal(done.status, 200);
    assert.deepEqual(await done.json(), { ok: true });
    assert.ok(!jar.has('fmv_session'));
    await assert.rejects(auth.account(other), UnauthorizedException);
  }));

test('step-up: a fresh sign-in passes, a stale one asks to confirm without signing the user out', async (t) => {
  const f = strict(fixture());
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const id = await f.auth.login(email, password);
  await f.auth.principal(id, true, { fresh: true });
  t.mock.timers.tick(9 * 60_000);
  await f.auth.principal(id, true, { fresh: true });
  t.mock.timers.tick(60_000 + 1);
  await assert.rejects(
    f.auth.principal(id, true, { fresh: true }),
    ReauthRequiredException,
  );
  assert.ok(f.store.rows.has(digest(id)), 'stale step-up keeps the session');
  // Ordinary reads still work; the provider re-check does not count as a sign-in.
  await f.auth.principal(id, true);
  await assert.rejects(
    f.auth.principal(id, true, { fresh: true }),
    ReauthRequiredException,
  );
  await f.auth.onModuleDestroy();
});

test('step-up fails closed for legacy and future-dated credential times', async () => {
  for (const mutate of [
    (data) => delete data.authenticatedAt,
    (data) => (data.authenticatedAt = Date.now() + 60_000),
  ]) {
    const f = strict(fixture());
    const id = await f.auth.login(email, password);
    const row = f.store.rows.get(digest(id));
    const data = f.decode(row);
    mutate(data);
    row.payload = seal(data, config.encryptionKey, row.idHash);
    await assert.rejects(
      f.auth.principal(id, true, { fresh: true }),
      ReauthRequiredException,
    );
    assert.ok(f.store.rows.has(digest(id)));
  }
});

test('password confirmation rotates the session id and opens a new 10-minute window', async () => {
  const f = strict(fixture());
  const id = await f.auth.login(email, password);
  age(f, id, 11);
  await assert.rejects(
    f.auth.principal(id, true, { fresh: true }),
    ReauthRequiredException,
  );
  const before = f.decode(f.store.rows.get(digest(id)));
  const context = (await f.auth.account(id)).contextId;
  const next = await f.auth.reauthenticate(id, password);
  assert.equal(
    (await f.auth.account(next)).contextId,
    context,
    'the app keeps its screen state across confirmation',
  );
  assert.notEqual(next, id);
  assert.equal(f.store.rows.has(digest(id)), false, 'old id is retired');
  const data = f.decode(f.store.rows.get(digest(next)));
  assert.ok(Date.now() - data.authenticatedAt < 1000);
  assert.equal(data.method, 'password');
  assert.equal(data.until, before.until, 'absolute expiry is unchanged');
  await f.auth.principal(next, true, { fresh: true });
  await assert.rejects(f.auth.account(id), UnauthorizedException);
});

test('a wrong password keeps the session; the fifth wrong password ends it', async () => {
  const f = strict(fixture());
  const id = await f.auth.login(email, password);
  for (let i = 0; i < 4; i++) {
    await assert.rejects(
      f.auth.reauthenticate(id, 'wrong-password'),
      ReauthFailedException,
    );
    assert.ok(f.store.rows.has(digest(id)));
  }
  await assert.rejects(
    f.auth.reauthenticate(id, 'wrong-password'),
    UnauthorizedException,
  );
  assert.equal(f.store.rows.has(digest(id)), false);
});

test('a correct password clears earlier wrong tries', async () => {
  const f = strict(fixture());
  let id = await f.auth.login(email, password);
  for (let i = 0; i < 4; i++)
    await assert.rejects(
      f.auth.reauthenticate(id, 'wrong-password'),
      ReauthFailedException,
    );
  id = await f.auth.reauthenticate(id, password);
  await assert.rejects(
    f.auth.reauthenticate(id, 'wrong-password'),
    ReauthFailedException,
  );
  assert.ok(f.store.rows.has(digest(id)));
});

test('a provider refusal during confirmation keeps the session and counts no failure', async () => {
  const f = strict(fixture());
  const id = await f.auth.login(email, password);
  f.provider.failure = new ProviderUnavailableResponse();
  await assert.rejects(
    f.auth.reauthenticate(id, password),
    ServiceUnavailableException,
  );
  f.provider.failure = null;
  assert.ok(f.store.rows.has(digest(id)));
  assert.equal(f.store.counters.size, 0);
});

test('sign out everywhere during a password confirmation leaves no live session', async () => {
  const f = strict(fixture());
  const id = await f.auth.login(email, password);
  let release;
  const gate = new Promise((r) => (release = r));
  const login = f.provider.login.bind(f.provider);
  f.provider.login = async (a, b) => {
    await gate;
    return login(a, b);
  };
  const pending = f.auth.reauthenticate(id, password);
  await new Promise((r) => globalThis.setTimeout(r, 5));
  await f.auth.logoutAll(id);
  release();
  await assert.rejects(pending, UnauthorizedException);
  assert.equal(userRows(f).length, 0);
});

async function googleFlow(f, id) {
  const flow = await f.auth.beginReauth(id);
  const data = f.decode(f.store.rows.get(digest(flow.id)));
  assert.equal(data.kind, 'reauth');
  assert.match(flow.url, /redirect_to=/);
  return { flow, data, code: f.provider.issue(data) };
}

test('Google confirmation rotates only the bound session for the same person', async () => {
  const f = strict(fixture());
  const id = await f.auth.login(email, password);
  age(f, id, 30);
  const context = (await f.auth.account(id)).contextId;
  const { flow, data, code } = await googleFlow(f, id);
  const result = await f.auth.callback(flow.id, code, data.state, id);
  assert.equal(result.reauth, true);
  assert.equal((await f.auth.account(result.id)).contextId, context);
  assert.notEqual(result.id, id);
  const next = f.decode(f.store.rows.get(digest(result.id)));
  assert.equal(next.method, 'google');
  await f.auth.principal(result.id, true, { fresh: true });
  assert.equal((await f.auth.account(result.id)).reauthMethod, 'google');
});

test('Google confirmation rejects another session, another person and a signed-out session', async () => {
  for (const mode of ['bind', 'subject', 'logout-all']) {
    const f = strict(fixture());
    const id = await f.auth.login(email, password);
    const other = await f.auth.login(email, password);
    const { flow, data, code } = await googleFlow(f, id);
    if (mode === 'subject') {
      const exchange = f.provider.exchange.bind(f.provider);
      f.provider.exchange = async (c, v) => ({
        ...(await exchange(c, v)),
        user: { id: 'someone-else', email, email_confirmed_at: 'x' },
      });
    }
    if (mode === 'logout-all') await f.auth.logoutAll(other);
    await assert.rejects(
      f.auth.callback(flow.id, code, data.state, mode === 'bind' ? other : id),
      ReauthFailedException,
    );
    if (mode === 'logout-all') assert.equal(userRows(f).length, 0);
    else {
      assert.ok(f.store.rows.has(digest(id)), 'current session is kept');
      assert.equal((await f.auth.account(id)).email, email);
    }
  }
});

test('HTTP confirm-it-is-you: stale step-up returns REAUTH_REQUIRED and keeps the cookie; confirmation unlocks it', async () =>
  server(async ({ call, jar, auth, decode, store }) => {
    const account = await (await call('/api/auth/account')).json();
    assert.equal(account.reauthMethod, 'password');
    const id = jar.get('fmv_session');
    age({ store, decode }, id, 11);
    const stale = await call('/api/auth/deactivate', {
      contextId: account.contextId,
      confirmed: true,
    });
    assert.equal(stale.status, 403);
    assert.equal((await stale.json()).error.code, 'REAUTH_REQUIRED');
    assert.equal(jar.get('fmv_session'), id);
    assert.equal((await call('/api/auth/account')).status, 200);
    const wrong = await call('/api/auth/reauthenticate', { password: 'nope' });
    assert.equal(wrong.status, 403);
    assert.equal((await wrong.json()).error.code, 'REAUTH_FAILED');
    assert.equal(jar.get('fmv_session'), id);
    assert.equal(
      (await call('/api/auth/reauthenticate', { password: '' })).status,
      400,
    );
    const ok = await call('/api/auth/reauthenticate', { password });
    assert.equal(ok.status, 200);
    assert.notEqual(jar.get('fmv_session'), id);
    const fresh = await (await call('/api/auth/account')).json();
    await auth.principal(jar.get('fmv_session'), false, { fresh: true });
    assert.equal(fresh.contextId, account.contextId);
    const retried = await call('/api/auth/deactivate', {
      contextId: account.contextId,
      confirmed: true,
    });
    assert.equal(
      retried.status,
      200,
      'the same request succeeds after confirming',
    );
  }));

test('sessions stored before per-sign-in contexts stay bound to their own sign-in', async () => {
  const f = strict(fixture());
  const legacy = async () => {
    const id = await f.auth.login(email, password);
    const row = f.store.rows.get(digest(id));
    const data = f.decode(row);
    delete data.context;
    row.payload = seal(data, config.encryptionKey, row.idHash);
    return id;
  };
  const first = await legacy();
  const second = await legacy();
  const firstContext = (await f.auth.account(first)).contextId;
  assert.notEqual(firstContext, (await f.auth.account(second)).contextId);
  await assert.rejects(
    f.auth.deactivate(second, firstContext),
    ForbiddenException,
  );
  await f.auth.deactivate(first, firstContext);
});

test('a new sign-in gets a different screen context than an older one', async () => {
  const f = strict(fixture());
  const first = await f.auth.login(email, password);
  const second = await f.auth.login(email, password);
  assert.notEqual(
    (await f.auth.account(first)).contextId,
    (await f.auth.account(second)).contextId,
  );
});

test('HTTP Google confirmation starts a consent prompt and redirects to fixed fragments', async () =>
  server(async ({ call, jar }) => {
    const started = await call('/api/auth/reauthenticate/google', {});
    assert.equal(started.status, 200);
    assert.ok(jar.has('fmv_flow'));
    const session = jar.get('fmv_session');
    const failed = await call(
      '/api/auth/callback?code=bad&state=' + 'a'.repeat(43),
    );
    assert.equal(failed.headers.get('location'), '/#auth-error');
    assert.equal(jar.get('fmv_session'), session);
  }));

test('only sensitive actions need a recent sign-in; revoking access never does', async () =>
  server(async ({ call, jar, store, decode }) => {
    age({ store, decode }, jar.get('fmv_session'), 11);
    const gated = [
      `/api/patients/${patient}/access/invitations`,
      `/api/patients/${patient}/access/invitations/${item}/approve`,
      `/api/patients/${patient}/access/requests/approve`,
      `/api/patients/${patient}/activations`,
      `/api/patients/${patient}/activations/${item}/approve`,
      `/api/patients/${patient}/emergency-profile/shares`,
      `/api/patients/${patient}/sharing-links`,
      `/api/patients/${patient}/exports/originals`,
    ];
    const open = [
      `/api/patients/${patient}/access/grants/${item}/revoke`,
      `/api/patients/${patient}/access/invitations/${item}/revoke`,
      `/api/patients/${patient}/activations/${item}/revoke`,
      `/api/patients/${patient}/emergency-profile/shares/${item}/revoke`,
      `/api/patients/${patient}/sharing-links/${item}/revoke`,
      `/api/patients/${patient}/sharing-links/prepare`,
      `/api/patients/${patient}/exports/originals/prepare`,
      `/api/patients/${patient}/emergency-profile/shares/preview`,
    ];
    for (const path of gated) {
      const body = path.endsWith('requests/approve') ? { token: 'x' } : {};
      const res = await call(path, body);
      assert.equal(res.status, 403, path);
      assert.equal((await res.json()).error.code, 'REAUTH_REQUIRED', path);
    }
    for (const path of open) {
      const res = await call(path, {});
      const body = await res.json();
      assert.notEqual(body.error?.code, 'REAUTH_REQUIRED', path);
    }
    assert.ok(jar.has('fmv_session'));
  }));

test('the error filter forwards only allow-listed 403 codes', () => {
  const filter = new HttpErrorFilter();
  const run = (exception) => {
    let sent;
    const response = {
      status: () => response,
      json: (value) => (sent = value),
    };
    filter.catch(exception, {
      switchToHttp: () => ({
        getRequest: () => ({ requestId: 'r' }),
        getResponse: () => response,
      }),
    });
    return sent.error.code;
  };
  assert.equal(run(new ReauthRequiredException()), 'REAUTH_REQUIRED');
  assert.equal(run(new ReauthFailedException()), 'REAUTH_FAILED');
  assert.equal(run(new ForbiddenException({ code: 'ADMIN' })), 'FORBIDDEN');
  assert.equal(run(new ForbiddenException({ code: 'toString' })), 'FORBIDDEN');
  assert.equal(
    run(new UnauthorizedException({ code: 'REAUTH_REQUIRED' })),
    'UNAUTHORIZED',
  );
});
