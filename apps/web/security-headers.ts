// Mirrored verbatim in infra/deploy/Caddyfile (infra/test/caddy-headers.test.mjs).
const csp = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'", // tesseract compiles its local wasm
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'", // runtime-injected <style> elements (proven needed)
  "img-src 'self' blob:", // image previews
  "font-src 'self'",
  "connect-src 'self'",
  'frame-src blob:', // sandboxed PDF preview iframe
  "media-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const securityHeaders: Record<string, string> = {
  'Content-Security-Policy': csp,
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
