import process from 'node:process';
import console from 'node:console';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { accessMain } from './live-access-e2e.mjs';
import {
  editAccessSteps,
  exactEditExportScope,
  editedFixtureTitle,
  validateEditAccessResult,
} from '../e2e/edit-access-policy.mjs';
export async function editMain(args = process.argv.slice(2)) {
  return accessMain(args, {
    scope: 'two-account-document-edit-export',
    journalName: '.local/live-edit-run.json',
    steps: editAccessSteps,
    matchesScope: exactEditExportScope,
    editedTitle: editedFixtureTitle,
    validateResult: validateEditAccessResult,
    help: 'Live caregiver Edit/Export test: --check (local only) or --run --confirm-development-writes. Requires separately approved document Edit/Export invitation test.',
  });
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  editMain()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.log(
        'Caregiver Edit/Export test unavailable or prior run requires review; no private values printed.',
      );
      process.exitCode = 1;
    });
}
