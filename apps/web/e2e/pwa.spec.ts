import { expect, test } from '@playwright/test';

test('the app is installable: manifest, icons and safe-area viewport', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    'content',
    /viewport-fit=cover/,
  );
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe('/manifest.webmanifest');
  const response = await request.get(href!);
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    display: 'standalone',
    start_url: '/#overview',
    scope: '/',
  });
  const sizes = manifest.icons.map(
    (icon: { sizes: string; purpose?: string }) =>
      `${icon.sizes}${icon.purpose ? `:${icon.purpose}` : ''}`,
  );
  expect(sizes).toEqual(
    expect.arrayContaining(['192x192', '512x512', '512x512:maskable']),
  );
  for (const icon of manifest.icons as { src: string; type: string }[]) {
    const file = await request.get(icon.src);
    expect(file.ok(), icon.src).toBe(true);
    expect(file.headers()['content-type']).toContain(icon.type);
  }
  const touch = await page
    .locator('link[rel="apple-touch-icon"]')
    .getAttribute('href');
  expect((await request.get(touch!)).ok()).toBe(true);
});
