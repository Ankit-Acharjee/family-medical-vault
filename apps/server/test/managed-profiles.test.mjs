import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import {
  isCreateManagedProfile,
  normalizedManagedName,
  isManagedProfileMatchInput,
  isManagedProfileMatches,
} from '@fmv/contracts';
import { ManagedProfilesService } from '../dist/identity/managed-profiles.service.js';
import { documentSetup } from './support/document-fixture.mjs';
test('managed creation requires explicit bounded identity and caregiver confirmation', () => {
  const b = {
    requestId: randomUUID(),
    displayName: 'SYNTHETIC person',
    confirmed: true,
  };
  assert.ok(isCreateManagedProfile(b));
  for (const patch of [
    { displayName: '' },
    { displayName: ' padded ' },
    { displayName: 'x'.repeat(101) },
    { displayName: 'new\nline' },
    { confirmed: false },
    { owner: true },
    { dob: '2020-01-01' },
  ])
    assert.equal(isCreateManagedProfile({ ...b, ...patch }), false);
});
test('managed creation requires current verified session and same-origin CSRF', async () =>
  documentSetup(async (f) => {
    const service = f.app.get(ManagedProfilesService),
      calls = [];
    service.create = async (...args) => {
      calls.push(args);
      return { synthetic: true };
    };
    const path = '/api/patients/managed',
      body = {
        requestId: randomUUID(),
        displayName: 'SYNTHETIC person',
        confirmed: true,
      };
    assert.equal((await f.request('POST', path, undefined, body)).status, 401);
    const session = await f.login();
    assert.equal(
      (
        await f.request('POST', path, session, body, {
          'X-CSRF-Token': undefined,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await f.request('POST', path, session, body, {
          Origin: 'https://other.example.test',
        })
      ).status,
      403,
    );
    assert.equal(calls.length, 0);
    assert.equal((await f.request('POST', path, session, body)).status, 200);
    assert.equal(calls.length, 1);
  }));

test('private match contracts are exact, bounded and never establish identity', () => {
  assert.equal(
    normalizedManagedName('  E\u0301XAMPLE   Name  '),
    'éxample name',
  );
  const input = { displayName: 'SYNTHETIC person' };
  assert.ok(isManagedProfileMatchInput(input));
  for (const patch of [
    { dob: '2020-01-01' },
    { patientId: randomUUID() },
    { displayName: ' padded ' },
  ])
    assert.equal(isManagedProfileMatchInput({ ...input, ...patch }), false);
  const candidate = { id: randomUUID(), displayName: input.displayName };
  const result = {
    ...input,
    candidates: [candidate],
    limited: false,
    reviewSha256: 'a'.repeat(64),
  };
  assert.ok(isManagedProfileMatches(result));
  for (const patch of [
    { candidates: new Array(1) },
    { candidates: [candidate, candidate] },
    { candidates: [{ ...candidate, note: 'private' }] },
    { candidates: [{ ...candidate, displayName: 'other' }] },
    { limited: true },
    { token: 'secret' },
    { reviewSha256: 'A'.repeat(64) },
  ])
    assert.equal(isManagedProfileMatches({ ...result, ...patch }), false);
  assert.ok(
    isCreateManagedProfile({
      requestId: randomUUID(),
      ...input,
      confirmed: true,
      duplicateReviewSha256: 'a'.repeat(64),
    }),
  );
  assert.equal(
    isCreateManagedProfile({
      requestId: randomUUID(),
      ...input,
      confirmed: true,
      duplicateReviewSha256: 'bad',
    }),
    false,
  );
});
test('private match preview uses session and CSRF boundaries without exposing query inputs', async () =>
  documentSetup(async (f) => {
    const service = f.app.get(ManagedProfilesService),
      calls = [];
    service.matches = async (...args) => {
      calls.push(args);
      return {
        displayName: 'SYNTHETIC',
        candidates: [],
        limited: false,
        reviewSha256: 'a'.repeat(64),
      };
    };
    const path = '/api/patients/managed/matches',
      body = { displayName: 'SYNTHETIC' };
    assert.equal((await f.request('POST', path, undefined, body)).status, 401);
    const session = await f.login();
    assert.equal(
      (
        await f.request('POST', path, session, body, {
          'X-CSRF-Token': undefined,
        })
      ).status,
      403,
    );
    assert.equal(calls.length, 0);
    const response = await f.request('POST', path, session, body);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(calls.length, 1);
    service.matches = async () => {
      throw Error('SYNTHETIC PRIVATE MATCH');
    };
    const failed = await f.request('POST', path, session, body);
    assert.equal(failed.status, 500);
    assert.ok(!(await failed.text()).includes('SYNTHETIC PRIVATE MATCH'));
  }));
