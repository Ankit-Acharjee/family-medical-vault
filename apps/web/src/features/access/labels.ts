import type { PermissionAction, PermissionScope } from '@fmv/contracts';

export const actionLabels: Record<PermissionAction, string> = {
  view: 'See records',
  upload: 'Add records',
  edit: 'Make changes',
  export: 'Download and share',
  manage: 'Manage who has access',
};

export function actionList(actions: PermissionAction[]) {
  return actions.map((a) => actionLabels[a]).join(', ');
}

export function scopeText(scope: PermissionScope, name: string | null) {
  if (scope.kind === 'patient') return 'Everything';
  if (scope.kind === 'category')
    return name
      ? `All ${name}${/s$/i.test(name) ? '' : ' records'}`
      : 'One category';
  return name ?? 'One document';
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

export function friendlyDate(iso: string) {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? 'an unknown date' : dateFormat.format(time);
}

export function linkExpiry(iso: string, now = Date.now()) {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return 'Link expiry unknown';
  const left = time - now;
  if (left <= 0) return 'Link expired';
  const days = Math.round(left / 86_400_000);
  const when =
    days >= 1
      ? relative.format(days, 'day')
      : relative.format(Math.max(1, Math.round(left / 3_600_000)), 'hour');
  return `Link works until ${friendlyDate(iso)} (${when})`;
}

export function accessLasts(expiresAt: string | null) {
  return expiresAt
    ? `Access ends ${friendlyDate(expiresAt)}`
    : 'Access lasts until you remove it';
}

export const linkLifetimes = [
  { hours: 24, label: '1 day' },
  { hours: 72, label: '3 days' },
  { hours: 168, label: '7 days' },
] as const;

const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function fnv(text: string, seed: number) {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

// Same input on both screens gives the same short code, so people can compare it aloud.
export function checkCode(personId: string) {
  const id = personId.toLowerCase();
  const a = fnv(id, 2166136261),
    b = fnv(id, 0x9e3779b9);
  const bits = [a, a >>> 5, a >>> 10, b, b >>> 5, b >>> 10];
  const chars = bits.map((n) => alphabet[n & 31]).join('');
  return `${chars.slice(0, 3)}-${chars.slice(3)}`;
}
