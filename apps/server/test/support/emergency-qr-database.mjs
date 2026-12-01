import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EmergencyProfileService } from '../../dist/emergency/emergency-profile.service.js';
import {
  EmergencyQrService,
  hashEmergencyQr,
} from '../../dist/emergency/emergency-qr.service.js';
import { PrismaPersonStore } from '../../dist/identity/person.store.js';
import { hashTemporaryLink } from '../../dist/sharing/temporary-links.service.js';

// The integration harness supplies the disposable local DB owner and restricted runtime.
export async function verifyEmergencyQr({ owner, runtime, runtimeUrl }) {
  const profiles = new EmergencyProfileService(runtimeUrl.href);
  const qr = new EmergencyQrService(runtimeUrl.href);
  const other = new EmergencyQrService(runtimeUrl.href);
  const people = new PrismaPersonStore(runtimeUrl.href);
  const principal = {
    issuer: 'https://emergency-qr.example.test',
    subject: randomUUID(),
  };
  const delegate = { ...principal, subject: randomUUID() };
  const fields = {
    contactName: 'Synthetic emergency contact',
    contactRelationship: 'Synthetic private relationship',
    contactPhone: '+1 555 0118',
    note: 'Synthetic private note',
  };
  const status = (code) => (error) => error.getStatus?.() === code;
  const denial = (promise) => assert.rejects(promise, status(404));
  const dbExpiry = async (milliseconds) =>
    (
      await runtime.query(
        "SELECT clock_timestamp() + $1::int * interval '1 millisecond' AS expiry",
        [milliseconds],
      )
    ).rows[0].expiry.toISOString();
  const auditFailure = async (predicate, run) => {
    const name = 'synthetic_qr_' + randomUUID().replaceAll('-', '');
    // Both predicates below contain only fixture UUIDs and fixed audit kinds.
    await owner.query(
      `ALTER TABLE fmv.emergency_publication_events ADD CONSTRAINT ${name} CHECK(NOT (${predicate})) NOT VALID`,
    );
    try {
      await run();
    } finally {
      await owner.query(
        `ALTER TABLE fmv.emergency_publication_events DROP CONSTRAINT ${name}`,
      );
    }
  };
  try {
    const patient = await people.create(principal, 'Synthetic QR owner');
    const caregiver = await people.create(delegate, 'Synthetic QR delegate');
    const accountId = async (id) =>
      (
        await runtime.query(
          'SELECT owner_account_id FROM fmv.persons WHERE id=$1',
          [id],
        )
      ).rows[0].owner_account_id;
    const actor = await accountId(patient.id);
    const caregiverId = await accountId(caregiver.id);
    await runtime.query(
      `INSERT INTO fmv.access_grants(id,patient_id,issuer_account_id,grantee_account_id,scope_kind,actions)
       VALUES($1,$2,$3,$4,'patient',ARRAY['view','upload','edit','export','manage'])`,
      [randomUUID(), patient.id, actor, caregiverId],
    );
    const save = (revision, value) =>
      profiles.save(principal, patient.id, {
        expectedRevision: revision,
        requestId: randomUUID(),
        confirmed: true,
        fields: value,
      });
    await save(0, fields);
    assert.deepEqual(
      (await profiles.read(delegate, patient.id)).profile.fields,
      fields,
    );
    const input = {
      sourceRevision: 1,
      fields: ['contactName', 'contactPhone'],
      expiresAt: await dbExpiry(60 * 60 * 1000),
    };
    const preview = await qr.preview(principal, patient.id, input);
    const selected = {
      contactName: fields.contactName,
      contactPhone: fields.contactPhone,
    };
    assert.deepEqual(preview.fields, selected);
    const body = {
      ...input,
      previewSha256: preview.previewSha256,
      requestId: randomUUID(),
      confirmed: true,
    };
    await denial(qr.preview(delegate, patient.id, input));
    await denial(qr.create(delegate, patient.id, body));
    await denial(qr.list(delegate, patient.id));
    await assert.rejects(
      qr.preview(principal, patient.id, { ...input, fields: ['note'] }),
      status(400),
    );
    await assert.rejects(
      qr.create(principal, patient.id, { ...body, confirmed: false }),
      status(400),
    );
    await assert.rejects(
      qr.create(principal, patient.id, { ...body, fields: ['contactPhone'] }),
      status(409),
    );
    await assert.rejects(
      qr.create(principal, patient.id, {
        ...body,
        expiresAt: await dbExpiry(90 * 60 * 1000),
      }),
      status(409),
    );

    await auditFailure(
      `actor_account_id='${actor}' AND kind='emergency.published'`,
      async () => {
        await assert.rejects(
          qr.create(principal, patient.id, body),
          status(503),
        );
        assert.equal(
          (await qr.list(principal, patient.id)).publications.length,
          0,
        );
      },
    );
    const outcomes = await Promise.all([
      qr.create(principal, patient.id, body),
      other.create(principal, patient.id, body),
    ]);
    assert.equal(outcomes.filter((r) => r.created).length, 1);
    const { publication, token } = outcomes.find((r) => r.created);
    const retry = outcomes.find((r) => !r.created);
    assert.equal(retry.publication.id, publication.id);
    assert.equal(retry.token, null);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    const stored = (
      await runtime.query(
        'SELECT * FROM fmv.emergency_publications WHERE id=$1',
        [publication.id],
      )
    ).rows[0];
    assert.deepEqual(stored.selected_fields, input.fields);
    assert.equal(stored.source_revision, 1);
    assert.equal(stored.token_sha256, hashEmergencyQr(token));
    assert.notEqual(stored.token_sha256, hashTemporaryLink(token));
    const ownerList = await qr.list(principal, patient.id);
    for (const privateValue of [token, ...Object.values(fields)]) {
      assert.equal(JSON.stringify(stored).includes(privateValue), false);
      assert.equal(JSON.stringify(ownerList).includes(privateValue), false);
    }
    await denial(qr.revoke(delegate, patient.id, publication.id));
    await denial(qr.inspect('x'.repeat(43)));
    const expected = {
      fields: selected,
      expiresAt: input.expiresAt,
      provenance: 'owner-reported',
    };
    assert.deepEqual(await qr.inspect(token), expected);
    const events = async (id) =>
      (
        await runtime.query(
          `SELECT kind, actor_account_id FROM fmv.emergency_publication_events
       WHERE publication_id=$1 ORDER BY kind`,
          [id],
        )
      ).rows;
    const initialEvents = [
      { kind: 'emergency.public-viewed', actor_account_id: null },
      { kind: 'emergency.published', actor_account_id: actor },
    ];
    assert.deepEqual(await events(publication.id), initialEvents);
    await auditFailure(
      `publication_id='${publication.id}' AND kind='emergency.public-viewed'`,
      async () => {
        await assert.rejects(other.inspect(token), status(503));
        assert.deepEqual(await events(publication.id), initialEvents);
      },
    );

    // Exercise DB constraints directly as the application role, bypassing the service validators.
    const insert = (creator, selection, revision, expiresAt) =>
      runtime.query(
        `INSERT INTO fmv.emergency_publications(id,patient_id,creator_account_id,source_revision,
        selected_fields,request_id,payload_sha256,token_sha256,expires_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [
          randomUUID(),
          patient.id,
          creator,
          revision,
          selection,
          randomUUID(),
          'a'.repeat(64),
          randomUUID().replaceAll('-', '').repeat(2),
          expiresAt,
        ],
      );
    for (const args of [
      [caregiverId, input.fields, 1, input.expiresAt],
      [actor, ['contactPhone', 'contactPhone'], 1, input.expiresAt],
      [actor, ['note'], 1, input.expiresAt],
      [actor, input.fields, 1, await dbExpiry(-1000)],
      [actor, input.fields, 1, await dbExpiry(8 * 86400_000)],
    ])
      await assert.rejects(insert(...args), { code: '23514' });
    await assert.rejects(
      runtime.query(
        'UPDATE fmv.emergency_publications SET source_revision=source_revision WHERE id=$1',
        [publication.id],
      ),
      { code: '42501' },
    );
    await assert.rejects(
      runtime.query('DELETE FROM fmv.emergency_publications WHERE id=$1', [
        publication.id,
      ]),
      { code: '42501' },
    );
    await assert.rejects(
      runtime.query(
        'DELETE FROM fmv.emergency_publication_events WHERE publication_id=$1',
        [publication.id],
      ),
      { code: '42501' },
    );

    const revocations = await Promise.all([
      qr.revoke(principal, patient.id, publication.id),
      other.revoke(principal, patient.id, publication.id),
    ]);
    for (const r of revocations)
      assert.deepEqual(r, { revoked: true, protection: 'pending' });
    await denial(qr.inspect(token));
    assert.deepEqual(await events(publication.id), [
      ...initialEvents,
      { kind: 'emergency.revoked', actor_account_id: actor },
    ]);
    const fresh = await qr.create(principal, patient.id, {
      ...body,
      requestId: randomUUID(),
    });
    await save(1, { ...fields, note: 'Synthetic updated note only' });
    await denial(qr.inspect(fresh.token));
    await save(2, fields);
    await denial(qr.inspect(fresh.token));
    assert.equal(
      (await qr.list(principal, patient.id)).publications.find(
        (p) => p.id === fresh.publication.id,
      ).state,
      'source-invalid',
    );
    await assert.rejects(
      qr.create(principal, patient.id, { ...body, requestId: randomUUID() }),
      status(409),
    );
    await assert.rejects(insert(actor, input.fields, 1, input.expiresAt), {
      code: '23514',
    });

    const issue = async (expiresAt) => {
      const selection = { ...input, sourceRevision: 3, expiresAt };
      const current = await qr.preview(principal, patient.id, selection);
      return qr.create(principal, patient.id, {
        ...selection,
        requestId: randomUUID(),
        previewSha256: current.previewSha256,
        confirmed: true,
      });
    };
    const active = await issue(input.expiresAt);
    const expiresAt = await dbExpiry(3000);
    const expiring = await issue(expiresAt);
    await runtime.query(
      'SELECT pg_sleep(greatest(0,extract(epoch FROM ($1::timestamptz-clock_timestamp()))))',
      [expiresAt],
    );
    await denial(qr.inspect(expiring.token));
    assert.equal(
      (await qr.list(principal, patient.id)).publications.find(
        (p) => p.id === expiring.publication.id,
      ).state,
      'expired',
    );
    // A capped history must still give the owner a way to find and revoke
    // each active QR, even after fifty newer short-lived publications.
    for (let i = 0; i < 51; i++) {
      const newer = await insert(actor, input.fields, 3, input.expiresAt);
      await runtime.query(
        'UPDATE fmv.emergency_publications SET revoked_at=clock_timestamp(),revoker_account_id=$1 WHERE id=$2',
        [actor, newer.rows[0].id],
      );
    }
    const history = await qr.list(principal, patient.id);
    assert.equal(history.limited, true);
    assert.equal(history.publications.length, 50);
    assert.ok(
      history.publications.some(
        (p) => p.id === active.publication.id && p.state === 'active',
      ),
    );
    // Simulate a later ownership change in this disposable fixture. Keep the
    // source revision, fields, token and expiry intact to isolate issuer binding.
    const replacementId = randomUUID();
    await runtime.query(
      'INSERT INTO fmv.app_accounts(id,issuer,subject) VALUES($1,$2,$3)',
      [replacementId, principal.issuer, randomUUID()],
    );
    await owner.query(
      'UPDATE fmv.persons SET owner_account_id=$1 WHERE id=$2',
      [replacementId, patient.id],
    );
    await denial(qr.inspect(active.token));
    await denial(qr.list(principal, patient.id));
    assert.deepEqual(await events(active.publication.id), [
      { kind: 'emergency.published', actor_account_id: actor },
    ]);
  } finally {
    await Promise.all([
      qr.onModuleDestroy(),
      other.onModuleDestroy(),
      people.onModuleDestroy(),
      profiles.onModuleDestroy(),
    ]);
  }
}
