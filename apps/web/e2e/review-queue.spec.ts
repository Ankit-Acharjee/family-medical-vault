import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  extractionEngineVersions,
  isClinicalReviewResult,
  isDiagnosisReviewResult,
  isExtractionReadResult,
  isMedicationReviewResult,
  isReviewQueuePage,
  type ReviewQueuePage,
} from '@fmv/contracts';
import { documentRow } from './support/documents';

test.use({ timezoneId: 'UTC', locale: 'en-GB' });

const patientId = '11111111-1111-4111-8111-111111111111';
const first = '22222222-2222-4222-8222-222222222221';
const second = '22222222-2222-4222-8222-222222222222';
const sha = 'a'.repeat(64);
const item = (documentId: string, title: string, day: number) => ({
  documentId,
  title,
  uploadedAt: new Date(Date.UTC(2025, 2, day, 9)).toISOString(),
  extractionRevision: 3,
  lifecycleVersion: 0,
  pending: {
    lab: documentId === first ? 4 : 0,
    medication: 1,
    diagnosis: 0,
  },
});
const page = (items: ReturnType<typeof item>[]): ReviewQueuePage => ({
  patientId,
  total: items.length,
  items,
  nextCursor: null,
  incomplete: false,
});
const context = {
  sourceRevision: 3,
  sourceSha256: sha,
  lifecycleVersion: 0,
  revision: 0,
  canVerify: true,
};
const extraction = {
  context: {
    sourceSha256: sha,
    lifecycleVersion: 0,
    revision: 3,
    canSave: true,
  },
  snapshot: {
    method: 'pdf-text',
    engineVersion: extractionEngineVersions['pdf-text'],
    pages: [{ page: 1, text: 'SYNTHETIC report text' }],
    partial: false,
    partialReason: null,
    downsized: false,
    revision: 3,
    sourceSha256: sha,
    savedAt: '2025-03-12T09:00:00.000Z',
    unverified: true,
  },
};
const empty = { context, candidates: [], snapshot: null };

async function setup(
  p: Page,
  relationship: 'self' | 'caregiver' = 'self',
  options: { failQueue?: boolean } = {},
) {
  expect(isExtractionReadResult(extraction)).toBe(true);
  expect(isClinicalReviewResult(empty)).toBe(true);
  expect(isMedicationReviewResult(empty)).toBe(true);
  expect(isDiagnosisReviewResult(empty)).toBe(true);
  let queue = page([
    item(first, 'SYNTHETIC blood panel.pdf', 12),
    item(second, 'SYNTHETIC pharmacy note.pdf', 3),
  ]);
  expect(isReviewQueuePage(queue)).toBe(true);
  const failQueue = options.failQueue ?? false;
  const state = { queueReads: 0, setAside: [] as unknown[] };
  await p.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/api/auth/bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } });
    if (path === '/api/auth/account')
      return route.fulfill({
        json: { email: 'fixture@example.test', contextId: 'review-context' },
      });
    if (path === '/api/patients')
      return route.fulfill({
        json: {
          patients: [
            {
              id: patientId,
              displayName: 'SYNTHETIC Asha Rao',
              relationship,
              capabilities: [{ action: 'view', scope: { kind: 'patient' } }],
            },
          ],
        },
      });
    if (path.endsWith('/review-queue')) {
      state.queueReads += 1;
      if (failQueue) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: queue });
    }
    if (path.endsWith('/set-aside')) {
      state.setAside.push(route.request().postDataJSON());
      queue = page(queue.items.filter((i) => !path.includes(i.documentId)));
      return route.fulfill({ json: { setAside: true, changed: true } });
    }
    if (path.endsWith('/extraction'))
      return route.fulfill({ json: extraction });
    if (/(clinical|medication|diagnosis)-review$/.test(path))
      return route.fulfill({ json: empty });
    if (path.endsWith('/documents'))
      return route.fulfill({
        json: {
          storageReady: true,
          documents: [
            ['d1', 'SYNTHETIC checked report.pdf', 'reviewed'],
            ['d2', 'SYNTHETIC waiting report.pdf', 'needsReview'],
            ['d3', 'SYNTHETIC scan.pdf', 'stored'],
            ['d4', 'SYNTHETIC export only.pdf', undefined],
          ].map(([id, title, status], index) => ({
            id,
            patientId,
            title,
            categoryId: 'c1',
            categoryName: 'Unclassified',
            createdAt: new Date(Date.UTC(2026, 10, 20 - index)).toISOString(),
            canView: id !== 'd4',
            canExport: true,
            bytes: 10,
            mimeType: 'application/pdf',
            ...(status ? { status } : {}),
          })),
        },
      });
    if (path.endsWith('/documents/search'))
      return route.fulfill({ json: { documentIds: [], truncated: false } });
    return route.fulfill({ status: 404, json: {} });
  });
  return { state };
}
async function choosePatient(p: Page) {
  await p.goto('/');
  await p
    .getByRole('button', { name: 'Select patient: No patient selected' })
    .click();
  await p
    .getByRole('dialog')
    .getByRole('button', { name: /SYNTHETIC Asha Rao/ })
    .click();
}
const noHorizontalScroll = async (p: Page) =>
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
const plain = async (p: Page) => {
  const text = (await p.getByRole('dialog').first().innerText()) ?? '';
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d\d-\d\dT/);
};

test('owner checks reports one by one, puts one off and sets one aside', async ({
  page: p,
}) => {
  const f = await setup(p);
  await choosePatient(p);
  const row = p.getByRole('button', { name: /Needs your check/ });
  await expect(row).toContainText('2 reports have values to check');
  await expect(
    p.getByRole('region', { name: '1 thing for today' }),
  ).toBeVisible();
  await row.click();
  const dialog = p.getByRole('dialog', { name: 'Values to check' });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(
    '2 reports have values to check',
  );
  const card = dialog.getByRole('button', { name: /SYNTHETIC blood panel/ });
  await expect(card).toContainText('Uploaded 12 Mar 2025');
  await expect(card).toContainText('4 lab results');
  await expect(card).toContainText('1 medicine');
  await plain(p);
  expect(
    (
      await new AxeBuilder({ page: p })
        .include('[role="dialog"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await noHorizontalScroll(p);

  await card.click();
  await expect(dialog).toContainText('Report 1 of 2');
  const heading = dialog.getByRole('heading', {
    name: 'SYNTHETIC blood panel.pdf',
  });
  await expect(heading).toBeFocused();
  await expect(
    dialog.getByRole('link', { name: /View original/ }),
  ).toHaveAttribute(
    'href',
    `/api/patients/${patientId}/documents/${first}/preview`,
  );
  await plain(p);
  await noHorizontalScroll(p);

  await dialog.getByRole('button', { name: 'Later' }).click();
  await expect(
    dialog.getByRole('heading', { name: 'SYNTHETIC pharmacy note.pdf' }),
  ).toBeFocused();
  await expect(dialog).toContainText('Report 1 of 2');
  expect(f.state.setAside).toHaveLength(0);

  await dialog.getByRole('button', { name: 'Done with this report' }).click();
  const confirm = p.getByRole('dialog', { name: 'Done with this report?' });
  await expect(confirm).toContainText(
    'Anything you didn’t save won’t be added to your records.',
  );
  await confirm.getByRole('button', { name: 'Keep checking' }).click();
  await expect(confirm).toHaveCount(0);
  expect(f.state.setAside).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Done with this report' }).click();
  await confirm.getByRole('button', { name: 'Yes, I’m done' }).click();
  await expect(dialog.getByRole('status').first()).toContainText(
    'Nothing new was added to your records.',
  );
  expect(f.state.setAside).toEqual([
    {
      requestId: expect.any(String),
      extractionRevision: 3,
      lifecycleVersion: 0,
      confirmed: true,
    },
  ]);
  await expect(
    dialog.getByRole('heading', { name: 'SYNTHETIC blood panel.pdf' }),
  ).toBeFocused();
  await expect(dialog).toContainText('Report 1 of 1');
  await p.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect(row).toContainText('1 report has values to check');
});

test('a failed queue read hides the row instead of guessing', async ({
  page: p,
}) => {
  const f = await setup(p, 'self', { failQueue: true });
  await choosePatient(p);
  await expect(p.getByRole('region', { name: 'Today' })).toBeVisible();
  await expect(p.getByRole('button', { name: /Needs your check/ })).toHaveCount(
    0,
  );
  expect(f.state.queueReads).toBeGreaterThan(0);
});

test('caregivers never request or see the review queue', async ({
  page: p,
}) => {
  const f = await setup(p, 'caregiver');
  await choosePatient(p);
  await expect(p.getByText('Shortcuts for these records.')).toBeVisible();
  await expect(p.getByRole('button', { name: /Needs your check/ })).toHaveCount(
    0,
  );
  expect(f.state.queueReads).toBe(0);
});

test('document rows show a plain status badge linked to the row', async ({
  page: p,
}) => {
  await setup(p);
  await choosePatient(p);
  await p.evaluate(() => {
    window.location.hash = 'documents';
  });
  const waiting = documentRow(p, 'SYNTHETIC waiting report.pdf');
  await expect(waiting).toBeVisible();
  await expect(waiting).toHaveAccessibleDescription(/Needs a check/);
  await expect(
    documentRow(p, 'SYNTHETIC checked report.pdf'),
  ).toHaveAccessibleDescription(/Checked/);
  await expect(
    documentRow(p, 'SYNTHETIC scan.pdf'),
  ).toHaveAccessibleDescription(/Stored/);
  await expect(
    documentRow(p, 'SYNTHETIC export only.pdf'),
  ).not.toHaveAccessibleDescription(/Stored|Checked|Needs a check|Text saved/);
  expect(
    (
      await new AxeBuilder({ page: p })
        .include('.docs-list')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await noHorizontalScroll(p);
});

test('queue, report step and status badges fit a 360px screen', async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 360, height: 780 });
  await setup(p);
  await choosePatient(p);
  await p.getByRole('button', { name: /Needs your check/ }).click();
  const dialog = p.getByRole('dialog', { name: 'Values to check' });
  await expect(
    dialog.getByRole('button', { name: /SYNTHETIC blood panel/ }),
  ).toBeVisible();
  await noHorizontalScroll(p);
  await dialog.getByRole('button', { name: /SYNTHETIC blood panel/ }).click();
  await expect(dialog).toContainText('Report 1 of 2');
  await noHorizontalScroll(p);
  await p.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await p.evaluate(() => {
    window.location.hash = 'documents';
  });
  await expect(documentRow(p, 'SYNTHETIC waiting report.pdf')).toBeVisible();
  await noHorizontalScroll(p);
});
