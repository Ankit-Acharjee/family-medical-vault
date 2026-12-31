import { createHash, randomUUID } from 'node:crypto';
import {
  detailOriginsMatchSuggestions,
  documentDetailFields,
  isDocumentDetails,
  isMetadataSuggestion,
} from '@fmv/contracts';
import type {
  DocumentDetails,
  MetadataSuggestion,
  SaveDocumentDetails,
  SaveDocumentDetailsResult,
} from '@fmv/contracts';
import type { PrismaClient, Prisma } from '../generated/prisma/client.js';
import type { ExtractionAuthorization } from './document.store.js';
import { extractionSource, latestExtraction } from './extraction.store.js';

export type DetailsColumns = {
  detailType: string | null;
  detailDate: string | null;
  detailRole: string | null;
  detailProvider: string | null;
  detailLabels: string[] | null;
  detailOrigins: unknown;
  detailRevision: number | null;
};
export const detailsSelect = `dt.doc_type AS "detailType", to_char(dt.document_date,'YYYY-MM-DD') AS "detailDate", dt.date_role AS "detailRole", dt.provider AS "detailProvider", dt.labels AS "detailLabels", dt.origins AS "detailOrigins", dt.revision AS "detailRevision"`;

export function detailsFromRow(row: DetailsColumns): DocumentDetails | null {
  if (row.detailRevision === null || row.detailRevision === undefined)
    return null;
  const origins =
    row.detailOrigins && typeof row.detailOrigins === 'object'
      ? (row.detailOrigins as Record<string, { from?: unknown } | undefined>)
      : {};
  const details = {
    type: row.detailType,
    documentDate:
      row.detailDate && row.detailRole
        ? { date: row.detailDate, role: row.detailRole }
        : null,
    provider: row.detailProvider,
    labels: row.detailLabels ?? [],
    revision: row.detailRevision,
    fromSuggestion: Object.fromEntries(
      documentDetailFields.map((field) => [
        field,
        origins[field]?.from === 'suggestion',
      ]),
    ),
  };
  // A malformed stored row is withheld rather than sent half-valid.
  return isDocumentDetails(details) ? details : null;
}

export function detailsFingerprint(input: SaveDocumentDetails) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        requestId: input.requestId.toLowerCase(),
        expectedRevision: input.expectedRevision,
        type: input.type,
        documentDate: input.documentDate,
        provider: input.provider,
        labels: input.labels,
        origins: documentDetailFields.map((field) => input.origins[field]),
      }),
    )
    .digest('hex');
}

type Row = {
  revision: number;
  requestId: string;
  payloadHash: string;
  actorAccountId: string;
};
const options = { maxWait: 5000, timeout: 15000 };

// Only the snapshot bound to the current saved text can back a suggestion origin.
async function currentSuggestions(
  db: Prisma.TransactionClient,
  documentId: string,
  sha256: string,
): Promise<{ revision: number; suggestions: MetadataSuggestion[] } | null> {
  const extraction = await latestExtraction(db, documentId);
  if (!extraction || extraction.sourceSha256 !== sha256) return null;
  const rows = await db.$queryRaw<
    { revision: number; suggestions: unknown }[]
  >`SELECT revision,suggestions FROM fmv.document_metadata_snapshots WHERE document_id=${documentId}::uuid AND source_revision=${extraction.revision} AND source_sha256=${sha256}`;
  const row = rows[0];
  if (
    !row ||
    !Array.isArray(row.suggestions) ||
    !row.suggestions.every(isMetadataSuggestion)
  )
    return null;
  return { revision: row.revision, suggestions: row.suggestions };
}

export async function saveDetails(
  client: PrismaClient,
  p: string,
  d: string,
  input: SaveDocumentDetails,
  authorize: ExtractionAuthorization,
): Promise<SaveDocumentDetailsResult | 'missing' | 'conflict'> {
  return client.$transaction(async (db) => {
    const original = await extractionSource(db, p, d);
    if (!original) return 'missing';
    const actor = await authorize(original);
    if (!actor.canSave) throw new Error('Unavailable details');
    const rows = await db.$queryRaw<
      Row[]
    >`SELECT revision,request_id AS "requestId",payload_hash AS "payloadHash",actor_account_id AS "actorAccountId" FROM fmv.document_details WHERE document_id=${d}::uuid AND patient_id=${p}::uuid FOR UPDATE`;
    const row = rows[0] ?? null;
    const fingerprint = detailsFingerprint(input);
    if (row?.requestId === input.requestId.toLowerCase()) {
      if (
        row.actorAccountId !== actor.accountId ||
        row.payloadHash !== fingerprint
      )
        return 'conflict';
      const current = await authorize(original);
      if (!current.canSave || current.accountId !== actor.accountId)
        throw new Error('Unavailable details');
      return { saved: true, revision: row.revision };
    }
    if ((row?.revision ?? 0) !== input.expectedRevision) return 'conflict';
    const needsSuggestions = documentDetailFields.some(
      (field) => input.origins[field]?.from === 'suggestion',
    );
    if (
      needsSuggestions &&
      !detailOriginsMatchSuggestions(
        input,
        await currentSuggestions(db, d, original.sha256),
      )
    )
      return 'conflict';
    const revision = (row?.revision ?? 0) + 1;
    const origins = JSON.stringify(input.origins);
    const date = input.documentDate?.date ?? null;
    const role = input.documentDate?.role ?? null;
    if (row) {
      await db.$executeRaw`UPDATE fmv.document_details SET doc_type=${input.type},document_date=${date}::date,date_role=${role},provider=${input.provider},labels=${input.labels}::text[],origins=${origins}::jsonb,revision=${revision},request_id=${input.requestId}::uuid,payload_hash=${fingerprint},actor_account_id=${actor.accountId}::uuid WHERE document_id=${d}::uuid AND patient_id=${p}::uuid`;
    } else {
      await db.$executeRaw`INSERT INTO fmv.document_details(document_id,patient_id,doc_type,document_date,date_role,provider,labels,origins,revision,request_id,payload_hash,actor_account_id) VALUES (${d}::uuid,${p}::uuid,${input.type},${date}::date,${role},${input.provider},${input.labels}::text[],${origins}::jsonb,${revision},${input.requestId}::uuid,${fingerprint},${actor.accountId}::uuid)`;
    }
    await db.$executeRaw`INSERT INTO fmv.document_events(id,patient_id,document_id,actor_account_id,kind) VALUES (${randomUUID()}::uuid,${p}::uuid,${d}::uuid,${actor.accountId}::uuid,'document.details_updated')`;
    const current = await authorize(original);
    if (!current.canSave || current.accountId !== actor.accountId)
      throw new Error('Unavailable details');
    return { saved: true, revision };
  }, options);
}
