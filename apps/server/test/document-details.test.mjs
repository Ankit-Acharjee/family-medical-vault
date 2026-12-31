import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { documentSetup, principals, pdf } from './support/document-fixture.mjs';
// HTTP/permission adapter tests; the native suite verifies SQL, locks and rollback.
async function setup(f) {
  const session = await f.login();
  const reserved = await f.request(
    'POST',
    f.path('uploads'),
    session,
    f.input(),
  );
  const upload = await reserved.json();
  await f.request(
    'PUT',
    f.path(`uploads/${upload.uploadId}/content`),
    session,
    pdf,
  );
  assert.equal(
    (
      await f.request(
        'POST',
        f.path(`uploads/${upload.uploadId}/finalize`),
        session,
        {},
      )
    ).status,
    201,
  );
  const id = upload.documentId;
  const path = f.path(`documents/${id}/details`);
  const input = (extra = {}) => ({
    requestId: randomUUID(),
    expectedRevision: 0,
    type: 'lab_report',
    documentDate: { date: '2026-11-14', role: 'report' },
    provider: 'Synthetic Laboratory',
    labels: ['annual'],
    origins: {
      type: { from: 'suggestion', suggestionRevision: 3, page: 1 },
      date: { from: 'suggestion', suggestionRevision: 3, page: 1 },
      provider: { from: 'entered' },
      labels: { from: 'entered' },
    },
    ...extra,
  });
  f.metadata.suggestionSnapshots.set(id, {
    revision: 3,
    suggestions: [
      {
        kind: 'type',
        value: 'Laboratory report',
        confidence: 'explicit',
        page: 1,
        excerpt: 'Laboratory report',
      },
      {
        kind: 'date',
        value: '14/11/2026',
        confidence: 'explicit',
        page: 1,
        excerpt: 'Report date: 14/11/2026',
        dateRole: 'Report date',
      },
    ],
  });
  const listed = async (who = session) =>
    (
      await (await f.request('GET', f.path('documents'), who)).json()
    ).documents.find((d) => d.id === id);
  const updates = () =>
    f.metadata.events.filter((e) => e.kind === 'document.details_updated');
  return { session, id, path, input, listed, updates };
}

test('owner accepts suggested values, replays idempotently and sees details in the list', async () =>
  documentSetup(async (f) => {
    const x = await setup(f);
    assert.equal((await x.listed()).details, undefined);
    const body = x.input();
    assert.equal((await f.request('PUT', x.path)).status, 401);
    assert.equal(
      (
        await f.request('PUT', x.path, x.session, body, {
          'X-CSRF-Token': undefined,
        })
      ).status,
      403,
    );
    const saved = await f.request('PUT', x.path, x.session, body);
    assert.equal(saved.status, 200);
    assert.equal(saved.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await saved.json(), { saved: true, revision: 1 });
    const replay = await f.request('PUT', x.path, x.session, body);
    assert.deepEqual(await replay.json(), { saved: true, revision: 1 });
    assert.equal(x.updates().length, 1, 'replay adds no second audit');
    assert.deepEqual((await x.listed()).details, {
      type: 'lab_report',
      documentDate: { date: '2026-11-14', role: 'report' },
      provider: 'Synthetic Laboratory',
      labels: ['annual'],
      revision: 1,
      fromSuggestion: {
        type: true,
        date: true,
        provider: false,
        labels: false,
      },
    });
    assert.equal(
      (await x.listed()).categoryName,
      'Unclassified',
      'details never move the access category',
    );
    assert.ok(!JSON.stringify(f.logs).includes('Synthetic Laboratory'));
    assert.ok(!JSON.stringify(f.metadata.events).includes('lab_report'));
    const cleared = await f.request(
      'PUT',
      x.path,
      x.session,
      x.input({
        expectedRevision: 1,
        type: null,
        documentDate: null,
        provider: null,
        labels: [],
        origins: {},
      }),
    );
    assert.deepEqual(await cleared.json(), { saved: true, revision: 2 });
    assert.equal((await x.listed()).details.type, null);
  }));

test('details require current View and Edit together; export-only rows omit details', async () =>
  documentSetup(async (f) => {
    const x = await setup(f);
    await f.request('PUT', x.path, x.session, x.input());
    const reader = await f.login(principals.caregiver.subject);
    const grant = f.access.grant({
      actions: ['view'],
      scope: { kind: 'document', documentId: x.id },
    });
    const next = () => x.input({ expectedRevision: 1 });
    assert.equal((await x.listed(reader)).details.revision, 1);
    for (const actions of [['view'], ['edit'], ['export'], ['upload']]) {
      grant.actions = actions;
      assert.equal(
        (await f.request('PUT', x.path, reader, next())).status,
        404,
        actions.join(),
      );
    }
    grant.actions = ['export'];
    const exportOnly = await x.listed(reader);
    assert.equal(exportOnly.canExport, true);
    assert.equal(exportOnly.details, undefined);
    grant.actions = ['view', 'edit'];
    assert.equal((await f.request('PUT', x.path, reader, next())).status, 200);
    assert.equal(x.updates().length, 2);
    grant.revokedAt = f.access.now;
    assert.equal(
      (await f.request('PUT', x.path, reader, x.input({ expectedRevision: 2 })))
        .status,
      404,
    );
    assert.equal(x.updates().length, 2, 'denied writes leave no audit');
    assert.equal(f.metadata.details.get(x.id).revision, 2);
    assert.equal(
      (
        await f.request(
          'PUT',
          x.path.replace(x.id, randomUUID()),
          x.session,
          x.input(),
        )
      ).status,
      404,
    );
  }));

test('stale revision, mismatched suggestion, bad input, Trash and storage failure are safe', async () =>
  documentSetup(async (f) => {
    const x = await setup(f);
    const status = async (body) =>
      (await f.request('PUT', x.path, x.session, body)).status;
    for (const bad of [
      { ...x.input(), extra: true },
      x.input({ type: 'diagnosis' }),
      x.input({ documentDate: { date: '2026-02-30', role: 'report' } }),
      x.input({ provider: 'Line\nbreak' }),
      x.input({ labels: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }),
      x.input({ origins: { type: { from: 'entered' } } }),
    ])
      assert.equal(await status(bad), 400);
    assert.equal(
      await status(
        x.input({ documentDate: { date: '2026-11-15', role: 'report' } }),
      ),
      409,
      'a suggestion origin must match the current saved suggestion',
    );
    assert.equal(
      await status(
        x.input({ documentDate: { date: '2026-11-14', role: 'collection' } }),
      ),
      409,
    );
    assert.equal(await status(x.input({ expectedRevision: 4 })), 409);
    assert.equal(f.metadata.details.size, 0);
    f.metadata.fail = 'audit';
    const failed = await f.request('PUT', x.path, x.session, x.input());
    assert.equal(failed.status, 503);
    assert.ok(!(await failed.text()).includes('sensitive'));
    assert.equal(f.metadata.details.size, 0, 'failed audit rolls back');
    f.metadata.fail = null;
    assert.equal(await status(x.input()), 200);
    assert.equal(
      (
        await f.request(
          'POST',
          f.path(`documents/${x.id}/trash`),
          x.session,
          {},
        )
      ).status,
      200,
    );
    assert.equal(await status(x.input({ expectedRevision: 1 })), 404);
  }));
