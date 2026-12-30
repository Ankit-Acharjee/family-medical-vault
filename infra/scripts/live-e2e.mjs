import console from 'node:console';
import { setTimeout, clearTimeout } from 'node:timers';
import { readFile, writeFile, mkdir, lstat } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import process from 'node:process';
import {
  backendEnvironment,
  liveSteps,
  parseLiveArgs,
  safeLiveResult,
  validateCredentialFile,
  validateLiveEnvironment,
  isSyntheticFixtureName,
} from '../e2e/live-policy.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const privatePath = resolve(root, '.local/live-e2e.env');
const template =
  'FMV_E2E_OWNER_EMAIL=replace_with_dedicated_verified_test_email\nFMV_E2E_OWNER_PASSWORD=replace_locally_never_paste_in_chat\n';
export async function privateEnvironment(path, optional = false) {
  let info;
  try {
    info = await lstat(path);
  } catch (e) {
    if (optional && e.code === 'ENOENT') return null;
    // Private filesystem errors may include credential paths; deliberately discard the cause.
    // eslint-disable-next-line preserve-caught-error
    throw Error('LIVE_PRIVATE_FILE');
  }
  if (
    info.size > 65536 ||
    !info.isFile() ||
    info.isSymbolicLink() ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  )
    throw Error('LIVE_PRIVATE_FILE');
  try {
    return parseEnv(await readFile(path, 'utf8'));
  } catch {
    throw Error('LIVE_PRIVATE_FILE');
  }
}
async function available(port) {
  return new Promise((resolveCheck) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const finish = (value) => {
      socket.destroy();
      resolveCheck(value);
    };
    socket.once('connect', () => finish(false));
    socket.once('error', (e) => finish(e.code === 'ECONNREFUSED'));
    socket.setTimeout(1500, () => finish(false));
  });
}
async function waitForService(url, child) {
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw Error('LIVE_SERVICE_START');
    try {
      const r = await globalThis.fetch(url, {
        signal: globalThis.AbortSignal.timeout(1500),
        redirect: 'error',
      });
      await r.arrayBuffer();
      if (r.ok) return;
    } catch {
      /* safe startup poll */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error('LIVE_SERVICE_START');
}
function start(command, args, cwd, env) {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: 'ignore',
    detached: true,
  });
  child.on('error', () => {});
  return child;
}
async function stop(child) {
  if (!child?.pid) return;
  // These are only process groups started by this runner; never discover/kill existing services.
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise((r) => child.once('exit', r));
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    return;
  }
  let timer;
  await Promise.race([
    closed,
    new Promise((r) => {
      timer = setTimeout(r, 3000);
    }),
  ]);
  clearTimeout(timer);
  if (child.exitCode === null && child.signalCode === null) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}
async function build(env, owned) {
  const child = start(
    'pnpm',
    ['--filter', '@fmv/server', 'build'],
    root,
    backendEnvironment(env),
  );
  owned.push(child);
  let timer;
  const code = await Promise.race([
    new Promise((r) => {
      child.once('error', () => r(-1));
      child.once('exit', r);
    }),
    new Promise((r) => {
      timer = setTimeout(() => r(-1), 120000);
    }),
  ]);
  clearTimeout(timer);
  if (code !== 0) {
    await stop(child);
    throw Error('LIVE_BUILD');
  }
}
export async function readJson(page, path) {
  // Share the browser cookie jar; readonly preflight must survive UI navigation.
  const response = await page.request.get(new URL(path, page.url()).href, {
    timeout: 30000,
    maxRedirects: 0,
    headers: { 'Cache-Control': 'no-store' },
  });
  try {
    if (!response.ok()) {
      const error = Error('LIVE_TEST_ACCOUNT');
      error.readStatus = response.status();
      throw error;
    }
    const result = await response.json();
    if (!result || typeof result !== 'object') throw Error('LIVE_TEST_ACCOUNT');
    return result;
  } finally {
    await response.dispose();
  }
}
const accountChecks = Object.freeze([
  'login',
  'account',
  'account_email',
  'active_account',
  'profile',
  'profile_missing',
  'profile_create',
  'profile_name',
  'patient_access',
  'empty_documents',
  'fixture_trash',
]);
export async function signInAndCheck(
  page,
  baseURL,
  credentials,
  profileName,
  createProfile = false,
) {
  let check = 'login',
    loginStatus = null;
  const responseStatus = (response) => {
    if (response.url() === baseURL + '/api/auth/login')
      loginStatus = response.status();
  };
  page.on('response', responseStatus);
  try {
    await page.goto(baseURL + '/#auth-login');
    await page
      .getByLabel('Email address', { exact: true })
      .fill(credentials.email);
    await page
      .getByLabel('Password', { exact: true })
      .fill(credentials.password);
    const [login] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === baseURL + '/api/auth/login' &&
          response.request().method() === 'POST',
        { timeout: 20000 },
      ),
      page.getByRole('button', { name: 'Sign in', exact: true }).click(),
    ]);
    loginStatus = login.status();
    if (!login.ok() || (await login.finished()))
      throw Error('LIVE_TEST_ACCOUNT');
    check = 'account';
    const account = await readJson(page, '/api/auth/account');
    check = 'account_email';
    if (
      typeof account.email !== 'string' ||
      account.email.trim().toLowerCase() !==
        credentials.email.trim().toLowerCase()
    )
      throw Error();
    check = 'active_account';
    if (account.status === 'deactivated') throw Error();
    check = 'profile';
    let own = await readJson(page, '/api/auth/person');
    if (
      own.person === null &&
      createProfile &&
      profileName === 'FMV E2E OWNER'
    ) {
      check = 'profile_create';
      await page.goto(baseURL + '/#account');
      await page.getByLabel('Your name', { exact: true }).fill(profileName);
      const [created] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url() === baseURL + '/api/auth/person' &&
            response.request().method() === 'POST',
          { timeout: 30000 },
        ),
        page
          .getByRole('button', { name: 'Create my profile', exact: true })
          .click(),
      ]);
      if (!created.ok() || (await created.finished()))
        throw Error('LIVE_TEST_ACCOUNT');
      own = await readJson(page, '/api/auth/person');
    }
    check = 'profile_missing';
    if (!own.person) throw Error();
    check = 'profile_name';
    if (
      own.person.displayName !== profileName ||
      typeof own.person.id !== 'string' ||
      !/^[a-f0-9-]{36}$/i.test(own.person.id)
    )
      throw Error();
    check = 'patient_access';
    const patients = await readJson(page, '/api/patients');
    const self = Array.isArray(patients.patients)
      ? patients.patients.filter(
          (p) =>
            p.id === own.person.id &&
            p.relationship === 'self' &&
            p.displayName === profileName,
        )
      : [];
    if (self.length !== 1) throw Error();
    check = 'empty_documents';
    const documents = await readJson(
      page,
      `/api/patients/${encodeURIComponent(own.person.id)}/documents`,
    );
    if (
      documents.storageReady !== true ||
      !Array.isArray(documents.documents) ||
      documents.documents.length !== 0
    )
      throw Error();
    check = 'fixture_trash';
    const trash = await readJson(
      page,
      `/api/patients/${encodeURIComponent(own.person.id)}/trash`,
    );
    if (
      !Array.isArray(trash.documents) ||
      trash.documents.some((d) => !isSyntheticFixtureName(d.title))
    )
      throw Error();
  } catch (failure) {
    const error = Error('LIVE_TEST_ACCOUNT');
    error.readStatus = failure?.readStatus;
    error.accountCheck = check;
    error.loginStatus = loginStatus;
    throw error;
  } finally {
    page.off('response', responseStatus);
  }
}
async function verifyRuntime(env) {
  const { Client } = createRequire(
    new URL('../../apps/server/package.json', import.meta.url),
  )('pg');
  const client = new Client({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 8000,
    options: '-c timezone=UTC',
  });
  try {
    await client.connect();
    if (client.connection.stream.authorized !== true) throw Error();
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout='5s'");
    const row = (
      await client.query(
        'SELECT current_user name,current_database() db,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user',
      )
    ).rows[0];
    if (
      row?.name !== 'fmv_app' ||
      row.db !== 'postgres' ||
      row.rolsuper ||
      row.rolbypassrls ||
      row.rolcreatedb ||
      row.rolcreaterole
    )
      throw Error();
    for (const table of [
      'persons',
      'documents',
      'access_grants',
      'auth_sessions',
    ]) {
      const state = (
        await client.query(
          "SELECT relrowsecurity,relforcerowsecurity,has_table_privilege(current_user,oid,'SELECT') readable FROM pg_class WHERE oid=$1::regclass",
          ['fmv.' + table],
        )
      ).rows[0];
      if (
        !state?.relrowsecurity ||
        !state.relforcerowsecurity ||
        !state.readable
      )
        throw Error();
    }
    await client.query('ROLLBACK');
  } catch {
    throw Error('LIVE_RUNTIME_PREFLIGHT');
  } finally {
    await client.end().catch(() => {});
  }
}
export async function signOut(page, baseURL) {
  try {
    await page.goto(baseURL + '/#account', { timeout: 10000 });
    await page
      .getByRole('button', { name: 'Sign out', exact: true })
      .click({ timeout: 5000 });
    await page
      .getByRole('heading', { name: 'Sign in to your account', exact: true })
      .waitFor({ timeout: 10000 });
    return await page.evaluate(async () => {
      const r = await globalThis.fetch('/api/auth/account', {
        cache: 'no-store',
      });
      return r.status === 401;
    });
  } catch {
    return false;
  }
}
export function argumentRefusal(error) {
  return error?.message === 'LIVE_CONFIRMATION_REQUIRED'
    ? 'Live writes require --run --confirm-development-writes and prior development-test approval.'
    : 'Invalid live-test arguments.';
}
export async function main(args = process.argv.slice(2), flow = null) {
  const steps = flow?.steps ?? liveSteps;
  let mode;
  try {
    mode = parseLiveArgs(args);
  } catch (e) {
    console.log(argumentRefusal(e));
    return 1;
  }
  if (mode === 'help') {
    console.log(
      'Default/--check: local configuration only. --init: create a private placeholder file without overwrite. --run --confirm-development-writes: approved development fixture journey. See docs/development/live-core-e2e.md.',
    );
    return 0;
  }
  if (mode === 'init') {
    try {
      await mkdir(resolve(root, '.local'), { recursive: true, mode: 0o700 });
      const directory = await lstat(resolve(root, '.local'));
      if (
        !directory.isDirectory() ||
        directory.isSymbolicLink() ||
        (process.getuid && directory.uid !== process.getuid())
      )
        throw Error('LIVE_PRIVATE_DIRECTORY');
      await writeFile(privatePath, template, { mode: 0o600, flag: 'wx' });
      console.log(
        'Created ignored .local/live-e2e.env with private permissions. Edit locally with a dedicated verified test account; never paste credentials into chat.',
      );
      return 0;
    } catch {
      console.log(
        'Private settings were not created; an existing file is preserved.',
      );
      return 1;
    }
  }
  let env,
    config,
    credentials = null;
  try {
    if (
      process.env.NODE_ENV === 'production' ||
      process.env.CI ||
      process.env.DEBUG ||
      process.env.PWDEBUG ||
      process.env.NODE_OPTIONS
    )
      throw Error('LIVE_DEVELOPMENT_CONFIG');
    env = {
      ...process.env,
      ...(await privateEnvironment(resolve(root, '.env'))),
    };
    config = validateLiveEnvironment(env);
    const local = await privateEnvironment(privatePath, true);
    if (
      local &&
      !(
        Object.keys(local).length === 2 &&
        local.FMV_E2E_OWNER_EMAIL ===
          'replace_with_dedicated_verified_test_email' &&
        local.FMV_E2E_OWNER_PASSWORD === 'replace_locally_never_paste_in_chat'
      )
    )
      credentials = validateCredentialFile(local);
  } catch {
    console.log(
      'Development configuration/private file checks failed. No browser, provider request or hosted write was attempted. See the local setup guide; no values printed.',
    );
    return 1;
  }
  if (mode === 'check') {
    console.log(
      JSON.stringify({
        mode: 'check',
        developmentConfigTargetMatched: true,
        authConfigured: true,
        storageConfigured: true,
        credentialsConfigured: !!credentials,
        networkUsed: false,
        hostedWritesAttempted: false,
      }),
    );
    return credentials ? 0 : 1;
  }
  if (!credentials) {
    console.log(
      'Configure the ignored private test-account file before live execution. No hosted requests attempted.',
    );
    return 1;
  }
  if (!(await available(3000)) || !(await available(5173))) {
    console.log(
      'Ports 3000/5173 must be free. Existing services were left untouched; no hosted requests attempted.',
    );
    return 1;
  }
  const completed = [],
    owned = [];
  let browser,
    ownerPage,
    stage = 'build',
    hostedWritesAttempted = false,
    fixtureMutationAttempted = false,
    cleanupRequired = false;
  const report = {
    scope: flow?.scope ?? 'owner-vault-anonymous-sharing',
    status: 'failed',
    authSessionClosed: false,
    completedSteps: completed,
    uploadResponses: [],
    documentReadResponses: [],
    hostedWritesAttempted: false,
    fixtureMutationAttempted: false,
    cleanupRequired: false,
    leftInTrash: false,
    restoreProtectionConfirmed: false,
    wholeApplicationE2EVerified: false,
  };
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    if (browser) void browser.close().catch(() => {});
    for (const child of owned) void stop(child);
  };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  const checkInterrupted = () => {
    if (interrupted) throw Error('LIVE_INTERRUPTED');
  };
  try {
    await build(env, owned);
    checkInterrupted();
    stage = 'runtime_preflight';
    await verifyRuntime(env);
    checkInterrupted();
    stage = 'services';
    const server = start(
      process.execPath,
      ['dist/main.js'],
      resolve(root, 'apps/server'),
      backendEnvironment(env),
    );
    owned.push(server);
    await waitForService('http://127.0.0.1:3000/health', server);
    const frontendEnv = Object.fromEntries(
      ['PATH', 'HOME', 'TMPDIR']
        .filter((k) => env[k] ?? process.env[k])
        .map((k) => [k, env[k] ?? process.env[k]]),
    );
    const web = start(
      process.execPath,
      [
        resolve(root, 'apps/web/node_modules/vite/bin/vite.js'),
        '--host',
        '127.0.0.1',
      ],
      resolve(root, 'apps/web'),
      { ...frontendEnv, NODE_ENV: 'development' },
    );
    owned.push(web);
    await waitForService(config.baseURL, web);
    checkInterrupted();
    const { chromium } = createRequire(
      new URL('../../apps/web/package.json', import.meta.url),
    )('@playwright/test');
    browser = await chromium.launch({ channel: 'chrome', headless: false });
    checkInterrupted();
    const owner = await browser.newContext({
      acceptDownloads: true,
      serviceWorkers: 'block',
      viewport: { width: 1280, height: 900 },
    });
    const recipient = await browser.newContext({
      acceptDownloads: true,
      serviceWorkers: 'block',
      viewport: { width: 390, height: 844 },
    });
    ownerPage = await owner.newPage();
    // Owner original reads: operation, status and duration only (no URL/ID/body).
    const readStarts = new WeakMap();
    const readOperation = (request) => {
      const url = new URL(request.url());
      if (url.origin !== config.baseURL) return null;
      const match = /\/documents\/[^/]+\/(preview|download)$/.exec(
        url.pathname,
      );
      return match ? match[1] : null;
    };
    const recordRead = (request, status) => {
      const operation = readOperation(request);
      if (!operation || report.documentReadResponses.length >= 20) return;
      const started = readStarts.get(request);
      report.documentReadResponses.push({
        operation,
        status,
        durationMs: started === undefined ? null : Date.now() - started,
      });
    };
    ownerPage.on('request', (request) => {
      if (readOperation(request)) readStarts.set(request, Date.now());
    });
    ownerPage.on('response', (response) =>
      recordRead(response.request(), response.status()),
    );
    ownerPage.on('requestfailed', (request) => recordRead(request, 'failed'));
    ownerPage.on('response', (response) => {
      const url = new URL(response.url());
      if (url.origin !== config.baseURL || report.uploadResponses.length >= 20)
        return;
      const path = url.pathname;
      const operation = /\/uploads$/.test(path)
        ? 'allocate'
        : /\/uploads\/[^/]+\/content$/.test(path)
          ? 'content'
          : /\/uploads\/[^/]+\/finalize$/.test(path)
            ? 'finalize'
            : null;
      if (operation)
        report.uploadResponses.push({ operation, status: response.status() });
    });
    const recipientPage = await recipient.newPage();
    ownerPage.setDefaultTimeout(20000);
    recipientPage.setDefaultTimeout(20000);
    stage = 'sign_in';
    hostedWritesAttempted = true;
    await signInAndCheck(
      ownerPage,
      config.baseURL,
      credentials,
      config.profileName,
      args.includes('--create-test-profile'),
    );
    const { createSyntheticDocument } =
      await import('../e2e/synthetic-document.mjs');
    const { runOwnerJourney } =
      await import('../../apps/web/e2e-live/owner-journey.mjs');
    stage = 'journey';
    fixtureMutationAttempted = true;
    cleanupRequired = true;
    const result = await (flow?.run ?? runOwnerJourney)({
      ownerPage,
      recipientPage,
      baseURL: config.baseURL,
      patientName: config.profileName,
      fixture: flow?.createFixture
        ? await flow.createFixture(ownerPage, randomBytes(16).toString('hex'))
        : createSyntheticDocument(randomBytes(16).toString('hex')),
      onStep: (step) => {
        if (step !== steps[completed.length]) throw Error('LIVE_STEP_ORDER');
        completed.push(step);
        console.log(JSON.stringify({ step, status: 'passed' }));
      },
    });
    if (!(flow?.validateResult ?? safeLiveResult)(result, completed))
      throw Error('LIVE_RESULT');
    if (flow) {
      for (const key of [
        'grantRevoked',
        'delegateSessionClosed',
        'savedTextVerified',
        'contentSearchVerified',
        'localProcessingOnly',
        'originalIntegrityVerified',
        'embeddedTextAbsent',
        'titleEdited',
      ]) {
        if (typeof result[key] === 'boolean') report[key] = result[key];
      }
    }
    cleanupRequired = false;
    report.status = 'passed';
    report.leftInTrash = true;
  } catch (e) {
    if (
      stage === 'journey' &&
      e?.cleanupRequired === false &&
      e?.leftInTrash === true
    ) {
      cleanupRequired = false;
      report.leftInTrash = true;
    }
    report.failureStage = stage;
    if (stage === 'sign_in' && accountChecks.includes(e?.accountCheck)) {
      report.accountCheck = e.accountCheck;
      if (
        Number.isInteger(e.readStatus) &&
        e.readStatus >= 100 &&
        e.readStatus <= 599
      )
        report.readHttpStatus = e.readStatus;
      if (
        Number.isInteger(e.loginStatus) &&
        e.loginStatus >= 100 &&
        e.loginStatus <= 599
      )
        report.loginHttpStatus = e.loginStatus;
    }
    if (stage === 'journey') {
      const step = ['select_patient', ...steps].find(
        (code) => e?.message === `LIVE_STEP_${code}`,
      );
      if (step) report.failureStep = step;
      if (['timeout', 'failed'].includes(e?.failureKind))
        report.failureKind = e.failureKind;
    }
  } finally {
    // Never persist cookies, storage state, screenshots, traces, raw errors or secret links.
    if (ownerPage && hostedWritesAttempted && !interrupted) {
      report.authSessionClosed = await signOut(ownerPage, config.baseURL);
      if (!report.authSessionClosed && report.status === 'passed') {
        report.status = 'failed';
        report.failureStage = 'sign_out';
      }
    }
    if (browser) await browser.close().catch(() => {});
    for (const child of owned.reverse()) await stop(child);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    if (interrupted) {
      report.status = 'failed';
      report.failureStage = 'interrupted';
    }
    report.hostedWritesAttempted = hostedWritesAttempted;
    report.fixtureMutationAttempted = fixtureMutationAttempted;
    report.cleanupRequired = cleanupRequired;
    console.log(JSON.stringify(report));
  }
  return report.status === 'passed' ? 0 : 1;
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.log(
        'Live verification failed safely; no private values printed.',
      );
      process.exitCode = 1;
    });
}
