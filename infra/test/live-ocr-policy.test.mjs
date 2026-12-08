import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { savedTextMatches, syntheticMarker } from '../e2e/text-policy.mjs';
import { isSyntheticFixtureName } from '../e2e/live-policy.mjs';
import { createSyntheticImage } from '../e2e/synthetic-image.mjs';

test('OCR snapshot requires the exact image method, engine and unverified source', () => {
  const sha = 'a'.repeat(64);
  const value = {
    context: { revision: 1, sourceSha256: sha },
    snapshot: {
      revision: 1,
      sourceSha256: sha,
      method: 'image-ocr',
      engineVersion: 'tesseract-7.0.0+eng-1.0.0',
      unverified: true,
      partial: false,
      partialReason: null,
      downsized: false,
      pages: [{ page: 1, text: syntheticMarker }],
    },
  };
  const matches = (v) =>
    savedTextMatches(v, sha, 'image-ocr', 'tesseract-7.0.0+eng-1.0.0');
  assert.equal(matches(value), true);
  assert.equal(savedTextMatches(value, sha), false);
  for (const change of [
    { method: 'pdf-text' },
    { engineVersion: 'unknown' },
    { unverified: false },
    { sourceSha256: 'b'.repeat(64) },
    { revision: 2 },
    { partial: true },
    { downsized: true },
    { pages: [{ page: 1, text: 'wrong marker' }] },
  ])
    assert.equal(
      matches({ ...value, snapshot: { ...value.snapshot, ...change } }),
      false,
    );
});
test('image factory refuses invalid identifiers before browser access and malformed PNGs', async () => {
  let calls = 0;
  const page = {
    evaluate: async () => {
      calls++;
      return 'data:text/plain;base64,aaaa';
    },
  };
  await assert.rejects(createSyntheticImage(page, 'not-a-run-id'));
  assert.equal(calls, 0);
  await assert.rejects(createSyntheticImage(page, 'a'.repeat(32)));
  const image = Buffer.alloc(100, 0);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(image);
  const fixture = await createSyntheticImage(
    {
      evaluate: async () => 'data:image/png;base64,' + image.toString('base64'),
    },
    'b'.repeat(32),
  );
  assert.equal(fixture.mimeType, 'image/png');
  assert.equal(
    fixture.sha256,
    createHash('sha256').update(image).digest('hex'),
  );
  assert.equal(fixture.name.includes('SYNTHETIC'), false);
});
test('OCR CLI rejects unconfirmed mutations before private configuration or network', () => {
  const result = spawnSync(
    process.execPath,
    ['infra/scripts/live-ocr-e2e.mjs', '--run'],
    { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /no private values printed/);
});
test('OCR driver rejects remote origin before navigation', async () => {
  const { runOcrJourney } =
    await import('../../apps/web/e2e-live/ocr-journey.mjs');
  let navigations = 0;
  await assert.rejects(
    runOcrJourney({
      ownerPage: {
        goto: async () => {
          navigations++;
        },
        getByRole: () => ({}),
      },
      baseURL: 'https://example.invalid',
      fixture: {},
      inspect: async () => {},
    }),
    (e) => e.message === 'LIVE_STEP_init' && e.cleanupRequired === false,
  );
  assert.equal(navigations, 0);
});

test('dedicated test Trash accepts exact generated PDF and PNG names only', () => {
  for (const suffix of ['pdf', 'png'])
    assert.equal(
      isSyntheticFixtureName(`FMV_E2E_${'a'.repeat(32)}.${suffix}`),
      true,
    );
  for (const name of [
    null,
    'other.png',
    `../FMV_E2E_${'a'.repeat(32)}.png`,
    `FMV_E2E_${'a'.repeat(32)}.png.extra`,
    `FMV_E2E_${'a'.repeat(32)}.jpg`,
  ])
    assert.equal(isSyntheticFixtureName(name), false);
});
