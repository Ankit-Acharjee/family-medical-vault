import { ActivationClaimView } from '../activation/ActivationClaimView';
import {
  captureIncomingActivation,
  incomingActivationSeed,
  clearActivationSeed,
} from '../activation/incoming-activation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AuthAccount, AuthBootstrap, AuthNotice } from '@fmv/contracts';
import { Moon, Sun } from 'lucide-react';
import { AuthPanel } from './AuthPanel';
import type { AuthMode } from './AuthPanel';
import { Button } from '../../components/ui/button';
import { useTheme } from '../../hooks/use-theme';
import { PersonPanel } from './PersonPanel';
import {
  AccountLifecycleControls,
  ReactivationPanel,
  SignOutEverywhereControls,
} from './AccountLifecyclePanel';
import type { OwnPersonResult } from '@fmv/contracts';
import './account.css';
import { PatientProvider } from '../patients';
import { clearIncomingLink, getIncomingLink } from '../access/incoming-link';
import { ReauthHost, reauthFetch } from '../../lib/reauth';

class AuthRequestError extends Error {
  constructor(readonly status: number) {
    super('Authentication request failed');
  }
}
async function request<T>(
  path: string,
  csrf?: string | null,
  body?: unknown,
): Promise<T> {
  // Only deactivation can ask for a fresh sign-in; other calls pass through.
  const response = await reauthFetch(`/api/auth/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers:
      body === undefined
        ? {}
        : { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf ?? '' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new AuthRequestError(response.status);
  return response.json() as Promise<T>;
}
async function loadAccount(): Promise<AuthAccount> {
  const value = await request<unknown>('account');
  if (
    !value ||
    typeof value !== 'object' ||
    !('email' in value) ||
    typeof value.email !== 'string' ||
    !value.email ||
    !('contextId' in value) ||
    typeof value.contextId !== 'string' ||
    !value.contextId ||
    value.contextId.length > 256 ||
    ('status' in value &&
      value.status !== undefined &&
      value.status !== 'deactivated')
  )
    throw new Error('Invalid account response');
  return {
    email: value.email,
    contextId: value.contextId,
    reauthMethod:
      'reauthMethod' in value && value.reauthMethod === 'google'
        ? 'google'
        : 'password',
    ...('status' in value && value.status === 'deactivated'
      ? { status: 'deactivated' as const }
      : {}),
  };
}
const modeFromHash = (): AuthMode => {
  const value = window.location.hash.replace('#auth-', '');
  return ['login', 'register', 'recover', 'reset', 'verify'].includes(value)
    ? (value as AuthMode)
    : 'login';
};

export function AuthRoot({ children }: { children: ReactNode }) {
  const [activation, setActivation] = useState(incomingActivationSeed);
  useEffect(() => clearActivationSeed(), []);
  const [bootstrap, setBootstrap] = useState<AuthBootstrap | null>(null);
  const [account, setAccount] = useState<AuthAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lifecycleNotice, setLifecycleNotice] = useState('');
  const [lifecycleError, setLifecycleError] = useState('');
  const authMutation = useRef(false);
  const [personState, setPersonState] = useState<OwnPersonResult | null>(null);
  const [personError, setPersonError] = useState('');
  const [personBusy, setPersonBusy] = useState(false);
  const personSubmitting = useRef(false);
  const personVersion = useRef(0);
  const [personRefresh, setPersonRefresh] = useState(0);
  const [hash, setHash] = useState(window.location.hash);
  const [mode, setMode] = useState<AuthMode>(modeFromHash);
  const { theme, toggleTheme } = useTheme();
  const loadVersion = useRef(0);

  const load = useCallback(async () => {
    if (authMutation.current) return;
    const version = ++loadVersion.current;
    try {
      const boot = await request<AuthBootstrap>('bootstrap');
      if (version !== loadVersion.current) return;
      setBootstrap(boot);
      if (!boot.enabled) {
        setAccount(null);
        setError(
          'Sign-in is unavailable until the development authentication service is configured.',
        );
        return;
      }
      let next: AuthAccount | null = null;
      try {
        next = await loadAccount();
      } catch (error) {
        if (
          !(error instanceof AuthRequestError) ||
          ![401, 403].includes(error.status)
        )
          throw error;
      }
      if (version !== loadVersion.current) return;
      setAccount(next);
      if (window.location.hash !== '#auth-error') setError('');
    } catch (error) {
      if (version === loadVersion.current) {
        setBootstrap(null);
        setAccount(null);
        setError('Sign-in is temporarily unavailable. Please try again.');
        // Retry only availability reads, never credentials or other mutations.
        return !(error instanceof AuthRequestError) || error.status >= 500;
      }
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const attempt = async (remaining: number) => {
      const version = loadVersion.current + 1;
      const retry = await load();
      if (active && retry && remaining > 0 && version === loadVersion.current) {
        timer = window.setTimeout(() => {
          if (active && version === loadVersion.current)
            void attempt(remaining - 1);
        }, 1500);
      }
    };
    void attempt(5);
    return () => {
      active = false;
      window.clearTimeout(timer);
      // Invalidate the latest async generation; this ref is not a DOM node.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      ++loadVersion.current;
    };
  }, [load]);
  useEffect(() => {
    const change = () => {
      const incoming = captureIncomingActivation();
      if (incoming) setActivation(incoming);
      setHash(window.location.hash);
      setMode(modeFromHash());
      setError('');
      setNotice('');
      if (window.location.hash === '#auth-error')
        setError(
          'This link is invalid, expired or already used. Please start again in the same browser.',
        );
    };
    window.addEventListener('hashchange', change);
    if (window.location.hash === '#auth-error')
      setError(
        'This link is invalid, expired or already used. Please start again in the same browser.',
      );
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    if (mode !== 'reset' || !bootstrap?.enabled) return;
    void request('recovery').catch(() => {
      setMode('login');
      window.location.hash = 'auth-error';
    });
  }, [mode, bootstrap?.enabled]);
  useEffect(() => {
    if (!account) return;
    const check = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = window.setInterval(check, 60_000);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [account, load]);
  const changeMode = (next: AuthMode) => {
    window.location.hash = `auth-${next}`;
  };
  async function action(work: () => Promise<void>) {
    if (authMutation.current || busy || !bootstrap?.enabled) return;
    authMutation.current = true;
    ++personVersion.current;
    personSubmitting.current = false;
    setPersonState(null);
    setPersonBusy(false);
    ++loadVersion.current;
    setBusy(true);
    setError('');
    setNotice('');
    setLifecycleNotice('');
    setLifecycleError('');
    try {
      await work();
    } catch (error) {
      const status = error instanceof AuthRequestError ? error.status : 0;
      setError(
        status === 429
          ? 'Too many attempts. Please wait before trying again.'
          : status === 401 || status === 403
            ? 'Unable to continue. Check your details, verify your email, or start a new sign-in.'
            : 'The request could not be completed. Please try again.',
      );
      if (mode === 'reset') {
        setAccount(null);
        changeMode('login');
      }
    } finally {
      authMutation.current = false;
      setBusy(false);
    }
  }

  const accountPage = hash === '#account';
  useEffect(() => {
    let active = true;
    ++personVersion.current;
    personSubmitting.current = false;
    setPersonState(null);
    setPersonError('');
    if (accountPage && account && account.status !== 'deactivated') {
      setPersonBusy(true);
      void request<OwnPersonResult>('person')
        .then((result) => {
          if (active) setPersonState(result);
        })
        .catch(() => {
          if (active)
            setPersonError(
              'Your profile could not be loaded. Reopen your account to retry.',
            );
        })
        .finally(() => {
          if (active) setPersonBusy(false);
        });
    }
    return () => {
      active = false;
      // Invalidate the latest submission, including work started after setup.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      ++personVersion.current;
    };
    // Refresh by authenticated identity, not by account object allocation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    accountPage,
    account?.contextId,
    account?.email,
    account?.status,
    personRefresh,
  ]);
  useEffect(() => {
    if (accountPage && account)
      document.getElementById('account-title')?.focus();
    if (!account || accountPage)
      document.title = `${accountPage && account ? 'Your account' : 'Account access'} | Family Medical Vault`;
  }, [accountPage, account]);
  async function lifecycleAction(kind: 'deactivate' | 'reactivate') {
    if (authMutation.current || !bootstrap?.enabled || !account)
      throw Error('Unavailable');
    authMutation.current = true;
    ++loadVersion.current;
    ++personVersion.current;
    personSubmitting.current = false;
    setPersonState(null);
    setPersonBusy(false);
    setBusy(true);
    setLifecycleError('');
    setError('');
    clearIncomingLink();
    clearActivationSeed();
    setActivation(null);
    try {
      await request(kind, bootstrap.csrf, {
        confirmed: true,
        contextId: account.contextId,
      });
      ++loadVersion.current;
      if (kind === 'deactivate') {
        setAccount(null);
        window.location.hash = 'auth-login';
        setLifecycleNotice(
          'Your app access is deactivated. Sign in again when you want to reactivate it.',
        );
      } else {
        const next = await loadAccount();
        if (next.status === 'deactivated') throw Error('Unavailable');
        setAccount(next);
        setLifecycleNotice('');
        window.location.hash = 'account';
      }
    } catch (failure) {
      const message =
        'The request could not be confirmed. Check your account status before trying again.';
      setLifecycleError(message);
      try {
        const refreshedAccount = await loadAccount();
        setAccount(refreshedAccount);
        if (
          refreshedAccount.status !== 'deactivated' &&
          window.location.hash === '#account'
        )
          setPersonRefresh((current) => current + 1);
      } catch {
        setAccount(null);
        setPersonBusy(false);
        window.location.hash = 'auth-login';
      }
      throw failure;
    } finally {
      authMutation.current = false;
      setBusy(false);
    }
  }
  if (account?.status === 'deactivated')
    return (
      <main className="auth-screen">
        <div className="auth-theme">
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            aria-label={
              theme === 'light'
                ? 'Switch to dark theme'
                : 'Switch to light theme'
            }
          >
            {theme === 'light' ? (
              <Moon aria-hidden="true" />
            ) : (
              <Sun aria-hidden="true" />
            )}
          </Button>
        </div>
        <ReactivationPanel
          key={account.contextId}
          email={account.email}
          busy={busy}
          {...(lifecycleError ? { error: lifecycleError } : {})}
          onReactivate={() => lifecycleAction('reactivate')}
          onSignOut={() =>
            action(async () => {
              try {
                await request('logout', bootstrap?.csrf, {});
              } finally {
                setAccount(null);
                setActivation(null);
                clearIncomingLink();
                window.location.hash = 'auth-login';
              }
            })
          }
        />
      </main>
    );
  if (account && activation && mode !== 'reset')
    return (
      <ActivationClaimView
        key={account.contextId + ':' + (activation.token ?? 'missing')}
        token={activation.token}
        onExit={() => {
          setActivation(null);
          window.location.hash = 'account';
          void load();
        }}
      />
    );
  if (account && !accountPage && mode !== 'reset')
    return (
      <PatientProvider key={account.contextId} sessionKey={account.contextId}>
        {children}
        <ReauthHost
          key={`reauth-${account.contextId}`}
          method={account.reauthMethod ?? 'password'}
        />
      </PatientProvider>
    );
  return (
    <main
      className={`auth-screen${account && accountPage ? ' account-screen' : ''}`}
    >
      <div className="auth-theme">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={
            theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'
          }
        >
          {theme === 'light' ? (
            <Moon aria-hidden="true" />
          ) : (
            <Sun aria-hidden="true" />
          )}
        </Button>
      </div>
      {activation && !account && (
        <p className="mx-auto mb-4 max-w-md px-4 text-sm">
          Sign in to review activation. After Google sign-in or a page reload,
          reopen the original activation link; the secret is never stored in
          this browser.
        </p>
      )}
      {loading ? (
        <p role="status">Checking your session…</p>
      ) : account && accountPage ? (
        <section className="auth-panel" aria-labelledby="account-title">
          <header className="auth-panel__header">
            <h1 id="account-title" tabIndex={-1}>
              Your account
            </h1>
            <p className="auth-panel__intro">{account.email}</p>
          </header>
          {personState ? (
            <PersonPanel
              person={personState.person}
              busy={personBusy}
              {...(personError ? { error: personError } : {})}
              onCreate={(displayName) => {
                if (authMutation.current || personSubmitting.current) return;
                const version = personVersion.current;
                personSubmitting.current = true;
                setPersonBusy(true);
                setPersonError('');
                void request<OwnPersonResult>('person', bootstrap?.csrf, {
                  displayName,
                })
                  .then((result) => {
                    if (personVersion.current === version)
                      setPersonState(result);
                  })
                  .catch(
                    () =>
                      personVersion.current === version &&
                      setPersonError(
                        'Your profile could not be created. Please try again.',
                      ),
                  )
                  .finally(() => {
                    if (personVersion.current === version) {
                      personSubmitting.current = false;
                      setPersonBusy(false);
                    }
                  });
              }}
            />
          ) : personBusy ? (
            <p role="status">Loading your profile…</p>
          ) : personError ? (
            <p className="auth-panel__error" role="alert">
              {personError}
            </p>
          ) : null}
          {error && (
            <p className="auth-panel__error" role="alert">
              {error}
            </p>
          )}
          <div className="account-actions">
            <Button asChild variant="outline">
              <a href="#overview">Back to vault</a>
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  try {
                    await request('logout', bootstrap?.csrf, {});
                  } finally {
                    clearIncomingLink();
                    setAccount(null);
                    window.location.hash = 'auth-login';
                  }
                })
              }
            >
              {busy ? 'Signing out…' : 'Sign out'}
            </Button>
          </div>
          <SignOutEverywhereControls
            busy={busy}
            onConfirm={async () => {
              let ok = true;
              await action(async () => {
                let done = false;
                try {
                  await request('logout-all', bootstrap?.csrf, {});
                  done = true;
                } catch (error) {
                  // Only a gone session means signed out; otherwise stay put.
                  if (
                    !(error instanceof AuthRequestError) ||
                    error.status !== 401
                  ) {
                    ok = false;
                    return;
                  }
                }
                clearIncomingLink();
                setAccount(null);
                window.location.hash = 'auth-login';
                if (done)
                  setLifecycleNotice("You're signed out on all your devices.");
              });
              return ok;
            }}
          />
          <AccountLifecycleControls
            key={account.contextId}
            busy={busy}
            {...(lifecycleError ? { error: lifecycleError } : {})}
            onDeactivate={async () => {
              try {
                await lifecycleAction('deactivate');
                return true;
              } catch {
                return false;
              }
            }}
          />
          <ReauthHost
            key={`reauth-${account.contextId}`}
            method={account.reauthMethod ?? 'password'}
          />
        </section>
      ) : (
        <AuthPanel
          mode={mode}
          busy={busy || !bootstrap?.enabled}
          {...(lifecycleError || error
            ? { error: lifecycleError || error }
            : {})}
          {...(lifecycleNotice || notice || getIncomingLink()
            ? {
                notice: [
                  notice,
                  lifecycleNotice,
                  getIncomingLink()
                    ? 'If you sign in with Google, reopen the original access link after signing in.'
                    : '',
                ]
                  .filter(Boolean)
                  .join(' '),
              }
            : {})}
          onModeChange={changeMode}
          onSubmit={(values) =>
            void action(async () => {
              if (mode === 'login') {
                await request('login', bootstrap?.csrf, values);
                setAccount(await loadAccount());
                window.location.hash = getIncomingLink()
                  ? 'family-access'
                  : 'overview';
              }
              if (mode === 'register') {
                const result = await request<AuthNotice>(
                  'register',
                  bootstrap?.csrf,
                  values,
                );
                setMode('verify');
                setNotice(result.message);
              }
              if (mode === 'recover') {
                const result = await request<AuthNotice>(
                  'recover',
                  bootstrap?.csrf,
                  { email: values.email },
                );
                setNotice(result.message);
              }
              if (mode === 'reset') {
                await request('reset', bootstrap?.csrf, {
                  password: values.password,
                });
                setAccount(null);
                setMode('login');
                window.history.replaceState(null, '', '/#auth-login');
                setNotice(
                  'Password updated. Sign in again; previous application sessions have been ended.',
                );
              }
            })
          }
          onGoogle={() =>
            void action(async () => {
              const result = await request<{ url: string }>(
                'google',
                bootstrap?.csrf,
                {},
              );
              // Only this provider's authorization endpoint may receive navigation.
              const target = new URL(result.url);
              if (
                target.protocol !== 'https:' ||
                !/^[a-z0-9-]+\.supabase\.co$/.test(target.hostname) ||
                target.pathname !== '/auth/v1/authorize' ||
                target.username ||
                target.password ||
                target.port
              )
                throw new Error();
              window.location.assign(target.href);
            })
          }
          onResend={(email) =>
            void action(async () => {
              const result = await request<AuthNotice>(
                'resend',
                bootstrap?.csrf,
                { email },
              );
              setNotice(result.message);
            })
          }
        />
      )}
      {!loading && !bootstrap?.enabled && (
        <Button
          variant="outline"
          onClick={() => {
            setLoading(true);
            void load();
          }}
        >
          Try again
        </Button>
      )}
    </main>
  );
}
