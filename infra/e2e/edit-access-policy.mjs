import { accessSteps, validateAccessResult } from './access-policy.mjs';
export const editAccessSteps = Object.freeze(
  accessSteps.map((step) => (step === 'view_only' ? 'edit_export' : step)),
);
export function exactEditExportScope(row, documentId) {
  return (
    !!row &&
    Array.isArray(row.actions) &&
    row.actions.length === 3 &&
    new Set(row.actions).size === 3 &&
    ['view', 'edit', 'export'].every((action) =>
      row.actions.includes(action),
    ) &&
    row.scope?.kind === 'document' &&
    row.scope.documentId === documentId
  );
}
export function editedFixtureTitle(name) {
  if (typeof name !== 'string' || !/^FMV_E2E_[a-f0-9]{32}\.pdf$/.test(name))
    throw Error('EDIT_FIXTURE_NAME');
  // Keep generated-name preflight valid without confusing title with immutable identity.
  return 'FMV_E2E_' + (name[8] === '0' ? '1' : '0') + name.slice(9);
}
export function validateEditAccessResult(result, completed) {
  return (
    validateAccessResult(result, completed, editAccessSteps) &&
    result.titleEdited === true &&
    result.originalIntegrityVerified === true
  );
}
