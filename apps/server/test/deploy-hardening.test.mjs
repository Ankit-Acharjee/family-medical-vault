import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServiceUnavailableException } from '@nestjs/common';
import { createApplication } from '../dist/application.js';
import { errorKind } from '../dist/common/error-kind.js';
import {
  InvalidTrustProxyError,
  trustProxySetting,
} from '../dist/common/trust-proxy.js';
import { fixture } from './support/auth-fixture.mjs';

async function serve(options, run) {
  const f = fixture();
  const events = [];
  const keys = [];
  const limit = f.auth.limit.bind(f.auth);
  f.auth.limit = async (kind, key, ...rest) => {
    if (kind.startsWith('ip:')) keys.push(key);
    if (f.limitFailure) throw f.limitFailure;
    return limit(kind, key, ...rest);
  };
  const { app } = await createApplication({
    auth: f.auth,
    docs: false,
    log: (event) => events.push(event),
    ...options,
  });
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  const get = (path, headers = {}) =>
    globalThis.fetch(`${base}${path}`, { headers });
  try {
    await run({ f, events, keys, get });
  } finally {
    await app.close();
  }
}

test('TRUST_PROXY accepts hop counts, keywords and CIDRs, and rejects anything else', () => {
  assert.equal(trustProxySetting(undefined), undefined);
  assert.equal(trustProxySetting(' '), undefined);
  assert.equal(trustProxySetting('1'), 1);
  assert.deepEqual(trustProxySetting('loopback'), ['loopback']);
  assert.deepEqual(trustProxySetting('10.0.0.0/8, ::1, 172.17.0.1'), [
    '10.0.0.0/8',
    '::1',
    '172.17.0.1',
  ]);
  for (const bad of [
    'true',
    '4',
    '*',
    '10.0.0.0/33',
    '::/129',
    '1.2.3.4/8/1',
    'example.com',
    '10.0.0.1,',
  ])
    assert.throws(() => trustProxySetting(bad), InvalidTrustProxyError);
  assert.throws(
    () => trustProxySetting(undefined, true),
    InvalidTrustProxyError,
  );
  assert.throws(() => trustProxySetting(' ', true), InvalidTrustProxyError);
  assert.equal(trustProxySetting('0', true), 0);
  assert.equal(
    errorKind(new InvalidTrustProxyError('x')),
    'InvalidTrustProxyError',
  );
});

test('an invalid TRUST_PROXY fails application startup', async () => {
  await assert.rejects(
    createApplication({ docs: false, trustProxy: 'everything' }),
    /Invalid TRUST_PROXY/,
  );
});

test('without TRUST_PROXY, forwarded addresses never change the rate-limit key', async () =>
  serve({ trustProxy: '' }, async ({ keys, get }) => {
    await (
      await get('/api/auth/account', { 'X-Forwarded-For': '192.0.2.1' })
    ).text();
    await (
      await get('/api/auth/account', { 'X-Forwarded-For': '192.0.2.2' })
    ).text();
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1]);
    assert.ok(!keys[0].includes('192.0.2.'));
  }));

test('one trusted hop keys limits on the forwarded client and ignores spoofed extra hops', async () =>
  serve({ trustProxy: '1' }, async ({ keys, get }) => {
    for (const forwarded of [
      '192.0.2.1',
      '192.0.2.2',
      '198.51.100.9, 192.0.2.1',
    ])
      await (
        await get('/api/auth/account', { 'X-Forwarded-For': forwarded })
      ).text();
    assert.deepEqual(
      keys.map((key) => key.replace(/^::ffff:/, '')),
      ['192.0.2.1', '192.0.2.2', '192.0.2.1'],
    );
  }));

test('server errors log a value-free errorKind; client errors do not', async () =>
  serve({}, async ({ f, events, get }) => {
    const secret = 'synthetic-private-failure-detail';
    f.limitFailure = Object.assign(new Error(secret), { code: 'P2028' });
    const failed = await get('/api/auth/account');
    assert.equal(failed.status, 500);
    assert.ok(!(await failed.text()).includes(secret));
    f.limitFailure = Object.assign(new Error(secret), { code: 'ECONNRESET' });
    await (await get('/api/auth/account')).text();
    f.limitFailure = new ServiceUnavailableException(secret, {
      cause: new TypeError(secret),
    });
    await (await get('/api/auth/account')).text();
    f.limitFailure = null;
    const anonymous = await get('/api/auth/account');
    assert.equal(anonymous.status, 401);
    await anonymous.text();
    assert.deepEqual(
      events.map((e) => e.errorKind ?? null),
      [
        'prisma:P2028',
        'code:ECONNRESET',
        'ServiceUnavailableException<TypeError',
        null,
      ],
    );
    assert.ok(!JSON.stringify(events).includes(secret));
  }));

test('errorKind never echoes messages or unsafe names', () => {
  assert.equal(errorKind(new RangeError('x')), 'RangeError');
  assert.equal(errorKind({ code: 'p2028; DROP' }), 'Object');
  assert.equal(errorKind(null), 'Error');
  assert.equal(errorKind('raw string'), 'String');
  assert.equal(errorKind({ code: '57P01' }), 'sqlstate:57P01');
  assert.equal(errorKind({ code: '08006' }), 'sqlstate:08006');
  assert.equal(errorKind({ errorCode: 'P1001' }), 'prisma:P1001');
  assert.equal(errorKind({ code: 'ECONNRESET' }), 'code:ECONNRESET');
  class Bad extends Error {}
  Object.defineProperty(Bad, 'name', { value: 'bad name <script>' });
  assert.equal(errorKind(new Bad()), 'Error');
});

test('API responses carry baseline security headers', async () =>
  serve({}, async ({ get }) => {
    const response = await get('/health');
    await response.text();
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(
      response.headers.get('cross-origin-resource-policy'),
      'same-origin',
    );
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }));
