import type { DocumentDateRole, DocumentType } from '@fmv/contracts';

export const typeLabels: Record<DocumentType, string> = {
  lab_report: 'Lab report',
  prescription: 'Prescription',
  discharge_summary: 'Discharge summary',
  imaging_report: 'Scan or imaging report',
  other: 'Other',
};
export const roleLabels: Record<DocumentDateRole, string> = {
  report: 'Report date',
  collection: 'Sample taken',
  other: 'Date',
};

// Calendar days render in local form without any timezone shift.
export function formatDay(
  day: string,
  style: 'short' | 'long' = 'short',
): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year!, month! - 1, date!).toLocaleDateString(undefined, {
    day: 'numeric',
    month: style,
    year: 'numeric',
  });
}
