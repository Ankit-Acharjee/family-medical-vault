import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import pg from 'pg';
import { PrismaPersonStore } from '../../dist/identity/person.store.js';
import { PrismaAccessStore } from '../../dist/access/access.store.js';
import { PermissionService } from '../../dist/access/permission.service.js';
import { PrismaDocumentStore } from '../../dist/documents/document.store.js';
import { DocumentsService } from '../../dist/documents/documents.service.js';
import { DocumentIntake } from '../../dist/documents/intake.js';
import { MemoryObjectStore } from '../../dist/documents/memory-object-store.js';

// DOC-03 / DOC-05: descriptive details on real grants, constraints and
// transactions. All identities and content are synthetic.
export async function verifyDocumentDetails(runtimeUrl, owner, insertGrant) {
  const runtime = new pg.Client({ connectionString: runtimeUrl.href });
  const people = new PrismaPersonStore(runtimeUrl.href);
  const access = new PrismaAccessStore(runtimeUrl.href);
  const store = new PrismaDocumentStore(runtimeUrl.href);
  await runtime.connect();
  try {
    const principal = {
      issuer: 'https://details.example.test',
      subject: randomUUID(),
    };
    const reader = { ...principal, subject: randomUUID() };
    const patient = await people.create(principal, 'Synthetic details owner');
    const recipient = await people.create(reader, 'Synthetic details reader');
    const account = async (id) =>
      (
        await runtime.query(
          'SELECT owner_account_id FROM fmv.persons WHERE id=$1::uuid',
          [id],
        )
      ).rows[0].owner_account_id;
    const ownerAccountId = await account(patient.id);
    const readerAccountId = await account(recipient.id);
    const permissions = new PermissionService(access);
    const objects = new MemoryObjectStore();
    const service = new DocumentsService(permissions, store, objects);
    const intake = new DocumentIntake(store.asActor(ownerAccountId), objects);
    const authorize = (p, a, target) =>
      permissions.require(principal, p, a, target);
    const upload = async (label) => {
      const bytes = Buffer.from(`%PDF-1.7\nSynthetic details ${label}\n%%EOF`);
      const begun = await intake.begin(
        patient.id,
        {
          title: `Synthetic ${label}.pdf`,
          mimeType: 'application/pdf',
          bytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          idempotencyKey: randomUUID(),
        },
        authorize,
      );
      await intake.content(patient.id, begun.uploadId, bytes, authorize);
      await intake.finalize(patient.id, begun.uploadId, authorize);
      return begun.documentId;
    };
    const id = await upload('details');
    const older = await upload('older');
    const undated = await upload('undated');
    const extraction = async (documentId, text) => {
      const { context } = await service.extraction.read(
        principal,
        patient.id,
        documentId,
        false,
      );
      return service.extraction.save(principal, patient.id, documentId, {
        requestId: randomUUID(),
        expectedRevision: context.revision,
        lifecycleVersion: context.lifecycleVersion,
        sourceSha256: context.sourceSha256,
        result: {
          method: 'pdf-text',
          engineVersion: 'pdfjs-6.5.438',
          pages: [{ page: 1, text }],
          partial: false,
          partialReason: null,
          downsized: false,
        },
      });
    };
    const saveSuggestions = async (documentId) => {
      const { context } = await service.metadata.read(
        principal,
        patient.id,
        documentId,
      );
      return service.metadata.save(principal, patient.id, documentId, {
        requestId: randomUUID(),
        expectedRevision: context.revision,
        sourceRevision: context.sourceRevision,
        sourceSha256: context.sourceSha256,
        lifecycleVersion: context.lifecycleVersion,
        ruleVersion: 'explicit-lines-v1',
      });
    };
    await extraction(
      id,
      'Laboratory report\nReport date: 03/04/2026\nProvider: Synthetic Laboratory',
    );
    const suggestions = await saveSuggestions(id);
    const status = (code) => (error) => error.getStatus?.() === code;
    const save = (input, actor = principal, documentId = id) =>
      service.details.save(actor, patient.id, documentId, input);
    const input = (extra = {}) => ({
      requestId: randomUUID(),
      expectedRevision: 0,
      type: 'lab_report',
      documentDate: { date: '2026-03-04', role: 'report' },
      provider: 'Synthetic Laboratory',
      labels: [],
      origins: {
        type: {
          from: 'suggestion',
          suggestionRevision: suggestions.revision,
          page: 1,
        },
        date: {
          from: 'suggestion',
          suggestionRevision: suggestions.revision,
          page: 1,
        },
        provider: {
          from: 'suggestion',
          suggestionRevision: suggestions.revision,
          page: 1,
        },
      },
      ...extra,
    });
    const row = async (documentId = id) =>
      (
        await runtime.query(
          'SELECT doc_type,to_char(document_date,$2) AS document_date,date_role,provider,labels,revision,actor_account_id FROM fmv.document_details WHERE document_id=$1::uuid',
          [documentId, 'YYYY-MM-DD'],
        )
      ).rows[0];
    const audits = async () =>
      Number(
        (
          await runtime.query(
            "SELECT count(*) AS n FROM fmv.document_events WHERE document_id=$1::uuid AND kind='document.details_updated'",
            [id],
          )
        ).rows[0].n,
      );
    const before = (
      await runtime.query(
        'SELECT category_id,title,display_title FROM fmv.documents WHERE id=$1::uuid',
        [id],
      )
    ).rows[0];

    // The ambiguous 03/04/2026 suggestion may be read either way, and nothing else.
    await assert.rejects(
      () =>
        save(input({ documentDate: { date: '2026-03-05', role: 'report' } })),
      status(409),
    );
    await assert.rejects(
      () =>
        save(
          input({ documentDate: { date: '2026-03-04', role: 'collection' } }),
        ),
      status(409),
    );
    await assert.rejects(
      () => save(input({ provider: 'Different Laboratory' })),
      status(409),
    );
    assert.equal(await row(), undefined, 'conflicts write nothing');
    const first = input();
    assert.deepEqual(await save(first), { saved: true, revision: 1 });
    assert.deepEqual(await save({ ...first }), { saved: true, revision: 1 });
    assert.equal(await audits(), 1, 'replay adds no audit');
    assert.deepEqual(await row(), {
      doc_type: 'lab_report',
      document_date: '2026-03-04',
      date_role: 'report',
      provider: 'Synthetic Laboratory',
      labels: [],
      revision: 1,
      actor_account_id: ownerAccountId,
    });
    await assert.rejects(() => save(input()), status(409));
    const monthFirst = input({
      expectedRevision: 1,
      documentDate: { date: '2026-04-03', role: 'report' },
      labels: ['annual'],
      origins: { ...input().origins, labels: { from: 'entered' } },
    });
    assert.deepEqual(await save(monthFirst), { saved: true, revision: 2 });
    assert.deepEqual(
      (
        await runtime.query(
          'SELECT category_id,title,display_title FROM fmv.documents WHERE id=$1::uuid',
          [id],
        )
      ).rows[0],
      before,
      'details never change the access category or titles',
    );

    // Re-extraction hides the old snapshot, so old suggestion origins conflict.
    await extraction(id, 'Prescription\nProvider: Synthetic Clinic');
    await assert.rejects(
      () =>
        save({ ...monthFirst, requestId: randomUUID(), expectedRevision: 2 }),
      status(409),
    );

    // Policy: owner or current View plus Edit; export-only lists omit details.
    const grant = (actions) =>
      insertGrant(
        runtime,
        {
          patientId: patient.id,
          caregiverAccountId: readerAccountId,
          ownerAccountId,
        },
        { actions, scopeKind: 'document', documentId: id },
      );
    const entered = (expectedRevision) => ({
      requestId: randomUUID(),
      expectedRevision,
      type: 'other',
      documentDate: { date: '2025-12-31', role: 'other' },
      provider: null,
      labels: [],
      origins: { type: { from: 'entered' }, date: { from: 'entered' } },
    });
    const exportGrant = await grant(['export']);
    const exportOnly = (await service.list(reader, patient.id)).documents.find(
      (d) => d.id === id,
    );
    assert.equal(exportOnly.canExport, true);
    assert.equal(exportOnly.details, undefined);
    await assert.rejects(() => save(entered(2), reader), status(404));
    const viewGrant = await grant(['view']);
    assert.equal(
      (await service.list(reader, patient.id)).documents.find(
        (d) => d.id === id,
      ).details.revision,
      2,
    );
    await assert.rejects(() => save(entered(2), reader), status(404));
    const editGrant = await grant(['edit']);
    assert.deepEqual(await save(entered(2), reader), {
      saved: true,
      revision: 3,
    });
    assert.equal((await row()).actor_account_id, readerAccountId);
    await runtime.query(
      'UPDATE fmv.access_grants SET revoked_at=clock_timestamp() WHERE id=ANY($1::uuid[])',
      [[editGrant.id, viewGrant.id, exportGrant.id]],
    );
    await assert.rejects(() => save(entered(3), reader), status(404));
    await assert.rejects(
      () => service.details.save(principal, recipient.id, id, entered(3)),
      status(404),
    );

    // Final authority loss and audit failure roll back completely.
    const stable = await row();
    const count = await audits();
    let checks = 0;
    await assert.rejects(() =>
      store.saveDetails(patient.id, id, entered(3), async () => {
        if (++checks === 2) throw new Error('Synthetic final authority loss');
        return { accountId: ownerAccountId, canSave: true };
      }),
    );
    assert.equal(checks, 2);
    assert.deepEqual(await row(), stable);
    await owner.query(
      "CREATE FUNCTION fmv.fail_details_event_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind='document.details_updated' THEN RAISE EXCEPTION 'synthetic details audit failure'; END IF; RETURN NEW; END $$",
    );
    try {
      await owner.query(
        'CREATE TRIGGER details_event_failure_probe BEFORE INSERT ON fmv.document_events FOR EACH ROW EXECUTE FUNCTION fmv.fail_details_event_probe()',
      );
      try {
        await assert.rejects(() => save(entered(3)), status(503));
        assert.deepEqual(await row(), stable, 'audit failure rolls back');
        assert.equal(await audits(), count);
      } finally {
        await owner.query(
          'DROP TRIGGER details_event_failure_probe ON fmv.document_events',
        );
      }
    } finally {
      await owner.query('DROP FUNCTION fmv.fail_details_event_probe()');
    }

    // Timeline and search use the confirmed date, else the upload day.
    assert.deepEqual(
      await save(
        { ...entered(0), documentDate: { date: '2025-06-01', role: 'other' } },
        principal,
        older,
      ),
      {
        saved: true,
        revision: 1,
      },
    );
    const order = (await store.list(patient.id))
      .map((d) => d.documentId)
      .filter((d) => [id, older, undated].includes(d));
    assert.deepEqual(order, [undated, id, older]);
    for (const documentId of [older, undated])
      await extraction(documentId, 'Synthetic shared searchable phrase');
    await extraction(id, 'Synthetic shared searchable phrase');
    const search = (extra) =>
      service.search(principal, patient.id, {
        query: 'searchable',
        ...extra,
      });
    assert.deepEqual(
      (await search({})).documentIds.filter((d) =>
        [id, older, undated].includes(d),
      ),
      [undated, id, older],
    );
    assert.deepEqual(
      (await search({ type: 'other' })).documentIds.sort(),
      [id, older].sort(),
    );
    const now = new Date();
    const dayStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const window = await search({
      datedFrom: '2025-12-31',
      datedThrough: '2025-12-31',
      uploadedFrom: dayStart.toISOString(),
      uploadedBefore: new Date(dayStart.getTime() + 86400000).toISOString(),
    });
    assert.ok(!window.documentIds.includes(older), 'dated outside window');
    assert.ok(window.documentIds.includes(id), 'dated in window');
    assert.ok(window.documentIds.includes(undated), 'undated uses upload day');
    const outside = await search({
      datedFrom: '2026-01-01',
      datedThrough: '2026-12-31',
      uploadedFrom: dayStart.toISOString(),
      uploadedBefore: new Date(dayStart.getTime() + 86400000).toISOString(),
    });
    assert.deepEqual(
      outside.documentIds.filter((d) => [id, older, undated].includes(d)),
      [undated],
      'dated documents outside the window are excluded even if uploaded today',
    );

    // Trash follows the document; schema guards and grants hold.
    await service.changeTrash(principal, patient.id, id, 'trash', {});
    await assert.rejects(() => save(entered(3)), status(404));
    await service.changeTrash(principal, patient.id, id, 'restore', {});
    assert.equal((await row()).revision, 3, 'details survive Restore');
    for (const sql of [
      'DELETE FROM fmv.document_details',
      'UPDATE fmv.document_details SET patient_id=patient_id',
      'UPDATE fmv.document_details SET updated_at=clock_timestamp()',
    ])
      await assert.rejects(
        () => runtime.query(sql),
        (error) => error.code === '42501',
      );
    for (const [column, value] of [
      ['date_role', 'sample'],
      ['provider', 'Line\nbreak'],
      ['doc_type', 'diagnosis'],
      ['labels', ['a', 'A']],
      ['document_date', '1899-12-31'],
    ])
      await assert.rejects(
        () =>
          runtime.query(
            `UPDATE fmv.document_details SET ${column}=$1,revision=revision+1 WHERE document_id=$2::uuid`,
            [value, id],
          ),
        (error) => error.code === '23514',
        column,
      );
    await assert.rejects(
      () =>
        runtime.query(
          'UPDATE fmv.document_details SET date_role=NULL,revision=revision+1 WHERE document_id=$1::uuid',
          [id],
        ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      () =>
        runtime.query(
          'UPDATE fmv.document_details SET revision=revision+2 WHERE document_id=$1::uuid',
          [id],
        ),
      (error) => error.code === '23514',
    );
    const fk = await owner.query(
      "SELECT confdeltype FROM pg_constraint WHERE conname='document_details_source'",
    );
    assert.equal(fk.rows[0].confdeltype, 'c', 'purge cascades to details');
    const kinds = (
      await owner.query(
        "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='document_events_kind_check'",
      )
    ).rows[0].def;
    for (const kind of [
      'document.metadata_saved',
      'measurement.comparability_withdrawn',
      'processing.consent_withdrawn',
      'document.details_updated',
    ])
      assert.ok(kinds.includes(`'${kind}'`), kind);
  } finally {
    await runtime.end();
    await store.onModuleDestroy();
    await access.onModuleDestroy();
    await people.onModuleDestroy();
  }
}
