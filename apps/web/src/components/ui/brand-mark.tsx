// Official mark; source files in docs/design/brand/. Body and plus swap in dark theme.
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      className="fv-mark"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <path
        d="M23.25 29 V19.5 A8.75 8.75 0 0 1 40.75 19.5 V29"
        fill="none"
        stroke="#C8963E"
        strokeWidth="7.5"
      />
      <path className="fv-mark-body" d={BODY} />
      <path className="fv-mark-plus" d={PLUS} />
      <path className="fv-mark-body" d={KEY} />
    </svg>
  );
}

const BODY =
  'M22 25 H42 A8 8 0 0 1 50 33 V45 C50 52.5 41.5 56.3 33.4 58.6 Q32 59 30.6 58.6 C22.5 56.3 14 52.5 14 45 V33 A8 8 0 0 1 22 25 Z';
const PLUS =
  'M30.13 28.75 L33.88 28.75 A1.88 1.88 0 0 1 35.75 30.63 L35.75 37.5 L42.63 37.5 A1.88 1.88 0 0 1 44.5 39.38 L44.5 43.13 A1.88 1.88 0 0 1 42.63 45 L35.75 45 L35.75 51.88 A1.88 1.88 0 0 1 33.88 53.75 L30.13 53.75 A1.88 1.88 0 0 1 28.25 51.88 L28.25 45 L21.38 45 A1.88 1.88 0 0 1 19.5 43.13 L19.5 39.38 A1.88 1.88 0 0 1 21.38 37.5 L28.25 37.5 L28.25 30.63 A1.88 1.88 0 0 1 30.13 28.75 Z';
const KEY = 'M30.68 41.78 A2.1 2.1 0 1 1 33.32 41.78 L33.7 44.55 H30.3 Z';
