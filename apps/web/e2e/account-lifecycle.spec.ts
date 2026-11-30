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
    page.getByText(/You are signed in with a fresh verified sign-in/),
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
