import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import pg from 'pg';
import { isReviewQueuePage } from '@fmv/contracts';
import { PrismaPersonStore } from '../../dist/identity/person.store.js';
import { PrismaAccessStore } from '../../dist/access/access.store.js';
import { PermissionService } from '../../dist/access/permission.service.js';
import { PrismaDocumentStore } from '../../dist/documents/document.store.js';
import { DocumentsService } from '../../dist/documents/documents.service.js';
import { DocumentIntake } from '../../dist/documents/intake.js';
import { MemoryObjectStore } from '../../dist/documents/memory-object-store.js';
import { ReviewQueueService } from '../../dist/documents/review-queue.service.js';
import { GroundedSummaryService } from '../../dist/summaries/grounded-summary.service.js';
import { ManualReadingsService } from '../../dist/measurements/manual-readings.service.js';
import { MedicationReconciliationService } from '../../dist/medications/medication-reconciliation.service.js';
import { readMeasurementWorkspace } from '../../dist/measurements/measurement-workspace.store.js';
import { lockAccessPatient } from '../../dist/access/transaction-access.store.js';
import {
  createSharedPrismaClient,
  disconnectSharedPrismaClient,
} from '../../dist/common/database-pool.js';

const status = (n) => (e) => e.getStatus?.() === n;

async function fixture(runtimeUrl, owner, label, insertGrant) {
  const runtime = new pg.Client({ connectionString: runtimeUrl.href });
  await runtime.connect();
  const people = new PrismaPersonStore(runtimeUrl.href);
  const access = new PrismaAccessStore(runtimeUrl.href);
  const store = new PrismaDocumentStore(runtimeUrl.href);
  const principal = {
    issuer: `https://${label}.example.test`,
    subject: randomUUID(),
  };
  const reader = { ...principal, subject: randomUUID() };
  const patient = await people.create(principal, `Synthetic ${label} owner`);
  const recipient = await people.create(reader, `Synthetic ${label} reader`);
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
  const category = async () => {
    const id = randomUUID();
    await owner.query(
      "INSERT INTO fmv.document_categories(id,slug,name) VALUES ($1::uuid,$2,'Synthetic review category')",
      [id, randomUUID()],
    );
    return id;
  };
  const upload = async (title, categoryId) => {
    const bytes = Buffer.from(`%PDF-1.7\n${title} ${randomUUID()}\n%%EOF`);
    const u = await intake.begin(
      patient.id,
      {
        title,
        mimeType: 'application/pdf',
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        idempotencyKey: randomUUID(),
        categoryId,
      },
      authorize,
    );
    await intake.content(patient.id, u.uploadId, bytes, authorize);
    await intake.finalize(patient.id, u.uploadId, authorize);
    return u.documentId;
  };
  const extraction = async (id, text) => {
    const { context } = await service.extraction.read(
      principal,
      patient.id,
      id,
      false,
    );
    return service.extraction.save(principal, patient.id, id, {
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
  const confirmLabs = async (id, date) => {
    const r = await service.clinical.read(principal, patient.id, id);
    return service.clinical.save(principal, patient.id, id, {
      requestId: randomUUID(),
      expectedRevision: r.context.revision,
      sourceRevision: r.context.sourceRevision,
      sourceSha256: r.context.sourceSha256,
      lifecycleVersion: r.context.lifecycleVersion,
      confirmed: true,
      selections: r.candidates.map((c) => ({
        candidateId: c.id,
        fields: {
          ...Object.fromEntries(
            Object.entries(c.fields).map(([k, f]) => [k, f?.value ?? null]),
          ),
          date,
        },
      })),
    });
  };
  const grant = (overrides) =>
    insertGrant(
      runtime,
      {
        patientId: patient.id,
        caregiverAccountId: readerAccountId,
        ownerAccountId,
      },
      overrides,
    );
  return {
    runtime,
    store,
    service,
    principal,
    reader,
    patient,
    ownerAccountId,
    readerAccountId,
    category,
    upload,
    extraction,
    confirmLabs,
    grant,
    async close() {
      await runtime.end();
      await store.onModuleDestroy?.();
      await access.onModuleDestroy();
      await people.onModuleDestroy();
    },
  };
}

const labText = (n) =>
  `Test: Synthetic analyte ${n}\nResult: ${n}.5\nUnits: synthetic/unit`;

async function verifyQueue(runtimeUrl, owner, insertGrant) {
  const f = await fixture(runtimeUrl, owner, 'review-queue', insertGrant);
  const queue = new ReviewQueueService(runtimeUrl.href);
  const p = f.patient.id;
  try {
    const a = await f.category();
    const stored = await f.upload('Synthetic stored only.pdf', a);
    const mixed = await f.upload('Synthetic mixed report.pdf', a);
    await f.extraction(
      mixed,
      `${labText(1)}\n\nMedication: SYNTHETIC tablet\nDose: SYNTHETIC one\n\nDiagnosis: SYNTHETIC condition`,
    );
    const later = await f.upload('Synthetic later report.pdf', a);
    await f.extraction(later, labText(2));
    const newest = await f.upload('Synthetic newest report.pdf', a);
    await f.extraction(newest, labText(3));
    const plain = await f.upload('Synthetic plain text.pdf', a);
    await f.extraction(plain, 'Synthetic note without labelled values');

    const statuses = async () =>
      Object.fromEntries(
        (await f.service.list(f.principal, p)).documents.map((d) => [
          d.id,
          d.status,
        ]),
      );
    let s = await statuses();
    assert.equal(s[stored], 'stored');
    assert.equal(s[mixed], 'needsReview');
    assert.equal(s[plain], 'textSaved');

    let page = await queue.read(f.principal, p, {});
    assert.equal(isReviewQueuePage(page), true);
    assert.equal(page.total, 3);
    assert.deepEqual(
      page.items.map((i) => i.documentId),
      [newest, later, mixed],
    );
    assert.deepEqual(page.items[2].pending, {
      lab: 1,
      medication: 1,
      diagnosis: 1,
    });
    const after = await queue.read(f.principal, p, {
      cursor: JSON.stringify({
        uploadedAt: page.items[0].uploadedAt,
        documentId: page.items[0].documentId,
      }),
    });
    assert.deepEqual(
      after.items.map((i) => i.documentId),
      [later, mixed],
    );

    // Non-owners never learn the queue exists, whatever their grant.
    const viewer = await f.grant({ actions: ['view', 'edit', 'manage'] });
    await assert.rejects(queue.read(f.reader, p, {}), status(404));
    const item = page.items[1];
    const body = {
      requestId: randomUUID(),
      extractionRevision: item.extractionRevision,
      lifecycleVersion: item.lifecycleVersion,
      confirmed: true,
    };
    await assert.rejects(queue.setAside(f.reader, p, later, body), status(404));
    const readerList = await f.service.list(f.reader, p);
    assert.equal(
      readerList.documents.find((d) => d.id === mixed).status,
      'needsReview',
      'viewers see the badge but not the queue',
    );
    await f.runtime.query(
      'UPDATE fmv.access_grants SET revoked_at=clock_timestamp() WHERE id=$1::uuid',
      [viewer.id],
    );
    await f.grant({ expiresAt: new Date(Date.now() - 1000) });
    await assert.rejects(queue.read(f.reader, p, {}), status(404));
    await assert.rejects(queue.read(f.reader, randomUUID(), {}), status(404));

    // Confirming a value rebuilds the stale count lazily.
    await f.confirmLabs(newest, null);
    page = await queue.read(f.principal, p, {});
    assert.deepEqual(
      page.items.map((i) => i.documentId),
      [later, mixed],
    );
    s = await statuses();
    assert.equal(s[newest], 'reviewed');

    // Set aside: stale revision conflicts, replay is idempotent, nothing is verified.
    await assert.rejects(
      queue.setAside(f.principal, p, later, {
        ...body,
        extractionRevision: body.extractionRevision + 1,
      }),
      status(409),
    );
    await assert.rejects(
      queue.setAside(f.principal, p, later, { ...body, confirmed: false }),
      status(400),
    );
    assert.deepEqual(await queue.setAside(f.principal, p, later, body), {
      setAside: true,
      changed: true,
    });
    assert.deepEqual(await queue.setAside(f.principal, p, later, body), {
      setAside: true,
      changed: false,
    });
    const events = await f.runtime.query(
      "SELECT count(*)::int n FROM fmv.document_events WHERE document_id=$1::uuid AND kind='document.review_set_aside'",
      [later],
    );
    assert.equal(events.rows[0].n, 1);
    const reviews = await f.runtime.query(
      'SELECT (SELECT count(*) FROM fmv.document_clinical_reviews WHERE document_id=$1::uuid)::int AS lab,(SELECT count(*) FROM fmv.document_medication_reviews WHERE document_id=$1::uuid)::int AS med',
      [later],
    );
    assert.deepEqual(reviews.rows[0], { lab: 0, med: 0 });
    page = await queue.read(f.principal, p, {});
    assert.deepEqual(
      page.items.map((i) => i.documentId),
      [mixed],
    );
    s = await statuses();
    assert.equal(s[later], 'textSaved', 'setting aside is not reviewing');

    // Re-extraction brings the report back.
    await f.extraction(later, `${labText(2)}\n\n${labText(4)}`);
    page = await queue.read(f.principal, p, {});
    assert.deepEqual(
      page.items.map((i) => i.documentId),
      [later, mixed],
    );
    assert.equal(page.items[0].pending.lab, 2);

    // Trashed documents disappear from the queue and the badges.
    await f.service.changeTrash(f.principal, p, mixed, 'trash', {});
    page = await queue.read(f.principal, p, {});
    assert.deepEqual(
      page.items.map((i) => i.documentId),
      [later],
    );
    assert.equal(page.total, 1);

    // A parser-version change is caught: a cached row with an old rule rebuilds.
    await owner.query(
      "UPDATE fmv.document_review_backlog SET rule_version='old-rule',lab_pending=0 WHERE document_id=$1::uuid",
      [later],
    );
    page = await queue.read(f.principal, p, {});
    assert.equal(page.items[0]?.pending.lab, 2);

    const kinds = await owner.query(
      "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='document_events_kind_check'",
    );
    for (const kind of [
      'document.review_set_aside',
      'document.details_updated',
      'measurement.comparability_withdrawn',
      'document.uploaded',
    ])
      assert.ok(kinds.rows[0].def.includes(`'${kind}'`), kind);
    await assert.rejects(
      f.runtime.query('DELETE FROM fmv.document_review_backlog'),
      /permission denied/,
    );
  } finally {
    await queue.onModuleDestroy();
    await f.close();
  }
}

async function verifyPeriods(runtimeUrl, owner, insertGrant) {
  const f = await fixture(runtimeUrl, owner, 'summary-period', insertGrant);
  const p = f.patient.id;
  const manual = new ManualReadingsService(runtimeUrl.href);
  const medications = new MedicationReconciliationService(runtimeUrl.href);
  const summary = new GroundedSummaryService(
    runtimeUrl.href,
    manual,
    medications,
  );
  const client = createSharedPrismaClient(runtimeUrl.href, 'primary');
  try {
    const a = await f.category(),
      b = await f.category();
    // The oldest upload carries the only 2023 value; 26 newer uploads crowd it out.
    const old = await f.upload('Synthetic 2023 report.pdf', a);
    await f.extraction(old, labText(9));
    await f.confirmLabs(old, '2023-06-01');
    const imprecise = await f.upload('Synthetic undated report.pdf', b);
    await f.extraction(imprecise, labText(8));
    await f.confirmLabs(imprecise, '2023-02-30');
    for (let n = 0; n < 26; n++) {
      const id = await f.upload(`Synthetic recent ${n}.pdf`, b);
      await f.extraction(id, labText(n + 10));
      await f.confirmLabs(id, '2025-01-01');
    }
    const recent = await summary.read(f.principal, p, { scope: 'laboratory' });
    assert.equal(
      recent.laboratory.dated.some((o) => o.member.documentId === old),
      false,
      'the recent window cannot see the oldest upload',
    );
    const period = await summary.read(f.principal, p, {
      scope: 'laboratory',
      fromDate: '2023-01-01',
      toDate: '2023-12-31',
    });
    assert.deepEqual(
      period.laboratory.dated.map((o) => o.member.documentId),
      [old],
    );
    assert.deepEqual(
      period.laboratory.undated.map((o) => o.member.documentId),
      [imprecise],
      'an impossible calendar date is listed as undated, never dated',
    );
    assert.equal(period.coverage.laboratoryLimited, false);

    // Category-scoped caregivers keep the scope predicate in period mode.
    const scoped = await f.grant({ scopeKind: 'category', categoryId: b });
    const workspace = (principal) =>
      client.$transaction(async (db) => {
        await lockAccessPatient(db, p);
        return readMeasurementWorkspace(db, principal, p, {
          fromDate: '2023-01-01',
          toDate: '2023-12-31',
        });
      });
    const denied = await workspace(f.reader);
    assert.equal(
      denied.measurements.some((m) => m.member.documentId === old),
      false,
      'other-category labs stay hidden in period mode',
    );
    assert.equal(
      denied.measurements.some((m) => m.member.documentId === imprecise),
      true,
    );
    assert.equal(
      (await workspace(f.principal)).measurements.some(
        (m) => m.member.documentId === old,
      ),
      true,
    );
    await assert.rejects(
      summary.read(f.reader, p, {
        fromDate: '2023-01-01',
        toDate: '2023-12-31',
      }),
      status(404),
    );
    await f.runtime.query(
      'UPDATE fmv.access_grants SET revoked_at=clock_timestamp() WHERE id=$1::uuid',
      [scoped.id],
    );

    // Manual readings: in-range values survive newer out-of-range entries and withdrawals.
    const reading = (observedAt, value) => ({
      requestId: randomUUID(),
      expectedRevision: 0,
      confirmed: true,
      reading: {
        kind: 'glucose',
        unit: 'mg/dL',
        observedAt,
        values: { value },
      },
    });
    for (let n = 0; n < 20; n++)
      await manual.save(
        f.principal,
        p,
        randomUUID(),
        reading(
          `2023-03-${String(n + 1).padStart(2, '0')}T08:00:00+05:30`,
          `${n}`,
        ),
      );
    const withdrawn = randomUUID();
    await manual.save(
      f.principal,
      p,
      withdrawn,
      reading('2023-03-25T08:00:00+05:30', '99'),
    );
    await manual.withdraw(f.principal, p, withdrawn, {
      requestId: randomUUID(),
      expectedRevision: 1,
      confirmed: true,
    });
    for (let n = 0; n < 21; n++)
      await manual.save(
        f.principal,
        p,
        randomUUID(),
        reading('2025-06-01T08:00:00+00:00', `${n}`),
      );
    const march = {
      scope: 'manual',
      fromDate: '2023-03-01',
      toDate: '2023-03-31',
    };
    let readings = await summary.read(f.principal, p, march);
    assert.equal(readings.manual.length, 20);
    assert.equal(readings.coverage.manualLimited, false);
    await manual.save(
      f.principal,
      p,
      randomUUID(),
      reading('2023-03-31T23:30:00-08:00', '7'),
    );
    readings = await summary.read(f.principal, p, march);
    assert.equal(readings.manual.length, 20);
    assert.equal(readings.coverage.manualLimited, true);
    const latest = await summary.read(f.principal, p, { scope: 'manual' });
    // Without a period the window stays "most recently recorded", whatever the date.
    assert.deepEqual(
      latest.manual.map((r) => r.reading.observedAt.slice(0, 7)).sort(),
      ['2023-03', ...Array(19).fill('2025-06')],
    );
    assert.equal(latest.coverage.manualLimited, true);
  } finally {
    await disconnectSharedPrismaClient(client);
    await summary.onModuleDestroy();
    await manual.onModuleDestroy?.();
    await medications.onModuleDestroy?.();
    await f.close();
  }
}

export async function verifyReviewQueueAndPeriods(
  runtimeUrl,
  owner,
  insertGrant,
) {
  await verifyQueue(runtimeUrl, owner, insertGrant);
  await verifyPeriods(runtimeUrl, owner, insertGrant);
}
