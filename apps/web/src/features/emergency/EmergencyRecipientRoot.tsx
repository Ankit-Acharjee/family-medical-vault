import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Moon, Sun, ShieldCheck } from 'lucide-react';
import { isEmergencyQrPublic } from '@fmv/contracts';
import type { EmergencyQrPublic } from '@fmv/contracts';
import { Button } from '../../components/ui/button';
import { useTheme } from '../../hooks/use-theme';
import { sharingJson } from '../sharing/api';
import { ManualApiError } from '../manual-readings/api';
type Incoming = { active: boolean; token: string | null };
export function parseEmergencyQr(hash: string): Incoming {
  if (hash === '#emergency') return { active: true, token: null };
  if (!hash.startsWith('#emergency?')) return { active: false, token: null };
  const params = new URLSearchParams(hash.slice('#emergency?'.length)),
    token = params.get('token');
  return {
    active: true,
    token:
      [...params.keys()].length === 1 &&
      !!token &&
      /^[A-Za-z0-9_-]{43}$/.test(token)
        ? token
        : null,
  };
}
function consume() {
  const value = parseEmergencyQr(window.location.hash);
  if (value.active)
    window.history.replaceState(
      null,
      '',
      window.location.pathname + '#emergency',
    );
  return value;
}
let initial: Incoming | null = consume();
export function EmergencyRecipientRoot({ children }: { children: ReactNode }) {
  const [incoming, setIncoming] = useState<Incoming>(
    initial ?? { active: false, token: null },
  );
  useEffect(() => {
    initial = null;
    const change = () => setIncoming(consume());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  return incoming.active ? (
    <EmergencyRecipient
      key={incoming.token ?? 'missing'}
      token={incoming.token}
      onExit={() => {
        setIncoming({ active: false, token: null });
        window.location.hash = 'auth-login';
      }}
    />
  ) : (
    children
  );
}
const labels = {
  contactName: 'Emergency contact name',
  contactRelationship: 'Relationship',
  contactPhone: 'Contact phone',
};
function EmergencyRecipient({
  token,
  onExit,
}: {
  token: string | null;
  onExit: () => void;
}) {
  const { theme, toggleTheme } = useTheme(),
    [value, setValue] = useState<EmergencyQrPublic | null>(null),
    [phase, setPhase] = useState<
      'idle' | 'loading' | 'ready' | 'failed' | 'denied'
    >(token ? 'idle' : 'denied');
  const controller = useRef<AbortController | null>(null),
    active = useRef(false),
    generation = useRef(0);
  const clear = () => {
    controller.current?.abort();
    controller.current = null;
    generation.current++;
    active.current = false;
    setValue(null);
  };
  useEffect(
    () => () => {
      controller.current?.abort();
      generation.current++;
    },
    [],
  );
  async function open() {
    if (!token || controller.current) return;
    const abort = new AbortController(),
      version = ++generation.current;
    controller.current = abort;
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, 15000);
    setValue(null);
    setPhase('loading');
    try {
      const result = await sharingJson(
        '/api/sharing/emergency',
        { token },
        abort.signal,
      );
      abort.signal.throwIfAborted();
      if (version !== generation.current) return;
      if (!isEmergencyQrPublic(result)) throw Error('Invalid public response');
      if (Date.parse(result.expiresAt) <= Date.now()) {
        setPhase('denied');
        return;
      }
      active.current = true;
      setValue(result);
      setPhase('ready');
    } catch (error) {
      if (
        (!abort.signal.aborted || timedOut) &&
        version === generation.current
      ) {
        setValue(null);
        setPhase(
          error instanceof ManualApiError &&
            [400, 401, 403, 404].includes(error.status)
            ? 'denied'
            : 'failed',
        );
      }
    } finally {
      window.clearTimeout(timer);
      if (controller.current === abort) controller.current = null;
    }
  }
  useEffect(() => {
    document.title = 'Emergency contact | Family Medical Vault';
    document.getElementById('emergency-public-title')?.focus();
  }, []);
  useEffect(() => {
    if (phase === 'ready' || phase === 'denied')
      document.getElementById('emergency-public-title')?.focus();
  }, [phase]);
  useEffect(() => {
    if (!value) return;
    const timer = window.setTimeout(
      () => {
        clear();
        setPhase('denied');
      },
      Math.max(0, Date.parse(value.expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [value]);
  useEffect(() => {
    const check = () => {
      if (!active.current && !controller.current) return;
      clear();
      if (document.visibilityState === 'visible') void open();
      else setPhase('idle');
    };
    const timer = window.setInterval(check, 60000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
    // Token identity is fixed by the keyed root; recheck never keeps old contact values visible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  return (
    <main className="auth-screen">
      <div className="auth-theme">
        <Button
          variant="ghost"
          size="icon"
          aria-label={
            theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'
          }
          onClick={toggleTheme}
        >
          {theme === 'light' ? (
            <Moon aria-hidden="true" />
          ) : (
            <Sun aria-hidden="true" />
          )}
        </Button>
      </div>
      <section className="auth-panel" aria-labelledby="emergency-public-title">
        <ShieldCheck aria-hidden="true" className="text-primary" />
        <h1 id="emergency-public-title" tabIndex={-1}>
          Emergency contact
        </h1>
        <p>
          Only the contact fields explicitly shared by the profile owner are
          available here. This is not a verified medical record.
        </p>
        {phase === 'ready' && value ? (
          <>
            <p className="text-sm text-muted-foreground">
              Owner-reported · Expires{' '}
              {new Date(value.expiresAt).toLocaleString()}
            </p>
            <dl className="grid gap-4">
              {Object.entries(value.fields).map(([key, text]) => (
                <div key={key} className="min-w-0">
                  <dt className="text-sm text-muted-foreground">
                    {labels[key as keyof typeof labels]}
                  </dt>
                  <dd className="break-words">{text}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : phase === 'denied' ? (
          <p role="alert">
            This emergency link is unavailable, expired or revoked.
          </p>
        ) : phase === 'loading' ? (
          <p role="status">Checking emergency access…</p>
        ) : (
          <>
            <p role={phase === 'failed' ? 'alert' : undefined}>
              {phase === 'failed'
                ? 'Emergency access could not be checked. Try again.'
                : 'Anyone holding this link may view the selected contact details until it expires or is revoked.'}
            </p>
            <Button onClick={() => void open()}>
              {phase === 'failed' ? 'Try again' : 'Open emergency contact'}
            </Button>
          </>
        )}
        <Button
          variant="outline"
          onClick={() => {
            clear();
            onExit();
          }}
        >
          Return to app
        </Button>
      </section>
    </main>
  );
}
