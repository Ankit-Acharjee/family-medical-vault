import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  isReviewQueuePage,
  isReviewQueueCursor,
  isSetAsideReview,
  isSetAsideReviewResult,
  isDocumentReviewStatus,
} from '@fmv/contracts';
import { reviewQueueCursor } from '../dist/documents/review-queue.service.js';
import {
  friendlyDate,
  recordedTime,
} from '../dist/summaries/summary-archive.js';

const item = (n = 0) => ({
  documentId: randomUUID(),
  title: `Synthetic report ${n}`,
  uploadedAt: new Date(Date.UTC(2025, 2, 12, 0, 0, n)).toISOString(),
  extractionRevision: 1,
  lifecycleVersion: 0,
  pending: { lab: 2, medication: 0, diagnosis: 1 },
});
const page = (items = [item()]) => ({
  patientId: randomUUID(),
  total: items.length,
  items,
  nextCursor: null,
  incomplete: false,
});

test('review queue page accepts exact shapes and rejects extras, overflow and empty items', () => {
  assert.equal(isReviewQueuePage(page()), true);
  assert.equal(isReviewQueuePage(page([])), true);
  assert.equal(isReviewQueuePage({ ...page(), extra: true }), false);
  assert.equal(isReviewQueuePage({ ...page(), total: -1 }), false);
  const extraItemKey = { ...item(), canVerify: true };
  assert.equal(isReviewQueuePage(page([extraItemKey])), false);
  assert.equal(
    isReviewQueuePage(
      page([{ ...item(), pending: { lab: 21, medication: 0, diagnosis: 0 } }]),
    ),
    false,
  );
  assert.equal(
    isReviewQueuePage(
      page([{ ...item(), pending: { lab: 0, medication: 0, diagnosis: 0 } }]),
    ),
    false,
  );
  const twin = item();
  assert.equal(isReviewQueuePage(page([twin, { ...twin }])), false);
  assert.equal(
    isReviewQueuePage(page(Array.from({ length: 21 }, (_, n) => item(n)))),
    false,
  );
  const cursor = { uploadedAt: item().uploadedAt, documentId: randomUUID() };
  assert.equal(
    isReviewQueuePage({ ...page([item()]), nextCursor: cursor }),
    false,
    'a next cursor only follows a full page',
  );
  assert.equal(
    isReviewQueuePage({
      ...page(Array.from({ length: 20 }, (_, n) => item(n))),
      nextCursor: cursor,
    }),
    true,
  );
});

test('set-aside input requires explicit confirmation and exact keys', () => {
  const valid = {
    requestId: randomUUID(),
    extractionRevision: 1,
    lifecycleVersion: 0,
    confirmed: true,
  };
  assert.equal(isSetAsideReview(valid), true);
  assert.equal(isSetAsideReview({ ...valid, confirmed: false }), false);
  assert.equal(isSetAsideReview({ ...valid, extractionRevision: 0 }), false);
  assert.equal(isSetAsideReview({ ...valid, requestId: 'x' }), false);
  assert.equal(isSetAsideReview({ ...valid, itemIds: [] }), false);
  assert.equal(
    isSetAsideReviewResult({ setAside: true, changed: false }),
    true,
  );
  assert.equal(
    isSetAsideReviewResult({ setAside: false, changed: true }),
    false,
  );
  assert.equal(isDocumentReviewStatus('needsReview'), true);
  assert.equal(isDocumentReviewStatus('verified'), false);
});

test('queue cursor parser only accepts one JSON cursor parameter', () => {
  const cursor = {
    uploadedAt: '2025-03-12T00:00:00.000Z',
    documentId: randomUUID(),
  };
  assert.equal(isReviewQueueCursor(cursor), true);
  assert.deepEqual(reviewQueueCursor({ cursor: JSON.stringify(cursor) }), {
    ...cursor,
    documentId: cursor.documentId.toLowerCase(),
  });
  assert.equal(reviewQueueCursor({}), null);
  for (const query of [
    { cursor: 'not json' },
    { cursor: JSON.stringify({ ...cursor, uploadedAt: '2025-03-12' }) },
    { cursor: JSON.stringify(cursor), extra: '1' },
  ])
    assert.throws(
      () => reviewQueueCursor(query),
      (e) => e.getStatus() === 400,
    );
});

test('export dates stay as written and readable', () => {
  assert.equal(friendlyDate('2025-03-12'), '12 Mar 2025');
  assert.equal(friendlyDate('2026-12-31T23:59:59.000Z'), '31 Dec 2026');
  assert.equal(friendlyDate('around March'), 'around March');
  assert.equal(
    recordedTime('2024-02-29T00:30:00+14:00'),
    '29 Feb 2024, 00:30 (UTC+14:00)',
  );
  assert.equal(
    recordedTime('2024-02-29T10:15:00.000Z'),
    '29 Feb 2024, 10:15 UTC',
  );
});
