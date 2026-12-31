import { randomBytes } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { AuthStore } from '../../dist/auth/auth.store.js';
import { AuthProvider } from '../../dist/auth/supabase.provider.js';
import { AuthService } from '../../dist/auth/auth.service.js';
import { challenge, seal, unseal } from '../../dist/auth/auth.crypto.js';

export const config = {
  origin: 'http://localhost:5173',
  providerUrl: 'https://fixture.supabase.co',
  publicKey: 'sb_publishable_fixture',
  encryptionKey: randomBytes(32),
  databaseUrl: 'unused',
  secure: false,
};
export class MemoryStore extends AuthStore {
  rows = new Map();
  lifecycles = new Map();
  serial = 0n;
  counters = new Map();
  queue = Promise.resolve();
  async exclusive(run) {
    const previous = this.queue;
    let release;
    this.queue = new Promise((done) => {
      release = done;
    });
    await previous;
    const rows = globalThis.structuredClone(this.rows),
      lifecycles = globalThis.structuredClone(this.lifecycles);
    try {
      return await run();
    } catch (error) {
      this.rows = rows;
      this.lifecycles = lifecycles;
      // Like a PostgreSQL sequence, allocated order values survive rollback.
      throw error;
    } finally {
      release();
    }
  }
  nextOrder() {
    this.serial++;
    return this.serial.toString();
  }
  async order() {
    return this.exclusive(() => this.nextOrder());
  }
  lifecycle(issuer, subject) {
    return globalThis.structuredClone(
      this.lifecycles.get(JSON.stringify([issuer, subject])) ?? {
        issuer,
        subject,
        generation: '0',
        deactivatedAt: null,
      },
    );
  }
  transaction(issuer, subject) {
    const bound = typeof issuer === 'string' && typeof subject === 'string';
    const readState = () => this.lifecycle(issuer, subject);
    return {
      get lifecycle() {
        return bound ? readState() : null;
      },
      put: async (row) => {
        this.rows.set(row.idHash, globalThis.structuredClone(row));
      },
      read: async (hash) =>
        globalThis.structuredClone(this.rows.get(hash) ?? null),
      remove: async (hash) => {
        this.rows.delete(hash);
      },
      removeUser: async (user) => {
        for (const [hash, row] of this.rows)
          if (
            row.userId === user &&
            (bound ? row.issuer === issuer : row.issuer == null)
          )
            this.rows.delete(hash);
      },
      transition: async (kind) => {
        if (
          !bound ||
          !['deactivated', 'reactivated', 'sessions.revoked'].includes(kind)
        )
          throw Error('Invalid synthetic lifecycle transition');
        const current = this.lifecycle(issuer, subject);
        if (
          (kind === 'deactivated' && current.deactivatedAt !== null) ||
          (kind === 'reactivated' && current.deactivatedAt === null)
        )
          throw Error('Invalid synthetic lifecycle transition');
        const next = {
          ...current,
          generation: this.nextOrder(),
          deactivatedAt:
            kind === 'reactivated'
              ? null
              : kind === 'deactivated'
                ? (current.deactivatedAt ?? new Date())
                : current.deactivatedAt,
        };
        this.lifecycles.set(JSON.stringify([issuer, subject]), next);
        for (const [hash, row] of this.rows)
          if (row.issuer === issuer && row.userId === subject)
            this.rows.delete(hash);
        return globalThis.structuredClone(next);
      },
    };
  }
  async identity(issuer, subject, run) {
    return this.exclusive(async () => {
      const state = this.lifecycle(issuer, subject);
      this.lifecycles.set(JSON.stringify([issuer, subject]), state);
      return run(
        globalThis.structuredClone(state),
        this.transaction(issuer, subject),
      );
    });
  }
  async insert(row) {
    return this.exclusive(() => {
      if (this.rows.has(row.idHash))
        throw Object.assign(
          Error('Synthetic session identity already exists'),
          { code: '23505' },
        );
      this.rows.set(row.idHash, globalThis.structuredClone(row));
    });
  }
  async read(hash) {
    return this.exclusive(() =>
      globalThis.structuredClone(this.rows.get(hash) ?? null),
    );
  }
  async locked(hash, run) {
    return this.exclusive(() => {
      const row = globalThis.structuredClone(this.rows.get(hash) ?? null);
      return run(row, this.transaction(row?.issuer, row?.userId));
    });
  }
  async limit(id, _until, max) {
    const count = (this.counters.get(id) ?? 0) + 1;
    this.counters.set(id, count);
    return count <= max;
  }
  async unlimit(id) {
    this.counters.delete(id);
  }
  async take(idHash) {
    return this.locked(idHash, async (row, tx) => {
      await tx.remove(idHash);
      return row;
    });
  }
  async takeUser(idHash) {
    return this.exclusive(async () => {
      const row = globalThis.structuredClone(this.rows.get(idHash) ?? null);
      if (!row?.userId || row.expiresAt.getTime() <= Date.now()) return null;
      const tx = this.transaction(row.issuer, row.userId);
      if (row.issuer != null) {
        if (
          typeof row.generation !== 'string' ||
          tx.lifecycle.generation !== row.generation
        )
          return null;
        await tx.transition('sessions.revoked');
      } else await tx.removeUser(row.userId);
      return row;
    });
  }
  async close() {}
  async cleanup() {}
}
export class FakeProvider extends AuthProvider {
  tokens = new Map();
  codes = new Map();
  sent = [];
  serial = 0;
  failure = null;
  passwordFailure = null;
  passwordCalls = 0;
  mint(email = 'fixture@example.test', id = 'fixture-user') {
    const n = ++this.serial;
    const session = {
      access_token: `synthetic-access-${n}`,
      refresh_token: `synthetic-refresh-${n}`,
      user: { id, email, email_confirmed_at: '2026-11-05T00:00:00Z' },
    };
    this.tokens.set(session.refresh_token, session);
    return session;
  }
  async login(email) {
    if (this.failure) throw this.failure;
    return this.mint(email);
  }
  async refresh(token) {
    if (this.failure) throw this.failure;
    const previous = this.tokens.get(token);
    if (!previous) throw new UnauthorizedException();
    this.tokens.delete(token);
    await new Promise((r) => globalThis.setTimeout(r, 1));
    return this.mint(previous.user.email, previous.user.id);
  }
  async exchange(code, verifier) {
    if (this.failure) throw this.failure;
    const item = this.codes.get(code);
    if (!item || item.challenge !== challenge(verifier))
      throw new UnauthorizedException();
    this.codes.delete(code);
    return this.mint(item.email);
  }
  async email(kind, email, redirect, challenge) {
    if (this.failure) throw this.failure;
    this.sent.push({ kind, email, redirect, challenge });
  }
  google(redirect, challenge) {
    this.sent.push({
      kind: 'google',
      email: 'fixture@example.test',
      redirect,
      challenge,
    });
    return `https://fixture.supabase.co/auth/v1/authorize?redirect_to=${encodeURIComponent(redirect)}&code_challenge=${challenge}`;
  }
  async logout(access, global) {
    if (this.failure) throw this.failure;
    for (const [key, value] of this.tokens)
      if (global || value.access_token === access) this.tokens.delete(key);
  }
  async password() {
    this.passwordCalls++;
    if (this.passwordFailure) throw this.passwordFailure;
  }
  issue(flow, email = 'fixture@example.test') {
    const code = `synthetic-code-${++this.serial}`;
    this.codes.set(code, { challenge: challenge(flow.verifier), email });
    return code;
  }
}
export function fixture() {
  const store = new MemoryStore();
  const provider = new FakeProvider();
  const auth = new AuthService(config, store, provider);
  return {
    store,
    provider,
    auth,
    decode: (row) => unseal(row.payload, config.encryptionKey, row.idHash),
    // Ages every stored session past the provider re-check window.
    staleProviderCheck: () => staleProviderCheck(store),
  };
}
export function staleProviderCheck(store) {
  for (const row of store.rows.values()) {
    let data;
    try {
      data = unseal(row.payload, config.encryptionKey, row.idHash);
    } catch {
      continue;
    }
    if (typeof data.refreshedAt !== 'number') continue;
    data.refreshedAt = Date.now() - 6 * 60_000;
    row.payload = seal(data, config.encryptionKey, row.idHash);
  }
}
