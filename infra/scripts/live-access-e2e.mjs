import process from 'node:process';
import console from 'node:console';
import { fileURLToPath, pathToFileURL, URL, URLSearchParams } from 'node:url';
import { resolve } from 'node:path';
import {
  createPrivateJournal,
  uploadJournalEntry,
} from '../e2e/private-journal.mjs';
import {
  argumentRefusal,
  main,
  privateEnvironment,
  signInAndCheck,
  signOut,
  readJson,
} from './live-e2e.mjs';
import { parseLiveArgs, validateCredentialFile } from '../e2e/live-policy.mjs';
import {
  accessSteps,
  validateDelegate,
  validateAccessResult,
  exactViewScope,
  accessBaseline,
} from '../e2e/access-policy.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export async function accessMain(args = process.argv.slice(2), variant = null) {
  const accessJournal = createPrivateJournal(
    resolve(root, variant?.journalName ?? '.local/live-access-run.json'),
  );
  const saveJournal = accessJournal.write;
  const matchesScope = variant?.matchesScope ?? exactViewScope;
  let mode;
  try {
    mode = parseLiveArgs(args);
    if (mode === 'init' || args.includes('--create-test-profile'))
      throw Error('ACCESS_ARGUMENTS');
  } catch (error) {
    console.log(argumentRefusal(error));
    return 1;
  }
  if (mode === 'help') {
    console.log(
      variant?.help ??
        'Live access test: --check (local only) or --run --confirm-development-writes. Requires separately approved document View-only invitation test.',
    );
    return 0;
  }
  const ownerCredentials = validateCredentialFile(
    await privateEnvironment(resolve(root, '.local/live-e2e.env')),
  );
  const delegate = validateDelegate(
    await privateEnvironment(resolve(root, '.local/live-access-e2e.env')),
    ownerCredentials.email,
  );
  // This file never contains a capability, credential, original file body or provider token.
  if (mode === 'run') accessJournal.assertFresh();

  return main(args, {
    scope: variant?.scope ?? 'two-account-document-view',
    steps: variant?.steps ?? accessSteps,
    validateResult: variant?.validateResult ?? validateAccessResult,
    run: async ({
      ownerPage,
      recipientPage: delegatePage,
      baseURL,
      fixture,
      onStep,
    }) => {
      let delegateClosed = false,
        record,
        reservation = null,
        documentId = null;
      const editedTitle = variant?.editedTitle
        ? variant.editedTitle(fixture.name)
        : null;
      const currentTitle = () => (record?.renamed ? editedTitle : fixture.name);
      const scopePath = (id) => `/api/patients/${encodeURIComponent(id)}`;
      const status = async (page, path, expected, body, method = 'POST') => {
        let headers = { 'Cache-Control': 'no-store' };
        if (body !== undefined) {
          const boot = await readJson(page, '/api/auth/bootstrap');
          if (typeof boot.csrf !== 'string') throw Error('ACCESS_CSRF');
          headers = {
            ...headers,
            Origin: baseURL,
            'Content-Type': 'application/json',
            'X-CSRF-Token': boot.csrf,
          };
        }
        const response = await page.request.fetch(baseURL + path, {
          method: body === undefined ? 'GET' : method,
          headers,
          ...(body === undefined ? {} : { data: body }),
          timeout: 90000,
          maxRedirects: 0,
        });
        const actual = response.status();
        await response.dispose();
        if (actual !== expected) throw Error('ACCESS_EXPECTED_STATUS');
      };
      try {
        await signInAndCheck(
          delegatePage,
          baseURL,
          delegate,
          'FMV E2E DELEGATE',
        );
        const own = (await readJson(ownerPage, '/api/auth/person')).person;
        const other = (await readJson(delegatePage, '/api/auth/person')).person;
        if (
          !uuid.test(own?.id ?? '') ||
          !uuid.test(other?.id ?? '') ||
          own.id === other.id ||
          own.displayName !== 'FMV E2E OWNER' ||
          other.displayName !== 'FMV E2E DELEGATE'
        )
          throw Error('ACCESS_IDENTITIES');
        const accessPath = scopePath(own.id) + '/access';
        const initial = await readJson(ownerPage, accessPath);
        const baseline = accessBaseline(initial);
        record = {
          version: 1,
          status: 'started',
          ownerPersonId: own.id,
          delegatePersonId: other.id,
          fixtureName: fixture.name,
          fixtureSha256: fixture.sha256,
          ...(editedTitle ? { editedTitle, renamed: false } : {}),
          documentId: null,
          invitationId: null,
          grantId: null,
          step: 'upload',
          leftInTrash: false,
          grantRevoked: false,
        };
        saveJournal(record);
        const observe = (request) => {
          if (
            request.method() !== 'POST' ||
            request.url() !== baseURL + scopePath(own.id) + '/uploads'
          )
            return;
          try {
            const body = request.postDataJSON();
            if (
              body?.title === fixture.name &&
              body.mimeType === fixture.mimeType &&
              body.bytes === fixture.buffer.length &&
              body.sha256 === fixture.sha256 &&
              typeof body.idempotencyKey === 'string'
            ) {
              reservation = body;
              record.uploadRequest = uploadJournalEntry(body);
              saveJournal(record);
            }
          } catch {
            /* observer never prints payloads */
          }
        };
        const observeTitle = (request) => {
          if (
            !editedTitle ||
            !documentId ||
            request.method() !== 'PATCH' ||
            request.url() !==
              baseURL + scopePath(own.id) + `/documents/${documentId}/title`
          )
            return;
          try {
            const body = request.postDataJSON();
            if (body?.title === editedTitle) {
              record.titleAttempt = { title: editedTitle };
              saveJournal(record);
            }
          } catch {
            /* never expose request bodies */
          }
        };
        ownerPage.on('request', observe);
        delegatePage.on('request', observeTitle);
        const exactAccess = async () => {
          const value = await readJson(ownerPage, accessPath);
          if (!Array.isArray(value.invitations) || !Array.isArray(value.grants))
            throw Error('ACCESS_SHAPE');
          return {
            invitations: value.invitations.filter(
              (i) => !baseline.invitationIds.includes(i.id),
            ),
            grants: value.grants.filter(
              (g) => !baseline.grantIds.includes(g.id),
            ),
          };
        };
        const deny = async () => {
          await status(delegatePage, scopePath(own.id) + '/documents', 404);
          await status(
            delegatePage,
            scopePath(own.id) + `/documents/${documentId}/preview`,
            404,
          );
          await status(
            delegatePage,
            scopePath(own.id) + `/documents/${documentId}/download`,
            404,
          );
        };
        const checkRevokedEdit = async () => {
          if (editedTitle)
            await status(
              delegatePage,
              scopePath(own.id) + `/documents/${documentId}/title`,
              404,
              { title: currentTitle() },
              'PATCH',
            );
        };
        const inspect = async (phase, data) => {
          if (phase === 'uploaded') {
            const docs = await readJson(
              ownerPage,
              scopePath(own.id) + '/documents',
            );
            if (
              !Array.isArray(docs.documents) ||
              docs.documents.length !== 1 ||
              docs.documents[0].title !== fixture.name ||
              !uuid.test(docs.documents[0].id) ||
              !reservation
            )
              throw Error('ACCESS_FIXTURE');
            documentId = docs.documents[0].id;
            record.documentId = documentId;
            saveJournal(record);
            return { documentId };
          }
          if (!documentId) throw Error('ACCESS_FIXTURE_MISSING');
          if (phase === 'private_default' || phase === 'claimed') {
            await deny();
            if (phase === 'claimed') {
              const a = await exactAccess();
              const i = a.invitations.find((i) => i.id === record.invitationId);
              if (
                !i ||
                i.state !== 'claimed' ||
                i.recipientPersonId !== other.id ||
                !matchesScope(i, documentId) ||
                a.grants.length
              )
                throw Error('ACCESS_CLAIM');
            }
          } else if (phase === 'invited') {
            const link = new URL(data?.link);
            const params = new URLSearchParams(
              link.hash.slice('#family-access?'.length),
            );
            if (
              link.origin !== baseURL ||
              link.pathname !== '/' ||
              link.search ||
              !link.hash.startsWith('#family-access?') ||
              [...params.keys()].length !== 1 ||
              !/^[-_A-Za-z0-9]{20,256}$/.test(params.get('invite') ?? '')
            )
              throw Error('ACCESS_LINK');
            const a = await exactAccess();
            const i = a.invitations[0];
            if (
              a.invitations.length !== 1 ||
              a.grants.length ||
              !uuid.test(i?.id ?? '') ||
              i.state !== 'pending' ||
              !matchesScope(i, documentId) ||
              !Number.isFinite(Date.parse(i.expiresAt)) ||
              Date.parse(i.expiresAt) <= Date.now() ||
              Date.parse(i.expiresAt) > Date.now() + 3600000 + 15000
            )
              throw Error('ACCESS_INVITATION');
            record.invitationId = i.id;
            saveJournal(record);
          } else if (phase === 'approved') {
            const a = await exactAccess();
            const i = a.invitations.find((i) => i.id === record.invitationId);
            const g = a.grants[0];
            if (
              i?.state !== 'accepted' ||
              !matchesScope(i, documentId) ||
              i.recipientPersonId !== other.id ||
              a.grants.length !== 1 ||
              !uuid.test(g?.id ?? '') ||
              g.recipientPersonId !== other.id ||
              g.revokedAt ||
              !matchesScope(g, documentId) ||
              !g.expiresAt ||
              !Number.isFinite(Date.parse(g.expiresAt)) ||
              Date.parse(g.expiresAt) <= Date.now() ||
              Date.parse(g.expiresAt) > Date.parse(i.expiresAt)
            )
              throw Error('ACCESS_APPROVAL');
            record.grantId = g.id;
            saveJournal(record);
          } else if (phase === 'authorized' || phase === 'renamed') {
            if (!editedTitle) throw Error('ACCESS_PHASE');
            const expectedTitle =
              phase === 'renamed' ? editedTitle : fixture.name;
            const docs = await readJson(
              delegatePage,
              scopePath(own.id) + '/documents',
            );
            const row = docs.documents?.find((d) => d.id === documentId);
            if (
              docs.documents?.length !== 1 ||
              !row ||
              row.title !== expectedTitle ||
              row.originalTitle !== fixture.name ||
              row.bytes !== fixture.buffer.length ||
              row.mimeType !== fixture.mimeType ||
              row.canView !== true ||
              row.canEdit !== true ||
              row.canExport !== true
            )
              throw Error('ACCESS_EDIT_EXPORT');
            const roster = await readJson(delegatePage, '/api/patients');
            const patient = roster.patients?.find((p) => p.id === own.id);
            if (
              !patient ||
              !Array.isArray(patient.capabilities) ||
              patient.capabilities.length !== 3 ||
              !['view', 'edit', 'export'].every((action) =>
                patient.capabilities.some(
                  (c) =>
                    c.action === action &&
                    c.scope?.kind === 'document' &&
                    c.scope.documentId === documentId,
                ),
              )
            )
              throw Error('ACCESS_CAPABILITIES');
            await status(delegatePage, accessPath, 404);
            if (!reservation) throw Error('ACCESS_FIXTURE');
            await status(
              delegatePage,
              scopePath(own.id) + '/uploads',
              404,
              reservation,
            );
            if (phase === 'renamed') {
              const ownDocs = await readJson(
                ownerPage,
                scopePath(own.id) + '/documents',
              );
              const original = ownDocs.documents?.find(
                (d) => d.id === documentId,
              );
              if (
                !record.titleAttempt ||
                original?.title !== editedTitle ||
                original.originalTitle !== fixture.name ||
                original.bytes !== fixture.buffer.length ||
                original.mimeType !== fixture.mimeType
              )
                throw Error('ACCESS_ORIGINAL_CHANGED');
              record.renamed = true;
              saveJournal(record);
            }
          } else if (phase === 'view_only') {
            const docs = await readJson(
              delegatePage,
              scopePath(own.id) + '/documents',
            );
            const d = docs.documents?.find((d) => d.id === documentId);
            if (
              !d ||
              d.canView !== true ||
              d.canExport !== false ||
              d.canEdit !== false ||
              docs.documents.length !== 1
            )
              throw Error('ACCESS_VIEW_ONLY');
            const roster = await readJson(delegatePage, '/api/patients');
            const patient = roster.patients?.find((p) => p.id === own.id);
            if (
              !patient ||
              patient.capabilities.length !== 1 ||
              patient.capabilities[0].action !== 'view' ||
              patient.capabilities[0].scope?.kind !== 'document' ||
              patient.capabilities[0].scope.documentId !== documentId
            )
              throw Error('ACCESS_CAPABILITIES');
            await status(
              delegatePage,
              scopePath(own.id) + `/documents/${documentId}/preview`,
              200,
            );
            await status(
              delegatePage,
              scopePath(own.id) + `/documents/${documentId}/download`,
              404,
            );
            await status(delegatePage, accessPath, 404);
            // Valid no-op title and exact existing idempotency key avoid new data even if a denial regresses.
            await status(
              delegatePage,
              scopePath(own.id) + `/documents/${documentId}/title`,
              404,
              { title: fixture.name },
              'PATCH',
            );
            await status(
              delegatePage,
              scopePath(own.id) + '/uploads',
              404,
              reservation,
            );
          } else if (
            phase === 'revoked' ||
            phase === 'revoked_access' ||
            phase === 'trashed'
          ) {
            const a = await exactAccess();
            const g = a.grants.find((g) => g.id === record.grantId);
            if (
              !g?.revokedAt ||
              g.recipientPersonId !== other.id ||
              !matchesScope(g, documentId)
            )
              throw Error('ACCESS_REVOCATION');
            record.grantRevoked = true;
            saveJournal(record);
            await deny();
            await checkRevokedEdit();
            if (phase === 'revoked_access') {
              const list = await readJson(delegatePage, '/api/patients');
              if (list.patients?.some((p) => p.id === own.id))
                throw Error('ACCESS_STALE_PATIENT');
            }
            if (phase === 'trashed') {
              const trash = await readJson(
                ownerPage,
                scopePath(own.id) + '/trash',
              );
              if (
                !trash.documents?.some(
                  (d) => d.id === documentId && d.title === currentTitle(),
                )
              )
                throw Error('ACCESS_TRASH');
              record.leftInTrash = true;
              record.status = 'completed';
              saveJournal(record);
            }
          } else throw Error('ACCESS_PHASE');
        };
        try {
          const { runAccessJourney } =
            await import('../../apps/web/e2e-live/access-journey.mjs');
          const result = await runAccessJourney({
            ownerPage,
            delegatePage,
            baseURL,
            fixture,
            ...(editedTitle ? { editExport: true, editedTitle } : {}),
            ownerPersonId: own.id,
            delegatePersonId: other.id,
            inspect,
            onStep: (step) => {
              record.step = step;
              saveJournal(record);
              return onStep(step);
            },
          });
          delegateClosed = await signOut(delegatePage, baseURL);
          return { ...result, delegateSessionClosed: delegateClosed };
        } finally {
          ownerPage.off('request', observe);
          delegatePage.off('request', observeTitle);
        }
      } catch (error) {
        // Keep the exact journal for reconciliation; never replay uncertain mutations.
        if (record) {
          record.status =
            record.leftInTrash && record.grantRevoked
              ? 'completed'
              : 'needs_review';
          saveJournal(record);
        }
        throw error;
      } finally {
        if (!delegateClosed) {
          const closed = await signOut(delegatePage, baseURL).catch(
            () => false,
          );
          console.log(JSON.stringify({ delegateSessionClosed: closed }));
        }
      }
    },
  });
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  accessMain()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.log(
        'Access test unavailable or prior run requires review; no private values printed.',
      );
      process.exitCode = 1;
    });
}
