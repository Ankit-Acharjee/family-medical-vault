import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { setInterval, clearInterval } from 'node:timers';
import test from 'node:test';
import { maximumDocumentBytes } from '@fmv/contracts';
import { UploadBodyAdmission } from '../dist/documents/upload-body.js';

const status = (expected) => (error) => error.getStatus?.() === expected;
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const request = (chunks = [Buffer.from('abcd')]) => {
  const readable = Readable.from(chunks);
  const iterator = readable[Symbol.asyncIterator].bind(readable);
  let iterations = 0;
  readable[Symbol.asyncIterator] = () => {
    iterations++;
    return iterator();
  };
  return {
    readable,
    get iterations() {
      return iterations;
    },
  };
};
const consumeExact =
  (text = 'abcd') =>
  async (body) => {
    assert.ok(Buffer.isBuffer(body));
    assert.deepEqual(body, Buffer.from(text));
    return 'consumed';
  };

test('two-slot admission stays reserved through consume and rejects excess without iterating it', async () => {
  const admission = new UploadBodyAdmission(2, 8, 1000);
  const entered = [deferred(), deferred()],
    release = [deferred(), deferred()];
  const accepted = entered.map((gate, index) =>
    admission.receive(request().readable, 4, async (body) => {
      assert.deepEqual(body, Buffer.from('abcd'));
      gate.resolve();
      await release[index].promise;
      return index;
    }),
  );
  await Promise.all(entered.map((gate) => gate.promise));
  const rejected = request();
  await assert.rejects(
    admission.receive(rejected.readable, 4, consumeExact()),
    status(503),
  );
  assert.equal(rejected.iterations, 0);
  rejected.readable.destroy();
  release[0].resolve();
  assert.equal(await accepted[0], 0);
  assert.equal(
    await admission.receive(request().readable, 4, consumeExact()),
    'consumed',
  );
  release[1].resolve();
  assert.equal(await accepted[1], 1);
});

test('global declared-byte budget can reject capacity while a slot remains and is returned after consume', async () => {
  const admission = new UploadBodyAdmission(2, 7, 1000),
    entered = deferred(),
    release = deferred();
  const first = admission.receive(request().readable, 4, async (body) => {
    assert.deepEqual(body, Buffer.from('abcd'));
    entered.resolve();
    await release.promise;
  });
  await entered.promise;
  const rejected = request();
  await assert.rejects(
    admission.receive(rejected.readable, 4, consumeExact()),
    status(503),
  );
  assert.equal(rejected.iterations, 0);
  rejected.readable.destroy();
  assert.equal(
    await admission.receive(
      request([Buffer.from('xyz')]).readable,
      3,
      consumeExact('xyz'),
    ),
    'consumed',
  );
  release.resolve();
  await first;
  assert.equal(
    await admission.receive(request().readable, 4, consumeExact()),
    'consumed',
  );
});

test('invalid declarations reject before stream iteration or consumption', async () => {
  const admission = new UploadBodyAdmission(2, 8, 1000);
  for (const expected of [
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    '4',
    null,
    maximumDocumentBytes + 1,
  ]) {
    const incoming = request();
    let consumed = false;
    await assert.rejects(
      admission.receive(incoming.readable, expected, async () => {
        consumed = true;
      }),
      status(400),
    );
    assert.equal(incoming.iterations, 0);
    assert.equal(consumed, false);
    incoming.readable.destroy();
  }
  assert.equal(
    await admission.receive(request().readable, 4, consumeExact()),
    'consumed',
  );
});

test('only exact initialized bytes reach consume across mixed chunk boundaries', async () => {
  const admission = new UploadBodyAdmission(2, 8, 1000);
  assert.equal(
    await admission.receive(
      request([
        Buffer.alloc(0),
        Buffer.from('a'),
        new Uint8Array([98, 99]),
        'd',
      ]).readable,
      4,
      consumeExact(),
    ),
    'consumed',
  );
  for (const [chunks, expectedStatus] of [
    [[Buffer.from('ab'), Buffer.from('cde')], 413],
    [[Buffer.from('abc')], 400],
    [[], 400],
  ]) {
    let consumed = false;
    await assert.rejects(
      admission.receive(request(chunks).readable, 4, async () => {
        consumed = true;
      }),
      status(expectedStatus),
    );
    assert.equal(consumed, false);
    assert.equal(
      await admission.receive(request().readable, 4, consumeExact()),
      'consumed',
    );
  }
});

test('disconnection and consume failure release their slot and bytes for a following retry', async () => {
  const admission = new UploadBodyAdmission(1, 4, 1000);
  const disconnected = Readable.from(
    (async function* () {
      yield Buffer.from('ab');
      throw Error('Synthetic disconnected body');
    })(),
  );
  let consumed = false;
  await assert.rejects(
    admission.receive(disconnected, 4, async () => {
      consumed = true;
    }),
  );
  assert.equal(consumed, false);
  assert.equal(
    await admission.receive(request().readable, 4, consumeExact()),
    'consumed',
  );
  const consumerFailure = new Error('Synthetic storage consumer failure');
  await assert.rejects(
    admission.receive(request().readable, 4, async (body) => {
      assert.deepEqual(body, Buffer.from('abcd'));
      throw consumerFailure;
    }),
    (error) => error === consumerFailure,
  );
  assert.equal(
    await admission.receive(request().readable, 4, consumeExact()),
    'consumed',
  );
});

test(
  'an absolute deadline destroys a stalled stream and releases admission for retry',
  { timeout: 2000 },
  async () => {
    const admission = new UploadBodyAdmission(1, 4, 40);
    const stalled = new Readable({ read() {} });
    let consumed = false;
    const timedOut = assert.rejects(
      admission.receive(stalled, 4, async () => {
        consumed = true;
      }),
    );
    // Keep an active timer while the admission deadline intentionally uses unref.
    await Promise.all([timedOut, delay(70)]);
    assert.equal(stalled.destroyed, true);
    assert.equal(consumed, false);
    assert.equal(
      await admission.receive(request().readable, 4, consumeExact()),
      'consumed',
    );
  },
);

test(
  'receiving some bytes does not reset the absolute body deadline',
  { timeout: 2000 },
  async () => {
    const admission = new UploadBodyAdmission(1, 4, 70);
    const stalled = new Readable({ read() {} });
    let consumed = false;
    const timedOut = assert.rejects(
      admission.receive(stalled, 4, async () => {
        consumed = true;
      }),
    );
    const chunks = setInterval(() => {
      if (!stalled.destroyed) stalled.push(Buffer.from('a'));
    }, 30);
    try {
      await Promise.all([timedOut, delay(110)]);
      assert.equal(stalled.destroyed, true);
      assert.equal(consumed, false);
      assert.equal(
        await admission.receive(request().readable, 4, consumeExact()),
        'consumed',
      );
    } finally {
      clearInterval(chunks);
    }
  },
);
