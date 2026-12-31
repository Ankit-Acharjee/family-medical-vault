import { useEffect, useRef, useState } from 'react';
import { isAccessActivity, isSecurityChanges } from '@fmv/contracts';
import type { AccessActivity, SecurityChanges } from '@fmv/contracts';
import {
  Download,
  Eye,
  FileText,
  Link,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '../../components/ui/dialog';
import { ManualApiError, manualJson } from '../manual-readings/api';
import { formatWhen } from '../../lib/format-when';
type Kind =
  | AccessActivity['events'][number]['kind']
  | SecurityChanges['events'][number]['kind'];
const labels: Record<Kind, [string, LucideIcon]> = {
  'document.viewed': ['Looked at a document', Eye],
  'document.exported': ['Downloaded a copy', Download],
  'link.opened': ['Opened your shared link', Link],
  'original.accessed': ['Downloaded from your shared link', Download],
  'summary.exported': ['Downloaded a health summary', FileText],
  'emergency.public-viewed': ['Opened your emergency card', QrCode],
  'grant.created': ['Gave someone access', ShieldCheck],
  'grant.revoked': ["Stopped someone's access", ShieldCheck],
  'link.created': ['Created a sharing link', Link],
  'link.revoked': ['Turned off a sharing link', Link],
  'document.trashed': ['Moved to Trash', Trash2],
  'document.restored': ['Restored from Trash', RotateCcw],
  'processing.consent_granted': ['Allowed automatic reading', ShieldCheck],
  'processing.consent_withdrawn': ['Stopped automatic reading', ShieldCheck],
  'emergency.published': ['Turned on emergency QR', QrCode],
  'emergency.revoked': ['Turned off emergency QR', QrCode],
};
const actors = {
  you: 'You',
  'authenticated-account': 'Someone you shared with',
  'anonymous-link-holder': 'Someone with your link',
  'emergency-qr-viewer': 'Someone who scanned your QR',
};
const fallback = {
  document: 'A document',
  'shared-link': 'Documents you shared',
  'summary-export': 'Health summary',
  'emergency-qr': 'Emergency card',
};
export function AccessActivityDialog({
  patientId,
  security = false,
  enabled,
  onClose,
  onRestoreFocus,
}: {
  security?: boolean;
  enabled: boolean;
  patientId: string;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const [cursor, setCursor] = useState<string | null>(null),
    [attempt, setAttempt] = useState(0),
    [state, setState] = useState<
      | { phase: 'loading' | 'failed' | 'denied' }
      | { phase: 'ready'; value: AccessActivity | SecurityChanges }
    >({ phase: 'loading' });
  const generation = useRef(0),
    heading = useRef<HTMLHeadingElement>(null),
    focusResult = useRef(false);
  useEffect(() => {
    if (state.phase === 'ready' && focusResult.current) {
      heading.current?.focus();
      focusResult.current = false;
    }
  }, [state]);
  useEffect(() => {
    const refresh = () => {
      generation.current++;
      setState({ phase: 'loading' });
      setCursor(null);
      setAttempt((n) => n + 1);
    };
    const visibility = () => {
      if (document.hidden) {
        generation.current++;
        setState({ phase: 'loading' });
      } else refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  useEffect(() => {
    if (document.hidden || !enabled) {
      setState({ phase: 'loading' });
      return;
    }
    const abort = new AbortController(),
      version = ++generation.current;
    setState({ phase: 'loading' });
    const timer = window.setTimeout(() => {
      abort.abort();
      if (generation.current === version) setState({ phase: 'failed' });
    }, 15000);
    void manualJson(
      `/api/patients/${encodeURIComponent(patientId)}/${security ? 'security-changes' : 'access-activity'}${cursor ? '?cursor=' + encodeURIComponent(cursor) : ''}`,
      abort.signal,
    )
      .then((value) => {
        const valid: (v: unknown) => v is AccessActivity | SecurityChanges =
          security ? isSecurityChanges : isAccessActivity;
        if (abort.signal.aborted || version !== generation.current) return;
        if (
          !valid(value) ||
          value.patientId !== patientId ||
          (value.nextCursor !== null && value.nextCursor === cursor)
        )
          throw Error();
        setState({ phase: 'ready', value });
      })
      .catch((error) => {
        if (abort.signal.aborted || version !== generation.current) return;
        setState({
          phase:
            error instanceof ManualApiError &&
            [401, 403, 404].includes(error.status)
              ? 'denied'
              : 'failed',
        });
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [patientId, cursor, attempt, enabled, security]);
  const value = state.phase === 'ready' ? state.value : null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="content-start"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onRestoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {security
              ? 'Changes to sharing and access'
              : 'Who has seen your records'}
          </DialogTitle>
          <DialogDescription>
            {security
              ? 'When access was given or stopped, links shared, or files moved to Trash.'
              : 'Views and downloads from the last 3 months.'}
          </DialogDescription>
        </DialogHeader>
        {!enabled || state.phase === 'loading' ? (
          <p role="status">Loading your activity…</p>
        ) : state.phase === 'denied' ? (
          <p role="alert">You don't have access to this activity.</p>
        ) : state.phase === 'failed' ? (
          <div className="space-y-3">
            <p role="alert">Couldn't load your activity.</p>
            <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        ) : (
          value && (
            <section aria-label="Activity" className="space-y-4">
              <h3
                ref={heading}
                tabIndex={-1}
                className="text-base font-semibold"
              >
                {cursor ? 'Earlier activity' : 'Recent activity'}
              </h3>
              {value.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {cursor ? 'Nothing earlier.' : 'Nothing here yet.'}
                </p>
              ) : (
                <ol className="divide-y divide-border">
                  {value.events.map((event) => {
                    const [label, Icon] = labels[event.kind];
                    return (
                      <li
                        key={event.source + event.id}
                        className="flex gap-3 py-4 first:pt-0"
                      >
                        <Icon
                          size={18}
                          className="mt-1 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-medium">{label}</p>
                          <p className="break-words text-sm text-muted-foreground">
                            {'resourceLabel' in event
                              ? event.resourceLabel
                              : (event.documentLabel ?? fallback[event.source])}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {actors[event.actor]} ·{' '}
                            <time dateTime={event.recordedAt}>
                              {formatWhen(event.recordedAt)}
                            </time>
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              <div className="flex flex-wrap gap-2">
                {cursor && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setCursor(null);
                      focusResult.current = true;
                    }}
                  >
                    Back to recent
                  </Button>
                )}
                {value.nextCursor && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setCursor(value.nextCursor);
                      focusResult.current = true;
                    }}
                  >
                    Show earlier
                  </Button>
                )}
                <Button
                  variant="ghost"
                  onClick={() => {
                    setCursor(null);
                    setAttempt((n) => n + 1);
                  }}
                >
                  Refresh
                </Button>
              </div>
            </section>
          )
        )}
      </DialogContent>
    </Dialog>
  );
}
