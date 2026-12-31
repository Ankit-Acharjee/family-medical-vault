import { PrismaClient } from '../generated/prisma/client.js';
import {
  createSharedPrismaClient,
  disconnectSharedPrismaClient,
} from '../common/database-pool.js';
import type { Prisma } from '../generated/prisma/client.js';
import { lockLifecycle, readLifecycle } from './lifecycle.js';
import type { LifecycleState, LifecycleTransition } from './lifecycle.js';
import {
  TokenRejection,
  recordTokenRejection,
} from '../common/token-rejection.js';
import type { TokenReason } from '../common/token-rejection.js';

export type StoredSession = {
  idHash: string;
  userId: string | null;
  payload: string;
  expiresAt: Date;
  issuer?: string | null;
  generation?: string | null;
};
export type SessionTransaction = {
  readonly lifecycle: LifecycleState | null;
  put: (record: StoredSession) => Promise<void>;
  remove: (idHash: string) => Promise<void>;
  removeUser: (userId: string) => Promise<void>;
};
export type IdentityTransaction = SessionTransaction & {
  read: (hash: string) => Promise<StoredSession | null>;
  transition: (kind: LifecycleTransition) => Promise<LifecycleState>;
};
export abstract class AuthStore {
  abstract order(): Promise<string>;
  abstract identity<T>(
    issuer: string,
    subject: string,
    work: (state: LifecycleState, tx: IdentityTransaction) => Promise<T>,
  ): Promise<T>;
  abstract insert(record: StoredSession): Promise<void>;
  abstract locked<T>(
    idHash: string,
    work: (record: StoredSession | null, tx: SessionTransaction) => Promise<T>,
  ): Promise<T>;
  abstract limit(id: string, until: Date, maximum: number): Promise<boolean>;
  abstract unlimit(id: string): Promise<void>;
  abstract close(): Promise<void>;
  abstract cleanup(): Promise<void>;
  // These return only after consumption has committed, before provider effects.
  abstract take(idHash: string): Promise<StoredSession | null>;
  abstract takeUser(idHash: string): Promise<StoredSession | null>;
  // Best-effort audit of a rejected sign-in link; never changes the outcome.
  async rejected(reason: TokenReason): Promise<void> {
    void reason;
  }
}

export class PrismaAuthStore extends AuthStore {
  private readonly db: PrismaClient;
  constructor(url: string) {
    super();
    this.db = createSharedPrismaClient(url, 'primary');
  }
  async insert(record: StoredSession) {
    await this.db
      .$executeRaw`INSERT INTO fmv.auth_sessions(id_hash,user_id,payload,expires_at,issuer,generation) VALUES(${record.idHash},${record.userId},${record.payload},${record.expiresAt},${record.issuer ?? null},${record.generation ?? null}::bigint)`;
  }
  private async put(db: Prisma.TransactionClient, record: StoredSession) {
    const generation = record.generation ?? null;
    await db.$executeRaw`INSERT INTO fmv.auth_sessions(id_hash,user_id,payload,expires_at,issuer,generation) VALUES(${record.idHash},${record.userId},${record.payload},${record.expiresAt},${record.issuer ?? null},${generation}::bigint) ON CONFLICT(id_hash) DO UPDATE SET user_id=EXCLUDED.user_id,payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at,issuer=EXCLUDED.issuer,generation=EXCLUDED.generation`;
  }
  private async row(
    db: Prisma.TransactionClient,
    hash: string,
    locked = false,
  ) {
    const rows = locked
      ? await db.$queryRaw<
          StoredSession[]
        >`SELECT id_hash AS "idHash",user_id AS "userId",payload,expires_at AS "expiresAt",issuer,generation::text AS generation FROM fmv.auth_sessions WHERE id_hash=${hash} FOR UPDATE`
      : await db.$queryRaw<
          StoredSession[]
        >`SELECT id_hash AS "idHash",user_id AS "userId",payload,expires_at AS "expiresAt",issuer,generation::text AS generation FROM fmv.auth_sessions WHERE id_hash=${hash}`;
    return rows[0] ?? null;
  }
  private methods(
    db: Prisma.TransactionClient,
    issuer: string | null,
    state: () => LifecycleState | null,
  ): SessionTransaction {
    return {
      get lifecycle() {
        return state();
      },
      put: (record) => this.put(db, record),
      remove: async (hash) => {
        await db.$executeRaw`DELETE FROM fmv.auth_sessions WHERE id_hash=${hash}`;
      },
      removeUser: async (userId) => {
        await db.$executeRaw`DELETE FROM fmv.auth_sessions WHERE user_id=${userId} AND issuer IS NOT DISTINCT FROM ${issuer}`;
      },
    };
  }
  async order() {
    const [row] = await this.db.$queryRaw<
      { value: string }[]
    >`SELECT nextval('fmv.auth_lifecycle_order')::text AS value`;
    return row!.value;
  }
  async identity<T>(
    issuer: string,
    subject: string,
    work: (state: LifecycleState, tx: IdentityTransaction) => Promise<T>,
  ) {
    return this.db.$transaction(
      async (db) => {
        await db.$executeRaw`SET LOCAL lock_timeout='5s'`;
        await lockLifecycle(db, issuer, subject, true);
        await db.$executeRaw`INSERT INTO fmv.auth_lifecycle(issuer,subject) VALUES(${issuer},${subject}) ON CONFLICT DO NOTHING`;
        let state = await readLifecycle(db, issuer, subject);
        const methods = this.methods(db, issuer, () => state);
        return work(state, {
          ...methods,
          get lifecycle() {
            return state;
          },
          read: (hash) => this.row(db, hash, true),
          transition: async (kind) => {
            const [next] = await db.$queryRaw<
              LifecycleState[]
            >`UPDATE fmv.auth_lifecycle SET last_kind=${kind},deactivated_at=CASE WHEN ${kind}='deactivated' THEN statement_timestamp() WHEN ${kind}='reactivated' THEN NULL ELSE deactivated_at END WHERE issuer=${issuer} AND subject=${subject} RETURNING issuer,subject,generation::text AS generation,deactivated_at AS "deactivatedAt"`;
            if (!next) throw new Error('Lifecycle transition unavailable');
            await methods.removeUser(subject);
            state = next;
            return state;
          },
        });
      },
      { timeout: 20000, maxWait: 5000 },
    );
  }
  async locked<T>(
    idHash: string,
    work: (record: StoredSession | null, tx: SessionTransaction) => Promise<T>,
  ): Promise<T> {
    return this.db.$transaction(
      async (db) => {
        await db.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        // Peek without a row lock; every bound path takes identity before session.
        const peek = await this.row(db, idHash);
        let lifecycle: LifecycleState | null = null;
        if (peek?.issuer && peek.userId) {
          await lockLifecycle(db, peek.issuer, peek.userId);
          lifecycle = await readLifecycle(db, peek.issuer, peek.userId);
        }
        const row = await this.row(db, idHash, true);
        if (row && (row.issuer !== peek?.issuer || row.userId !== peek?.userId))
          throw new Error('Session binding changed');
        return work(
          row,
          this.methods(db, peek?.issuer ?? null, () => lifecycle),
        );
      },
      { timeout: 20_000, maxWait: 5000 },
    );
  }
  async take(idHash: string) {
    return this.locked(idHash, async (row, tx) => {
      await tx.remove(idHash);
      return row;
    });
  }
  async takeUser(idHash: string) {
    const peek = await this.row(this.db, idHash);
    if (!peek?.issuer || !peek.userId) return null;
    return this.identity(peek.issuer, peek.userId, async (state, tx) => {
      const row = await tx.read(idHash);
      if (
        !row ||
        row.issuer !== state.issuer ||
        row.userId !== state.subject ||
        row.generation !== state.generation ||
        row.expiresAt.getTime() <= Date.now()
      )
        return null;
      await tx.transition('sessions.revoked');
      return row;
    });
  }
  override async rejected(reason: TokenReason) {
    await recordTokenRejection(
      this.db,
      new TokenRejection('auth.link', reason),
    );
  }
  async limit(id: string, until: Date, maximum: number) {
    const rows = await this.db.$queryRaw<
      { count: number }[]
    >`INSERT INTO fmv.auth_rate_limits (id, count, expires_at) VALUES (${id}, 1, ${until.toISOString()}::timestamptz) ON CONFLICT (id) DO UPDATE SET count = LEAST(fmv.auth_rate_limits.count + 1, ${maximum + 1}) RETURNING count`;
    return (rows[0]?.count ?? maximum + 1) <= maximum;
  }
  async unlimit(id: string) {
    await this.db.$executeRaw`DELETE FROM fmv.auth_rate_limits WHERE id=${id}`;
  }
  async cleanup() {
    await this.db
      .$executeRaw`DELETE FROM fmv.auth_sessions WHERE id_hash IN (SELECT id_hash FROM fmv.auth_sessions WHERE expires_at < now() LIMIT 1000)`;
    await this.db
      .$executeRaw`DELETE FROM fmv.auth_rate_limits WHERE id IN (SELECT id FROM fmv.auth_rate_limits WHERE expires_at < now() LIMIT 1000)`;
  }
  async close() {
    await disconnectSharedPrismaClient(this.db);
  }
}
