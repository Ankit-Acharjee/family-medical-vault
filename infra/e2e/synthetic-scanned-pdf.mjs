import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

/** One image-only PDF, drawn from fixed synthetic text rather than app content. */
export async function createSyntheticScannedPdf(page, runId) {
  if (typeof runId !== 'string' || !/^[a-f0-9]{32}$/.test(runId))
    throw Error('SCAN_FIXTURE_ID');
  const encoded = await page.evaluate((id) => {
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 400;
    const context = canvas.getContext('2d');
    if (!context) throw Error('SCAN_FIXTURE_CANVAS');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000000';
    context.font = 'bold 48px Arial';
    context.fillText('SYNTHETIC TEST - NO MEDICAL DATA', 60, 140);
    context.font = '32px Arial';
    context.fillText('Run ID: ' + id, 60, 240);
    return canvas.toDataURL('image/jpeg', 0.98);
  }, runId);
  const prefix = 'data:image/jpeg;base64,';
  if (
    typeof encoded !== 'string' ||
    !encoded.startsWith(prefix) ||
    encoded.length > 1_400_000
  )
    throw Error('SCAN_FIXTURE_JPEG');
  const image = Buffer.from(encoded.slice(prefix.length), 'base64');
  if (
    image.length < 100 ||
    image.length > 1024 * 1024 ||
    !image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
    !image.subarray(-2).equals(Buffer.from([0xff, 0xd9]))
  )
    throw Error('SCAN_FIXTURE_JPEG');

  const ascii = (value) => Buffer.from(value, 'ascii');
  const content = ascii('q 800 0 0 200 0 0 cm /Im0 Do Q');
  const objects = [
    ascii('<< /Type /Catalog /Pages 2 0 R >>'),
    ascii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    ascii(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 200] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>',
    ),
    Buffer.concat([
      ascii(
        `<< /Type /XObject /Subtype /Image /Width 1600 /Height 400 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`,
      ),
      image,
      ascii('\nendstream'),
    ]),
    Buffer.concat([
      ascii(`<< /Length ${content.length} >>\nstream\n`),
      content,
      ascii('\nendstream'),
    ]),
  ];
  const chunks = [ascii('%PDF-1.4\n')];
  const offsets = [];
  let position = chunks[0].length;
  for (let index = 0; index < objects.length; index++) {
    offsets.push(position);
    const object = Buffer.concat([
      ascii(`${index + 1} 0 obj\n`),
      objects[index],
      ascii('\nendobj\n'),
    ]);
    chunks.push(object);
    position += object.length;
  }
  const entries = offsets
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('');
  chunks.push(
    ascii(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF\n`,
    ),
  );
  const buffer = Buffer.concat(chunks);
  return {
    name: `FMV_E2E_${runId}.pdf`,
    mimeType: 'application/pdf',
    buffer,
    sha256: createHash('sha256').update(buffer).digest('hex'),
  };
}
