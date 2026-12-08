import process from 'node:process';
import console from 'node:console';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { textMain } from './live-text-e2e.mjs';
import { savedTextMatches } from '../e2e/text-policy.mjs';
import { createSyntheticImage } from '../e2e/synthetic-image.mjs';

export async function ocrMain(args = process.argv.slice(2)) {
  return textMain(args, {
    scope: 'local-image-ocr-saved-text',
    journalName: '.local/live-ocr-run.json',
    createFixture: createSyntheticImage,
    savedMatches: (value, sha) =>
      savedTextMatches(value, sha, 'image-ocr', 'tesseract-7.0.0+eng-1.0.0'),
    runJourney: async (options) =>
      (await import('../../apps/web/e2e-live/ocr-journey.mjs')).runOcrJourney(
        options,
      ),
  });
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  ocrMain()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.log(
        'Local OCR test unavailable or prior run requires review; no private values printed.',
      );
      process.exitCode = 1;
    });
}
