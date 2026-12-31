import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const patient = '11111111-1111-4111-8111-111111111111',
  publication = '22222222-2222-4222-8222-222222222222',
  token = 'q'.repeat(43);
const fields = {
  contactName: 'SYNTHETIC contact',
  contactRelationship: 'SYNTHETIC relationship',
  contactPhone: '+1 555 0118',
  note: 'PRIVATE SYNTHETIC NOTE',
};
async function fixture(page: Page, owner = true) {
  let revision = 1;
  let created = false,
    revoked = false,
    uncertain = false,
    denied = false;
  let input: {
    sourceRevision: number;
    fields: string[];
    expiresAt: string;
  } | null = null;
  const creates: unknown[] = [],
    requests: string[] = [],
    errors: string[] = [];
  const summary = () => ({
    id: publication,
    sourceRevision: input?.sourceRevision ?? 1,
    selectedFields: [
      ...(input?.fields ?? ['contactName', 'contactPhone']),
    ].sort(),
    createdAt: new Date(Date.now() - 1000).toISOString(),
    expiresAt: input?.expiresAt ?? new Date(Date.now() + 3600000).toISOString(),
    state: revoked
      ? 'revoked'
      : input && input.sourceRevision !== revision
        ? 'source-invalid'
        : 'active',
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    requests.push(path);
    const json = (value: unknown, status = 200) =>
      route.fulfill({ json: value, status });
    if (path === '/api/auth/bootstrap')
      return json({ enabled: true, csrf: 'c'.repeat(43) });
    if (path === '/api/auth/account')
      return json({
        email: 'fixture@example.test',
        contextId: 'emergency-qr-test',
      });
    if (path === '/api/patients')
      return json({
        patients: [
          {
            id: patient,
            displayName: 'SYNTHETIC patient',
            relationship: owner ? 'self' : 'caregiver',
            capabilities: [{ action: 'view', scope: { kind: 'patient' } }],
          },
        ],
      });
    if (path.endsWith('/access')) return json({ grants: [], invitations: [] });
    if (path.endsWith('/emergency-profile'))
      return denied
        ? json({}, 404)
        : json({
            patientId: patient,
            canWrite: owner,
            profile: {
              revision,
              fields,
              recordedAt: new Date().toISOString(),
              provenance: 'owner-reported',
            },
          });
    if (path.endsWith('/shares/preview')) {
      if (denied) return json({}, 404);
      input = req.postDataJSON();
      return json({
        sourceRevision: revision,
        fields: Object.fromEntries(
          input!.fields
            .slice()
            .sort()
            .map((k) => [k, fields[k as keyof typeof fields]]),
        ),
        expiresAt: input!.expiresAt,
        previewSha256: 'a'.repeat(64),
      });
    }
    if (path.endsWith('/shares')) {
      if (denied) return json({}, 404);
      if (req.method() === 'GET')
        return json({
          patientId: patient,
          publications: created ? [summary()] : [],
          limited: false,
        });
      const body = req.postDataJSON();
      creates.push(body);
      expect(body).toMatchObject({
        sourceRevision: 1,
        confirmed: true,
        previewSha256: 'a'.repeat(64),
      });
      expect(body).not.toHaveProperty('note');
      expect(body.fields).not.toContain('note');
      const first = !created;
      created = true;
      if (uncertain) {
        uncertain = false;
        return json({}, 503);
      }
      return json({
        publication: summary(),
        created: first,
        token: first ? token : null,
      });
    }
    if (path.endsWith('/revoke')) {
      revoked = true;
      return json({ revoked: true, protection: 'pending' });
    }
    if (path === '/api/sharing/emergency') {
      expect(req.method()).toBe('POST');
      expect(req.postDataJSON()).toEqual({ token });
      return revoked
        ? json({}, 404)
        : json({
            fields: {
              contactName: fields.contactName,
              contactPhone: fields.contactPhone,
            },
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
            provenance: 'owner-reported',
          });
    }
    return json({}, 404);
  });
  return {
    sourceChange: () => {
      revision++;
    },
    creates,
    requests,
    errors,
    uncertain: () => {
      uncertain = true;
    },
    deny: () => {
      denied = true;
    },
    revoke: () => {
      revoked = true;
    },
  };
}
async function openOwner(page: Page) {
  await page.goto('/#family-access');
  await page.getByRole('button', { name: /Select patient:/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /SYNTHETIC patient/ })
    .click();
  await page
    .getByRole('button', { name: 'Private emergency profile', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Emergency QR access', exact: true })
    .click();
  await expect(
    page
      .getByRole('dialog')
      .getByRole('heading', { name: 'Emergency QR access' }),
  ).toBeVisible();
}
async function preview(page: Page) {
  const d = page.getByRole('dialog');
  await d.getByRole('checkbox', { name: /Emergency contact name/ }).check();
  await d.getByRole('checkbox', { name: /Contact phone/ }).check();
  await d.getByRole('button', { name: 'Preview public information' }).click();
  await expect(
    d.getByRole('heading', { name: 'Public preview' }),
  ).toBeVisible();
  return d;
}
test('owner previews only selected fields, explicitly publishes local QR, revokes and restores focus', async ({
  page,
}) => {
  const f = await fixture(page);
  await openOwner(page);
  const d = await preview(page);
  const publish = d.getByRole('button', {
    name: 'Publish emergency QR',
    exact: true,
  });
  await expect(publish).toBeDisabled();
  await d.getByRole('checkbox').last().check();
  await publish.click();
  await expect(d.getByRole('img', { name: /QR/ })).toBeVisible();
  expect(f.creates).toHaveLength(1);
  await expect(d.getByText(fields.note, { exact: true })).toHaveCount(0);
  await d.getByRole('button', { name: 'Revoke link', exact: true }).click();
  await expect(
    d.getByText(/Turned off\. The QR code no longer works\./),
  ).toBeVisible();
  await expect(d.getByText(/pending/i)).toHaveCount(0);
  await expect(d.getByRole('img', { name: /QR/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('heading', {
      name: 'Private emergency profile',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Emergency QR access', exact: true }),
  ).toBeFocused();
  expect(f.errors).toEqual([]);
});
test('uncertain publication retries the exact request without exposing a replacement token', async ({
  page,
}) => {
  const f = await fixture(page);
  f.uncertain();
  await openOwner(page);
  const d = await preview(page);
  await d.getByRole('checkbox').last().check();
  await d
    .getByRole('button', { name: 'Publish emergency QR', exact: true })
    .click();
  await expect(
    d.getByText(/publication result could not be confirmed/),
  ).toBeVisible();
  await d
    .getByRole('button', { name: 'Retry same publication', exact: true })
    .click();
  await expect.poll(() => f.creates.length).toBe(2);
  expect(f.creates[1]).toEqual(f.creates[0]);
  await expect(d.getByText(/one-time link is unavailable/)).toBeVisible();
  await expect(d.getByRole('img', { name: /QR/ })).toHaveCount(0);
  await d.getByRole('button', { name: 'Revoke link', exact: true }).click();
  await expect(
    d.getByRole('button', { name: 'Preview public information' }),
  ).toBeEnabled();
});
test('delegate can read private profile but has no publication controls', async ({
  page,
}) => {
  await fixture(page, false);
  await page.goto('/#family-access');
  await page.getByRole('button', { name: /Select patient:/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /SYNTHETIC patient/ })
    .click();
  await page
    .getByRole('button', { name: 'Private emergency profile', exact: true })
    .click();
  await expect(
    page.getByRole('dialog').getByText(fields.contactName, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Emergency QR access', exact: true }),
  ).toHaveCount(0);
});
test('recipient strips capability, mounts no private tree, rechecks revocation and never persists token', async ({
  page,
}) => {
  const f = await fixture(page);
  await page.goto('/#emergency?token=' + token);
  await expect(page).toHaveURL(/#emergency$/);
  expect(f.requests).toEqual([]);
  await page
    .getByRole('button', { name: 'Open emergency contact', exact: true })
    .click();
  await expect(
    page.getByText(fields.contactName, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(fields.note, { exact: true })).toHaveCount(0);
  await expect(
    page.getByText(fields.contactRelationship, { exact: true }),
  ).toHaveCount(0);
  expect(f.requests).not.toContain('/api/auth/account');
  expect(f.requests).not.toContain('/api/patients');
  expect(
    await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ),
  ).not.toContain(token);
  f.revoke();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(
    page.getByText(/link is unavailable, expired or revoked/),
  ).toBeVisible();
  await expect(page.getByText(fields.contactName, { exact: true })).toHaveCount(
    0,
  );
  expect(f.errors).toEqual([]);
});
for (const theme of ['light', 'dark'] as const)
  test(`public preview and recipient respect ${theme} accessibility and narrow layout`, async ({
    page,
  }, info) => {
    await fixture(page);
    await page.addInitScript(
      (t) => localStorage.setItem('fmv.theme', t),
      theme,
    );
    await openOwner(page);
    await preview(page);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByRole('dialog').evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.screenshot({
      path: info.outputPath(`qr-owner-${theme}.png`),
      fullPage: false,
    });
    await page.goto('/#emergency?token=' + token);
    await page
      .getByRole('button', { name: 'Open emergency contact', exact: true })
      .click();
    await expect(
      page.getByText(fields.contactName, { exact: true }),
    ).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`qr-recipient-${theme}.png`),
      fullPage: true,
    });
  });

test('source revalidation clears old preview consent and an issued capability', async ({
  page,
}) => {
  const f = await fixture(page);
  await openOwner(page);
  let d = await preview(page);
  await d.getByRole('checkbox').last().check();
  await d
    .getByRole('button', { name: 'Publish emergency QR', exact: true })
    .click();
  await expect(d.getByRole('img', { name: /QR/ })).toBeVisible();
  f.sourceChange();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  d = page.getByRole('dialog');
  await expect(
    d.getByRole('button', { name: 'Preview public information' }),
  ).toBeVisible();
  await expect(d.getByRole('img', { name: /QR/ })).toHaveCount(0);
  await expect(d.getByRole('checkbox').first()).not.toBeChecked();
  await expect(
    d.getByText('Invalidated after profile update', { exact: true }),
  ).toBeVisible();
  await expect(
    d.getByRole('button', { name: 'Revoke link', exact: true }),
  ).toBeEnabled();
});
test('denied revalidation clears owner sharing controls and one-time links', async ({
  page,
}) => {
  const f = await fixture(page);
  await openOwner(page);
  const d = await preview(page);
  await d.getByRole('checkbox').last().check();
  await d
    .getByRole('button', { name: 'Publish emergency QR', exact: true })
    .click();
  await expect(d.getByRole('img', { name: /QR/ })).toBeVisible();
  f.deny();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(
    page.getByText(
      'This emergency profile is unavailable for your current access.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByLabel('One-time link', { exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole('img', { name: /QR/ })).toHaveCount(0);
});
test('recipient rejects malformed or expanded public fields without displaying them', async ({
  page,
}) => {
  await fixture(page);
  await page.route('**/api/sharing/emergency', (r) =>
    r.fulfill({
      json: {
        fields: { contactName: 'SHOULD NOT DISPLAY', note: 'NEVER PUBLIC' },
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        provenance: 'owner-reported',
        patientId: patient,
      },
    }),
  );
  await page.goto('/#emergency?token=' + token);
  await page
    .getByRole('button', { name: 'Open emergency contact', exact: true })
    .click();
  await expect(
    page.getByText('Emergency access could not be checked. Try again.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText('SHOULD NOT DISPLAY', { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText('NEVER PUBLIC', { exact: true })).toHaveCount(0);
});

test('recipient timeout clears pending state and allows an explicit retry', async ({
  page,
}) => {
  await fixture(page);
  let release!: () => void;
  let received = false;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/sharing/emergency', async (route) => {
    received = true;
    await held;
    await route.fallback();
  });
  await page.goto('/#emergency?token=' + token);
  await page.clock.install();
  await page
    .getByRole('button', { name: 'Open emergency contact', exact: true })
    .click();
  await expect.poll(() => received).toBe(true);
  await page.clock.fastForward(15001);
  await expect(page.getByRole('alert')).toHaveText(
    'Emergency access could not be checked. Try again.',
  );
  await expect(page.getByText(fields.contactName, { exact: true })).toHaveCount(
    0,
  );
  release();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(
    page.getByText(fields.contactName, { exact: true }),
  ).toBeVisible();
});

test('same-source revalidation removes a remotely revoked one-time capability', async ({
  page,
}) => {
  const f = await fixture(page);
  await openOwner(page);
  const d = await preview(page);
  await d.getByRole('checkbox').last().check();
  await d
    .getByRole('button', { name: 'Publish emergency QR', exact: true })
    .click();
  await expect(d.getByRole('img', { name: /QR/ })).toBeVisible();
  f.revoke();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(d.getByText('Revoked', { exact: true })).toBeVisible();
  await expect(d.getByRole('img', { name: /QR/ })).toHaveCount(0);
  await expect(d.getByLabel('One-time link', { exact: true })).toHaveCount(0);
});
