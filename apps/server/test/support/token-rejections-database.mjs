import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { CaregiverService } from '../../dist/access/caregiver.service.js';
import { EmergencyProfileService } from '../../dist/emergency/emergency-profile.service.js';
import { EmergencyQrService } from '../../dist/emergency/emergency-qr.service.js';
import { PrismaPersonStore } from '../../dist/identity/person.store.js';
import { ProfileActivationService } from '../../dist/identity/profile-activation.service.js';
import { TemporaryLinksService } from '../../dist/sharing/temporary-links.service.js';
import { MemoryObjectStore } from '../../dist/documents/memory-object-store.js';
import { PrismaAuthStore } from '../../dist/auth/auth.store.js';
import { AuthService } from '../../dist/auth/auth.service.js';
import { digest, opaque } from '../../dist/auth/auth.crypto.js';
import { FakeProvider } from './auth-fixture.mjs';

// Rejected token uses are audited after rollback, never change the 404 and
// collapse floods into per-minute buckets. Synthetic fixtures only.
export async function verifyTokenRejections({ owner, runtime, runtimeUrl }) {
  const url = runtimeUrl.href;
  const access = new CaregiverService(url),
    profiles = new EmergencyProfileService(url),
    qr = new EmergencyQrService(url),
    activations = new ProfileActivationService(url),
    links = new TemporaryLinksService(url, new MemoryObjectStore()),
    people = new PrismaPersonStore(url),
    store = new PrismaAuthStore(url),
    auth = new AuthService(
      {
        origin: 'http://localhost:5173',
        providerUrl: 'https://token-rejections.example.test',
        publicKey: 'sb_publishable_fixture',
        encryptionKey: Buffer.alloc(32, 7),
        databaseUrl: url,
        secure: false,
      },
      store,
      new FakeProvider(),
    );
  const principal = {
    issuer: 'https://token-rejections.example.test',
    subject: randomUUID(),
  };
  const recipient = { ...principal, subject: randomUUID() };
  const third = { ...principal, subject: randomUUID() };
  const notFound = (promise) =>
    assert.rejects(promise, (e) => e.getStatus?.() === 404);
  const rows = async (surface, target = null) =>
    (
      await runtime.query(
        'SELECT reason,patient_id AS "patientId",sum(count)::int AS count FROM fmv.token_rejections WHERE surface=$1 AND target_id IS NOT DISTINCT FROM $2::uuid GROUP BY reason,patient_id ORDER BY reason',
        [surface, target],
      )
    ).rows;
  const reasons = async (surface, target) =>
    (await rows(surface, target)).map((r) => r.reason);
  const unknownCount = async (surface) =>
    (
      await runtime.query(
        "SELECT coalesce(sum(count),0)::int AS n FROM fmv.token_rejections WHERE surface=$1 AND reason='unknown' AND target_id IS NULL",
        [surface],
      )
    ).rows[0].n;
  const reasonCount = async (surface, reason) =>
    (
      await runtime.query(
        'SELECT coalesce(sum(count),0)::int AS n FROM fmv.token_rejections WHERE surface=$1 AND reason=$2 AND target_id IS NULL',
        [surface, reason],
      )
    ).rows[0].n;
  const dbExpiry = async (milliseconds) =>
    (
      await runtime.query(
        "SELECT clock_timestamp() + $1::int * interval '1 millisecond' AS expiry",
        [milliseconds],
      )
    ).rows[0].expiry.toISOString();
  try {
    const patient = await people.create(principal, 'Synthetic audit owner');
    await people.create(recipient, 'Synthetic audit recipient');
    await people.create(third, 'Synthetic audit third');

    // Unknown tokens on every surface, with no target and no patient.
    const unknown = 'x'.repeat(43);
    const before = {
      invitation: await unknownCount('caregiver.invitation'),
      activation: await unknownCount('profile.activation'),
      link: await unknownCount('temporary.link'),
      qr: await unknownCount('emergency.qr'),
      auth: await unknownCount('auth.link'),
    };
    await notFound(access.claim(recipient, unknown));
    await notFound(access.inspect(recipient, unknown));
    await notFound(activations.inspect(recipient, unknown));
    await notFound(links.inspect(unknown));
    await notFound(qr.inspect(unknown));
    await assert.rejects(auth.callback(opaque(), 'code', opaque()));
    assert.equal(
      await unknownCount('caregiver.invitation'),
      before.invitation + 2,
    );
    assert.equal(
      await unknownCount('profile.activation'),
      before.activation + 1,
    );
    assert.equal(await unknownCount('temporary.link'), before.link + 1);
    assert.equal(await unknownCount('emergency.qr'), before.qr + 1);
    assert.equal(await unknownCount('auth.link'), before.auth + 1);

    // A flood collapses into one row per minute.
    const flood = await unknownCount('temporary.link');
    await Promise.all(
      Array.from({ length: 50 }, () => notFound(links.inspect(unknown))),
    );
    assert.equal(await unknownCount('temporary.link'), flood + 50);
    const buckets = (
      await runtime.query(
        "SELECT count(*)::int AS n FROM fmv.token_rejections WHERE surface='temporary.link' AND reason='unknown'",
      )
    ).rows[0].n;
    assert.ok(buckets <= 3, 'floods are bucketed, not one row per hit');

    // Caregiver invitations: consumed, revoked and not permitted, with target.
    const proposal = {
      actions: ['view'],
      scope: { kind: 'patient' },
      expiresInHours: 1,
    };
    const claimed = await access.create(principal, patient.id, proposal);
    await notFound(access.claim(principal, claimed.token));
    await access.claim(recipient, claimed.token);
    await notFound(access.claim(third, claimed.token));
    await notFound(access.inspect(third, claimed.token));
    assert.deepEqual(await reasons('caregiver.invitation', claimed.id), [
      'consumed',
      'not_permitted',
    ]);
    const consumedRow = (await rows('caregiver.invitation', claimed.id)).find(
      (r) => r.reason === 'consumed',
    );
    assert.equal(consumedRow.patientId, patient.id);
    assert.equal(consumedRow.count, 2);
    const revoked = await access.create(principal, patient.id, proposal);
    await access.revoke(principal, patient.id, revoked.id, true);
    await notFound(access.claim(recipient, revoked.token));
    assert.deepEqual(await reasons('caregiver.invitation', revoked.id), [
      'revoked',
    ]);

    const stale = await access.create(principal, patient.id, proposal);
    // Owner-side fixture time travel through a temporary policy (FORCE RLS).
    await owner.query(
      'CREATE POLICY synthetic_invitation_age ON fmv.access_invitations FOR ALL TO CURRENT_USER USING (true) WITH CHECK (true)',
    );
    try {
      const aged = await owner.query(
        "UPDATE fmv.access_invitations SET created_at=created_at-interval '2 hours',expires_at=expires_at-interval '2 hours' WHERE id=$1::uuid",
        [stale.id],
      );
      assert.equal(aged.rowCount, 1);
    } finally {
      await owner.query(
        'DROP POLICY synthetic_invitation_age ON fmv.access_invitations',
      );
    }
    await notFound(access.claim(recipient, stale.token));
    assert.deepEqual(await rows('caregiver.invitation', stale.id), [
      { reason: 'expired', patientId: patient.id, count: 1 },
    ]);

    // Sign-in links: an expired flow is recorded without a target or patient.
    const expiredLinks = await reasonCount('auth.link', 'expired');
    const flow = await auth.begin('google');
    const agedFlow = await runtime.query(
      "UPDATE fmv.auth_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id_hash=$1",
      [digest(flow.id)],
    );
    assert.equal(agedFlow.rowCount, 1);
    await assert.rejects(auth.callback(flow.id, 'code', opaque()));
    assert.equal(await reasonCount('auth.link', 'expired'), expiredLinks + 1);

    // Emergency QR: expired, revoked and superseded.
    const fields = {
      contactName: 'Synthetic contact',
      contactRelationship: 'Synthetic relationship',
      contactPhone: '+1 555 0100',
      note: 'Synthetic note',
    };
    const save = (revision) =>
      profiles.save(principal, patient.id, {
        expectedRevision: revision,
        requestId: randomUUID(),
        confirmed: true,
        fields,
      });
    await save(0);
    const publish = async (revision, milliseconds) => {
      const input = {
        sourceRevision: revision,
        fields: ['contactName'],
        expiresAt: await dbExpiry(milliseconds),
      };
      const preview = await qr.preview(principal, patient.id, input);
      const result = await qr.create(principal, patient.id, {
        ...input,
        previewSha256: preview.previewSha256,
        requestId: randomUUID(),
        confirmed: true,
      });
      return { id: result.publication.id, token: result.token };
    };
    const expiring = await publish(1, 3000);
    const ended = await publish(1, 3600_000);
    const replaced = await publish(1, 3600_000);
    await qr.inspect(expiring.token);
    await qr.revoke(principal, patient.id, ended.id);
    await notFound(qr.inspect(ended.token));
    await save(1);
    await notFound(qr.inspect(replaced.token));
    await new Promise((r) => globalThis.setTimeout(r, 3100));
    await notFound(qr.inspect(expiring.token));
    assert.deepEqual(await reasons('emergency.qr', ended.id), ['revoked']);
    assert.deepEqual(await reasons('emergency.qr', replaced.id), [
      'superseded',
    ]);
    assert.deepEqual(await reasons('emergency.qr', expiring.id), ['expired']);

    // A failing audit write never changes the client's 404.
    const blocker = 'synthetic_block_' + randomUUID().replaceAll('-', '');
    await owner.query(
      `ALTER TABLE fmv.token_rejections ADD CONSTRAINT ${blocker} CHECK(false) NOT VALID`,
    );
    const blocked = await unknownCount('emergency.qr');
    try {
      await notFound(qr.inspect(unknown));
    } finally {
      await owner.query(
        `ALTER TABLE fmv.token_rejections DROP CONSTRAINT ${blocker}`,
      );
    }
    assert.equal(await unknownCount('emergency.qr'), blocked);

    // The runtime can add and count, never erase or rewrite the reason.
    await assert.rejects(
      runtime.query('DELETE FROM fmv.token_rejections'),
      (e) => e.code === '42501',
    );
    await assert.rejects(
      runtime.query("UPDATE fmv.token_rejections SET reason='unknown'"),
      (e) => e.code === '42501',
    );
    const leaked = (
      await runtime.query(
        "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='fmv' AND table_name='token_rejections' AND column_name ~ '(token|hash|ip|email)'",
      )
    ).rows[0].n;
    assert.equal(leaked, 0);
  } finally {
    await Promise.all([
      access.onModuleDestroy(),
      profiles.onModuleDestroy(),
      people.onModuleDestroy(),
      qr.onModuleDestroy(),
      activations.onModuleDestroy(),
      links.onModuleDestroy(),
      auth.onModuleDestroy(),
    ]);
  }
}
