import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { createSyntheticScannedPdf } from '../e2e/synthetic-scanned-pdf.mjs';

const runId = 'a'.repeat(32);
function jpeg() {
  const bytes = Buffer.alloc(128, 0x87);
  Buffer.from([0xff, 0xd8, 0xff]).copy(bytes);
  Buffer.from([0xff, 0xd9]).copy(bytes, bytes.length - 2);
  return bytes;
}
const pageFor = (bytes) => ({
  evaluate: async () => 'data:image/jpeg;base64,' + bytes.toString('base64'),
});

test('scan fixture refuses invalid run IDs before evaluating the browser', async () => {
  let calls = 0;
  const page = { evaluate: async () => calls++ };
  for (const id of [null, 'wrong', 'A'.repeat(32), 'a'.repeat(33)])
    await assert.rejects(createSyntheticScannedPdf(page, id));
  assert.equal(calls, 0);
});

test('scan fixture refuses non-JPEG, short, oversized and truncated images', async () => {
  await assert.rejects(
    createSyntheticScannedPdf(
      { evaluate: async () => 'data:image/png;base64,AAAA' },
      runId,
    ),
  );
  for (const bytes of [
    Buffer.alloc(10),
    Buffer.alloc(100),
    jpeg().subarray(0, 127),
    Buffer.alloc(1024 * 1024 + 1),
  ])
    await assert.rejects(createSyntheticScannedPdf(pageFor(bytes), runId));
});

test('scan PDF preserves binary JPEG bytes and has exact stream lengths and xref offsets', async () => {
  const image = jpeg();
  const fixture = await createSyntheticScannedPdf(pageFor(image), runId);
  const pdf = fixture.buffer;
  const text = pdf.toString('latin1');
  assert.equal(fixture.name, `FMV_E2E_${runId}.pdf`);
  assert.equal(fixture.mimeType, 'application/pdf');
  assert.equal(fixture.sha256, createHash('sha256').update(pdf).digest('hex'));
  assert.match(text, /\/Count 1/);
  assert.match(text, /\/MediaBox \[0 0 800 200\]/);
  assert.match(text, /\/Filter \/DCTDecode/);
  const imageHeader = `/Length ${image.length} >>\nstream\n`;
  const imageStart = pdf.indexOf(Buffer.from(imageHeader)) + imageHeader.length;
  assert.ok(imageStart >= imageHeader.length);
  assert.deepEqual(pdf.subarray(imageStart, imageStart + image.length), image);
  assert.equal(
    pdf
      .subarray(imageStart + image.length, imageStart + image.length + 10)
      .toString('ascii'),
    '\nendstream',
  );
  const content = 'q 800 0 0 200 0 0 cm /Im0 Do Q';
  assert.ok(
    text.includes(
      `/Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    ),
  );
  assert.equal(text.includes('SYNTHETIC TEST'), false);
  assert.equal(text.includes(runId), false);
  assert.equal(text.includes('/Font'), false);
  assert.equal(/\b(?:BT|Tj|TJ)\b/.test(text), false);
  const start = Number(/startxref\n(\d+)\n%%EOF/.exec(text)[1]);
  assert.equal(pdf.subarray(start, start + 5).toString('ascii'), 'xref\n');
  const rows = text.slice(start).split('\n');
  assert.equal(rows[1], '0 6');
  for (let object = 1; object <= 5; object++) {
    const offset = Number(rows[object + 2].slice(0, 10));
    assert.equal(
      pdf.subarray(offset, offset + 7).toString('ascii'),
      `${object} 0 obj`,
    );
  }
  const second = await createSyntheticScannedPdf(pageFor(image), runId);
  assert.deepEqual(second.buffer, pdf);
  assert.equal(second.sha256, fixture.sha256);
});
