import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { getEventListeners } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { zipBuffers } from '../dist/archives/zip.js';

const files = () => [
  ['synthetic/first.txt', Buffer.from('SYNTHETIC first file')],
  ['synthetic/second.txt', Buffer.from('SYNTHETIC second file')],
];
const controller = () => new globalThis.AbortController();

test('ZIP limit includes central-directory overhead and accepts exactly its deterministic output size', async () => {
  const input = files(),
    sourceBytes = input.reduce((sum, [, bytes]) => sum + bytes.length, 0);
  const baseline = await zipBuffers(input, 4096, controller().signal);
  assert.ok(baseline.length > sourceBytes);
  assert.equal(baseline.readUInt32LE(0), 0x04034b50);
  // No comment is configured, so the final22 bytes are the ZIP end record.
  const end = baseline.length - 22;
  assert.equal(baseline.readUInt32LE(end), 0x06054b50);
  assert.equal(baseline.readUInt16LE(end + 10), input.length);
  const centralBytes = baseline.readUInt32LE(end + 12),
    centralOffset = baseline.readUInt32LE(end + 16);
  assert.ok(centralBytes > 0 && centralOffset > sourceBytes);
  assert.equal(centralOffset + centralBytes, end);
  const exact = controller();
  assert.deepEqual(
    await zipBuffers(input, baseline.length, exact.signal),
    baseline,
  );
  assert.equal(getEventListeners(exact.signal, 'abort').length, 0);
  const overflow = controller();
  // This bound includes all source bytes and central-directory bytes, but the
  // final end-record byte still has to fit: metadata cannot bypass the cap.
  assert.ok(baseline.length - 1 > centralOffset + centralBytes);
  await assert.rejects(
    zipBuffers(input, baseline.length - 1, overflow.signal),
    (error) => error.getStatus?.() === 413,
  );
  assert.equal(getEventListeners(overflow.signal, 'abort').length, 0);
  await setImmediate();
  assert.deepEqual(
    await zipBuffers(files(), baseline.length, controller().signal),
    baseline,
  );
});

test('pre-aborted ZIP rejects before registering listeners and a fresh request succeeds', async () => {
  const abort = controller(),
    reason = new Error('Synthetic pre-cancellation');
  abort.abort(reason);
  await assert.rejects(
    zipBuffers(files(), 4096, abort.signal),
    (error) => error === reason,
  );
  assert.equal(getEventListeners(abort.signal, 'abort').length, 0);
  const recovered = await zipBuffers(files(), 4096, controller().signal);
  assert.equal(recovered.readUInt32LE(0), 0x04034b50);
});

test('asynchronous cancellation rejects in-progress ZIP once, removes its listener and cannot complete late', async () => {
  const abort = controller();
  const operation = zipBuffers(files(), 4096, abort.signal);
  assert.equal(getEventListeners(abort.signal, 'abort').length, 1);
  let successes = 0,
    failures = 0;
  const observed = operation.then(
    () => {
      successes++;
    },
    () => {
      failures++;
    },
  );
  // Cancel after construction returns while stream completion is still pending.
  globalThis.queueMicrotask(() =>
    abort.abort(new Error('Synthetic asynchronous cancellation')),
  );
  await assert.rejects(operation, /^Error: Export cancelled$/);
  await observed;
  assert.equal(getEventListeners(abort.signal, 'abort').length, 0);
  await setImmediate();
  await setImmediate();
  assert.equal(successes, 0);
  assert.equal(failures, 1);
  const recovered = controller();
  assert.ok((await zipBuffers(files(), 4096, recovered.signal)).length > 0);
  assert.equal(getEventListeners(recovered.signal, 'abort').length, 0);
});
