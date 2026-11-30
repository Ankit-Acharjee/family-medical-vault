// Disposable synthetic database fixture; never run against hosted data.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CaregiverService } from '../../dist/access/caregiver.service.js';

export async function verifyCaregiverDescendants({
  owner,
  runtime,
  runtimeUrl,
  vault,
  insertGrant,
}) {
  const service = new CaregiverService(runtimeUrl.href),
    other = new CaregiverService(runtimeUrl.href),
    created = [],
    descendants = [];
  const suffix = randomUUID().replaceAll('-', ''),
    sequence = `synthetic_revoke_probe_${suffix}`,
    trigger = `synthetic_revoke_failure_${suffix}`,
    fn = `synthetic_revoke_failure_${suffix}`;
  let sequenceCreated = false,
    functionCreated = false,
    triggerCreated = false;
  const grant = async (overrides = {}) => {
    const result = await insertGrant(runtime, vault, {
      actions: ['manage', 'view'],
      scopeKind: 'patient',
      expiresAt: new Date(Date.now() + 4 * 3600000),
      ...overrides,
    });
    created.push(result.id);
    return result;
  };
  const edge = async (child, parent) =>
    runtime.query(
      'INSERT INTO fmv.access_grant_dependencies(patient_id,grant_id,parent_grant_id) VALUES($1::uuid,$2::uuid,$3::uuid)',
      [vault.patientId, child.id, parent.id],
    );
  const states = async () =>
    (
      await runtime.query(
        'SELECT id,revoked_at FROM fmv.access_grants WHERE id=ANY($1::uuid[]) ORDER BY id',
        [created],
      )
    ).rows;
  const events = async () =>
    (
      await runtime.query(
        `SELECT id,patient_id,actor_account_id,kind,grant_id,occurred_at FROM fmv.access_events
     WHERE kind='grant.revoked' AND grant_id=ANY($1::uuid[]) ORDER BY id`,
        [created],
      )
    ).rows;
  try {
    // Bounded legitimate grant graph: owner -> manager, 32 independent branches,
    // two narrower children per branch. Issuer matches parent grantee, scopes
    // stay patient-wide, child actions are subsets and expiry only decreases.
    // Existing API tests separately establish create/claim/approve edge capture.
    const root = await grant();
    descendants.push(root.id);
    let alreadyRevoked;
    for (let branch = 0; branch < 32; branch++) {
      const child = await grant({
        issuerAccountId: vault.caregiverAccountId,
        granteeAccountId: vault.strangerAccountId,
        expiresAt: new Date(Date.now() + 3 * 3600000),
      });
      descendants.push(child.id);
      await edge(child, root);
      for (let leaf = 0; leaf < 2; leaf++) {
        const grandchild = await grant({
          issuerAccountId: vault.strangerAccountId,
          granteeAccountId: vault.caregiverAccountId,
          actions: ['view'],
          expiresAt: new Date(Date.now() + 2 * 3600000),
        });
        descendants.push(grandchild.id);
        await edge(grandchild, child);
        alreadyRevoked ??= grandchild;
      }
    }
    assert.equal(descendants.length, 97);
    // Same patient and recipients, independently owner-issued and with their own
    // unrelated descendant: none may be swept up by account- or patient-wide SQL.
    const independent = await grant({
      granteeAccountId: vault.strangerAccountId,
    });
    const independentChild = await grant({
      issuerAccountId: vault.strangerAccountId,
      granteeAccountId: vault.caregiverAccountId,
      actions: ['view'],
      expiresAt: new Date(Date.now() + 2 * 3600000),
    });
    await edge(independentChild, independent);
    const unrelated = [independent.id, independentChild.id];
    await service.revoke(
      vault.ownerPrincipal,
      vault.patientId,
      alreadyRevoked.id,
    );
    const beforeStates = await states(),
      beforeEvents = await events();
    assert.equal(beforeEvents.length, 1);
    assert.equal(beforeEvents[0].grant_id, alreadyRevoked.id);

    // Fail on the second audit row: the first row was attempted too, so this
    // checks rollback of an in-progress audit batch as well as every grant UPDATE.
    // Sequence advancement is intentionally nontransactional, unlike the rows.
    await owner.query(`CREATE SEQUENCE fmv.${sequence}`);
    sequenceCreated = true;
    await owner.query(`GRANT USAGE ON SEQUENCE fmv.${sequence} TO fmv_app`);
    await owner.query(`CREATE FUNCTION fmv.${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.kind='grant.revoked' AND nextval('fmv.${sequence}')>=2 THEN
        RAISE EXCEPTION 'Synthetic descendant audit failure';
      END IF; RETURN NEW; END $$`);
    functionCreated = true;
    await owner.query(
      `CREATE TRIGGER ${trigger} BEFORE INSERT ON fmv.access_events FOR EACH ROW EXECUTE FUNCTION fmv.${fn}()`,
    );
    triggerCreated = true;
    try {
      await assert.rejects(
        service.revoke(vault.ownerPrincipal, vault.patientId, root.id),
        (error) => error.getStatus?.() === 503,
      );
      assert.deepEqual(await states(), beforeStates);
      assert.deepEqual(await events(), beforeEvents);
      assert.equal(
        Number(
          (await owner.query(`SELECT last_value FROM fmv.${sequence}`)).rows[0]
            .last_value,
        ),
        2,
      );
    } finally {
      await owner.query(`DROP TRIGGER ${trigger} ON fmv.access_events`);
      triggerCreated = false;
      await owner.query(`DROP FUNCTION fmv.${fn}()`);
      functionCreated = false;
      await owner.query(`DROP SEQUENCE fmv.${sequence}`);
      sequenceCreated = false;
    }

    // Count audit INSERT statements, not elapsed time: a wide tree must not
    // require one database command per descendant. Zero-row retry INSERTs
    // still fire this statement trigger, so each revoke invocation counts once.
    await owner.query(`CREATE SEQUENCE fmv.${sequence}`);
    sequenceCreated = true;
    await owner.query(`GRANT USAGE ON SEQUENCE fmv.${sequence} TO fmv_app`);
    await owner.query(`CREATE FUNCTION fmv.${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      PERFORM nextval('fmv.${sequence}'); RETURN NULL; END $$`);
    functionCreated = true;
    await owner.query(
      `CREATE TRIGGER ${trigger} AFTER INSERT ON fmv.access_events FOR EACH STATEMENT EXECUTE FUNCTION fmv.${fn}()`,
    );
    triggerCreated = true;

    // Independent authorized callers must serialize and append only one event
    // per newly revoked descendant. There is no output-order dependency.
    await Promise.all([
      service.revoke(vault.ownerPrincipal, vault.patientId, root.id),
      other.revoke(vault.ownerPrincipal, vault.patientId, root.id),
    ]);
    assert.equal(
      Number(
        (await owner.query(`SELECT last_value FROM fmv.${sequence}`)).rows[0]
          .last_value,
      ),
      2,
    );
    const afterStates = await states(),
      afterEvents = await events();
    const byId = new Map(afterStates.map((row) => [row.id, row.revoked_at]));
    for (const id of descendants) assert.ok(byId.get(id) instanceof Date);
    for (const id of unrelated) assert.equal(byId.get(id), null);
    assert.deepEqual(
      afterStates.find((row) => row.id === alreadyRevoked.id),
      beforeStates.find((row) => row.id === alreadyRevoked.id),
    );
    assert.equal(afterEvents.length, 97);
    for (const id of descendants) {
      const matching = afterEvents.filter((row) => row.grant_id === id);
      assert.equal(matching.length, 1);
      assert.equal(matching[0].patient_id, vault.patientId);
      assert.equal(matching[0].actor_account_id, vault.ownerAccountId);
    }
    for (const id of unrelated)
      assert.equal(afterEvents.filter((row) => row.grant_id === id).length, 0);
    await service.revoke(vault.ownerPrincipal, vault.patientId, root.id);
    await other.revoke(vault.ownerPrincipal, vault.patientId, root.id);
    assert.equal(
      Number(
        (await owner.query(`SELECT last_value FROM fmv.${sequence}`)).rows[0]
          .last_value,
      ),
      4,
    );
    assert.deepEqual(await states(), afterStates);
    assert.deepEqual(await events(), afterEvents);
  } finally {
    if (triggerCreated)
      await owner.query(`DROP TRIGGER ${trigger} ON fmv.access_events`);
    if (functionCreated) await owner.query(`DROP FUNCTION fmv.${fn}()`);
    if (sequenceCreated) await owner.query(`DROP SEQUENCE fmv.${sequence}`);
    // Synthetic fixture cleanup only: retained rows/audits remain for assertions
    // and cluster disposal, but no active helper grant contaminates later tests.
    if (created.length)
      await owner.query(
        'UPDATE fmv.access_grants SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=ANY($1::uuid[])',
        [created],
      );
    await service.onModuleDestroy();
    await other.onModuleDestroy();
  }
}
