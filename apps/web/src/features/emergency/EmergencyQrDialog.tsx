import { useEffect, useId, useRef, useState } from 'react';
import {
  emergencyQrFields,
  isCreateEmergencyQr,
  isCreateEmergencyQrResult,
  isEmergencyQrList,
  isEmergencyQrPreview,
  isEmergencyQrPreviewInput,
} from '@fmv/contracts';
import type {
  EmergencyProfileFields,
  EmergencyQrField,
  EmergencyQrPreview,
  EmergencyQrSummary,
} from '@fmv/contracts';
import { sharingJson as postJson } from '../sharing/api';
import {
  manualJson,
  ManualApiError as EmergencyQrApiError,
} from '../manual-readings/api';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';

const fieldLabels: Record<EmergencyQrField, string> = {
  contactName: 'Emergency contact name',
  contactRelationship: 'Relationship',
  contactPhone: 'Contact phone',
};

type SavedProfile = { revision: number; fields: EmergencyProfileFields };
type QrModules = { size: number; dark: string };

function sameFields(
  a: readonly EmergencyQrField[],
  b: readonly EmergencyQrField[],
) {
  return (
    a.length === b.length &&
    [...a].sort().every((field, index) => field === [...b].sort()[index])
  );
}

function toLocalInput(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDate(value: string) {
  return new Date(value).toLocaleString();
}

export function EmergencyQrDialog({
  patientId,
  profile,
  enabled,
  onClose,
  onRestoreFocus,
}: {
  patientId: string;
  profile: SavedProfile;
  enabled: boolean;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const id = useId();
  const base = `/api/patients/${encodeURIComponent(patientId)}/emergency-profile/shares`;
  const [publications, setPublications] = useState<EmergencyQrSummary[]>([]);
  const [limited, setLimited] = useState(false);
  const [loadState, setLoadState] = useState<
    'loading' | 'ready' | 'failed' | 'denied'
  >('loading');
  const [fields, setFields] = useState<EmergencyQrField[]>([]);
  const [expiresInput, setExpiresInput] = useState(() => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return toLocalInput(tomorrow);
  });
  const [preview, setPreview] = useState<EmergencyQrPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const issued = useRef<{ id: string; expiresAt: string } | null>(null);
  const [qrModules, setQrModules] = useState<QrModules | null>(null);
  const [qrError, setQrError] = useState('');
  const [qrAttempt, setQrAttempt] = useState(0);
  const listVersion = useRef(0);
  const listController = useRef<AbortController | null>(null);
  const [uncertainCreate, setUncertainCreate] = useState(false);
  const controllers = useRef(new Set<AbortController>());
  const actionBusy = useRef(false);
  const requestTimers = useRef(new Map<AbortController, number>());
  const timedOut = useRef(new WeakSet<AbortController>());
  const createOperation = useRef<{
    sourceRevision: number;
    fields: EmergencyQrField[];
    expiresAt: string;
    requestId: string;
    previewSha256: string;
    confirmed: true;
  } | null>(null);
  const maxDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  function newController() {
    const controller = new AbortController();
    controllers.current.add(controller);
    const timer = window.setTimeout(() => {
      timedOut.current.add(controller);
      controller.abort();
    }, 15000);
    requestTimers.current.set(controller, timer);
    controller.signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        requestTimers.current.delete(controller);
      },
      { once: true },
    );
    return controller;
  }

  function finishController(controller: AbortController) {
    const timer = requestTimers.current.get(controller);
    if (timer !== undefined) window.clearTimeout(timer);
    requestTimers.current.delete(controller);
    return controllers.current.delete(controller);
  }
  function shouldReport(controller: AbortController) {
    return (
      controllers.current.has(controller) &&
      (!controller.signal.aborted || timedOut.current.has(controller))
    );
  }
  function invalidateList() {
    ++listVersion.current;
    const previous = listController.current;
    listController.current = null;
    if (previous) {
      previous.abort();
      finishController(previous);
    }
  }
  function deny() {
    ++listVersion.current;
    for (const controller of controllers.current) controller.abort();
    controllers.current.clear();
    actionBusy.current = false;
    setBusy(false);
    issued.current = null;
    setLoadState('denied');
    setPublications([]);
    setLimited(false);
    setFields([]);
    setPreview(null);
    setConfirmed(false);
    setToken(null);
    setQrModules(null);
    createOperation.current = null;
    setUncertainCreate(false);
    setError(
      'This emergency sharing control is unavailable for your current access.',
    );
  }

  async function loadPublications(controller: AbortController) {
    invalidateList();
    listController.current = controller;
    const signal = controller.signal;
    const version = ++listVersion.current;
    const value = await manualJson(base, signal);
    if (!isEmergencyQrList(value) || value.patientId !== patientId)
      throw new Error('Invalid emergency share list');
    signal.throwIfAborted();
    if (version !== listVersion.current) return;
    if (
      issued.current &&
      !value.publications.some(
        (item) => item.id === issued.current?.id && item.state === 'active',
      )
    ) {
      issued.current = null;
      setToken(null);
      setQrModules(null);
      setNotice(
        'This emergency link is no longer active. Create a new preview to publish another.',
      );
    }
    setPublications(value.publications);
    setLimited(value.limited);
    setLoadState('ready');
  }

  useEffect(() => {
    if (!enabled) {
      ++listVersion.current;
      for (const controller of controllers.current) controller.abort();
      controllers.current.clear();
      actionBusy.current = false;
      setBusy(false);
      setConfirmed(false);
      setLoadState('loading');
      setUncertainCreate(!!createOperation.current);
      return;
    }
    const controller = newController();
    const pending = controllers.current;
    setLoadState('loading');
    setError('');
    void loadPublications(controller)
      .catch((failure: unknown) => {
        if (!shouldReport(controller)) return;
        if (
          failure instanceof EmergencyQrApiError &&
          [401, 403, 404].includes(failure.status)
        ) {
          deny();
        } else {
          setLoadState('failed');
          setError(
            'Emergency publications could not be loaded. Please try again.',
          );
        }
      })
      .finally(() => finishController(controller));
    return () => {
      controller.abort();
      pending.delete(controller);
    };
    // This panel is keyed by patient ID. Same-patient access revalidation keeps its draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, patientId]);

  useEffect(() => {
    const pending = controllers.current,
      timers = requestTimers.current;
    return () => {
      for (const controller of pending) controller.abort();
      pending.clear();
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
      createOperation.current = null;
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setQrModules(null);
      setQrError('');
      return;
    }
    let active = true;
    const expiry = issued.current?.expiresAt;
    const timer = expiry
      ? window.setTimeout(
          () => {
            issued.current = null;
            setToken(null);
            setQrModules(null);
            setNotice('This emergency link has expired.');
          },
          Math.max(0, Date.parse(expiry) - Date.now()),
        )
      : undefined;
    setQrModules(null);
    setQrError('');
    const publicUrl = `${window.location.origin}/#emergency?token=${token}`;
    void import('qrcode-generator')
      .then(({ default: createQr }) => {
        if (!active) return;
        const qr = createQr(0, 'M');
        qr.addData(publicUrl);
        qr.make();
        const size = qr.getModuleCount();
        let dark = '';
        for (let row = 0; row < size; row += 1) {
          for (let column = 0; column < size; column += 1) {
            if (qr.isDark(row, column))
              dark += `M${column + 4} ${row + 4}h1v1h-1z`;
          }
        }
        setQrModules({ size, dark });
      })
      .catch(() => {
        if (active)
          setQrError(
            'The QR image could not be generated. Keep this dialog open and try again.',
          );
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [token, qrAttempt]);

  const disabled =
    !enabled || busy || actionBusy.current || loadState !== 'ready';
  const availableFields = emergencyQrFields.filter(
    (field) => profile.fields[field] !== null,
  );
  const canSetPreview = () => {
    if (
      fields.length < 1 ||
      fields.some((field) => !availableFields.includes(field))
    ) {
      setError('Select at least one provided emergency contact field.');
      return null;
    }
    const expiry = new Date(expiresInput);
    const now = Date.now();
    if (
      !Number.isFinite(expiry.getTime()) ||
      expiry.getTime() <= now ||
      expiry.getTime() > now + 7 * 24 * 60 * 60 * 1000
    ) {
      setError('Choose an exact expiry time within the next seven days.');
      return null;
    }
    const input = {
      sourceRevision: profile.revision,
      fields: [...fields],
      expiresAt: expiry.toISOString(),
    };
    if (!isEmergencyQrPreviewInput(input)) {
      setError('The selected fields or expiry could not be validated.');
      return null;
    }
    return input;
  };

  async function makePreview() {
    if (disabled || actionBusy.current) return;
    const input = canSetPreview();
    if (!input) return;
    invalidateList();
    actionBusy.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setConfirmed(false);
    setPreview(null);
    setToken(null);
    setQrModules(null);
    createOperation.current = null;
    setUncertainCreate(false);
    const controller = newController();
    try {
      const value = await postJson(`${base}/preview`, input, controller.signal);
      controller.signal.throwIfAborted();
      if (
        !isEmergencyQrPreview(value) ||
        value.sourceRevision !== profile.revision ||
        value.expiresAt !== input.expiresAt ||
        !sameFields(
          Object.keys(value.fields) as EmergencyQrField[],
          input.fields,
        ) ||
        input.fields.some(
          (field) => value.fields[field] !== profile.fields[field],
        )
      )
        throw new Error('Invalid emergency preview');
      setPreview(value);
    } catch (failure) {
      if (shouldReport(controller)) {
        if (
          failure instanceof EmergencyQrApiError &&
          [401, 403, 404].includes(failure.status)
        )
          deny();
        else
          setError(
            'The public preview could not be confirmed. Reload the profile before publishing.',
          );
      }
    } finally {
      if (finishController(controller)) {
        actionBusy.current = false;
        setBusy(false);
      }
    }
  }

  async function publish() {
    if (!preview || !confirmed || disabled || actionBusy.current) return;
    if (preview.sourceRevision !== profile.revision) {
      setPreview(null);
      setConfirmed(false);
      createOperation.current = null;
      setError('The profile changed. Create a new preview.');
      return;
    }
    invalidateList();
    actionBusy.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const operation = createOperation.current ?? {
      sourceRevision: preview.sourceRevision,
      fields: [...fields],
      expiresAt: preview.expiresAt,
      requestId: crypto.randomUUID(),
      previewSha256: preview.previewSha256,
      confirmed: true as const,
    };
    createOperation.current = operation;
    if (!isCreateEmergencyQr(operation)) {
      setError(
        'The publication request could not be validated. Create a new preview.',
      );
      actionBusy.current = false;
      setBusy(false);
      return;
    }
    const controller = newController();
    try {
      const value = await postJson(base, operation, controller.signal);
      controller.signal.throwIfAborted();
      if (
        !isCreateEmergencyQrResult(value) ||
        value.publication.sourceRevision !== operation.sourceRevision ||
        !sameFields(value.publication.selectedFields, operation.fields) ||
        value.publication.expiresAt !== operation.expiresAt ||
        (value.created && value.publication.state !== 'active')
      )
        throw new Error('Invalid emergency publication response');
      createOperation.current = null;
      setUncertainCreate(false);
      setPreview(null);
      setConfirmed(false);
      setPublications((current) =>
        [
          value.publication,
          ...current.filter((item) => item.id !== value.publication.id),
        ].slice(0, 50),
      );
      if (value.created && value.token) {
        issued.current = {
          id: value.publication.id,
          expiresAt: value.publication.expiresAt,
        };
        setToken(value.token);
        setNotice(
          'This one-time link is shown only now. Close this panel and the token will be cleared.',
        );
      } else {
        setToken(null);
        setUncertainCreate(false);
        setNotice(
          'This publication already exists, but its one-time link is unavailable. Revoke this publication and create a new preview to issue another link.',
        );
      }
      const refresh = newController();
      void loadPublications(refresh)
        .catch((failure: unknown) => {
          if (
            !refresh.signal.aborted &&
            failure instanceof EmergencyQrApiError &&
            [401, 403, 404].includes(failure.status)
          )
            deny();
        })
        .finally(() => finishController(refresh));
    } catch (failure) {
      if (shouldReport(controller)) {
        if (
          failure instanceof EmergencyQrApiError &&
          [401, 403, 404].includes(failure.status)
        ) {
          deny();
          createOperation.current = null;
        } else {
          setUncertainCreate(true);
          setNotice(
            'The publication result could not be confirmed. Retry the same request to resolve it; do not start another publication.',
          );
        }
      }
    } finally {
      if (finishController(controller)) {
        actionBusy.current = false;
        setBusy(false);
      }
    }
  }

  async function revoke(publication: EmergencyQrSummary) {
    if (disabled || actionBusy.current) return;
    invalidateList();
    actionBusy.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const controller = newController();
    try {
      const value = await postJson(
        `${base}/${encodeURIComponent(publication.id)}/revoke`,
        {},
        controller.signal,
      );
      controller.signal.throwIfAborted();
      if (
        !value ||
        typeof value !== 'object' ||
        !('revoked' in value) ||
        value.revoked !== true ||
        !('protection' in value) ||
        value.protection !== 'pending' ||
        Reflect.ownKeys(value).length !== 2
      )
        throw new Error('Invalid revocation response');
      setPublications((current) =>
        current.map((item) =>
          item.id === publication.id ? { ...item, state: 'revoked' } : item,
        ),
      );
      setToken(null);
      setQrModules(null);
      setPreview(null);
      setConfirmed(false);
      createOperation.current = null;
      setUncertainCreate(false);
      issued.current = null;
      setNotice(
        'Local access to this link is revoked. Additional protection is pending. Copies already viewed cannot be recalled.',
      );
      const refresh = newController();
      void loadPublications(refresh)
        .catch((failure: unknown) => {
          if (
            !refresh.signal.aborted &&
            failure instanceof EmergencyQrApiError &&
            [401, 403, 404].includes(failure.status)
          )
            deny();
        })
        .finally(() => finishController(refresh));
    } catch (failure) {
      if (shouldReport(controller)) {
        if (
          failure instanceof EmergencyQrApiError &&
          [401, 403, 404].includes(failure.status)
        )
          deny();
        else
          setError(
            'The revocation result could not be confirmed. Refresh publication status before trying again.',
          );
      }
    } finally {
      if (finishController(controller)) {
        actionBusy.current = false;
        setBusy(false);
      }
    }
  }

  const maxExpiryInput = toLocalInput(maxDate);
  const minExpiryInput = toLocalInput(new Date(Date.now() + 60_000));
  const publicUrl = token
    ? `${window.location.origin}/#emergency?token=${token}`
    : '';

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        closeDisabled={busy}
        className="content-start"
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onRestoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Emergency QR access</DialogTitle>
          <DialogDescription>
            Publish only selected owner-reported emergency contact fields. This
            QR never includes the private note or medical records.
          </DialogDescription>
        </DialogHeader>

        {loadState === 'loading' && (
          <p role="status">Checking publication access…</p>
        )}
        {loadState === 'failed' && (
          <div className="grid gap-3">
            <p role="alert">
              {error || 'Emergency publications could not be loaded.'}
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={!enabled || busy}
              onClick={() => {
                const controller = newController();
                setLoadState('loading');
                setError('');
                void loadPublications(controller)
                  .catch((failure: unknown) => {
                    if (!shouldReport(controller)) return;
                    if (
                      failure instanceof EmergencyQrApiError &&
                      [401, 403, 404].includes(failure.status)
                    )
                      deny();
                    else {
                      setLoadState('failed');
                      setError(
                        'Emergency publications could not be loaded. Please try again.',
                      );
                    }
                  })
                  .finally(() => finishController(controller));
              }}
            >
              Retry publication list
            </Button>
          </div>
        )}
        {loadState === 'denied' && (
          <p role="alert">
            This emergency sharing control is unavailable for your current
            access.
          </p>
        )}
        {loadState === 'ready' && (
          <div className="grid min-w-0 gap-5">
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            {notice && (
              <p className="text-sm" role="status">
                {notice}
              </p>
            )}

            {token && (
              <section
                className="grid justify-items-center gap-3 rounded-xl border border-border bg-card p-4"
                aria-label="One-time emergency QR link"
              >
                {qrModules ? (
                  <svg
                    role="img"
                    aria-label="Emergency link QR code"
                    viewBox={`0 0 ${qrModules.size + 8} ${qrModules.size + 8}`}
                    className="h-auto w-full max-w-72"
                    shapeRendering="crispEdges"
                  >
                    <rect
                      width={qrModules.size + 8}
                      height={qrModules.size + 8}
                      fill="white"
                    />
                    <path d={qrModules.dark} fill="black" />
                  </svg>
                ) : qrError ? (
                  <p className="text-sm text-destructive" role="alert">
                    {qrError}{' '}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setQrAttempt((n) => n + 1)}
                    >
                      Retry QR image
                    </Button>
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground" role="status">
                    Preparing QR code…
                  </p>
                )}
                <label
                  className="grid w-full gap-1 text-sm font-medium"
                  htmlFor={`${id}-link`}
                >
                  One-time link
                  <input
                    id={`${id}-link`}
                    readOnly
                    value={publicUrl}
                    className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-xs font-normal"
                  />
                </label>
                <p className="text-sm text-muted-foreground">
                  The token is held in memory only and disappears when this
                  dialog closes.
                </p>
              </section>
            )}

            <fieldset
              disabled={disabled || !!token || uncertainCreate}
              className="grid min-w-0 gap-3"
            >
              <legend className="text-base font-semibold">
                Choose public fields
              </legend>
              <p className="text-sm text-muted-foreground">
                Only fields already saved in the private profile can be
                selected. The private emergency note is never shared.
              </p>
              {emergencyQrFields.map((field) => {
                const available = availableFields.includes(field);
                return (
                  <label
                    key={field}
                    className="flex min-h-11 items-start gap-3 rounded-lg border border-border p-3 text-sm leading-6"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 size-4 shrink-0 accent-primary"
                      checked={fields.includes(field)}
                      disabled={
                        !available || disabled || !!token || uncertainCreate
                      }
                      onChange={(event) => {
                        setFields((current) =>
                          event.target.checked
                            ? emergencyQrFields.filter((candidate) =>
                                [...current, field].includes(candidate),
                              )
                            : current.filter(
                                (candidate) => candidate !== field,
                              ),
                        );
                        setPreview(null);
                        setConfirmed(false);
                        setToken(null);
                        setError('');
                        createOperation.current = null;
                        setUncertainCreate(false);
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {fieldLabels[field]}
                      </span>
                      {available ? (
                        <span className="break-words text-muted-foreground">
                          {profile.fields[field]}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">
                          Not provided
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
              <label
                className="grid gap-1 text-sm font-medium"
                htmlFor={`${id}-expires`}
              >
                Exact expiry date and time
                <input
                  id={`${id}-expires`}
                  type="datetime-local"
                  step={60}
                  min={minExpiryInput}
                  max={maxExpiryInput}
                  required
                  value={expiresInput}
                  disabled={disabled || !!token || uncertainCreate}
                  onChange={(event) => {
                    setExpiresInput(event.target.value);
                    setPreview(null);
                    setConfirmed(false);
                    setError('');
                    createOperation.current = null;
                    setUncertainCreate(false);
                  }}
                  className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm"
                />
              </label>
              <Button
                type="button"
                variant="outline"
                disabled={
                  disabled || fields.length === 0 || !!token || uncertainCreate
                }
                onClick={() => void makePreview()}
              >
                {busy && !preview
                  ? 'Preparing preview…'
                  : 'Preview public information'}
              </Button>
            </fieldset>

            {preview && !token && (
              <section
                aria-labelledby={`${id}-preview-heading`}
                className="grid gap-3 rounded-xl border border-border bg-muted/30 p-4"
              >
                <h3
                  id={`${id}-preview-heading`}
                  className="text-base font-semibold"
                >
                  Public preview
                </h3>
                <p className="text-sm text-muted-foreground">
                  This exact snapshot is labeled owner-reported and will expire{' '}
                  {formatDate(preview.expiresAt)}. Revocation stops future
                  access; information already viewed cannot be recalled.
                </p>
                <dl className="grid gap-3">
                  {fields.map((field) => (
                    <div key={field} className="min-w-0">
                      <dt className="text-sm text-muted-foreground">
                        {fieldLabels[field]}
                      </dt>
                      <dd className="break-words text-sm">
                        {preview.fields[field]}
                      </dd>
                    </div>
                  ))}
                </dl>
                <label className="flex min-h-11 items-start gap-3 rounded-lg border border-border p-3 text-sm leading-6">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0 accent-primary"
                    checked={confirmed}
                    disabled={disabled}
                    onChange={(event) => setConfirmed(event.target.checked)}
                  />
                  <span>
                    I reviewed these exact public fields and authorize this
                    emergency link until the expiry shown.
                  </span>
                </label>
                <Button
                  type="button"
                  disabled={disabled || !confirmed}
                  onClick={() => void publish()}
                >
                  {busy
                    ? uncertainCreate
                      ? 'Retrying same publication…'
                      : 'Publishing…'
                    : uncertainCreate
                      ? 'Retry same publication'
                      : 'Publish emergency QR'}
                </Button>
              </section>
            )}

            <section
              aria-labelledby={`${id}-publications-heading`}
              className="grid gap-3 border-t border-border pt-4"
            >
              <h3
                id={`${id}-publications-heading`}
                className="text-base font-semibold"
              >
                Existing publications
              </h3>
              {limited && (
                <p className="text-sm text-muted-foreground">
                  Only the most recent publications are shown.
                </p>
              )}
              {publications.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No emergency QR publications.
                </p>
              ) : (
                <ul className="grid gap-3">
                  {publications.map((publication) => (
                    <li
                      key={publication.id}
                      className="grid min-w-0 gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_auto] sm:items-center"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {publication.state === 'active'
                            ? 'Active'
                            : publication.state === 'source-invalid'
                              ? 'Invalidated after profile update'
                              : publication.state === 'expired'
                                ? 'Expired'
                                : 'Revoked'}
                        </p>
                        <p className="break-words text-sm text-muted-foreground">
                          {publication.selectedFields
                            .map((field) => fieldLabels[field])
                            .join(', ')}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Expires {formatDate(publication.expiresAt)}
                        </p>
                      </div>
                      {publication.state !== 'revoked' && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={disabled}
                          onClick={() => void revoke(publication)}
                          className="w-full sm:w-auto"
                        >
                          Revoke link
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {busy && (
              <p
                role="status"
                aria-live="polite"
                className="text-sm text-muted-foreground"
              >
                Please wait…
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
