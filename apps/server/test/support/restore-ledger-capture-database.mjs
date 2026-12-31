// Disposable synthetic database fixture; never run against hosted data.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { CaregiverService } from '../../dist/access/caregiver.service.js';
import { PrismaAccessStore } from '../../dist/access/access.store.js';
import { PermissionService } from '../../dist/access/permission.service.js';
import { PrismaDocumentStore } from '../../dist/documents/document.store.js';
import { DocumentIntake } from '../../dist/documents/intake.js';
import { MemoryObjectStore } from '../../dist/documents/memory-object-store.js';
import { EmergencyProfileService } from '../../dist/emergency/emergency-profile.service.js';
import { EmergencyQrService } from '../../dist/emergency/emergency-qr.service.js';
import { PrismaPersonStore } from '../../dist/identity/person.store.js';

const migrationFile = new URL(
  '../../prisma/migrations/20261231000500_restore_evidence_capture/migration.sql',
  import.meta.url,
);
const denied = (e) => e.code === '42501',
  status = (n) => (e) => e.getStatus?.() === n;

export async function verifyRestoreLedgerCapture({
  owner,
  runtime,
  runtimeUrl,
}) {
  const people = new PrismaPersonStore(runtimeUrl.href),
    store = new PrismaDocumentStore(runtimeUrl.href),
    access = new PrismaAccessStore(runtimeUrl.href),
    caregivers = new CaregiverService(runtimeUrl.href),
    profiles = new EmergencyProfileService(runtimeUrl.href),
    qr = new EmergencyQrService(runtimeUrl.href),
    objects = new MemoryObjectStore();
  const ledger = async (resource) =>
    (
      await owner.query(
        'SELECT patient_id,kind,lifecycle,occurred_at FROM fmv.restore_ledger_events WHERE resource_id=$1 ORDER BY lifecycle NULLS FIRST,recorded_at',
        [resource],
      )
    ).rows;
  try {
    const principal = {
        issuer: 'https://restore-capture.example.test',
        subject: randomUUID(),
      },
      helper = { ...principal, subject: randomUUID() },
      third = { ...principal, subject: randomUUID() };
    const patient = await people.create(principal, 'SYNTHETIC capture owner'),
      helperPerson = await people.create(helper, 'SYNTHETIC capture helper'),
      thirdPerson = await people.create(third, 'SYNTHETIC capture third');
    const account = async (id) =>
      (
        await runtime.query(
          'SELECT owner_account_id id FROM fmv.persons WHERE id=$1',
          [id],
        )
      ).rows[0].id;
    const actor = await account(patient.id),
      helperId = await account(helperPerson.id),
      thirdId = await account(thirdPerson.id);
    const permissions = new PermissionService(access),
      auth = (p, a, t) => permissions.require(principal, p, a, t),
      bytes = Buffer.from('%PDF-1.7\nSYNTHETIC capture fixture\n%%EOF'),
      intake = new DocumentIntake(store.asActor(actor), objects);
    const up = await intake.begin(
      patient.id,
      {
        title: 'SYNTHETIC capture.pdf',
        mimeType: 'application/pdf',
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        idempotencyKey: randomUUID(),
      },
      auth,
    );
    await intake.content(patient.id, up.uploadId, bytes, auth);
    await intake.finalize(patient.id, up.uploadId, auth);
    const doc = up.documentId,
      allow = async () => {},
      trash = (action) =>
        store.changeTrash(patient.id, doc, action, actor, allow),
      document = async () =>
        (
          await owner.query(
            'SELECT deleted_at,trash_lifecycle FROM fmv.documents WHERE id=$1',
            [doc],
          )
        ).rows[0];

    // DEL-03: each Trash transition is captured once, in order, in its own transaction.
    assert.deepEqual(await ledger(doc), []);
    assert.equal(await trash('trash'), 'changed');
    assert.equal(await trash('trash'), 'unchanged');
    assert.equal(await trash('restore'), 'changed');
    assert.equal(await trash('trash'), 'changed');
    const rows = await ledger(doc);
    assert.deepEqual(
      rows.map((r) => [r.kind, r.lifecycle]),
      [
        ['document.trashed', 1],
        ['document.restored', 2],
        ['document.trashed', 3],
      ],
    );
    assert.ok(rows.every((r) => r.patient_id === patient.id));
    assert.equal(
      rows[2].occurred_at.toISOString(),
      (await document()).deleted_at.toISOString(),
    );
    assert.equal((await document()).trash_lifecycle, 3);
    assert.equal(await trash('restore'), 'changed');
    await runtime.query(
      'UPDATE fmv.documents SET deleted_at=NULL WHERE id=$1',
      [doc],
    );
    await runtime.query('BEGIN');
    try {
      await runtime.query(
        'UPDATE fmv.documents SET deleted_at=clock_timestamp() WHERE id=$1',
        [doc],
      );
    } finally {
      await runtime.query('ROLLBACK');
    }
    assert.equal(
      (await ledger(doc)).length,
      4,
      'No-op and rolled-back changes add nothing',
    );
    assert.equal((await document()).trash_lifecycle, 4);
    // Restore after the 30-day window stays refused and records nothing.
    const old = new Date(Date.now() - 31 * 86400000);
    await owner.query('UPDATE fmv.documents SET deleted_at=$2 WHERE id=$1', [
      doc,
      old,
    ]);
    assert.equal((await ledger(doc)).length, 5);
    assert.equal(await trash('restore'), 'expired');
    assert.equal((await ledger(doc)).length, 5);
    assert.deepEqual(await document(), { deleted_at: old, trash_lifecycle: 5 });
    await owner.query(
      'UPDATE fmv.documents SET trash_lifecycle=99 WHERE id=$1',
      [doc],
    );
    assert.equal((await document()).trash_lifecycle, 5, 'Lifecycle is pinned');
    for (const sql of [
      'UPDATE fmv.documents SET trash_lifecycle=trash_lifecycle+1',
      `INSERT INTO fmv.restore_ledger_events(patient_id,resource_id,kind,lifecycle,occurred_at) VALUES('${patient.id}','${doc}','document.trashed',9,clock_timestamp())`,
      'SELECT fmv.capture_document_trash_transition()',
      'SELECT fmv.advance_trash_lifecycle()',
    ])
      await assert.rejects(runtime.query(sql), denied, sql);

    // Grant revocation cascades and every descendant is captured, including an open-ended child.
    const grant = async (issuer, grantee, actions) => {
      const id = randomUUID();
      await runtime.query(
        'INSERT INTO fmv.access_grants(id,patient_id,grantee_account_id,issuer_account_id,actions,scope_kind) VALUES($1,$2,$3,$4,$5::text[],$6)',
        [id, patient.id, grantee, issuer, actions, 'patient'],
      );
      return id;
    };
    const parent = await grant(actor, helperId, ['view', 'manage']),
      child = await grant(helperId, thirdId, ['view']);
    await runtime.query(
      'INSERT INTO fmv.access_grant_dependencies(patient_id,grant_id,parent_grant_id) VALUES($1,$2,$3)',
      [patient.id, child, parent],
    );
    assert.deepEqual(
      await caregivers.revoke(principal, patient.id, parent),
      {},
    );
    for (const id of [parent, child]) {
      const [row] = await ledger(id),
        source = (
          await owner.query(
            'SELECT revoked_at FROM fmv.access_grants WHERE id=$1',
            [id],
          )
        ).rows[0];
      assert.equal(row?.kind, 'grant.revoked');
      assert.equal(row.lifecycle, null);
      assert.equal(
        row.occurred_at.toISOString(),
        source.revoked_at.toISOString(),
      );
    }
    await assert.rejects(
      permissions.require(third, patient.id, 'view'),
      status(404),
    );
    // A capture failure keeps the denial and the next revoke fills in the evidence.
    const later = await grant(actor, thirdId, ['view']);
    await permissions.require(third, patient.id, 'view');
    await owner.query(
      'REVOKE EXECUTE ON FUNCTION fmv.capture_grant_revocations(uuid) FROM fmv_app',
    );
    try {
      assert.deepEqual(
        await caregivers.revoke(principal, patient.id, later),
        {},
      );
      assert.deepEqual(await ledger(later), []);
      await assert.rejects(
        permissions.require(third, patient.id, 'view'),
        status(404),
      );
    } finally {
      await owner.query(
        'GRANT EXECUTE ON FUNCTION fmv.capture_grant_revocations(uuid) TO fmv_app',
      );
    }
    assert.deepEqual(await caregivers.revoke(principal, patient.id, later), {});
    assert.equal((await ledger(later)).length, 1);
    assert.equal(
      (await ledger(parent)).length,
      1,
      'Repeated sweeps add nothing',
    );

    // EMG-01: QR revocation is captured once; failure is retried by the next revoke.
    await profiles.save(principal, patient.id, {
      expectedRevision: 0,
      requestId: randomUUID(),
      confirmed: true,
      fields: {
        contactName: 'SYNTHETIC contact',
        contactRelationship: 'SYNTHETIC relation',
        contactPhone: '+1 555 0100',
        note: 'SYNTHETIC note',
      },
    });
    const publish = async () => {
      const expiresAt = (
        await runtime.query("SELECT clock_timestamp()+interval '1 hour' AS at")
      ).rows[0].at.toISOString();
      const input = { sourceRevision: 1, fields: ['contactPhone'], expiresAt };
      const preview = await qr.preview(principal, patient.id, input);
      return qr.create(principal, patient.id, {
        ...input,
        previewSha256: preview.previewSha256,
        requestId: randomUUID(),
        confirmed: true,
      });
    };
    const pending = { revoked: true, protection: 'pending' };
    const first = await publish();
    await assert.rejects(
      qr.revoke(helper, patient.id, first.publication.id),
      status(404),
    );
    assert.deepEqual(await ledger(first.publication.id), []);
    assert.deepEqual(
      await qr.revoke(principal, patient.id, first.publication.id),
      pending,
    );
    assert.deepEqual(
      await qr.revoke(principal, patient.id, first.publication.id),
      pending,
    );
    const [qrRow, ...extra] = await ledger(first.publication.id);
    assert.equal(extra.length, 0);
    assert.equal(qrRow.kind, 'emergency.revoked');
    assert.equal(qrRow.lifecycle, null);
    const second = await publish();
    await owner.query(
      'REVOKE EXECUTE ON FUNCTION fmv.capture_emergency_qr_revocation(uuid) FROM fmv_app',
    );
    try {
      assert.deepEqual(
        await qr.revoke(principal, patient.id, second.publication.id),
        pending,
      );
      assert.deepEqual(await ledger(second.publication.id), []);
      await assert.rejects(qr.inspect(second.token), status(404));
    } finally {
      await owner.query(
        'GRANT EXECUTE ON FUNCTION fmv.capture_emergency_qr_revocation(uuid) TO fmv_app',
      );
    }
    assert.deepEqual(
      await qr.revoke(principal, patient.id, second.publication.id),
      pending,
    );
    assert.equal((await ledger(second.publication.id)).length, 1);
    await assert.rejects(
      owner.query('DELETE FROM fmv.emergency_publications WHERE id=$1', [
        second.publication.id,
      ]),
      (e) => e.code === '23514',
    );

    // Schema guarantees: final kind list, no runtime-owned capture function, no leftover policies.
    const kinds = (
      await owner.query(
        "SELECT pg_get_constraintdef(oid) def FROM pg_constraint WHERE conname='restore_ledger_events_kind_check'",
      )
    ).rows[0].def;
    for (const kind of [
      'link.revoked',
      'grant.revoked',
      'emergency.revoked',
      'document.trashed',
      'document.restored',
    ])
      assert.ok(kinds.includes(`'${kind}'`));
    assert.deepEqual(
      (
        await owner.query(
          "SELECT DISTINCT pg_get_userbyid(proowner)='fmv_app' AS app FROM pg_proc WHERE proname IN ('capture_grant_revocations','capture_emergency_qr_revocation','capture_document_trash_transition')",
        )
      ).rows,
      [{ app: false }],
    );
    assert.equal(
      (
        await owner.query(
          "SELECT count(*)::int n FROM pg_policies WHERE schemaname='fmv' AND policyname LIKE 'migration_%_backfill'",
        )
      ).rows[0].n,
      0,
    );
    await verifyBackfillUnderForcedRls(owner);
  } finally {
    await Promise.allSettled([
      people.onModuleDestroy(),
      store.onModuleDestroy(),
      access.onModuleDestroy(),
      caregivers.onModuleDestroy(),
      profiles.onModuleDestroy(),
      qr.onModuleDestroy(),
    ]);
  }
}

// Runs the real migration as a non-superuser, non-bypass owner of FORCE-RLS copies.
async function verifyBackfillUnderForcedRls(admin) {
  const suffix = randomUUID().replaceAll('-', ''),
    schema = `fmv_capture_probe_${suffix}`,
    role = `fmv_capture_owner_${suffix}`,
    q = (sql) => sql.replaceAll('fmv.', `"${schema}".`);
  const ids = Object.fromEntries(
    ['patient', 'trashed', 'kept', 'revoked', 'active', 'qr'].map((k) => [
      k,
      randomUUID(),
    ]),
  );
  const at = new Date('2026-12-01T01:02:03.456Z');
  let roleCreated = false,
    schemaCreated = false;
  try {
    await admin.query(
      `CREATE ROLE "${role}" NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT`,
    );
    roleCreated = true;
    await admin.query(`CREATE SCHEMA "${schema}" AUTHORIZATION "${role}"`);
    schemaCreated = true;
    for (const sql of [
      `CREATE TABLE fmv.restore_ledger_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),patient_id uuid NOT NULL,resource_id uuid NOT NULL,kind text NOT NULL CHECK(kind='link.revoked'),occurred_at timestamptz(3) NOT NULL,recorded_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),CONSTRAINT restore_ledger_event_source UNIQUE(kind,resource_id))`,
      'CREATE TABLE fmv.temporary_links(id uuid PRIMARY KEY,patient_id uuid NOT NULL,revoked_at timestamptz(3))',
      'CREATE TABLE fmv.documents(id uuid PRIMARY KEY,patient_id uuid NOT NULL,deleted_at timestamptz(3))',
      'CREATE TABLE fmv.access_grants(id uuid PRIMARY KEY,patient_id uuid NOT NULL,revoked_at timestamptz(3))',
      'CREATE TABLE fmv.emergency_publications(id uuid PRIMARY KEY,patient_id uuid NOT NULL,revoked_at timestamptz(3))',
      'CREATE TABLE fmv.emergency_publication_events(id uuid PRIMARY KEY,publication_id uuid NOT NULL,recorded_at timestamptz(3) NOT NULL)',
      'CREATE FUNCTION fmv.preserve_temporary_link_restore_intent() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN OLD; END$$',
    ])
      await admin.query(q(sql));
    await admin.query(
      q('INSERT INTO fmv.documents VALUES($1,$3,$4),($2,$3,NULL)'),
      [ids.trashed, ids.kept, ids.patient, at],
    );
    await admin.query(
      q('INSERT INTO fmv.access_grants VALUES($1,$3,$4),($2,$3,NULL)'),
      [ids.revoked, ids.active, ids.patient, at],
    );
    await admin.query(
      q('INSERT INTO fmv.emergency_publications VALUES($1,$2,$3)'),
      [ids.qr, ids.patient, at],
    );
    for (const table of [
      'restore_ledger_events',
      'temporary_links',
      'documents',
      'access_grants',
      'emergency_publications',
      'emergency_publication_events',
    ]) {
      await admin.query(
        q(`ALTER TABLE fmv.${table} ENABLE ROW LEVEL SECURITY`),
      );
      await admin.query(q(`ALTER TABLE fmv.${table} FORCE ROW LEVEL SECURITY`));
      await admin.query(q(`ALTER TABLE fmv.${table} OWNER TO "${role}"`));
    }
    await admin.query(
      q(
        `ALTER FUNCTION fmv.preserve_temporary_link_restore_intent() OWNER TO "${role}"`,
      ),
    );
    // Same owner-only ledger policies as 20261122000100_link_revocation_outbox.
    const ledgerOwner = q(
      "current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='fmv.restore_ledger_events'::pg_catalog.regclass))",
    );
    await admin.query(
      q(
        `CREATE POLICY restore_ledger_capture_insert ON fmv.restore_ledger_events FOR INSERT TO PUBLIC WITH CHECK(${ledgerOwner})`,
      ),
    );
    await admin.query(
      q(
        `CREATE POLICY restore_ledger_capture_read ON fmv.restore_ledger_events FOR SELECT TO PUBLIC USING(${ledgerOwner})`,
      ),
    );
    const migration = q(await readFile(migrationFile, 'utf8'));
    assert.ok(migration.startsWith('BEGIN;') && !migration.includes('fmv.'));
    try {
      await admin.query(`SET ROLE "${role}"`);
      assert.equal(
        (await admin.query(q('SELECT count(*)::int n FROM fmv.documents')))
          .rows[0].n,
        0,
        'The FORCE-RLS owner sees nothing without a policy',
      );
      await admin.query(migration);
    } finally {
      await admin.query('ROLLBACK').catch(() => {});
      await admin.query('RESET ROLE');
    }
    assert.deepEqual(
      (
        await admin.query(
          q(
            'SELECT id,trash_lifecycle FROM fmv.documents ORDER BY trash_lifecycle',
          ),
        )
      ).rows,
      [
        { id: ids.kept, trash_lifecycle: 0 },
        { id: ids.trashed, trash_lifecycle: 1 },
      ],
    );
    const backfilled = (
      await admin.query(
        q(
          'SELECT resource_id,kind,lifecycle,occurred_at FROM fmv.restore_ledger_events ORDER BY kind',
        ),
      )
    ).rows;
    assert.deepEqual(backfilled, [
      {
        resource_id: ids.trashed,
        kind: 'document.trashed',
        lifecycle: 1,
        occurred_at: at,
      },
      {
        resource_id: ids.qr,
        kind: 'emergency.revoked',
        lifecycle: null,
        occurred_at: at,
      },
      {
        resource_id: ids.revoked,
        kind: 'grant.revoked',
        lifecycle: null,
        occurred_at: at,
      },
    ]);
    assert.equal(
      (
        await admin.query(
          "SELECT count(*)::int n FROM pg_policies WHERE schemaname=$1 AND policyname LIKE 'migration_%'",
          [schema],
        )
      ).rows[0].n,
      0,
      'Temporary backfill policies never survive the migration',
    );
  } finally {
    if (schemaCreated) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    if (roleCreated) await admin.query(`DROP ROLE "${role}"`);
  }
}
