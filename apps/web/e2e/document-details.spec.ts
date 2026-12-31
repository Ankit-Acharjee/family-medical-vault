import {
  clickDocumentAction,
  documentRow,
  isPhone,
  openDocument,
} from './support/documents';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// DOC-03 / DOC-05: synthetic, intercepted API only.
const patient = {
  id: 'a',
  displayName: 'Details Patient',
  relationship: 'self',
  capabilities: ['view', 'edit'].map((action) => ({
    action,
    scope: { kind: 'patient' },
  })),
};
const reportTitle = 'Synthetic blood panel.pdf';
const base = {
  patientId: 'a',
  categoryId: 'general',
  categoryName: 'Unclassified',
  canEdit: true,
  canView: true,
  canExport: true,
  bytes: 5,
  mimeType: 'application/pdf',
};
const records = [
  {
    ...base,
    id: 'report',
    title: reportTitle,
    createdAt: '2026-12-20T12:00:00Z',
  },
  {
    ...base,
    id: 'scan',
    title: 'Synthetic scan.pdf',
    createdAt: '2026-12-10T12:00:00Z',
  },
];
const snapshot = {
  context: {
    sourceRevision: 1,
    sourceSha256: 'a'.repeat(64),
    lifecycleVersion: 0,
    revision: 4,
    canSave: true,
  },
  snapshot: {
    revision: 4,
    sourceRevision: 1,
    sourceSha256: 'a'.repeat(64),
    ruleVersion: 'explicit-lines-v1',
    savedAt: '2026-12-21T10:00:00.000Z',
    unverified: true,
    suggestions: [
      {
        kind: 'type',
        value: 'Laboratory report',
        confidence: 'explicit',
        page: 1,
        excerpt: 'Laboratory report',
      },
      {
        kind: 'date',
        value: '03/04/2026',
        confidence: 'tentative',
        page: 1,
        excerpt: 'Report date: 03/04/2026',
        dateRole: 'Report date',
      },
      {
        kind: 'provider',
        value: 'Synthetic City Lab',
        confidence: 'explicit',
        page: 2,
        excerpt: 'Laboratory: Synthetic City Lab',
      },
    ],
  },
};
type Body = {
  requestId: string;
  expectedRevision: number;
  type: string | null;
  documentDate: { date: string; role: string } | null;
  provider: string | null;
  labels: string[];
  origins: Record<string, unknown>;
};

async function setup(page: Page) {
  let rows = structuredClone(records) as ((typeof records)[number] & {
    details?: unknown;
  })[];
  const statuses: number[] = [];
  const saves: Body[] = [];
  let lists = 0;
  let suggestionReads = 0;
  await page.route('**/api/patients/*/documents/search', (route) =>
    route.fulfill({ json: { documentIds: [], truncated: false } }),
  );
  await page.route('**/api/auth/bootstrap', (route) =>
    route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } }),
  );
  await page.route('**/api/auth/account', (route) =>
    route.fulfill({
      json: { email: 'fixture@example.test', contextId: 'details-session' },
    }),
  );
  await page.route('**/api/patients', (route) =>
    route.fulfill({ json: { patients: [patient] } }),
  );
  await page.route('**/api/patients/*/documents', async (route) => {
    lists++;
    await route.fulfill({ json: { documents: rows, storageReady: true } });
  });
  await page.route(
    '**/api/patients/a/documents/*/metadata-suggestions',
    (route) => {
      suggestionReads++;
      return route.fulfill({ json: snapshot });
    },
  );
  await page.route('**/api/patients/a/documents/*/details', async (route) => {
    expect(route.request().method()).toBe('PUT');
    expect(route.request().headers()['x-csrf-token']).toBe('c'.repeat(43));
    const body = route.request().postDataJSON() as Body;
    saves.push(body);
    const status = statuses.shift() ?? 200;
    const id = route.request().url().split('/').at(-2);
    if (status === 200)
      rows = rows.map((row) =>
        row.id === id
          ? {
              ...row,
              details: {
                type: body.type,
                documentDate: body.documentDate,
                provider: body.provider,
                labels: body.labels,
                revision: body.expectedRevision + 1,
                fromSuggestion: {
                  type: false,
                  date: false,
                  provider: false,
                  labels: false,
                },
              },
            }
          : row,
      );
    await route.fulfill({
      status,
      json:
        status === 200
          ? { saved: true, revision: body.expectedRevision + 1 }
          : {},
    });
  });
  await page.goto('/#documents');
  await page
    .getByRole('button', { name: 'Select patient: No patient selected' })
    .click();
  await page
    .getByRole('button', { name: /Details Patient \(Your profile\)/ })
    .click();
  await expect(documentRow(page, reportTitle)).toBeVisible();
  return {
    saves,
    lists: () => lists,
    suggestionReads: () => suggestionReads,
    next: (...codes: number[]) => statuses.push(...codes),
    bump: () => {
      rows = rows.map((row) =>
        row.id === 'report'
          ? {
              ...row,
              details: {
                type: 'other',
                documentDate: null,
                provider: null,
                labels: [],
                revision: 7,
                fromSuggestion: {
                  type: false,
                  date: false,
                  provider: false,
                  labels: false,
                },
              },
            }
          : row,
      );
    },
  };
}
const dialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Edit details' });

async function expectNoTechnicalText(page: Page) {
  const text = await page.locator('body').innerText();
  expect(text).not.toMatch(
    /\d{4}-\d{2}-\d{2}|revision|Rule version|[0-9a-f]{8}-/i,
  );
}

test('accept suggestions, pick an ambiguous date, then filter and search by details', async ({
  page,
}) => {
  const api = await setup(page);
  await openDocument(page, reportTitle);
  await expect(
    page.getByText('No details yet. Add them to find this faster.'),
  ).toBeVisible();
  if (isPhone(page)) await page.keyboard.press('Escape');
  await clickDocumentAction(page, 'Edit details', reportTitle);
  await expect(dialog(page)).toContainText(
    'We spotted: Lab report · a date to check · Synthetic City Lab',
  );
  await expectNoTechnicalText(page);
  await dialog(page).getByRole('button', { name: 'Use these' }).click();
  const choice = dialog(page).getByRole('group', { name: 'Which date is it?' });
  await expect(choice).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Save details' }).click();
  await expect(dialog(page)).toContainText('Choose which date it is.');
  expect(api.saves).toHaveLength(0);
  const april = await page.evaluate(() =>
    new Date(2026, 3, 3).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  );
  await choice.getByRole('button', { name: april }).click();
  await expect(
    dialog(page).getByRole('radio', { name: 'Report date' }),
  ).toBeChecked();
  await dialog(page).getByRole('button', { name: 'Save details' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: 'Details saved' }),
  ).toBeVisible();
  expect(api.saves).toHaveLength(1);
  const body = api.saves[0]!;
  expect(body).toMatchObject({
    expectedRevision: 0,
    type: 'lab_report',
    documentDate: { date: '2026-04-03', role: 'report' },
    provider: 'Synthetic City Lab',
    labels: [],
    origins: {
      type: { from: 'suggestion', suggestionRevision: 4, page: 1 },
      date: { from: 'suggestion', suggestionRevision: 4, page: 1 },
      provider: { from: 'suggestion', suggestionRevision: 4, page: 2 },
    },
  });
  expect(Object.keys(body.origins).sort()).toEqual([
    'date',
    'provider',
    'type',
  ]);
  const short = await page.evaluate(() =>
    new Date(2026, 3, 3).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }),
  );
  await expect(documentRow(page, reportTitle)).toContainText(
    `Lab report · Report date ${short}`,
  );
  // Timeline: the confirmed April date moves the report below December's scan.
  const order = await page
    .locator('.docs-item .doc-row__title')
    .allInnerTexts();
  expect(order).toEqual(['Synthetic scan.pdf', reportTitle]);
  await expect(page.locator('.docs-month').last()).toContainText('April');
  await page.getByLabel('Type', { exact: true }).selectOption('lab_report');
  await expect(page.getByText('1 document shown')).toBeVisible();
  await page.getByLabel('Type', { exact: true }).selectOption('imaging_report');
  await expect(
    page.getByText(/No documents match these filters/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page
    .getByRole('searchbox', { name: 'Search documents' })
    .fill('city lab');
  await expect(page.getByText('1 document shown')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Dated from', { exact: true }).fill('2026-04-01');
  await page.getByLabel('Dated to', { exact: true }).fill('2026-04-30');
  await expect(page.getByText('1 document shown')).toBeVisible();
  await expect(documentRow(page, reportTitle)).toBeVisible();
  await expectNoTechnicalText(page);
});

test('conflict reloads the latest, a failed save retries the same request, denial closes', async ({
  page,
}) => {
  const api = await setup(page);
  await clickDocumentAction(page, 'Edit details', reportTitle);
  await dialog(page)
    .getByLabel('From (clinic, lab or doctor)')
    .fill('Synthetic Clinic');
  api.bump();
  const lists = api.lists();
  api.next(409);
  await dialog(page).getByRole('button', { name: 'Save details' }).click();
  await expect(dialog(page)).toContainText(
    "This was updated somewhere else. We've loaded the latest.",
  );
  await expect.poll(api.lists).toBeGreaterThan(lists);
  // The form now shows the other person's saved details, not the stale draft.
  await expect(
    dialog(page).getByLabel('From (clinic, lab or doctor)'),
  ).toHaveValue('');
  await expect(
    dialog(page).getByRole('radio', { name: 'Other', exact: true }),
  ).toBeChecked();
  await dialog(page)
    .getByLabel('From (clinic, lab or doctor)')
    .fill('Synthetic Clinic');
  api.next(503);
  await dialog(page).getByRole('button', { name: 'Save details' }).click();
  await expect(dialog(page)).toContainText("Couldn't save. Try again.");
  expect(api.saves[1]).toMatchObject({ expectedRevision: 7, type: 'other' });
  await dialog(page).getByRole('button', { name: 'Retry' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(api.saves).toHaveLength(3);
  expect(api.saves[2]!.requestId).toBe(api.saves[1]!.requestId);
  expect(api.saves[2]).toMatchObject({
    provider: 'Synthetic Clinic',
    origins: { provider: { from: 'entered' } },
  });
  await clickDocumentAction(page, 'Edit details', reportTitle);
  api.next(404);
  await dialog(page).getByRole('button', { name: 'Save details' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(
    page.getByText('Document access is no longer available'),
  ).toBeVisible();
});

test('a conflict on accepted suggestions refreshes them and saves as typed', async ({
  page,
}) => {
  const api = await setup(page);
  await clickDocumentAction(page, 'Edit details', reportTitle);
  await expect(dialog(page)).toContainText('We spotted:');
  const reads = api.suggestionReads();
  await dialog(page).getByRole('button', { name: 'Use these' }).click();
  await dialog(page)
    .getByRole('group', { name: 'Which date is it?' })
    .getByRole('button')
    .first()
    .click();
  api.next(409);
  await dialog(page).getByRole('button', { name: 'Save details' }).click();
  await expect(dialog(page)).toContainText('This was updated somewhere else.');
  expect(api.saves[0]!.origins.provider).toMatchObject({ from: 'suggestion' });
  await expect.poll(api.suggestionReads).toBeGreaterThan(reads);
  await expect(
    dialog(page).getByLabel('From (clinic, lab or doctor)'),
  ).toHaveValue('Synthetic City Lab');
  await dialog(page).getByRole('button', { name: 'Save details' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(api.saves).toHaveLength(2);
  expect(api.saves[1]).toMatchObject({
    expectedRevision: 0,
    provider: 'Synthetic City Lab',
    origins: {
      type: { from: 'entered' },
      date: { from: 'entered' },
      provider: { from: 'entered' },
    },
  });
});

test('details dialog is accessible and fits narrow screens', async ({
  page,
}) => {
  await setup(page);
  await clickDocumentAction(page, 'Edit details', reportTitle);
  await dialog(page).getByRole('button', { name: 'Use these' }).click();
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
    ).toBe(false);
    const box = await dialog(page)
      .getByRole('button', { name: 'Use these' })
      .boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const chip = await dialog(page)
    .locator('label')
    .filter({ hasText: 'Lab report' })
    .boundingBox();
  expect(chip!.height).toBeGreaterThanOrEqual(44);
  const results = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 800 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
  const page360 = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(page360.violations).toEqual([]);
});
