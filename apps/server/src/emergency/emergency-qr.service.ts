import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '../generated/prisma/client.js';
import {
  createSharedPrismaClient,
  disconnectSharedPrismaClient,
} from '../common/database-pool.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  isEmergencyQrPreviewInput,
  isCreateEmergencyQr,
  isEmergencyQrPreview,
  isEmergencyQrPublic,
} from '@fmv/contracts';
import type {
  EmergencyQrPreviewInput,
  EmergencyQrField,
  EmergencyQrSummary,
  EmergencyQrPublic,
} from '@fmv/contracts';
import { digest, opaque, validOpaque } from '../auth/auth.crypto.js';
import type { Principal } from '../identity/person.store.js';
import { PermissionService, isUuid } from '../access/permission.service.js';
import {
  TransactionAccessStore,
  lockAccessPatient,
  transactionClock,
} from '../access/transaction-access.store.js';
import {
  TokenRejection,
  lifecycleReason,
  recordTokenRejection,
  rejectToken,
} from '../common/token-rejection.js';

type Tx = Prisma.TransactionClient;
type Row = {
  id: string;
  patientId: string;
  creatorId: string;
  sourceRevision: number;
  selectedFields: EmergencyQrField[];
  requestId: string;
  payloadHash: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  current: boolean;
};
const columns = `l.id,l.patient_id AS "patientId",l.creator_account_id AS "creatorId",l.source_revision AS "sourceRevision",l.selected_fields AS "selectedFields",l.request_id AS "requestId",l.payload_sha256 AS "payloadHash",l.created_at AS "createdAt",l.expires_at AS "expiresAt",l.revoked_at AS "revokedAt",(EXISTS(SELECT 1 FROM fmv.persons p WHERE p.id=l.patient_id AND p.owner_account_id=l.creator_account_id) AND l.source_revision=(SELECT e.revision FROM fmv.emergency_profile_entries e WHERE e.patient_id=l.patient_id ORDER BY e.revision DESC LIMIT 1)) AS current`;
export const hashEmergencyQr = (token: unknown) =>
  validOpaque(token) ? digest(`fmv-emergency-qr-v1:${token}`) : null;
const summary = (row: Row, now: Date): EmergencyQrSummary => ({
  id: row.id,
  sourceRevision: row.sourceRevision,
  selectedFields: row.selectedFields,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  state: row.revokedAt
    ? 'revoked'
    : row.expiresAt <= now
      ? 'expired'
      : !row.current
        ? 'source-invalid'
        : 'active',
});

export class EmergencyQrService implements OnModuleDestroy {
  private readonly db: PrismaClient | null;
  constructor(url: string | null) {
    this.db = url ? createSharedPrismaClient(url, 'primary') : null;
  }
  async onModuleDestroy() {
    await disconnectSharedPrismaClient(this.db);
  }
  private async tx<T>(p: string, work: (db: Tx) => Promise<T>) {
    if (!isUuid(p)) throw new NotFoundException();
    if (!this.db) throw new ServiceUnavailableException();
    try {
      return await this.db.$transaction(
        async (db) => {
          await db.$executeRaw`SET LOCAL statement_timeout='8s'`;
          await lockAccessPatient(db, p);
          return work(db);
        },
        { maxWait: 5000, timeout: 15000 },
      );
    } catch (e) {
      await recordTokenRejection(this.db, e);
      if (
        e instanceof BadRequestException ||
        e instanceof ConflictException ||
        e instanceof NotFoundException ||
        e instanceof ServiceUnavailableException
      )
        throw e;
      throw new ServiceUnavailableException();
    }
  }
  private async owner(db: Tx, principal: Principal, p: string) {
    const permissions = new PermissionService(new TransactionAccessStore(db));
    const s = await permissions.snapshot(principal, p);
    if (!s.accountId || s.patient?.ownerAccountId !== s.accountId)
      throw new NotFoundException();
    return s.accountId;
  }
  private async source(db: Tx, p: string) {
    return (
      (
        await db.$queryRaw<
          {
            revision: number;
            fields: Partial<Record<EmergencyQrField, string>>;
          }[]
        >`SELECT revision,jsonb_strip_nulls(fields-'note') AS fields FROM fmv.emergency_profile_entries WHERE patient_id=${p}::uuid ORDER BY revision DESC LIMIT 1`
      )[0] ?? null
    );
  }
  private async prepare(db: Tx, p: string, input: EmergencyQrPreviewInput) {
    const now = await transactionClock(db),
      expires = new Date(input.expiresAt);
    if (expires <= now || expires.getTime() - now.getTime() > 7 * 24 * 3600000)
      throw new BadRequestException();
    const source = await this.source(db, p);
    if (!source || source.revision !== input.sourceRevision)
      throw new ConflictException();
    const selected = [...input.fields].sort(),
      values: Partial<Record<EmergencyQrField, string>> = {};
    for (const k of selected) {
      const value = source.fields[k];
      if (typeof value !== 'string' || !value) throw new BadRequestException();
      values[k] = value;
    }
    const previewSha256 = digest(
      JSON.stringify({
        patientId: p,
        sourceRevision: input.sourceRevision,
        fields: values,
        expiresAt: input.expiresAt,
      }),
    );
    const result = {
      sourceRevision: input.sourceRevision,
      fields: values,
      expiresAt: input.expiresAt,
      previewSha256,
    };
    if (!isEmergencyQrPreview(result)) throw new ServiceUnavailableException();
    return result;
  }
  async preview(principal: Principal, patientId: string, input: unknown) {
    if (!isEmergencyQrPreviewInput(input)) throw new BadRequestException();
    const p = patientId.toLowerCase();
    return this.tx(p, async (db) => {
      await this.owner(db, principal, p);
      return this.prepare(db, p, input);
    });
  }
  async create(principal: Principal, patientId: string, input: unknown) {
    if (!isCreateEmergencyQr(input)) throw new BadRequestException();
    const p = patientId.toLowerCase(),
      fields = [...input.fields].sort();
    const payloadHash = digest(
      JSON.stringify({
        sourceRevision: input.sourceRevision,
        fields,
        expiresAt: input.expiresAt,
        previewSha256: input.previewSha256,
      }),
    );
    return this.tx(p, async (db) => {
      const actor = await this.owner(db, principal, p);
      const prior = (
        await db.$queryRawUnsafe<Row[]>(
          `SELECT ${columns} FROM fmv.emergency_publications l WHERE l.patient_id=$1::uuid AND l.request_id=$2::uuid`,
          p,
          input.requestId,
        )
      )[0];
      if (prior) {
        if (prior.payloadHash !== payloadHash) throw new ConflictException();
        return {
          publication: summary(prior, await transactionClock(db)),
          token: null,
          created: false,
        };
      }
      const preview = await this.prepare(db, p, input);
      if (preview.previewSha256 !== input.previewSha256)
        throw new ConflictException();
      const [count] = await db.$queryRaw<
        { n: number }[]
      >`SELECT count(*)::int AS n FROM fmv.emergency_publications WHERE patient_id=${p}::uuid AND revoked_at IS NULL AND expires_at>clock_timestamp()`;
      if (count!.n >= 20) throw new ConflictException();
      const id = randomUUID(),
        token = opaque();
      await db.$executeRaw`INSERT INTO fmv.emergency_publications(id,patient_id,creator_account_id,source_revision,selected_fields,request_id,payload_sha256,token_sha256,expires_at) VALUES(${id}::uuid,${p}::uuid,${actor}::uuid,${input.sourceRevision},${fields}::text[],${input.requestId}::uuid,${payloadHash},${hashEmergencyQr(token)},${new Date(input.expiresAt)}::timestamptz)`;
      const [row] = await db.$queryRawUnsafe<Row[]>(
        `SELECT ${columns} FROM fmv.emergency_publications l WHERE l.id=$1::uuid`,
        id,
      );
      if (!row?.current) throw new ConflictException();
      return {
        publication: summary(row, await transactionClock(db)),
        token,
        created: true,
      };
    });
  }
  async list(principal: Principal, patientId: string) {
    const p = patientId.toLowerCase();
    return this.tx(p, async (db) => {
      await this.owner(db, principal, p);
      const rows = await db.$queryRawUnsafe<Row[]>(
          `SELECT ${columns} FROM fmv.emergency_publications l WHERE l.patient_id=$1::uuid ORDER BY (l.revoked_at IS NULL AND l.expires_at>clock_timestamp()) DESC,l.created_at DESC,l.id DESC LIMIT 51`,
          p,
        ),
        now = await transactionClock(db);
      return {
        patientId: p,
        publications: rows.slice(0, 50).map((r) => summary(r, now)),
        limited: rows.length > 50,
      };
    });
  }
  async revoke(principal: Principal, patientId: string, id: string) {
    if (!isUuid(id)) throw new NotFoundException();
    const p = patientId.toLowerCase(),
      publication = id.toLowerCase();
    await this.tx(p, async (db) => {
      const actor = await this.owner(db, principal, p),
        [row] = await db.$queryRaw<
          { revokedAt: Date | null }[]
        >`SELECT revoked_at AS "revokedAt" FROM fmv.emergency_publications WHERE patient_id=${p}::uuid AND id=${publication}::uuid`;
      if (!row) throw new NotFoundException();
      if (!row.revokedAt)
        await db.$executeRaw`UPDATE fmv.emergency_publications SET revoked_at=date_trunc('milliseconds',clock_timestamp()),revoker_account_id=${actor}::uuid WHERE id=${publication}::uuid AND patient_id=${p}::uuid`;
    });
    // Denial is committed; a capture failure must never undo it and is retried by the next revoke.
    try {
      await this.tx(p, async (db) => {
        await this.owner(db, principal, p);
        await db.$executeRaw`SELECT fmv.capture_emergency_qr_revocation(${publication}::uuid)`;
      });
    } catch {
      // The retained revoked row is the durable intent.
    }
    return { revoked: true as const, protection: 'pending' as const };
  }
  async inspect(token: unknown): Promise<EmergencyQrPublic> {
    const hash = hashEmergencyQr(token);
    if (!hash) throw new NotFoundException();
    if (!this.db) throw new ServiceUnavailableException();
    let p: string;
    try {
      const [candidate] = await this.db.$queryRaw<
        { patientId: string }[]
      >`SELECT patient_id AS "patientId" FROM fmv.emergency_publications WHERE token_sha256=${hash}`;
      p = candidate?.patientId ?? '';
    } catch {
      throw new ServiceUnavailableException();
    }
    if (!p) return rejectToken(this.db, 'emergency.qr', 'unknown');
    return this.tx(p, async (db) => {
      const [row] = await db.$queryRawUnsafe<Row[]>(
          `SELECT ${columns} FROM fmv.emergency_publications l WHERE l.patient_id=$1::uuid AND l.token_sha256=$2`,
          p,
          hash,
        ),
        now = await transactionClock(db);
      if (!row) throw new TokenRejection('emergency.qr', 'unknown');
      const source = await this.source(db, p);
      const reason =
        lifecycleReason(row, now) ??
        (row.current && source?.revision === row.sourceRevision
          ? null
          : 'superseded');
      if (reason || !source)
        throw new TokenRejection(
          'emergency.qr',
          reason ?? 'superseded',
          row.id,
          p,
        );
      const values: Partial<Record<EmergencyQrField, string>> = {};
      for (const k of row.selectedFields) {
        const value = source.fields[k];
        if (typeof value !== 'string' || !value)
          throw new ServiceUnavailableException();
        values[k] = value;
      }
      const result = {
        fields: values,
        expiresAt: row.expiresAt.toISOString(),
        provenance: 'owner-reported' as const,
      };
      if (!isEmergencyQrPublic(result)) throw new ServiceUnavailableException();
      await db.$executeRaw`INSERT INTO fmv.emergency_publication_events(publication_id,kind) VALUES(${row.id}::uuid,'emergency.public-viewed')`;
      return result;
    });
  }
}
