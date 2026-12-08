import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import {
  mkdtemp,
  readFile,
  rm,
  writeFile,
  symlink,
  chmod,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  textSteps,
  syntheticMarker,
  savedTextMatches,
  validateTextResult,
} from '../e2e/text-policy.mjs';
import { createPrivateJournal } from '../e2e/private-journal.mjs';
function snapshot() {
  return {
    context: { revision: 1, sourceSha256: 'a'.repeat(64) },
    snapshot: {
      revision: 1,
      sourceSha256: 'a'.repeat(64),
      method: 'pdf-text',
      engineVersion: 'pdfjs-6.5.438',
      unverified: true,
      partial: false,
      partialReason: null,
      downsized: false,
      pages: [{ page: 1, text: syntheticMarker }],
    },
  };
}
test('saved source must be exact, unverified, complete and contain the generated content marker', () => {
  assert.equal(savedTextMatches(snapshot(), 'a'.repeat(64)), true);
  for (const changes of [
    { unverified: false },
    { sourceSha256: 'b'.repeat(64) },
    { revision: 2 },
    { method: 'image-ocr' },
    { partial: true },
    { pages: [{ page: 1, text: 'not the source marker' }] },
  ])
    assert.equal(
      savedTextMatches(
        { ...snapshot(), snapshot: { ...snapshot().snapshot, ...changes } },
        'a'.repeat(64),
      ),
      false,
    );
  assert.equal(
    savedTextMatches(
      { ...snapshot(), context: { revision: 0, sourceSha256: 'a'.repeat(64) } },
      'a'.repeat(64),
    ),
    false,
  );
});
test('saved-text result needs exact steps, both-session cleanup, integrity and local-only processing', () => {
  const result = {
    completedSteps: [...textSteps],
    cleanupRequired: false,
    leftInTrash: true,
    savedTextVerified: true,
    contentSearchVerified: true,
    originalIntegrityVerified: true,
    delegateSessionClosed: true,
    localProcessingOnly: true,
  };
  assert.equal(validateTextResult(result, textSteps), true);
  for (const change of [
    { cleanupRequired: true },
    { leftInTrash: false },
    { originalIntegrityVerified: false },
    { savedTextVerified: false },
    { contentSearchVerified: false },
    { delegateSessionClosed: false },
    { localProcessingOnly: false },
    { completedSteps: [...textSteps].reverse() },
  ])
    assert.equal(
      validateTextResult({ ...result, ...change }, textSteps),
      false,
    );
});
test('a stale or completed private journal blocks replay and preserves previous evidence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fmv-text-journal-'));
  try {
    const path = join(dir, 'run.json'),
      journal = createPrivateJournal(path);
    journal.assertFresh();
    journal.write({ status: 'started' });
    assert.throws(() => journal.assertFresh());
    journal.write({ status: 'completed' });
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {
      status: 'completed',
    });
    assert.throws(() => journal.assertFresh());
    const other = createPrivateJournal(join(dir, 'other.json'));
    await writeFile(join(dir, 'other.json.new'), 'partial', { mode: 0o600 });
    assert.throws(() => other.assertFresh());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('journal rejects symlinks and nonprivate evidence without changing its contents', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fmv-text-private-'));
  try {
    const target = join(dir, 'target'),
      link = join(dir, 'link');
    await writeFile(target, 'unchanged', { mode: 0o600 });
    await symlink(target, link);
    assert.throws(() =>
      createPrivateJournal(link).write({ status: 'changed' }),
    );
    assert.equal(await readFile(target, 'utf8'), 'unchanged');
    const broken = join(dir, 'broken');
    await symlink(join(dir, 'missing'), broken);
    assert.throws(() => createPrivateJournal(broken).assertFresh());
    assert.throws(() =>
      createPrivateJournal(broken).write({ status: 'changed' }),
    );
    await chmod(target, 0o644);
    assert.throws(() =>
      createPrivateJournal(target).write({ status: 'changed' }),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('text CLI refuses unconfirmed writes before opening private configuration', () => {
  const result = spawnSync(
    process.execPath,
    ['infra/scripts/live-text-e2e.mjs', '--run'],
    { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /no private values printed/);
});
test('text UI driver rejects wrong origins before any browser navigation', async () => {
  const { runTextJourney } =
    await import('../../apps/web/e2e-live/text-journey.mjs');
  let navigations = 0;
  const page = {
    goto: async () => {
      navigations++;
    },
    getByRole: () => ({}),
  };
  await assert.rejects(
    runTextJourney({
      ownerPage: page,
      baseURL: 'https://example.invalid',
      fixture: {},
      inspect: async () => {},
    }),
    (e) => e.message === 'LIVE_STEP_init' && e.cleanupRequired === false,
  );
  assert.equal(navigations, 0);
});
