import {
  suggestedDateCandidates,
  type MetadataSuggestion,
} from './metadata-rules.js';
import {
  isSaveExtractionResult,
  type SaveExtractionResult,
} from './extractions.js';

export const documentTypes = [
  'lab_report',
  'prescription',
  'discharge_summary',
  'imaging_report',
  'other',
] as const;
export type DocumentType = (typeof documentTypes)[number];
export const documentDateRoles = ['report', 'collection', 'other'] as const;
export type DocumentDateRole = (typeof documentDateRoles)[number];
export const maximumDocumentLabels = 6;
export const maximumDocumentLabelLength = 40;
export const maximumDocumentProviderLength = 120;
export const documentDetailFields = [
  'type',
  'date',
  'provider',
  'labels',
] as const;
export type DocumentDetailField = (typeof documentDetailFields)[number];

export type DocumentDate = { date: string; role: DocumentDateRole };
export type DocumentDetailOrigin =
  | { from: 'suggestion'; suggestionRevision: number; page: number }
  | { from: 'entered' };
export type DocumentDetails = {
  type: DocumentType | null;
  documentDate: DocumentDate | null;
  provider: string | null;
  labels: string[];
  revision: number;
  fromSuggestion: Record<DocumentDetailField, boolean>;
};
export type SaveDocumentDetails = {
  requestId: string;
  expectedRevision: number;
  type: DocumentType | null;
  documentDate: DocumentDate | null;
  provider: string | null;
  labels: string[];
  // Exactly one origin per filled field; none for an empty field.
  origins: Partial<Record<DocumentDetailField, DocumentDetailOrigin>>;
};
export type SaveDocumentDetailsResult = SaveExtractionResult;
export const isSaveDocumentDetailsResult = isSaveExtractionResult;

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function keys(value: Record<string, unknown>, expected: readonly string[]) {
  return (
    Object.keys(value).length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}
function integer(value: unknown, min = 0, max = 2_147_483_647) {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}
// Trimmed, non-empty, no control characters or lone surrogates.
function cleanText(value: unknown, limit: number): value is string {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.length > limit ||
    value.trim() !== value
  )
    return false;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 32 || (code >= 127 && code <= 159)) return false;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}

export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match || value < '1900-01-01' || value > '2100-12-31') return false;
  return suggestedDateCandidates(value).length === 1;
}
export function isDocumentType(value: unknown): value is DocumentType {
  return documentTypes.includes(value as DocumentType);
}
function isDocumentDate(value: unknown): value is DocumentDate {
  return (
    object(value) &&
    keys(value, ['date', 'role']) &&
    isCalendarDay(value.date) &&
    documentDateRoles.includes(value.role as DocumentDateRole)
  );
}
function isLabels(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length > maximumDocumentLabels)
    return false;
  const seen = new Set<string>();
  for (const label of value) {
    if (!cleanText(label, maximumDocumentLabelLength)) return false;
    const key = label.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}
function isOrigin(value: unknown): value is DocumentDetailOrigin {
  if (!object(value)) return false;
  if (value.from === 'entered') return keys(value, ['from']);
  return (
    value.from === 'suggestion' &&
    keys(value, ['from', 'suggestionRevision', 'page']) &&
    integer(value.suggestionRevision, 1) &&
    integer(value.page, 1, 50)
  );
}
function filled(input: {
  type: unknown;
  documentDate: unknown;
  provider: unknown;
  labels: unknown[];
}): DocumentDetailField[] {
  return documentDetailFields.filter((field) =>
    field === 'type'
      ? input.type !== null
      : field === 'date'
        ? input.documentDate !== null
        : field === 'provider'
          ? input.provider !== null
          : input.labels.length > 0,
  );
}

export function isSaveDocumentDetails(
  value: unknown,
): value is SaveDocumentDetails {
  if (
    !object(value) ||
    !keys(value, [
      'requestId',
      'expectedRevision',
      'type',
      'documentDate',
      'provider',
      'labels',
      'origins',
    ]) ||
    typeof value.requestId !== 'string' ||
    !uuid.test(value.requestId) ||
    !integer(value.expectedRevision, 0, 2_147_483_646) ||
    (value.type !== null && !isDocumentType(value.type)) ||
    (value.documentDate !== null && !isDocumentDate(value.documentDate)) ||
    (value.provider !== null &&
      !cleanText(value.provider, maximumDocumentProviderLength)) ||
    !isLabels(value.labels) ||
    !object(value.origins)
  )
    return false;
  const origins = value.origins;
  const expected = filled({
    type: value.type,
    documentDate: value.documentDate,
    provider: value.provider,
    labels: value.labels,
  });
  return (
    keys(origins, expected) && expected.every((key) => isOrigin(origins[key]))
  );
}

export function isDocumentDetails(value: unknown): value is DocumentDetails {
  if (
    !object(value) ||
    !keys(value, [
      'type',
      'documentDate',
      'provider',
      'labels',
      'revision',
      'fromSuggestion',
    ]) ||
    (value.type !== null && !isDocumentType(value.type)) ||
    (value.documentDate !== null && !isDocumentDate(value.documentDate)) ||
    (value.provider !== null &&
      !cleanText(value.provider, maximumDocumentProviderLength)) ||
    !isLabels(value.labels) ||
    !integer(value.revision, 1) ||
    !object(value.fromSuggestion)
  )
    return false;
  const flags = value.fromSuggestion;
  return (
    keys(flags, documentDetailFields) &&
    documentDetailFields.every((field) => typeof flags[field] === 'boolean')
  );
}

export function mapSuggestedType(value: string): DocumentType | null {
  switch (typeof value === 'string' ? value.trim().toLowerCase() : '') {
    case 'laboratory report':
    case 'lab report':
      return 'lab_report';
    case 'prescription':
      return 'prescription';
    case 'discharge summary':
      return 'discharge_summary';
    case 'radiology report':
      return 'imaging_report';
    default:
      return null;
  }
}
export function suggestedDateRole(
  role: MetadataSuggestion['dateRole'],
): DocumentDateRole {
  return role === 'Collection date' ? 'collection' : 'report';
}

/** A suggestion origin is honoured only when the value is in the current saved snapshot. */
export function detailOriginsMatchSuggestions(
  input: SaveDocumentDetails,
  snapshot: { revision: number; suggestions: MetadataSuggestion[] } | null,
): boolean {
  for (const field of documentDetailFields) {
    const origin = input.origins[field];
    if (!origin || origin.from !== 'suggestion') continue;
    if (!snapshot || snapshot.revision !== origin.suggestionRevision)
      return false;
    const onPage = snapshot.suggestions.filter((s) => s.page === origin.page);
    const ok =
      field === 'type'
        ? onPage.some(
            (s) =>
              s.kind === 'type' && mapSuggestedType(s.value) === input.type,
          )
        : field === 'date'
          ? onPage.some(
              (s) =>
                s.kind === 'date' &&
                !!input.documentDate &&
                suggestedDateRole(s.dateRole) === input.documentDate.role &&
                suggestedDateCandidates(s.value).includes(
                  input.documentDate.date,
                ),
            )
          : field === 'provider'
            ? onPage.some(
                (s) => s.kind === 'provider' && s.value === input.provider,
              )
            : input.labels.every((label) =>
                onPage.some((s) => s.kind === 'label' && s.value === label),
              );
    if (!ok) return false;
  }
  return true;
}
