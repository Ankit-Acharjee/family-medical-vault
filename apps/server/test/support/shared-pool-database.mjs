import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createSharedPrismaClient,
  disconnectSharedPrismaClient,
  poolMax,
  sharedPoolStats,
} from '../../dist/common/database-pool.js';
import { PrismaAccessStore } from '../../dist/access/access.store.js';
import { PrismaAuthStore } from '../../dist/auth/auth.store.js';
import { PrismaDocumentStore } from '../../dist/documents/document.store.js';

const tiers = ['primary', 'documents', 'access', 'manifests'];
const counts = (field) =>
  Object.fromEntries(
    tiers.map((tier) => [
      tier,
      sharedPoolStats().find((s) => s.tier === tier)?.[field] ?? 0,
    ]),
  );
const delta = (after, before) =>
  Object.fromEntries(tiers.map((t) => [t, after[t] - before[t]]));

export async function verifySharedPools(runtimeUrl, owner) {
  const url = runtimeUrl.href;
  assert.ok(
    Object.values(poolMax).reduce((a, b) => a + b, 0) <= 15,
    'per-process budget fits the session pooler',
  );

  const wiringBefore = counts('clients');
  const stores = {
    auth: new PrismaAuthStore(url),
    access: new PrismaAccessStore(url),
    documents: new PrismaDocumentStore(url),
  };
  assert.deepEqual(delta(counts('clients'), wiringBefore), {
    primary: 1,
    documents: 1,
    access: 1,
    manifests: 1,
  });
  await Promise.all([
    stores.auth.close(),
    stores.access.onModuleDestroy(),
    stores.documents.onModuleDestroy(),
  ]);
  assert.deepEqual(counts('clients'), wiringBefore);

  const sessions = async () =>
    (
      await owner.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE usename = $1 AND backend_type = 'client backend'`,
        [decodeURIComponent(runtimeUrl.username)],
      )
    ).rows[0].n;
  const baselineSessions = await sessions();
  const documents = createSharedPrismaClient(url, 'documents');
  const access = createSharedPrismaClient(url, 'access');
  const manifests = createSharedPrismaClient(url, 'manifests');
  const other = createSharedPrismaClient(url, 'primary');
  const peak = Object.fromEntries(tiers.map((t) => [t, 0]));
  let peakSessions = 0,
    sampling = true;
  const sampler = (async () => {
    while (sampling) {
      peakSessions = Math.max(peakSessions, await sessions());
      const total = counts('total');
      for (const t of tiers) peak[t] = Math.max(peak[t], total[t]);
      await delay(10);
    }
  })();
  try {
    // Document work holds its connection while access checks and manifest
    // writes run on their own tiers; other requests keep their own tier.
    const [docs, others] = await Promise.all([
      Promise.all(
        Array.from({ length: 18 }, (_, i) =>
          documents.$transaction(
            async (tx) => {
              await tx.$queryRaw`SELECT pg_sleep(0.05)::text`;
              await access.$transaction(
                (inner) => inner.$queryRaw`SELECT pg_sleep(0.02)::text`,
                { maxWait: 5000, timeout: 15000 },
              );
              await manifests.$queryRaw`SELECT 1`;
              const [{ n }] = await tx.$queryRaw`SELECT ${i}::int AS n`;
              return n;
            },
            { maxWait: 5000, timeout: 15000 },
          ),
        ),
      ),
      Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          other.$transaction(
            async (tx) => {
              const [{ n }] = await tx.$queryRaw`SELECT ${i}::int AS n`;
              return n;
            },
            { maxWait: 5000, timeout: 15000 },
          ),
        ),
      ),
    ]);
    assert.deepEqual(
      docs,
      Array.from({ length: 18 }, (_, i) => i),
    );
    assert.deepEqual(
      others,
      Array.from({ length: 8 }, (_, i) => i),
    );
  } finally {
    sampling = false;
    await sampler;
    await Promise.all(
      [documents, access, manifests, other].map((c) =>
        disconnectSharedPrismaClient(c),
      ),
    );
  }
  assert.ok(peak.documents > 1 && peak.documents <= poolMax.documents);
  assert.ok(peak.access > 0 && peak.access <= poolMax.access);
  assert.ok(peak.manifests > 0 && peak.manifests <= poolMax.manifests);
  assert.ok(peak.primary > 0 && peak.primary <= poolMax.primary);
  assert.ok(
    peakSessions <=
      baselineSessions + Object.values(poolMax).reduce((a, b) => a + b, 0),
    `peak ${peakSessions} sessions exceeded the shared budget`,
  );
  assert.deepEqual(counts('clients'), wiringBefore);
}
