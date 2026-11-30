import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaAuthStore } from '../../../dist/auth/auth.store.js';
import { PrismaPersonStore } from '../../../dist/identity/person.store.js';

export async function verifyAccountLifecycle({ owner, runtime, runtimeUrl }) {
  const store = new PrismaAuthStore(runtimeUrl.href);
  const people = new PrismaPersonStore(runtimeUrl.href);
  const issuer = 'https://lifecycle.example.test';
  const otherIssuer = 'https://separate-lifecycle.example.test';
  const subject = randomUUID();
  const principal = { issuer, subject };
  const identity = [issuer, subject];
  const hash = randomUUID();
  const constraint = 'synthetic_audit_' + subject.replaceAll('-', '');
  const session = {
    idHash: hash,
    userId: subject,
    issuer,
    generation: '0',
    payload: 'synthetic-lifecycle-test',
    expiresAt: new Date(Date.now() + 60_000),
  };
  const state = async () =>
    (
      await runtime.query(
        'SELECT generation::text, last_kind, deactivated_at IS NOT NULL AS inactive FROM fmv.auth_lifecycle WHERE issuer=$1 AND subject=$2',
        identity,
      )
    ).rows[0];
  const events = async () =>
    (
      await runtime.query(
        'SELECT kind, generation::text FROM fmv.auth_lifecycle_events WHERE issuer=$1 AND subject=$2 ORDER BY fmv.auth_lifecycle_events.generation',
        identity,
      )
    ).rows;
  const sessionCount = async (boundIssuer) =>
    (
      await runtime.query(
        'SELECT count(*)::int AS n FROM fmv.auth_sessions WHERE issuer=$1 AND user_id=$2',
        [boundIssuer, subject],
      )
    ).rows[0].n;
  const transition = (kind) =>
    store.identity(issuer, subject, (_, tx) => tx.transition(kind));

  // The observer is an independent runtime connection. Its try-lock checks
  // contention without timing assumptions and releases at statement commit.
  const lockKey = 'auth-lifecycle:' + JSON.stringify(identity);
  const tryLock = async (shared) =>
    (
      await runtime.query(
        shared
          ? 'SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1,0)) AS acquired'
          : 'SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired',
        [lockKey],
      )
    ).rows[0].acquired;
  try {
    const tables = await runtime.query(
      `SELECT relrowsecurity,relforcerowsecurity,
        has_table_privilege(current_user,oid,'DELETE') AS can_delete,
        has_table_privilege(current_user,oid,'TRUNCATE') AS can_truncate
       FROM pg_class WHERE oid IN ('fmv.auth_lifecycle'::regclass,'fmv.auth_lifecycle_events'::regclass)`,
    );
    assert.equal(tables.rowCount, 2);
    for (const row of tables.rows)
      assert.deepEqual(row, {
        relrowsecurity: true,
        relforcerowsecurity: true,
        can_delete: false,
        can_truncate: false,
      });

    await store.identity(issuer, subject, (_, tx) => tx.put(session));
    await store.identity(otherIssuer, subject, (_, tx) =>
      tx.put({ ...session, idHash: randomUUID(), issuer: otherIssuer }),
    );
    const person = await people.create(principal, 'Synthetic lifecycle owner');
    const initial = { generation: '0', last_kind: null, inactive: false };
    assert.deepEqual(await state(), initial);
    await assert.rejects(
      runtime.query(
        `INSERT INTO fmv.auth_sessions(id_hash,user_id,payload,expires_at,issuer,generation)
         VALUES($1,$2,'synthetic',now(),$3,NULL)`,
        [randomUUID(), subject, issuer],
      ),
      (error) =>
        error.code === '23514' && error.constraint === 'auth_session_binding',
    );
    await assert.rejects(
      runtime.query(
        'UPDATE fmv.auth_lifecycle SET generation=99 WHERE issuer=$1 AND subject=$2',
        identity,
      ),
      { code: '42501' },
    );
    await assert.rejects(
      runtime.query(
        "INSERT INTO fmv.auth_lifecycle_events(issuer,subject,generation,kind) VALUES($1,$2,99,'deactivated')",
        identity,
      ),
      { code: '23514' },
    );

    await store.locked(hash, async (row) => {
      assert.equal(row?.generation, '0');
      assert.equal(await tryLock(false), false);
      assert.equal(await tryLock(true), true);
    });
    await store.identity(issuer, subject, async () => {
      assert.equal(await tryLock(true), false);
    });
    assert.equal(await tryLock(false), true);

    // Force the AFTER UPDATE audit INSERT to fail for this fixture alone.
    // The same store call below succeeds as soon as the constraint is removed.
    await owner.query(`ALTER TABLE fmv.auth_lifecycle_events ADD CONSTRAINT ${constraint}
      CHECK(subject <> '${subject}' OR kind <> 'deactivated') NOT VALID`);
    try {
      await assert.rejects(transition('deactivated'));
      assert.deepEqual(await state(), initial);
      assert.deepEqual(await events(), []);
      assert.equal(await sessionCount(issuer), 1);
    } finally {
      await owner.query(
        `ALTER TABLE fmv.auth_lifecycle_events DROP CONSTRAINT ${constraint}`,
      );
    }

    // Also fail after the audit and session deletion have both executed.
    const failure = new Error('Synthetic transition rollback');
    await assert.rejects(
      store.identity(issuer, subject, async (_, tx) => {
        await tx.transition('deactivated');
        assert.equal(await tx.read(hash), null);
        throw failure;
      }),
      (error) => error === failure,
    );
    assert.deepEqual(await state(), initial);
    assert.deepEqual(await events(), []);
    assert.equal(await sessionCount(issuer), 1);

    const before = await store.order();
    const disabled = await transition('deactivated');
    assert.ok(BigInt(disabled.generation) > BigInt(before));
    assert.deepEqual(await state(), {
      generation: disabled.generation,
      last_kind: 'deactivated',
      inactive: true,
    });
    assert.equal(await sessionCount(issuer), 0);
    assert.equal(await sessionCount(otherIssuer), 1);
    await assert.rejects(
      people.find(principal),
      (error) => error.getStatus?.() === 404,
    );
    await assert.rejects(
      runtime.query(
        "UPDATE fmv.auth_lifecycle_events SET kind='sessions.revoked' WHERE issuer=$1 AND subject=$2",
        identity,
      ),
      { code: '42501' },
    );
    await assert.rejects(
      runtime.query(
        'DELETE FROM fmv.auth_lifecycle_events WHERE issuer=$1 AND subject=$2',
        identity,
      ),
      { code: '42501' },
    );
    const fenced = await transition('sessions.revoked');
    assert.ok(fenced.deactivatedAt instanceof Date);
    const enabled = await transition('reactivated');
    assert.equal(enabled.deactivatedAt, null);
    assert.ok(BigInt(fenced.generation) > BigInt(disabled.generation));
    assert.ok(BigInt(enabled.generation) > BigInt(fenced.generation));
    assert.deepEqual(await events(), [
      { kind: 'deactivated', generation: disabled.generation },
      { kind: 'sessions.revoked', generation: fenced.generation },
      { kind: 'reactivated', generation: enabled.generation },
    ]);
    await assert.rejects(
      people.find(principal),
      (error) => error.getStatus?.() === 404,
    );
    assert.deepEqual(
      await people.find({ ...principal, authGeneration: enabled.generation }),
      person,
    );
    assert.equal(await sessionCount(issuer), 0);
  } finally {
    await Promise.all([store.close(), people.onModuleDestroy()]);
  }
}
