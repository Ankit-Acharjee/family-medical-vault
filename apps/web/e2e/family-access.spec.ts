import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
const token = 'x'.repeat(43);
const selfId = '00000000-0000-4000-8000-0000000000aa';
const categoryId = '00000000-0000-4000-8000-0000000000c1';
const documentId = '00000000-0000-4000-8000-0000000000d1';
const uuidPattern =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const isoPattern = /\d{4}-\d{2}-\d{2}T/;
const codePattern = /[2-9A-Z]{3}-[2-9A-Z]{3}/;
const patient = {
  id: 'patient',
  displayName: 'Fixture',
  relationship: 'self',
  capabilities: [{ action: 'manage', scope: { kind: 'patient' } }],
};
const future = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();
async function setup(page: Page, profile: object = patient) {
  await page.route('**/api/auth/bootstrap', (route) =>
    route.fulfill({ json: { enabled: true, csrf: 'c'.repeat(43) } }),
  );
  await page.route('**/api/auth/account', (route) =>
    route.fulfill({ status: 401 }),
  );
  await page.route('**/api/patients', (route) =>
    route.fulfill({ json: { patients: [profile] } }),
  );
  await page.route('**/api/categories', (route) =>
    route.fulfill({
      json: { categories: [{ id: categoryId, name: 'Lab reports' }] },
    }),
  );
}
async function mount(page: Page, hash = '') {
  await page.goto(`/${hash}`);
  await page.evaluate(async () => {
    const path = '/src/features/access/test-fixture.tsx';
    const fixture = (await import(/* @vite-ignore */ path)) as {
      mount: () => void;
    };
    fixture.mount();
  });
}
async function expectPlainText(page: Page) {
  const text = await page.locator('#access-test-root').innerText();
  expect(text).not.toMatch(uuidPattern);
  expect(text).not.toMatch(isoPattern);
}
test('opening an invitation clears the URL and never claims automatically', async ({
  page,
}) => {
  // Keep the incoming link on the initial mount of the patient-keyed form.
  await setup(page, { ...patient, relationship: 'caregiver' });
  let claims = 0;
  await page.route('**/api/access/claim', (route) => {
    claims++;
    return route.fulfill({ json: { id: 'invitation', state: 'claimed' } });
  });
  await page.route('**/api/access/inspect', (route) =>
    route.fulfill({
      json: {
        kind: 'invitation',
        actions: ['view'],
        scope: { kind: 'category', categoryId },
        scopeName: 'Lab reports',
        expiresAt: future(3),
        requesterName: 'Fixture Sender',
        requesterPersonId: '00000000-0000-4000-8000-000000000001',
      },
    }),
  );
  await mount(page, `#family-access?invite=${token}`);
  await expect(page.getByLabel('Invitation code')).toHaveValue(token);
  expect(new URL(page.url()).hash).toBe('#family-access');
  expect(claims).toBe(0);
  await expect(
    page.getByRole('button', { name: 'Accept invitation' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Review invitation' }).click();
  const details = page.getByLabel('Link details');
  await expect(details).toContainText(
    'Fixture Sender is inviting you to: See records. Covers: All Lab reports.',
  );
  await expect(details).toContainText('Link works until');
  await page.getByText("Check it's really them").click();
  await expect(details).toContainText(codePattern);
  await expectPlainText(page);
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(page.getByRole('status')).toContainText('once they approve');
  expect(claims).toBe(1);
});
test('manager sees plain scope and explicitly approves a claimed invitation', async ({
  page,
}) => {
  await setup(page);
  let approvals = 0;
  await page.route('**/api/patients/patient/access', (route) =>
    route.fulfill({
      json: {
        grants: [
          {
            id: 'g',
            actions: ['view', 'upload'],
            scope: { kind: 'document', documentId },
            scopeName: 'Blood test March',
            expiresAt: null,
            revokedAt: null,
            recipientName: 'Fixture Helper',
            recipientPersonId: '00000000-0000-4000-8000-000000000004',
          },
        ],
        invitations: [
          {
            id: 'i',
            actions: ['view'],
            scope: { kind: 'category', categoryId },
            scopeName: 'Lab reports',
            expiresAt: future(5),
            state: 'claimed',
            recipientName: 'Fixture Caregiver',
            recipientPersonId: '00000000-0000-4000-8000-000000000002',
          },
        ],
      },
    }),
  );
  await page.route(
    '**/api/patients/patient/access/invitations/i/approve',
    (route) => {
      approvals++;
      return route.fulfill({ json: {} });
    },
  );
  await mount(page);
  await page.getByRole('button', { name: /Fixture/ }).click();
  const invitation = page.getByRole('listitem').filter({
    hasText: 'Fixture Caregiver',
  });
  await expect(invitation).toContainText(
    'Ready for your approval · See records · All Lab reports',
  );
  const grant = page.getByRole('listitem').filter({
    hasText: 'Fixture Helper',
  });
  await expect(grant).toContainText(
    'See records, Add records · Blood test March',
  );
  await expect(grant).toContainText('Access lasts until you remove it');
  await expect(
    page.getByRole('heading', { name: 'People with access' }),
  ).toBeVisible();
  await expectPlainText(page);
  expect(approvals).toBe(0);
  await page.getByRole('button', { name: 'Approve invitation' }).click();
  await expect(page.getByText('Invitation approved.')).toBeVisible();
  expect(approvals).toBe(1);
});
test('approving a claimed invitation asks to confirm it is you, then retries once', async ({
  page,
}) => {
  await setup(page);
  const approvals: unknown[] = [];
  let confirmations = 0;
  await page.route('**/api/auth/reauthenticate', (route) => {
    confirmations++;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/patients/patient/access', (route) =>
    route.fulfill({
      json: {
        grants: [],
        invitations: [
          {
            id: 'i',
            actions: ['view'],
            scope: { kind: 'category', categoryId },
            scopeName: 'Lab reports',
            expiresAt: future(5),
            state: 'claimed',
            recipientName: 'Fixture Caregiver',
            recipientPersonId: '00000000-0000-4000-8000-000000000002',
          },
        ],
      },
    }),
  );
  await page.route(
    '**/api/patients/patient/access/invitations/i/approve',
    (route) => {
      approvals.push(route.request().postData());
      return approvals.length === 1
        ? route.fulfill({
            status: 403,
            json: { error: { code: 'REAUTH_REQUIRED' } },
          })
        : route.fulfill({ json: {} });
    },
  );
  await mount(page);
  await page.getByRole('button', { name: /Fixture/ }).click();
  await page.getByRole('button', { name: 'Approve invitation' }).click();
  const sheet = page.getByRole('dialog', { name: "Confirm it's you" });
  await expect(sheet).toBeVisible();
  await expect(page.getByText('Invitation approved.')).toHaveCount(0);
  await sheet.getByLabel('Password').fill('synthetic-password');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Invitation approved.')).toBeVisible();
  expect(confirmations).toBe(1);
  expect(approvals).toHaveLength(2);
  expect(approvals[1]).toEqual(approvals[0]);
});
test('cancelling the confirm-it-is-you sheet leaves the invitation unapproved', async ({
  page,
}) => {
  await setup(page);
  let approvals = 0;
  await page.route('**/api/patients/patient/access', (route) =>
    route.fulfill({
      json: {
        grants: [],
        invitations: [
          {
            id: 'i',
            actions: ['view'],
            scope: { kind: 'category', categoryId },
            scopeName: 'Lab reports',
            expiresAt: future(5),
            state: 'claimed',
            recipientName: 'Fixture Caregiver',
            recipientPersonId: '00000000-0000-4000-8000-000000000002',
          },
        ],
      },
    }),
  );
  await page.route(
    '**/api/patients/patient/access/invitations/i/approve',
    (route) => {
      approvals++;
      return route.fulfill({
        status: 403,
        json: { error: { code: 'REAUTH_REQUIRED' } },
      });
    },
  );
  await mount(page);
  await page.getByRole('button', { name: /Fixture/ }).click();
  await page.getByRole('button', { name: 'Approve invitation' }).click();
  const sheet = page.getByRole('dialog', { name: "Confirm it's you" });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Nothing was changed.')).toBeVisible();
  await expect(page.getByText('Invitation approved.')).toHaveCount(0);
  expect(approvals).toBe(1);
});
test('removing access asks for confirmation first', async ({ page }) => {
  await setup(page);
  let revokes = 0;
  await page.route('**/api/patients/patient/access', (route) =>
    route.fulfill({
      json: {
        grants: [
          {
            id: 'g',
            actions: ['view'],
            scope: { kind: 'patient' },
            scopeName: null,
            expiresAt: null,
            revokedAt: null,
            recipientName: 'Fixture Helper',
            recipientPersonId: '00000000-0000-4000-8000-000000000004',
          },
        ],
        invitations: [],
      },
    }),
  );
  await page.route(
    '**/api/patients/patient/access/grants/g/revoke',
    (route) => {
      revokes++;
      return route.fulfill({ json: {} });
    },
  );
  await mount(page);
  await page.getByRole('button', { name: /Fixture/ }).click();
  await page.getByRole('button', { name: 'Remove access' }).click();
  await expect(
    page.getByText('Remove access for Fixture Helper?'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Keep access' }).click();
  expect(revokes).toBe(0);
  await page.getByRole('button', { name: 'Remove access' }).click();
  await page.getByRole('button', { name: 'Yes, remove access' }).click();
  await expect(page.getByText('Access removed.')).toBeVisible();
  expect(revokes).toBe(1);
});
test('proposal requires rights and sends a 7-day link by default', async ({
  page,
}) => {
  await setup(page);
  await page.route('**/api/patients/patient/access', (route) =>
    route.fulfill({ json: { grants: [], invitations: [] } }),
  );
  let calls = 0;
  await page.route('**/api/access/requests', (route) => {
    calls++;
    expect(route.request().postDataJSON()).toEqual({
      actions: ['view'],
      scope: { kind: 'patient' },
      expiresInHours: 168,
    });
    return route.fulfill({
      json: { id: 'r', token, expiresAt: future(7) },
    });
  });
  await mount(page);
  await expect(
    page.getByText('Patient: Fixture', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create caregiver request' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Choose at least one thing they can do',
  );
  expect(calls).toBe(0);
  await page.getByRole('checkbox', { name: 'See records' }).check();
  await expect(
    page.getByText('Access itself lasts until you remove it'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create caregiver request' }).click();
  await expect(page.getByLabel('Request link')).toHaveValue(
    new RegExp(`#family-access\\?request=${token}$`),
  );
  await expect(page.getByText('Link works until')).toBeVisible();
  expect(calls).toBe(1);
});
test('category and document pickers replace raw ID boxes', async ({ page }) => {
  await setup(page);
  await page.route('**/api/patients/patient/access', (route) =>
    route.fulfill({ json: { grants: [], invitations: [] } }),
  );
  await page.route('**/api/patients/patient/documents', (route) =>
    route.fulfill({
      json: {
        storageReady: true,
        documents: [{ id: documentId, title: 'Blood test March' }],
      },
    }),
  );
  const bodies: unknown[] = [];
  await page.route('**/api/patients/patient/access/invitations', (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: 'n', token, expiresAt: future(1) } });
  });
  await mount(page);
  await page.getByRole('button', { name: /Fixture/ }).click();
  await page.getByRole('checkbox', { name: 'Make changes' }).check();
  await page.getByLabel('What can they see?').selectOption('category');
  await page.getByLabel('Category', { exact: true }).selectOption(categoryId);
  await page.getByLabel('Link works for').selectOption('24');
  await expect(page.getByText('Covers: All Lab reports.')).toBeVisible();
  await page.getByRole('button', { name: 'Create invitation' }).click();
  await expect(page.getByLabel('Invitation link')).toBeVisible();
  await page.getByLabel('What can they see?').selectOption('document');
  await expect(
    page.getByRole('button', { name: 'Create caregiver request' }),
  ).toBeDisabled();
  await page.getByLabel('Document', { exact: true }).selectOption(documentId);
  await expect(page.getByText('Covers: Blood test March.')).toBeVisible();
  await page.getByRole('button', { name: 'Create invitation' }).click();
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies).toEqual([
    {
      actions: ['edit'],
      scope: { kind: 'category', categoryId },
      expiresInHours: 24,
    },
    {
      actions: ['edit'],
      scope: { kind: 'document', documentId },
      expiresInHours: 24,
    },
  ]);
  await expect(page.locator('#scope-id')).toHaveCount(0);
});
test('a request requires inspection and a known person before approval', async ({
  page,
}) => {
  await setup(page);
  await page.route('**/api/patients/patient/access', (route) =>
    route.fulfill({ json: { grants: [], invitations: [] } }),
  );
  let requesterPersonId: string | null = null;
  let approvals = 0;
  await page.route('**/api/access/inspect', (route) =>
    route.fulfill({
      json: {
        kind: 'request',
        actions: ['view', 'upload'],
        scope: { kind: 'category', categoryId },
        scopeName: 'Lab reports',
        expiresAt: future(2),
        requesterName: 'Fixture Requester',
        requesterPersonId,
      },
    }),
  );
  await page.route(
    '**/api/patients/patient/access/requests/approve',
    (route) => {
      approvals++;
      return route.fulfill({ json: {} });
    },
  );
  await mount(page);
  await page.getByRole('button', { name: /Fixture/ }).click();
  await page.getByLabel('Caregiver request code').fill(token);
  await expect(
    page.getByRole('button', { name: 'Approve request' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Review request' }).click();
  await expect(page.getByLabel('Link details')).toContainText(
    'Fixture Requester wants to: See records, Add records. Covers: All Lab reports. Access lasts until it is removed.',
  );
  await expect(
    page.getByText("We can't show a check code for this person yet."),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Approve request' }),
  ).toBeDisabled();
  requesterPersonId = '00000000-0000-4000-8000-000000000003';
  await page.getByRole('button', { name: 'Review request' }).click();
  await expect(page.getByText("Check it's really them")).toBeVisible();
  await expectPlainText(page);
  expect(approvals).toBe(0);
  await page.getByRole('button', { name: 'Approve request' }).click();
  await expect(page.getByText('Request approved.')).toBeVisible();
  expect(approvals).toBe(1);
});
test('the requester and the approver see the same check code', async ({
  page,
  context,
}) => {
  await setup(page, {
    id: selfId,
    displayName: 'Fixture Requester',
    relationship: 'self',
    capabilities: [{ action: 'manage', scope: { kind: 'patient' } }],
  });
  await page.route(`**/api/patients/${selfId}/access`, (route) =>
    route.fulfill({ json: { grants: [], invitations: [] } }),
  );
  await page.route('**/api/access/requests', (route) =>
    route.fulfill({ json: { id: 'r', token, expiresAt: future(7) } }),
  );
  await mount(page);
  await page.getByRole('checkbox', { name: 'See records' }).check();
  await page.getByRole('button', { name: 'Create caregiver request' }).click();
  const own = await page
    .getByText('Your check code is')
    .locator('.access-check__code')
    .innerText();
  expect(own).toMatch(codePattern);

  const approver = await context.newPage();
  await setup(approver);
  await approver.route('**/api/patients/patient/access', (route) =>
    route.fulfill({ json: { grants: [], invitations: [] } }),
  );
  await approver.route('**/api/access/inspect', (route) =>
    route.fulfill({
      json: {
        kind: 'request',
        actions: ['view'],
        scope: { kind: 'patient' },
        scopeName: null,
        expiresAt: future(7),
        requesterName: 'Fixture Requester',
        requesterPersonId: selfId,
      },
    }),
  );
  await mount(approver);
  await approver.getByRole('button', { name: /Fixture/ }).click();
  await approver.getByLabel('Caregiver request code').fill(token);
  await approver.getByRole('button', { name: 'Review request' }).click();
  await approver.getByText("Check it's really them").click();
  await expect(
    approver.getByLabel('Link details').locator('.access-check__code'),
  ).toHaveText(own);
});
test('a failed load offers a working retry', async ({ page }) => {
  await setup(page);
  let attempts = 0;
  await page.route('**/api/patients/patient/access', (route) => {
    attempts++;
    return attempts === 1
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: { grants: [], invitations: [] } });
  });
  await mount(page);
  await page.getByRole('button', { name: /Fixture/ }).click();
  await expect(page.getByRole('alert')).toContainText('Please try again');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No one else has access yet.')).toBeVisible();
  expect(attempts).toBe(2);
});
test('access screen fits 360px and passes an accessibility scan', async ({
  page,
}) => {
  await setup(page);
  await page.route('**/api/patients/patient/access', (route) =>
    route.fulfill({
      json: {
        grants: [
          {
            id: 'g',
            actions: ['view', 'upload', 'edit', 'export', 'manage'],
            scope: { kind: 'category', categoryId },
            scopeName: 'Lab reports',
            expiresAt: null,
            revokedAt: null,
            recipientName: 'Fixture Helper With A Rather Long Name',
            recipientPersonId: '00000000-0000-4000-8000-000000000004',
          },
        ],
        invitations: [
          {
            id: 'i',
            actions: ['view'],
            scope: { kind: 'patient' },
            scopeName: null,
            expiresAt: future(5),
            state: 'claimed',
            recipientName: 'Fixture Caregiver',
            recipientPersonId: '00000000-0000-4000-8000-000000000002',
          },
        ],
      },
    }),
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await mount(page);
  await page.getByRole('button', { name: /Fixture/ }).click();
  await page.getByLabel('What can they see?').selectOption('category');
  await expect(page.getByLabel('Category', { exact: true })).toBeVisible();
  for (const summary of await page.getByText("Check it's really them").all())
    await summary.click();
  await expect(
    page.getByText('Fixture Helper With A Rather Long Name'),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  for (const name of ['Remove access', 'Approve invitation'])
    expect(
      (await page.getByRole('button', { name }).boundingBox())!.height,
    ).toBeGreaterThanOrEqual(44);
  const results = await new AxeBuilder({ page })
    .include('#access-test-root')
    .analyze();
  expect(results.violations).toEqual([]);
});
