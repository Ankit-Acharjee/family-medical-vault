import { AccessActivityEntry } from '../activity/AccessActivityEntry';
import { ReauthCancelledError, reauthFetch } from '../../lib/reauth';
import { ActivationIssuerEntry } from '../activation/ActivationIssuerEntry';
import { EmergencyProfileEntry } from '../emergency/EmergencyProfileEntry';
import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, UserRound } from 'lucide-react';
import { permissionActions } from '@fmv/contracts';
import type {
  AccessLinkResult,
  AccessProposal,
  FamilyAccessResult,
  PermissionAction,
  PermissionScope,
} from '@fmv/contracts';
import { Button } from '../../components/ui/button';
import { usePatientContext } from '../patients';
import {
  captureIncomingLink,
  clearIncomingLink,
  getIncomingLink,
} from './incoming-link';
import {
  accessLasts,
  actionLabels,
  actionList,
  checkCode,
  linkExpiry,
  linkLifetimes,
  scopeText,
} from './labels';

const patientPath = (id: string) =>
  `/api/patients/${encodeURIComponent(id)}/access`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern = /^[A-Za-z0-9_-]{20,256}$/;
type Inspection = {
  kind: 'invitation' | 'request';
  actions: PermissionAction[];
  scope: PermissionScope;
  scopeName: string | null;
  expiresAt: string;
  requesterName: string | null;
  requesterPersonId: string | null;
  token: string;
};
type Option = { id: string; name: string };
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
class RequestError extends Error {
  constructor(readonly status: number) {
    super('Access request failed');
  }
}
async function call(path: string, init: RequestInit = {}) {
  const result = await reauthFetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
  });
  if (!result.ok) throw new RequestError(result.status);
  return result;
}
function errorText(e: unknown) {
  if (e instanceof ReauthCancelledError) return 'Nothing was changed.';
  return e instanceof RequestError && [401, 403, 404].includes(e.status)
    ? 'This action is unavailable for your current access.'
    : 'The request could not be completed. Please try again.';
}
function validScope(value: unknown): value is PermissionScope {
  return (
    record(value) &&
    (value.kind === 'patient' ||
      (value.kind === 'category' &&
        typeof value.categoryId === 'string' &&
        uuid.test(value.categoryId)) ||
      (value.kind === 'document' &&
        typeof value.documentId === 'string' &&
        uuid.test(value.documentId)))
  );
}
function actions(value: unknown): value is PermissionAction[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (a: unknown) =>
        typeof a === 'string' &&
        permissionActions.includes(a as PermissionAction),
    )
  );
}
const optionalName = (v: unknown) =>
  v === undefined || v === null || typeof v === 'string';
const nameOf = (v: unknown) => (typeof v === 'string' && v ? v : null);
const personOf = (v: unknown) =>
  typeof v === 'string' && uuid.test(v) ? v : null;
function validOptions(value: unknown, key: string, label: string) {
  if (!record(value) || !Array.isArray(value[key])) return null;
  const options: Option[] = [];
  for (const row of value[key] as unknown[]) {
    if (!record(row) || typeof row.id !== 'string' || !uuid.test(row.id))
      return null;
    const name = row[label];
    if (typeof name !== 'string' || !name.trim()) return null;
    options.push({ id: row.id, name });
  }
  return options;
}
export function validList(value: unknown): value is FamilyAccessResult {
  const common = (v: unknown): v is Record<string, unknown> =>
    record(v) &&
    typeof v.id === 'string' &&
    !!v.id &&
    actions(v.actions) &&
    validScope(v.scope) &&
    optionalName(v.scopeName);
  return (
    record(value) &&
    Array.isArray(value.grants) &&
    Array.isArray(value.invitations) &&
    value.grants.every(
      (v: unknown) =>
        common(v) &&
        (v.expiresAt === null || typeof v.expiresAt === 'string') &&
        (v.revokedAt === null || typeof v.revokedAt === 'string'),
    ) &&
    value.invitations.every(
      (v: unknown) =>
        common(v) &&
        typeof v.expiresAt === 'string' &&
        ['pending', 'claimed', 'accepted', 'revoked'].includes(
          String(v.state),
        ) &&
        (v.recipientName === null || typeof v.recipientName === 'string'),
    )
  );
}
const invitationStatus = {
  pending: 'Waiting to be opened',
  claimed: 'Ready for your approval',
  accepted: 'Added',
  revoked: 'Cancelled',
} as const;
function CheckIdentity({ personId }: { personId: string | null }) {
  if (!personId)
    return (
      <p className="muted-copy">
        We can't show a check code for this person yet.
      </p>
    );
  return (
    <details className="access-check">
      <summary>Check it's really them</summary>
      <p>
        Their check code is{' '}
        <strong className="access-check__code">{checkCode(personId)}</strong>.
        Ask them to read out the code on their screen. If it doesn't match,
        don't approve.
      </p>
    </details>
  );
}
function OwnCheckCode({ personId }: { personId: string | null }) {
  if (!personId) return null;
  return (
    <p className="muted-copy">
      Your check code is{' '}
      <strong className="access-check__code">{checkCode(personId)}</strong>. If
      they ask, read it to them so they know it's really you.
    </p>
  );
}
export function FamilyAccessPanel() {
  const { selectedPatient } = usePatientContext();
  return (
    <div className="stack stack--loose">
      <div className="tool-row">
        <AccessActivityEntry />
        <EmergencyProfileEntry />
        <ActivationIssuerEntry />
      </div>
      <FamilyAccessContent key={selectedPatient?.id ?? 'no-patient'} />
    </div>
  );
}

function FamilyAccessContent() {
  const { selectedPatient, patients } = usePatientContext();
  const patientId = selectedPatient?.id ?? null;
  const ownPersonId = patients.find((p) => p.relationship === 'self')?.id;
  const selfId = ownPersonId && uuid.test(ownPersonId) ? ownPersonId : null;
  const canManage = !!selectedPatient?.capabilities.some(
    (c) => c.action === 'manage',
  );
  const [initialLink] = useState(getIncomingLink);
  const [inviteCode, setInviteCode] = useState(() =>
    initialLink?.kind === 'invite' ? initialLink.token : '',
  );
  const [requestCode, setRequestCode] = useState(() =>
    initialLink?.kind === 'request' ? initialLink.token : '',
  );
  const [list, setList] = useState<{
    id: string;
    value: FamilyAccessResult;
  } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [chosen, setChosen] = useState<PermissionAction[]>([]);
  const [kind, setKind] = useState<'patient' | 'category' | 'document'>(
    'patient',
  );
  const [scopeId, setScopeId] = useState('');
  const [lifetime, setLifetime] = useState(168);
  const [categories, setCategories] = useState<Option[] | null>(null);
  const [documents, setDocuments] = useState<Option[] | null>(null);
  const [optionsError, setOptionsError] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [link, setLink] = useState<{
    kind: 'invite' | 'request';
    value: AccessLinkResult;
  } | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(patientId);
  active.current = patientId;
  const action = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const prior = useRef(patientId);
  useEffect(() => {
    clearIncomingLink();
    const receive = () => {
      const incoming = captureIncomingLink() ?? getIncomingLink();
      if (!incoming) return;
      setInspection(null);
      setInviteCode(incoming.kind === 'invite' ? incoming.token : '');
      setRequestCode(incoming.kind === 'request' ? incoming.token : '');
      clearIncomingLink();
    };
    window.addEventListener('hashchange', receive);
    return () => window.removeEventListener('hashchange', receive);
  }, []);
  useEffect(() => {
    if (prior.current !== patientId) {
      prior.current = patientId;
      action.current?.abort();
      submitting.current = false;
      setBusy(false);
      setLink(null);
      setStatus('');
      setError('');
      setInviteCode('');
      setRequestCode('');
    }
    setList(null);
    setLoadError('');
    if (!patientId || !canManage) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    void call(patientPath(patientId), { signal: controller.signal })
      .then((r) => r.json() as Promise<unknown>)
      .then((value) => {
        if (!validList(value)) throw new Error();
        if (!controller.signal.aborted && active.current === patientId)
          setList({ id: patientId, value });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted && active.current === patientId)
          setLoadError(errorText(e));
      })
      .finally(() => {
        if (!controller.signal.aborted && active.current === patientId)
          setLoading(false);
      });
    return () => controller.abort();
  }, [patientId, canManage, revision]);
  useEffect(() => {
    if (kind === 'patient') return;
    const controller = new AbortController();
    const path =
      kind === 'category'
        ? '/api/categories'
        : patientId
          ? `/api/patients/${encodeURIComponent(patientId)}/documents`
          : null;
    if (!path) return;
    setOptionsError(false);
    void call(path, { signal: controller.signal })
      .then((r) => r.json() as Promise<unknown>)
      .then((value) => {
        const options =
          kind === 'category'
            ? validOptions(value, 'categories', 'name')
            : validOptions(value, 'documents', 'title');
        if (!options) throw new Error();
        if (controller.signal.aborted) return;
        if (kind === 'category') setCategories(options);
        else setDocuments(options);
      })
      .catch(() => {
        if (!controller.signal.aborted) setOptionsError(true);
      });
    return () => controller.abort();
  }, [kind, patientId]);
  useEffect(
    () => () => {
      action.current?.abort();
    },
    [],
  );
  async function post(
    path: string,
    body: unknown,
    done: (value: unknown) => void,
  ) {
    if (submitting.current) return;
    submitting.current = true;
    const context = patientId;
    const controller = new AbortController();
    action.current?.abort();
    action.current = controller;
    setBusy(true);
    setError('');
    setStatus('');
    setLink(null);
    try {
      const bootstrap: unknown = await (
        await call('/api/auth/bootstrap', { signal: controller.signal })
      ).json();
      if (
        !record(bootstrap) ||
        bootstrap.enabled !== true ||
        typeof bootstrap.csrf !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(bootstrap.csrf)
      )
        throw new Error();
      if (controller.signal.aborted || active.current !== context) return;
      const response = await call(path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': bootstrap.csrf,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const value: unknown = await response.json();
      if (!controller.signal.aborted && active.current === context) done(value);
    } catch (e) {
      if (!controller.signal.aborted && active.current === context)
        setError(errorText(e));
    } finally {
      if (!controller.signal.aborted && active.current === context) {
        submitting.current = false;
        setBusy(false);
      }
    }
  }
  const options = kind === 'category' ? categories : documents;
  const chosenName =
    kind === 'patient'
      ? null
      : (options?.find((o) => o.id === scopeId)?.name ?? null);
  function proposal(): AccessProposal | null {
    if (!chosen.length || (kind !== 'patient' && !uuid.test(scopeId))) {
      setError(
        kind === 'patient' || chosen.length === 0
          ? 'Choose at least one thing they can do.'
          : `Choose which ${kind === 'category' ? 'category' : 'document'} they can see.`,
      );
      return null;
    }
    const scope: PermissionScope =
      kind === 'patient'
        ? { kind }
        : kind === 'category'
          ? { kind, categoryId: scopeId }
          : { kind, documentId: scopeId };
    return { actions: chosen, scope, expiresInHours: lifetime };
  }
  function createLink(type: 'invite' | 'request') {
    const input = proposal();
    if (!input || (type === 'invite' && (!patientId || !canManage))) return;
    const path =
      type === 'invite'
        ? `${patientPath(patientId!)}/invitations`
        : '/api/access/requests';
    void post(path, input, (value) => {
      if (
        !record(value) ||
        typeof value.id !== 'string' ||
        typeof value.token !== 'string' ||
        !tokenPattern.test(value.token) ||
        typeof value.expiresAt !== 'string'
      )
        throw new Error();
      setLink({ kind: type, value: value as AccessLinkResult });
      setRevision((n) => n + 1);
    });
  }
  function inspect(code: string, expected: 'invitation' | 'request') {
    setInspection(null);
    void post('/api/access/inspect', { token: code }, (value) => {
      if (
        !record(value) ||
        value.kind !== expected ||
        !actions(value.actions) ||
        !validScope(value.scope) ||
        !optionalName(value.scopeName) ||
        typeof value.expiresAt !== 'string' ||
        Number.isNaN(Date.parse(value.expiresAt)) ||
        (value.requesterName !== null &&
          typeof value.requesterName !== 'string') ||
        (value.requesterPersonId !== null &&
          (typeof value.requesterPersonId !== 'string' ||
            !uuid.test(value.requesterPersonId)))
      )
        throw new Error();
      setInspection({
        kind: expected,
        actions: value.actions,
        scope: value.scope,
        scopeName: nameOf(value.scopeName),
        expiresAt: value.expiresAt,
        requesterName: value.requesterName,
        requesterPersonId: value.requesterPersonId,
        token: code,
      });
    });
  }
  const refresh = () => setRevision((n) => n + 1);
  const linkUrl = link
    ? `${window.location.origin}${window.location.pathname}#family-access?${link.kind}=${encodeURIComponent(link.value.token)}`
    : '';
  return (
    <section aria-label="Family access" className="stack stack--loose">
      <div className="stack">
        <p className="page-toolbar__context">
          <UserRound size={18} aria-hidden="true" />
          {selectedPatient
            ? `Patient: ${selectedPatient.displayName}`
            : 'Select a patient to manage their access.'}
        </p>
        <p className="inline-note" data-tone="info">
          <ShieldCheck size={18} aria-hidden="true" className="text-primary" />
          Opening a link does not give anyone access. The patient or someone who
          manages their access has to approve it first.
        </p>
        {!selectedPatient && requestCode && (
          <p className="inline-note" data-tone="warning">
            Select the patient, then reopen the original request link to review
            it.
          </p>
        )}
      </div>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <div className="panel content-start">
          <div className="field">
            <label htmlFor="invite-code">Invitation code</label>
            <input
              id="invite-code"
              value={inviteCode}
              onChange={(e) => {
                setInviteCode(e.target.value);
                setInspection(null);
              }}
              autoComplete="off"
            />
          </div>
          <div className="action-row">
            <Button
              variant="outline"
              disabled={busy || !tokenPattern.test(inviteCode)}
              onClick={() => inspect(inviteCode, 'invitation')}
            >
              Review invitation
            </Button>
            <Button
              disabled={
                busy ||
                inspection?.kind !== 'invitation' ||
                inspection.token !== inviteCode
              }
              onClick={() =>
                void post(
                  '/api/access/claim',
                  { token: inviteCode },
                  (value) => {
                    if (
                      !record(value) ||
                      typeof value.id !== 'string' ||
                      value.state !== 'claimed'
                    )
                      throw new Error();
                    setInviteCode('');
                    setInspection(null);
                    setStatus(
                      'Invitation accepted. You will have access once they approve it.',
                    );
                  },
                )
              }
            >
              Accept invitation
            </Button>
          </div>
        </div>
        {canManage && patientId && (
          <div className="panel content-start">
            <div className="field">
              <label htmlFor="request-code">Caregiver request code</label>
              <input
                id="request-code"
                value={requestCode}
                onChange={(e) => {
                  setRequestCode(e.target.value);
                  setInspection(null);
                }}
                autoComplete="off"
              />
            </div>
            <div className="action-row">
              <Button
                variant="outline"
                disabled={busy || !tokenPattern.test(requestCode)}
                onClick={() => inspect(requestCode, 'request')}
              >
                Review request
              </Button>
              <Button
                disabled={
                  busy ||
                  inspection?.kind !== 'request' ||
                  inspection.token !== requestCode ||
                  !inspection.requesterPersonId
                }
                onClick={() =>
                  void post(
                    `${patientPath(patientId)}/requests/approve`,
                    { token: requestCode },
                    () => {
                      setRequestCode('');
                      setInspection(null);
                      setStatus('Request approved.');
                      refresh();
                    },
                  )
                }
              >
                Approve request
              </Button>
            </div>
          </div>
        )}
      </div>
      {inspection && (
        <div
          className="inline-note inline-note--stack"
          data-tone="info"
          aria-label="Link details"
        >
          <p className="text-foreground">
            <strong>{inspection.requesterName ?? 'Someone'}</strong>{' '}
            {inspection.kind === 'request'
              ? 'wants to:'
              : 'is inviting you to:'}{' '}
            {actionList(inspection.actions)}. Covers:{' '}
            {scopeText(inspection.scope, inspection.scopeName)}. Access lasts
            until it is removed.
          </p>
          <p>{linkExpiry(inspection.expiresAt)}.</p>
          <CheckIdentity personId={inspection.requesterPersonId} />
          {inspection.kind === 'invitation' && (
            <OwnCheckCode personId={selfId} />
          )}
          <p>
            Names are not proof of identity. Compare check codes with them in
            person or on a call before going ahead.
          </p>
        </div>
      )}
      <fieldset disabled={busy} className="form-fieldset">
        <legend>What can they do?</legend>
        <div className="check-group">
          {permissionActions.map((a) => (
            <label key={a} className="check-chip">
              <input
                type="checkbox"
                checked={chosen.includes(a)}
                onChange={(e) =>
                  setChosen((old) =>
                    e.target.checked ? [...old, a] : old.filter((v) => v !== a),
                  )
                }
              />
              {actionLabels[a]}
            </label>
          ))}
        </div>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="field">
            <label htmlFor="access-scope">What can they see?</label>
            <select
              id="access-scope"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as typeof kind);
                setScopeId('');
              }}
            >
              <option value="patient">Everything</option>
              <option value="category">A category</option>
              {canManage && patientId && (
                <option value="document">One document</option>
              )}
            </select>
          </div>
          {kind !== 'patient' && (
            <div className="field">
              <label htmlFor="scope-choice">
                {kind === 'category' ? 'Category' : 'Document'}
              </label>
              <select
                id="scope-choice"
                value={scopeId}
                onChange={(e) => setScopeId(e.target.value)}
              >
                <option value="">
                  {options
                    ? options.length
                      ? 'Choose one'
                      : 'Nothing to choose yet'
                    : 'Loading…'}
                </option>
                {options?.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              {optionsError && (
                <p className="muted-copy" role="alert">
                  We couldn't load the list. Choose another option and try
                  again.
                </p>
              )}
            </div>
          )}
          <div className="field">
            <label htmlFor="link-lifetime">Link works for</label>
            <select
              id="link-lifetime"
              value={lifetime}
              onChange={(e) => setLifetime(Number(e.target.value))}
            >
              {linkLifetimes.map((l) => (
                <option key={l.hours} value={l.hours}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="muted-copy">
          {chosen.length
            ? `They can: ${actionList(chosen)}.`
            : 'Nothing chosen yet.'}{' '}
          Covers:{' '}
          {kind === 'patient'
            ? 'Everything'
            : chosenName
              ? scopeText(
                  kind === 'category'
                    ? { kind, categoryId: scopeId }
                    : { kind, documentId: scopeId },
                  chosenName,
                )
              : `choose a ${kind}`}
          . Access itself lasts until you remove it.
        </p>
        <div className="action-row">
          <Button
            variant={canManage && patientId ? 'outline' : 'default'}
            disabled={kind === 'document'}
            onClick={() => createLink('request')}
          >
            Create caregiver request
          </Button>
          {canManage && patientId && (
            <Button onClick={() => createLink('invite')}>
              Create invitation
            </Button>
          )}
        </div>
        {kind === 'document' && (
          <p className="muted-copy">
            Caregiver requests can cover everything or a category.
          </p>
        )}
      </fieldset>
      {link && (
        <div className="panel">
          <p className="muted-copy">
            {linkExpiry(link.value.expiresAt)}. Share it only with the person
            it's meant for.
          </p>
          <OwnCheckCode personId={selfId} />
          <div className="field">
            <label htmlFor="access-link">
              {link.kind === 'invite' ? 'Invitation link' : 'Request link'}
            </label>
            <div className="field-row">
              <input id="access-link" readOnly value={linkUrl} />
              <Button
                onClick={() => {
                  void navigator.clipboard
                    .writeText(linkUrl)
                    .then(() => setStatus('Link copied.'))
                    .catch(() => setError('Copy the link from the field.'));
                }}
              >
                Copy link
              </Button>
            </div>
          </div>
        </div>
      )}
      {status && (
        <p role="status" className="inline-note" data-tone="success">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="inline-note" data-tone="error">
          {error}
        </p>
      )}
      {canManage && patientId && (
        <div className="stack">
          <h2 className="section-title">Who can see these records</h2>
          {loading && (
            <p role="status" className="status-line">
              Loading access…
            </p>
          )}
          {loadError && (
            <div role="alert" className="inline-note" data-tone="error">
              <p>{loadError}</p>
              <Button onClick={refresh}>Try again</Button>
            </div>
          )}
          {list?.id === patientId && (
            <>
              <h3 className="subsection-title">Invitations</h3>
              {list.value.invitations.length ? (
                <ul className="item-list">
                  {list.value.invitations.map((invitation) => {
                    const personId = personOf(invitation.recipientPersonId);
                    return (
                      <li key={invitation.id} className="item-row">
                        <div className="item-row__body">
                          <p className="item-row__title">
                            {invitation.recipientName ?? 'Not opened yet'}
                          </p>
                          <p className="item-row__meta">
                            {invitationStatus[invitation.state]} ·{' '}
                            {actionList(invitation.actions)} ·{' '}
                            {scopeText(
                              invitation.scope,
                              nameOf(invitation.scopeName),
                            )}
                          </p>
                          {(invitation.state === 'pending' ||
                            invitation.state === 'claimed') && (
                            <p className="item-row__meta">
                              {linkExpiry(invitation.expiresAt)}
                            </p>
                          )}
                          {invitation.state === 'claimed' && (
                            <CheckIdentity personId={personId} />
                          )}
                        </div>
                        <div className="item-row__actions">
                          {invitation.state === 'claimed' && (
                            <Button
                              variant="outline"
                              disabled={busy || !personId}
                              onClick={() =>
                                void post(
                                  `${patientPath(patientId)}/invitations/${encodeURIComponent(invitation.id)}/approve`,
                                  {},
                                  () => {
                                    setStatus('Invitation approved.');
                                    refresh();
                                  },
                                )
                              }
                            >
                              Approve invitation
                            </Button>
                          )}
                          {(invitation.state === 'pending' ||
                            invitation.state === 'claimed') && (
                            <Button
                              variant="outline"
                              className="border-destructive text-destructive hover:bg-destructive/10"
                              disabled={busy}
                              onClick={() =>
                                void post(
                                  `${patientPath(patientId)}/invitations/${encodeURIComponent(invitation.id)}/revoke`,
                                  {},
                                  () => {
                                    setStatus('Invitation cancelled.');
                                    refresh();
                                  },
                                )
                              }
                            >
                              Cancel invitation
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="empty-inline">No invitations.</p>
              )}
              <h3 className="subsection-title">People with access</h3>
              {list.value.grants.length ? (
                <ul className="item-list">
                  {list.value.grants.map((grant) => {
                    const name =
                      typeof grant.recipientName === 'string'
                        ? grant.recipientName
                        : 'Unnamed person';
                    const ended =
                      !!grant.expiresAt &&
                      Date.parse(grant.expiresAt) <= Date.now();
                    return (
                      <li key={grant.id} className="item-row">
                        <div className="item-row__body">
                          <p className="item-row__title">{name}</p>
                          <p className="item-row__meta">
                            {actionList(grant.actions)} ·{' '}
                            {scopeText(grant.scope, nameOf(grant.scopeName))}
                          </p>
                          <p className="item-row__meta">
                            {grant.revokedAt
                              ? 'Removed'
                              : ended
                                ? 'Access ended'
                                : accessLasts(grant.expiresAt)}
                          </p>
                          {!grant.revokedAt && (
                            <CheckIdentity
                              personId={personOf(grant.recipientPersonId)}
                            />
                          )}
                        </div>
                        <div className="item-row__actions">
                          {!grant.revokedAt &&
                            (confirmRemove === grant.id ? (
                              <>
                                <p className="muted-copy w-full">
                                  Remove access for {name}? They lose access
                                  straight away.
                                </p>
                                <Button
                                  variant="outline"
                                  className="border-destructive text-destructive hover:bg-destructive/10"
                                  disabled={busy}
                                  onClick={() =>
                                    void post(
                                      `${patientPath(patientId)}/grants/${encodeURIComponent(grant.id)}/revoke`,
                                      {},
                                      () => {
                                        setConfirmRemove(null);
                                        setStatus('Access removed.');
                                        refresh();
                                      },
                                    )
                                  }
                                >
                                  Yes, remove access
                                </Button>
                                <Button
                                  variant="ghost"
                                  disabled={busy}
                                  onClick={() => setConfirmRemove(null)}
                                >
                                  Keep access
                                </Button>
                              </>
                            ) : (
                              <Button
                                variant="outline"
                                className="border-destructive text-destructive hover:bg-destructive/10"
                                disabled={busy}
                                onClick={() => setConfirmRemove(grant.id)}
                              >
                                Remove access
                              </Button>
                            ))}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="empty-inline">No one else has access yet.</p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
