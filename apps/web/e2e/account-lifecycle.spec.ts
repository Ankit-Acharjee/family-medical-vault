import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';

const email = 'lifecycle.fixture@example.test';
const contextId = 'lifecycle-fixture-context';
const person = {
  id: '00000000-0000-4000-8000-000000000071',
  displayName: 'Synthetic Lifecycle Profile',
};

interface ApiOptions {
  initialStatus?: 'active' | 'deactivated';
  deactivate?: (
    route: Route,
    setStatus: (status: 'active' | 'deactivated') => void,
  ) => Promise<void>;
}

async function mockLifecycleApi(page: Page, options: ApiOptions = {}) {
  let status = options.initialStatus ?? 'active';
  let personReads = 0;
  let patientReads = 0;
  let deactivateCalls = 0;
  let reactivateCalls = 0;
  let accountReads = 0;
  const mutationContextIds: unknown[] = [];

  await page.route('**/api/auth/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.split('/').pop() ?? '';
    if (path === 'bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'fixture-csrf' } });
    if (path === 'account') {
      accountReads += 1;
      return status === 'active'
        ? route.fulfill({ json: { email, contextId } })
        : route.fulfill({
            json: { email, contextId, status: 'deactivated' },
          });
    }
    if (path === 'person') {
      personReads += 1;
      return route.fulfill({ json: { person } });
    }
    if (path === 'deactivate') {
      deactivateCalls += 1;
      mutationContextIds.push(
        (route.request().postDataJSON() as { contextId?: unknown } | null)
          ?.contextId,
      );
      if (options.deactivate)
        return options.deactivate(route, (nextStatus) => {
          status = nextStatus;
        });
      status = 'deactivated';
      return route.fulfill({ json: { ok: true } });
    }
    if (path === 'reactivate') {
      reactivateCalls += 1;
      status = 'active';
      return route.fulfill({ json: { ok: true } });
    }
    if (path === 'logout') return route.fulfill({ json: { ok: true } });
    return route.fulfill({
      status: 404,
      json: { error: 'unexpected auth path' },
    });
  });
  await page.route('**/api/patients**', async (route) => {
    patientReads += 1;
    return route.fulfill({ json: { patients: [] } });
  });

  return {
    counts: () => ({
      personReads,
      patientReads,
      deactivateCalls,
      reactivateCalls,
      accountReads,
      mutationContextIds,
    }),
    active: () => status === 'active',
  };
}

test('deactivation requires explicit consent, prevents a duplicate submit, and returns to sign-in', async ({
  page,
}) => {
  let releaseDeactivate: (() => void) | undefined;
  let markDeactivateStarted: (() => void) | undefined;
  const deactivateStarted = new Promise<void>((resolve) => {
    markDeactivateStarted = resolve;
  });
  const releaseGate = new Promise<void>((resolve) => {
    releaseDeactivate = resolve;
  });
  const api = await mockLifecycleApi(page, {
    deactivate: async (route, setStatus) => {
      markDeactivateStarted?.();
      await releaseGate;
      setStatus('deactivated');
      await route.fulfill({ json: { ok: true } });
    },
  });
  await page.goto('/#account');
  await expect(
    page.getByRole('heading', { name: 'Your account' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Deactivate account' }).click();
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'Confirm deactivation' });
  await expect(confirm).toBeDisabled();
  const consent = dialog.getByRole('checkbox');
  await expect(consent).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Deactivate account' }).click();
  const reopenedDialog = page.getByRole('dialog');
  const reopenedConsent = reopenedDialog.getByRole('checkbox');
  await expect(reopenedConsent).not.toBeChecked();
  await reopenedConsent.check();
  const reopenedConfirm = reopenedDialog.getByRole('button', {
    name: /Confirm deactivation|Deactivating/,
  });
  await reopenedConfirm.click();
  await deactivateStarted;
  await expect(reopenedConfirm).toBeDisabled();
  await expect(reopenedConsent).toBeDisabled();
  await expect(
    reopenedDialog.getByRole('button', { name: 'Cancel' }),
  ).toBeDisabled();
  await expect(
    page.getByText('Deactivation is in progress. Keep this dialog open.'),
  ).toBeVisible();
  releaseDeactivate?.();
  await expect(
    page.getByRole('heading', { name: 'Sign in to your account' }),
  ).toBeVisible();
  expect(api.counts().deactivateCalls).toBe(1);
  expect(api.counts().mutationContextIds).toEqual([contextId]);
  expect(api.active()).toBe(false);
});

test('a fresh restricted session hides profile and patient requests until explicit reactivation', async ({
  page,
}) => {
  const api = await mockLifecycleApi(page, { initialStatus: 'deactivated' });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/#account');
  await expect(
    page.getByRole('heading', { name: 'Reactivate your account' }),
  ).toBeVisible();
  await expect(
    page.getByText(/Your account is paused\. Nothing has been deleted/),
  ).toBeVisible();
  expect(api.counts().personReads).toBe(0);
  expect(api.counts().patientReads).toBe(0);
  const reactivate = page.getByRole('button', {
    name: 'Reactivate app access',
  });
  await expect(reactivate).toBeDisabled();
  await page.getByRole('checkbox').check();
  await reactivate.click();
  await expect(
    page.getByRole('heading', { name: 'Your account' }),
  ).toBeVisible();
  expect(api.counts().reactivateCalls).toBe(1);
  expect(api.active()).toBe(true);
  await expect.poll(() => api.counts().personReads).toBe(1);
  expect(api.counts().patientReads).toBe(0);
});

test('an uncertain deactivation result probes status and reloads the same active profile', async ({
  page,
}) => {
  const api = await mockLifecycleApi(page, {
    deactivate: (route) =>
      route.fulfill({ status: 503, json: { error: 'response unavailable' } }),
  });
  await page.goto('/#account');
  await expect(
    page.getByRole('heading', { name: 'Your personal profile' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Deactivate account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Confirm deactivation' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'We could not confirm the result',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(
    page.getByRole('heading', { name: 'Your personal profile' }),
  ).toBeVisible();
  await expect(page.getByText(person.id)).toBeVisible();
  await expect.poll(() => api.counts().personReads).toBeGreaterThanOrEqual(2);
  expect(api.active()).toBe(true);
});

test('a stale account probe cannot restore access after deactivation succeeds', async ({
  page,
}) => {
  let heldAccountResolve: (() => void) | undefined;
  let holdAccountRead = false;
  let heldAccountStartedResolve: (() => void) | undefined;
  const heldAccountStarted = new Promise<void>((resolve) => {
    heldAccountStartedResolve = resolve;
  });
  let status: 'active' | 'deactivated' = 'active';
  let personReads = 0;
  await page.route('**/api/auth/**', async (route) => {
    const path = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    if (path === 'bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'fixture-csrf' } });
    if (path === 'account') {
      const statusAtRequest = status;
      if (holdAccountRead) {
        heldAccountStartedResolve?.();
        await new Promise<void>((resolve) => {
          heldAccountResolve = resolve;
        });
      }
      return statusAtRequest === 'active'
        ? route.fulfill({ json: { email, contextId } })
        : route.fulfill({ json: { email, contextId, status: 'deactivated' } });
    }
    if (path === 'person') {
      personReads += 1;
      return route.fulfill({ json: { person } });
    }
    if (path === 'deactivate') {
      status = 'deactivated';
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/#account');
  await expect(
    page.getByRole('heading', { name: 'Your account' }),
  ).toBeVisible();
  holdAccountRead = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await heldAccountStarted;
  await page.getByRole('button', { name: 'Deactivate account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Confirm deactivation' }).click();
  await expect(
    page.getByRole('heading', { name: 'Sign in to your account' }),
  ).toBeVisible();
  heldAccountResolve?.();
  await expect(
    page.getByRole('heading', { name: 'Sign in to your account' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Your account', exact: true }),
  ).toHaveCount(0);
  expect(status).toBe('deactivated');
  expect(personReads).toBe(1);
});

for (const theme of ['light', 'dark'] as const) {
  test(`restricted lifecycle panel is accessible in ${theme} at 320px`, async ({
    page,
  }, testInfo) => {
    await mockLifecycleApi(page, { initialStatus: 'deactivated' });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/#account');
    const consent = page.getByRole('checkbox');
    await consent.check();
    if (theme === 'dark')
      await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(consent).toBeChecked();
    await expect(
      page.getByRole('button', { name: 'Switch to light theme' }),
    ).toHaveCount(theme === 'dark' ? 1 : 0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath(`account-lifecycle-${theme}-320.png`),
      fullPage: true,
    });
  });

  test(`account page and deactivation dialog pass axe in ${theme} at the project viewport`, async ({
    page,
  }, testInfo) => {
    await mockLifecycleApi(page);
    await page.goto('/#account');
    if (theme === 'dark')
      await page.getByRole('button', { name: 'Switch to dark theme' }).click();

    const viewportWidth = await page.evaluate(() => innerWidth);
    expect(viewportWidth).toBe(
      testInfo.project.name === 'desktop' ? 1440 : 390,
    );
    await expect(
      page.getByRole('heading', { name: 'Your account' }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const accountAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(accountAxe.violations).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath(
        `account-lifecycle-account-${theme}-${viewportWidth}.png`,
      ),
      fullPage: true,
    });

    await page.getByRole('button', { name: 'Deactivate account' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox').check();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const dialogAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(dialogAxe.violations).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath(
        `account-lifecycle-dialog-${theme}-${viewportWidth}.png`,
      ),
      fullPage: true,
    });
  });
}

test('sign out everywhere asks first, signs out once and says every device is signed out', async ({
  page,
}) => {
  let logoutAllCalls = 0;
  await page.route('**/api/auth/**', async (route) => {
    const path = new URL(route.request().url()).pathname.split('/').pop();
    if (path === 'bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'fixture-csrf' } });
    if (path === 'account')
      return route.fulfill({ json: { email, contextId } });
    if (path === 'person') return route.fulfill({ json: { person } });
    if (path === 'logout-all') {
      logoutAllCalls += 1;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.route('**/api/patients**', (route) =>
    route.fulfill({ json: { patients: [] } }),
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#account');
  await expect(
    page.getByText('Signs you out on this phone and every other device.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign out everywhere' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign out of all devices?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(logoutAllCalls).toBe(0);
  await page.getByRole('button', { name: 'Sign out everywhere' }).click();
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
  await dialog.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(
    page.getByRole('heading', { name: 'Sign in to your account' }),
  ).toBeVisible();
  await expect(
    page.getByText("You're signed out on all your devices."),
  ).toBeVisible();
  expect(logoutAllCalls).toBe(1);
});

test('a stale sign-in asks "Confirm it\'s you", keeps the person signed in on a wrong password and retries once confirmed', async ({
  page,
}, testInfo) => {
  let confirmed = false;
  let deactivateCalls = 0;
  const passwords: unknown[] = [];
  await page.route('**/api/auth/**', async (route) => {
    const path = new URL(route.request().url()).pathname.split('/').pop();
    if (path === 'bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } });
    if (path === 'account')
      return route.fulfill({
        json: { email, contextId, reauthMethod: 'password' },
      });
    if (path === 'person') return route.fulfill({ json: { person } });
    if (path === 'reauthenticate') {
      const { password } = route.request().postDataJSON() as {
        password: string;
      };
      passwords.push(password);
      if (password !== 'synthetic-password')
        return route.fulfill({
          status: 403,
          json: { error: { code: 'REAUTH_FAILED' } },
        });
      confirmed = true;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === 'deactivate') {
      deactivateCalls += 1;
      return confirmed
        ? route.fulfill({ json: { ok: true } })
        : route.fulfill({
            status: 403,
            json: { error: { code: 'REAUTH_REQUIRED' } },
          });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.route('**/api/patients**', (route) =>
    route.fulfill({ json: { patients: [] } }),
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#account');
  await page.getByRole('button', { name: 'Deactivate account' }).click();
  await page.getByRole('dialog').getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Confirm deactivation' }).click();
  const sheet = page.getByRole('dialog', { name: "Confirm it's you" });
  await expect(
    sheet.getByText('For your safety, enter your password to continue.'),
  ).toBeVisible();
  const field = sheet.getByLabel('Password');
  await expect(field).toHaveAttribute('autocomplete', 'current-password');
  await field.fill('wrong-synthetic');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet.getByRole('alert')).toHaveText(
    "That password didn't work. Try again.",
  );
  expect(deactivateCalls).toBe(1);
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('reauth-sheet-360.png'),
    fullPage: true,
  });
  await field.fill('synthetic-password');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(
    page.getByRole('heading', { name: 'Sign in to your account' }),
  ).toBeVisible();
  expect(deactivateCalls).toBe(2);
  expect(passwords).toEqual(['wrong-synthetic', 'synthetic-password']);
});

async function reauthPage(page: Page, method: 'password' | 'google') {
  const state = { confirmed: false, sensitiveCalls: 0 };
  await page.route('**/api/auth/**', async (route) => {
    const path = new URL(route.request().url()).pathname.split('/').pop();
    if (path === 'bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } });
    if (path === 'account')
      return route.fulfill({
        json: { email, contextId, reauthMethod: method },
      });
    if (path === 'person') return route.fulfill({ json: { person } });
    if (path === 'reauthenticate') {
      state.confirmed = true;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.route('**/api/sensitive-fixture', (route) => {
    state.sensitiveCalls += 1;
    return state.confirmed
      ? route.fulfill({ json: { ok: true } })
      : route.fulfill({
          status: 403,
          json: { error: { code: 'REAUTH_REQUIRED' } },
        });
  });
  await page.route('**/api/patients**', (route) =>
    route.fulfill({ json: { patients: [] } }),
  );
  return state;
}
// Two sensitive requests at once, run inside the app's own module instance.
// A string keeps the dynamic import out of the test transpiler.
function startTwoSensitiveRequests(page: Page) {
  return page.evaluate(`
    window.fixtureRuns = import('/src/lib/reauth.tsx').then(({ reauthFetch }) =>
      Promise.allSettled(
        [0, 1].map(() => reauthFetch('/api/sensitive-fixture', { method: 'POST' })),
      ).then((results) =>
        results.map((r) =>
          r.status === 'fulfilled' ? 'status ' + r.value.status : String(r.reason.message),
        ),
      ),
    );
    undefined;
  `);
}
const sensitiveResults = (page: Page) =>
  page.evaluate('window.fixtureRuns') as Promise<string[]>;

test('two sensitive requests share one "Confirm it\'s you" sheet; Escape cancels both and confirming retries both', async ({
  page,
}, testInfo) => {
  const state = await reauthPage(page, 'password');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#account');
  await expect(
    page.getByRole('button', { name: 'Deactivate account' }),
  ).toBeVisible();
  await startTwoSensitiveRequests(page);
  const sheet = page.getByRole('dialog', { name: "Confirm it's you" });
  await expect(sheet).toBeVisible();
  await expect.poll(() => state.sensitiveCalls).toBe(2);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.screenshot({
    path: testInfo.outputPath('reauth-sheet-1280.png'),
    fullPage: true,
  });
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(await sensitiveResults(page)).toEqual([
    'Confirmation was cancelled',
    'Confirmation was cancelled',
  ]);
  expect(state.sensitiveCalls).toBe(2);

  await startTwoSensitiveRequests(page);
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await sheet.getByLabel('Password').fill('synthetic-password');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  expect(await sensitiveResults(page)).toEqual(['status 200', 'status 200']);
  expect(state.sensitiveCalls).toBe(6);
});

for (const [hash, message] of [
  ['#reauth-done', 'Thanks — please tap the button again.'],
  ['#reauth-error', "We couldn't confirm it's you. Please try again."],
] as const)
  test(`coming back from Google (${hash}) returns to the same screen with a plain notice`, async ({
    page,
  }) => {
    await reauthPage(page, 'google');
    await page.addInitScript(() => {
      try {
        window.sessionStorage.setItem('fmv.reauth.return', '#account');
      } catch {
        /* The test then fails on the hash check. */
      }
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/' + hash);
    await expect(
      page.getByRole('status').filter({ hasText: message }),
    ).toBeVisible();
    await expect(page).toHaveURL(/#account$/);
    await expect(
      page.getByRole('button', { name: 'Deactivate account' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByText(message)).toHaveCount(0);
  });

test('if sign out everywhere could not finish, the person stays signed in and can try again', async ({
  page,
}) => {
  let logoutAllCalls = 0;
  await page.route('**/api/auth/**', async (route) => {
    const path = new URL(route.request().url()).pathname.split('/').pop();
    if (path === 'bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'fixture-csrf' } });
    if (path === 'account')
      return route.fulfill({ json: { email, contextId } });
    if (path === 'person') return route.fulfill({ json: { person } });
    if (path === 'logout-all') {
      logoutAllCalls += 1;
      return logoutAllCalls === 1
        ? route.fulfill({ status: 503, json: {} })
        : route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.route('**/api/patients**', (route) =>
    route.fulfill({ json: { patients: [] } }),
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#account');
  await page.getByRole('button', { name: 'Sign out everywhere' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign out of all devices?' });
  await dialog.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    "We couldn't sign you out everywhere. Please try again.",
  );
  await expect(page).toHaveURL(/#account$/);
  await expect(
    page.getByRole('heading', { name: 'Sign in to your account' }),
  ).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(
    page.getByText("You're signed out on all your devices."),
  ).toBeVisible();
  expect(logoutAllCalls).toBe(2);
});
