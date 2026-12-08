import { URL } from 'node:url';
import { isAbsolute } from 'node:path';

export const developmentProject = 'nyjkrcznezyrgntwvpjj';
export const testProfileName = 'FMV E2E OWNER';
export const liveSteps = Object.freeze([
  'upload',
  'search',
  'preview',
  'download',
  'share',
  'anonymous_download',
  'revoke',
  'revoked_recipient',
  'trash',
  'restore',
  'cleanup',
]);
const credentialKeys = new Set([
  'FMV_E2E_OWNER_EMAIL',
  'FMV_E2E_OWNER_PASSWORD',
]);
/** Accept only generated nonmedical fixture names in the dedicated test profile. */
export function isSyntheticFixtureName(name) {
  return (
    typeof name === 'string' && /^FMV_E2E_[a-f0-9]{32}\.(?:pdf|png)$/.test(name)
  );
}
export function parseLiveArgs(args) {
  if (
    !Array.isArray(args) ||
    args.some(
      (x) =>
        ![
          '--check',
          '--init',
          '--run',
          '--confirm-development-writes',
          '--create-test-profile',
          '--help',
        ].includes(x),
    ) ||
    new Set(args).size !== args.length
  )
    throw Error('LIVE_ARGUMENTS');
  const modes = args.filter((x) =>
    ['--check', '--init', '--run', '--help'].includes(x),
  );
  if (
    modes.length > 1 ||
    (args.includes('--confirm-development-writes') &&
      !args.includes('--run')) ||
    (args.includes('--create-test-profile') && !args.includes('--run'))
  )
    throw Error('LIVE_ARGUMENTS');
  const mode = modes[0]?.slice(2) ?? 'check';
  if (mode === 'run' && !args.includes('--confirm-development-writes'))
    throw Error('LIVE_CONFIRMATION_REQUIRED');
  return mode;
}
export function validateCredentialFile(values) {
  if (
    !values ||
    typeof values !== 'object' ||
    Object.keys(values).some((k) => !credentialKeys.has(k))
  )
    throw Error('LIVE_PRIVATE_SETTINGS');
  const email = values.FMV_E2E_OWNER_EMAIL,
    password = values.FMV_E2E_OWNER_PASSWORD;
  if (
    typeof email !== 'string' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    typeof password !== 'string' ||
    password.length < 1 ||
    password.length > 128 ||
    /replace_|never_paste/i.test(password) ||
    /replace_/i.test(email)
  )
    throw Error('LIVE_PRIVATE_SETTINGS');
  return { email, password };
}
export function validateLiveEnvironment(env) {
  try {
    if (
      env.NODE_ENV === 'production' ||
      env.CI ||
      env.AUTH_ENABLED !== 'true' ||
      env.R2_ENABLED !== 'true'
    )
      throw Error();
    const origin = new URL(env.AUTH_ORIGIN),
      provider = new URL(env.SUPABASE_URL),
      database = new URL(env.DATABASE_URL);
    if (
      !['http://127.0.0.1:5173', 'http://localhost:5173'].includes(
        env.AUTH_ORIGIN,
      ) ||
      origin.origin !== env.AUTH_ORIGIN ||
      provider.href !== `https://${developmentProject}.supabase.co/` ||
      !['postgres:', 'postgresql:'].includes(database.protocol) ||
      database.username !== `fmv_app.${developmentProject}` ||
      !database.password ||
      !database.hostname.endsWith('.pooler.supabase.com') ||
      database.port !== '5432' ||
      database.pathname !== '/postgres' ||
      database.hash ||
      database.searchParams.get('schema') !== 'fmv' ||
      database.searchParams.get('sslmode') !== 'verify-full' ||
      !isAbsolute(database.searchParams.get('sslrootcert') ?? '') ||
      new Set(database.searchParams.keys()).size !==
        [...database.searchParams.keys()].length ||
      [...database.searchParams.keys()].some(
        (k) =>
          ![
            'schema',
            'sslmode',
            'sslrootcert',
            'connection_limit',
            'connect_timeout',
            'pool_timeout',
            'pgbouncer',
          ].includes(k),
      ) ||
      !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_') ||
      !/^[a-f0-9]{64}$/.test(env.AUTH_SESSION_KEY ?? '') ||
      !/^[a-f0-9]{32}$/.test(env.R2_ACCOUNT_ID ?? '') ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(env.R2_BUCKET ?? '') ||
      !['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].every(
        (k) =>
          typeof env[k] === 'string' &&
          env[k].length >= 1 &&
          env[k].length <= 256 &&
          /^[\x21-\x7e]+$/.test(env[k]),
      ) ||
      Object.entries(env).some(
        ([k, v]) =>
          v &&
          (k.startsWith('VITE_R2_') ||
            ['R2_ENDPOINT', 'R2_PUBLIC_URL'].includes(k)),
      )
    )
      throw Error();
    return { baseURL: origin.origin, profileName: testProfileName };
  } catch {
    throw Error('LIVE_DEVELOPMENT_CONFIG');
  }
}
export function backendEnvironment(env) {
  const keys = [
    'PATH',
    'HOME',
    'TMPDIR',
    'AUTH_ENABLED',
    'AUTH_ORIGIN',
    'SUPABASE_URL',
    'SUPABASE_PUBLISHABLE_KEY',
    'AUTH_SESSION_KEY',
    'DATABASE_URL',
    'R2_ENABLED',
    'R2_ACCOUNT_ID',
    'R2_BUCKET',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
  ];
  const result = Object.fromEntries(
    keys.filter((k) => typeof env[k] === 'string').map((k) => [k, env[k]]),
  );
  return {
    ...result,
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: '3000',
    API_DOCS_ENABLED: 'false',
  };
}
export function safeLiveResult(result, completed) {
  const expected = liveSteps;
  return (
    !!result &&
    typeof result === 'object' &&
    result.leftInTrash === true &&
    result.protectionPending === true &&
    result.cleanupRequired === false &&
    Array.isArray(result.completedSteps) &&
    result.completedSteps.length === expected.length &&
    result.completedSteps.every((s, i) => s === expected[i]) &&
    completed.length === expected.length &&
    completed.every((s, i) => s === expected[i])
  );
}
