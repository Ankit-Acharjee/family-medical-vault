export const documentReviewStatuses = [
  'stored',
  'textSaved',
  'needsReview',
  'reviewed',
] as const;
export type DocumentReviewStatus = (typeof documentReviewStatuses)[number];
export type ReviewPendingCounts = {
  lab: number;
  medication: number;
  diagnosis: number;
};
export type ReviewQueueItem = {
  documentId: string;
  title: string;
  uploadedAt: string;
  extractionRevision: number;
  lifecycleVersion: number;
  pending: ReviewPendingCounts;
};
export type ReviewQueueCursor = { uploadedAt: string; documentId: string };
export type ReviewQueuePage = {
  patientId: string;
  total: number;
  items: ReviewQueueItem[];
  nextCursor: ReviewQueueCursor | null;
  incomplete: boolean;
};
export type SetAsideReview = {
  requestId: string;
  extractionRevision: number;
  lifecycleVersion: number;
  confirmed: true;
};
export type SetAsideReviewResult = { setAside: true; changed: boolean };
export const reviewQueuePageSize = 20;
export const maximumPendingPerKind = 20;

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    v,
  );
const int = (v: unknown, min = 0, max = 2147483647): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const instant = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v;

export function isReviewQueueCursor(v: unknown): v is ReviewQueueCursor {
  return (
    record(v) &&
    exact(v, ['uploadedAt', 'documentId']) &&
    instant(v.uploadedAt) &&
    uuid(v.documentId)
  );
}
function isPending(v: unknown): v is ReviewPendingCounts {
  return (
    record(v) &&
    exact(v, ['lab', 'medication', 'diagnosis']) &&
    int(v.lab, 0, maximumPendingPerKind) &&
    int(v.medication, 0, maximumPendingPerKind) &&
    int(v.diagnosis, 0, maximumPendingPerKind) &&
    v.lab + v.medication + v.diagnosis > 0
  );
}
function isItem(v: unknown): v is ReviewQueueItem {
  return (
    record(v) &&
    exact(v, [
      'documentId',
      'title',
      'uploadedAt',
      'extractionRevision',
      'lifecycleVersion',
      'pending',
    ]) &&
    uuid(v.documentId) &&
    typeof v.title === 'string' &&
    v.title.length > 0 &&
    v.title.length <= 512 &&
    instant(v.uploadedAt) &&
    int(v.extractionRevision, 1) &&
    int(v.lifecycleVersion) &&
    isPending(v.pending)
  );
}
export function isReviewQueuePage(v: unknown): v is ReviewQueuePage {
  if (
    !record(v) ||
    !exact(v, ['patientId', 'total', 'items', 'nextCursor', 'incomplete']) ||
    !uuid(v.patientId) ||
    !int(v.total) ||
    typeof v.incomplete !== 'boolean' ||
    !Array.isArray(v.items) ||
    v.items.length > reviewQueuePageSize ||
    !v.items.every(isItem) ||
    (v.nextCursor !== null && !isReviewQueueCursor(v.nextCursor))
  )
    return false;
  const items = v.items as ReviewQueueItem[];
  return (
    new Set(items.map((i) => i.documentId.toLowerCase())).size ===
      items.length &&
    (v.nextCursor === null || items.length === reviewQueuePageSize)
  );
}
export function isSetAsideReview(v: unknown): v is SetAsideReview {
  return (
    record(v) &&
    exact(v, [
      'requestId',
      'extractionRevision',
      'lifecycleVersion',
      'confirmed',
    ]) &&
    uuid(v.requestId) &&
    int(v.extractionRevision, 1) &&
    int(v.lifecycleVersion) &&
    v.confirmed === true
  );
}
export function isSetAsideReviewResult(v: unknown): v is SetAsideReviewResult {
  return (
    record(v) &&
    exact(v, ['setAside', 'changed']) &&
    v.setAside === true &&
    typeof v.changed === 'boolean'
  );
}
export function isDocumentReviewStatus(v: unknown): v is DocumentReviewStatus {
  return (documentReviewStatuses as readonly unknown[]).includes(v);
}
