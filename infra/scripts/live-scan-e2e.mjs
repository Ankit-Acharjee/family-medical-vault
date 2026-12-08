import process from 'node:process';
import console from 'node:console';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { textMain } from './live-text-e2e.mjs';
import { savedTextMatches, validateTextResult } from '../e2e/text-policy.mjs';
import { createSyntheticScannedPdf } from '../e2e/synthetic-scanned-pdf.mjs';

export const scanSnapshotMatches = (value, sha) =>
  savedTextMatches(
    value,
    sha,
    'pdf-page-ocr',
    'pdfjs-6.5.438+tesseract-7.0.0+eng-1.0.0',
    'selected-page',
  );
export const validateScanResult = (value, completed) =>
  validateTextResult(value, completed) && value.embeddedTextAbsent === true;
export async function scanMain(args = process.argv.slice(2)) {
  return textMain(args, {
    scope: 'local-scanned-pdf-saved-text',
    journalName: '.local/live-scan-run.json',
    createFixture: createSyntheticScannedPdf,
    savedMatches: scanSnapshotMatches,
    validateResult: validateScanResult,
    runJourney: async (options) =>
      (await import('../../apps/web/e2e-live/ocr-journey.mjs')).runOcrJourney({
        ...options,
        scannedPdf: true,
      }),
  });
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  scanMain()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.log(
        'Scanned PDF test unavailable or prior run requires review; no private values printed.',
      );
      process.exitCode = 1;
    });
}
