import { randomUUID } from 'node:crypto';
import {
  extractDiagnosisFields,
  extractLabFields,
  extractMedicationFields,
  isExtractionResult,
  maximumPendingPerKind,
  reviewQueuePageSize,
} from '@fmv/contracts';
import type {
  DocumentReviewStatus,
  ReviewQueueCursor,
  ReviewQueueItem,
  ReviewPendingCounts,
} from '@fmv/contracts';
import type { PrismaClient, Prisma } from '../generated/prisma/client.js';
import { latestExtraction } from './extraction.store.js';
type Tx = Prisma.TransactionClient;
// Bump when any of the three parsers changes so cached counts are rebuilt.
export const reviewBacklogRuleVersion =
  'lab-v1+labeled-medication-blocks-v1+diagnosis-v1';
export const reviewRefreshLimit = 25;
// The document list only refreshes a few badges per read; the owner queue does the bulk.
export const listRefreshLimit = 5;
type Current = {
  id: string;
  createdAt: Date;
  title: string;
  sha256: string;
  lifecycle: number;
  rev: number | null;
  labRev: number;
  medRev: number;
  dxRev: number;
  active: boolean;
  fresh: boolean;
  setAside: boolean;
  labPending: number | null;
  medicationPending: number | null;
  diagnosisPending: number | null;
};
// Static SQL; every external value is a bound parameter ($1 patient, $2 rule).
const current = `WITH cur AS (SELECT d.id,d.created_at AS "createdAt",COALESCE(d.display_title,d.title) AS title,d.sha256,d.extraction_lifecycle AS lifecycle,e.revision AS rev,COALESCE(lr.revision,0) AS "labRev",COALESCE(mr.revision,0) AS "medRev",COALESCE(dr.revision,0) AS "dxRev",
COALESCE((lr.source_revision=e.revision AND lr.source_sha256=d.sha256 AND lr.lifecycle_version=d.extraction_lifecycle AND jsonb_array_length(lr.items)>0) OR (mr.source_revision=e.revision AND mr.source_sha256=d.sha256 AND mr.lifecycle_version=d.extraction_lifecycle AND jsonb_array_length(mr.statements)>0) OR (dr.source_revision=e.revision AND dr.source_sha256=d.sha256 AND dr.lifecycle_version=d.extraction_lifecycle AND jsonb_array_length(dr.statements)>0),false) AS active,
COALESCE(b.extraction_revision=e.revision AND b.source_sha256=d.sha256 AND b.lifecycle_version=d.extraction_lifecycle AND b.lab_review_revision=COALESCE(lr.revision,0) AND b.medication_review_revision=COALESCE(mr.revision,0) AND b.diagnosis_review_revision=COALESCE(dr.revision,0) AND b.rule_version=$2,false) AS fresh,
COALESCE(b.set_aside_revision=e.revision AND b.source_sha256=d.sha256 AND b.lifecycle_version=d.extraction_lifecycle,false) AS "setAside",
b.lab_pending::int AS "labPending",b.medication_pending::int AS "medicationPending",b.diagnosis_pending::int AS "diagnosisPending"
FROM fmv.documents d
LEFT JOIN fmv.document_extractions e ON e.document_id=d.id AND e.patient_id=d.patient_id AND e.source_sha256=d.sha256 AND e.lifecycle_version=d.extraction_lifecycle
LEFT JOIN LATERAL(SELECT revision,source_revision,source_sha256,lifecycle_version,items FROM fmv.document_clinical_reviews WHERE document_id=d.id AND patient_id=d.patient_id ORDER BY revision DESC LIMIT 1) lr ON true
LEFT JOIN LATERAL(SELECT revision,source_revision,source_sha256,lifecycle_version,statements FROM fmv.document_medication_reviews WHERE document_id=d.id AND patient_id=d.patient_id ORDER BY revision DESC LIMIT 1) mr ON true
LEFT JOIN LATERAL(SELECT revision,source_revision,source_sha256,lifecycle_version,statements FROM fmv.document_diagnosis_reviews WHERE document_id=d.id AND patient_id=d.patient_id ORDER BY revision DESC LIMIT 1) dr ON true
LEFT JOIN fmv.document_review_backlog b ON b.document_id=d.id AND b.patient_id=d.patient_id
WHERE d.patient_id=$1::uuid AND d.state='ready' AND d.deleted_at IS NULL) `;
const waiting = `fresh AND NOT "setAside" AND rev IS NOT NULL AND "labPending"+"medicationPending"+"diagnosisPending">0`;

async function rows(
  db: Tx | PrismaClient,
  p: string,
  tail: string,
  ...values: unknown[]
) {
  return db.$queryRawUnsafe<Current[]>(
    current + tail,
    p,
    reviewBacklogRuleVersion,
    ...values,
  );
}
/** Recomputes one document's cached counts from its current saved text and reviews. */
export async function refreshBacklog(
  db: Tx,
  p: string,
  d: string,
): Promise<ReviewPendingCounts | null> {
  const [key] = await rows(db, p, `SELECT * FROM cur WHERE id=$3::uuid`, d);
  if (!key || key.rev === null) return null;
  const extraction = await latestExtraction(db, d);
  if (
    !extraction ||
    extraction.revision !== key.rev ||
    extraction.sourceSha256 !== key.sha256 ||
    !isExtractionResult(extraction.result)
  )
    return null;
  const options = {
    truncatedFinalLine: extraction.result.partialReason === 'characters',
  };
  const candidates = {
    lab: extractLabFields(extraction.result.pages, options).map((c) => c.id),
    medication: extractMedicationFields(extraction.result.pages, options).map(
      (c) => c.id,
    ),
    diagnosis: extractDiagnosisFields(extraction.result.pages, options).map(
      (c) => c.id,
    ),
  };
  const handled = await db.$queryRaw<
    { kind: keyof ReviewPendingCounts; id: string | null }[]
  >`SELECT 'lab' AS kind,i->'source'->>'id' AS id FROM fmv.document_clinical_reviews r CROSS JOIN LATERAL jsonb_array_elements(r.items||r.withdrawn_items) i WHERE r.document_id=${d}::uuid AND r.patient_id=${p}::uuid AND r.source_revision=${key.rev} AND r.source_sha256=${key.sha256}
  UNION SELECT 'medication',i->>'id' FROM fmv.document_medication_reviews r CROSS JOIN LATERAL jsonb_array_elements(r.statements||r.withdrawn_statements) i WHERE r.document_id=${d}::uuid AND r.patient_id=${p}::uuid AND r.source_revision=${key.rev} AND r.source_sha256=${key.sha256}
  UNION SELECT 'diagnosis',i->>'id' FROM fmv.document_diagnosis_reviews r CROSS JOIN LATERAL jsonb_array_elements(r.statements||r.withdrawn_statements) i WHERE r.document_id=${d}::uuid AND r.patient_id=${p}::uuid AND r.source_revision=${key.rev} AND r.source_sha256=${key.sha256}`;
  const count = (kind: keyof ReviewPendingCounts) => {
    const done = new Set(
      handled.filter((h) => h.kind === kind).map((h) => h.id),
    );
    return Math.min(
      maximumPendingPerKind,
      candidates[kind].filter((id) => !done.has(id)).length,
    );
  };
  const pending = {
    lab: count('lab'),
    medication: count('medication'),
    diagnosis: count('diagnosis'),
  };
  await db.$executeRaw`INSERT INTO fmv.document_review_backlog AS b(document_id,patient_id,extraction_revision,source_sha256,lifecycle_version,lab_review_revision,medication_review_revision,diagnosis_review_revision,rule_version,lab_pending,medication_pending,diagnosis_pending) VALUES (${d}::uuid,${p}::uuid,${key.rev},${key.sha256},${key.lifecycle},${key.labRev},${key.medRev},${key.dxRev},${reviewBacklogRuleVersion},${pending.lab}::smallint,${pending.medication}::smallint,${pending.diagnosis}::smallint)
  ON CONFLICT(document_id) DO UPDATE SET
   set_aside_revision=CASE WHEN b.extraction_revision=EXCLUDED.extraction_revision AND b.source_sha256=EXCLUDED.source_sha256 AND b.lifecycle_version=EXCLUDED.lifecycle_version THEN b.set_aside_revision END,
   set_aside_request_id=CASE WHEN b.extraction_revision=EXCLUDED.extraction_revision AND b.source_sha256=EXCLUDED.source_sha256 AND b.lifecycle_version=EXCLUDED.lifecycle_version THEN b.set_aside_request_id END,
   set_aside_account_id=CASE WHEN b.extraction_revision=EXCLUDED.extraction_revision AND b.source_sha256=EXCLUDED.source_sha256 AND b.lifecycle_version=EXCLUDED.lifecycle_version THEN b.set_aside_account_id END,
   extraction_revision=EXCLUDED.extraction_revision,source_sha256=EXCLUDED.source_sha256,lifecycle_version=EXCLUDED.lifecycle_version,lab_review_revision=EXCLUDED.lab_review_revision,medication_review_revision=EXCLUDED.medication_review_revision,diagnosis_review_revision=EXCLUDED.diagnosis_review_revision,rule_version=EXCLUDED.rule_version,lab_pending=EXCLUDED.lab_pending,medication_pending=EXCLUDED.medication_pending,diagnosis_pending=EXCLUDED.diagnosis_pending,updated_at=clock_timestamp()`;
  return pending;
}
function status(r: Current): DocumentReviewStatus | undefined {
  if (r.rev === null) return 'stored';
  if (!r.fresh) return undefined;
  if (
    !r.setAside &&
    (r.labPending ?? 0) + (r.medicationPending ?? 0) + (r.diagnosisPending ?? 0)
  )
    return 'needsReview';
  return r.active ? 'reviewed' : 'textSaved';
}
/** Document-list badges; stale caches beyond the refresh bound get no badge. */
export async function readReviewStatuses(
  client: PrismaClient,
  p: string,
  ids: string[],
): Promise<Map<string, DocumentReviewStatus>> {
  if (!ids.length) return new Map();
  const select = `SELECT * FROM cur WHERE id=ANY($3::uuid[])`;
  // One read when every cache is fresh; rebuilds only open a transaction when needed.
  let list = await rows(client, p, select, ids);
  const stale = list
    .filter((r) => r.rev !== null && !r.fresh)
    .slice(0, listRefreshLimit);
  if (stale.length)
    list = await client.$transaction(
      async (db) => {
        await db.$executeRaw`SET LOCAL statement_timeout='8s'`;
        for (const r of stale) await refreshBacklog(db, p, r.id);
        return rows(db, p, select, ids);
      },
      { maxWait: 5000, timeout: 10000 },
    );
  const result = new Map<string, DocumentReviewStatus>();
  for (const r of list) {
    const s = status(r);
    if (s) result.set(r.id, s);
  }
  return result;
}
/** Caller holds the patient-access lock and has verified owner authority. */
export async function readReviewQueue(
  db: Tx,
  p: string,
  cursor: ReviewQueueCursor | null,
) {
  const stale = await rows(
    db,
    p,
    `SELECT id FROM cur WHERE rev IS NOT NULL AND NOT fresh ORDER BY "createdAt" DESC,id DESC LIMIT ${reviewRefreshLimit + 1}`,
  );
  for (const r of stale.slice(0, reviewRefreshLimit))
    await refreshBacklog(db, p, r.id);
  const page = await rows(
    db,
    p,
    `SELECT * FROM cur WHERE ${waiting} AND ($3::boolean OR ("createdAt",id)<($4::timestamptz,$5::uuid)) ORDER BY "createdAt" DESC,id DESC LIMIT ${reviewQueuePageSize + 1}`,
    cursor === null,
    cursor?.uploadedAt ?? '1970-01-01T00:00:00.000Z',
    cursor?.documentId ?? '00000000-0000-4000-8000-000000000000',
  );
  const total = await db.$queryRawUnsafe<{ n: number }[]>(
    current + `SELECT count(*)::int AS n FROM cur WHERE ${waiting}`,
    p,
    reviewBacklogRuleVersion,
  );
  const visible = page.slice(0, reviewQueuePageSize);
  const items: ReviewQueueItem[] = visible.map((r) => ({
    documentId: r.id,
    title: r.title,
    uploadedAt: r.createdAt.toISOString(),
    extractionRevision: r.rev!,
    lifecycleVersion: r.lifecycle,
    pending: {
      lab: r.labPending!,
      medication: r.medicationPending!,
      diagnosis: r.diagnosisPending!,
    },
  }));
  const last = visible.at(-1);
  return {
    items,
    total: total[0]?.n ?? 0,
    incomplete: stale.length > reviewRefreshLimit,
    nextCursor:
      page.length > reviewQueuePageSize && last
        ? { uploadedAt: last.createdAt.toISOString(), documentId: last.id }
        : null,
  };
}
/** Caller holds the patient lock, the locked document source and owner authority. */
export async function setAsideBacklog(
  db: Tx,
  p: string,
  d: string,
  accountId: string,
  requestId: string,
): Promise<'missing' | 'unchanged' | 'changed'> {
  if (!(await refreshBacklog(db, p, d))) return 'missing';
  const [row] = await db.$queryRaw<
    { setAside: number | null; extraction: number }[]
  >`SELECT set_aside_revision AS "setAside",extraction_revision AS extraction FROM fmv.document_review_backlog WHERE document_id=${d}::uuid AND patient_id=${p}::uuid FOR UPDATE`;
  if (!row) return 'missing';
  if (row.setAside === row.extraction) return 'unchanged';
  await db.$executeRaw`UPDATE fmv.document_review_backlog SET set_aside_revision=extraction_revision,set_aside_request_id=${requestId}::uuid,set_aside_account_id=${accountId}::uuid,updated_at=clock_timestamp() WHERE document_id=${d}::uuid AND patient_id=${p}::uuid`;
  await db.$executeRaw`INSERT INTO fmv.document_events(id,patient_id,document_id,actor_account_id,kind) VALUES (${randomUUID()}::uuid,${p}::uuid,${d}::uuid,${accountId}::uuid,'document.review_set_aside')`;
  return 'changed';
}
