export const textSteps = Object.freeze([
  'upload',
  'not_indexed',
  'extract',
  'save',
  'reopen',
  'search',
  'original_integrity',
  'cleanup',
]);
export const syntheticMarker = 'SYNTHETIC TEST - NO MEDICAL DATA';
export function savedTextMatches(
  value,
  sha,
  method = 'pdf-text',
  engineVersion = 'pdfjs-6.5.438',
  partialReason = null,
) {
  const s = value?.snapshot,
    c = value?.context;
  return (
    !!s &&
    !!c &&
    s.unverified === true &&
    s.method === method &&
    s.engineVersion === engineVersion &&
    s.sourceSha256 === sha &&
    c.sourceSha256 === sha &&
    s.revision === 1 &&
    c.revision === 1 &&
    s.partial === (partialReason !== null) &&
    s.partialReason === partialReason &&
    s.downsized === false &&
    Array.isArray(s.pages) &&
    s.pages.length === 1 &&
    s.pages[0].page === 1 &&
    typeof s.pages[0].text === 'string' &&
    s.pages[0].text.includes(syntheticMarker)
  );
}
export function validateTextResult(value, completed) {
  return (
    !!value &&
    value.cleanupRequired === false &&
    value.leftInTrash === true &&
    value.savedTextVerified === true &&
    value.contentSearchVerified === true &&
    value.originalIntegrityVerified === true &&
    value.delegateSessionClosed === true &&
    value.localProcessingOnly === true &&
    [value.completedSteps, completed].every(
      (s) =>
        Array.isArray(s) &&
        s.length === textSteps.length &&
        s.every((v, i) => v === textSteps[i]),
    )
  );
}
