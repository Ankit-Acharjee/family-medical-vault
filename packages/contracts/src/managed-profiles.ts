export type CreateManagedProfile = {
  requestId: string;
  displayName: string;
  confirmed: true;
  duplicateReviewSha256?: string;
};
export function isCreateManagedProfile(v: unknown): v is CreateManagedProfile {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    (Object.keys(o).length === 3 ||
      (Object.keys(o).length === 4 &&
        typeof o.duplicateReviewSha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(o.duplicateReviewSha256))) &&
    typeof o.requestId === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
      o.requestId,
    ) &&
    typeof o.displayName === 'string' &&
    o.displayName.trim() === o.displayName &&
    Array.from(o.displayName).length >= 1 &&
    Array.from(o.displayName).length <= 100 &&
    Array.from(o.displayName).every((c) => {
      const n = c.charCodeAt(0);
      return n >= 32 && n !== 127;
    }) &&
    o.confirmed === true
  );
}
export type CreatedManagedProfile = {
  id: string;
  displayName: string;
  relationship: 'caregiver';
  created: boolean;
};
export function isCreatedManagedProfile(
  v: unknown,
): v is CreatedManagedProfile {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    Object.keys(o).length === 4 &&
    typeof o.id === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
      o.id,
    ) &&
    o.relationship === 'caregiver' &&
    typeof o.created === 'boolean' &&
    isCreateManagedProfile({
      requestId: o.id,
      displayName: o.displayName,
      confirmed: true,
    })
  );
}

// Deliberately a possible-name signal, never proof of identity.
export function normalizedManagedName(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
}
export type ManagedProfileMatches = {
  displayName: string;
  candidates: { id: string; displayName: string }[];
  limited: boolean;
  reviewSha256: string;
};
export function isManagedProfileMatchInput(
  v: unknown,
): v is { displayName: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    Object.keys(o).length === 1 &&
    Object.hasOwn(o, 'displayName') &&
    isCreateManagedProfile({
      requestId: '11111111-1111-4111-8111-111111111111',
      displayName: o.displayName,
      confirmed: true,
    })
  );
}
export function isManagedProfileMatches(
  v: unknown,
): v is ManagedProfileMatches {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (
    Object.keys(o).length !== 4 ||
    !isManagedProfileMatchInput({ displayName: o.displayName }) ||
    typeof o.limited !== 'boolean' ||
    typeof o.reviewSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(o.reviewSha256) ||
    !Array.isArray(o.candidates) ||
    o.candidates.length > 20
  )
    return false;
  return (
    Array.from(o.candidates).every((c) => {
      if (
        !c ||
        typeof c !== 'object' ||
        Array.isArray(c) ||
        Object.keys(c).length !== 2 ||
        !Object.hasOwn(c, 'id') ||
        !Object.hasOwn(c, 'displayName')
      )
        return false;
      return (
        isCreatedManagedProfile({
          ...c,
          relationship: 'caregiver',
          created: false,
        }) &&
        normalizedManagedName(c.displayName) ===
          normalizedManagedName(o.displayName as string)
      );
    }) &&
    new Set(o.candidates.map((c) => c.id)).size === o.candidates.length &&
    (!o.limited || o.candidates.length === 20)
  );
}
