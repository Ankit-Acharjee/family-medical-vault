import { expect as baseExpect } from '@playwright/test';
import { downloadAndVerifySha256 } from './owner-journey.mjs';

const expect = baseExpect.configure({ timeout: 30000 });
const OWNER_NAME = 'FMV E2E OWNER';
const OPTIONAL_RIGHTS = ['upload', 'edit', 'export', 'manage'];
const TITLE_PATTERN = /^FMV_E2E_[a-f0-9]{32}\.pdf$/;

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function appUrl(baseURL, hashPath) {
  return `${String(baseURL).replace(/\/+$/, '')}${hashPath}`;
}

function isTimeoutError(error) {
  const name = typeof error?.name === 'string' ? error.name : '';
  const message = typeof error?.message === 'string' ? error.message : '';
  return name === 'TimeoutError' || /\btimeout\b|\btimed out\b/i.test(message);
}

async function closeOpenDialogs(page) {
  if (!page) return;
  try {
    const dialogs = page.getByRole('dialog');
    const count = await dialogs.count();
    for (let i = count - 1; i >= 0; i -= 1) {
      const dialog = dialogs.nth(i);
      const closeBtn = dialog
        .getByRole('button', { name: /^(close(\s+dialog)?|cancel)$/i })
        .first();
      if ((await closeBtn.count()) > 0) {
        await closeBtn.click({ timeout: 2000 }).catch(() => {});
      } else {
        await page.keyboard.press('Escape').catch(() => {});
      }
    }
  } catch {
    // Best-effort dialog dismissal only.
  }
}

export async function ensurePatientSelected(page, patientName) {
  const pickerBtn = page.getByRole('button', { name: /^Select patient:/ });
  await expect(pickerBtn).toBeVisible();
  const text = (await pickerBtn.textContent()) || '';
  const aria = (await pickerBtn.getAttribute('aria-label')) || '';
  if (text.includes(patientName) || aria.includes(patientName)) return;

  await pickerBtn.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const choice = dialog.getByRole('button', {
    name: new RegExp(escapeRegex(patientName)),
  });
  await expect(choice).toHaveCount(1);
  await choice.click();
  await expect(dialog).toBeHidden();
  await expect(pickerBtn).toHaveAccessibleName(
    new RegExp(escapeRegex(patientName)),
  );
}

function previewButton(scope, fileName) {
  return scope.getByRole('button', {
    name: `Preview ${fileName}`,
    exact: true,
  });
}

function downloadButton(scope, fileName) {
  return scope.getByRole('button', {
    name: `Download ${fileName}`,
    exact: true,
  });
}

function documentsRegion(page, ownerName) {
  return page.getByRole('region', { name: `Documents for ${ownerName}` });
}

function familyAccessRegion(page) {
  return page.getByRole('region', { name: 'Family access' });
}

async function resolveGrantsScope(familyRegion) {
  const heading = familyRegion.getByRole('heading', {
    name: 'Grants',
    exact: true,
  });
  await expect(heading).toBeVisible();
  return heading.locator('xpath=following-sibling::ul[1]');
}

export async function runAccessJourney({
  ownerPage,
  delegatePage,
  baseURL,
  fixture,
  ownerPersonId,
  delegatePersonId,
  inspect,
  onStep,
  editExport = false,
  editedTitle = null,
}) {
  if (
    !['http://localhost:5173', 'http://127.0.0.1:5173'].includes(baseURL) ||
    !/^[a-f0-9-]{36}$/i.test(ownerPersonId ?? '') ||
    !/^[a-f0-9-]{36}$/i.test(delegatePersonId ?? '') ||
    ownerPersonId === delegatePersonId ||
    !TITLE_PATTERN.test(fixture?.name ?? '') ||
    fixture?.mimeType !== 'application/pdf' ||
    typeof editExport !== 'boolean' ||
    (editExport &&
      (typeof editedTitle !== 'string' ||
        !TITLE_PATTERN.test(editedTitle) ||
        editedTitle === fixture.name ||
        typeof fixture?.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(fixture.sha256)))
  )
    throw Error('LIVE_STEP_upload');
  const completedSteps = [];
  let activeStep = 'upload';
  let leftInTrash = false;
  let grantRevoked = false;
  let documentId = '';
  let inviteLink = '';
  let activeTitle = fixture.name;
  let titleEdited = false;
  let originalIntegrityVerified = false;

  async function runStep(code, action) {
    activeStep = code;
    await action();
    await onStep?.(code);
    completedSteps.push(code);
  }

  async function downloadAndVerify(scope, title) {
    const btn = downloadButton(scope, title);
    await expect(btn).toBeVisible();
    await downloadAndVerifySha256(delegatePage, btn, fixture.sha256);
  }

  try {
    await runStep('upload', async () => {
      await ownerPage.goto(appUrl(baseURL, '/#documents'));
      await ensurePatientSelected(ownerPage, OWNER_NAME);
      await ownerPage
        .getByRole('button', { name: 'Upload', exact: true })
        .click();

      const uploadDialog = ownerPage.getByRole('dialog', {
        name: 'Upload documents',
      });
      await expect(uploadDialog).toBeVisible();
      await uploadDialog.getByLabel(/Choose files/).setInputFiles({
        name: fixture.name,
        mimeType: fixture.mimeType,
        buffer: fixture.buffer,
      });
      await uploadDialog
        .getByRole('button', { name: 'Upload selected files' })
        .click();
      await expect(uploadDialog).toBeHidden({ timeout: 90000 });

      const ownerDocs = documentsRegion(ownerPage, OWNER_NAME);
      await expect(ownerDocs).toBeVisible();
      await expect(previewButton(ownerDocs, fixture.name)).toBeVisible();

      const uploaded = await inspect('uploaded');
      if (!uploaded?.documentId) throw new Error('missing_document_id');
      documentId = String(uploaded.documentId);
    });

    await runStep('private_default', async () => {
      await inspect('private_default');
    });

    await runStep('invite', async () => {
      await ownerPage.goto(appUrl(baseURL, '/#family-access'));
      await ensurePatientSelected(ownerPage, OWNER_NAME);

      const familyRegion = familyAccessRegion(ownerPage);
      await expect(familyRegion).toBeVisible();
      const checkedRights = editExport
        ? new Set(['edit', 'export'])
        : new Set();
      await familyRegion.getByRole('checkbox', { name: /\bview\b/i }).check();
      for (const right of OPTIONAL_RIGHTS) {
        const checkbox = familyRegion.getByRole('checkbox', {
          name: new RegExp(`\\b${right}\\b`, 'i'),
        });
        if (checkedRights.has(right)) {
          await checkbox.check();
        } else {
          await checkbox.uncheck();
        }
      }

      await familyRegion
        .getByLabel('Scope', { exact: true })
        .selectOption('document');
      await familyRegion.getByLabel('Document ID').fill(documentId);
      await familyRegion.getByLabel(/Expires after hours/).fill('1');
      await familyRegion
        .getByRole('button', { name: 'Create invitation' })
        .click();

      const linkInput = familyRegion.getByLabel('Secure invite link');
      await expect(linkInput).toBeVisible();
      await expect(linkInput).toHaveValue(/\S+/);
      inviteLink = await linkInput.inputValue();
      await inspect('invited', { link: inviteLink });
    });

    await runStep('claim_without_access', async () => {
      await delegatePage.goto(inviteLink);
      const delegateFamily = familyAccessRegion(delegatePage);
      await expect(delegateFamily).toBeVisible();
      await delegateFamily
        .getByRole('button', { name: 'Review invitation' })
        .click();
      await delegateFamily
        .getByRole('button', { name: 'Claim invitation' })
        .click();

      const claimedStatus = delegatePage.getByRole('status').filter({
        hasText: 'Invitation claimed. Access requires manager approval.',
      });
      await expect(claimedStatus).toBeVisible();
      await inspect('claimed');
    });

    await runStep('approve', async () => {
      await ownerPage.reload();
      await ensurePatientSelected(ownerPage, OWNER_NAME);
      if (!ownerPage.url().endsWith('#family-access')) {
        await ownerPage.goto(appUrl(baseURL, '/#family-access'));
        await ensurePatientSelected(ownerPage, OWNER_NAME);
      }

      const familyRegion = familyAccessRegion(ownerPage);
      await expect(familyRegion).toBeVisible();
      const inviteItem = familyRegion
        .locator('li')
        .filter({ hasText: delegatePersonId })
        .filter({ hasText: documentId });
      await expect(inviteItem).toHaveCount(1);

      const approveBtn = inviteItem.getByRole('button', {
        name: 'Approve invitation',
      });
      await approveBtn.click();
      await expect(approveBtn).toBeHidden();
      await inspect('approved');
    });

    await runStep(editExport ? 'edit_export' : 'view_only', async () => {
      await delegatePage.goto(appUrl(baseURL, '/#documents'));
      await delegatePage.reload();
      await ensurePatientSelected(delegatePage, OWNER_NAME);

      const delegateDocs = documentsRegion(delegatePage, OWNER_NAME);
      await expect(delegateDocs).toBeVisible();
      await previewButton(delegateDocs, activeTitle).click();

      const previewDialog = delegatePage.getByRole('dialog', {
        name: 'Document preview',
      });
      await expect(previewDialog).toBeVisible();
      const frame = previewDialog
        .locator('iframe')
        .and(
          previewDialog.getByTitle(`Preview ${activeTitle}`, { exact: true }),
        );
      await expect(frame).toBeVisible();
      await previewDialog
        .getByRole('button', { name: 'Close dialog', exact: true })
        .click();
      await expect(previewDialog).toBeHidden();

      if (!editExport) {
        await expect(downloadButton(delegateDocs, activeTitle)).toHaveCount(0);
        await inspect('view_only');
        return;
      }

      await inspect('authorized');
      await downloadAndVerify(delegateDocs, activeTitle);

      await delegateDocs
        .getByRole('button', {
          name: `Edit title ${activeTitle}`,
          exact: true,
        })
        .click();

      const editTitleDialog = delegatePage.getByRole('dialog', {
        name: 'Edit document title',
      });
      await expect(editTitleDialog).toBeVisible();
      await editTitleDialog.getByLabel('Document title').fill(editedTitle);
      await editTitleDialog
        .getByRole('button', { name: 'Save title', exact: true })
        .click();
      await expect(editTitleDialog).toBeHidden();
      await expect(
        delegatePage.getByText('Document title updated.').first(),
      ).toBeVisible();
      await expect(previewButton(delegateDocs, editedTitle)).toBeVisible();
      await expect(previewButton(delegateDocs, activeTitle)).toHaveCount(0);

      activeTitle = editedTitle;
      await inspect('renamed');

      await downloadAndVerify(delegateDocs, activeTitle);
      titleEdited = true;
      originalIntegrityVerified = true;
    });

    await runStep('revoke', async () => {
      await ownerPage.goto(appUrl(baseURL, '/#family-access'));
      await ownerPage.reload();
      await ensurePatientSelected(ownerPage, OWNER_NAME);

      const familyRegion = familyAccessRegion(ownerPage);
      await expect(familyRegion).toBeVisible();
      const grantsScope = await resolveGrantsScope(familyRegion);
      const grantItem = grantsScope
        .locator('li')
        .filter({ hasText: delegatePersonId })
        .filter({ hasText: documentId });
      await expect(grantItem).toHaveCount(1);

      const revokeBtn = grantItem.getByRole('button', { name: 'Revoke grant' });
      await revokeBtn.click();
      await expect(revokeBtn).toBeHidden();
      await inspect('revoked');
      grantRevoked = true;
    });

    await runStep('revoked_access', async () => {
      await delegatePage.evaluate(() =>
        globalThis.dispatchEvent(new globalThis.Event('focus')),
      );
      await expect(previewButton(delegatePage, activeTitle)).toHaveCount(0);
      await inspect('revoked_access');
    });

    await runStep('cleanup', async () => {
      await ownerPage.goto(appUrl(baseURL, '/#documents'));
      if (editExport) {
        await ownerPage.reload();
      }
      await ensurePatientSelected(ownerPage, OWNER_NAME);

      const ownerDocs = documentsRegion(ownerPage, OWNER_NAME);
      await expect(ownerDocs).toBeVisible();
      await ownerDocs
        .getByRole('button', {
          name: `Move to Trash ${activeTitle}`,
          exact: true,
        })
        .click();

      const trashDialog = ownerPage.getByRole('dialog', {
        name: 'Move document to Trash',
      });
      await expect(trashDialog).toBeVisible();
      await trashDialog
        .getByRole('button', { name: 'Move to Trash', exact: true })
        .click();
      await expect(trashDialog).toBeHidden();
      await expect(previewButton(ownerDocs, activeTitle)).toHaveCount(0);

      await inspect('trashed');
      leftInTrash = true;
    });

    return {
      completedSteps,
      cleanupRequired: false,
      leftInTrash: true,
      grantRevoked: true,
      ...(editExport ? { titleEdited, originalIntegrityVerified } : {}),
    };
  } catch (rawError) {
    await closeOpenDialogs(ownerPage);
    await closeOpenDialogs(delegatePage);
    const timeout = isTimeoutError(rawError);
    throw Object.assign(new Error(`LIVE_STEP_${activeStep}`), {
      step: activeStep,
      cleanupRequired: !leftInTrash || !grantRevoked,
      leftInTrash,
      grantRevoked,
      timeout,
      failureKind: timeout ? 'timeout' : 'failed',
    });
  }
}
