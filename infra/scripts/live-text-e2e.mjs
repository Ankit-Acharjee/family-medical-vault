import process from 'node:process';
import console from 'node:console';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import {
  main,
  privateEnvironment,
  signInAndCheck,
  signOut,
  readJson,
} from './live-e2e.mjs';
import { parseLiveArgs, validateCredentialFile } from '../e2e/live-policy.mjs';
import { validateDelegate } from '../e2e/access-policy.mjs';
import { createPrivateJournal } from '../e2e/private-journal.mjs';
import {
  textSteps,
  savedTextMatches,
  validateTextResult,
} from '../e2e/text-policy.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export async function textMain(args = process.argv.slice(2), variant = null) {
  const mode = parseLiveArgs(args);
  if (mode === 'help') {
    console.log(
      'Saved-text acceptance: --check or separately approved --run --confirm-development-writes; uses only harmless generated PDF text and no external processing.',
    );
    return 0;
  }
  if (mode === 'init' || args.includes('--create-test-profile'))
    throw Error('TEXT_ARGUMENTS');
  const owner = validateCredentialFile(
    await privateEnvironment(resolve(root, '.local/live-e2e.env')),
  );
  const delegate = validateDelegate(
    await privateEnvironment(resolve(root, '.local/live-access-e2e.env')),
    owner.email,
  );
  const journal = createPrivateJournal(
    resolve(root, variant?.journalName ?? '.local/live-text-run.json'),
  );
  if (mode === 'run') journal.assertFresh();
  return main(args, {
    scope: variant?.scope ?? 'local-pdf-saved-text',
    ...(variant?.createFixture ? { createFixture: variant.createFixture } : {}),
    steps: textSteps,
    validateResult: variant?.validateResult ?? validateTextResult,
    run: async ({
      ownerPage,
      recipientPage: delegatePage,
      baseURL,
      fixture,
      onStep,
    }) => {
      let record,
        documentId = null,
        sourceContext = null,
        delegateClosed = false,
        unexpectedNetwork = false;
      const request = async (page, path, body) => {
        let headers = { 'Cache-Control': 'no-store' };
        if (body !== undefined) {
          const boot = await readJson(page, '/api/auth/bootstrap');
          if (typeof boot.csrf !== 'string') throw Error('TEXT_CSRF');
          headers = {
            ...headers,
            Origin: baseURL,
            'Content-Type': 'application/json',
            'X-CSRF-Token': boot.csrf,
          };
        }
        return page.request.fetch(baseURL + path, {
          method: body === undefined ? 'GET' : 'POST',
          headers,
          ...(body === undefined ? {} : { data: body }),
          timeout: 90000,
          maxRedirects: 0,
        });
      };
      const denied = async (page, path, body) => {
        const r = await request(page, path, body);
        const code = r.status();
        await r.dispose();
        if (code !== 404) throw Error('TEXT_DENIAL');
      };
      try {
        await signInAndCheck(
          delegatePage,
          baseURL,
          delegate,
          'FMV E2E DELEGATE',
        );
        const own = (await readJson(ownerPage, '/api/auth/person')).person,
          other = (await readJson(delegatePage, '/api/auth/person')).person;
        if (
          !uuid.test(own?.id ?? '') ||
          !uuid.test(other?.id ?? '') ||
          own.id === other.id ||
          own.displayName !== 'FMV E2E OWNER' ||
          other.displayName !== 'FMV E2E DELEGATE'
        )
          throw Error('TEXT_IDENTITIES');
        const patientPath = '/api/patients/' + encodeURIComponent(own.id);
        record = {
          version: 1,
          status: 'started',
          scope: variant?.scope ?? 'saved-text',
          ownerPersonId: own.id,
          delegatePersonId: other.id,
          fixtureName: fixture.name,
          fixtureSha256: fixture.sha256,
          documentId: null,
          revision: 0,
          step: 'upload',
          leftInTrash: false,
        };
        journal.write(record);
        const observe = (r) => {
          try {
            const url = new URL(r.url());
            if (
              ['http:', 'https:'].includes(url.protocol) &&
              url.origin !== baseURL
            )
              unexpectedNetwork = true;
            if (
              r.method() === 'POST' &&
              r.url() === baseURL + patientPath + '/uploads'
            ) {
              const b = r.postDataJSON();
              if (
                b?.title === fixture.name &&
                b.sha256 === fixture.sha256 &&
                b.bytes === fixture.buffer.length &&
                b.mimeType === fixture.mimeType &&
                typeof b.idempotencyKey === 'string'
              ) {
                record.uploadRequest = b;
                journal.write(record);
              }
            } else if (
              documentId &&
              r.method() === 'PUT' &&
              r.url() ===
                baseURL +
                  patientPath +
                  '/documents/' +
                  documentId +
                  '/extraction'
            ) {
              const b = r.postDataJSON();
              if (
                b?.sourceSha256 === fixture.sha256 &&
                typeof b.requestId === 'string'
              ) {
                record.saveAttempt = {
                  requestId: b.requestId,
                  expectedRevision: b.expectedRevision,
                  lifecycleVersion: b.lifecycleVersion,
                  sourceSha256: b.sourceSha256,
                };
                journal.write(record);
              }
            }
          } catch {
            /* never expose request payloads */
          }
        };
        ownerPage.context().on('request', observe);
        const search = async () => {
          const r = await request(
            ownerPage,
            patientPath + '/documents/search',
            { query: 'SYNTHETIC' },
          );
          try {
            if (!r.ok()) throw Error('TEXT_SEARCH');
            const v = await r.json();
            if (!Array.isArray(v.documentIds) || v.truncated !== false)
              throw Error('TEXT_SEARCH');
            return v.documentIds;
          } finally {
            await r.dispose();
          }
        };
        const inspect = async (phase) => {
          if (unexpectedNetwork) throw Error('TEXT_EXTERNAL_REQUEST');
          if (phase === 'uploaded') {
            const d = await readJson(ownerPage, patientPath + '/documents');
            if (
              !Array.isArray(d.documents) ||
              d.documents.length !== 1 ||
              d.documents[0].title !== fixture.name ||
              !uuid.test(d.documents[0].id) ||
              !record.uploadRequest
            )
              throw Error('TEXT_FIXTURE');
            documentId = d.documents[0].id;
            record.documentId = documentId;
            journal.write(record);
          }
          if (!documentId) throw Error('TEXT_FIXTURE');
          const path = patientPath + '/documents/' + documentId + '/extraction';
          if (phase === 'uploaded' || phase === 'extracted') {
            const value = await readJson(ownerPage, path);
            if (
              value.snapshot !== null ||
              value.context?.revision !== 0 ||
              value.context?.canSave !== true ||
              value.context?.sourceSha256 !== fixture.sha256 ||
              !Number.isSafeInteger(value.context?.lifecycleVersion)
            )
              throw Error('TEXT_INITIAL_SOURCE');
            if (
              sourceContext &&
              sourceContext.lifecycleVersion !== value.context.lifecycleVersion
            )
              throw Error('TEXT_SOURCE_CHANGED');
            sourceContext = value.context;
            record.lifecycleVersion = sourceContext.lifecycleVersion;
            journal.write(record);
            await denied(delegatePage, path);
          } else if (phase === 'not_indexed') {
            if ((await search()).length !== 0)
              throw Error('TEXT_UNSAVED_MATCH');
          } else if (
            ['saved', 'reopened', 'search', 'integrity'].includes(phase)
          ) {
            const value = await readJson(ownerPage, path);
            if (
              !(variant?.savedMatches ?? savedTextMatches)(
                value,
                fixture.sha256,
              ) ||
              value.context.lifecycleVersion !== sourceContext.lifecycleVersion
            )
              throw Error('TEXT_SAVED_SOURCE');
            record.revision = 1;
            journal.write(record);
            await denied(delegatePage, path);
            if (phase === 'search') {
              const hits = await search();
              if (hits.length !== 1 || hits[0] !== documentId)
                throw Error('TEXT_SAVED_SEARCH');
              await denied(delegatePage, patientPath + '/documents/search', {
                query: 'SYNTHETIC',
              });
            }
            if (phase === 'integrity') {
              const docs = await readJson(
                ownerPage,
                patientPath + '/documents',
              );
              const d = docs.documents?.find((d) => d.id === documentId);
              if (
                !d ||
                d.title !== fixture.name ||
                d.bytes !== fixture.buffer.length ||
                d.mimeType !== fixture.mimeType
              )
                throw Error('TEXT_ORIGINAL_CHANGED');
            }
          } else if (phase === 'trashed') {
            const trash = await readJson(ownerPage, patientPath + '/trash');
            if (
              !trash.documents?.some(
                (d) => d.id === documentId && d.title === fixture.name,
              ) ||
              (await search()).length
            )
              throw Error('TEXT_TRASH');
            await denied(ownerPage, path);
            await denied(delegatePage, path);
            record.leftInTrash = true;
            record.status = 'completed';
            journal.write(record);
          } else throw Error('TEXT_PHASE');
        };
        try {
          const runTextJourney =
            variant?.runJourney ??
            (await import('../../apps/web/e2e-live/text-journey.mjs'))
              .runTextJourney;
          const result = await runTextJourney({
            ownerPage,
            baseURL,
            fixture,
            inspect,
            onStep: (step) => {
              record.step = step;
              journal.write(record);
              onStep(step);
            },
          });
          delegateClosed = await signOut(delegatePage, baseURL);
          return {
            ...result,
            delegateSessionClosed: delegateClosed,
            localProcessingOnly: !unexpectedNetwork,
          };
        } finally {
          ownerPage.context().off('request', observe);
        }
      } catch (e) {
        if (record) {
          record.status = record.leftInTrash ? 'completed' : 'needs_review';
          journal.write(record);
        }
        throw e;
      } finally {
        if (!delegateClosed)
          console.log(
            JSON.stringify({
              delegateSessionClosed: await signOut(delegatePage, baseURL).catch(
                () => false,
              ),
            }),
          );
      }
    },
  });
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  textMain()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.log(
        'Saved-text test unavailable or prior run requires review; no private values printed.',
      );
      process.exitCode = 1;
    });
}
