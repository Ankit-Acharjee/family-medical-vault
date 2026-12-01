import assert from 'node:assert/strict';
import test from 'node:test';
import {
  emergencyQrFields,
  isEmergencyQrPreviewInput,
  isCreateEmergencyQr,
  isEmergencyQrPreview,
  isEmergencyQrPublic,
  isEmergencyQrSummary,
  isEmergencyQrList,
  isCreateEmergencyQrResult,
} from '../../../packages/contracts/dist/emergency-qr.js';
import { isEmergencyProfileFields } from '../../../packages/contracts/dist/emergency-profile.js';

const input = () => ({
  sourceRevision: 1,
  fields: ['contactName', 'contactPhone'],
  expiresAt: '2026-12-02T12:00:00.000Z',
});
const create = () => ({
  ...input(),
  requestId: '11111111-1111-4111-8111-111111111111',
  previewSha256: 'a'.repeat(64),
  confirmed: true,
});
const preview = () => ({
  sourceRevision: 1,
  fields: { contactName: 'SYNTHETIC contact', contactPhone: '+1 555 0100' },
  expiresAt: input().expiresAt,
  previewSha256: 'a'.repeat(64),
});
const publicQr = () => ({
  fields: preview().fields,
  expiresAt: input().expiresAt,
  provenance: 'owner-reported',
});
const guards = [
  [isEmergencyQrPreviewInput, input],
  [isCreateEmergencyQr, create],
  [isEmergencyQrPreview, preview],
  [isEmergencyQrPublic, publicQr],
];

test('emergency QR shapes accept only the three explicit contact fields without mutation', () => {
  assert.deepEqual(emergencyQrFields, [
    'contactName',
    'contactRelationship',
    'contactPhone',
  ]);
  assert.equal(Object.isFrozen(emergencyQrFields), true);
  for (const [valid, factory] of guards) {
    const value = factory();
    Object.freeze(value.fields);
    Object.freeze(value);
    const before = JSON.stringify(value);
    assert.equal(valid(value), true);
    assert.equal(JSON.stringify(value), before);
  }
  for (const fields of [
    ['contactName'],
    ['contactRelationship'],
    ['contactPhone'],
    [...emergencyQrFields].reverse(),
  ]) {
    assert.equal(isEmergencyQrPreviewInput({ ...input(), fields }), true);
    assert.equal(isCreateEmergencyQr({ ...create(), fields }), true);
  }
  for (const fields of [
    { contactName: 'SYNTHETIC contact' },
    { contactRelationship: 'SYNTHETIC relative' },
    { contactPhone: '555-0100' },
    { ...preview().fields, contactRelationship: 'SYNTHETIC relative' },
  ]) {
    assert.equal(isEmergencyQrPreview({ ...preview(), fields }), true);
    assert.equal(isEmergencyQrPublic({ ...publicQr(), fields }), true);
  }
});

test('emergency QR shapes reject missing keys and notes, identity or authority smuggling', () => {
  for (const [valid, factory] of guards) {
    for (const extra of [
      { note: 'SYNTHETIC note' },
      { patientId: create().requestId },
      { accountId: create().requestId },
      { id: create().requestId },
      { canView: true },
      { unknown: null },
    ])
      assert.equal(valid({ ...factory(), ...extra }), false);
    for (const key of Object.keys(factory())) {
      const value = factory();
      delete value[key];
      assert.equal(valid(value), false, key);
    }
    for (const invalid of [null, [], {}, true, 0, 'qr'])
      assert.equal(valid(invalid), false);
  }
  for (const fields of [
    {},
    [],
    null,
    { note: 'SYNTHETIC note' },
    { ...preview().fields, note: null },
    { ...preview().fields, patientId: create().requestId },
    { ...preview().fields, unknown: 'value' },
  ]) {
    assert.equal(isEmergencyQrPreview({ ...preview(), fields }), false);
    assert.equal(isEmergencyQrPublic({ ...publicQr(), fields }), false);
  }
  assert.equal(
    isEmergencyQrPublic({ ...publicQr(), provenance: 'verified' }),
    false,
  );
});

test('selection requires one to three unique known fields and rejects sparse arrays', () => {
  for (const fields of [
    [],
    ['contactName', 'contactName'],
    [...emergencyQrFields, 'contactName'],
    ['note'],
    ['patientId'],
    ['contactName', 'unknown'],
    ['contactName', null],
    new Array(1),
    'contactName',
    {},
    null,
  ]) {
    assert.equal(isEmergencyQrPreviewInput({ ...input(), fields }), false);
    assert.equal(isCreateEmergencyQr({ ...create(), fields }), false);
  }
});

test('revision, explicit consent, request UUID and lowercase digest are bounded', () => {
  for (const sourceRevision of [
    0,
    -1,
    1.5,
    2147483648,
    NaN,
    Infinity,
    '1',
    null,
  ])
    for (const [valid, factory] of guards.slice(0, 3))
      assert.equal(valid({ ...factory(), sourceRevision }), false);
  for (const [valid, factory] of guards.slice(0, 3))
    assert.equal(valid({ ...factory(), sourceRevision: 2147483647 }), true);
  for (const confirmed of [false, 'true', 1, null])
    assert.equal(isCreateEmergencyQr({ ...create(), confirmed }), false);
  for (const requestId of ['', 'not-a-uuid', '0'.repeat(36), null, []])
    assert.equal(isCreateEmergencyQr({ ...create(), requestId }), false);
  for (const previewSha256 of ['', 'A'.repeat(64), 'a'.repeat(63), null, []]) {
    assert.equal(isCreateEmergencyQr({ ...create(), previewSha256 }), false);
    assert.equal(isEmergencyQrPreview({ ...preview(), previewSha256 }), false);
  }
});

test('expiry requires canonical ISO milliseconds while time policy remains a server responsibility', () => {
  for (const [valid, factory] of guards) {
    for (const expiresAt of [
      '2026-02-30T00:00:00.000Z',
      '2026-12-02T24:00:00.000Z',
      '2026-12-02T12:00:00Z',
      '2026-12-02T12:00:00.000+00:00',
      '2026-12-02',
      '2026-12-02T12:00:60.000Z',
      'not-a-date',
      null,
      0,
    ])
      assert.equal(valid({ ...factory(), expiresAt }), false);
    for (const expiresAt of [
      '2000-01-01T00:00:00.000Z',
      '2099-01-01T00:00:00.000Z',
    ])
      assert.equal(valid({ ...factory(), expiresAt }), true);
  }
});

test('selected values use existing emergency contact validation including its Unicode policy', () => {
  for (const [key, limit] of [
    ['contactName', 80],
    ['contactRelationship', 60],
    ['contactPhone', 64],
  ]) {
    for (const value of [
      'SYNTHETIC',
      'x'.repeat(limit),
      '😀'.repeat(limit),
      '\ud800',
      '\udfff',
      '',
      ' ',
      ' padded',
      'padded ',
      'x'.repeat(limit + 1),
      'line\nbreak',
      'tab\tvalue',
      'carriage\rreturn',
      '\u0000',
      '\u007f',
      null,
      123,
      {},
    ]) {
      const existing = isEmergencyProfileFields({
        contactName: null,
        contactRelationship: null,
        contactPhone: null,
        note: null,
        [key]: value,
      });
      const expected = typeof value === 'string' && existing;
      assert.equal(
        isEmergencyQrPreview({ ...preview(), fields: { [key]: value } }),
        expected,
      );
      assert.equal(
        isEmergencyQrPublic({ ...publicQr(), fields: { [key]: value } }),
        expected,
      );
    }
  }
});

test('publication metadata and one-time results reject expanded, duplicate and sparse shapes', () => {
  const publication = {
    id: create().requestId,
    sourceRevision: 1,
    selectedFields: ['contactName'],
    createdAt: '2026-12-01T12:00:00.000Z',
    expiresAt: input().expiresAt,
    state: 'active',
  };
  assert.equal(isEmergencyQrSummary(publication), true);
  for (const state of ['active', 'expired', 'revoked', 'source-invalid'])
    assert.equal(isEmergencyQrSummary({ ...publication, state }), true);
  for (const change of [
    { state: 'unknown' },
    { token: 'secret' },
    { selectedFields: [] },
    { expiresAt: publication.createdAt },
    { sourceRevision: 0 },
  ])
    assert.equal(isEmergencyQrSummary({ ...publication, ...change }), false);
  const list = {
    patientId: create().requestId,
    publications: [publication],
    limited: false,
  };
  assert.equal(isEmergencyQrList(list), true);
  for (const publications of [
    new Array(1),
    [publication, publication],
    new Array(51).fill(publication),
    [null],
  ])
    assert.equal(isEmergencyQrList({ ...list, publications }), false);
  assert.equal(isEmergencyQrList({ ...list, token: 'secret' }), false);
  const result = { publication, token: 'a'.repeat(43), created: true };
  assert.equal(isCreateEmergencyQrResult(result), true);
  assert.equal(
    isCreateEmergencyQrResult({ ...result, created: false, token: null }),
    true,
  );
  for (const change of [
    { token: null },
    { token: 'a'.repeat(42) },
    { created: false },
    { patientId: create().requestId },
  ])
    assert.equal(isCreateEmergencyQrResult({ ...result, ...change }), false);
});
