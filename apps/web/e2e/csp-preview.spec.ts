import { expect, test, type Page } from '@playwright/test';
import { clickDocumentAction } from './support/documents';
import { mockExtractionContext } from './support/extraction-context';
import { securityHeaders } from '../security-headers';

// SEC-01/05: built app under production headers; synthetic data, mocked API.
const patient = {
  id: 'csp-a',
  displayName: 'CSP Fixture Patient',
  relationship: 'self',
  capabilities: ['view', 'export', 'edit'].map((action) => ({
    action,
    scope: { kind: 'patient' },
  })),
};
const base = {
  patientId: patient.id,
  categoryId: 'general',
  categoryName: 'Unclassified',
  createdAt: '2026-12-31T09:00:00Z',
  canEdit: true,
  canView: true,
  canExport: true,
};
const imageTitle = 'Synthetic CSP image.png';
const pdfTitle = 'Synthetic CSP letter.pdf';

function pdf(text: string) {
  const stream = `BT /F1 12 Tf 36 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let value = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(value));
    value += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(value);
  value += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1))
    value += `${String(offset).padStart(10, '0')} 00000 n \n`;
  value += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(value, 'latin1');
}

async function watch(page: Page) {
  const violations: string[] = [];
  const record = (text: string) => {
    if (/Content Security Policy|Refused to/i.test(text)) violations.push(text);
  };
  page.on('console', (message) => record(message.text()));
  page.on('worker', (worker) =>
    worker.on('console', (message) => record(message.text())),
  );
  await page.addInitScript(() => {
    globalThis.addEventListener('securitypolicyviolation', (event) => {
      console.error(
        `Refused to load (CSP ${event.effectiveDirective}): ${event.blockedURI}`,
      );
    });
  });
  return violations;
}

async function vault(page: Page) {
  const png = Buffer.from(
    await page.evaluate(() => {
      const canvas = window.document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 300;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 1200, 300);
      context.fillStyle = '#000';
      context.font = 'bold 64px Arial';
      context.fillText('FAMILY VAULT TEST', 50, 150);
      return canvas.toDataURL('image/png').split(',')[1]!;
    }),
    'base64',
  );
  const letter = pdf('SYNTHETIC CSP LETTER');
  const documents = [
    {
      ...base,
      id: 'csp-image',
      title: imageTitle,
      originalTitle: 'csp-image.png',
      mimeType: 'image/png',
      bytes: png.length,
    },
    {
      ...base,
      id: 'csp-pdf',
      title: pdfTitle,
      originalTitle: 'csp-letter.pdf',
      mimeType: 'application/pdf',
      bytes: letter.length,
    },
  ];
  await mockExtractionContext(page);
  await page.route('**/api/auth/bootstrap', (route) =>
    route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } }),
  );
  await page.route('**/api/auth/account', (route) =>
    route.fulfill({
      json: { email: 'fixture@example.test', contextId: 'csp-session' },
    }),
  );
  await page.route('**/api/patients', (route) =>
    route.fulfill({ json: { patients: [patient] } }),
  );
  await page.route('**/api/patients/*/categories', (route) =>
    route.fulfill({ json: { categories: [] } }),
  );
  await page.route('**/api/patients/*/documents', (route) =>
    route.fulfill({ json: { documents, storageReady: true } }),
  );
  await page.route('**/api/patients/*/documents/*/preview', (route) => {
    const isPdf = route.request().url().includes('/csp-pdf/');
    return route.fulfill({
      body: isPdf ? letter : png,
      contentType: isPdf ? 'application/pdf' : 'image/png',
    });
  });
  await page.goto('/#documents');
  await page.getByRole('button', { name: /Select patient:/ }).click();
  await page
    .getByRole('button', { name: `${patient.displayName} (Your profile)` })
    .click();
  await expect(
    page.getByRole('button', { name: 'Active documents', exact: true }),
  ).toBeVisible();
}

test('the built app is served with the production security headers', async ({
  request,
}) => {
  for (const path of [
    '/',
    '/manifest.webmanifest',
    '/ocr-assets/v7/worker.js',
  ]) {
    const response = await request.get(path);
    expect(response.ok(), path).toBe(true);
    for (const [name, value] of Object.entries(securityHeaders))
      expect(response.headers()[name.toLowerCase()], `${path} ${name}`).toBe(
        value,
      );
  }
});

test('signed-out shell loads without CSP violations', async ({ page }) => {
  const violations = await watch(page);
  await page.route('**/api/auth/bootstrap', (route) =>
    route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } }),
  );
  await page.route('**/api/auth/account', (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await page.goto('/');
  await expect(page.getByRole('heading').first()).toBeVisible();
  expect(violations).toEqual([]);
});

test('local image OCR runs under the CSP', async ({ page }) => {
  test.setTimeout(120_000);
  const violations = await watch(page);
  await vault(page);
  await clickDocumentAction(page, 'Recognize text (OCR)', imageTitle);
  const dialog = page.getByRole('dialog', {
    name: 'Recognized text (OCR)',
    exact: true,
  });
  await dialog.getByRole('button', { name: 'Start OCR', exact: true }).click();
  await expect(dialog).toContainText('FAMILY VAULT TEST', { timeout: 90_000 });
  expect(violations).toEqual([]);
});

test('PDF preview and local text extraction run under the CSP', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const violations = await watch(page);
  await vault(page);
  await clickDocumentAction(page, 'Preview', pdfTitle);
  const preview = page.getByRole('dialog', {
    name: 'Document preview',
    exact: true,
  });
  await expect(preview.locator('iframe')).toHaveAttribute('src', /^blob:/);
  await preview
    .getByRole('button', { name: 'Close dialog', exact: true })
    .click();
  await expect(preview).toBeHidden();
  await clickDocumentAction(page, 'Extract text', pdfTitle);
  await expect(page.getByRole('dialog')).toContainText('SYNTHETIC CSP LETTER', {
    timeout: 60_000,
  });
  expect(violations).toEqual([]);
});
