import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { setTimeout as schedule, clearTimeout as cancel } from 'node:timers';
import { PrismaAccessStore } from '../../dist/access/access.store.js';

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

export async function verifyAccessAcquisition(runtimeUrl, vault) {
  const store = new PrismaAccessStore(runtimeUrl.href);
  try {
    for (const operation of ['load', 'list']) {
      const entered = deferred(),
        release = deferred();
      let count = 0,
        setupTimer;
      // This fixture intentionally saturates this store's own three-client pool.
      // TypeScript private is erased in JS; no production test API is exposed.
      const blockers = Array.from({ length: 3 }, () =>
        store.db
          .$transaction(
            async () => {
              if (++count === 3) entered.resolve(true);
              await release.promise;
            },
            { maxWait: 5000, timeout: 10000 },
          )
          .then(
            () => true,
            () => false,
          ),
      );
      try {
        const ready = await Promise.race([
          entered.promise,
          new Promise((resolve) => {
            setupTimer = schedule(() => resolve(false), 5000);
          }),
        ]);
        cancel(setupTimer);
        assert.ok(ready, 'All fixture pool blockers must acquire promptly');
        // Capture rejection immediately: the old default fails before release.
        const pending = (
          operation === 'load'
            ? store.load(vault.ownerPrincipal, vault.patientId)
            : store.list(vault.ownerPrincipal)
        ).then(
          (value) => ({ ok: true, value, settledAt: Date.now() }),
          () => ({ ok: false, settledAt: Date.now() }),
        );
        await delay(3000);
        const releasedAt = Date.now();
        release.resolve();
        const result = await pending;
        assert.ok(
          result.ok,
          'Access read must survive bounded pool acquisition contention',
        );
        assert.ok(
          result.settledAt >= releasedAt,
          'Access read must remain queued until fixture pool clients are released',
        );
        if (operation === 'load') {
          assert.ok(
            result.value.accountId === vault.ownerAccountId &&
              result.value.patient?.id === vault.patientId &&
              result.value.patient.ownerAccountId === vault.ownerAccountId,
            'Queued access read must retain the expected owner and patient',
          );
          assert.ok(
            result.value.now instanceof Date &&
              result.value.now.getTime() >= releasedAt - 1000,
            'Authorization clock must be captured after pool acquisition',
          );
        } else {
          assert.ok(
            result.value.some(
              (patient) =>
                patient.id === vault.patientId &&
                patient.relationship === 'self',
            ),
            'Queued patient list must include the expected owned patient',
          );
        }
      } finally {
        cancel(setupTimer);
        release.resolve();
        const released = await Promise.all(blockers);
        assert.ok(
          released.every(Boolean),
          'Fixture pool transactions must release and settle successfully',
        );
      }
    }
  } finally {
    await store.onModuleDestroy();
  }
}
