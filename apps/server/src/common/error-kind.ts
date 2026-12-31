import { HttpException } from '@nestjs/common';

const name = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

// Value-free label only: messages can contain SQL values, URLs or records.
export function errorKind(error: unknown): string {
  const value = error as { code?: unknown; errorCode?: unknown } | null;
  if (!(error instanceof HttpException)) {
    for (const code of [value?.code, value?.errorCode]) {
      if (typeof code !== 'string') continue;
      if (/^P\d{4}$/.test(code)) return `prisma:${code}`;
      if (/^[0-9A-Z]{5}$/.test(code) && /\d/.test(code))
        return `sqlstate:${code}`;
      if (/^[A-Z][A-Z0-9_]{1,40}$/.test(code)) return `code:${code}`;
    }
  }
  const constructor = (error as { constructor?: { name?: unknown } } | null)
    ?.constructor?.name;
  return typeof constructor === 'string' && name.test(constructor)
    ? constructor
    : 'Error';
}
