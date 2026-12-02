import { Buffer } from 'node:buffer';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSyntheticDocument } from '../e2e/synthetic-document.mjs';

const RUN_ID_A = '0123456789abcdef0123456789abcdef';
const RUN_ID_B = 'fedcba9876543210fedcba9876543210';

test('createSyntheticDocument rejects invalid runId inputs', () => {
  const invalidIds = [
    undefined,
    null,
    12345,
    '',
    '0'.repeat(31),
    '0'.repeat(33),
    'A'.repeat(32),
    'g'.repeat(32),
    `../${'a'.repeat(29)}`,
  ];

  for (const invalidId of invalidIds) {
    assert.throws(() => createSyntheticDocument(invalidId), TypeError);
  }
});

test('createSyntheticDocument is deterministic and distinct across runIds', () => {
  const docA1 = createSyntheticDocument(RUN_ID_A);
  const docA2 = createSyntheticDocument(RUN_ID_A);
  const docB = createSyntheticDocument(RUN_ID_B);

  assert.equal(docA1.name, `FMV_E2E_${RUN_ID_A}.pdf`);
  assert.equal(docA1.mimeType, 'application/pdf');
  assert.ok(Buffer.isBuffer(docA1.buffer));
  assert.ok(docA1.buffer.length > 0 && docA1.buffer.length < 16 * 1024);

  assert.equal(Buffer.compare(docA1.buffer, docA2.buffer), 0);
  assert.equal(docA1.sha256, docA2.sha256);

  const recomputedHash = createHash('sha256')
    .update(docA1.buffer)
    .digest('hex');
  assert.equal(docA1.sha256, recomputedHash);
  assert.match(docA1.sha256, /^[a-f0-9]{64}$/);

  assert.notEqual(docA1.name, docB.name);
  assert.notEqual(docA1.sha256, docB.sha256);
  assert.notEqual(Buffer.compare(docA1.buffer, docB.buffer), 0);
});

test('generated PDF has valid header, EOF, xref offsets, and stream Length', () => {
  const { buffer } = createSyntheticDocument(RUN_ID_A);
  const pdfText = buffer.toString('ascii');

  assert.ok(pdfText.startsWith('%PDF-1.4\n'));
  assert.ok(pdfText.endsWith('%%EOF\n'));
  for (const forbidden of [
    '/JavaScript',
    '/JS',
    '/EmbeddedFiles',
    '/OpenAction',
    '/Launch',
  ]) {
    assert.equal(pdfText.includes(forbidden), false);
  }

  const startxrefMarker = '\nstartxref\n';
  const startxrefIdx = pdfText.lastIndexOf(startxrefMarker);
  assert.ok(startxrefIdx > 0);
  const offsetStart = startxrefIdx + startxrefMarker.length;
  const offsetEnd = pdfText.indexOf('\n', offsetStart);
  const startxrefOffset = Number.parseInt(
    pdfText.slice(offsetStart, offsetEnd),
    10,
  );
  assert.equal(Number.isInteger(startxrefOffset), true);
  assert.equal(pdfText.slice(offsetEnd + 1), '%%EOF\n');

  assert.ok(pdfText.startsWith('xref\n', startxrefOffset));
  const headerLineStart = startxrefOffset + 'xref\n'.length;
  const headerLineEnd = pdfText.indexOf('\n', headerLineStart);
  const [firstObj, objCount] = pdfText
    .slice(headerLineStart, headerLineEnd)
    .split(' ')
    .map(Number);
  assert.equal(firstObj, 0);
  assert.equal(objCount, 6);

  let entryCursor = headerLineEnd + 1;
  const parsedOffsets = [];
  for (let objNum = 0; objNum < objCount; objNum += 1) {
    const entry = pdfText.slice(entryCursor, entryCursor + 20);
    assert.equal(entry.length, 20);
    entryCursor += 20;

    if (objNum === 0) {
      assert.equal(entry, '0000000000 65535 f \n');
      parsedOffsets.push(0);
    } else {
      assert.match(entry, /^\d{10} 00000 n \n$/);
      const objOffset = Number.parseInt(entry.slice(0, 10), 10);
      assert.ok(pdfText.startsWith(`${objNum} 0 obj\n`, objOffset));
      parsedOffsets.push(objOffset);
    }
  }

  assert.ok(
    pdfText
      .slice(entryCursor)
      .startsWith('trailer\n<< /Size 6 /Root 1 0 R >>\n'),
  );

  const obj5Offset = parsedOffsets[5];
  const obj5End = pdfText.indexOf('\nendobj\n', obj5Offset);
  assert.ok(obj5End > obj5Offset);
  const obj5Slice = pdfText.slice(obj5Offset, obj5End);
  const lengthMatch = obj5Slice.match(/<< \/Length (\d+) >>/);
  assert.ok(lengthMatch);
  const declaredLength = Number.parseInt(lengthMatch[1], 10);

  const streamMarker = 'stream\n';
  const streamMarkerIdx = obj5Slice.indexOf(streamMarker);
  assert.ok(streamMarkerIdx > 0);
  const streamStart = obj5Offset + streamMarkerIdx + streamMarker.length;
  const endstreamIdx = pdfText.indexOf('\nendstream', streamStart);
  assert.ok(endstreamIdx > streamStart);

  const actualStreamBytes = buffer.subarray(streamStart, endstreamIdx);
  assert.equal(actualStreamBytes.length, declaredLength);
  const streamText = actualStreamBytes.toString('ascii');
  assert.ok(streamText.includes('SYNTHETIC TEST - NO MEDICAL DATA'));
  assert.ok(streamText.includes(RUN_ID_A));
});
