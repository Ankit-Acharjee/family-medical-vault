import { expect, type Locator, type Page } from '@playwright/test';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const isPhone = (page: Page) =>
  (page.viewportSize()?.width ?? 1440) < 1024;

// Documents rows open a details panel (desktop) or bottom sheet (phone).
export function documentRow(page: Page, title: string | RegExp): Locator {
  return page.getByRole('button', {
    name:
      typeof title === 'string'
        ? new RegExp(`^Open ${escape(title)}$`)
        : new RegExp(`^Open ${title.source}`),
  });
}

export function documentSheet(page: Page): Locator {
  return page.locator('[role="dialog"].doc-sheet');
}

// Selects the row (desktop panel) or opens its sheet (phone).
export async function openDocument(
  page: Page,
  title: string | RegExp,
): Promise<void> {
  const row = documentRow(page, title);
  if (isPhone(page)) {
    const sheet = documentSheet(page);
    if (
      (await sheet.isVisible()) &&
      (typeof title === 'string'
        ? (await sheet.getByRole('heading', { level: 2 }).textContent()) ===
          title
        : title.test(
            (await sheet.getByRole('heading', { level: 2 }).textContent()) ??
              '',
          ))
    )
      return;
    if (await sheet.isVisible()) await page.keyboard.press('Escape');
    await row.click();
    await expect(documentSheet(page)).toBeVisible();
    return;
  }
  if ((await row.getAttribute('aria-pressed')) !== 'true') await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
}

export function documentAction(
  page: Page,
  label: string,
  title: string,
): Locator {
  return page.getByRole('button', { name: `${label} ${title}`, exact: true });
}

export async function clickDocumentAction(
  page: Page,
  label: string,
  title: string,
): Promise<void> {
  await openDocument(page, title);
  await documentAction(page, label, title).click();
}

// Phones return focus to the row because the sheet has closed.
export function actionReturnFocus(
  page: Page,
  label: string,
  title: string,
): Locator {
  return isPhone(page)
    ? documentRow(page, title)
    : documentAction(page, label, title);
}

// Absent action: either the row is gone, or its opened actions omit it.
export async function expectNoDocumentAction(
  page: Page,
  label: string,
  title: string,
): Promise<void> {
  await expect(documentAction(page, label, title)).toHaveCount(0);
  if ((await documentRow(page, title).count()) === 0) return;
  await openDocument(page, title);
  await expect(documentAction(page, label, title)).toHaveCount(0);
}
