import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { EmergencyQrService } from '../dist/emergency/emergency-qr.service.js';
import { documentSetup } from './support/document-fixture.mjs';
const token = 'q'.repeat(43);
test('QR owner endpoints require session and CSRF; recipient uses only an opaque body capability', async () =>
  documentSetup(async (f) => {
    const qr = f.app.get(EmergencyQrService),
      calls = [];
    for (const name of ['preview', 'create', 'list', 'revoke'])
      qr[name] = async (...args) => {
        calls.push({ name, args });
        return { synthetic: true };
      };
    qr.inspect = async (value) => {
      calls.push({ name: 'inspect', args: [value] });
      return {
        fields: { contactPhone: 'Synthetic phone' },
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        provenance: 'owner-reported',
      };
    };
    const base = f.path('emergency-profile/shares');
    assert.equal((await f.request('GET', base)).status, 401);
    const session = await f.login();
    assert.equal((await f.request('GET', base, session)).status, 200);
    for (const path of [
      base,
      base + '/preview',
      base + '/' + randomUUID() + '/revoke',
    ]) {
      assert.equal(
        (
          await f.request(
            'POST',
            path,
            session,
            {},
            { 'X-CSRF-Token': undefined },
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await f.request(
            'POST',
            path,
            session,
            {},
            { Origin: 'https://hostile.example.test' },
          )
        ).status,
        403,
      );
    }
    assert.equal(calls.length, 1);
    assert.equal((await f.request('POST', base, session, {})).status, 200);
    assert.equal(
      (await f.request('POST', base + '/preview', session, {})).status,
      200,
    );
    assert.equal(
      (
        await f.request(
          'POST',
          base + '/' + randomUUID() + '/revoke',
          session,
          { token },
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await f.request(
          'POST',
          base + '/' + randomUUID() + '/revoke',
          session,
          {},
        )
      ).status,
      200,
    );
    for (const body of [
      {},
      { token: 'bad' },
      { token, note: 'not allowed' },
      { token, patientId: randomUUID() },
    ])
      assert.equal(
        (await f.request('POST', '/api/sharing/emergency', undefined, body))
          .status,
        400,
      );
    const response = await f.request(
      'POST',
      '/api/sharing/emergency',
      undefined,
      { token },
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.deepEqual(calls.at(-1), { name: 'inspect', args: [token] });
    assert.equal(
      (
        await f.request(
          'POST',
          '/api/sharing/emergency',
          undefined,
          { token },
          { 'X-CSRF-Token': undefined },
        )
      ).status,
      403,
    );
    assert.equal(
      (await f.request('GET', '/api/sharing/emergency?token=' + token)).status,
      404,
    );
    assert.equal(JSON.stringify(f.logs).includes(token), false);
  }));
test('QR recipient failures disclose no fields, token or infrastructure details', async () =>
  documentSetup(async (f) => {
    const qr = f.app.get(EmergencyQrService);
    qr.inspect = async () => {
      throw new NotFoundException();
    };
    let r = await f.request('POST', '/api/sharing/emergency', undefined, {
      token,
    });
    assert.equal(r.status, 404);
    qr.inspect = async () => {
      throw Error('synthetic private contact and infrastructure details');
    };
    r = await f.request('POST', '/api/sharing/emergency', undefined, { token });
    assert.equal(r.status, 500);
    const text = await r.text();
    assert.equal(/synthetic|contact|infrastructure|qqqqq/.test(text), false);
    assert.equal(JSON.stringify(f.logs).includes('synthetic private'), false);
  }));

const fakeDb = (failCapture) => {
  const log = [];
  let tx = 0;
  const client = {
    $queryRaw: async (strings) => {
      const sql = strings.join('?');
      log.push([tx, sql]);
      return sql.includes('FROM fmv.emergency_publications')
        ? [{ revokedAt: null }]
        : [];
    },
    $executeRaw: async (strings) => {
      const sql = strings.join('?');
      log.push([tx, sql]);
      if (failCapture && sql.includes('capture_emergency_qr_revocation'))
        throw Error('synthetic capture failure');
      return 1;
    },
  };
  return {
    log,
    db: {
      $transaction: async (work) => {
        tx++;
        return work(client);
      },
    },
  };
};
test('QR revoke captures restore evidence after the denial commits and swallows capture failure', async () => {
  for (const failCapture of [false, true]) {
    const service = new EmergencyQrService(null),
      fake = fakeDb(failCapture),
      patient = randomUUID(),
      id = randomUUID();
    service.db = fake.db;
    service.owner = async () => randomUUID();
    assert.deepEqual(await service.revoke({}, patient, id), {
      revoked: true,
      protection: 'pending',
    });
    const update = fake.log.find(([, sql]) =>
        sql.startsWith('UPDATE fmv.emergency_publications'),
      ),
      capture = fake.log.find(([, sql]) =>
        sql.includes('capture_emergency_qr_revocation'),
      );
    assert.ok(update && capture);
    assert.ok(capture[0] > update[0], 'capture runs in a later transaction');
  }
});
