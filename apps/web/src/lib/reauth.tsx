import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { Input } from '../components/ui/input';

type Method = 'password' | 'google';
type Confirm = () => Promise<boolean>;

let confirmHandler: Confirm | null = null;
let pending: Promise<boolean> | null = null;
const pauseListeners = new Set<(waiting: boolean) => void>();
const returnKey = 'fmv.reauth.return';
// Kept until dismissed so it survives the host remount on returning.
let returnNotice = '';

export class ReauthCancelledError extends Error {
  constructor() {
    super('Confirmation was cancelled');
  }
}

// Concurrent sensitive requests share one "Confirm it's you" sheet.
export function confirmIdentity(): Promise<boolean> {
  if (!confirmHandler) return Promise.resolve(false);
  if (!pending) {
    pending = confirmHandler().finally(() => {
      pending = null;
      for (const listener of [...pauseListeners]) listener(false);
    });
    for (const listener of [...pauseListeners]) listener(true);
  }
  return pending;
}

// Request timeout that stops while "Confirm it's you" is open and starts
// again in full afterwards, so time spent confirming never fails the request.
export function requestTimeout(onTimeout: () => void, ms: number) {
  let timer: number | undefined;
  const stop = () => {
    window.clearTimeout(timer);
    timer = undefined;
  };
  const start = () => {
    stop();
    timer = window.setTimeout(() => {
      clear();
      onTimeout();
    }, ms);
  };
  const listener = (waiting: boolean) => (waiting ? stop() : start());
  function clear() {
    stop();
    pauseListeners.delete(listener);
  }
  pauseListeners.add(listener);
  if (!pending) start();
  return clear;
}

export async function needsReauth(response: Response) {
  if (response.status !== 403) return false;
  try {
    const value: unknown = await response.clone().json();
    return (
      typeof value === 'object' &&
      value !== null &&
      'error' in value &&
      typeof value.error === 'object' &&
      value.error !== null &&
      'code' in value.error &&
      value.error.code === 'REAUTH_REQUIRED'
    );
  } catch {
    return false;
  }
}

// Drop-in fetch for sensitive actions: asks the person to confirm it's them
// once, then repeats the same request. Cancelling throws ReauthCancelledError.
export async function reauthFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
) {
  const first = await fetch(input, init);
  if (!(await needsReauth(first))) return first;
  if (!(await confirmIdentity())) throw new ReauthCancelledError();
  init?.signal?.throwIfAborted();
  return fetch(input, init);
}

export function useReauth() {
  return { confirmIdentity, reauthFetch };
}

async function csrfToken() {
  const response = await fetch('/api/auth/bootstrap', {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const value: unknown = response.ok ? await response.json() : null;
  if (
    typeof value !== 'object' ||
    value === null ||
    !('csrf' in value) ||
    typeof value.csrf !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(value.csrf)
  )
    throw Error('Unavailable');
  return value.csrf;
}
async function post(path: string, body: unknown) {
  return fetch(`/api/auth/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': await csrfToken(),
    },
    body: JSON.stringify(body),
  });
}
function safeProviderUrl(value: unknown) {
  if (typeof value !== 'string') return null;
  try {
    const target = new URL(value);
    return target.protocol === 'https:' &&
      /^[a-z0-9-]+\.supabase\.co$/.test(target.hostname) &&
      target.pathname === '/auth/v1/authorize' &&
      !target.username &&
      !target.password &&
      !target.port
      ? target.href
      : null;
  } catch {
    return null;
  }
}
function returnTo() {
  try {
    const value = window.sessionStorage.getItem(returnKey);
    window.sessionStorage.removeItem(returnKey);
    return value && /^#[a-z0-9-]{1,40}$/.test(value) ? value : '#overview';
  } catch {
    return '#overview';
  }
}

const messages = {
  failed: "That password didn't work. Try again.",
  locked: 'Too many tries — please sign in again.',
  busy: 'Too many tries right now. Please wait a few minutes and try again.',
  error: 'Something went wrong. Please try again.',
};

// Mount once per signed-in screen. Sensitive requests anywhere in the app can
// then open this sheet through reauthFetch or confirmIdentity.
export function ReauthHost({ method = 'password' }: { method?: Method }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    const handler: Confirm = () =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setPassword('');
        setError('');
        setLocked(false);
        returnNotice = '';
        setNotice('');
        setOpen(true);
      });
    confirmHandler = handler;
    return () => {
      if (confirmHandler === handler) confirmHandler = null;
      resolver.current?.(false);
      resolver.current = null;
    };
  }, []);

  useEffect(() => {
    const hash = window.location.hash;
    if (hash === '#reauth-done' || hash === '#reauth-error') {
      returnNotice =
        hash === '#reauth-done'
          ? 'Thanks — please tap the button again.'
          : "We couldn't confirm it's you. Please try again.";
      window.history.replaceState(null, '', returnTo());
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
    if (returnNotice) setNotice(returnNotice);
  }, []);
  function dismissNotice() {
    returnNotice = '';
    setNotice('');
  }

  function finish(ok: boolean) {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(false);
    setPassword('');
  }

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (busy || locked || !password) return;
    setBusy(true);
    setError('');
    try {
      const response = await post('reauthenticate', { password });
      if (response.ok) return finish(true);
      setPassword('');
      if (response.status === 401) {
        setLocked(true);
        setError(messages.locked);
      } else
        setError(
          response.status === 403
            ? messages.failed
            : response.status === 429
              ? messages.busy
              : messages.error,
        );
    } catch {
      setError(messages.error);
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await post('reauthenticate/google', {});
      const value: unknown = response.ok ? await response.json() : null;
      const target = safeProviderUrl(
        typeof value === 'object' && value !== null && 'url' in value
          ? value.url
          : null,
      );
      if (!target) throw Error('Unavailable');
      try {
        if (/^#[a-z0-9-]{1,40}$/.test(window.location.hash))
          window.sessionStorage.setItem(returnKey, window.location.hash);
      } catch {
        /* Returning to the overview is an acceptable fallback. */
      }
      window.location.assign(target);
    } catch {
      setError(messages.error);
      setBusy(false);
    }
  }

  return (
    <>
      {notice && (
        <div
          role="status"
          className="fixed inset-x-4 bottom-4 z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground shadow-sm"
        >
          <span className="min-w-0">{notice}</span>
          <Button
            type="button"
            variant="ghost"
            onClick={dismissNotice}
            className="shrink-0"
          >
            OK
          </Button>
        </div>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !busy) finish(false);
        }}
      >
        <DialogContent
          aria-describedby="reauth-description"
          closeDisabled={busy}
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>Confirm it's you</DialogTitle>
            <DialogDescription id="reauth-description">
              {method === 'google'
                ? "For your safety, confirm with Google to continue. We'll take you to Google to confirm."
                : 'For your safety, enter your password to continue.'}
            </DialogDescription>
          </DialogHeader>
          <p
            className="min-h-5 text-sm text-destructive"
            role="alert"
            aria-live="assertive"
          >
            {error}
          </p>
          {locked ? (
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <Button
                type="button"
                onClick={() => {
                  finish(false);
                  window.location.assign('/#auth-login');
                  window.location.reload();
                }}
              >
                Sign in again
              </Button>
            </div>
          ) : method === 'google' ? (
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <DialogClose asChild>
                <Button type="button" variant="outline" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="button"
                onClick={() => void continueWithGoogle()}
                disabled={busy}
              >
                {busy ? 'Opening Google…' : 'Continue with Google'}
              </Button>
            </div>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => void submitPassword(event)}
            >
              <label className="flex flex-col gap-2 text-sm font-medium">
                Password
                <Input
                  type="password"
                  name="current-password"
                  autoComplete="current-password"
                  autoFocus
                  required
                  maxLength={128}
                  value={password}
                  disabled={busy}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <DialogClose asChild>
                  <Button type="button" variant="outline" disabled={busy}>
                    Cancel
                  </Button>
                </DialogClose>
                <Button type="submit" disabled={busy || !password}>
                  {busy ? 'Checking…' : 'Continue'}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
