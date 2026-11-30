import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as schedule, clearTimeout as cancel } from 'node:timers';
import { digest } from '../dist/auth/auth.crypto.js';
import { createApplication } from '../dist/application.js';
import { config, fixture } from './support/auth-fixture.mjs';

const status = (value) => (error) => error.getStatus?.() === value;
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const within = async (work) => {
  let timer;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = schedule(
          () =>
            reject(Error('Synthetic auth lifecycle wait exceeded deadline')),
          2000,
        );
      }),
    ]);
  } finally {
    cancel(timer);
  }
};
const setup = async (run) => {
  const f = fixture();
  try {
    await run(f);
  } finally {
    await f.auth.onModuleDestroy();
  }
};
const login = (f) => f.auth.login('fixture@example.test', 'synthetic-password');
const lifecycle = (f) => f.store.lifecycle(config.providerUrl, 'fixture-user');
const deactivate = async (f, cookie) =>
  f.auth.deactivate(cookie, (await f.auth.account(cookie)).contextId);
const reactivate = async (f, cookie) =>
  f.auth.reactivate(cookie, (await f.auth.account(cookie)).contextId);
const recovery = async (f) => {
  const flow = await f.auth.begin('recover', 'fixture@example.test');
  const decoded = f.decode(f.store.rows.get(digest(flow.id)));
  const code = f.provider.issue(decoded);
  return f.auth.callback(flow.id, code, decoded.state);
};

test('deactivation invalidates every same-identity session while preserving unrelated identities', async () =>
  setup(async (f) => {
    const first = await login(f),
      second = await login(f),
      reset = await recovery(f);
    const originalLogin = f.provider.login;
    f.provider.login = async () =>
      f.provider.mint('other@example.test', 'other-user');
    const unrelated = await f.auth.login(
      'other@example.test',
      'synthetic-password',
    );
    f.provider.login = originalLogin;
    const priorContext = await f.auth.account(first);
    await f.auth.deactivate(first, priorContext.contextId);
    const inactive = lifecycle(f);
    assert.ok(inactive.deactivatedAt instanceof Date);
    assert.match(inactive.generation, /^[1-9][0-9]*$/);
    for (const cookie of [first, second, reset.id]) {
      assert.equal(await f.store.read(digest(cookie)), null);
      await assert.rejects(f.auth.account(cookie), status(401));
    }
    await assert.rejects(f.auth.principal(second, true), status(401));
    assert.equal((await f.auth.account(unrelated)).email, 'other@example.test');
    await assert.rejects(
      f.auth.deactivate(first, priorContext.contextId),
      status(401),
    );
    assert.deepEqual(lifecycle(f), inactive);

    const restricted = await login(f),
      restrictedAccount = await f.auth.account(restricted);
    assert.equal(restrictedAccount.status, 'deactivated');
    assert.notEqual(restrictedAccount.contextId, priorContext.contextId);
    assert.equal(
      f.decode(await f.store.read(digest(restricted))).kind,
      'reactivation',
    );
    await assert.rejects(f.auth.principal(restricted, true), status(403));
    await assert.rejects(
      f.auth.deactivate(restricted, restrictedAccount.contextId),
      status(403),
    );
    const active = await f.auth.reactivate(
      restricted,
      restrictedAccount.contextId,
    );
    assert.notEqual(active, restricted);
    assert.equal(lifecycle(f).deactivatedAt, null);
    assert.ok(BigInt(lifecycle(f).generation) > BigInt(inactive.generation));
    assert.equal((await f.auth.account(active)).status, undefined);
    assert.deepEqual(await f.auth.principal(active), {
      issuer: config.providerUrl,
      subject: 'fixture-user',
      authGeneration: lifecycle(f).generation,
    });
    for (const cookie of [first, second, restricted])
      await assert.rejects(f.auth.account(cookie), status(401));
    assert.equal((await f.auth.account(unrelated)).email, 'other@example.test');
  }));

test('another account displayed context cannot confirm deactivation or reactivation of the current cookie', async () =>
  setup(async (f) => {
    const loginOther = async () => {
      const originalLogin = f.provider.login;
      f.provider.login = async () =>
        f.provider.mint('other@example.test', 'other-user');
      try {
        return await f.auth.login('other@example.test', 'synthetic-password');
      } finally {
        f.provider.login = originalLogin;
      }
    };
    const first = await login(f),
      second = await loginOther();
    const firstAccount = await f.auth.account(first),
      secondAccount = await f.auth.account(second);
    const secondState = f.store.lifecycle(config.providerUrl, 'other-user');
    await assert.rejects(
      f.auth.deactivate(second, firstAccount.contextId),
      status(403),
    );
    assert.deepEqual(await f.auth.account(second), secondAccount);
    assert.deepEqual(
      f.store.lifecycle(config.providerUrl, 'other-user'),
      secondState,
    );
    assert.equal((await f.auth.principal(second)).subject, 'other-user');
    await f.auth.deactivate(first, firstAccount.contextId);
    await f.auth.deactivate(second, secondAccount.contextId);
    const firstRestricted = await login(f),
      secondRestricted = await loginOther();
    const firstRestrictedAccount = await f.auth.account(firstRestricted),
      secondRestrictedAccount = await f.auth.account(secondRestricted);
    const inactiveSecond = f.store.lifecycle(config.providerUrl, 'other-user');
    await assert.rejects(
      f.auth.reactivate(secondRestricted, firstRestrictedAccount.contextId),
      status(403),
    );
    assert.deepEqual(
      await f.auth.account(secondRestricted),
      secondRestrictedAccount,
    );
    assert.deepEqual(
      f.store.lifecycle(config.providerUrl, 'other-user'),
      inactiveSecond,
    );
    assert.equal(secondRestrictedAccount.status, 'deactivated');
    await assert.rejects(f.auth.principal(secondRestricted), status(403));
    const activated = await f.auth.reactivate(
      secondRestricted,
      secondRestrictedAccount.contextId,
    );
    assert.equal((await f.auth.principal(activated)).subject, 'other-user');
    assert.equal((await f.auth.account(firstRestricted)).status, 'deactivated');
  }));

for (const transition of ['deactivation', 'reactivation']) {
  test(`a password login started before ${transition} cannot issue a session afterwards`, async () =>
    setup(async (f) => {
      const current = await login(f),
        entered = deferred(),
        release = deferred();
      const currentContext = (await f.auth.account(current)).contextId;
      const originalLogin = f.provider.login;
      f.provider.login = async (...args) => {
        const session = await originalLogin.apply(f.provider, args);
        entered.resolve();
        await release.promise;
        return session;
      };
      const pending = login(f).then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
      try {
        await within(entered.promise);
        f.provider.login = originalLogin;
        await f.auth.deactivate(current, currentContext);
        if (transition === 'reactivation') await reactivate(f, await login(f));
        const beforeRows = globalThis.structuredClone(f.store.rows);
        release.resolve();
        const result = await within(pending);
        assert.equal(Object.hasOwn(result, 'value'), false);
        assert.ok(status(401)(result.error));
        assert.deepEqual(f.store.rows, beforeRows);
      } finally {
        f.provider.login = originalLogin;
        release.resolve();
        await pending;
      }
    }));

  test(`a PKCE completion started before ${transition} is consumed without issuing stale authority`, async () =>
    setup(async (f) => {
      const current = await login(f),
        flow = await f.auth.begin('google');
      const currentContext = (await f.auth.account(current)).contextId;
      const decoded = f.decode(f.store.rows.get(digest(flow.id))),
        code = f.provider.issue(decoded);
      const entered = deferred(),
        release = deferred(),
        originalExchange = f.provider.exchange;
      f.provider.exchange = async (...args) => {
        const session = await originalExchange.apply(f.provider, args);
        entered.resolve();
        await release.promise;
        return session;
      };
      const pending = f.auth.callback(flow.id, code, decoded.state).then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
      try {
        await within(entered.promise);
        await f.auth.deactivate(current, currentContext);
        if (transition === 'reactivation') await reactivate(f, await login(f));
        const beforeRows = globalThis.structuredClone(f.store.rows);
        release.resolve();
        const result = await within(pending);
        assert.equal(Object.hasOwn(result, 'value'), false);
        assert.ok(status(401)(result.error));
        assert.equal(await f.store.read(digest(flow.id)), null);
        assert.deepEqual(f.store.rows, beforeRows);
        await assert.rejects(
          f.auth.callback(flow.id, code, decoded.state),
          status(401),
        );
      } finally {
        f.provider.exchange = originalExchange;
        release.resolve();
        await pending;
      }
    }));
}

test('password recovery cannot reactivate and reset revokes sessions without clearing deactivation', async () =>
  setup(async (f) => {
    await deactivate(f, await login(f));
    const reset = await recovery(f);
    assert.equal(reset.recovery, true);
    await assert.rejects(
      f.auth.reactivate(reset.id, 'r'.repeat(43)),
      status(403),
    );
    await assert.rejects(f.auth.principal(reset.id), status(403));
    const inactive = lifecycle(f),
      restricted = await login(f);
    await f.auth.reset(reset.id, 'synthetic-new-password');
    assert.equal(f.provider.passwordCalls, 1);
    assert.equal(
      lifecycle(f).deactivatedAt.getTime(),
      inactive.deactivatedAt.getTime(),
    );
    assert.ok(BigInt(lifecycle(f).generation) > BigInt(inactive.generation));
    for (const cookie of [reset.id, restricted])
      assert.equal(await f.store.read(digest(cookie)), null);
    await assert.rejects(
      f.auth.reset(reset.id, 'synthetic-replayed-password'),
      status(401),
    );
    assert.equal(f.provider.passwordCalls, 1);
    const fresh = await login(f);
    assert.equal((await f.auth.account(fresh)).status, 'deactivated');
    await assert.rejects(f.auth.principal(fresh), status(403));
  }));

test('a failed lifecycle transaction rolls back session removal and deactivation state', async () =>
  setup(async (f) => {
    const first = await login(f),
      second = await login(f),
      state = lifecycle(f);
    const rows = globalThis.structuredClone(f.store.rows);
    const failure = Error('Synthetic lifecycle audit failure');
    await assert.rejects(
      f.store.identity(
        config.providerUrl,
        'fixture-user',
        async (_state, tx) => {
          await tx.transition('deactivated');
          assert.equal(await tx.read(digest(first)), null);
          assert.equal(await tx.read(digest(second)), null);
          throw failure;
        },
      ),
      (error) => error === failure,
    );
    assert.deepEqual(lifecycle(f), state);
    assert.deepEqual(f.store.rows, rows);
    assert.equal((await f.auth.account(first)).status, undefined);
    assert.equal((await f.auth.account(second)).status, undefined);
    await deactivate(f, first);
    assert.ok(lifecycle(f).deactivatedAt instanceof Date);
  }));

test('session insertion is create-only and takeUser returns the latest bound row while advancing its epoch', async () =>
  setup(async (f) => {
    const session = await login(f),
      row = await f.store.read(digest(session));
    await assert.rejects(
      f.store.insert({ ...row, payload: 'synthetic-replacement' }),
      (error) => error.code === '23505',
    );
    assert.deepEqual(await f.store.read(digest(session)), row);
    const differentIssuer = {
      ...row,
      idHash: digest('synthetic-different-issuer'),
      issuer: 'https://other.fixture.test',
    };
    await f.store.identity(
      differentIssuer.issuer,
      differentIssuer.userId,
      async (_state, tx) => tx.put(differentIssuer),
    );
    const taken = await f.store.takeUser(row.idHash);
    assert.deepEqual(taken, row);
    assert.equal(await f.store.read(row.idHash), null);
    assert.deepEqual(
      await f.store.read(differentIssuer.idHash),
      differentIssuer,
    );
    assert.ok(BigInt(lifecycle(f).generation) > BigInt(row.generation));
    assert.equal(await f.store.takeUser(row.idHash), null);
  }));

test('reactivation uses the latest refresh token when another request refreshes before its exclusive transition', async () =>
  setup(async (f) => {
    await deactivate(f, await login(f));
    const restricted = await login(f),
      originalIdentity = f.store.identity;
    const contextId = (await f.auth.account(restricted)).contextId;
    const before = f.decode(await f.store.read(digest(restricted))).provider
      .refresh_token;
    let interleaved = false,
      latestToken;
    f.store.identity = async (...args) => {
      if (!interleaved) {
        interleaved = true;
        assert.equal((await f.auth.account(restricted)).status, 'deactivated');
        latestToken = f.decode(await f.store.read(digest(restricted))).provider
          .refresh_token;
      }
      return originalIdentity.apply(f.store, args);
    };
    let active;
    try {
      active = await f.auth.reactivate(restricted, contextId);
    } finally {
      f.store.identity = originalIdentity;
    }
    assert.equal(interleaved, true);
    assert.notEqual(latestToken, before);
    assert.equal(
      f.decode(await f.store.read(digest(active))).provider.refresh_token,
      latestToken,
    );
    assert.equal((await f.auth.account(active)).status, undefined);
    await assert.rejects(f.auth.account(restricted), status(401));
  }));

test('HTTP self-deactivation requires confirmation and CSRF, then fresh restricted login explicitly reactivates with a rotated cookie', async () => {
  const f = fixture();
  const { app } = await createApplication({
    auth: f.auth,
    docs: false,
    log: () => {},
  });
  const jar = new Map();
  try {
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const call = async (path, body, extra = {}) => {
      const headers = Object.fromEntries(
        Object.entries({
          Cookie: [...jar].map(([key, value]) => `${key}=${value}`).join('; '),
          ...(body === undefined
            ? {}
            : {
                'Content-Type': 'application/json',
                Origin: config.origin,
                'X-CSRF-Token': jar.get('fmv_csrf') ?? '',
              }),
          ...extra,
        }).filter(([, value]) => value !== undefined),
      );
      const response = await globalThis.fetch(`${base}/api/auth/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        redirect: 'manual',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      for (const header of response.headers.getSetCookie()) {
        const pair = header.split(';')[0],
          split = pair.indexOf('=');
        const key = pair.slice(0, split),
          value = pair.slice(split + 1);
        if (value) jar.set(key, value);
        else jar.delete(key);
      }
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return response;
    };
    assert.equal((await call('bootstrap')).status, 200);
    assert.ok(jar.get('fmv_csrf'));
    assert.equal(
      (await call('deactivate', { confirmed: true, contextId: 'c'.repeat(43) }))
        .status,
      401,
    );
    assert.equal(
      (
        await call('login', {
          email: 'fixture@example.test',
          password: 'synthetic-password',
        })
      ).status,
      200,
    );
    const oldCookie = jar.get('fmv_session');
    assert.ok(oldCookie);
    const displayedContext = (await (await call('account')).json()).contextId;
    const confirmation = { confirmed: true, contextId: displayedContext };
    for (const body of [
      {},
      { confirmed: false, contextId: displayedContext },
      { confirmed: true },
      { ...confirmation, subject: 'other-user' },
    ]) {
      assert.equal((await call('deactivate', body)).status, 400);
      assert.equal(lifecycle(f).deactivatedAt, null);
    }
    for (const headers of [
      { 'X-CSRF-Token': undefined },
      { Origin: 'https://unapproved.example.test' },
    ]) {
      assert.equal(
        (await call('deactivate', confirmation, headers)).status,
        403,
      );
      assert.equal(lifecycle(f).deactivatedAt, null);
    }
    const deactivated = await call('deactivate', confirmation);
    assert.equal(deactivated.status, 200);
    assert.deepEqual(await deactivated.json(), { ok: true });
    assert.ok(
      deactivated.headers
        .getSetCookie()
        .some((cookie) => cookie.startsWith('fmv_session=;')),
    );
    assert.equal(jar.has('fmv_session'), false);
    assert.equal(
      (await call('account', undefined, { Cookie: `fmv_session=${oldCookie}` }))
        .status,
      401,
    );
    assert.equal(
      (
        await call('login', {
          email: 'fixture@example.test',
          password: 'synthetic-password',
        })
      ).status,
      200,
    );
    const restrictedCookie = jar.get('fmv_session');
    assert.ok(restrictedCookie && restrictedCookie !== oldCookie);
    const account = await call('account');
    assert.equal(account.status, 200);
    const inactiveAccount = await account.json();
    assert.equal(inactiveAccount.status, 'deactivated');
    assert.equal((await call('person')).status, 403);
    assert.equal(
      (
        await call('reactivate', {
          confirmed: false,
          contextId: inactiveAccount.contextId,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await call(
          'reactivate',
          { confirmed: true, contextId: inactiveAccount.contextId },
          { 'X-CSRF-Token': undefined },
        )
      ).status,
      403,
    );
    const activated = await call('reactivate', {
      confirmed: true,
      contextId: inactiveAccount.contextId,
    });
    assert.equal(activated.status, 200);
    assert.deepEqual(await activated.json(), { ok: true });
    assert.ok(
      activated.headers
        .getSetCookie()
        .some(
          (cookie) =>
            cookie.startsWith('fmv_session=') && cookie.includes('HttpOnly'),
        ),
    );
    const nextCookie = jar.get('fmv_session');
    assert.ok(
      nextCookie && nextCookie !== restrictedCookie && nextCookie !== oldCookie,
    );
    const activeAccount = await (await call('account')).json();
    assert.equal(activeAccount.status, undefined);
    assert.notEqual(activeAccount.contextId, inactiveAccount.contextId);
    assert.equal(
      (
        await call('account', undefined, {
          Cookie: `fmv_session=${restrictedCookie}`,
        })
      ).status,
      401,
    );
  } finally {
    await app.close();
  }
});
