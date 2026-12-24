import { Files } from 'lucide-react';

export function DuplicateUploadNotice() {
  return (
    <div
      role="status"
      aria-label="Potential duplicate upload"
      className="inline-note"
      data-tone="info"
    >
      <Files size={18} aria-hidden="true" className="shrink-0 text-primary" />
      <span className="min-w-0 flex-1 break-words text-foreground">
        An identical file is already available in this patient’s documents. All
        originals were kept.
      </span>
    </div>
  );
}
