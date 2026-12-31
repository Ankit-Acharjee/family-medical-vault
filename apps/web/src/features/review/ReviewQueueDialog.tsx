import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import type { ReviewQueueItem, ReviewQueuePage } from '@fmv/contracts';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import { ManualApiError } from '../manual-readings/api';
import { pendingLabel, setAsideReport } from './api';
import { ReviewStep } from './ReviewStep';

const uploaded = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

function Chips({ item }: { item: ReviewQueueItem }) {
  return (
    <span className="review-chips">
      {pendingLabel(item.pending).map((part) => (
        <span key={part} className="review-chip">
          {part}
        </span>
      ))}
    </span>
  );
}

export function ReviewQueueDialog({
  patient,
  queue,
  onClose,
}: {
  patient: { id: string; displayName: string };
  queue: {
    value: ReviewQueuePage | null;
    phase: 'loading' | 'failed' | 'denied' | 'ready';
    reload: () => void;
  };
  onClose: () => void;
}) {
  const [later, setLater] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [setAside, setSetAside] = useState<
    'idle' | 'pending' | 'failed' | 'conflict'
  >('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const stepHeading = useRef<HTMLHeadingElement | null>(null);
  const listHeading = useRef<HTMLHeadingElement | null>(null);
  const items = queue.value?.items ?? [];
  const ordered = [
    ...items.filter((i) => !later.includes(i.documentId)),
    ...later.flatMap((id) => items.filter((i) => i.documentId === id)),
  ];
  const index = ordered.findIndex((i) => i.documentId === current);
  const item = index >= 0 ? ordered[index]! : null;
  const remembered = useRef<ReviewQueueItem | null>(null);
  if (item) remembered.current = item;
  const shown = current ? (item ?? remembered.current) : null;
  useEffect(() => {
    if (current) stepHeading.current?.focus({ preventScroll: true });
  }, [current]);
  const after = (id: string) => {
    const rest = ordered.filter((i) => i.documentId !== id);
    const position = ordered.findIndex((i) => i.documentId === id);
    return rest[Math.max(0, position)]?.documentId ?? null;
  };
  const advance = (message: string | null) => {
    const next = current ? after(current) : null;
    setNotice(message);
    setSetAside('idle');
    setCurrent(next);
    queue.reload();
    if (!next) window.setTimeout(() => listHeading.current?.focus(), 0);
  };
  const postpone = () => {
    if (!current) return;
    if (ordered.length < 2) {
      setNotice('This is the only report left to check.');
      return;
    }
    const next = after(current);
    setLater((l) => [...l.filter((x) => x !== current), current]);
    setNotice(null);
    setCurrent(next);
  };
  const confirmSetAside = async () => {
    if (!shown) return;
    setSetAside('pending');
    const abort = new AbortController();
    const timer = window.setTimeout(() => abort.abort(), 15_000);
    try {
      await setAsideReport(
        patient.id,
        shown.documentId,
        {
          extractionRevision: shown.extractionRevision,
          lifecycleVersion: shown.lifecycleVersion,
        },
        abort.signal,
      );
      setConfirming(false);
      advance('Report set aside. Nothing new was added to your records.');
    } catch (error) {
      if (error instanceof ManualApiError && error.status === 409) {
        setSetAside('conflict');
        queue.reload();
      } else if (
        error instanceof ManualApiError &&
        [401, 403, 404].includes(error.status)
      ) {
        setConfirming(false);
        onClose();
      } else setSetAside('failed');
    } finally {
      window.clearTimeout(timer);
    }
  };
  const total = queue.value?.total ?? 0;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Values to check</DialogTitle>
          <DialogDescription>
            Check what was read from each report before it’s added to{' '}
            {patient.displayName}’s records.
          </DialogDescription>
        </DialogHeader>
        {notice && (
          <p role="status" className="inline-note" data-tone="success">
            {notice}
          </p>
        )}
        {shown ? (
          <section className="min-w-0 space-y-4" aria-labelledby="review-step">
            <div className="review-step-bar">
              <Button
                variant="ghost"
                onClick={() => {
                  setCurrent(null);
                  setNotice(null);
                  window.setTimeout(() => listHeading.current?.focus(), 0);
                }}
              >
                <ChevronLeft size={16} aria-hidden="true" />
                All reports
              </Button>
              {item && (
                <p className="text-sm text-muted-foreground">
                  Report {index + 1} of {ordered.length}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <h3
                id="review-step"
                ref={stepHeading}
                tabIndex={-1}
                className="review-step-title"
              >
                {shown.title}
              </h3>
              <p className="text-sm text-muted-foreground">
                Uploaded {uploaded(shown.uploadedAt)}
              </p>
              {item ? (
                <Chips item={item} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Everything in this report has been checked.
                </p>
              )}
            </div>
            <a
              className="text-link inline-flex min-h-11 items-center gap-1 text-sm"
              href={`/api/patients/${encodeURIComponent(patient.id)}/documents/${encodeURIComponent(shown.documentId)}/preview`}
              target="_blank"
              rel="noreferrer"
            >
              View original
              <ExternalLink size={14} aria-hidden="true" />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            <ReviewStep
              key={shown.documentId}
              patientId={patient.id}
              patientName={patient.displayName}
              documentId={shown.documentId}
              onDenied={onClose}
            />
            <div className="review-actions">
              <Button onClick={() => advance(null)}>
                Next report
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
              <Button variant="outline" onClick={postpone}>
                Later
              </Button>
              {item && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setSetAside('idle');
                    setConfirming(true);
                  }}
                >
                  Done with this report
                </Button>
              )}
            </div>
          </section>
        ) : (
          <section className="min-w-0 space-y-3" aria-labelledby="review-list">
            <h3
              id="review-list"
              ref={listHeading}
              tabIndex={-1}
              className="text-base font-semibold"
            >
              {queue.phase === 'ready'
                ? total === 0
                  ? 'Nothing to check right now'
                  : `${total} ${total === 1 ? 'report has' : 'reports have'} values to check`
                : 'Reports to check'}
            </h3>
            {queue.phase === 'loading' && !queue.value ? (
              <p role="status" className="text-sm text-muted-foreground">
                Loading…
              </p>
            ) : queue.phase === 'failed' ? (
              <div className="space-y-3">
                <p role="status" className="text-sm">
                  Couldn’t load. Try again.
                </p>
                <Button variant="outline" onClick={queue.reload}>
                  Try again
                </Button>
              </div>
            ) : ordered.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                When new reports have values to check, they’ll appear here.
              </p>
            ) : (
              <ul className="review-list">
                {ordered.map((entry) => (
                  <li key={entry.documentId}>
                    <button
                      type="button"
                      className="review-card"
                      onClick={() => {
                        setNotice(null);
                        setCurrent(entry.documentId);
                      }}
                    >
                      <span className="review-card__title">{entry.title}</span>
                      <span className="review-card__meta">
                        Uploaded {uploaded(entry.uploadedAt)}
                      </span>
                      <Chips item={entry} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {queue.value?.nextCursor || queue.value?.incomplete ? (
              <p className="text-xs text-muted-foreground">
                More reports will show here as you work through these.
              </p>
            ) : null}
          </section>
        )}
        <Dialog
          open={confirming}
          onOpenChange={(open) => {
            if (!open && setAside !== 'pending') setConfirming(false);
          }}
        >
          <DialogContent
            closeDisabled={setAside === 'pending'}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              stepHeading.current?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>Done with this report?</DialogTitle>
              <DialogDescription>
                Anything you didn’t save won’t be added to your records. You can
                still open the report any time.
              </DialogDescription>
            </DialogHeader>
            {setAside === 'failed' && (
              <p role="alert" className="text-sm">
                Couldn’t save. Try again.
              </p>
            )}
            {setAside === 'conflict' && (
              <p role="alert" className="text-sm">
                This report changed since you opened it. Go back to see the
                latest.
              </p>
            )}
            <div className="review-actions">
              <Button
                disabled={setAside === 'pending' || setAside === 'conflict'}
                onClick={() => void confirmSetAside()}
              >
                {setAside === 'pending' ? 'Saving…' : 'Yes, I’m done'}
              </Button>
              <Button
                variant="outline"
                disabled={setAside === 'pending'}
                onClick={() => setConfirming(false)}
              >
                Keep checking
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
