import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

export type LifecycleState = {
  issuer: string;
  subject: string;
  generation: string;
  deactivatedAt: Date | null;
};
export type LifecycleTransition =
  'deactivated' | 'reactivated' | 'sessions.revoked';
export const validOrder = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^(0|[1-9][0-9]{0,18})$/.test(value) &&
  BigInt(value) <= 9223372036854775807n;

export async function lockLifecycle(
  db: Prisma.TransactionClient,
  issuer: string,
  subject: string,
  exclusive = false,
) {
  const key = 'auth-lifecycle:' + JSON.stringify([issuer, subject]);
  if (exclusive)
    await db.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${key},0))`;
  else
    await db.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock_shared(hashtextextended(${key},0))`;
}
export async function readLifecycle(
  db: Prisma.TransactionClient,
  issuer: string,
  subject: string,
) {
  const [row] = await db.$queryRaw<
    LifecycleState[]
  >`SELECT issuer,subject,generation::text AS generation,deactivated_at AS "deactivatedAt" FROM fmv.auth_lifecycle WHERE issuer=${issuer} AND subject=${subject}`;
  return row ?? { issuer, subject, generation: '0', deactivatedAt: null };
}
// Called inside the same business transaction as authorization and mutation.
// Missing generations are legacy/pristine contexts only, never post-transition authority.
export async function assertActivePrincipal(
  db: Prisma.TransactionClient,
  principal: {
    issuer: string;
    subject: string;
    authGeneration?: string;
  },
) {
  await lockActivePrincipal(db, principal);
  const state = await readLifecycle(db, principal.issuer, principal.subject);
  assertActiveState(principal, state);
}
// Split form for callers that fold the lifecycle read into a combined query:
// the shared lock must be taken in its own statement first, so the later
// READ COMMITTED statement snapshots after any in-flight transition commits.
export async function lockActivePrincipal(
  db: Prisma.TransactionClient,
  principal: { issuer: string; subject: string; authGeneration?: string },
) {
  if (
    !validOrder(principal.authGeneration ?? '0') ||
    !principal.issuer ||
    !principal.subject
  )
    throw new NotFoundException();
  await lockLifecycle(db, principal.issuer, principal.subject);
}
export function assertActiveState(
  principal: { authGeneration?: string },
  state: Pick<LifecycleState, 'generation' | 'deactivatedAt'>,
) {
  if (
    state.deactivatedAt ||
    state.generation !== (principal.authGeneration ?? '0')
  )
    throw new NotFoundException();
}
