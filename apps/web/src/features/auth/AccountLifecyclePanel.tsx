import { useState } from 'react';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../components/ui/dialog';

export function SignOutEverywhereControls({
  busy,
  onConfirm,
}: {
  busy: boolean;
  onConfirm: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  return (
    <section
      aria-labelledby="sign-out-everywhere-heading"
      className="mt-8 w-full border-t border-border pt-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2
            id="sign-out-everywhere-heading"
            className="text-base font-semibold"
          >
            Sign out everywhere
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Signs you out on this phone and every other device.
          </p>
        </div>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (busy) return;
            setOpen(next);
            setError('');
          }}
        >
          <DialogTrigger asChild>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              className="w-full shrink-0 sm:w-auto"
            >
              Sign out everywhere
            </Button>
          </DialogTrigger>
          <DialogContent closeDisabled={busy}>
            <DialogHeader>
              <DialogTitle>Sign out of all devices?</DialogTitle>
              <DialogDescription>
                You'll need to sign in again on every phone, tablet and computer
                you use.
              </DialogDescription>
            </DialogHeader>
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <DialogClose asChild>
                <Button type="button" variant="outline" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('');
                  void onConfirm().then((ok) => {
                    if (!ok)
                      setError(
                        "We couldn't sign you out everywhere. Please try again.",
                      );
                  });
                }}
              >
                {busy ? 'Signing out…' : 'Sign out everywhere'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  );
}

interface AccountLifecycleControlsProps {
  busy: boolean;
  error?: string;
  onDeactivate: () => Promise<boolean>;
}

export function AccountLifecycleControls({
  busy,
  error,
  onDeactivate,
}: AccountLifecycleControlsProps) {
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState('');
  const pending = busy || submitting;

  function handleOpenChange(nextOpen: boolean) {
    if (pending) return;
    setOpen(nextOpen);
    if (!nextOpen) {
      setConfirmed(false);
      setLocalError('');
    }
  }

  async function handleDeactivate() {
    if (!confirmed || pending) return;
    setLocalError('');
    setSubmitting(true);
    try {
      const deactivated = await onDeactivate();
      if (deactivated) {
        setOpen(false);
        setConfirmed(false);
      } else {
        setConfirmed(false);
        setLocalError(
          'We could not confirm the result. Check your account status before trying again.',
        );
      }
    } catch {
      setConfirmed(false);
      setLocalError(
        'We could not confirm the result. Check your account status before trying again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="account-lifecycle-heading"
      className="mt-8 w-full border-t border-border pt-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2
            id="account-lifecycle-heading"
            className="text-base font-semibold"
          >
            Deactivate account
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Temporarily pause access to this app. You can reactivate it later
            with a fresh verified sign-in.
          </p>
        </div>
        <Dialog open={open} onOpenChange={handleOpenChange}>
          <DialogTrigger asChild>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              className="w-full shrink-0 border-destructive text-destructive hover:bg-destructive/10 sm:w-auto"
            >
              Deactivate account
            </Button>
          </DialogTrigger>
          <DialogContent
            closeDisabled={pending}
            onEscapeKeyDown={(event) => {
              if (pending) event.preventDefault();
            }}
            onPointerDownOutside={(event) => {
              if (pending) event.preventDefault();
            }}
            onInteractOutside={(event) => {
              if (pending) event.preventDefault();
            }}
          >
            <DialogHeader>
              <DialogTitle>Deactivate this account?</DialogTitle>
              <DialogDescription>
                App access will be paused and all active app sessions will be
                revoked. Your person profile, medical records, access grants,
                and sharing links will be preserved. Reactivation requires a
                fresh verified sign-in and is never automatic.
              </DialogDescription>
            </DialogHeader>
            {(error || localError) && (
              <p className="text-sm text-destructive" role="alert">
                {localError || error}
              </p>
            )}
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm leading-6">
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0 accent-primary"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                disabled={pending}
              />
              <span>
                I understand that app access will be paused and all app sessions
                will be revoked, while my profile, records, grants, and sharing
                links remain preserved.
              </span>
            </label>
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <DialogClose asChild>
                <Button type="button" variant="outline" disabled={pending}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="button"
                variant="default"
                className="bg-destructive text-background hover:bg-destructive/90"
                onClick={handleDeactivate}
                disabled={pending || !confirmed}
              >
                {pending ? 'Deactivating…' : 'Confirm deactivation'}
              </Button>
            </div>
            {pending && (
              <p
                className="text-sm text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                Deactivation is in progress. Keep this dialog open.
              </p>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </section>
  );
}

interface ReactivationPanelProps {
  email: string;
  busy: boolean;
  error?: string;
  onReactivate: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function ReactivationPanel({
  email,
  busy,
  error,
  onReactivate,
  onSignOut,
}: ReactivationPanelProps) {
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [localError, setLocalError] = useState('');
  const pending = busy || submitting || signingOut;

  async function handleReactivate() {
    if (!confirmed || pending) return;
    setLocalError('');
    setSubmitting(true);
    try {
      await onReactivate();
    } catch {
      setLocalError(
        'We could not confirm the result. Check your account status before trying again.',
      );
      setConfirmed(false);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignOut() {
    if (pending) return;
    setLocalError('');
    setSigningOut(true);
    try {
      await onSignOut();
    } catch {
      setLocalError('Sign-out could not be completed. Please try again.');
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <section
      aria-labelledby="reactivation-heading"
      className="mx-auto w-full max-w-lg rounded-2xl border border-border bg-card p-6 sm:p-8"
    >
      <div className="flex flex-col gap-4">
        <header className="flex flex-col gap-2">
          <h1
            id="reactivation-heading"
            className="text-[28px] leading-9 font-semibold text-balance"
          >
            Reactivate your account
          </h1>
          <p className="text-sm leading-6 text-muted-foreground">
            This account is inactive. Your person profile and medical records
            have not been deleted. You are signed in with a fresh verified
            sign-in for{' '}
            <span className="break-all font-medium text-foreground">
              {email}
            </span>
            . Reactivation will not happen automatically.
          </p>
        </header>
        {error || localError ? (
          <p className="text-sm text-destructive" role="alert">
            {localError || error}
          </p>
        ) : null}
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm leading-6">
          <input
            type="checkbox"
            className="mt-1 size-4 shrink-0 accent-primary"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            disabled={pending}
          />
          <span>
            I understand this account is inactive and want to reactivate app
            access.
          </span>
        </label>
        <Button
          type="button"
          onClick={handleReactivate}
          disabled={pending || !confirmed}
        >
          {submitting || (busy && confirmed)
            ? 'Reactivating…'
            : 'Reactivate app access'}
        </Button>
        {pending && (
          <p
            className="text-center text-sm text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            Please wait…
          </p>
        )}
        <div className="flex flex-col items-center gap-2 border-t border-border pt-4">
          <p className="text-sm text-muted-foreground">
            Want to use a different account?
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={handleSignOut}
            disabled={pending}
            className="w-full sm:w-auto"
          >
            {signingOut ? 'Signing out…' : 'Sign out'}
          </Button>
        </div>
      </div>
    </section>
  );
}
