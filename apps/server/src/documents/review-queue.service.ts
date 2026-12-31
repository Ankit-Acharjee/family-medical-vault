import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import {
  isReviewQueueCursor,
  isReviewQueuePage,
  isSetAsideReview,
} from '@fmv/contracts';
import type {
  ReviewQueueCursor,
  ReviewQueuePage,
  SetAsideReviewResult,
} from '@fmv/contracts';
import { PrismaClient } from '../generated/prisma/client.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  createSharedPrismaClient,
  disconnectSharedPrismaClient,
} from '../common/database-pool.js';
import type { Principal } from '../identity/person.store.js';
import { PermissionService, isUuid } from '../access/permission.service.js';
import {
  TransactionAccessStore,
  lockAccessPatient,
} from '../access/transaction-access.store.js';
import { extractionSource, latestExtraction } from './extraction.store.js';
import { readReviewQueue, setAsideBacklog } from './review-backlog.store.js';
type Tx = Prisma.TransactionClient;

export function reviewQueueCursor(query: unknown): ReviewQueueCursor | null {
  if (
    !query ||
    typeof query !== 'object' ||
    Array.isArray(query) ||
    Object.keys(query).some((k) => k !== 'cursor')
  )
    throw new BadRequestException();
  const raw = (query as Record<string, unknown>).cursor;
  if (raw === undefined) return null;
  if (typeof raw !== 'string' || raw.length > 120)
    throw new BadRequestException();
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new BadRequestException();
  }
  if (!isReviewQueueCursor(value)) throw new BadRequestException();
  return { ...value, documentId: value.documentId.toLowerCase() };
}

/** AI-03: owner-only cross-document list of values still waiting to be checked. */
export class ReviewQueueService implements OnModuleDestroy {
  private readonly db: PrismaClient | null;
  constructor(url: string | null) {
    this.db = url ? createSharedPrismaClient(url, 'primary') : null;
  }
  async onModuleDestroy() {
    await disconnectSharedPrismaClient(this.db);
  }
  private async owner(db: Tx, principal: Principal, p: string) {
    const permissions = new PermissionService(new TransactionAccessStore(db));
    const s = await permissions.snapshot(principal, p);
    if (!s.accountId || !s.patient || s.patient.ownerAccountId !== s.accountId)
      throw new NotFoundException();
    return s.accountId;
  }
  private async transaction<T>(p: string, work: (db: Tx) => Promise<T>) {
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
      if (
        e instanceof BadRequestException ||
        e instanceof NotFoundException ||
        e instanceof ConflictException
      )
        throw e;
      throw new ServiceUnavailableException();
    }
  }
  async read(
    principal: Principal,
    patientId: string,
    query: unknown,
  ): Promise<ReviewQueuePage> {
    const p = patientId.toLowerCase();
    if (!isUuid(p)) throw new NotFoundException();
    const cursor = reviewQueueCursor(query);
    return this.transaction(p, async (db) => {
      const account = await this.owner(db, principal, p);
      const page = { patientId: p, ...(await readReviewQueue(db, p, cursor)) };
      if (!isReviewQueuePage(page)) throw new ServiceUnavailableException();
      if ((await this.owner(db, principal, p)) !== account)
        throw new NotFoundException();
      return page;
    });
  }
  async setAside(
    principal: Principal,
    patientId: string,
    documentId: string,
    input: unknown,
  ): Promise<SetAsideReviewResult> {
    const p = patientId.toLowerCase(),
      d = documentId.toLowerCase();
    if (!isUuid(p) || !isUuid(d)) throw new NotFoundException();
    return this.transaction(p, async (db) => {
      const account = await this.owner(db, principal, p);
      if (!isSetAsideReview(input)) throw new BadRequestException();
      const source = await extractionSource(db, p, d);
      if (!source) throw new NotFoundException();
      const extraction = await latestExtraction(db, d);
      if (
        !extraction ||
        extraction.sourceSha256 !== source.sha256 ||
        extraction.lifecycleVersion !== source.lifecycleVersion ||
        extraction.revision !== input.extractionRevision ||
        source.lifecycleVersion !== input.lifecycleVersion
      )
        throw new ConflictException();
      const result = await setAsideBacklog(
        db,
        p,
        d,
        account,
        input.requestId.toLowerCase(),
      );
      if (result === 'missing') throw new ConflictException();
      if ((await this.owner(db, principal, p)) !== account)
        throw new NotFoundException();
      return { setAside: true, changed: result === 'changed' };
    });
  }
}
