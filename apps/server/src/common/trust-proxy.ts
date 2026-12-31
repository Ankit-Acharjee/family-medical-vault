import { isIP } from 'node:net';

const keywords = new Set(['loopback', 'linklocal', 'uniquelocal']);

export class InvalidTrustProxyError extends Error {}

// TRUST_PROXY: hop count 0-3, Express subnet keywords, or IP/CIDR list.
export function trustProxySetting(
  value: string | undefined,
  production = false,
): number | string[] | undefined {
  if (value === undefined || value.trim() === '') {
    // Unset behind a proxy would put every user in one rate-limit bucket.
    if (production) throw new InvalidTrustProxyError('TRUST_PROXY is required');
    return undefined;
  }
  const raw = value.trim();
  if (/^[0-3]$/.test(raw)) return Number(raw);
  const entries = raw.split(',').map((entry) => entry.trim());
  const valid = entries.every((entry) => {
    if (keywords.has(entry)) return true;
    const [address, bits, extra] = entry.split('/');
    if (extra !== undefined || !address) return false;
    const family = isIP(address);
    if (!family) return false;
    if (bits === undefined) return true;
    if (!/^\d{1,3}$/.test(bits)) return false;
    return Number(bits) <= (family === 4 ? 32 : 128);
  });
  if (!valid)
    throw new InvalidTrustProxyError('Invalid TRUST_PROXY configuration');
  return entries;
}
