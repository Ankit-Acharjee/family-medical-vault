import { ForbiddenException } from '@nestjs/common';

export const reauthCodes = ['REAUTH_REQUIRED', 'REAUTH_FAILED'] as const;
export type ReauthCode = (typeof reauthCodes)[number];

// Machine codes only; the filter forwards these and nothing else from a 403.
export class ReauthRequiredException extends ForbiddenException {
  constructor() {
    super({ code: 'REAUTH_REQUIRED' satisfies ReauthCode });
  }
}
export class ReauthFailedException extends ForbiddenException {
  constructor() {
    super({ code: 'REAUTH_FAILED' satisfies ReauthCode });
  }
}
