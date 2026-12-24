import process from 'node:process';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accessSteps,
  validateDelegate,
  validateAccessResult,
  exactViewScope,
  accessBaseline,
} from '../e2e/access-policy.mjs';

test('delegate settings reject same identity, extra fields and missing private credentials', () => {
  const values = {
    FMV_E2E_DELEGATE_EMAIL: 'delegate@example.invalid',
    FMV_E2E_DELEGATE_PASSWORD: 'synthetic-password',
  };
  assert.equal(
    validateDelegate(values, 'owner@example.invalid').email,
    values.FMV_E2E_DELEGATE_EMAIL,
  );
  for (const invalid of [
    {},
    { ...values, extra: 'private-marker' },
    { ...values, FMV_E2E_DELEGATE_PASSWORD: '' },
  ])
    assert.throws(() => validateDelegate(invalid, 'owner@example.invalid'));
  assert.throws(() => validateDelegate(values, 'DELEGATE@example.invalid'), {
    message: 'ACCESS_DISTINCT_ACCOUNTS',
  });
});
test('exact view scope excludes extra actions, wrong resource and broad patient rights', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const row = {
    actions: ['view'],
    scope: { kind: 'document', documentId: id },
  };
  assert.equal(exactViewScope(row, id), true);
  for (const invalid of [
    { ...row, actions: ['view', 'export'] },
    { ...row, scope: { kind: 'patient' } },
    { ...row, scope: { kind: 'document', documentId: 'other' } },
    { ...row, actions: [] },
  ])
    assert.equal(exactViewScope(invalid, id), false);
});
test('access acceptance cannot pass without exact ordered evidence, cleanup and both-session closure', () => {
  const result = {
    completedSteps: [...accessSteps],
    cleanupRequired: false,
    leftInTrash: true,
    grantRevoked: true,
    delegateSessionClosed: true,
  };
  assert.equal(validateAccessResult(result, accessSteps), true);
  for (const changes of [
    { grantRevoked: false },
    { leftInTrash: false },
    { delegateSessionClosed: false },
    { cleanupRequired: true },
    { completedSteps: [...accessSteps].reverse() },
  ])
    assert.equal(
      validateAccessResult({ ...result, ...changes }, accessSteps),
      false,
    );
  assert.equal(validateAccessResult(result, accessSteps.slice(1)), false);
});
test('UI driver rejects wrong origin or reused identity before any page action', async () => {
  const { runAccessJourney } =
    await import('../../apps/web/e2e-live/access-journey.mjs');
  let actions = 0;
  const page = {
    goto: async () => {
      actions++;
    },
  };
  await assert.rejects(
    runAccessJourney({
      ownerPage: page,
      delegatePage: page,
      baseURL: 'https://example.invalid',
      fixture: {},
      ownerPersonId: 'same',
      delegatePersonId: 'same',
    }),
    { message: 'LIVE_STEP_upload' },
  );
  assert.equal(actions, 0);
});

test('live access CLI requires write confirmation before configuration or network', () => {
  const result = spawnSync(
    process.execPath,
    ['infra/scripts/live-access-e2e.mjs', '--run'],
    { encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 5000 },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.match(
    result.stdout,
    /^Live writes require --run --confirm-development-writes/,
  );
});

test('UI errors cannot expose an invitation or raw browser failure', async () => {
  const { runAccessJourney } =
    await import('../../apps/web/e2e-live/access-journey.mjs');
  const page = {
    goto: async () => {
      throw Error('private-capability-marker');
    },
  };
  await assert.rejects(
    runAccessJourney({
      ownerPage: page,
      delegatePage: page,
      baseURL: 'http://localhost:5173',
      ownerPersonId: '00000000-0000-4000-8000-000000000001',
      delegatePersonId: '00000000-0000-4000-8000-000000000002',
      fixture: {
        name: 'FMV_E2E_' + 'a'.repeat(32) + '.pdf',
        mimeType: 'application/pdf',
      },
    }),
    (e) =>
      e.message === 'LIVE_STEP_upload' &&
      e.cleanupRequired === true &&
      !JSON.stringify(e).includes('private-capability-marker') &&
      e.cause === undefined,
  );
});

test('inactive ACL audit history is retained while any preexisting live authority blocks the run', () => {
  const now = Date.parse('2026-12-08T00:00:00Z');
  const value = {
    grants: [
      { id: 'old-grant', revokedAt: '2026-12-07T00:00:00Z', expiresAt: null },
    ],
    invitations: [
      {
        id: 'old-invite',
        state: 'accepted',
        expiresAt: '2026-12-09T00:00:00Z',
      },
    ],
  };
  assert.deepEqual(accessBaseline(value, now), {
    grantIds: ['old-grant'],
    invitationIds: ['old-invite'],
  });
  assert.equal(value.grants.length, 1);
  assert.throws(() =>
    accessBaseline(
      { ...value, grants: [{ ...value.grants[0], revokedAt: null }] },
      now,
    ),
  );
  assert.throws(() =>
    accessBaseline(
      {
        ...value,
        invitations: [{ ...value.invitations[0], state: 'claimed' }],
      },
      now,
    ),
  );
  assert.throws(() =>
    accessBaseline(
      {
        ...value,
        invitations: [{ ...value.invitations[0], expiresAt: 'invalid' }],
      },
      now,
    ),
  );
});
