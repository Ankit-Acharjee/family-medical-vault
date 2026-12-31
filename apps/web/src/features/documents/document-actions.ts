import type { DocumentSummary } from '@fmv/contracts';

export type DocumentActionId =
  | 'preview'
  | 'download'
  | 'extract'
  | 'ocr'
  | 'saved'
  | 'related'
  | 'consent'
  | 'details'
  | 'edit'
  | 'trash';

const ocrTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

// Server permissions decide; these flags only choose which controls render.
export function documentActions(
  document: Pick<
    DocumentSummary,
    'canView' | 'canExport' | 'canEdit' | 'canManageConsent' | 'mimeType'
  >,
): DocumentActionId[] {
  const actions: DocumentActionId[] = [];
  if (document.canView) actions.push('preview');
  if (document.canExport) actions.push('download');
  if (document.canView && document.mimeType === 'application/pdf')
    actions.push('extract');
  if (document.canView && ocrTypes.includes(document.mimeType))
    actions.push('ocr');
  if (document.canView) actions.push('saved', 'related');
  if (document.canView && document.canManageConsent === true)
    actions.push('consent');
  if (document.canView && document.canEdit) actions.push('details');
  if (document.canEdit) actions.push('edit', 'trash');
  return actions;
}
