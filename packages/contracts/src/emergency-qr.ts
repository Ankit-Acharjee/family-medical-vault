import { isEmergencyProfileFields } from './emergency-profile.js';

export const emergencyQrFields = Object.freeze([
  'contactName',
  'contactRelationship',
  'contactPhone',
] as const);
export type EmergencyQrField = (typeof emergencyQrFields)[number];
export type EmergencyQrPreviewInput = {
  sourceRevision: number;
  fields: EmergencyQrField[];
  expiresAt: string;
};
export type CreateEmergencyQr = EmergencyQrPreviewInput & {
  requestId: string;
  previewSha256: string;
  confirmed: true;
};
export type EmergencyQrPreview = {
  sourceRevision: number;
  fields: Partial<Record<EmergencyQrField, string>>;
  expiresAt: string;
  previewSha256: string;
};
export type EmergencyQrPublic = {
  fields: Partial<Record<EmergencyQrField, string>>;
  expiresAt: string;
  provenance: 'owner-reported';
};

const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (v: Record<string, unknown>, keys: string[]) =>
  Reflect.ownKeys(v).length === keys.length &&
  keys.every((key) => Object.hasOwn(v, key));
const field = (v: unknown): v is EmergencyQrField =>
  typeof v === 'string' &&
  emergencyQrFields.some((candidate) => candidate === v);
const revision = (v: unknown) =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 2147483647;
const timestamp = (v: unknown): v is string =>
  typeof v === 'string' &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v;
const sha256 = (v: unknown) =>
  typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const uuid = (v: unknown) =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
    v,
  );
function selection(v: unknown): v is EmergencyQrField[] {
  return (
    Array.isArray(v) &&
    v.length >= 1 &&
    v.length <= 3 &&
    new Set(v).size === v.length &&
    Array.from(v).every(field)
  );
}
function selectedValues(
  v: unknown,
): v is Partial<Record<EmergencyQrField, string>> {
  if (!object(v)) return false;
  const keys = Reflect.ownKeys(v);
  if (
    keys.length < 1 ||
    keys.length > 3 ||
    !keys.every((key) => field(key) && typeof v[key] === 'string')
  )
    return false;
  return isEmergencyProfileFields({
    contactName: Object.hasOwn(v, 'contactName') ? v.contactName : null,
    contactRelationship: Object.hasOwn(v, 'contactRelationship')
      ? v.contactRelationship
      : null,
    contactPhone: Object.hasOwn(v, 'contactPhone') ? v.contactPhone : null,
    note: null,
  });
}
const previewInputValues = (v: Record<string, unknown>) =>
  revision(v.sourceRevision) && selection(v.fields) && timestamp(v.expiresAt);

export function isEmergencyQrPreviewInput(
  v: unknown,
): v is EmergencyQrPreviewInput {
  return (
    object(v) &&
    exactKeys(v, ['sourceRevision', 'fields', 'expiresAt']) &&
    previewInputValues(v)
  );
}
export function isCreateEmergencyQr(v: unknown): v is CreateEmergencyQr {
  return (
    object(v) &&
    exactKeys(v, [
      'sourceRevision',
      'fields',
      'expiresAt',
      'requestId',
      'previewSha256',
      'confirmed',
    ]) &&
    previewInputValues(v) &&
    uuid(v.requestId) &&
    sha256(v.previewSha256) &&
    v.confirmed === true
  );
}
export function isEmergencyQrPreview(v: unknown): v is EmergencyQrPreview {
  return (
    object(v) &&
    exactKeys(v, ['sourceRevision', 'fields', 'expiresAt', 'previewSha256']) &&
    revision(v.sourceRevision) &&
    selectedValues(v.fields) &&
    timestamp(v.expiresAt) &&
    sha256(v.previewSha256)
  );
}
export function isEmergencyQrPublic(v: unknown): v is EmergencyQrPublic {
  return (
    object(v) &&
    exactKeys(v, ['fields', 'expiresAt', 'provenance']) &&
    selectedValues(v.fields) &&
    timestamp(v.expiresAt) &&
    v.provenance === 'owner-reported'
  );
}
