import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { GroundedSummaryController } from '../dist/summaries/grounded-summary.controller.js';
import { OriginalExportController } from '../dist/documents/original-export.controller.js';

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
function transport() {
  const req = new EventEmitter(),
    res = new EventEmitter();
  req.headers = {};
  req.aborted = false;
  res.destroyed = false;
  res.writableEnded = false;
  res.headers = new Map();
  res.sent = [];
  res.setHeader = (key, value) => res.headers.set(key, value);
  res.send = (body) => {
    res.sent.push(body);
    res.writableEnded = true;
  };
  return { req, res };
}
for (const [name, Controller, deadline] of [
  ['originals', OriginalExportController, 60_000],
  ['summary', GroundedSummaryController, 30_000],
]) {
  for (const failure of [false, true])
    test(`${name}: ${failure ? 'failed' : 'successful'} export removes cancellation hooks and deadline`, async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const { req, res } = transport();
      const bytes = Buffer.from('synthetic');
      const error = Error('Synthetic export failure');
      let signal;
      const controller = new Controller(
        { config: { secure: false }, principal: async () => ({}) },
        {
          export: async (_principal, _patient, _body, incoming) => {
            signal = incoming;
            if (failure) throw error;
            return { bytes };
          },
        },
      );
      const work = controller.export(req, res, 'synthetic-patient', {});
      if (failure) await assert.rejects(work, (value) => value === error);
      else {
        await work;
        assert.deepEqual(res.sent, [bytes]);
        assert.equal(res.headers.get('Cache-Control'), 'no-store');
        assert.equal(res.headers.get('Content-Type'), 'application/zip');
      }
      assert.equal(req.listenerCount('aborted'), 0);
      assert.equal(res.listenerCount('close'), 0);
      t.mock.timers.tick(deadline);
      req.emit('aborted');
      res.emit('close');
      assert.equal(signal.aborted, false);
    });
  for (const disconnected of ['request', 'response'])
    test(`${name}: disconnect while authentication is pending never starts export work (${disconnected})`, async () => {
      const gate = deferred(),
        { req, res } = transport();
      let calls = 0;
      const controller = new Controller(
        { config: { secure: false }, principal: () => gate.promise },
        {
          export: async () => {
            calls++;
            return { bytes: Buffer.from('synthetic') };
          },
        },
      );
      const work = controller.export(req, res, 'synthetic-patient', {});
      const rejected = assert.rejects(work);
      if (disconnected === 'request') {
        req.aborted = true;
        req.emit('aborted');
      } else {
        res.destroyed = true;
        res.emit('close');
      }
      gate.resolve({ issuer: 'synthetic', subject: 'synthetic' });
      await rejected;
      assert.equal(calls, 0);
      assert.deepEqual(res.sent, []);
      assert.equal(req.listenerCount('aborted'), 0);
      assert.equal(res.listenerCount('close'), 0);
    });

  for (const cause of ['request', 'response', 'deadline'])
    test(`${name}: ${cause} cancellation propagates and a late result cannot send bytes`, async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const entered = deferred(),
        release = deferred(),
        { req, res } = transport();
      let signal;
      const controller = new Controller(
        { config: { secure: false }, principal: async () => ({}) },
        {
          export: async (_principal, _patient, _body, incoming) => {
            signal = incoming;
            entered.resolve();
            await release.promise;
            return { bytes: Buffer.from('synthetic') };
          },
        },
      );
      const work = controller.export(req, res, 'synthetic-patient', {});
      const rejected = assert.rejects(work);
      await entered.promise;
      assert.equal(signal.aborted, false);
      if (cause === 'request') req.emit('aborted');
      else if (cause === 'response') res.emit('close');
      else {
        t.mock.timers.tick(deadline - 1);
        assert.equal(signal.aborted, false);
        t.mock.timers.tick(1);
      }
      assert.equal(signal.aborted, true);
      release.resolve();
      await rejected;
      assert.deepEqual(res.sent, []);
      assert.equal(req.listenerCount('aborted'), 0);
      assert.equal(res.listenerCount('close'), 0);
    });
}
