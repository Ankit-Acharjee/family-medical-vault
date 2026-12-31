import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  detailOriginsMatchSuggestions,
  isDocumentDetails,
  isDocumentSearchInput,
  isSaveDocumentDetails,
  mapSuggestedType,
  suggestedDateCandidates,
} from '@fmv/contracts';

const base = () => ({
  requestId: randomUUID(),
  expectedRevision: 0,
  type: 'prescription',
  documentDate: { date: '2024-02-29', role: 'collection' },
  provider: 'Synthetic Clinic',
  labels: ['annual', 'Follow-up'],
  origins: {
    type: { from: 'entered' },
    date: { from: 'suggestion', suggestionRevision: 1, page: 2 },
    provider: { from: 'entered' },
    labels: { from: 'entered' },
  },
});

test('save details guard: exact keys, origins per filled field, bounded values', () => {
  assert.equal(isSaveDocumentDetails(base()), true);
  assert.equal(
    isSaveDocumentDetails({
      ...base(),
      type: null,
      documentDate: null,
      provider: null,
      labels: [],
      origins: {},
    }),
    true,
  );
  const reject = [
    { ...base(), extra: 1 },
    { ...base(), requestId: 'x' },
    { ...base(), expectedRevision: -1 },
    { ...base(), type: 'Lab report' },
    { ...base(), documentDate: { date: '2023-02-29', role: 'report' } },
    { ...base(), documentDate: { date: '1899-12-31', role: 'report' } },
    { ...base(), documentDate: { date: '2024-01-01', role: 'Report date' } },
    { ...base(), documentDate: { date: '2024-01-01T00:00', role: 'report' } },
    { ...base(), provider: '' },
    { ...base(), provider: ' padded' },
    { ...base(), provider: 'x'.repeat(121) },
    { ...base(), provider: 'tab\there' },
    { ...base(), labels: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
    { ...base(), labels: ['same', 'SAME'] },
    { ...base(), labels: ['x'.repeat(41)] },
    { ...base(), origins: { ...base().origins, labels: undefined } },
    {
      ...base(),
      labels: [],
      origins: { ...base().origins },
    },
    {
      ...base(),
      origins: {
        ...base().origins,
        date: { from: 'suggestion', suggestionRevision: 0, page: 2 },
      },
    },
    {
      ...base(),
      origins: { ...base().origins, type: { from: 'entered', page: 1 } },
    },
  ];
  for (const value of reject)
    assert.equal(isSaveDocumentDetails(value), false, JSON.stringify(value));
});

test('document details read guard and suggestion mapping', () => {
  const details = {
    type: 'lab_report',
    documentDate: { date: '2026-03-12', role: 'report' },
    provider: null,
    labels: [],
    revision: 1,
    fromSuggestion: { type: true, date: false, provider: false, labels: false },
  };
  assert.equal(isDocumentDetails(details), true);
  assert.equal(isDocumentDetails({ ...details, revision: 0 }), false);
  assert.equal(
    isDocumentDetails({ ...details, fromSuggestion: { type: true } }),
    false,
  );
  assert.deepEqual(
    [
      'Laboratory report',
      'lab report',
      'Prescription',
      'Discharge summary',
      'Radiology report',
      'Invoice',
    ].map(mapSuggestedType),
    [
      'lab_report',
      'lab_report',
      'prescription',
      'discharge_summary',
      'imaging_report',
      null,
    ],
  );
  assert.deepEqual(suggestedDateCandidates('03/12/2024'), [
    '2024-12-03',
    '2024-03-12',
  ]);
  assert.deepEqual(suggestedDateCandidates('12/12/2024'), ['2024-12-12']);
  assert.deepEqual(suggestedDateCandidates('29 Feb 2024'), ['2024-02-29']);
  assert.deepEqual(suggestedDateCandidates('31/02/2024'), []);
  assert.deepEqual(suggestedDateCandidates('2023-02-29'), []);
});

test('suggestion origins must match the current saved snapshot', () => {
  const snapshot = {
    revision: 1,
    suggestions: [
      {
        kind: 'date',
        value: '29/02/2024',
        confidence: 'explicit',
        page: 2,
        excerpt: 'Collection date: 29/02/2024',
        dateRole: 'Collection date',
      },
    ],
  };
  assert.equal(detailOriginsMatchSuggestions(base(), snapshot), true);
  assert.equal(detailOriginsMatchSuggestions(base(), null), false);
  assert.equal(
    detailOriginsMatchSuggestions(base(), { ...snapshot, revision: 2 }),
    false,
  );
  assert.equal(
    detailOriginsMatchSuggestions(
      { ...base(), documentDate: { date: '2024-02-28', role: 'collection' } },
      snapshot,
    ),
    false,
  );
  assert.equal(
    detailOriginsMatchSuggestions(
      {
        ...base(),
        origins: {
          ...base().origins,
          date: { from: 'suggestion', suggestionRevision: 1, page: 3 },
        },
      },
      snapshot,
    ),
    false,
  );
});

test('document-date search bounds are inclusive days paired with upload bounds', () => {
  const window = {
    query: 'synthetic',
    uploadedFrom: '2026-03-01T00:00:00.000Z',
    uploadedBefore: '2026-04-01T00:00:00.000Z',
    datedFrom: '2026-03-01',
    datedThrough: '2026-03-31',
  };
  assert.equal(isDocumentSearchInput(window), true);
  assert.equal(
    isDocumentSearchInput({ query: 'x', type: 'imaging_report' }),
    true,
  );
  assert.equal(
    isDocumentSearchInput({
      query: 'x',
      uploadedFrom: window.uploadedFrom,
      datedFrom: window.datedFrom,
    }),
    true,
  );
  for (const value of [
    { query: 'x', type: 'invoice' },
    { query: 'x', datedFrom: '2026-03-01' },
    { ...window, uploadedBefore: undefined, datedThrough: undefined, x: 1 },
    {
      query: 'x',
      uploadedFrom: window.uploadedFrom,
      datedThrough: '2026-03-31',
    },
    { ...window, datedThrough: undefined },
    { ...window, datedFrom: '2026-04-01' },
    { ...window, datedFrom: '2026-02-30' },
  ])
    assert.equal(isDocumentSearchInput(value), false, JSON.stringify(value));
});
