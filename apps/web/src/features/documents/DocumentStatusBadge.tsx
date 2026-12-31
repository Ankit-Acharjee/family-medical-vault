import { Archive, CircleAlert, CircleCheck, FileText } from 'lucide-react';
import type { DocumentReviewStatus } from '@fmv/contracts';

const labels: Record<
  DocumentReviewStatus,
  { text: string; icon: typeof Archive }
> = {
  stored: { text: 'Stored', icon: Archive },
  textSaved: { text: 'Text saved', icon: FileText },
  needsReview: { text: 'Needs a check', icon: CircleAlert },
  reviewed: { text: 'Checked', icon: CircleCheck },
};

export function DocumentStatusBadge({
  id,
  status,
}: {
  id: string;
  status: DocumentReviewStatus;
}) {
  const { text, icon: Icon } = labels[status];
  return (
    <span className="doc-status" data-status={status} id={id}>
      <Icon size={13} aria-hidden="true" />
      {text}
    </span>
  );
}
