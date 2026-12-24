import { validateCredentialFile } from './live-policy.mjs';
export const accessSteps = Object.freeze([
  'upload',
  'private_default',
  'invite',
  'claim_without_access',
  'approve',
  'view_only',
  'revoke',
  'revoked_access',
  'cleanup',
]);
export function validateDelegate(values, ownerEmail) {
  if (
    !values ||
    Object.keys(values).length !== 2 ||
    !Object.hasOwn(values, 'FMV_E2E_DELEGATE_EMAIL') ||
    !Object.hasOwn(values, 'FMV_E2E_DELEGATE_PASSWORD')
  )
    throw Error('ACCESS_PRIVATE_SETTINGS');
  const credentials = validateCredentialFile({
    FMV_E2E_OWNER_EMAIL: values.FMV_E2E_DELEGATE_EMAIL,
    FMV_E2E_OWNER_PASSWORD: values.FMV_E2E_DELEGATE_PASSWORD,
  });
  if (credentials.email.toLowerCase() === ownerEmail.toLowerCase())
    throw Error('ACCESS_DISTINCT_ACCOUNTS');
  return credentials;
}
export function validateAccessResult(
  result,
  completed,
  expectedSteps = accessSteps,
) {
  return (
    !!result &&
    result.cleanupRequired === false &&
    result.leftInTrash === true &&
    result.grantRevoked === true &&
    result.delegateSessionClosed === true &&
    [result.completedSteps, completed].every(
      (steps) =>
        Array.isArray(steps) &&
        steps.length === expectedSteps.length &&
        steps.every((s, i) => s === expectedSteps[i]),
    )
  );
}
export function exactViewScope(row, documentId) {
  return (
    !!row &&
    Array.isArray(row.actions) &&
    row.actions.length === 1 &&
    row.actions[0] === 'view' &&
    row.scope?.kind === 'document' &&
    row.scope.documentId === documentId
  );
}

// Inactive audit history must not force creation of another test identity.
export function accessBaseline(value, now = Date.now()) {
  if (
    !value ||
    !Array.isArray(value.grants) ||
    !Array.isArray(value.invitations)
  )
    throw Error('ACCESS_BASELINE');
  const validExpiry = (item) =>
    item.expiresAt === null ||
    (typeof item.expiresAt === 'string' &&
      Number.isFinite(Date.parse(item.expiresAt)));
  const live = (item) =>
    item.expiresAt === null || Date.parse(item.expiresAt) > now;
  if (
    value.grants.some(
      (g) =>
        typeof g.id !== 'string' ||
        !validExpiry(g) ||
        (!g.revokedAt && live(g)),
    ) ||
    value.invitations.some(
      (i) =>
        typeof i.id !== 'string' ||
        !validExpiry(i) ||
        !['pending', 'claimed', 'accepted', 'revoked'].includes(i.state) ||
        (['pending', 'claimed'].includes(i.state) && live(i)),
    )
  )
    throw Error('ACCESS_NONEMPTY_BASELINE');
  return {
    grantIds: value.grants.map((g) => g.id),
    invitationIds: value.invitations.map((i) => i.id),
  };
}
