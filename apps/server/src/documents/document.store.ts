import { readRelatedDocuments } from './related-documents.store.js';
import type { RelatedScopes } from './related-documents.store.js';
import type { RelatedDocumentsResult } from '@fmv/contracts';
import type {
  ProcessingConsentResult,
  ProcessingConsentHistoryResult,
  SaveProcessingConsent,
  WithdrawProcessingConsent,
} from '@fmv/contracts';
import {
  readProcessingConsent,
  writeProcessingConsent,
} from './processing-consent.store.js';
import type {
  MedicationReviewResult,
  MedicationHistoryResult,
  SaveMedicationReview,
  WithdrawMedicationReview,
} from '@fmv/contracts';
import {
  readMedicationReview,
  writeMedicationReview,
} from './medication-review.store.js';
import type {
  DiagnosisReviewResult,
  DiagnosisHistoryResult,
  SaveDiagnosisReview,
  WithdrawDiagnosisReview,
} from '@fmv/contracts';
import {
  readDiagnosisReview,
  writeDiagnosisReview,
} from './diagnosis-review.store.js';
import type {
  ClinicalReviewResult,
  ClinicalHistoryResult,
  SaveClinicalReview,
  WithdrawClinicalReview,
} from '@fmv/contracts';
import {
  readClinicalReview,
  readClinicalHistory,
  saveClinicalReview,
  withdrawClinicalReview,
} from './clinical-review.store.js';
import type { ClinicalAuthorization } from './clinical-review.store.js';
import type { OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createObjectKey } from './object-key.js';
import { PrismaClient } from '../generated/prisma/client.js';
import {
  createSharedPrismaClient,
  disconnectSharedPrismaClient,
} from '../common/database-pool.js';
import type { Prisma } from '../generated/prisma/client.js';
import type {
  DocumentCategory,
  DocumentMimeType,
  ExtractionReadResult,
  SaveExtraction,
  SaveExtractionResult,
  UploadState,
  DocumentSearchInput,
  DocumentSearchResult,
} from '@fmv/contracts';
import type { IntakeStore, IntakeMetadata, IntakeRecord } from './intake.js';
import { readExtraction, saveExtraction } from './extraction.store.js';
import type {
  MetadataSuggestionsReadResult,
  SaveMetadataSuggestions,
  SaveMetadataSuggestionsResult,
} from '@fmv/contracts';
import { readMetadata, saveMetadata } from './metadata.store.js';
import { searchExtractions } from './extraction-search.store.js';
import type {
  DocumentDetails,
  DocumentReviewStatus,
  SaveDocumentDetails,
  SaveDocumentDetailsResult,
} from '@fmv/contracts';
import { detailsFromRow, detailsSelect, saveDetails } from './details.store.js';
import type { DetailsColumns } from './details.store.js';
import { readReviewStatuses } from './review-backlog.store.js';

export type ExtractionSource = {
  documentId: string;
  patientId: string;
  categoryId: string;
  mimeType: DocumentMimeType;
  state: UploadState;
  deletedAt: Date | null;
  sha256: string;
  lifecycleVersion: number;
};
export type ExtractionAuthority = { accountId: string; canSave: boolean };
export type ExtractionAuthorization = (
  source: ExtractionSource,
) => Promise<ExtractionAuthority>;

export type SearchDocument = Pick<
  ExtractionSource,
  'documentId' | 'patientId' | 'categoryId' | 'state' | 'deletedAt'
>;
export type SearchAuthorization = (
  sources: SearchDocument[],
) => Promise<string>;

export type ListedDocument = IntakeRecord & {
  displayTitle?: string | null;
  details?: DocumentDetails | null;
};
export type TrashChangeResult = 'changed' | 'unchanged' | 'missing' | 'expired';
export abstract class DocumentStore {
  // Optional so lightweight stores report no badges instead of guessing.
  reviewStatuses(
    ...args: [patientId: string, documentIds: string[]]
  ): Promise<Map<string, DocumentReviewStatus>> {
    void args;
    return Promise.resolve(new Map());
  }
  abstract readRelatedDocuments(
    p: string,
    d: string,
    scopes: RelatedScopes,
    authorize: SearchAuthorization,
  ): Promise<RelatedDocumentsResult | null>;
  abstract readProcessingConsent(
    p: string,
    d: string,
    authorize: ClinicalAuthorization,
    before?: number,
  ): Promise<ProcessingConsentResult | ProcessingConsentHistoryResult | null>;
  abstract writeProcessingConsent(
    p: string,
    d: string,
    input: SaveProcessingConsent | WithdrawProcessingConsent,
    action: 'grant' | 'withdrawal',
    authorize: ClinicalAuthorization,
  ): Promise<
    | { saved: true; revision: number }
    | 'missing'
    | 'conflict'
    | 'unavailable'
    | 'invalid'
  >;
  abstract readMedicationReview(
    p: string,
    d: string,
    authorize: ClinicalAuthorization,
    before?: number,
  ): Promise<MedicationReviewResult | MedicationHistoryResult | null>;
  abstract writeMedicationReview(
    p: string,
    d: string,
    input: SaveMedicationReview | WithdrawMedicationReview,
    action: 'confirmation' | 'withdrawal',
    authorize: ClinicalAuthorization,
  ): Promise<{ saved: true; revision: number } | 'missing' | 'conflict'>;
  abstract readDiagnosisReview(
    p: string,
    d: string,
    authorize: ClinicalAuthorization,
    before?: number,
  ): Promise<DiagnosisReviewResult | DiagnosisHistoryResult | null>;
  abstract writeDiagnosisReview(
    p: string,
    d: string,
    input: SaveDiagnosisReview | WithdrawDiagnosisReview,
    action: 'confirmation' | 'withdrawal',
    authorize: ClinicalAuthorization,
  ): Promise<{ saved: true; revision: number } | 'missing' | 'conflict'>;
  abstract withdrawClinicalReview(
    p: string,
    d: string,
    input: WithdrawClinicalReview,
    authorize: ClinicalAuthorization,
  ): Promise<{ saved: true; revision: number } | 'missing' | 'conflict'>;
  abstract readClinicalHistory(
    p: string,
    d: string,
    before: number,
    authorize: ClinicalAuthorization,
  ): Promise<ClinicalHistoryResult | null>;
  abstract readClinicalReview(
    p: string,
    d: string,
    authorize: ClinicalAuthorization,
  ): Promise<ClinicalReviewResult | null>;
  abstract saveClinicalReview(
    p: string,
    d: string,
    input: SaveClinicalReview,
    authorize: ClinicalAuthorization,
  ): Promise<{ saved: true; revision: number } | 'missing' | 'conflict'>;

  abstract readMetadata(
    patientId: string,
    documentId: string,
    authorize: ExtractionAuthorization,
  ): Promise<MetadataSuggestionsReadResult | null>;
  abstract saveMetadata(
    patientId: string,
    documentId: string,
    input: SaveMetadataSuggestions,
    authorize: ExtractionAuthorization,
  ): Promise<SaveMetadataSuggestionsResult | 'missing' | 'conflict'>;
  abstract saveDetails(
    patientId: string,
    documentId: string,
    input: SaveDocumentDetails,
    authorize: ExtractionAuthorization,
  ): Promise<SaveDocumentDetailsResult | 'missing' | 'conflict'>;
  abstract searchExtractions(
    patientId: string,
    input: DocumentSearchInput,
    eligibleIds: string[],
    authorize: SearchAuthorization,
  ): Promise<DocumentSearchResult>;

  abstract readExtraction(
    patientId: string,
    documentId: string,
    authorize: ExtractionAuthorization,
    includeSnapshot?: boolean,
  ): Promise<ExtractionReadResult | null>;
  abstract saveExtraction(
    patientId: string,
    documentId: string,
    input: SaveExtraction,
    authorize: ExtractionAuthorization,
  ): Promise<SaveExtractionResult | 'missing' | 'conflict'>;
  abstract asActor(accountId: string): IntakeStore;
  abstract list(patientId: string): Promise<ListedDocument[]>;
  abstract listTrash(
    patientId: string,
  ): Promise<(IntakeRecord & { displayTitle?: string | null })[]>;
  abstract changeTrash(
    patientId: string,
    documentId: string,
    action: 'trash' | 'restore',
    accountId: string,
    authorize: () => Promise<void>,
  ): Promise<TrashChangeResult>;
  abstract rename(
    patientId: string,
    documentId: string,
    title: string,
    accountId: string,
    authorize: () => Promise<void>,
  ): Promise<boolean>;
  abstract categories(): Promise<DocumentCategory[]>;
  abstract audit(
    patientId: string,
    documentId: string,
    accountId: string,
    kind: 'document.viewed' | 'document.exported',
  ): Promise<void>;
}
const columns = `id AS "documentId", upload_id AS "uploadId", patient_id AS "patientId", category_id AS "categoryId", title, mime_type AS "mimeType", bytes, sha256, idempotency_key AS "idempotencyKey", object_key AS "objectKey", state, created_at AS "createdAt", deleted_at AS "deletedAt"`;
const qualifiedColumns = `d.id AS "documentId", d.upload_id AS "uploadId", d.patient_id AS "patientId", d.category_id AS "categoryId", d.title, d.mime_type AS "mimeType", d.bytes, d.sha256, d.idempotency_key AS "idempotencyKey", d.object_key AS "objectKey", d.state, d.created_at AS "createdAt", d.deleted_at AS "deletedAt"`;
// Column names are a static internal constant; all external values stay bound.
async function find(
  db: Prisma.TransactionClient,
  where: 'upload_id' | 'id' | 'idempotency_key',
  patientId: string,
  value: string,
) {
  const rows = await db.$queryRawUnsafe<IntakeRecord[]>(
    `SELECT ${columns} FROM fmv.documents WHERE patient_id=$1::uuid AND ${where}=$2${where === 'idempotency_key' ? '' : '::uuid'} FOR NO KEY UPDATE`,
    patientId,
    value,
  );
  return rows[0] ?? null;
}
export class PrismaDocumentStore
  extends DocumentStore
  implements OnModuleDestroy
{
  private readonly db: PrismaClient;
  private readonly manifests: PrismaClient;
  constructor(url: string) {
    super();
    this.db = createSharedPrismaClient(url, 'documents');
    // Reservation/retirement runs while the upload transaction holds its connection.
    this.manifests = createSharedPrismaClient(url, 'manifests');
  }
  readRelatedDocuments(
    p: string,
    d: string,
    scopes: RelatedScopes,
    authorize: SearchAuthorization,
  ) {
    return readRelatedDocuments(this.db, p, d, scopes, authorize);
  }
  readProcessingConsent(
    p: string,
    d: string,
    authorize: ClinicalAuthorization,
    before?: number,
  ) {
    return before === undefined
      ? readProcessingConsent(this.db, p, d, authorize)
      : readProcessingConsent(this.db, p, d, authorize, before);
  }
  writeProcessingConsent(
    p: string,
    d: string,
    input: SaveProcessingConsent | WithdrawProcessingConsent,
    action: 'grant' | 'withdrawal',
    authorize: ClinicalAuthorization,
  ) {
    return writeProcessingConsent(this.db, p, d, input, action, authorize);
  }
  readMedicationReview(
    p: string,
    d: string,
    authorize: ClinicalAuthorization,
    before?: number,
  ) {
    return before === undefined
      ? readMedicationReview(this.db, p, d, authorize)
      : readMedicationReview(this.db, p, d, authorize, before);
  }
  writeMedicationReview(
    p: string,
    d: string,
    input: SaveMedicationReview | WithdrawMedicationReview,
    action: 'confirmation' | 'withdrawal',
    authorize: ClinicalAuthorization,
  ) {
    return writeMedicationReview(this.db, p, d, input, action, authorize);
  }
  readDiagnosisReview(
    p: string,
    d: string,
    authorize: ClinicalAuthorization,
    before?: number,
  ) {
    return before === undefined
      ? readDiagnosisReview(this.db, p, d, authorize)
      : readDiagnosisReview(this.db, p, d, authorize, before);
  }
  writeDiagnosisReview(
    p: string,
    d: string,
    input: SaveDiagnosisReview | WithdrawDiagnosisReview,
    action: 'confirmation' | 'withdrawal',
    authorize: ClinicalAuthorization,
  ) {
    return writeDiagnosisReview(this.db, p, d, input, action, authorize);
  }
  readClinicalHistory(
    p: string,
    d: string,
    before: number,
    authorize: ClinicalAuthorization,
  ) {
    return readClinicalHistory(this.db, p, d, before, authorize);
  }
  withdrawClinicalReview(
    p: string,
    d: string,
    input: WithdrawClinicalReview,
    authorize: ClinicalAuthorization,
  ) {
    return withdrawClinicalReview(this.db, p, d, input, authorize);
  }
  readClinicalReview(p: string, d: string, authorize: ClinicalAuthorization) {
    return readClinicalReview(this.db, p, d, authorize);
  }
  saveClinicalReview(
    p: string,
    d: string,
    input: SaveClinicalReview,
    authorize: ClinicalAuthorization,
  ) {
    return saveClinicalReview(this.db, p, d, input, authorize);
  }
  readMetadata(p: string, d: string, authorize: ExtractionAuthorization) {
    return readMetadata(this.db, p, d, authorize);
  }
  saveMetadata(
    p: string,
    d: string,
    input: SaveMetadataSuggestions,
    authorize: ExtractionAuthorization,
  ) {
    return saveMetadata(this.db, p, d, input, authorize);
  }
  saveDetails(
    p: string,
    d: string,
    input: SaveDocumentDetails,
    authorize: ExtractionAuthorization,
  ) {
    return saveDetails(this.db, p, d, input, authorize);
  }
  searchExtractions(
    patientId: string,
    input: DocumentSearchInput,
    eligibleIds: string[],
    authorize: SearchAuthorization,
  ) {
    return searchExtractions(this.db, patientId, input, eligibleIds, authorize);
  }
  asActor(accountId: string): IntakeStore {
    return {
      withLock: async <T>(
        key: string,
        work: (metadata: IntakeMetadata) => Promise<T>,
      ) =>
        this.db.$transaction(
          async (db) => {
            await db.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${key},0))`;
            return work({
              resolveStorageScope: async (patientId) => {
                const rows = await db.$queryRaw<
                  { scope: string }[]
                >`SELECT replace(storage_namespace::text,'-','') AS scope FROM fmv.persons WHERE id=${patientId}::uuid`;
                return rows[0]?.scope ?? null;
              },
              resolveCategory: async (id) => {
                const rows = id
                  ? await db.$queryRaw<
                      { id: string }[]
                    >`SELECT id FROM fmv.document_categories WHERE id=${id}::uuid`
                  : await db.$queryRaw<
                      { id: string }[]
                    >`SELECT id FROM fmv.document_categories WHERE slug='unclassified'`;
                return rows[0]?.id ?? null;
              },
              findByIdempotency: (p, k) => find(db, 'idempotency_key', p, k),
              findUpload: (p, k) => find(db, 'upload_id', p, k),
              findDocument: (p, k) => find(db, 'id', p, k),
              create: async (r) => {
                await db.$executeRaw`INSERT INTO fmv.documents(id,upload_id,patient_id,category_id,title,mime_type,bytes,sha256,idempotency_key,object_key,state,created_at) VALUES (${r.documentId}::uuid,${r.uploadId}::uuid,${r.patientId}::uuid,${r.categoryId}::uuid,${r.title},${r.mimeType},${r.bytes},${r.sha256},${r.idempotencyKey},${r.objectKey},${r.state},${r.createdAt.toISOString()}::timestamptz)`;
                await db.$executeRaw`INSERT INTO fmv.document_object_attempts(object_key,document_id) VALUES (${r.objectKey},${r.documentId}::uuid)`;
              },
              reserveObject: async (documentId) => {
                const rows = await this.manifests.$queryRaw<
                  { scope: string }[]
                >`SELECT replace(p.storage_namespace::text,'-','') AS scope FROM fmv.documents d JOIN fmv.persons p ON p.id=d.patient_id WHERE d.id=${documentId}::uuid`;
                if (!rows[0]) throw new Error('Storage identity unavailable');
                const objectKey = createObjectKey(rows[0].scope, documentId);
                await this.manifests
                  .$executeRaw`INSERT INTO fmv.document_object_attempts(object_key,document_id) VALUES (${objectKey},${documentId}::uuid)`;
                return objectKey;
              },
              useObject: async (uploadId, objectKey) => {
                const changed =
                  await db.$executeRaw`UPDATE fmv.documents d SET object_key=${objectKey} WHERE upload_id=${uploadId}::uuid AND state<>'ready' AND EXISTS(SELECT 1 FROM fmv.document_object_attempts a WHERE a.object_key=${objectKey} AND a.document_id=d.id AND a.retired_at IS NULL)`;
                if (changed !== 1)
                  throw new Error('Object generation unavailable');
              },
              objectActive: async (objectKey) =>
                (
                  await db.$queryRaw<
                    { objectKey: string }[]
                  >`SELECT object_key AS "objectKey" FROM fmv.document_object_attempts WHERE object_key=${objectKey} AND retired_at IS NULL`
                ).length === 1,
              retireObject: async (documentId, objectKey) => {
                const changed = await this.manifests
                  .$executeRaw`UPDATE fmv.document_object_attempts a SET retired_at=COALESCE(retired_at,statement_timestamp()) WHERE a.object_key=${objectKey} AND a.document_id=${documentId}::uuid AND NOT EXISTS(SELECT 1 FROM fmv.documents d WHERE d.id=a.document_id AND d.object_key=a.object_key AND d.state='ready')`;
                if (changed !== 1)
                  throw new Error('Object generation unavailable');
              },
              setState: async (id, state) => {
                if (state === 'ready') {
                  const rows = await db.$queryRaw<
                    { active: boolean }[]
                  >`SELECT EXISTS(SELECT 1 FROM fmv.document_object_attempts a WHERE a.object_key=d.object_key AND a.document_id=d.id AND a.retired_at IS NULL) AS active FROM fmv.documents d WHERE upload_id=${id}::uuid`;
                  if (!rows[0]?.active)
                    throw new Error('Object generation unavailable');
                }
                const rows = await db.$queryRaw<
                  { id: string; patientId: string }[]
                >`UPDATE fmv.documents SET state=${state} WHERE upload_id=${id}::uuid AND state<>${state} RETURNING id,patient_id AS "patientId"`;
                if (state === 'ready' && rows[0])
                  await db.$executeRaw`INSERT INTO fmv.document_events(id,patient_id,document_id,actor_account_id,kind) VALUES (${randomUUID()}::uuid,${rows[0].patientId}::uuid,${rows[0].id}::uuid,${accountId}::uuid,'document.uploaded')`;
              },
            });
          },
          { maxWait: 5000, timeout: 60000 },
        ),
    };
  }
  readExtraction(
    patientId: string,
    documentId: string,
    authorize: ExtractionAuthorization,
    includeSnapshot = true,
  ) {
    return readExtraction(
      this.db,
      patientId,
      documentId,
      authorize,
      includeSnapshot,
    );
  }
  saveExtraction(
    patientId: string,
    documentId: string,
    input: SaveExtraction,
    authorize: ExtractionAuthorization,
  ) {
    return saveExtraction(this.db, patientId, documentId, input, authorize);
  }
  async list(patientId: string): Promise<ListedDocument[]> {
    // Timeline order: confirmed document date, otherwise the upload day.
    const rows = await this.db.$queryRawUnsafe<
      (IntakeRecord & { displayTitle: string | null } & DetailsColumns)[]
    >(
      `SELECT ${qualifiedColumns}, d.display_title AS "displayTitle", ${detailsSelect} FROM fmv.documents d LEFT JOIN fmv.document_details dt ON dt.document_id=d.id AND dt.patient_id=d.patient_id WHERE d.patient_id=$1::uuid AND d.state='ready' AND d.deleted_at IS NULL ORDER BY COALESCE(dt.document_date,(d.created_at AT TIME ZONE 'UTC')::date) DESC,d.created_at DESC,d.id`,
      patientId,
    );
    return rows.map(
      ({
        detailType,
        detailDate,
        detailRole,
        detailProvider,
        detailLabels,
        detailOrigins,
        detailRevision,
        ...record
      }) => ({
        ...record,
        details: detailsFromRow({
          detailType,
          detailDate,
          detailRole,
          detailProvider,
          detailLabels,
          detailOrigins,
          detailRevision,
        }),
      }),
    );
  }
  override reviewStatuses(patientId: string, documentIds: string[]) {
    return readReviewStatuses(this.db, patientId, documentIds);
  }
  async listTrash(patientId: string) {
    return this.db.$queryRawUnsafe<
      (IntakeRecord & { displayTitle: string | null })[]
    >(
      `SELECT ${columns},display_title AS "displayTitle" FROM fmv.documents WHERE patient_id=$1::uuid AND state='ready' AND deleted_at IS NOT NULL ORDER BY deleted_at DESC,id`,
      patientId,
    );
  }
  async changeTrash(
    patientId: string,
    documentId: string,
    action: 'trash' | 'restore',
    accountId: string,
    authorize: () => Promise<void>,
  ): Promise<TrashChangeResult> {
    return this.db.$transaction(
      async (db) => {
        const rows = await db.$queryRaw<
          { deletedAt: Date | null; state: string }[]
        >`SELECT deleted_at AS "deletedAt",state FROM fmv.documents WHERE patient_id=${patientId}::uuid AND id=${documentId}::uuid FOR NO KEY UPDATE`;
        const row = rows[0];
        if (!row || row.state !== 'ready') return 'missing';
        await authorize();
        if (
          (action === 'trash' && row.deletedAt) ||
          (action === 'restore' && !row.deletedAt)
        ) {
          await authorize();
          return 'unchanged';
        }
        // A database trigger records restore evidence for each transition in this transaction.
        if (action === 'trash') {
          await db.$executeRaw`UPDATE fmv.documents SET deleted_at=clock_timestamp() WHERE patient_id=${patientId}::uuid AND id=${documentId}::uuid`;
        } else {
          const changed =
            await db.$executeRaw`UPDATE fmv.documents SET deleted_at=NULL WHERE patient_id=${patientId}::uuid AND id=${documentId}::uuid AND deleted_at + interval '30 days' > clock_timestamp()`;
          if (changed !== 1) {
            await authorize();
            return 'expired';
          }
        }
        const kind =
          action === 'trash' ? 'document.trashed' : 'document.restored';
        await db.$executeRaw`INSERT INTO fmv.document_events(id,patient_id,document_id,actor_account_id,kind) VALUES (${randomUUID()}::uuid,${patientId}::uuid,${documentId}::uuid,${accountId}::uuid,${kind})`;
        await authorize();
        return 'changed';
      },
      { maxWait: 5000, timeout: 15000 },
    );
  }
  async rename(
    patientId: string,
    documentId: string,
    title: string,
    accountId: string,
    authorize: () => Promise<void>,
  ) {
    return this.db.$transaction(async (db) => {
      const rows = await db.$queryRaw<
        { title: string; displayTitle: string | null }[]
      >`SELECT title,display_title AS "displayTitle" FROM fmv.documents WHERE patient_id=${patientId}::uuid AND id=${documentId}::uuid AND state='ready' AND deleted_at IS NULL FOR NO KEY UPDATE`;
      if (!rows[0]) return false;
      await authorize();
      if ((rows[0].displayTitle ?? rows[0].title) !== title) {
        await db.$executeRaw`UPDATE fmv.documents SET display_title=${title} WHERE patient_id=${patientId}::uuid AND id=${documentId}::uuid AND state='ready' AND deleted_at IS NULL`;
        await db.$executeRaw`INSERT INTO fmv.document_events(id,patient_id,document_id,actor_account_id,kind) VALUES (${randomUUID()}::uuid,${patientId}::uuid,${documentId}::uuid,${accountId}::uuid,'document.renamed')`;
      }
      await authorize();
      return true;
    });
  }
  async categories() {
    return this.db.$queryRaw<
      DocumentCategory[]
    >`SELECT id,name FROM fmv.document_categories ORDER BY name,id`;
  }
  async audit(
    patientId: string,
    documentId: string,
    accountId: string,
    kind: 'document.viewed' | 'document.exported',
  ) {
    await this.db
      .$executeRaw`INSERT INTO fmv.document_events(id,patient_id,document_id,actor_account_id,kind) VALUES (${randomUUID()}::uuid,${patientId}::uuid,${documentId}::uuid,${accountId}::uuid,${kind})`;
  }
  async onModuleDestroy() {
    await Promise.all([
      disconnectSharedPrismaClient(this.db),
      disconnectSharedPrismaClient(this.manifests),
    ]);
  }
}
