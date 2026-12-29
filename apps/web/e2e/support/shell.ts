import type { Locator, Page } from '@playwright/test';

// Trends and Medications are Health segments; headings keep the segment name.
export type ShellPage =
  'Overview' | 'Documents' | 'Trends' | 'Medications' | 'Family Access';

export const shellPages: ShellPage[] = [
  'Overview',
  'Documents',
  'Trends',
  'Medications',
  'Family Access',
];

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;

export function shellNav(page: Page): Locator {
  return page.getByRole('navigation', {
    name: isPhone(page) ? 'Mobile navigation' : 'Main navigation',
    exact: true,
  });
}

const destinationFor = (target: ShellPage) =>
  target === 'Trends' || target === 'Medications' ? 'Health' : target;

export function navLinkName(page: Page, destination: string): string {
  if (!isPhone(page)) return destination;
  return (
    {
      Overview: 'Home (Overview)',
      'Family Access': 'Family (Family Access)',
    }[destination] ?? destination
  );
}

export function navLink(page: Page, target: ShellPage): Locator {
  return shellNav(page).getByRole('link', {
    name: navLinkName(page, destinationFor(target)),
    exact: true,
  });
}

export function healthSegment(
  page: Page,
  segment: 'Trends' | 'Medications',
): Locator {
  return page
    .getByRole('navigation', { name: 'Health sections', exact: true })
    .getByRole('link', { name: segment, exact: true });
}

export async function goTo(page: Page, target: ShellPage): Promise<Locator> {
  const link = navLink(page, target);
  await link.click();
  if (target === 'Medications') await healthSegment(page, target).click();
  return link;
}
