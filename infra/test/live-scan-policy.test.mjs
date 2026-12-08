import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import {
  scanSnapshotMatches,
  validateScanResult,
} from '../scripts/live-scan-e2e.mjs';
import {
  textSteps,
  syntheticMarker,
  savedTextMatches,
} from '../e2e/text-policy.mjs';

test('selected-page snapshot keeps exact partial semantics, engine and source', () => {
  const sha = 'a'.repeat(64);
  const value = {
    context: { revision: 1, sourceSha256: sha },
    snapshot: {
      revision: 1,
      sourceSha256: sha,
      method: 'pdf-page-ocr',
      engineVersion: 'pdfjs-6.5.438+tesseract-7.0.0+eng-1.0.0',
      partial: true,
      partialReason: 'selected-page',
      downsized: false,
      unverified: true,
      pages: [{ page: 1, text: syntheticMarker }],
    },
  };
  assert.equal(scanSnapshotMatches(value, sha), true);
  assert.equal(savedTextMatches(value, sha), false);
  for (const change of [
    { partial: false },
    { partialReason: null },
    { partialReason: 'characters' },
    { method: 'image-ocr' },
    { engineVersion: 'unknown' },
    { unverified: false },
    { revision: 2 },
    { sourceSha256: 'b'.repeat(64) },
    { pages: [{ page: 2, text: syntheticMarker }] },
  ])
    assert.equal(
      scanSnapshotMatches(
        { ...value, snapshot: { ...value.snapshot, ...change } },
        sha,
      ),
      false,
    );
});
test('scan result requires absent embedded text plus every existing lifecycle/access guard', () => {
  const result = {
    completedSteps: [...textSteps],
    cleanupRequired: false,
    leftInTrash: true,
    savedTextVerified: true,
    contentSearchVerified: true,
    originalIntegrityVerified: true,
    delegateSessionClosed: true,
    localProcessingOnly: true,
    embeddedTextAbsent: true,
  };
  assert.equal(validateScanResult(result, textSteps), true);
  for (const change of [
    { embeddedTextAbsent: false },
    { localProcessingOnly: false },
    { delegateSessionClosed: false },
    { cleanupRequired: true },
    { completedSteps: [...textSteps].reverse() },
  ])
    assert.equal(
      validateScanResult({ ...result, ...change }, textSteps),
      false,
    );
});
test('scan CLI refuses unconfirmed writes before configuration/network', () => {
  const result = spawnSync(
    process.execPath,
    ['infra/scripts/live-scan-e2e.mjs', '--run'],
    { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /no private values printed/);
});
