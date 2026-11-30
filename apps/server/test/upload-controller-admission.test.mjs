import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import test from 'node:test';
import { NotFoundException } from '@nestjs/common';
import { DocumentsController } from '../dist/documents/documents.controller.js';
import { IntakeError } from '../dist/documents/intake.js';

const incoming = (text = 'abcd') => {
  const request = Readable.from([Buffer.from(text)]);
  request.headers = {};
  let reads = 0;
  const iterate = request[Symbol.asyncIterator].bind(request);
  request[Symbol.asyncIterator] = () => {
    reads++;
    return iterate();
  };
  return { request, reads: () => reads };
};
const principal = { issuer: 'synthetic', subject: 'synthetic' };
const auth = {
  config: { secure: false },
  principal: async () => principal,
};

test('exact upload preflight denial and unavailable storage reject before reading a body', async () => {
  for (const failure of [new NotFoundException(), new IntakeError(503)]) {
    const body = incoming();
    let consumed = false;
    const controller = new DocumentsController(auth, {
      contentSize: async (actor, patient, upload) => {
        assert.equal(actor, principal);
        assert.equal(patient, 'patient');
        assert.equal(upload, 'upload');
        throw failure;
      },
      content: async () => {
        consumed = true;
      },
    });
    await assert.rejects(
      controller.content(body.request, 'patient', 'upload'),
      (error) => error.getStatus() === failure.status,
    );
    assert.equal(body.reads(), 0);
    assert.equal(consumed, false);
    body.request.destroy();
  }
});

test('declared-size enforcement rejects overlong and incomplete bodies before storage and permits retry', async () => {
  const received = [];
  const controller = new DocumentsController(auth, {
    contentSize: async () => 4,
    content: async (actor, patient, upload, bytes) => {
      assert.equal(actor, principal);
      assert.equal(patient, 'patient');
      assert.equal(upload, 'upload');
      received.push(Buffer.from(bytes));
      return { state: 'pending' };
    },
  });
  for (const [text, status] of [
    ['abcde', 413],
    ['abc', 400],
  ]) {
    await assert.rejects(
      controller.content(incoming(text).request, 'patient', 'upload'),
      (error) => error.getStatus() === status,
    );
    assert.equal(received.length, 0);
  }
  assert.deepEqual(
    await controller.content(incoming().request, 'patient', 'upload'),
    { state: 'pending' },
  );
  assert.deepEqual(received, [Buffer.from('abcd')]);
});

test('authority lost after body admission still rejects at the authoritative write boundary', async () => {
  let checks = 0;
  const controller = new DocumentsController(auth, {
    contentSize: async () => {
      checks++;
      return 4;
    },
    content: async () => {
      checks++;
      throw new NotFoundException();
    },
  });
  await assert.rejects(
    controller.content(incoming().request, 'patient', 'upload'),
    (error) => error.getStatus() === 404,
  );
  assert.equal(checks, 2);
});
