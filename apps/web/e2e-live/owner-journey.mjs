import { URL } from 'node:url';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect as baseExpect } from '@playwright/test';

const expect = baseExpect.configure({ timeout: 30000 });

const CAPABILITY_HASH_RE = /^#shared=[A-Za-z0-9_-]{43}$/;
const SHARE_LINK_LABEL = 'Secret sharing link — copy now';
const EXPIRY_LABEL = 'Expiry in hours (1–168)';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateCapabilityUrl(rawUrl, expectedOrigin) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('INVALID_CAPABILITY');
  }
  if (
    parsed.origin !== expectedOrigin ||
    parsed.search !== '' ||
    !CAPABILITY_HASH_RE.test(parsed.hash)
  ) {
    throw new Error('INVALID_CAPABILITY');
  }
  return parsed.href;
}

export async function downloadAndVerifySha256(
  page,
  triggerButton,
  expectedSha256,
) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 20000 }),
    triggerButton.click(),
  ]);
  let verificationFailure;
  try {
    const failure = await download.failure();
    if (failure !== null) {
      throw new Error('DOWNLOAD_FAILURE');
    }
    const tempPath = await download.path();
    if (!tempPath) {
      throw new Error('DOWNLOAD_PATH_MISSING');
    }
    const content = await readFile(tempPath);
    const actualSha256 = createHash('sha256').update(content).digest('hex');
    if (actualSha256 !== expectedSha256) {
      throw new Error('DOWNLOAD_HASH_MISMATCH');
    }
  } catch (error) {
    verificationFailure = error;
  }
  try {
    await download.delete();
  } catch {
    const error = new Error('DOWNLOAD_DISPOSAL');
    error.localArtifactCleanupRequired = true;
    throw error;
  }
  if (verificationFailure) throw verificationFailure;
}

export async function moveFixtureToTrash(page, fixtureName) {
  const moveButton = page.getByRole('button', {
    name: `Move to Trash ${fixtureName}`,
    exact: true,
  });
  await expect(moveButton).toBeVisible();
  await moveButton.click();

  const trashDialog = page.getByRole('dialog', {
    name: 'Move document to Trash',
    exact: true,
  });
  await expect(trashDialog).toBeVisible();
  await trashDialog
    .getByRole('button', { name: 'Move to Trash', exact: true })
    .click();
  await expect(trashDialog).toBeHidden();
}

async function revokeCurrentSharePanel(shareDialog) {
  await shareDialog
    .getByRole('button', { name: 'Revoke this link', exact: true })
    .click();
  await shareDialog
    .getByRole('button', { name: 'Confirm revocation', exact: true })
    .click();
  await expect(
    shareDialog.getByRole('status').filter({ hasText: 'Access blocked.' }),
  ).toContainText('Access blocked. Restore protection pending.');
  await expect(shareDialog.getByLabel(SHARE_LINK_LABEL)).toHaveCount(0);
}

/**
 * Execute the full live owner + anonymous recipient document journey via UI only.
 */
export async function runOwnerJourney({
  ownerPage,
  recipientPage,
  baseURL,
  patientName,
  fixture,
  onStep,
}) {
  const completedSteps = [];
  let activeStep = 'select_patient';
  let uploadAttempted = false;
  let uploadedKnown = false;
  let activeLinkCreated = false;
  let linkCreationAttempted = false;
  let activeLinkRevoked = false;
  let revocationAttempted = false;
  let leftInTrash = false;
  let protectionPending = false;
  let capability = null;

  const runStep = async (stepCode, fn) => {
    activeStep = stepCode;
    await fn();
    completedSteps.push(stepCode);
    if (typeof onStep === 'function') {
      onStep(stepCode);
    }
  };

  try {
    if (
      !ownerPage ||
      !recipientPage ||
      typeof baseURL !== 'string' ||
      typeof patientName !== 'string' ||
      !patientName.trim() ||
      typeof fixture?.name !== 'string' ||
      !/^FMV_E2E_[a-f0-9]{32}\.pdf$/.test(fixture.name) ||
      fixture?.mimeType !== 'application/pdf' ||
      !Buffer.isBuffer(fixture?.buffer) ||
      typeof fixture?.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(fixture.sha256)
    ) {
      throw new Error('INVALID_ARGS');
    }

    const parsedBase = new URL(baseURL);
    if (
      !['http://127.0.0.1:5173', 'http://localhost:5173'].includes(baseURL) ||
      parsedBase.origin !== baseURL ||
      patientName !== 'FMV E2E OWNER'
    )
      throw Error('INVALID_ARGS');
    const baseOrigin = parsedBase.origin;
    const documentsUrl = new URL('/#documents', baseOrigin).href;

    await ownerPage.goto(documentsUrl, { waitUntil: 'domcontentloaded' });
    const selectorBtn = ownerPage.getByRole('button', {
      name: /^Select patient:/,
    });
    await expect(selectorBtn).toBeVisible();
    await selectorBtn.click();

    const patientDialog = ownerPage.getByRole('dialog');
    await expect(patientDialog).toBeVisible();
    const patientMatches = patientDialog.getByRole('button', {
      name: patientName,
      exact: false,
    });
    await expect(patientMatches).toHaveCount(1);
    await patientMatches.click();
    await expect(patientDialog).toBeHidden();

    const docsSection = ownerPage.getByRole('region', {
      name: `Documents for ${patientName}`,
      exact: true,
    });
    await expect(docsSection).toBeVisible();

    const previewBtn = ownerPage.getByRole('button', {
      name: `Preview ${fixture.name}`,
      exact: true,
    });

    await runStep('upload', async () => {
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

      uploadAttempted = true;
      await uploadDialog
        .getByRole('button', { name: 'Upload selected files', exact: true })
        .click();
      await expect(uploadDialog).toBeHidden({ timeout: 90000 });
      await expect(previewBtn).toBeVisible();
      uploadedKnown = true;
    });

    await runStep('search', async () => {
      const searchBox = ownerPage.getByRole('searchbox', {
        name: 'Search documents',
        exact: true,
      });
      await expect(searchBox).toBeVisible();
      await searchBox.fill(fixture.name);
      await expect(previewBtn).toBeVisible();
      await searchBox.clear();
      await expect(previewBtn).toBeVisible();
    });

    await runStep('preview', async () => {
      await previewBtn.click();
      const previewDialog = ownerPage.getByRole('dialog', {
        name: 'Document preview',
        exact: true,
      });
      await expect(previewDialog).toBeVisible();
      const previewFrame = previewDialog
        .locator('iframe')
        .and(
          previewDialog.getByTitle(`Preview ${fixture.name}`, { exact: true }),
        );
      await expect(previewFrame).toBeVisible();
      await previewDialog
        .getByRole('button', { name: 'Close dialog', exact: true })
        .click();
      await expect(previewDialog).toBeHidden();
    });

    await runStep('download', async () => {
      const downloadBtn = ownerPage.getByRole('button', {
        name: `Download ${fixture.name}`,
        exact: true,
      });
      await expect(downloadBtn).toBeVisible();
      await downloadAndVerifySha256(ownerPage, downloadBtn, fixture.sha256);
    });

    const shareDialog = ownerPage.getByRole('dialog');

    await runStep('share', async () => {
      await ownerPage
        .getByRole('button', { name: 'Share originals', exact: true })
        .click();
      await expect(shareDialog).toBeVisible();
      const selectionCheckbox = shareDialog.getByRole('checkbox', {
        name: new RegExp(escapeRegExp(fixture.name)),
      });
      await expect(selectionCheckbox).toHaveCount(1);
      await selectionCheckbox.check();

      await shareDialog.getByLabel(EXPIRY_LABEL).fill('1');
      await shareDialog
        .getByRole('button', { name: 'Review temporary link', exact: true })
        .click();

      await expect(
        shareDialog.getByRole('heading', {
          name: `Review link for ${patientName}`,
          exact: true,
        }),
      ).toBeVisible();
      const consentCheckbox = shareDialog.getByRole('checkbox');
      await expect(consentCheckbox).toHaveCount(1);
      await consentCheckbox.check();

      linkCreationAttempted = true;
      await shareDialog
        .getByRole('button', { name: 'Create temporary link', exact: true })
        .click();
      const linkInput = shareDialog.getByLabel(SHARE_LINK_LABEL);
      await expect(linkInput).toBeVisible();
      await expect(linkInput).toHaveAttribute('readonly', /.*/);
      activeLinkCreated = true;

      const rawCapability = await linkInput.inputValue();
      capability = validateCapabilityUrl(rawCapability, baseOrigin);
    });

    await runStep('anonymous_download', async () => {
      await recipientPage.goto(capability, { waitUntil: 'domcontentloaded' });
      await expect
        .poll(() => new URL(recipientPage.url()).hash)
        .toBe('#shared');

      await recipientPage
        .getByRole('button', { name: 'Open shared originals', exact: true })
        .click();
      await expect(
        recipientPage.getByText(fixture.name, { exact: true }),
      ).toBeVisible();
      await expect(
        recipientPage.getByRole('button', { name: /^Select patient:/ }),
      ).toHaveCount(0);
      await expect(
        recipientPage.getByRole('button', { name: 'Upload', exact: true }),
      ).toHaveCount(0);

      const downloadOriginalBtn = recipientPage.getByRole('button', {
        name: 'Download original',
        exact: true,
      });
      await expect(downloadOriginalBtn).toBeVisible();
      await downloadAndVerifySha256(
        recipientPage,
        downloadOriginalBtn,
        fixture.sha256,
      );
    });

    await runStep('revoke', async () => {
      revocationAttempted = true;
      await revokeCurrentSharePanel(shareDialog);
      activeLinkRevoked = true;
      protectionPending = true;
    });

    await runStep('revoked_recipient', async () => {
      await recipientPage.goto('about:blank');
      await recipientPage.goto(capability, { waitUntil: 'domcontentloaded' });
      await expect
        .poll(() => new URL(recipientPage.url()).hash)
        .toBe('#shared');

      await recipientPage
        .getByRole('button', { name: 'Open shared originals', exact: true })
        .click();
      await expect(recipientPage.getByRole('alert')).toContainText(
        'This link is unavailable',
      );
      await expect(
        recipientPage.getByRole('button', {
          name: 'Download original',
          exact: true,
        }),
      ).toHaveCount(0);
    });

    await runStep('trash', async () => {
      await shareDialog
        .getByRole('button', { name: 'Close sharing', exact: true })
        .click();
      await expect(shareDialog).toBeHidden();
      if (new URL(ownerPage.url()).hash !== '#documents') {
        await ownerPage.goto(documentsUrl, { waitUntil: 'domcontentloaded' });
      }
      await moveFixtureToTrash(ownerPage, fixture.name);
      await expect(previewBtn).toHaveCount(0);
    });

    const trashBtn = ownerPage.getByRole('button', {
      name: 'Trash',
      exact: true,
    });
    const restoreBtn = ownerPage.getByRole('button', {
      name: `Restore ${fixture.name}`,
      exact: true,
    });

    await runStep('restore', async () => {
      await trashBtn.click();
      await expect(restoreBtn).toBeVisible();
      leftInTrash = true;
      await restoreBtn.click();

      const restoreDialog = ownerPage.getByRole('dialog', {
        name: 'Restore document',
        exact: true,
      });
      await expect(restoreDialog).toBeVisible();
      leftInTrash = false; // Restore may commit even if acknowledgement is lost.
      await restoreDialog
        .getByRole('button', { name: 'Restore', exact: true })
        .click();
      await expect(restoreDialog).toBeHidden();
      leftInTrash = false;

      await ownerPage
        .getByRole('button', { name: 'Active documents', exact: true })
        .click();
      await expect(previewBtn).toBeVisible();
    });

    await runStep('cleanup', async () => {
      await moveFixtureToTrash(ownerPage, fixture.name);
      await expect(previewBtn).toHaveCount(0);
      await trashBtn.click();
      await expect(restoreBtn).toBeVisible();
      leftInTrash = true;
    });

    return {
      completedSteps,
      leftInTrash,
      protectionPending,
      cleanupRequired: false,
    };
  } catch (failure) {
    try {
      if (
        !revocationAttempted &&
        activeLinkCreated &&
        !activeLinkRevoked &&
        ownerPage
      ) {
        const shareDialog = ownerPage.getByRole('dialog');
        const linkVisible = await shareDialog
          .getByLabel(SHARE_LINK_LABEL)
          .isVisible()
          .catch(() => false);
        if (linkVisible) {
          revocationAttempted = true;
          await revokeCurrentSharePanel(shareDialog);
          activeLinkRevoked = true;
          protectionPending = true;
        }
      }
    } catch {
      // An uncertain revocation is reported; never replay it.
    }
    try {
      if (ownerPage) {
        const shareDialog = ownerPage.getByRole('dialog');
        const closeSharingBtn = shareDialog.getByRole('button', {
          name: 'Close sharing',
          exact: true,
        });
        if (await closeSharingBtn.isVisible().catch(() => false)) {
          await closeSharingBtn.click();
          await expect(shareDialog).toBeHidden();
        }
      }
    } catch {
      // Preserve initial failure without overwriting it.
    }

    try {
      if (
        uploadedKnown &&
        !leftInTrash &&
        ownerPage &&
        fixture?.name &&
        !['trash', 'restore', 'cleanup'].includes(activeStep)
      ) {
        const previewBtn = ownerPage.getByRole('button', {
          name: `Preview ${fixture.name}`,
          exact: true,
        });
        const trashBtn = ownerPage.getByRole('button', {
          name: 'Trash',
          exact: true,
        });
        const restoreBtn = ownerPage.getByRole('button', {
          name: `Restore ${fixture.name}`,
          exact: true,
        });
        const activeBtn = ownerPage.getByRole('button', {
          name: 'Active documents',
          exact: true,
        });
        const closeDialogBtn = ownerPage.getByRole('button', {
          name: 'Close dialog',
          exact: true,
        });
        if (await closeDialogBtn.isVisible().catch(() => false)) {
          await closeDialogBtn.click();
        }
        if (await activeBtn.isVisible().catch(() => false)) {
          await activeBtn.click();
        }
        const moveVisible = await ownerPage
          .getByRole('button', {
            name: `Move to Trash ${fixture.name}`,
            exact: true,
          })
          .isVisible()
          .catch(() => false);
        if (moveVisible) {
          await moveFixtureToTrash(ownerPage, fixture.name);
        }
        await expect(previewBtn).toHaveCount(0);
        if (await trashBtn.isVisible().catch(() => false)) {
          await trashBtn.click();
        }
        await expect(restoreBtn).toBeVisible();
        leftInTrash = true;
      }
    } catch {
      // Preserve initial failure without overwriting it.
    }

    const cleanupRequired =
      failure?.localArtifactCleanupRequired === true ||
      (linkCreationAttempted && !activeLinkRevoked) ||
      ((uploadAttempted || uploadedKnown) && !leftInTrash);

    const sanitizedError = new Error(`LIVE_STEP_${activeStep}`);
    sanitizedError.failureKind =
      failure?.name === 'TimeoutError' ||
      /Timed out|Timeout.*exceeded/i.test(failure?.message ?? '')
        ? 'timeout'
        : 'failed';
    sanitizedError.cleanupRequired = Boolean(cleanupRequired);
    sanitizedError.leftInTrash = Boolean(leftInTrash);
    sanitizedError.protectionPending = Boolean(protectionPending);
    throw sanitizedError;
  }
}
