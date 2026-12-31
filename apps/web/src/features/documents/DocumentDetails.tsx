import { useEffect, useId, useRef, useState } from 'react';
import {
  documentDateRoles,
  documentTypes,
  isMetadataSuggestionsReadResult,
  isSaveDocumentDetails,
  isSaveDocumentDetailsResult,
  mapSuggestedType,
  maximumDocumentLabels,
  suggestedDateCandidates,
  suggestedDateRole,
} from '@fmv/contracts';
import type {
  DocumentDateRole,
  DocumentDetailField,
  DocumentDetailOrigin,
  DocumentSummary,
  DocumentType,
  SaveDocumentDetails,
} from '@fmv/contracts';
import { X } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import { formatDay, roleLabels, typeLabels } from './documentDetailsLabels';

const labelClass = 'block text-sm font-medium text-foreground';
const helpClass = 'text-sm text-muted-foreground';
const chipClass =
  'inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-input bg-card px-3 text-sm text-foreground has-[:checked]:border-primary has-[:checked]:bg-[var(--fmv-primary-soft)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring';

export function DocumentDetailsSummary({ doc }: { doc: DocumentSummary }) {
  const details = doc.details;
  const rows: [string, string][] = [];
  if (details?.type) rows.push(['Type', typeLabels[details.type]]);
  if (details?.documentDate)
    rows.push([
      roleLabels[details.documentDate.role],
      formatDay(details.documentDate.date, 'long'),
    ]);
  if (details?.provider) rows.push(['From', details.provider]);
  if (details?.labels.length) rows.push(['Labels', details.labels.join(', ')]);
  return (
    <section aria-label="Document details" className="doc-details mt-2">
      <h3 className="text-sm font-medium text-foreground">Details</h3>
      {rows.length ? (
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          {rows.map(([term, value]) => (
            <div key={term} className="contents">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="break-words text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className={`mt-1 ${helpClass}`}>
          {doc.canEdit
            ? 'No details yet. Add them to find this faster.'
            : 'No details yet.'}
        </p>
      )}
    </section>
  );
}

type Spotted = {
  type?: { value: DocumentType; page: number };
  date?: { choices: string[]; role: DocumentDateRole; page: number };
  provider?: { value: string; page: number };
  labels?: { value: string[]; page: number };
  revision: number;
};
type Draft = {
  type: DocumentType | null;
  date: string;
  role: DocumentDateRole;
  dateChoices: string[];
  provider: string;
  labels: string[];
  origins: Partial<Record<DocumentDetailField, DocumentDetailOrigin>>;
};
type SaveState = 'idle' | 'saving' | 'conflict' | 'failed' | 'invalid';

function draftFrom(doc: DocumentSummary): Draft {
  const d = doc.details;
  const origins: Draft['origins'] = {};
  // Re-saving keeps an earlier suggestion only as typed text.
  if (d?.type) origins.type = { from: 'entered' };
  if (d?.documentDate) origins.date = { from: 'entered' };
  if (d?.provider) origins.provider = { from: 'entered' };
  if (d?.labels.length) origins.labels = { from: 'entered' };
  return {
    type: d?.type ?? null,
    date: d?.documentDate?.date ?? '',
    role: d?.documentDate?.role ?? 'report',
    dateChoices: [],
    provider: d?.provider ?? '',
    labels: d?.labels ?? [],
    origins,
  };
}

async function csrf(signal: AbortSignal) {
  const response = await fetch('/api/auth/bootstrap', {
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error();
  const boot: unknown = await response.json();
  if (
    !boot ||
    typeof boot !== 'object' ||
    !('enabled' in boot) ||
    boot.enabled !== true ||
    !('csrf' in boot) ||
    typeof boot.csrf !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(boot.csrf)
  )
    throw new Error();
  return boot.csrf;
}

function spottedFrom(value: unknown): Spotted | null {
  if (!isMetadataSuggestionsReadResult(value) || !value.snapshot) return null;
  const { revision, suggestions } = value.snapshot;
  const spotted: Spotted = { revision };
  for (const s of suggestions) {
    const type = s.kind === 'type' ? mapSuggestedType(s.value) : null;
    if (type && !spotted.type) spotted.type = { value: type, page: s.page };
    if (s.kind === 'date' && !spotted.date) {
      const choices = suggestedDateCandidates(s.value).filter(
        (day) => day >= '1900-01-01' && day <= '2100-12-31',
      );
      if (choices.length)
        spotted.date = {
          choices,
          role: suggestedDateRole(s.dateRole),
          page: s.page,
        };
    }
    if (s.kind === 'provider' && !spotted.provider)
      spotted.provider = { value: s.value, page: s.page };
    if (s.kind === 'label') {
      const page = spotted.labels?.page ?? s.page;
      const current = spotted.labels?.value ?? [];
      if (
        page === s.page &&
        current.length < maximumDocumentLabels &&
        !current.some((l) => l.toLowerCase() === s.value.toLowerCase())
      )
        spotted.labels = { value: [...current, s.value], page };
    }
  }
  return spotted.type || spotted.date || spotted.provider || spotted.labels
    ? spotted
    : null;
}

export function DocumentDetailsDialog({
  patientId,
  doc,
  enabled,
  onClose,
  onSaved,
  onConflict,
  onDenied,
  restoreFocus,
}: {
  patientId: string;
  doc: DocumentSummary;
  enabled: boolean;
  onClose: () => void;
  onSaved: () => void;
  onConflict: () => void;
  onDenied: () => void;
  restoreFocus: () => void;
}) {
  const base = `/api/patients/${encodeURIComponent(patientId)}/documents/${encodeURIComponent(doc.id)}`;
  const revision = doc.details?.revision ?? 0;
  const [draft, setDraft] = useState<Draft>(() => draftFrom(doc));
  const [basis, setBasis] = useState(revision);
  const [spotted, setSpotted] = useState<Spotted | null>(null);
  const [suggestionReads, setSuggestionReads] = useState(0);
  const [labelText, setLabelText] = useState('');
  const [state, setState] = useState<SaveState>('idle');
  const attempt = useRef<{ body: string; requestId: string } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const denied = useRef(onDenied);
  denied.current = onDenied;
  const ids = {
    date: useId(),
    provider: useId(),
    label: useId(),
    labelHelp: useId(),
    status: useId(),
  };

  // After a conflict, replace the draft once the newer saved details arrive.
  if (state === 'conflict' && revision !== basis) {
    setBasis(revision);
    setDraft(draftFrom(doc));
    setLabelText('');
  }

  useEffect(() => {
    const abort = new AbortController();
    void fetch(`${base}/metadata-suggestions`, {
      signal: abort.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(async (response) => {
        if ([401, 403, 404].includes(response.status)) {
          if (!abort.signal.aborted) denied.current();
          return;
        }
        if (!response.ok) return;
        const value: unknown = await response.json();
        if (!abort.signal.aborted) setSpotted(spottedFrom(value));
      })
      .catch(() => {});
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [base, suggestionReads]);

  const edit = (field: DocumentDetailField, next: Partial<Draft>) =>
    setDraft((previous) => ({
      ...previous,
      ...next,
      origins: { ...previous.origins, [field]: { from: 'entered' } },
    }));
  const useSpotted = () => {
    if (!spotted) return;
    setDraft((previous) => {
      const next = { ...previous, origins: { ...previous.origins } };
      const origin = (page: number) => ({
        from: 'suggestion' as const,
        suggestionRevision: spotted.revision,
        page,
      });
      if (spotted.type) {
        next.type = spotted.type.value;
        next.origins.type = origin(spotted.type.page);
      }
      if (spotted.date) {
        next.role = spotted.date.role;
        next.dateChoices =
          spotted.date.choices.length > 1 ? spotted.date.choices : [];
        next.date =
          spotted.date.choices.length === 1 ? spotted.date.choices[0]! : '';
        next.origins.date = origin(spotted.date.page);
      }
      if (spotted.provider) {
        next.provider = spotted.provider.value;
        next.origins.provider = origin(spotted.provider.page);
      }
      if (spotted.labels) {
        next.labels = spotted.labels.value;
        next.origins.labels = origin(spotted.labels.page);
      }
      return next;
    });
    setState('idle');
  };
  const addLabel = () => {
    const label = labelText.trim();
    if (
      !label ||
      draft.labels.length >= maximumDocumentLabels ||
      draft.labels.some((l) => l.toLowerCase() === label.toLowerCase())
    )
      return;
    edit('labels', { labels: [...draft.labels, label] });
    setLabelText('');
  };

  const payload = (): Omit<SaveDocumentDetails, 'requestId'> => {
    const provider = draft.provider.trim();
    const input = {
      expectedRevision: basis,
      type: draft.type,
      documentDate: draft.date ? { date: draft.date, role: draft.role } : null,
      provider: provider || null,
      labels: draft.labels,
    };
    const origins: Draft['origins'] = {};
    if (input.type) origins.type = draft.origins.type ?? { from: 'entered' };
    if (input.documentDate)
      origins.date = draft.origins.date ?? { from: 'entered' };
    if (input.provider) {
      const origin = draft.origins.provider;
      origins.provider =
        origin?.from === 'suggestion' && spotted?.provider?.value !== provider
          ? { from: 'entered' }
          : (origin ?? { from: 'entered' });
    }
    if (input.labels.length)
      origins.labels = draft.origins.labels ?? { from: 'entered' };
    return { ...input, origins };
  };

  const save = async () => {
    if (state === 'saving' || !enabled) return;
    const input = payload();
    const body = JSON.stringify(input);
    const requestId =
      attempt.current?.body === body
        ? attempt.current.requestId
        : crypto.randomUUID();
    const full = { requestId, ...input };
    if (!isSaveDocumentDetails(full) || draft.dateChoices.length > 1) {
      setState('invalid');
      return;
    }
    attempt.current = { body, requestId };
    const abort = new AbortController();
    controller.current = abort;
    setState('saving');
    try {
      const token = await csrf(abort.signal);
      const response = await fetch(`${base}/details`, {
        method: 'PUT',
        signal: abort.signal,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
        body: JSON.stringify(full),
      });
      if ([401, 403, 404].includes(response.status)) {
        denied.current();
        return;
      }
      if (response.status === 409) {
        attempt.current = null;
        setDraft((previous) => {
          const origins: Draft['origins'] = {};
          for (const field of Object.keys(
            previous.origins,
          ) as DocumentDetailField[])
            origins[field] = { from: 'entered' };
          return { ...previous, origins };
        });
        setSuggestionReads((reads) => reads + 1);
        setState('conflict');
        onConflict();
        return;
      }
      if (response.status === 400) {
        setState('invalid');
        return;
      }
      if (!response.ok) throw new Error();
      if (!isSaveDocumentDetailsResult(await response.json()))
        throw new Error();
      onSaved();
    } catch {
      if (!abort.signal.aborted) setState('failed');
    }
  };

  const ambiguous = draft.dateChoices.length > 1;
  const saving = state === 'saving';
  const spottedParts = spotted
    ? [
        spotted.type && typeLabels[spotted.type.value],
        spotted.date &&
          (spotted.date.choices.length === 1
            ? formatDay(spotted.date.choices[0]!, 'long')
            : 'a date to check'),
        spotted.provider?.value,
        spotted.labels?.value.join(', '),
      ].filter(Boolean)
    : [];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        className="doc-details-dialog"
        closeDisabled={saving}
        aria-describedby={ids.status}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Edit details</DialogTitle>
          <DialogDescription>{doc.title}</DialogDescription>
        </DialogHeader>
        {spotted && (
          <div className="grid gap-2 rounded-xl border border-border bg-muted p-3">
            <p className="text-sm text-foreground">
              We spotted: {spottedParts.join(' · ')}
            </p>
            <p className={helpClass}>
              Found in the saved text. Check them against the original.
            </p>
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={saving}
                onClick={useSpotted}
              >
                Use these
              </Button>
            </div>
          </div>
        )}
        <form
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset className="grid gap-2" disabled={saving}>
            <legend className={labelClass}>Type</legend>
            <div className="flex flex-wrap gap-2">
              {[...documentTypes, null].map((type) => (
                <label key={type ?? 'none'} className={chipClass}>
                  <input
                    type="radio"
                    name="document-type"
                    className="sr-only"
                    checked={draft.type === type}
                    onChange={() => edit('type', { type })}
                  />
                  {type ? typeLabels[type] : 'Not set'}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-2">
            <label htmlFor={ids.date} className={labelClass}>
              Date on the document
            </label>
            {ambiguous ? (
              <div
                role="group"
                aria-label="Which date is it?"
                className="grid gap-2"
              >
                <p className="text-sm text-foreground">
                  Is this{' '}
                  {draft.dateChoices.map((d) => formatDay(d)).join(' or ')}?
                </p>
                <div className="flex flex-wrap gap-2">
                  {draft.dateChoices.map((choice) => (
                    <Button
                      key={choice}
                      type="button"
                      variant="secondary"
                      disabled={saving}
                      onClick={() =>
                        setDraft((previous) => ({
                          ...previous,
                          date: choice,
                          dateChoices: [],
                        }))
                      }
                    >
                      {formatDay(choice, 'long')}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <Input
                id={ids.date}
                type="date"
                min="1900-01-01"
                max="2100-12-31"
                value={draft.date}
                disabled={saving}
                onChange={(event) =>
                  edit('date', { date: event.target.value, dateChoices: [] })
                }
              />
            )}
            {draft.date && !ambiguous && (
              <fieldset className="grid gap-2" disabled={saving}>
                <legend className="text-sm text-muted-foreground">
                  What is this date?
                </legend>
                <div className="flex flex-wrap gap-2">
                  {documentDateRoles.map((role) => (
                    <label key={role} className={chipClass}>
                      <input
                        type="radio"
                        name="date-role"
                        className="sr-only"
                        checked={draft.role === role}
                        onChange={() => edit('date', { role })}
                      />
                      {role === 'other' ? 'Other date' : roleLabels[role]}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {draft.date && !ambiguous && (
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => edit('date', { date: '' })}
                >
                  Remove date
                </Button>
              </div>
            )}
          </div>
          <div className="grid gap-2">
            <label htmlFor={ids.provider} className={labelClass}>
              From (clinic, lab or doctor)
            </label>
            <Input
              id={ids.provider}
              value={draft.provider}
              maxLength={120}
              disabled={saving}
              onChange={(event) =>
                edit('provider', { provider: event.target.value })
              }
            />
          </div>
          <div className="grid gap-2">
            <label htmlFor={ids.label} className={labelClass}>
              Labels
            </label>
            {draft.labels.length > 0 && (
              <ul className="flex flex-wrap gap-2" aria-label="Labels added">
                {draft.labels.map((label) => (
                  <li
                    key={label}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted pl-3 text-sm"
                  >
                    <span className="break-all">{label}</span>
                    <button
                      type="button"
                      className="inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      aria-label={`Remove label ${label}`}
                      disabled={saving}
                      onClick={() =>
                        edit('labels', {
                          labels: draft.labels.filter((l) => l !== label),
                        })
                      }
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Input
                id={ids.label}
                value={labelText}
                maxLength={40}
                aria-describedby={ids.labelHelp}
                disabled={
                  saving || draft.labels.length >= maximumDocumentLabels
                }
                onChange={(event) => setLabelText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    addLabel();
                  }
                }}
              />
              <Button
                type="button"
                variant="secondary"
                disabled={
                  saving ||
                  !labelText.trim() ||
                  draft.labels.length >= maximumDocumentLabels
                }
                onClick={addLabel}
              >
                Add
              </Button>
            </div>
            <p id={ids.labelHelp} className={helpClass}>
              Up to {maximumDocumentLabels} short labels.
            </p>
          </div>
          <div id={ids.status} role="status" aria-live="polite">
            {state === 'conflict' && (
              <p className="text-sm text-foreground">
                This was updated somewhere else. We've loaded the latest. Check
                and save again.
              </p>
            )}
            {state === 'invalid' && (
              <p className="text-sm text-destructive">
                {ambiguous
                  ? 'Choose which date it is.'
                  : 'Check the details and try again.'}
              </p>
            )}
            {state === 'failed' && (
              <p className="text-sm text-destructive">
                Couldn't save. Try again.
              </p>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !enabled}>
              {saving
                ? 'Saving…'
                : state === 'failed'
                  ? 'Retry'
                  : 'Save details'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
