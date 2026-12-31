import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { errorKind } from './error-kind.js';

// Only documents work waits on access/manifests, which wait on nothing: no deadlock.
export type PoolTier = 'primary' | 'documents' | 'access' | 'manifests';

export const poolMax: Readonly<Record<PoolTier, number>> = {
  primary: 4,
  documents: 3,
  access: 3,
  manifests: 1,
};

interface SharedPool {
  pool: pg.Pool;
  clients: number;
}

const pools = new Map<string, SharedPool>();
const owners = new WeakMap<PrismaClient, string>();

function poolKey(url: string, tier: PoolTier) {
  return `${tier}\u0000${url}`;
}

export function createSharedPrismaClient(
  url: string,
  tier: PoolTier,
): PrismaClient {
  const key = poolKey(url, tier);
  let shared = pools.get(key);
  if (!shared) {
    const pool = new pg.Pool({
      connectionString: url,
      // Prisma's pg timestamp codec requires UTC on the database session.
      options: '-c timezone=UTC',
      max: poolMax[tier],
      connectionTimeoutMillis: 5000,
      // Each new connection costs a TCP + TLS + SCRAM handshake to the remote
      // pooler (~0.5 s measured). Keep idle clients for a minute instead of pg's
      // 10 s default; the 11-connection budget already fits the 15 pooler slots.
      idleTimeoutMillis: 60_000,
      keepAlive: true,
      // pg's default 0 means the OS default (~2 h): probe well inside the idle window.
      keepAliveInitialDelayMillis: 10_000,
    });
    pool.setMaxListeners(64);
    // Unhandled idle-client errors would crash the process.
    pool.on('error', (error) =>
      process.stderr.write(
        `${JSON.stringify({ event: 'db_pool_error', tier, errorKind: errorKind(error) })}\n`,
      ),
    );
    shared = { pool, clients: 0 };
    pools.set(key, shared);
  }
  shared.clients += 1;
  const client = new PrismaClient({
    adapter: new PrismaPg(shared.pool),
    log: [],
  });
  owners.set(client, key);
  return client;
}

export async function disconnectSharedPrismaClient(
  client: PrismaClient | null | undefined,
): Promise<void> {
  if (!client) return;
  const key = owners.get(client);
  owners.delete(client);
  try {
    await client.$disconnect();
  } finally {
    const shared = key ? pools.get(key) : undefined;
    if (shared && --shared.clients === 0) {
      pools.delete(key!);
      await shared.pool.end();
    }
  }
}

export function sharedPoolStats() {
  return [...pools.entries()].map(([key, { pool, clients }]) => ({
    tier: key.slice(0, key.indexOf('\u0000')) as PoolTier,
    clients,
    max: pool.options.max,
    total: pool.totalCount,
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  }));
}
