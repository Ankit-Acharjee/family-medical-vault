import { clsx } from 'clsx';
import type { ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** "12 Mar 2025" for a YYYY-MM-DD calendar day, kept in local calendar terms. */
export function friendlyDay(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return isoDate;
  return new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
  ).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** Recorded wall-clock time with its own offset, never converted to local time. */
export function friendlyRecordedTime(value: string): string {
  const m =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!m) return value;
  return `${friendlyDay(m[1]!)}, ${m[2]} ${m[3] === 'Z' ? 'UTC' : `(UTC${m[3]})`}`;
}
