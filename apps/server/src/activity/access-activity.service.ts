import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import {
  isAccessActivity,
  isActivityCursor,
  isSecurityChanges,
} from '@fmv/contracts';
import type { AccessActivityEvent, SecurityChangeEvent } from '@fmv/contracts';
import { PrismaClient } from '../generated/prisma/client.js';
import {
  createSharedPrismaClient,
  disconnectSharedPrismaClient,
} from '../common/database-pool.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Principal } from '../identity/person.store.js';
import { isUuid } from '../access/permission.service.js';
import {
  lockAccessPatient,
  transactionActor,
} from '../access/transaction-access.store.js';
type Cursor = { patientId: string; at: string; source: string; id: string };
export const accessSources = [
  'document',
  'shared-link',
  'summary-export',
  'emergency-qr',
] as const;
export const changeSources = [
  'grant',
  'link-created',
  'link-revoked',
  'document-trash',
  'processing-consent',
  'emergency-qr',
] as const;
export function decodeActivityCursor(
  value: unknown,
  patientId: string,
  sources: readonly string[] = accessSources,
): Cursor | null {
  if (value === undefined) return null;
  if (!isActivityCursor(value)) throw new BadRequestException();
  try {
    const text = Buffer.from(value, 'base64url');
    if (text.toString('base64url') !== value) throw Error();
    const c = JSON.parse(text.toString('utf8'));
    if (
      !c ||
      typeof c !== 'object' ||
      Object.keys(c).length !== 4 ||
      c.patientId !== patientId ||
      !isUuid(c.id) ||
      c.id !== c.id.toLowerCase() ||
      !sources.includes(c.source) ||
      typeof c.at !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(c.at) ||
      new Date(c.at).toISOString() !== c.at
    )
      throw Error();
    return c;
  } catch {
    throw new BadRequestException();
  }
}
export class AccessActivityService implements OnModuleDestroy {
  private readonly db: PrismaClient | null;
  constructor(url: string | null) {
    this.db = url ? createSharedPrismaClient(url, 'primary') : null;
  }
  async onModuleDestroy() {
    await disconnectSharedPrismaClient(this.db);
  }
  private async owner(
    db: Prisma.TransactionClient,
    principal: Principal,
    p: string,
  ) {
    const actor = await transactionActor(db, principal);
    const rows = await db.$queryRaw<
      { id: string }[]
    >`SELECT id FROM fmv.persons WHERE id=${p}::uuid AND owner_account_id=${actor}::uuid`;
    if (rows.length !== 1) throw new NotFoundException();
    return actor;
  }
  async read(
    principal: Principal,
    patientId: string,
    cursor: unknown = undefined,
  ) {
    if (!isUuid(patientId)) throw new NotFoundException();
    const p = patientId.toLowerCase(),
      before = decodeActivityCursor(cursor, p);
    if (!this.db) throw new ServiceUnavailableException();
    try {
      return await this.db.$transaction(
        async (db) => {
          await db.$executeRaw`SET LOCAL statement_timeout='8s'`;
          await lockAccessPatient(db, p);
          const actor = await this.owner(db, principal, p);
          // No resource contents or provider identities are read. Patient-scoped opaque
          // document references identify affected resources without disclosing titles.
          // Each branch is capped before the merge; no more than 84 candidates escape it.
          const rows = await db.$queryRaw<
            (Omit<AccessActivityEvent, 'recordedAt'> & { recordedAt: Date })[]
          >`
          WITH boundary AS (SELECT statement_timestamp() AS now), events AS (
            (SELECT e.id,'document'::text AS source,e.kind,
              CASE WHEN e.actor_account_id=${actor}::uuid THEN 'you' ELSE 'authenticated-account' END AS actor,
              e.occurred_at AS "recordedAt",e.document_id AS "documentId",(SELECT COALESCE(d.display_title,d.title) FROM fmv.documents d WHERE d.id=e.document_id AND d.patient_id=${p}::uuid) AS "documentLabel"
             FROM fmv.document_events e CROSS JOIN boundary b
             WHERE e.patient_id=${p}::uuid AND e.kind IN ('document.viewed','document.exported')
               AND EXISTS(SELECT 1 FROM fmv.documents d WHERE d.id=e.document_id AND d.patient_id=${p}::uuid)
               AND e.occurred_at>=b.now-'90 days'::interval AND e.occurred_at<=b.now AND e.retention_until>b.now
               AND (${before?.at ?? null}::timestamptz IS NULL OR (e.occurred_at,'document'::text,e.id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
             ORDER BY e.occurred_at DESC,e.id DESC LIMIT 21)
            UNION ALL
            (SELECT e.id,'shared-link'::text AS source,e.kind,'anonymous-link-holder'::text AS actor,
              e.recorded_at AS "recordedAt",e.document_id AS "documentId",(SELECT COALESCE(d.display_title,d.title) FROM fmv.documents d WHERE d.id=e.document_id AND d.patient_id=${p}::uuid) AS "documentLabel"
             FROM fmv.temporary_link_access_events e JOIN fmv.temporary_links l ON l.id=e.link_id CROSS JOIN boundary b
             WHERE l.patient_id=${p}::uuid AND e.kind IN ('link.opened','original.accessed')
               AND (e.document_id IS NULL OR EXISTS(SELECT 1 FROM fmv.documents d WHERE d.id=e.document_id AND d.patient_id=${p}::uuid))
               AND e.recorded_at>=b.now-'90 days'::interval AND e.recorded_at<=b.now AND e.retention_until>b.now
               AND (${before?.at ?? null}::timestamptz IS NULL OR (e.recorded_at,'shared-link'::text,e.id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
             ORDER BY e.recorded_at DESC,e.id DESC LIMIT 21)
            UNION ALL
            (SELECT e.id,'summary-export'::text AS source,'summary.exported'::text AS kind,
              CASE WHEN e.actor_account_id=${actor}::uuid THEN 'you' ELSE 'authenticated-account' END AS actor,
              e.recorded_at AS "recordedAt",NULL::uuid AS "documentId",NULL::text AS "documentLabel"
             FROM fmv.summary_export_events e CROSS JOIN boundary b
             WHERE e.patient_id=${p}::uuid
               AND e.recorded_at>=b.now-'90 days'::interval AND e.recorded_at<=b.now AND e.retention_until>b.now
               AND (${before?.at ?? null}::timestamptz IS NULL OR (e.recorded_at,'summary-export'::text,e.id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
             ORDER BY e.recorded_at DESC,e.id DESC LIMIT 21)
            UNION ALL
            (SELECT e.id,'emergency-qr'::text AS source,e.kind,'emergency-qr-viewer'::text AS actor,
              e.recorded_at AS "recordedAt",NULL::uuid AS "documentId",NULL::text AS "documentLabel"
             FROM fmv.emergency_publication_events e JOIN fmv.emergency_publications l ON l.id=e.publication_id CROSS JOIN boundary b
             WHERE l.patient_id=${p}::uuid AND e.kind='emergency.public-viewed'
               AND e.recorded_at>=b.now-'90 days'::interval AND e.recorded_at<=b.now AND e.retention_until>b.now
               AND (${before?.at ?? null}::timestamptz IS NULL OR (e.recorded_at,'emergency-qr'::text,e.id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
             ORDER BY e.recorded_at DESC,e.id DESC LIMIT 21)
          ) SELECT * FROM events ORDER BY "recordedAt" DESC,source DESC,id DESC LIMIT 21`;
          const events = rows
            .slice(0, 20)
            .map((e) => ({ ...e, recordedAt: e.recordedAt.toISOString() }));
          const last = events.at(-1);
          const result = {
            patientId: p,
            events,
            nextCursor:
              rows.length > 20 && last
                ? Buffer.from(
                    JSON.stringify({
                      patientId: p,
                      at: last.recordedAt,
                      source: last.source,
                      id: last.id,
                    }),
                  ).toString('base64url')
                : null,
          };
          if (!isAccessActivity(result))
            throw new ServiceUnavailableException();
          if ((await this.owner(db, principal, p)) !== actor)
            throw new NotFoundException();
          return result;
        },
        { maxWait: 5000, timeout: 15000 },
      );
    } catch (e) {
      if (e instanceof NotFoundException || e instanceof BadRequestException)
        throw e;
      throw new ServiceUnavailableException();
    }
  }
  async readChanges(
    principal: Principal,
    patientId: string,
    cursor: unknown = undefined,
  ) {
    if (!isUuid(patientId)) throw new NotFoundException();
    const p = patientId.toLowerCase(),
      before = decodeActivityCursor(cursor, p, changeSources);
    if (!this.db) throw new ServiceUnavailableException();
    try {
      return await this.db.$transaction(
        async (db) => {
          await db.$executeRaw`SET LOCAL statement_timeout='8s'`;
          await lockAccessPatient(db, p);
          const actor = await this.owner(db, principal, p);
          // Critical changes stay outside the ordinary-access purge and 90-day window.
          // Every resource is resolved within the current owned patient only.
          const rows = await db.$queryRaw<
            (Omit<SecurityChangeEvent, 'recordedAt'> & { recordedAt: Date })[]
          >`
      WITH events AS (
        (SELECT e.id,'grant'::text AS source,e.kind,
          CASE WHEN e.actor_account_id=${actor}::uuid THEN 'you' ELSE 'authenticated-account' END AS actor,
          e.occurred_at AS "recordedAt",
          CASE g.scope_kind WHEN 'patient' THEN 'Whole-patient access' WHEN 'category' THEN 'Category access' ELSE 'Document access' END AS "resourceLabel"
        FROM fmv.access_events e JOIN fmv.access_grants g ON g.id=e.grant_id AND g.patient_id=e.patient_id
        WHERE e.patient_id=${p}::uuid AND e.kind IN ('grant.created','grant.revoked') AND e.occurred_at<=statement_timestamp()
          AND (${before?.at ?? null}::timestamptz IS NULL OR (e.occurred_at,'grant'::text,e.id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 21)
        UNION ALL
        (SELECT id,'link-created'::text AS source,'link.created'::text AS kind,
          CASE WHEN creator_account_id=${actor}::uuid THEN 'you' ELSE 'authenticated-account' END AS actor,
          created_at AS "recordedAt",'Selected originals'::text AS "resourceLabel"
        FROM fmv.temporary_links WHERE patient_id=${p}::uuid AND created_at<=statement_timestamp()
          AND (${before?.at ?? null}::timestamptz IS NULL OR (created_at,'link-created'::text,id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
        ORDER BY created_at DESC,id DESC LIMIT 21)
        UNION ALL
        (SELECT id,'link-revoked'::text AS source,'link.revoked'::text AS kind,
          CASE WHEN revoker_account_id=${actor}::uuid THEN 'you' ELSE 'authenticated-account' END AS actor,
          revoked_at AS "recordedAt",'Selected originals'::text AS "resourceLabel"
        FROM fmv.temporary_links WHERE patient_id=${p}::uuid AND revoked_at IS NOT NULL AND revoker_account_id IS NOT NULL AND revoked_at<=statement_timestamp()
          AND (${before?.at ?? null}::timestamptz IS NULL OR (revoked_at,'link-revoked'::text,id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
        ORDER BY revoked_at DESC,id DESC LIMIT 21)
        UNION ALL
        (SELECT e.id,'document-trash'::text AS source,e.kind,
          CASE WHEN e.actor_account_id=${actor}::uuid THEN 'you' ELSE 'authenticated-account' END AS actor,
          e.occurred_at AS "recordedAt",
          COALESCE((SELECT NULLIF(left(COALESCE(d.display_title,d.title),240),'') FROM fmv.documents d WHERE d.id=e.document_id AND d.patient_id=${p}::uuid),'A document') AS "resourceLabel"
        FROM fmv.document_events e
        WHERE e.patient_id=${p}::uuid AND e.kind IN ('document.trashed','document.restored') AND e.occurred_at<=statement_timestamp()
          AND (${before?.at ?? null}::timestamptz IS NULL OR (e.occurred_at,'document-trash'::text,e.id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 21)
        UNION ALL
        (SELECT e.id,'processing-consent'::text AS source,e.kind,
          CASE WHEN e.actor_account_id=${actor}::uuid THEN 'you' ELSE 'authenticated-account' END AS actor,
          e.occurred_at AS "recordedAt",
          COALESCE((SELECT NULLIF(left(COALESCE(d.display_title,d.title),240),'') FROM fmv.documents d WHERE d.id=e.document_id AND d.patient_id=${p}::uuid),'A document') AS "resourceLabel"
        FROM fmv.document_events e
        WHERE e.patient_id=${p}::uuid AND e.kind IN ('processing.consent_granted','processing.consent_withdrawn') AND e.occurred_at<=statement_timestamp()
          AND (${before?.at ?? null}::timestamptz IS NULL OR (e.occurred_at,'processing-consent'::text,e.id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 21)
        UNION ALL
        (SELECT e.id,'emergency-qr'::text AS source,e.kind,
          CASE WHEN e.actor_account_id=${actor}::uuid THEN 'you' ELSE 'authenticated-account' END AS actor,
          e.recorded_at AS "recordedAt",'Emergency QR card'::text AS "resourceLabel"
        FROM fmv.emergency_publication_events e JOIN fmv.emergency_publications l ON l.id=e.publication_id
        WHERE l.patient_id=${p}::uuid AND e.kind IN ('emergency.published','emergency.revoked') AND e.recorded_at<=statement_timestamp()
          AND (${before?.at ?? null}::timestamptz IS NULL OR (e.recorded_at,'emergency-qr'::text,e.id)<(${before?.at ?? null}::timestamptz,${before?.source ?? ''}::text,${before?.id ?? null}::uuid))
        ORDER BY e.recorded_at DESC,e.id DESC LIMIT 21)
      ) SELECT * FROM events ORDER BY "recordedAt" DESC,source DESC,id DESC LIMIT 21`;
          const events = rows
              .slice(0, 20)
              .map((e) => ({ ...e, recordedAt: e.recordedAt.toISOString() })),
            last = events.at(-1);
          const result = {
            patientId: p,
            events,
            nextCursor:
              rows.length > 20 && last
                ? Buffer.from(
                    JSON.stringify({
                      patientId: p,
                      at: last.recordedAt,
                      source: last.source,
                      id: last.id,
                    }),
                  ).toString('base64url')
                : null,
          };
          if (!isSecurityChanges(result))
            throw new ServiceUnavailableException();
          if ((await this.owner(db, principal, p)) !== actor)
            throw new NotFoundException();
          return result;
        },
        { maxWait: 5000, timeout: 15000 },
      );
    } catch (e) {
      if (e instanceof NotFoundException || e instanceof BadRequestException)
        throw e;
      throw new ServiceUnavailableException();
    }
  }
}
