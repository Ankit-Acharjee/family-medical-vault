import process from 'node:process';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { accessSteps } from '../e2e/access-policy.mjs';
import { uploadJournalEntry } from '../e2e/private-journal.mjs';
import {
  editAccessSteps,
  exactEditExportScope,
  editedFixtureTitle,
  validateEditAccessResult,
} from '../e2e/edit-access-policy.mjs';

const documentId = '00000000-0000-4000-8000-000000000001';

test('edit/export sequence preserves the view-only journey except the authorized action step', () => {
  assert.deepEqual(
    editAccessSteps,
    accessSteps.map((step) => (step === 'view_only' ? 'edit_export' : step)),
  );
});

test('edit/export grant requires three distinct exact rights on the exact document', () => {
  const row = {
    actions: ['view', 'edit', 'export'],
    scope: { kind: 'document', documentId },
  };
  assert.equal(exactEditExportScope(row, documentId), true);
  assert.equal(
    exactEditExportScope(
      { ...row, actions: ['export', 'view', 'edit'] },
      documentId,
    ),
    true,
  );
  for (const invalid of [
    null,
    {},
    { ...row, actions: ['view', 'edit'] },
    { ...row, actions: ['view', 'export'] },
    { ...row, actions: ['edit', 'export'] },
    { ...row, actions: ['view', 'edit', 'export', 'upload'] },
    { ...row, actions: ['view', 'edit', 'manage'] },
    { ...row, actions: ['view', 'view', 'export'] },
    { ...row, actions: ['view', 'edit', 'edit'] },
    { ...row, actions: ['view', 'edit', 'EXPORT'] },
    { ...row, actions: null },
    { ...row, scope: { kind: 'patient' } },
    { ...row, scope: { kind: 'category', categoryId: documentId } },
    { ...row, scope: { kind: 'document', documentId: 'other' } },
    { ...row, scope: null },
  ])
    assert.equal(exactEditExportScope(invalid, documentId), false);
});

test('edited fixture title is deterministic, distinct and remains an exact generated PDF name', () => {
  for (const first of ['0', '1', 'a', 'f']) {
    const name = `FMV_E2E_${first}${'b'.repeat(31)}.pdf`;
    const edited = editedFixtureTitle(name);
    assert.match(edited, /^FMV_E2E_[a-f0-9]{32}\.pdf$/);
    assert.notEqual(edited, name);
    assert.equal(editedFixtureTitle(name), edited);
    assert.equal(
      edited,
      `FMV_E2E_${first === '0' ? '1' : '0'}${'b'.repeat(31)}.pdf`,
    );
  }
  for (const invalid of [
    null,
    undefined,
    '',
    'other.pdf',
    `FMV_E2E_${'A'.repeat(32)}.pdf`,
    `FMV_E2E_${'a'.repeat(31)}.pdf`,
    `FMV_E2E_${'a'.repeat(33)}.pdf`,
    `FMV_E2E_${'a'.repeat(32)}.png`,
    `../FMV_E2E_${'a'.repeat(32)}.pdf`,
    `FMV_E2E_${'a'.repeat(32)}.pdf.extra`,
  ])
    assert.throws(() => editedFixtureTitle(invalid));
});

test('edit/export acceptance needs complete ordered evidence, integrity and revoked access', () => {
  const result = {
    completedSteps: [...editAccessSteps],
    cleanupRequired: false,
    leftInTrash: true,
    grantRevoked: true,
    delegateSessionClosed: true,
    titleEdited: true,
    originalIntegrityVerified: true,
  };
  assert.equal(validateEditAccessResult(result, editAccessSteps), true);
  for (const change of [
    { cleanupRequired: true },
    { leftInTrash: false },
    { grantRevoked: false },
    { delegateSessionClosed: false },
    { titleEdited: false },
    { originalIntegrityVerified: false },
    { completedSteps: [...editAccessSteps].reverse() },
    { completedSteps: editAccessSteps.slice(1) },
    { completedSteps: [...accessSteps] },
  ])
    assert.equal(
      validateEditAccessResult({ ...result, ...change }, editAccessSteps),
      false,
    );
  for (const key of [
    'titleEdited',
    'originalIntegrityVerified',
    'delegateSessionClosed',
  ]) {
    const incomplete = { ...result };
    delete incomplete[key];
    assert.equal(validateEditAccessResult(incomplete, editAccessSteps), false);
  }
  assert.equal(
    validateEditAccessResult(result, editAccessSteps.slice(1)),
    false,
  );
  assert.equal(
    validateEditAccessResult(result, [...editAccessSteps].reverse()),
    false,
  );
  assert.equal(validateEditAccessResult(null, editAccessSteps), false);
});

const cli = (script, args) =>
  spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
    timeout: 5000,
  });

// Never spawn a confirmed-write invocation here: a gate regression would start a live run.
test('live access/edit CLIs refuse arguments explicitly before private reads', () => {
  for (const script of [
    'infra/scripts/live-edit-e2e.mjs',
    'infra/scripts/live-access-e2e.mjs',
  ]) {
    for (const [args, message] of [
      [['--run'], /^Live writes require --run --confirm-development-writes/],
      [['--run', '--create-test-profile'], /^Live writes require --run/],
      [['--init'], /^Invalid live-test arguments\.\n$/],
      [['--confirm-development-writes'], /^Invalid live-test arguments\.\n$/],
      [['--check', '--run'], /^Invalid live-test arguments\.\n$/],
    ]) {
      const result = cli(script, args);
      assert.equal(result.status, 1);
      assert.equal(result.stderr, '');
      assert.match(result.stdout, message);
      // Private-file, journal and runtime failures use different, generic messages.
      assert.doesNotMatch(
        result.stdout,
        /unavailable|requires review|Development configuration|hostedWrites/,
      );
    }
  }
});

test('live CLI help is variant-specific and reads nothing private', () => {
  const edit = cli('infra/scripts/live-edit-e2e.mjs', ['--help']);
  assert.equal(edit.status, 0);
  assert.match(edit.stdout, /Edit\/Export invitation test/);
  assert.doesNotMatch(edit.stdout, /View-only/);
  const view = cli('infra/scripts/live-access-e2e.mjs', ['--help']);
  assert.equal(view.status, 0);
  assert.match(view.stdout, /View-only invitation test/);
});

test('upload journal entry keeps only bounded reconciliation fields', () => {
  const body = {
    title: `FMV_E2E_${'a'.repeat(32)}.pdf`,
    mimeType: 'application/pdf',
    bytes: 10,
    sha256: 'f'.repeat(64),
    idempotencyKey: 'key-1',
    token: 'must-not-persist',
    nested: { secret: true },
  };
  const entry = uploadJournalEntry(body);
  assert.deepEqual(entry, {
    title: body.title,
    mimeType: body.mimeType,
    bytes: body.bytes,
    sha256: body.sha256,
    idempotencyKey: 'key-1',
  });
  assert.doesNotMatch(JSON.stringify(entry), /must-not-persist|secret/);
  for (const idempotencyKey of [undefined, '', 1, 'x'.repeat(257)])
    assert.throws(() => uploadJournalEntry({ ...body, idempotencyKey }), {
      message: 'LIVE_PRIVATE_JOURNAL',
    });
  assert.throws(() => uploadJournalEntry(null), {
    message: 'LIVE_PRIVATE_JOURNAL',
  });
});
