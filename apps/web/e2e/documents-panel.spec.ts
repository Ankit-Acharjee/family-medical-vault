import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  actionReturnFocus,
  documentAction,
  documentRow,
  documentSheet,
  isPhone,
} from './support/documents';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const patient = {
  id: 'a',
  displayName: 'SYNTHETIC Panel Patient',
  relationship: 'self',
  capabilities: ['view', 'edit'].map((action) => ({
    action,
    scope: { kind: 'patient' },
  })),
};
const doc = (id: string, title: string, createdAt: string, extra = {}) => ({
  id,
  patientId: 'a',
  title,
  categoryId: 'general',
  categoryName: 'Unclassified',
  createdAt,
  canEdit: true,
  canView: true,
  canExport: true,
  bytes: 5,
  mimeType: 'application/pdf',
  ...extra,
});
const lab = doc('n1', 'SYNTHETIC November lab.pdf', '2026-11-20T12:00:00Z');
const note = doc('n2', 'SYNTHETIC November note.pdf', '2026-11-04T12:00:00Z', {
  canView: false,
  canEdit: false,
});
const scan = doc('o1', 'SYNTHETIC October scan.pdf', '2026-10-09T12:00:00Z');
const records = [lab, note, scan];

async function setup(page: Page) {
  let active = structuredClone(records);
  const writes: string[] = [];
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } });
    if (path === '/api/auth/account')
      return route.fulfill({
        json: { email: 'fixture@example.test', contextId: 'panel-session' },
      });
    if (path === '/api/patients')
      return route.fulfill({ json: { patients: [patient] } });
    if (path === '/api/patients/a/documents')
      return route.fulfill({
        json: { documents: active, storageReady: true },
      });
    if (path.endsWith('/documents/search'))
      return route.fulfill({ json: { documentIds: [], truncated: false } });
    const trashed = path.match(
      /^\/api\/patients\/a\/documents\/([^/]+)\/trash$/,
    );
    if (trashed?.[1] && route.request().method() === 'POST') {
      const id = trashed[1];
      writes.push(id);
      active = active.filter((row) => row.id !== id);
      return route.fulfill({ json: { saved: true } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#documents');
  await expect(documentRow(page, lab.title)).toBeVisible();
  return { writes };
}

test('documents are grouped under month headings, newest first', async ({
  page,
}) => {
  await setup(page);
  const months = page.locator('.docs-month');
  await expect(months).toHaveText(['November 2026', 'October 2026']);
  await expect(
    page
      .locator('.docs-group')
      .first()
      .getByRole('button', { name: /^Open / }),
  ).toHaveCount(2);
});

test('desktop panel follows the selected row and lists only its permitted actions', async ({
  page,
}) => {
  test.skip(isPhone(page), 'desktop layout');
  await setup(page);
  await expect(documentRow(page, lab.title)).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    page.getByRole('complementary', { name: `Details for ${lab.title}` }),
  ).toBeVisible();
  await expect(documentAction(page, 'Preview', lab.title)).toBeEnabled();

  await documentRow(page, note.title).click();
  await expect(documentRow(page, note.title)).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(documentRow(page, lab.title)).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  const panel = page.getByRole('complementary', {
    name: `Details for ${note.title}`,
  });
  await expect(panel.getByRole('heading', { name: note.title })).toBeVisible();
  await expect(documentAction(page, 'Download', note.title)).toBeEnabled();
  for (const label of ['Preview', 'Edit title', 'Move to Trash'])
    await expect(documentAction(page, label, note.title)).toHaveCount(0);
  await expect(documentAction(page, 'Preview', lab.title)).toHaveCount(0);
  await expect(documentSheet(page)).toHaveCount(0);
});

test('phone rows open a sheet whose action returns focus to the row', async ({
  page,
}) => {
  test.skip(!isPhone(page), 'phone layout');
  await setup(page);
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await expect(documentAction(page, 'Edit title', lab.title)).toHaveCount(0);
  await expect(documentRow(page, lab.title)).toHaveAttribute(
    'aria-haspopup',
    'dialog',
  );

  await documentRow(page, lab.title).click();
  const sheet = documentSheet(page);
  await expect(sheet.getByRole('heading', { name: lab.title })).toBeVisible();
  await sheet
    .getByRole('button', { name: `Edit title ${lab.title}`, exact: true })
    .click();
  await expect(sheet).toHaveCount(0);
  const editor = page.getByRole('dialog', { name: 'Edit document title' });
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(actionReturnFocus(page, 'Edit title', lab.title)).toBeFocused();

  await documentRow(page, lab.title).click();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(documentRow(page, lab.title)).toBeFocused();
});

test('keyboard selection moves focus into the details panel', async ({
  page,
}) => {
  test.skip(isPhone(page), 'desktop layout');
  await setup(page);
  await documentRow(page, scan.title).focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('complementary', { name: `Details for ${scan.title}` }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(documentAction(page, 'Preview', scan.title)).toBeFocused();
});

test('trashing the selected document never moves focus onto another document’s action', async ({
  page,
}) => {
  test.skip(isPhone(page), 'desktop layout');
  const api = await setup(page);
  await documentRow(page, scan.title).click();
  await documentAction(page, 'Move to Trash', scan.title).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Move to Trash', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => api.writes).toEqual(['o1']);
  await expect(documentRow(page, scan.title)).toHaveCount(0);
  await expect(
    page.getByRole('complementary', { name: `Details for ${lab.title}` }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Active documents', exact: true }),
  ).toBeFocused();
});

test('a phone sheet closed by a wider layout does not reopen on its own', async ({
  page,
}) => {
  test.skip(!isPhone(page), 'phone layout');
  await setup(page);
  await documentRow(page, lab.title).click();
  await expect(documentSheet(page)).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(documentSheet(page)).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(documentRow(page, lab.title)).toBeVisible();
  await expect(documentSheet(page)).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const)
  test(`documents layout passes axe in ${theme}`, async ({ page }) => {
    await page.addInitScript(
      (value) => localStorage.setItem('fmv.theme', value),
      theme,
    );
    await setup(page);
    if (isPhone(page)) {
      await documentRow(page, lab.title).click();
      await expect(documentSheet(page)).toBeVisible();
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
    ).toBe(false);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
