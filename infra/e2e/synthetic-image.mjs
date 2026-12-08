import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

/** Draw a harmless local printed-text fixture; never use page or patient content. */
export async function createSyntheticImage(page, runId) {
  if (typeof runId !== 'string' || !/^[a-f0-9]{32}$/.test(runId))
    throw Error('OCR_FIXTURE_ID');
  const encoded = await page.evaluate((id) => {
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 400;
    const context = canvas.getContext('2d');
    if (!context) throw Error('OCR_FIXTURE_CANVAS');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000000';
    context.font = 'bold 48px Arial';
    context.fillText('SYNTHETIC TEST - NO MEDICAL DATA', 60, 140);
    context.font = '32px Arial';
    context.fillText('Run ID: ' + id, 60, 240);
    return canvas.toDataURL('image/png');
  }, runId);
  if (
    typeof encoded !== 'string' ||
    !encoded.startsWith('data:image/png;base64,')
  )
    throw Error('OCR_FIXTURE_PNG');
  const buffer = Buffer.from(
    encoded.slice('data:image/png;base64,'.length),
    'base64',
  );
  if (
    buffer.length < 100 ||
    buffer.length > 1024 * 1024 ||
    !buffer
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    throw Error('OCR_FIXTURE_PNG');
  return {
    name: `FMV_E2E_${runId}.png`,
    mimeType: 'image/png',
    buffer,
    sha256: createHash('sha256').update(buffer).digest('hex'),
  };
}
