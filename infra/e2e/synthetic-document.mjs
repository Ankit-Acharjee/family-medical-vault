import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

const RUN_ID_RE = /^[a-f0-9]{32}$/;

function formatXrefEntry(offset, generation, kind) {
  return `${String(offset).padStart(10, '0')} ${String(generation).padStart(5, '0')} ${kind} \n`;
}

/**
 * Create a deterministic, minimal one-page PDF fixture containing only synthetic test markers.
 * @param {string} runId 32-character lowercase hex identifier
 * @returns {{ name: string, mimeType: 'application/pdf', buffer: Buffer, sha256: string }}
 */
export function createSyntheticDocument(runId) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) {
    throw new TypeError('runId must be a 32-character lowercase hex string');
  }

  const streamBody = [
    'BT',
    '/F1 12 Tf',
    '72 720 Td',
    '(SYNTHETIC TEST - NO MEDICAL DATA) Tj',
    '0 -20 Td',
    `(Run ID: ${runId}) Tj`,
    'ET',
  ].join('\n');
  const streamLength = Buffer.byteLength(streamBody, 'ascii');

  const objectBodies = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${streamLength} >>\nstream\n${streamBody}\nendstream`,
  ];

  const chunks = [Buffer.from('%PDF-1.4\n', 'ascii')];
  let offset = chunks[0].length;
  const offsets = [];

  for (let i = 0; i < objectBodies.length; i += 1) {
    offsets.push(offset);
    const objChunk = Buffer.from(
      `${i + 1} 0 obj\n${objectBodies[i]}\nendobj\n`,
      'ascii',
    );
    chunks.push(objChunk);
    offset += objChunk.length;
  }

  const xrefOffset = offset;
  const xrefRows = [
    formatXrefEntry(0, 65535, 'f'),
    ...offsets.map((objOffset) => formatXrefEntry(objOffset, 0, 'n')),
  ];
  const trailer = [
    `xref\n0 ${objectBodies.length + 1}\n`,
    xrefRows.join(''),
    `trailer\n<< /Size ${objectBodies.length + 1} /Root 1 0 R >>\n`,
    `startxref\n${xrefOffset}\n%%EOF\n`,
  ].join('');
  chunks.push(Buffer.from(trailer, 'ascii'));

  const buffer = Buffer.concat(chunks);
  const sha256 = createHash('sha256').update(buffer).digest('hex');

  return {
    name: `FMV_E2E_${runId}.pdf`,
    mimeType: 'application/pdf',
    buffer,
    sha256,
  };
}
