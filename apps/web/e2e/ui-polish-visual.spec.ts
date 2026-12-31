import {
  actionReturnFocus,
  clickDocumentAction,
  documentAction,
  documentSheet,
  isPhone,
  openDocument,
} from './support/documents';
import { isHomeSummaryRead } from './support/home-reads';
import AxeBuilder from '@axe-core/playwright';
import { createHash } from 'node:crypto';
import {
  classifyMeasurementDate,
  classifyMeasurementResult,
  isMeasurementWorkspace,
  isMedicationReconciliationsPage,
  measurementMember,
  type ConfirmedMeasurement,
  type MedicationReconciliationsPage,
  type MedicationReconciliationView,
  type MeasurementWorkspace,
} from '@fmv/contracts';
import {
  expect,
  test,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';

/*
 * Visual/layout acceptance for the overall UI polish pass.
 * Every API request is intercepted before navigation with synthetic,
 * clearly fake fixtures; unexpected API paths fail the test. Screenshots are
 * written to the test output directory for human inspection.
 */

const patientName = 'Synthetic Fixture Person With A Deliberately Long Name';
const patient = {
  id: 'fixture-patient',
  displayName: patientName,
  relationship: 'self',
  capabilities: ['view', 'upload', 'edit', 'export', 'manage'].map(
    (action) => ({ action, scope: { kind: 'patient' } }),
  ),
};
const baseDocument = {
  patientId: patient.id,
  mimeType: 'application/pdf',
  bytes: 5,
  categoryId: 'general',
  categoryName: 'General',
  canView: true,
  canExport: true,
  canEdit: true,
  canManageConsent: true,
};
const documents = [
  {
    ...baseDocument,
    id: 'fixture-doc-1',
    title: 'synthetic-fixture-report.pdf',
    createdAt: '2026-01-02T09:00:00Z',
  },
  {
    ...baseDocument,
    id: 'fixture-doc-2',
    title: `synthetic-${'long-filename-'.repeat(8)}scan.png`,
    mimeType: 'image/png',
    createdAt: '2026-01-01T09:00:00Z',
    canManageConsent: false,
  },
  {
    ...baseDocument,
    id: 'fixture-doc-3',
    title: 'synthetic-export-only.pdf',
    createdAt: '2025-12-30T09:00:00Z',
    canView: false,
    canEdit: false,
    canManageConsent: false,
  },
];
const trash = [
  {
    ...baseDocument,
    id: 'fixture-trash-1',
    title: 'synthetic-removed-fixture.pdf',
    createdAt: '2025-12-01T09:00:00Z',
    deletedAt: '2026-01-03T09:00:00Z',
    restoreUntil: '2026-02-02T09:00:00Z',
    canRestore: true,
    canView: false,
    canExport: false,
    canEdit: false,
  },
];
const access = {
  grants: [
    {
      id: 'fixture-grant',
      actions: ['view', 'upload'],
      scope: { kind: 'patient' },
      expiresAt: null,
      revokedAt: null,
      recipientName: 'Synthetic Caregiver',
      recipientPersonId: '00000000-0000-4000-8000-00000000000a',
    },
  ],
  invitations: [
    {
      id: 'fixture-invitation',
      actions: ['view'],
      scope: { kind: 'patient' },
      expiresAt: '2026-12-01T00:00:00Z',
      state: 'claimed',
      recipientName: 'Synthetic Invitee',
      recipientPersonId: '00000000-0000-4000-8000-00000000000b',
    },
  ],
};

const viewports = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

async function interceptApi(page: Page) {
  const unexpected: string[] = [];
  // Registered first so specific routes below take precedence.
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!isHomeSummaryRead(path)) unexpected.push(path);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.route('**/api/auth/bootstrap', (route) =>
    route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } }),
  );
  await page.route('**/api/auth/account', (route) =>
    route.fulfill({
      json: { email: 'fixture@example.test', contextId: 'fixture-context' },
    }),
  );
  await page.route('**/api/patients', (route) =>
    route.fulfill({ json: { patients: [patient] } }),
  );
  await page.route(`**/api/patients/${patient.id}/documents`, (route) =>
    route.fulfill({ json: { documents, storageReady: true } }),
  );
  await page.route(`**/api/patients/${patient.id}/trash`, (route) =>
    route.fulfill({ json: { documents: trash } }),
  );
  await page.route(`**/api/patients/${patient.id}/categories`, (route) =>
    route.fulfill({
      json: { categories: [{ id: 'general', name: 'General' }] },
    }),
  );
  await page.route(
    `**/api/patients/${patient.id}/documents/fixture-doc-1/preview`,
    (route) => route.fulfill({ body: '%PDF-', contentType: 'application/pdf' }),
  );
  await page.route(`**/api/patients/${patient.id}/access`, (route) =>
    route.fulfill({ json: access }),
  );
  return unexpected;
}

async function open(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript((value) => {
    try {
      localStorage.setItem('fmv.theme', value);
    } catch {
      // Storage may be unavailable; the theme assertion below will catch it.
    }
  }, theme);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page
    .getByRole('button', { name: 'Select patient: No patient selected' })
    .click();
  const dialog = page.getByRole('dialog');
  // Choosing a profile is the first task in the patient dialog.
  const choice = dialog.getByRole('button', {
    name: new RegExp(`^${patientName}`),
  });
  await expect(choice).toBeVisible();
  const createManaged = dialog.getByRole('button', {
    name: 'Create managed profile',
  });
  expect((await choice.boundingBox())!.y).toBeLessThan(
    (await createManaged.boundingBox())!.y,
  );
  await choice.click();
  await expect(dialog).toBeHidden();
}

async function goTo(page: Page, hash: string, heading: string) {
  await page.evaluate((value) => {
    window.location.hash = value;
  }, hash);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
}

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const result = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(result.scroll, `horizontal overflow: ${label}`).toBeLessThanOrEqual(
    result.viewport,
  );
}

async function expectTouchTarget(locator: Locator, label: string) {
  const box = await locator.boundingBox();
  expect(box, `${label} missing`).not.toBeNull();
  expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(44);
  expect(box!.width, `${label} width`).toBeGreaterThanOrEqual(44);
}

async function capture(page: Page, name: string, testInfo: TestInfo) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // Full-page captures stitch the fixed mobile nav mid-page; that is a
  // screenshot artefact, not a layout bug. The viewport-only capture shows
  // what a person actually sees at 390x844 / 1440x1000.
  await page.screenshot({
    path: testInfo.outputPath(`${name}.png`),
    fullPage: true,
    animations: 'disabled',
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath(`${name}-viewport.png`),
    fullPage: false,
    animations: 'disabled',
    scale: 'css',
  });
}

async function axe(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations, `axe: ${label}`).toEqual([]);
}

test.describe.configure({ mode: 'parallel' });
// Viewports are set explicitly below; run once in the desktop project.
test.skip(
  ({ isMobile }) => isMobile,
  'Explicit desktop/mobile viewports are exercised in the desktop project.',
);

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: documents list, trash, preview and upload states`, async ({
    page,
  }, testInfo) => {
    const unexpected = await interceptApi(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await open(page, theme);
    await goTo(page, 'documents', 'Documents');
    const firstRow = page
      .getByRole('listitem')
      .filter({ hasText: 'synthetic-fixture-report.pdf' });
    await expect(firstRow).toBeVisible();

    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expectNoHorizontalOverflow(page, `documents ${viewport.name}`);
      // Patient context and page actions stay visible together.
      await expect(page.getByText(`Patient: ${patientName}`)).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Upload documents' }),
      ).toBeVisible();
      await openDocument(page, 'synthetic-fixture-report.pdf');
      for (const name of [
        'Preview synthetic-fixture-report.pdf',
        'Download synthetic-fixture-report.pdf',
        'Extract text synthetic-fixture-report.pdf',
        'Recognize text (OCR) synthetic-fixture-report.pdf',
        'Saved text synthetic-fixture-report.pdf',
        'Possible related documents synthetic-fixture-report.pdf',
        'Processing consent synthetic-fixture-report.pdf',
        'Edit title synthetic-fixture-report.pdf',
        'Move to Trash synthetic-fixture-report.pdf',
      ]) {
        const action = page.getByRole('button', { name, exact: true });
        await expect(action).toBeVisible();
        await expectTouchTarget(action, `${name} at ${viewport.name}`);
      }
      // Export-only rows offer only the permitted action.
      const exportTitle = 'synthetic-export-only.pdf';
      await openDocument(page, exportTitle);
      const exportOnly = page
        .getByRole('listitem')
        .filter({ hasText: exportTitle });
      const details = isPhone(page)
        ? documentSheet(page)
        : page.getByRole('complementary', {
            name: 'Details for ' + exportTitle,
            exact: true,
          });
      await expect(
        details.getByRole('button', { name: / synthetic-export-only\.pdf$/ }),
      ).toHaveCount(1);
      await expect(documentAction(page, 'Download', exportTitle)).toBeVisible();
      if (isPhone(page)) await page.keyboard.press('Escape');
      await expect(exportOnly.getByRole('button')).toHaveCount(1);
      await capture(page, `documents-${viewport.name}-${theme}`, testInfo);
    }

    await page.setViewportSize({ width: 1440, height: 1000 });
    await axe(page, `documents ${theme}`);

    // Preview dialog: the original renders at a usable size, not 300x150.
    await clickDocumentAction(page, 'Preview', 'synthetic-fixture-report.pdf');
    const previewDialog = page.getByRole('dialog');
    await expect(previewDialog).toBeVisible();
    const frame = previewDialog.locator('iframe');
    await expect(frame).toHaveAttribute('sandbox', '');
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      const box = (await frame.boundingBox())!;
      const dialogBox = (await previewDialog.boundingBox())!;
      expect(box.height).toBeGreaterThan(300);
      expect(box.width).toBeGreaterThan(dialogBox.width * 0.75);
      expect(dialogBox.x).toBeGreaterThanOrEqual(0);
      expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(viewport.width);
      await capture(page, `preview-${viewport.name}-${theme}`, testInfo);
    }
    await page.keyboard.press('Escape');
    await expect(previewDialog).toBeHidden();
    await expect(
      actionReturnFocus(page, 'Preview', 'synthetic-fixture-report.pdf'),
    ).toBeFocused();

    // Upload dialog with a queued synthetic file.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Upload documents' }).click();
    const uploadDialog = page.getByRole('dialog');
    await expect(uploadDialog).toContainText(patientName);
    await page.locator('#upload-files').setInputFiles({
      name: 'synthetic-upload-fixture.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 synthetic'),
    });
    await expect(uploadDialog).toContainText('synthetic-upload-fixture.pdf');
    await expect(
      uploadDialog.getByRole('button', { name: 'Upload selected files' }),
    ).toBeEnabled();
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      const box = (await uploadDialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      await expectTouchTarget(
        uploadDialog.getByRole('combobox', { name: /Category/ }),
        `upload category at ${viewport.name}`,
      );
      await capture(page, `upload-${viewport.name}-${theme}`, testInfo);
    }
    await axe(page, `upload dialog ${theme}`);
    await page.keyboard.press('Escape');
    await expect(uploadDialog).toBeHidden();

    // Trash view: segmented switch keeps its pressed state and touch size.
    await page.setViewportSize({ width: 1440, height: 1000 });
    const trashTab = page
      .getByRole('group', { name: 'Document views' })
      .getByRole('button', { name: 'Trash' });
    await trashTab.click();
    await expect(trashTab).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByRole('button', {
        name: 'Restore synthetic-removed-fixture.pdf',
      }),
    ).toBeVisible();
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expectTouchTarget(trashTab, `trash tab at ${viewport.name}`);
      await expectNoHorizontalOverflow(page, `trash ${viewport.name}`);
      await capture(page, `trash-${viewport.name}-${theme}`, testInfo);
    }

    expect(unexpected, 'unexpected API requests').toEqual([]);
  });

  test(`${theme}: family access controls are visible, grouped and usable`, async ({
    page,
  }, testInfo) => {
    const unexpected = await interceptApi(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await open(page, theme);
    await goTo(page, 'family-access', 'Family Access');
    await expect(page.getByText('Synthetic Invitee')).toBeVisible();

    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expectNoHorizontalOverflow(page, `family ${viewport.name}`);
      // Native controls must have a visible boundary and touch size.
      for (const label of [
        'Invitation code',
        'Caregiver request code',
        'What can they see?',
        'Link works for',
      ]) {
        const control = page.getByLabel(label, { exact: true });
        await expectTouchTarget(control, `${label} at ${viewport.name}`);
        const border = await control.evaluate(
          (element) => getComputedStyle(element).borderTopWidth,
        );
        expect(border, `${label} border`).not.toBe('0px');
      }
      for (const right of ['See records', 'Add records']) {
        // The checkbox glyph is small; its whole label is the pointer target.
        const option = page.locator('label').filter({
          has: page.getByRole('checkbox', { name: right, exact: true }),
        });
        await expectTouchTarget(option, `${right} option at ${viewport.name}`);
      }
      for (const name of [
        'Review invitation',
        'Accept invitation',
        'Approve invitation',
        'Cancel invitation',
        'Remove access',
        'Create caregiver request',
        'Create invitation',
      ]) {
        await expectTouchTarget(
          page.getByRole('button', { name, exact: true }),
          `${name} at ${viewport.name}`,
        );
      }
      await capture(page, `family-${viewport.name}-${theme}`, testInfo);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await axe(page, `family access ${theme}`);

    // Validation feedback still appears, near the proposal form.
    await page
      .getByRole('button', { name: 'Create caregiver request' })
      .click();
    await expect(page.getByRole('alert')).toContainText(
      'Choose at least one thing they can do',
    );
    expect(unexpected, 'unexpected API requests').toEqual([]);
  });
}

test('320px: polished screens and dialogs do not overflow', async ({
  page,
}) => {
  const unexpected = await interceptApi(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await open(page, 'light');
  const checkPage = async (hash: string, heading: string) => {
    await goTo(page, hash, heading);
    await expectNoHorizontalOverflow(page, `${hash} at 320px`);
    const nav = page.getByRole('navigation', { name: 'Mobile navigation' });
    for (const link of await nav.getByRole('link').all())
      await expectTouchTarget(link, `${hash} mobile nav link`);
  };
  await checkPage('overview', 'Overview');
  await checkPage('documents', 'Documents');
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(patientName);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  await expectNoHorizontalOverflow(page, 'upload dialog at 320px');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await checkPage('family-access', 'Family Access');
  // Trends and Medications are visited last: they receive 404s for their
  // unmocked endpoints, which may legitimately clear the patient selection.
  await checkPage('trends', 'Trends');
  await checkPage('medications', 'Medications');
  expect(
    unexpected.filter(
      (path) => !/medication|measurement|manual|reading/.test(path),
    ),
  ).toEqual([]);
});

/*
 * Populated clinical screens (Medications, Trends + manual readings) with a
 * long patient name. Synthetic, clearly fake fixtures only; every API request
 * is intercepted before navigation.
 */
const clinicalName =
  'Synthetic Clinical Fixture Person With A Deliberately Long Name';
const clinicalPatient = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  displayName: clinicalName,
  relationship: 'self',
  capabilities: [{ action: 'view', scope: { kind: 'patient' } }],
};
const clinicalDocs = [
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
];
// 1x1 synthetic PNG; its hash binds the fixture provenance to the preview.
const clinicalImage = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aP7sAAAAASUVORK5CYII=',
  'base64',
);
const clinicalImageSha = createHash('sha256')
  .update(clinicalImage)
  .digest('hex');

function medicationRecord(
  medicationId: string,
  medication: string,
  status: 'current' | 'historical',
  sourceState: MedicationReconciliationView['sourceState'],
  recordedAt: string,
): MedicationReconciliationView {
  return {
    sourceState,
    entry: {
      medicationId,
      patientId: clinicalPatient.id,
      revision: 2,
      action: 'correction',
      recordedAt,
      meaning: 'owner-recorded-medication-context',
      source: {
        documentId: clinicalDocs[0]!,
        candidateId: 'page-1-medication-0',
        sourceRevision: 1,
        sourceSha256: 'a'.repeat(64),
        lifecycleVersion: 0,
        reviewRevision: 1,
      },
      recordedStatus: status,
      fields: {
        medication,
        strength: null,
        dose: 'Owner-entered literal dose',
        frequency: 'if needed? uncertainty preserved',
        route: null,
        duration: null,
        start: 'as written, date unknown',
        end: null,
        instructions: null,
      },
    },
  };
}

/*
 * The real list contract orders entries by descending recordedAt, then
 * descending medicationId. The historical record is therefore given an older
 * timestamp (as in medications.spec) so it follows the current record.
 */
function clinicalMedications(): MedicationReconciliationsPage {
  const value: MedicationReconciliationsPage = {
    patientId: clinicalPatient.id,
    canWrite: true,
    entries: [
      medicationRecord(
        '11111111-1111-4111-8111-111111111111',
        'SYNTHETIC prescription context',
        'current',
        'current-source',
        '2026-11-17T00:00:00.000Z',
      ),
      medicationRecord(
        '22222222-2222-4222-8222-222222222222',
        'SYNTHETIC historical context',
        'historical',
        'source-review-required',
        '2026-11-16T00:00:00.000Z',
      ),
    ],
    nextCursor: null,
  };
  // Prove fixture validity against the unmodified app contract.
  expect(isMedicationReconciliationsPage(value)).toBe(true);
  return value;
}

function clinicalMeasurement(
  documentId: string,
  index: number,
): ConfirmedMeasurement {
  const fields = {
    analyte: 'Synthetic marker',
    // Literal value must render exactly; it is never rounded.
    result: index ? '2.5' : '1.230000000000000001',
    unit: 'synthetic/unit',
    reference: null,
    specimen: null,
    method: null,
    date: `2026-11-${index ? '12' : '11'}`,
    laboratory: null,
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
      patientId: clinicalPatient.id,
      documentId,
      reviewRevision: 1,
      sourceRevision: 1,
      sourceSha256: clinicalImageSha,
      lifecycleVersion: 0,
      verifiedAt: '2026-11-16T00:00:00.000Z',
    },
    result: classifyMeasurementResult(fields.result),
    collectionDate: classifyMeasurementDate(fields.date),
    comparability: { status: 'unconfirmed' },
  };
}

function clinicalWorkspace(): MeasurementWorkspace {
  const measurements = clinicalDocs.map((id, i) => {
    const m = clinicalMeasurement(id, i);
    return {
      member: measurementMember(m),
      measurement: m,
      title: `Synthetic report ${i + 1}.png`,
    };
  });
  const value: MeasurementWorkspace = {
    patientId: clinicalPatient.id,
    canConfirm: true,
    measurements,
    measurementsLimited: false,
    comparisons: [],
    comparisonsLimited: false,
    sources: measurements.map((o) => ({
      documentId: o.member.documentId,
      title: o.title,
      bytes: clinicalImage.length,
      mimeType: 'image/png',
    })),
  };
  expect(isMeasurementWorkspace(value)).toBe(true);
  return value;
}

async function interceptClinical(page: Page) {
  const unexpected: string[] = [];
  const workspace = clinicalWorkspace();
  const medications = clinicalMedications();
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/bootstrap')
      return route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } });
    if (path === '/api/auth/account')
      return route.fulfill({
        json: { email: 'fixture@example.test', contextId: 'clinical-fixture' },
      });
    if (path === '/api/patients')
      return route.fulfill({ json: { patients: [clinicalPatient] } });
    if (path.endsWith('/medication-reconciliations'))
      return route.fulfill({ json: medications });
    if (path.endsWith('/measurement-workspace'))
      return route.fulfill({ json: workspace });
    // Source details mount the original comparison, which fetches and
    // hash-checks the original. A 404 would be treated as lost access.
    if (path.endsWith('/preview'))
      return route.fulfill({
        body: clinicalImage,
        contentType: 'image/png',
        headers: { 'content-length': String(clinicalImage.length) },
      });
    if (path.endsWith('/manual-readings'))
      return route.fulfill({
        json: {
          patientId: clinicalPatient.id,
          canWrite: true,
          entries: [],
          nextCursor: null,
        },
      });
    unexpected.push(path);
    return route.fulfill({ status: 404, json: {} });
  });
  return unexpected;
}

async function openClinical(
  page: Page,
  theme: 'light' | 'dark',
  hash: 'medications' | 'trends',
  heading: string,
) {
  await page.addInitScript((value) => {
    try {
      localStorage.setItem('fmv.theme', value);
    } catch {
      // Storage may be unavailable; the theme assertion below will catch it.
    }
  }, theme);
  await page.goto(`/#${hash}`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page
    .getByRole('button', { name: 'Select patient: No patient selected' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('button', { name: new RegExp(`^${clinicalName}`) })
    .click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
}

/** Mobile header stays compact with a long name, which stays accessible. */
async function expectCompactHeader(page: Page) {
  const switcher = page.getByRole('button', {
    name: `Select patient: ${clinicalName}`,
  });
  await expect(switcher).toBeVisible();
  const banner = (await page.getByRole('banner').boundingBox())!;
  expect(banner.height, 'mobile header height').toBeLessThanOrEqual(92);
}

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: populated medications keep warnings and reach the first record`, async ({
    page,
  }, testInfo) => {
    const unexpected = await interceptClinical(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openClinical(page, theme, 'medications', 'Medications');
    const firstRecord = page.getByRole('heading', {
      name: 'SYNTHETIC prescription context',
    });
    await expect(firstRecord).toBeVisible();

    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => window.scrollTo(0, 0));
      await expectNoHorizontalOverflow(page, `medications ${viewport.name}`);
      // Patient identity and every clinical caveat remain visible.
      await expect(page.getByText(`Patient: ${clinicalName}`)).toBeVisible();
      await expect(
        page.getByText(
          'Source review alone does not create a medication record.',
          { exact: false },
        ),
      ).toBeVisible();
      await expect(page.getByText(/^Source review required\./)).toBeVisible();
      await expect(
        page.getByText('This information is not prescribing advice.', {
          exact: false,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'SYNTHETIC historical context' }),
      ).toBeVisible();
      const summary = page.getByRole('button', {
        name: 'Patient summary',
        exact: true,
      });
      const refresh = page.getByRole('button', {
        name: 'Refresh medications',
        exact: true,
      });
      for (const [name, control] of [
        [
          'Record medication',
          page.getByRole('button', { name: 'Record medication' }),
        ],
        ['Patient summary', summary],
        ['Refresh medications', refresh],
      ] as const)
        await expectTouchTarget(control, `${name} at ${viewport.name}`);
      if (viewport.name === 'mobile') {
        await expectCompactHeader(page);
        // Secondary toolbar actions share one row on phones.
        const a = (await summary.boundingBox())!;
        const b = (await refresh.boundingBox())!;
        expect(Math.abs(a.y - b.y), 'toolbar on one row').toBeLessThan(2);
        // The first record is reachable without scrolling past the nav.
        const nav = (await page
          .getByRole('navigation', { name: 'Mobile navigation' })
          .boundingBox())!;
        const record = (await firstRecord.boundingBox())!;
        expect(record.y + record.height, 'first record above nav').toBeLessThan(
          nav.y,
        );
      }
      await capture(page, `medications-${viewport.name}-${theme}`, testInfo);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await axe(page, `medications ${theme}`);
    expect(unexpected, 'unexpected API requests').toEqual([]);
  });

  test(`${theme}: populated trends keep literal values and compact controls`, async ({
    page,
  }, testInfo) => {
    const unexpected = await interceptClinical(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openClinical(page, theme, 'trends', 'Trends');
    await expect(page.getByText('1.230000000000000001').first()).toBeVisible();

    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => window.scrollTo(0, 0));
      await expectNoHorizontalOverflow(page, `trends ${viewport.name}`);
      await expect(
        page.getByText('No comparison sets are available.', { exact: false }),
      ).toBeVisible();
      await expect(
        page.getByText(
          'Results are separate until comparability is explicitly confirmed.',
          { exact: false },
        ),
      ).toBeVisible();
      await expect(page.getByText('0 of 20 results selected')).toBeVisible();
      await expect(
        page.getByText('User-reported observations, separate from verified', {
          exact: false,
        }),
      ).toBeVisible();
      await expect(
        page.getByText('No manual readings are available.', { exact: false }),
      ).toBeVisible();
      // On a single empty page both existing pagination controls remain
      // present, disabled and touch-sized; refresh stays available.
      for (const name of ['Previous readings', 'Next readings']) {
        const control = page.getByRole('button', { name, exact: true });
        await expect(control).toHaveCount(1);
        await expect(control).toBeDisabled();
        await expectTouchTarget(control, `${name} at ${viewport.name}`);
      }
      const refreshReadings = page.getByRole('button', {
        name: 'Refresh manual readings',
      });
      await expectTouchTarget(
        refreshReadings,
        `refresh readings ${viewport.name}`,
      );
      const refreshResults = page.getByRole('button', {
        name: 'Refresh results',
        exact: true,
      });
      await expectTouchTarget(
        refreshResults,
        `refresh results ${viewport.name}`,
      );
      // "Refresh results" sits beside the Verified results heading.
      const heading = (await page
        .getByRole('heading', { name: 'Verified results' })
        .boundingBox())!;
      const button = (await refreshResults.boundingBox())!;
      expect(button.y, 'refresh beside heading').toBeLessThan(
        heading.y + heading.height,
      );
      // The helper sits below the heading/Refresh row, not squeezed beside it.
      const helper = (await page
        .getByText('Exact owner-reviewed values and source evidence.', {
          exact: false,
        })
        .boundingBox())!;
      expect(helper.y, 'helper below refresh row').toBeGreaterThanOrEqual(
        button.y + button.height - 1,
      );
      if (viewport.name === 'mobile') {
        // On narrow screens the helper spans the full card content width
        // (card width minus 16px padding and 1px border per side).
        const card = (await page
          .locator('section[aria-labelledby="verified-results-title"]')
          .boundingBox())!;
        expect(helper.width, 'helper spans card width').toBeGreaterThanOrEqual(
          card.width - 36,
        );
        await expectCompactHeader(page);
      }
      await capture(page, `trends-${viewport.name}-${theme}`, testInfo);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await axe(page, `trends ${theme}`);
    expect(unexpected, 'unexpected API requests').toEqual([]);
  });
}

test('320px: populated medications and trends do not overflow', async ({
  page,
}) => {
  const unexpected = await interceptClinical(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await openClinical(page, 'light', 'medications', 'Medications');
  await expect(
    page.getByRole('heading', { name: 'SYNTHETIC prescription context' }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, 'medications at 320px');
  await expectTouchTarget(
    page.getByRole('button', { name: 'Refresh medications', exact: true }),
    'refresh medications at 320px',
  );
  await page.evaluate(() => {
    window.location.hash = 'trends';
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trends');
  await expect(page.getByText('1.230000000000000001').first()).toBeVisible();
  await expectNoHorizontalOverflow(page, 'trends at 320px');
  expect(unexpected, 'unexpected API requests').toEqual([]);
});
