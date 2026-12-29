import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  classifyMeasurementDate,
  classifyMeasurementResult,
  measurementMember,
  isMeasurementWorkspace,
  type ConfirmedMeasurement,
  type MeasurementWorkspace,
} from '@fmv/contracts';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const patientId = '11111111-1111-4111-8111-111111111111';
const now = new Date('2026-12-29T12:00:00Z');
const day = 86_400_000;
const iso = (offsetDays: number) =>
  new Date(now.getTime() + offsetDays * day).toISOString();
const link = (id: string, overrides: Record<string, unknown>) => ({
  id,
  createdAt: iso(-10),
  expiresAt: iso(2),
  revokedAt: null,
  state: 'active',
  documentIds: ['33333333-3333-4333-8333-333333333333'],
  ...overrides,
});
const uploadsPerMonth = [2, 1, 3, 0, 4, 2, 3, 2, 3, 5, 7, 1];
const documents = uploadsPerMonth.flatMap((count, month) =>
  Array.from({ length: count }, (_, index) => ({
    id: `d-${month}-${index}`,
    patientId,
    title: `SYNTHETIC upload ${month}-${index}.pdf`,
    categoryName: 'Unclassified',
    mimeType: 'application/pdf',
    bytes: 1000,
    createdAt: new Date(Date.UTC(2026, month, 2 + index, 10)).toISOString(),
    categoryId: 'c1',
    canView: true,
    canExport: true,
  })),
);

function measurement(
  documentId: string,
  values: Pick<ConfirmedMeasurement['fields'], 'analyte' | 'result' | 'date'> &
    Partial<Pick<ConfirmedMeasurement['fields'], 'unit' | 'reference'>>,
): ConfirmedMeasurement {
  const fields = {
    unit: null,
    reference: null,
    specimen: null,
    method: null,
    laboratory: null,
    ...values,
  };
  return {
    fields,
    source: {
      id: 'page-1-block-0',
      page: 1,
      unverified: true,
      confidence: 'unrated',
      fields: Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [
          k,
          v === null ? null : { value: v, excerpt: `${k}: ${v}` },
        ]),
      ) as ConfirmedMeasurement['source']['fields'],
    },
    provenance: {
      patientId,
      documentId,
      reviewRevision: 1,
      sourceRevision: 1,
      sourceSha256: 'a'.repeat(64),
      lifecycleVersion: 0,
      verifiedAt: '2026-11-16T00:00:00.000Z',
    },
    result: classifyMeasurementResult(fields.result),
    collectionDate: classifyMeasurementDate(fields.date),
    comparability: { status: 'unconfirmed' },
  };
}

function fixture(): MeasurementWorkspace {
  const measurements = [
    {
      documentId: '22222222-2222-4222-8222-222222222221',
      title: 'SYNTHETIC lipid report.pdf',
      analyte: 'SYNTHETIC HbA1c',
      result: '5.6',
      unit: '%',
      reference: '4.0-5.6',
      date: '2026-11-12',
    },
    {
      documentId: '22222222-2222-4222-8222-222222222222',
      title: 'SYNTHETIC May report.pdf',
      analyte: 'SYNTHETIC HbA1c',
      result: '6.1',
      date: '2026-05-03',
    },
    {
      documentId: '22222222-2222-4222-8222-222222222223',
      title: 'SYNTHETIC glucose report.pdf',
      analyte: 'SYNTHETIC Glucose',
      result: '92',
      unit: 'mg/dL',
      date: '2026-11',
    },
  ].map(({ documentId, title, ...fields }) => {
    const m = measurement(documentId, fields);
    return { member: measurementMember(m), measurement: m, title };
  });
  const value: MeasurementWorkspace = {
    patientId,
    canConfirm: true,
    measurements,
    measurementsLimited: false,
    comparisons: [],
    comparisonsLimited: false,
    sources: measurements.map((o) => ({
      documentId: o.member.documentId,
      title: o.title,
      bytes: 1000,
      mimeType: 'application/pdf',
    })),
  };
  expect(isMeasurementWorkspace(value)).toBe(true);
  return value;
}

type WorkspaceResponse = 'denied' | 'failed' | 'data';

async function setup(
  page: Page,
  relationship: 'self' | 'caregiver',
  workspaceResponse: WorkspaceResponse = 'denied',
) {
  const requests: string[] = [];
  let workspaceResponses = 0;
  await page.clock.setFixedTime(now);
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path === '/api/auth/bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } });
    if (path === '/api/auth/account')
      return route.fulfill({
        json: { email: 'fixture@example.test', contextId: 'home-context' },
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
    if (path.endsWith('/documents'))
      return route.fulfill({ json: { documents, storageReady: true } });
    if (path.endsWith('/measurement-workspace')) {
      await route.fulfill(
        workspaceResponse === 'data'
          ? { status: 200, json: fixture() }
          : { status: workspaceResponse === 'failed' ? 503 : 404, json: {} },
      );
      workspaceResponses += 1;
      return;
    }
    if (path.endsWith('/sharing-links'))
      return route.fulfill({
        json: {
          patientId,
          links: [
            link('22222222-2222-4222-8222-222222222221', {}),
            link('22222222-2222-4222-8222-222222222222', {
              expiresAt: iso(20),
            }),
            link('22222222-2222-4222-8222-222222222223', {
              state: 'revoked',
              revokedAt: iso(-1),
            }),
          ],
          limited: false,
        },
      });
    if (path.endsWith('/access'))
      return route.fulfill({
        json: {
          grants: [
            {
              id: 'g1',
              recipientPersonId: null,
              recipientName: 'SYNTHETIC Dev',
              actions: ['view'],
              scope: { kind: 'patient' },
              expiresAt: null,
              revokedAt: null,
            },
            {
              id: 'g2',
              recipientPersonId: null,
              recipientName: 'SYNTHETIC Former',
              actions: ['view'],
              scope: { kind: 'patient' },
              expiresAt: null,
              revokedAt: iso(-3),
            },
          ],
          invitations: [],
        },
      });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Select patient: No patient selected' })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /SYNTHETIC Asha Rao/ })
    .click();
  return {
    requests,
    get workspaceResponses() {
      return workspaceResponses;
    },
    setWorkspaceResponse(response: WorkspaceResponse) {
      workspaceResponse = response;
    },
  };
}

test('owner Home shows only share links ending this week and active access', async ({
  page,
}) => {
  await setup(page, 'self');
  const today = page.getByRole('region', { name: '1 thing for today' });
  await expect(today).toBeVisible();
  await expect(today.getByRole('link')).toHaveCount(2);
  await expect(today).toContainText('Share link for 1 document');
  await expect(
    today.getByRole('link', { name: /Medications/ }),
  ).toHaveAttribute('href', '#medications');
  const access = page.getByRole('region', { name: 'Has access' });
  await expect(access).toContainText('SYNTHETIC Dev');
  await expect(access).not.toContainText('SYNTHETIC Former');
  await expect(page.getByText('Good afternoon,')).toBeVisible();
});

test('the year timeline counts this year’s uploads per month', async ({
  page,
}) => {
  await setup(page, 'self');
  const year = page.getByRole('region', { name: 'Your 2026, in records' });
  await expect(year).toContainText('33 uploaded this year');
  const chart = year.getByRole('list', { name: /Busiest: November, 7/ });
  await expect(chart.getByText('November: 7')).toBeAttached();
  await expect(chart.getByText('April: 0')).toBeAttached();
});

test('caregiver Home makes no owner-only requests and shows shortcuts', async ({
  page,
}) => {
  const { requests } = await setup(page, 'caregiver');
  await expect(
    page.getByRole('region', { name: 'Today', exact: true }),
  ).toContainText('Shortcuts for these records.');
  await expect(page.getByRole('region', { name: 'Has access' })).toHaveCount(0);
  await expect
    .poll(() =>
      ['/documents', '/measurement-workspace'].every((suffix) =>
        requests.some((path) => path.endsWith(suffix)),
      ),
    )
    .toBe(true);
  expect(requests.some((path) => path.endsWith('/sharing-links'))).toBe(false);
  expect(requests.some((path) => path.endsWith('/access'))).toBe(false);
});

test('a denied results read hides the card without clearing the patient', async ({
  page,
}) => {
  const home = await setup(page, 'self');
  await expect.poll(() => home.workspaceResponses).toBeGreaterThan(0);
  await expect(
    page.getByRole('region', { name: 'Latest confirmed result' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Select patient: SYNTHETIC Asha Rao' }),
  ).toBeVisible();
});

test('a failed results read offers a retry', async ({ page }) => {
  const home = await setup(page, 'self', 'failed');
  const failed = page.getByRole('region', { name: 'Latest confirmed result' });
  await expect(failed.getByText('Results could not be loaded.')).toBeVisible();
  home.setWorkspaceResponse('data');
  await failed.getByRole('button', { name: 'Try again' }).click();
  const result = page.getByRole('region', { name: 'SYNTHETIC HbA1c' });
  await expect(result.getByText('5.6', { exact: true })).toBeVisible();
});

test('the latest confirmed result shows the newest dated value with its source and range', async ({
  page,
}) => {
  await setup(page, 'self', 'data');
  const result = page.getByRole('region', { name: 'SYNTHETIC HbA1c' });
  await expect(
    result.getByRole('heading', { name: 'SYNTHETIC HbA1c', level: 2 }),
  ).toBeVisible();
  await expect(result.getByText('5.6', { exact: true })).toBeVisible();
  await expect(result.getByText('%', { exact: true })).toBeVisible();
  await expect(result.getByText('Collected Nov 12, 2026')).toBeVisible();
  await expect(result.getByText('Report range: 4.0-5.6.')).toBeVisible();
  await expect(
    result.getByText('From SYNTHETIC lipid report.pdf'),
  ).toBeVisible();
  await expect(result).not.toContainText('6.1');
  await expect(page.getByText('SYNTHETIC Glucose')).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const)
  test(`populated Home passes axe in ${theme}`, async ({ page }) => {
    await setup(page, 'self');
    if (theme === 'dark')
      await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(
      page.getByRole('region', { name: '1 thing for today' }),
    ).toBeVisible();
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
