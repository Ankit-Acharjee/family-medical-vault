import { Buffer } from 'node:buffer';
import { expect as baseExpect } from '@playwright/test';
import { ensurePatientSelected } from './access-journey.mjs';
import {
  downloadAndVerifySha256,
  moveFixtureToTrash,
} from './owner-journey.mjs';

const expect = baseExpect.configure({ timeout: 30000 });

const OWNER_NAME = 'FMV E2E OWNER';
const MARKER = 'SYNTHETIC TEST - NO MEDICAL DATA';
const ALLOWED_BASE_URLS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);
const FIXTURE_NAME_RE = /^FMV_E2E_[0-9a-fA-F]{32}\.png$/;
const SHA256_RE = /^[0-9a-fA-F]{64}$/;

function createStepError(step, { cleanupRequired, leftInTrash, failureKind }) {
  const err = new Error(`LIVE_STEP_${step}`);
  err.cleanupRequired = cleanupRequired;
  err.leftInTrash = leftInTrash;
  err.failureKind = failureKind === 'timeout' ? 'timeout' : 'failed';
  return err;
}

function classifyFailure(error) {
  const name = typeof error?.name === 'string' ? error.name : '';
  const msg = typeof error?.message === 'string' ? error.message : '';
  return name === 'TimeoutError' || /timeout|timed out/i.test(msg)
    ? 'timeout'
    : 'failed';
}

function validateInputs({
  ownerPage,
  baseURL,
  fixture,
  inspect,
  onStep,
  scannedPdf,
}) {
  if (
    !ownerPage ||
    typeof ownerPage.goto !== 'function' ||
    typeof ownerPage.getByRole !== 'function'
  )
    return false;
  if (!ALLOWED_BASE_URLS.has(baseURL)) return false;
  if (typeof inspect !== 'function') return false;
  if (onStep !== undefined && typeof onStep !== 'function') return false;
  if (!fixture || typeof fixture !== 'object') return false;
  if (typeof scannedPdf !== 'boolean') return false;
  const namePattern = scannedPdf
    ? /^FMV_E2E_[0-9a-fA-F]{32}\.pdf$/
    : FIXTURE_NAME_RE;
  if (typeof fixture.name !== 'string' || !namePattern.test(fixture.name))
    return false;
  if (fixture.name.includes(MARKER)) return false;
  if (fixture.mimeType !== (scannedPdf ? 'application/pdf' : 'image/png'))
    return false;
  const hasBytes =
    Buffer.isBuffer(fixture.buffer) || fixture.buffer instanceof Uint8Array;
  if (!hasBytes || fixture.buffer.byteLength === 0) return false;
  if (typeof fixture.sha256 !== 'string' || !SHA256_RE.test(fixture.sha256))
    return false;
  return true;
}

async function closeOpenDialogs(ownerPage) {
  try {
    const dialog = ownerPage.getByRole('dialog').first();
    if (!(await dialog.isVisible().catch(() => false))) return;
    const closeBtn = dialog.getByRole('button', {
      name: 'Close dialog',
      exact: true,
    });
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click({ timeout: 2000 }).catch(() => {});
    } else {
      await ownerPage.keyboard.press('Escape').catch(() => {});
    }
  } catch {
    /* preserve the original step failure */
  }
}

export async function runOcrJourney({
  ownerPage,
  baseURL,
  fixture,
  inspect,
  onStep,
  scannedPdf = false,
}) {
  if (
    !validateInputs({
      ownerPage,
      baseURL,
      fixture,
      inspect,
      onStep,
      scannedPdf,
    })
  ) {
    throw createStepError('init', {
      cleanupRequired: false,
      leftInTrash: false,
      failureKind: 'failed',
    });
  }

  const completedSteps = [];
  let activeStep = 'upload';
  let leftInTrash = false;
  let savedTextVerified = false;
  let contentSearchVerified = false;
  let originalIntegrityVerified = false;
  let embeddedTextAbsent = false;

  const previewBtn = ownerPage.getByRole('button', {
    name: `Preview ${fixture.name}`,
    exact: true,
  });
  const searchBox = ownerPage.getByRole('searchbox', {
    name: 'Search documents',
  });

  async function runStep(code, fn) {
    activeStep = code;
    await fn();
    if (onStep) await onStep(code);
    completedSteps.push(code);
  }

  try {
    await runStep('upload', async () => {
      await ownerPage.goto(`${baseURL}/#documents`);
      await ensurePatientSelected(ownerPage, OWNER_NAME);
      await ownerPage
        .getByRole('button', { name: 'Upload', exact: true })
        .click();
      const uploadDialog = ownerPage.getByRole('dialog', {
        name: 'Upload documents',
        exact: true,
      });
      await expect(uploadDialog).toBeVisible();
      await uploadDialog.getByLabel(/Choose files/).setInputFiles({
        name: fixture.name,
        mimeType: fixture.mimeType,
        buffer: fixture.buffer,
      });
      await uploadDialog
        .getByRole('button', { name: 'Upload selected files', exact: true })
        .click();
      await expect(uploadDialog).toBeHidden({ timeout: 90000 });
      await expect(previewBtn).toBeVisible();
      await inspect('uploaded');
    });

    await runStep('not_indexed', async () => {
      await searchBox.fill('SYNTHETIC');
      await expect(previewBtn).toHaveCount(0);
      await inspect('not_indexed');
      await searchBox.clear();
      await expect(previewBtn).toBeVisible();
    });

    await runStep('extract', async () => {
      if (scannedPdf) {
        await ownerPage
          .getByRole('button', {
            name: `Extract text ${fixture.name}`,
            exact: true,
          })
          .click();
        const embedded = ownerPage.getByRole('dialog', {
          name: 'Extracted text',
          exact: true,
        });
        await expect(embedded).toBeVisible();
        await expect(embedded).toContainText('No embedded text found.');
        embeddedTextAbsent = true;
        await embedded
          .getByRole('button', { name: 'Close dialog', exact: true })
          .click();
        await expect(embedded).toBeHidden();
      }

      await ownerPage
        .getByRole('button', {
          name: `Recognize text (OCR) ${fixture.name}`,
          exact: true,
        })
        .click();
      const extractedDialog = ownerPage.getByRole('dialog', {
        name: 'Recognized text (OCR)',
        exact: true,
      });
      await expect(extractedDialog).toBeVisible();
      if (scannedPdf) {
        await expect(
          extractedDialog.getByLabel('Page number', { exact: true }),
        ).toHaveValue('1');
        await expect(
          extractedDialog.getByLabel('Recognize a page range (up to 5 pages)', {
            exact: true,
          }),
        ).not.toBeChecked();
      }
      await extractedDialog
        .getByRole('button', { name: 'Start OCR', exact: true })
        .click();
      await expect(extractedDialog).toContainText(MARKER, { timeout: 90000 });
      await expect(extractedDialog).toContainText('Unverified');
      await inspect('extracted');
    });

    await runStep('save', async () => {
      const extractedDialog = ownerPage.getByRole('dialog', {
        name: 'Recognized text (OCR)',
        exact: true,
      });
      const saveBtn = extractedDialog.getByRole('button', {
        name: 'Save text',
        exact: true,
      });
      await expect(saveBtn).toBeEnabled();
      await saveBtn.click();
      const statusText =
        'Unverified text saved. Reopen it with Saved text on the document.';
      const status = ownerPage
        .getByRole('status')
        .filter({ hasText: statusText })
        .first();
      await expect(status).toContainText(statusText);
      await inspect('saved');
      await extractedDialog
        .getByRole('button', { name: 'Close dialog', exact: true })
        .click();
      await expect(extractedDialog).toBeHidden();
    });

    await runStep('reopen', async () => {
      await ownerPage
        .getByRole('button', {
          name: `Saved text ${fixture.name}`,
          exact: true,
        })
        .click();
      const savedDialog = ownerPage.getByRole('dialog', {
        name: 'Saved text',
        exact: true,
      });
      await expect(savedDialog).toBeVisible();
      await expect(savedDialog).toContainText(MARKER);
      await expect(savedDialog).toContainText(/Unverified/i);
      await inspect('reopened');
      savedTextVerified = true;
      await savedDialog
        .getByRole('button', { name: 'Close dialog', exact: true })
        .click();
      await expect(savedDialog).toBeHidden();
    });

    await runStep('search', async () => {
      await searchBox.fill('SYNTHETIC');
      await expect(previewBtn).toBeVisible();
      const row = ownerPage.locator('li').filter({ has: previewBtn });
      await expect(row).toContainText('Saved text match · Unverified');
      await inspect('search');
      contentSearchVerified = true;
      await searchBox.clear();
    });

    await runStep('original_integrity', async () => {
      const downloadBtn = ownerPage.getByRole('button', {
        name: `Download ${fixture.name}`,
        exact: true,
      });
      await downloadAndVerifySha256(ownerPage, downloadBtn, fixture.sha256);
      await inspect('integrity');
      originalIntegrityVerified = true;
    });

    await runStep('cleanup', async () => {
      await moveFixtureToTrash(ownerPage, fixture.name);
      await expect(previewBtn).toHaveCount(0);
      await inspect('trashed');
      leftInTrash = true;
    });

    return {
      completedSteps,
      cleanupRequired: false,
      leftInTrash,
      savedTextVerified,
      contentSearchVerified,
      originalIntegrityVerified,
      ...(scannedPdf ? { embeddedTextAbsent } : {}),
    };
  } catch (error) {
    await closeOpenDialogs(ownerPage);
    throw createStepError(activeStep, {
      cleanupRequired: !leftInTrash,
      leftInTrash,
      failureKind: classifyFailure(error),
    });
  }
}
