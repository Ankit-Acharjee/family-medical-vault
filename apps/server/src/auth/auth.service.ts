import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import type { AuthConfig } from './auth.config.js';
import {
  challenge,
  digest,
  opaque,
  seal,
  unseal,
  validOpaque,
} from './auth.crypto.js';
import { AuthStore } from './auth.store.js';
import type { SessionTransaction, StoredSession } from './auth.store.js';
import {
  AuthProvider,
  ProviderUnavailableResponse,
} from './supabase.provider.js';
import type { ProviderSession } from './supabase.provider.js';
import { createHmac } from 'node:crypto';
import { validOrder } from './lifecycle.js';
import {
  ReauthFailedException,
  ReauthRequiredException,
} from './reauth.exception.js';
import { errorKind } from '../common/error-kind.js';
import type { TokenReason } from '../common/token-rejection.js';

type FlowKind = 'signup' | 'recover' | 'google' | 'reauth';
type Flow = {
  kind: FlowKind;
  verifier: string;
  state: string;
  email?: string;
  attemptOrder?: string;
  // Reauth only: digest of the session being confirmed and its provider subject.
  bind?: string;
  subject?: string;
};
type SignInMethod = 'password' | 'google';
type LoginSession = {
  kind: 'account' | 'recovery' | 'reactivation';
  generation: string;
  attemptOrder: string;
  provider: ProviderSession;
  until: number;
  idleUntil: number;
  // Last successful provider check (login or refresh), epoch milliseconds.
  refreshedAt?: number;
  // Last time a credential was actually presented; refreshes never move it.
  authenticatedAt?: number;
  method?: SignInMethod;
  // Random per sign-in; keeps the UI context stable across step-up rotation.
  context?: string;
};
type Outcome<T> = { value: T; error?: never } | { error: Error; value?: never };
const IDLE = 30 * 60_000;
const ABSOLUTE = 12 * 60 * 60_000;
const FLOW = 30 * 60_000;
// Account sessions re-check the provider (ban/revocation) at most this often.
// Local sign-out, lifecycle generation and expiry are still checked every request.
const PROVIDER_RECHECK = 5 * 60_000;
const ACTIVITY_WRITE = 60_000;
// Sensitive operations need a credential presented within this window.
export const STEP_UP = 10 * 60_000;
const REAUTH_FAILURES = 4;
function logKind(event: string, error: unknown) {
  process.stderr.write(
    `${JSON.stringify({ event, errorKind: errorKind(error) })}\n`,
  );
}

@Injectable()
export class AuthService implements OnModuleDestroy {
  readonly config: AuthConfig | null;
  private readonly cleanupTimer: NodeJS.Timeout | undefined;
  constructor(
    config: AuthConfig | null,
    private readonly store: AuthStore | null,
    private readonly provider: AuthProvider | null,
  ) {
    this.config = config;
    if (store) {
      this.cleanupTimer = setInterval(() => {
        void store.cleanup().catch(() => {
          /* No connection details in logs; expiry is enforced on every request. */
        });
      }, 60_000);
      this.cleanupTimer.unref();
    }
  }
  private ready() {
    if (!this.config || !this.store || !this.provider)
      throw new ServiceUnavailableException();
    return { config: this.config, store: this.store, provider: this.provider };
  }
  async onModuleDestroy() {
    clearInterval(this.cleanupTimer);
    await this.store?.close();
  }
  private record(
    id: string,
    payload: Flow | LoginSession,
    expiresAt: number,
  ): StoredSession {
    const { config } = this.ready();
    const idHash = digest(id);
    return {
      idHash,
      userId: 'provider' in payload ? payload.provider.user.id : null,
      issuer: 'provider' in payload ? config.providerUrl : null,
      generation: 'provider' in payload ? payload.generation : null,
      payload: seal(payload, config.encryptionKey, idHash),
      expiresAt: new Date(expiresAt),
    };
  }
  async limit(
    scope: string,
    subject: string,
    maximum: number,
    period = 15 * 60_000,
  ) {
    const { store } = this.ready();
    const bucket = Math.floor(Date.now() / period);
    try {
      return await store.limit(
        digest(`${scope}:${subject}:${bucket}`),
        new Date((bucket + 1) * period),
        maximum,
      );
    } catch {
      throw new ServiceUnavailableException();
    }
  }
  private async unlimit(scope: string, subject: string, period = 15 * 60_000) {
    const bucket = Math.floor(Date.now() / period);
    await this.ready().store.unlimit(digest(`${scope}:${subject}:${bucket}`));
  }
  async discard(id: string | undefined) {
    if (!validOpaque(id)) return;
    const { store } = this.ready();
    await store.locked(digest(id), async (_, tx) => tx.remove(digest(id)));
  }
  async login(email: string, password: string, previous?: string) {
    const { provider, store } = this.ready();
    const attemptOrder = await store.order();
    const session = await provider.login(email, password);
    await this.discard(previous);
    return this.issue(session, attemptOrder, false, 'password');
  }
  private async issue(
    provider: ProviderSession,
    attemptOrder: string,
    recovery: boolean,
    method: SignInMethod,
  ) {
    const { config, store } = this.ready();
    if (!validOrder(attemptOrder)) throw new UnauthorizedException();
    return store.identity(
      config.providerUrl,
      provider.user.id,
      async (state, tx) => {
        if (
          BigInt(attemptOrder) <= BigInt(state.generation) &&
          !(attemptOrder === '0' && state.generation === '0')
        )
          throw new UnauthorizedException();
        const id = opaque(),
          now = Date.now();
        const kind = recovery
          ? 'recovery'
          : state.deactivatedAt
            ? 'reactivation'
            : 'account';
        const until =
          now +
          (kind === 'recovery'
            ? 10 * 60_000
            : kind === 'reactivation'
              ? 5 * 60_000
              : ABSOLUTE);
        await tx.put(
          this.record(
            id,
            {
              kind,
              provider,
              generation: state.generation,
              attemptOrder,
              until,
              idleUntil: Math.min(until, now + IDLE),
              refreshedAt: now,
              authenticatedAt: now,
              method,
              context: opaque(),
            },
            until,
          ),
        );
        return id;
      },
    );
  }
  async begin(
    kind: Exclude<FlowKind, 'reauth'>,
    email = '',
    password?: string,
    previous?: string,
  ) {
    const { config, store, provider } = this.ready();
    await this.discard(previous);
    const id = opaque();
    const flow: Flow = {
      kind,
      verifier: opaque(),
      state: opaque(),
      attemptOrder: await store.order(),
      ...(email ? { email } : {}),
    };
    await store.insert(this.record(id, flow, Date.now() + FLOW));
    const redirect = `${config.origin}/api/auth/callback?state=${flow.state}`;
    if (kind === 'google')
      return { id, url: provider.google(redirect, challenge(flow.verifier)) };
    try {
      await provider.email(
        kind,
        email,
        redirect,
        challenge(flow.verifier),
        password,
      );
    } catch (error) {
      // Account-existence/verification/provider validation differences are hidden.
      if (!(error instanceof UnauthorizedException)) {
        await this.discard(id);
        throw error;
      }
    }
    return { id };
  }
  async resend(id: string | undefined, email: string) {
    const { config, store, provider } = this.ready();
    if (!validOpaque(id)) return;
    const result = await store.locked(
      digest(id),
      async (record): Promise<Outcome<void>> => {
        if (!record || record.expiresAt.getTime() <= Date.now())
          return { value: undefined };
        let flow: Flow;
        try {
          flow = unseal<Flow>(
            record.payload,
            config.encryptionKey,
            record.idHash,
          );
        } catch {
          return { value: undefined };
        }
        if (flow.kind !== 'signup' || flow.email !== email)
          return { value: undefined };
        try {
          await provider.email(
            'resend',
            email,
            `${config.origin}/api/auth/callback?state=${flow.state}`,
            challenge(flow.verifier),
          );
        } catch (error) {
          if (!(error instanceof UnauthorizedException))
            return { error: new ServiceUnavailableException() };
        }
        return { value: undefined };
      },
    );
    if (result.error) throw result.error;
  }
  async callback(
    id: string | undefined,
    code: unknown,
    state: unknown,
    previous?: string,
  ) {
    const { config, store, provider } = this.ready();
    if (
      !validOpaque(id) ||
      !validOpaque(state) ||
      typeof code !== 'string' ||
      code.length < 1 ||
      code.length > 2048
    )
      throw new UnauthorizedException();
    // Validate state before consuming; commit the one-time flow deletion before
    // calling the provider, so DB rollback cannot resurrect an exchanged flow.
    let rejected: TokenReason | null = null;
    const outcome = await store.locked(
      digest(id),
      async (record, tx): Promise<Outcome<Flow>> => {
        if (!record || record.expiresAt.getTime() <= Date.now()) {
          rejected = record ? 'expired' : 'unknown';
          return { error: new UnauthorizedException() };
        }
        let flow: Flow;
        try {
          flow = unseal<Flow>(
            record.payload,
            config.encryptionKey,
            record.idHash,
          );
        } catch {
          await tx.remove(record.idHash);
          rejected = 'unknown';
          return { error: new UnauthorizedException() };
        }
        if (
          !['signup', 'recover', 'google', 'reauth'].includes(flow.kind) ||
          flow.state !== state
        ) {
          rejected = 'unknown';
          return { error: new UnauthorizedException() };
        }
        await tx.remove(record.idHash);
        return { value: flow };
      },
    );
    if (outcome.error) {
      if (rejected) await store.rejected(rejected);
      throw outcome.error;
    }
    const flow = outcome.value;
    if (flow.kind === 'reauth') return this.finishReauth(flow, code, previous);
    const session = await provider.exchange(code, flow.verifier);
    if (flow.email && session.user.email.toLowerCase() !== flow.email)
      throw new UnauthorizedException();
    await this.discard(previous);
    const recovery = flow.kind === 'recover';
    const next = await this.issue(
      session,
      flow.attemptOrder ?? '0',
      recovery,
      flow.kind === 'google' ? 'google' : 'password',
    );
    return { id: next, recovery, reauth: false };
  }
  // The current session is kept on every failure; only a matching Google
  // confirmation for the same session and subject rotates it.
  private async finishReauth(flow: Flow, code: string, current?: string) {
    const { provider } = this.ready();
    let session: ProviderSession;
    try {
      session = await provider.exchange(code, flow.verifier);
    } catch {
      throw new ReauthFailedException();
    }
    if (
      !validOpaque(current) ||
      digest(current) !== flow.bind ||
      session.user.id !== flow.subject
    ) {
      await provider.logout(session.access_token).catch(() => undefined);
      throw new ReauthFailedException();
    }
    try {
      await this.session(current, 'account', async (s) => s);
      const next = await this.elevate(current, session, 'google');
      return { id: next, recovery: false, reauth: true };
    } catch {
      await provider.logout(session.access_token).catch(() => undefined);
      throw new ReauthFailedException();
    }
  }
  private async session<T>(
    id: string | undefined,
    kind: LoginSession['kind'] | readonly LoginSession['kind'][],
    work: (
      session: LoginSession,
      tx: SessionTransaction,
      hash: string,
    ) => Promise<T>,
    fresh?: number,
    recheck = true,
  ) {
    const { config, store, provider } = this.ready();
    if (!validOpaque(id)) throw new UnauthorizedException();
    const result = await store.locked(
      digest(id),
      async (record, tx): Promise<Outcome<T>> => {
        if (!record) return { error: new UnauthorizedException() };
        let session: LoginSession;
        try {
          session = unseal<LoginSession>(
            record.payload,
            config.encryptionKey,
            record.idHash,
          );
        } catch {
          await tx.remove(record.idHash);
          return { error: new UnauthorizedException() };
        }
        const kinds = Array.isArray(kind) ? kind : [kind];
        if (!kinds.includes(session.kind))
          return { error: new ForbiddenException() };
        const state = tx.lifecycle;
        if (
          !state ||
          record.issuer !== config.providerUrl ||
          record.userId !== session.provider?.user?.id ||
          record.generation !== session.generation ||
          !validOrder(session.generation) ||
          !validOrder(session.attemptOrder) ||
          state.generation !== session.generation ||
          (session.kind === 'account' && state.deactivatedAt) ||
          (session.kind === 'reactivation' && !state.deactivatedAt)
        ) {
          await tx.remove(record.idHash);
          return { error: new UnauthorizedException() };
        }
        if (
          record.expiresAt.getTime() <= Date.now() ||
          session.until <= Date.now() ||
          session.idleUntil <= Date.now()
        ) {
          await tx.remove(record.idHash);
          return { error: new UnauthorizedException() };
        }
        const now = Date.now();
        // Before the refresh block: its catch deletes the session on any error.
        if (
          fresh !== undefined &&
          !(
            typeof session.authenticatedAt === 'number' &&
            session.authenticatedAt <= now &&
            now - session.authenticatedAt < fresh
          )
        )
          return { error: new ReauthRequiredException() };
        const recent =
          !recheck ||
          (session.kind === 'account' &&
            typeof session.refreshedAt === 'number' &&
            session.refreshedAt <= now &&
            now - session.refreshedAt < PROVIDER_RECHECK);
        try {
          if (!recent) {
            // Serialize refresh under a database row lock across all API processes.
            // Refresh checks the provider session and ban status, not just JWT expiry.
            const refreshed = await provider.refresh(
              session.provider.refresh_token,
            );
            if (refreshed.user.id !== session.provider.user.id)
              throw new UnauthorizedException();
            session.provider = refreshed;
            session.refreshedAt = Date.now();
            // Account/recovery probes verify liveness without extending inactivity.
            // Future protected business operations must explicitly record activity.
            await tx.put(this.record(id, session, session.until));
          }
          return { value: await work(session, tx, record.idHash) };
        } catch (error) {
          // A provider 429 refused the refresh before rotating the token; keep
          // the session and let the client retry later.
          if (error instanceof ProviderUnavailableResponse)
            return { error: new ServiceUnavailableException() };
          // A timeout could have rotated the refresh token. Require a fresh login
          // rather than reusing an uncertain token after an interrupted operation.
          await tx.remove(record.idHash);
          return {
            error:
              error instanceof UnauthorizedException ||
              error instanceof ForbiddenException
                ? error
                : new ServiceUnavailableException(),
          };
        }
      },
    );
    if (result.error) throw result.error;
    return result.value;
  }
  private contextId(
    session: Pick<LoginSession, 'context' | 'provider'>,
    binding: string,
  ) {
    return createHmac('sha256', this.config!.encryptionKey)
      .update(
        `ui-context\0${session.context ?? binding}\0${session.provider.user.id}`,
      )
      .digest('base64url');
  }
  account(id: string | undefined) {
    return this.session(
      id,
      ['account', 'reactivation'],
      async (session, _tx, binding) => ({
        email: session.provider.user.email,
        // Non-authorizing UI identity; changes on each sign-in (not on step-up)
        // and cannot reveal a provider subject, session cookie or reusable token.
        contextId: this.contextId(session, binding),
        reauthMethod: session.method ?? 'password',
        ...(session.kind === 'reactivation'
          ? { status: 'deactivated' as const }
          : {}),
      }),
    );
  }
  // Internal account linkage uses the provider's stable subject, never email.
  // Sensitive operations pass fresh: true and need a recent credential.
  principal(
    id: string | undefined,
    activity = false,
    options: { fresh?: boolean } = {},
  ) {
    return this.session(
      id,
      'account',
      async (session, tx) => {
        if (activity) {
          // Extend inactivity at most once a minute: idle expiry may fire up to
          // 60 s early, but most requests skip a session write.
          const idleUntil = Math.min(session.until, Date.now() + IDLE);
          if (idleUntil - session.idleUntil >= ACTIVITY_WRITE) {
            session.idleUntil = idleUntil;
            await tx.put(this.record(id!, session, session.until));
          }
        }
        return {
          issuer: this.config!.providerUrl,
          subject: session.provider.user.id,
          ...(session.generation === '0'
            ? {}
            : { authGeneration: session.generation }),
        };
      },
      options.fresh ? STEP_UP : undefined,
    );
  }
  recovery(id: string | undefined) {
    return this.session(id, 'recovery', async () => true);
  }
  async deactivate(id: string | undefined, contextId: string) {
    const verified = await this.session(
      id,
      'account',
      async (session) => session,
      STEP_UP,
    );
    const { config, store } = this.ready();
    await store.identity(
      config.providerUrl,
      verified.provider.user.id,
      async (state, tx) => {
        if (contextId !== this.contextId(verified, digest(id!)))
          throw new ForbiddenException();
        const row = await tx.read(digest(id!));
        const current = row
          ? unseal<LoginSession>(row.payload, config.encryptionKey, row.idHash)
          : null;
        if (
          !row ||
          row.expiresAt.getTime() <= Date.now() ||
          !current ||
          current.kind !== verified.kind ||
          row.issuer !== config.providerUrl ||
          row.userId !== verified.provider.user.id ||
          current.provider.user.id !== verified.provider.user.id ||
          current.generation !== state.generation ||
          row.generation !== state.generation ||
          current.until <= Date.now() ||
          current.idleUntil <= Date.now() ||
          state.deactivatedAt ||
          state.generation !== verified.generation
        )
          throw new UnauthorizedException();
        await tx.transition('deactivated');
      },
    );
  }
  async reactivate(id: string | undefined, contextId: string) {
    const verified = await this.session(
      id,
      'reactivation',
      async (session) => session,
    );
    const { config, store } = this.ready();
    return store.identity(
      config.providerUrl,
      verified.provider.user.id,
      async (state, tx) => {
        if (contextId !== this.contextId(verified, digest(id!)))
          throw new ForbiddenException();
        const row = await tx.read(digest(id!));
        const current = row
          ? unseal<LoginSession>(row.payload, config.encryptionKey, row.idHash)
          : null;
        if (
          !row ||
          row.expiresAt.getTime() <= Date.now() ||
          !current ||
          current.kind !== verified.kind ||
          row.issuer !== config.providerUrl ||
          row.userId !== verified.provider.user.id ||
          current.provider.user.id !== verified.provider.user.id ||
          current.generation !== state.generation ||
          row.generation !== state.generation ||
          current.until <= Date.now() ||
          current.idleUntil <= Date.now() ||
          !state.deactivatedAt ||
          state.generation !== verified.generation ||
          !validOrder(current.attemptOrder) ||
          BigInt(current.attemptOrder) <= BigInt(state.generation)
        )
          throw new UnauthorizedException();
        const next = await tx.transition('reactivated'),
          nextId = opaque(),
          now = Date.now();
        await tx.put(
          this.record(
            nextId,
            {
              ...current,
              kind: 'account',
              context: opaque(),
              generation: next.generation,
              until: now + ABSOLUTE,
              idleUntil: now + IDLE,
            },
            now + ABSOLUTE,
          ),
        );
        return nextId;
      },
    );
  }
  async reset(id: string | undefined, password: string) {
    const { config, provider, store } = this.ready();
    await this.session(id, 'recovery', async (current) => current);
    // Commit invalidation BEFORE any password change or logout request. If this
    // fails, no provider side effect occurs; if the provider times out afterwards,
    // all prior app cookies and this recovery have already been invalidated.
    const consumed = await store.takeUser(digest(id!));
    if (!consumed) throw new UnauthorizedException();
    const session = unseal<LoginSession>(
      consumed.payload,
      config.encryptionKey,
      consumed.idHash,
    );
    if (
      session.kind !== 'recovery' ||
      session.until <= Date.now() ||
      session.idleUntil <= Date.now()
    )
      throw new UnauthorizedException();
    await provider.password(session.provider.access_token, password);
    try {
      await provider.logout(session.provider.access_token, true);
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
    }
  }
  // Rotates the session id on privilege elevation (no fixation) and records
  // the fresh credential use; expiry and lifecycle binding are unchanged.
  private async elevate(
    id: string,
    next: ProviderSession,
    method: SignInMethod,
  ) {
    const { config, store, provider } = this.ready();
    const result = await store.identity(
      config.providerUrl,
      next.user.id,
      async (state, tx) => {
        const row = await tx.read(digest(id));
        let current: LoginSession | null;
        try {
          current = row
            ? unseal<LoginSession>(
                row.payload,
                config.encryptionKey,
                row.idHash,
              )
            : null;
        } catch {
          current = null;
        }
        const now = Date.now();
        if (
          !row ||
          !current ||
          row.expiresAt.getTime() <= now ||
          current.kind !== 'account' ||
          row.issuer !== config.providerUrl ||
          row.userId !== next.user.id ||
          current.provider.user.id !== next.user.id ||
          current.generation !== state.generation ||
          row.generation !== state.generation ||
          current.until <= now ||
          current.idleUntil <= now ||
          state.deactivatedAt
        )
          throw new UnauthorizedException();
        await tx.remove(row.idHash);
        const nextId = opaque();
        await tx.put(
          this.record(
            nextId,
            {
              ...current,
              provider: next,
              refreshedAt: now,
              authenticatedAt: now,
              method,
            },
            current.until,
          ),
        );
        return { id: nextId, previous: current.provider.access_token };
      },
    );
    await provider.logout(result.previous).catch(() => undefined);
    return result.id;
  }
  async reauthenticate(id: string | undefined, password: string) {
    const { config, provider } = this.ready();
    const verified = await this.session(id, 'account', async (s) => s);
    let next: ProviderSession | null = null;
    try {
      next = await provider.login(verified.provider.user.email, password);
    } catch (error) {
      // A 429 or outage is not a wrong password: keep the session, count nothing.
      if (!(error instanceof UnauthorizedException))
        throw error instanceof ServiceUnavailableException
          ? error
          : new ServiceUnavailableException();
    }
    if (!next || next.user.id !== verified.provider.user.id) {
      if (next) await provider.logout(next.access_token).catch(() => undefined);
      const allowed = await this.limit(
        'reauth',
        digest(`${config.providerUrl}\0${verified.provider.user.id}`),
        REAUTH_FAILURES,
      );
      if (!allowed) {
        await this.logout(id).catch(() => undefined);
        throw new UnauthorizedException();
      }
      throw new ReauthFailedException();
    }
    try {
      const rotated = await this.elevate(id!, next, 'password');
      await this.unlimit(
        'reauth',
        digest(`${config.providerUrl}\0${verified.provider.user.id}`),
      ).catch(() => undefined);
      return rotated;
    } catch (error) {
      await provider.logout(next.access_token).catch(() => undefined);
      throw error instanceof UnauthorizedException
        ? error
        : new ServiceUnavailableException();
    }
  }
  async beginReauth(id: string | undefined, previous?: string) {
    const { config, store, provider } = this.ready();
    const verified = await this.session(id, 'account', async (s) => s);
    await this.discard(previous);
    const flowId = opaque();
    const flow: Flow = {
      kind: 'reauth',
      verifier: opaque(),
      state: opaque(),
      bind: digest(id!),
      subject: verified.provider.user.id,
    };
    await store.insert(this.record(flowId, flow, Date.now() + STEP_UP));
    const redirect = `${config.origin}/api/auth/callback?state=${flow.state}`;
    return {
      id: flowId,
      url: provider.google(redirect, challenge(flow.verifier), true),
    };
  }
  // Ends every app session for this person. The session is checked locally,
  // and the generation bump commits before any provider call, so a provider
  // outage can neither block it nor leave a session usable.
  async logoutAll(id: string | undefined) {
    const { config, provider, store } = this.ready();
    await this.session(id, 'account', async (s) => s, undefined, false);
    const consumed = await store.takeUser(digest(id!));
    if (!consumed) throw new UnauthorizedException();
    let session: LoginSession;
    try {
      session = unseal<LoginSession>(
        consumed.payload,
        config.encryptionKey,
        consumed.idHash,
      );
    } catch {
      return;
    }
    try {
      try {
        await provider.logout(session.provider.access_token, true);
      } catch (error) {
        if (!(error instanceof UnauthorizedException)) throw error;
        // The access token may have expired; refresh once and retry.
        const refreshed = await provider.refresh(
          session.provider.refresh_token,
        );
        await provider.logout(refreshed.access_token, true);
      }
    } catch (error) {
      if (!(error instanceof UnauthorizedException))
        logKind('auth_global_logout_failed', error);
    }
  }
  async logout(id: string | undefined) {
    const { config, store, provider } = this.ready();
    if (!validOpaque(id)) return;
    const record = await store.take(digest(id));
    if (!record) return;
    let session: LoginSession;
    try {
      session = unseal<LoginSession>(
        record.payload,
        config.encryptionKey,
        record.idHash,
      );
    } catch {
      return;
    }
    if (!session.provider) return;
    try {
      await provider.logout(session.provider.access_token);
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
    }
  }
}
