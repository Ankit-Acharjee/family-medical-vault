// Tiny synthetic chunked bodies against a disposable loopback application.
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { URL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { setTimeout, clearTimeout } from 'node:timers';
import test from 'node:test';
import { config } from './support/auth-fixture.mjs';
import { documentSetup, pdf, principals } from './support/document-fixture.mjs';

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const within = async (work) => {
  let timer;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error('Synthetic upload HTTP wait exceeded deadline')),
          5000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};
async function begin(f, session) {
  const result = await f.request('POST', f.path('uploads'), session, f.input());
  assert.equal(result.status, 201);
  return result.json();
}

test(
  'two complete HTTP bodies retain admission through object storage; a third reservation retries after release',
  { timeout: 15000 },
  async () =>
    documentSetup(async (f) => {
      const session = await f.login();
      const uploads = await Promise.all([
        begin(f, session),
        begin(f, session),
        begin(f, session),
      ]);
      const entered = deferred(),
        release = deferred(),
        originalPut = f.objects.put.bind(f.objects);
      const operations = [];
      let waiting = 0;
      f.objects.put = async (...args) => {
        await originalPut(...args);
        if (++waiting === 2) entered.resolve();
        await release.promise;
      };
      const content = (upload) =>
        f.request(
          'PUT',
          f.path(`uploads/${upload.uploadId}/content`),
          session,
          pdf,
        );
      try {
        operations.push(content(uploads[0]), content(uploads[1]));
        await within(entered.promise);
        assert.equal(f.objects.puts.length, 2);
        const full = await within(content(uploads[2]));
        assert.equal(full.status, 503);
        assert.equal(f.objects.puts.length, 2);
        assert.equal(f.metadata.rows.get(uploads[2].uploadId).state, 'pending');
        release.resolve();
        for (const response of await within(Promise.all(operations)))
          assert.equal(response.status, 200);
        assert.equal((await within(content(uploads[2]))).status, 200);
        assert.equal(f.objects.puts.length, 3);
      } finally {
        release.resolve();
        await Promise.allSettled(operations);
        f.objects.put = originalPut;
      }
    }),
);

test(
  'chunked HTTP upload admission rejects excess and unauthorized work before iteration, and disconnect frees a slot',
  { timeout: 15000 },
  async () =>
    documentSetup(async (f) => {
      const session = await f.login(),
        reader = await f.login(principals.caregiver.subject);
      const first = await begin(f, session),
        second = await begin(f, session),
        third = await begin(f, session);
      const incoming = new Map(),
        pendingArrival = new Map(),
        clientRequests = [];
      const server = f.app.getHttpServer();
      const observe = (request) => {
        if (request.method !== 'PUT' || !request.url?.includes('/uploads/'))
          return;
        const state = {
          iterations: 0,
          started: deferred(),
          exited: deferred(),
        };
        incoming.set(request.url, state);
        pendingArrival.get(request.url)?.resolve(state);
        const iterate = request[Symbol.asyncIterator].bind(request);
        request[Symbol.asyncIterator] = async function* () {
          state.iterations++;
          state.started.resolve();
          try {
            yield* iterate();
          } finally {
            state.exited.resolve();
          }
        };
      };
      server.prependListener('request', observe);
      const send = async (uploadId, caller = session, complete = true) => {
        const pathname = f.path(`uploads/${uploadId}/content`),
          arrived = deferred();
        pendingArrival.set(pathname, arrived);
        const response = deferred();
        const request = httpRequest(
          new URL(pathname, await f.app.getUrl()),
          {
            method: 'PUT',
            headers: {
              Cookie: `fmv_csrf=${'c'.repeat(43)}; fmv_session=${caller}`,
              Origin: config.origin,
              'X-CSRF-Token': 'c'.repeat(43),
              'Content-Type': 'application/octet-stream',
              'Transfer-Encoding': 'chunked',
            },
          },
          (result) => {
            result.resume();
            result.on('end', () =>
              response.resolve({ status: result.statusCode }),
            );
            result.on('error', () => response.resolve({ disconnected: true }));
          },
        );
        clientRequests.push(request);
        request.on('error', () => response.resolve({ disconnected: true }));
        request.write(pdf.subarray(0, 2));
        if (complete) request.end(pdf.subarray(2));
        return {
          request,
          response: response.promise,
          arrived: arrived.promise,
        };
      };
      try {
        const heldA = await send(first.uploadId, session, false),
          stateA = await within(heldA.arrived);
        await within(stateA.started.promise);
        const heldB = await send(second.uploadId, session, false),
          stateB = await within(heldB.arrived);
        await within(stateB.started.promise);
        const excess = await send(third.uploadId);
        assert.deepEqual(await within(excess.response), { status: 503 });
        assert.equal((await within(excess.arrived)).iterations, 0);
        assert.equal(f.objects.puts.length, 0);
        for (const upload of [first, second, third])
          assert.equal(f.metadata.rows.get(upload.uploadId).state, 'pending');

        // Exact reservation lookup and current Upload permission precede admission:
        // missing/denied requests remain404 even while both body slots are occupied.
        const unknown = await send(randomUUID());
        assert.deepEqual(await within(unknown.response), { status: 404 });
        assert.equal((await within(unknown.arrived)).iterations, 0);
        const unauthorized = await send(third.uploadId, reader);
        assert.deepEqual(await within(unauthorized.response), { status: 404 });
        assert.equal((await within(unauthorized.arrived)).iterations, 0);
        assert.equal(f.objects.puts.length, 0);

        heldA.request.destroy();
        await within(stateA.exited.promise);
        await setImmediate();
        const retry = await send(third.uploadId);
        assert.deepEqual(await within(retry.response), { status: 200 });
        assert.equal((await within(retry.arrived)).iterations, 1);
        assert.equal(f.objects.puts.length, 1);
        const finalized = await f.request(
          'POST',
          f.path(`uploads/${third.uploadId}/finalize`),
          session,
          {},
        );
        assert.equal(finalized.status, 201);
        assert.equal(f.metadata.rows.get(third.uploadId).state, 'ready');
        assert.equal(f.metadata.rows.get(first.uploadId).state, 'pending');
        assert.equal(f.metadata.rows.get(second.uploadId).state, 'pending');
        heldB.request.destroy();
        await within(stateB.exited.promise);
      } finally {
        for (const request of clientRequests) request.destroy();
        server.removeListener('request', observe);
      }
    }),
);
