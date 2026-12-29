import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { goTo, healthSegment, navLink, shellPages } from './support/shell';

// Presentation checks use a synthetic authenticated account; auth flows have separate tests.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/bootstrap', (route) =>
    route.fulfill({ json: { enabled: true, csrf: 'synthetic-csrf' } }),
  );
  await page.route('**/api/auth/account', (route) =>
    route.fulfill({
      json: { email: 'fixture@example.test', contextId: 'fixture-context' },
    }),
  );
  await page.route('**/api/patients', (route) =>
    route.fulfill({ json: { patients: [] } }),
  );
});

test('light default, theme persistence, and no stored patient data', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys).toEqual(['fmv.theme']);
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('all destinations reachable, with browser history and no clinical fixtures', async ({
  page,
}) => {
  await page.goto('/');
  for (const name of shellPages) {
    const link = await goTo(page, name);
    await expect(link).toHaveAttribute('aria-current', 'page');
    if (name === 'Trends' || name === 'Medications') {
      await expect(healthSegment(page, name)).toHaveAttribute(
        'aria-current',
        'true',
      );
      await expect(
        healthSegment(page, name === 'Trends' ? 'Medications' : 'Trends'),
      ).not.toHaveAttribute('aria-current', /.+/);
    }
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    if (name !== 'Overview')
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(page).toHaveTitle(`${name} | Family Medical Vault`);
  }
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Medications',
  );
  await page.goForward();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Family Access',
  );
  await expect(
    page.getByRole('searchbox', { name: 'Search documents' }),
  ).toBeDisabled();
  expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual([]);
});

test('patient and upload entries explain unavailable access with keyboard-safe dialogs', async ({
  page,
}) => {
  await page.goto('/');
  const trigger = page.getByRole('button', {
    name: 'Select patient: No patient selected',
    exact: true,
  });
  await trigger.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText(
    'No patient profiles are available',
  );
  await page.keyboard.press('Tab');
  expect(
    await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[role="dialog"]')),
    ),
  ).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(
    'Select a patient first',
  );
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toContainText(
    'No patient profiles are available',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Upload', exact: true }),
  ).toBeFocused();
});

test('skip link focuses main and the desktop rail labels every destination', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Overview', exact: true }),
  ).toBeVisible();
  if (!isMobile) {
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('link', { name: 'Skip to main content' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();
    for (const name of shellPages.filter((page) => page !== 'Medications')) {
      const label = navLink(page, name).locator('span');
      await expect(label).toBeVisible();
      await expect(label).toHaveText(name === 'Trends' ? 'Health' : name);
    }
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`${theme} theme passes automated WCAG checks on every destination and dialog`, async ({
    page,
  }) => {
    await page.goto('/');
    if (theme === 'dark')
      await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const name of shellPages) {
      await goTo(page, name);
      await page
        .getByRole('button', { name: 'Upload', exact: true })
        .evaluate(async (element) => {
          await Promise.all(
            element
              .getAnimations({ subtree: true })
              .filter(
                (animation) =>
                  animation.effect?.getTiming().iterations !== Infinity,
              )
              .map((animation) => animation.finished.catch(() => undefined)),
          );
        });
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    }
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    const dialogResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(dialogResults.violations).toEqual([]);
  });
}

test('narrow layouts, 200% equivalent zoom, and touch targets remain usable', async ({
  page,
}) => {
  for (const width of [320, 390, 720, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    );
    expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
    await expect(
      page.getByRole('button', { name: 'Upload', exact: true }),
    ).toBeVisible();
    if (width < 768) {
      const targets = [
        ...shellPages
          .filter((name) => name !== 'Medications')
          .map((name) => navLink(page, name)),
        page
          .getByRole('navigation', { name: 'Mobile navigation' })
          .getByRole('button', { name: 'Upload', exact: true }),
      ];
      await goTo(page, 'Trends');
      targets.push(
        healthSegment(page, 'Trends'),
        healthSegment(page, 'Medications'),
      );
      for (const target of targets) {
        const box = await target.boundingBox();
        expect(box?.width).toBeGreaterThanOrEqual(44);
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }
    }
  }
});

test('reduced motion and blocked storage keep navigation and theme usable', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    Object.defineProperty(Storage.prototype, 'getItem', {
      value: () => {
        throw new Error('Storage unavailable');
      },
    });
    Object.defineProperty(Storage.prototype, 'setItem', {
      value: () => {
        throw new Error('Storage unavailable');
      },
    });
  });
  await page.goto('/#documents');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Documents');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('Health keeps the open segment and old hashes open the matching segment', async ({
  page,
}) => {
  await page.goto('/#medications');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Medications',
  );
  await navLink(page, 'Medications').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Medications',
  );
  await healthSegment(page, 'Trends').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trends');
  await expect(page).toHaveTitle('Trends | Family Medical Vault');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

test('desktop rail switches the active person with an explicit choice', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'The people list lives in the desktop rail.');
  const capabilities = [{ action: 'view', scope: { kind: 'patient' } }];
  await page.route('**/api/patients', (route) =>
    route.fulfill({
      json: {
        patients: [
          {
            id: 'patient-a',
            displayName: 'Fixture Alice',
            relationship: 'self',
            capabilities,
          },
          {
            id: 'patient-b',
            displayName: 'Fixture Bob',
            relationship: 'caregiver',
            capabilities,
          },
        ],
      },
    }),
  );
  await page.goto('/');
  const people = page.getByRole('list', { name: 'Viewing records of' });
  const alice = people.getByRole('button', { name: /Fixture Alice/ });
  const bob = people.getByRole('button', { name: /Fixture Bob/ });
  await expect(alice).toHaveAttribute('aria-pressed', 'false');
  await expect(bob).toHaveAttribute('aria-pressed', 'false');
  await expect(
    page.getByRole('button', { name: 'Select patient: No patient selected' }),
  ).toBeVisible();
  await bob.click();
  await expect(bob).toHaveAttribute('aria-pressed', 'true');
  await expect(alice).toHaveAttribute('aria-pressed', 'false');
  await expect(
    page.getByRole('button', { name: 'Select patient: Fixture Bob' }),
  ).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(people).toBeVisible();
  await expect(bob).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual([]);
});
