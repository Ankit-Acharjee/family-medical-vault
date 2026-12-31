import { NotFoundException } from '@nestjs/common';
import { errorKind } from './error-kind.js';

export type TokenSurface =
  | 'caregiver.invitation'
  | 'profile.activation'
  | 'temporary.link'
  | 'emergency.qr'
  | 'auth.link';
export type TokenReason =
  | 'unknown'
  | 'expired'
  | 'revoked'
  | 'consumed'
  | 'superseded'
  | 'not_permitted';
type Executor = {
  $executeRaw: (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => PromiseLike<number>;
};

// Indistinguishable from any other 404 for the client; only the audit sees why.
export class TokenRejection extends NotFoundException {
  recorded = false;
  constructor(
    readonly surface: TokenSurface,
    readonly reason: TokenReason,
    readonly targetId: string | null = null,
    readonly patientId: string | null = null,
  ) {
    super();
  }
}

export function lifecycleReason(
  row: { state?: string; revokedAt?: Date | null; expiresAt: Date },
  now: Date,
  live: readonly string[] = [],
): TokenReason | null {
  if (row.state === 'revoked' || row.revokedAt) return 'revoked';
  if (row.state !== undefined && !live.includes(row.state)) return 'consumed';
  if (row.expiresAt <= now) return 'expired';
  return null;
}

// Runs after the business transaction has rolled back, on its own statement.
// Best effort: never changes the response and logs only a value-free kind.
export async function recordTokenRejection(
  db: Executor | null,
  error: unknown,
): Promise<void> {
  if (!(error instanceof TokenRejection) || error.recorded || !db) return;
  error.recorded = true;
  try {
    await db.$executeRaw`INSERT INTO fmv.token_rejections(surface,reason,target_id,patient_id,window_start) VALUES(${error.surface},${error.reason},${error.targetId}::uuid,${error.patientId}::uuid,date_trunc('minute',statement_timestamp())) ON CONFLICT ON CONSTRAINT token_rejections_key DO UPDATE SET count=LEAST(fmv.token_rejections.count+1,1000000)`;
  } catch (failure) {
    process.stderr.write(
      `${JSON.stringify({ event: 'token_rejection_audit_failed', errorKind: errorKind(failure) })}\n`,
    );
  }
}

export async function rejectToken(
  db: Executor | null,
  surface: TokenSurface,
  reason: TokenReason,
  targetId: string | null = null,
  patientId: string | null = null,
): Promise<never> {
  const error = new TokenRejection(surface, reason, targetId, patientId);
  await recordTokenRejection(db, error);
  throw error;
}
