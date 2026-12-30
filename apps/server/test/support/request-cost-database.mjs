import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import console from 'node:console';
import pg from 'pg';
import { createApplication } from '../../dist/application.js';
import { AuthService } from '../../dist/auth/auth.service.js';
import { PrismaAuthStore } from '../../dist/auth/auth.store.js';
import { PrismaAccessStore } from '../../dist/access/access.store.js';
import { PermissionService } from '../../dist/access/permission.service.js';
import { PrismaPersonStore } from '../../dist/identity/person.store.js';
import { PrismaDocumentStore } from '../../dist/documents/document.store.js';
import { DocumentsService } from '../../dist/documents/documents.service.js';
import { DocumentIntake } from '../../dist/documents/intake.js';
import { MemoryObjectStore } from '../../dist/documents/memory-object-store.js';
import { config as baseConfig, FakeProvider } from './auth-fixture.mjs';

// Every remote round trip costs latency against a hosted pooler, so the real
// HTTP read path is measured by counting PostgreSQL protocol queries.
let counting = false;
let queries = 0;
const original = pg.Client.prototype.query;
// The AuthService cleanup timer may fire mid-request; it is not request cost.
const background = /^\s*DELETE FROM fmv\.auth_(sessions|rate_limits) WHERE/;
function countedQuery(...args) {
  const text = typeof args[0] === 'string' ? args[0] : args[0]?.text;
  if (counting && !background.test(String(text))) queries++;
  return original.apply(this, args);
}

export async function measureRequestCost(runtimeUrl, ceilings) {
  const url = runtimeUrl.href;
  const subject = `request-cost-${randomUUID()}`;
  class Provider extends FakeProvider {
    refreshes = 0;
    async login(email) {
      if (this.failure) throw this.failure;
      return this.mint(email, subject);
    }
    async refresh(token) {
      this.refreshes++;
      return super.refresh(token);
    }
  }
  const provider = new Provider();
  const authStore = new PrismaAuthStore(url);
  const auth = new AuthService(baseConfig, authStore, provider);
  const access = new PrismaAccessStore(url);
  const people = new PrismaPersonStore(url);
  const store = new PrismaDocumentStore(url);
  const permissions = new PermissionService(access);
  const objects = new MemoryObjectStore();
  const documents = new DocumentsService(permissions, store, objects);
  const principal = { issuer: baseConfig.providerUrl, subject };
  const { app } = await createApplication({
    auth,
    access,
    documents,
    docs: false,
    log: () => undefined,
  });
  pg.Client.prototype.query = countedQuery;
  try {
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const session = await auth.login('request-cost@example.test', 'synthetic');
    const patient = await people.create(principal, 'Synthetic request cost');
    const owner = (await access.load(principal, patient.id)).accountId;
    const bytes = Buffer.from('%PDF-1.7\nSynthetic request cost\n%%EOF');
    const core = new DocumentIntake(store.asActor(owner), objects);
    const authorize = (p, a, t) => permissions.require(principal, p, a, t);
    const upload = await core.begin(
      patient.id,
      {
        title: 'Synthetic request cost.pdf',
        mimeType: 'application/pdf',
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        idempotencyKey: randomUUID(),
      },
      authorize,
    );
    await core.content(patient.id, upload.uploadId, bytes, authorize);
    await core.finalize(patient.id, upload.uploadId, authorize);
    const get = async (path) => {
      queries = 0;
      const refreshesBefore = provider.refreshes;
      counting = true;
      const response = await globalThis.fetch(`${base}${path}`, {
        headers: { Cookie: `fmv_session=${session}` },
      });
      const body = Buffer.from(await response.arrayBuffer());
      counting = false;
      return {
        status: response.status,
        body,
        queries,
        refreshes: provider.refreshes - refreshesBefore,
      };
    };
    const docs = `/api/patients/${patient.id}/documents`;
    const list = await get(docs);
    assert.equal(list.status, 200);
    const preview = await get(`${docs}/${upload.documentId}/preview`);
    assert.equal(preview.status, 200);
    assert.deepEqual(preview.body, bytes);
    const again = await get(`${docs}/${upload.documentId}/preview`);
    assert.equal(again.status, 200);
    const measured = {
      list: list.queries,
      preview: preview.queries,
      repeatPreview: again.queries,
      refreshes: [list.refreshes, preview.refreshes, again.refreshes],
    };
    console.log(JSON.stringify({ requestCost: measured }));
    // The snapshot's inline lifecycle check rejects a stale auth generation.
    await assert.rejects(
      access.load({ ...principal, authGeneration: '7' }, patient.id),
    );
    await assert.rejects(
      permissions.require(
        { ...principal, authGeneration: '7' },
        patient.id,
        'view',
        { kind: 'document', documentId: upload.documentId },
      ),
    );
    // ...and waits for an in-flight exclusive lifecycle transition.
    const holder = new pg.Client({ connectionString: url });
    await holder.connect();
    try {
      const lockKey =
        'auth-lifecycle:' + JSON.stringify([principal.issuer, subject]);
      await holder.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [
        lockKey,
      ]);
      let settled = false;
      const pending = access.load(principal, patient.id).finally(() => {
        settled = true;
      });
      await new Promise((resolve) => globalThis.setTimeout(resolve, 300));
      assert.equal(settled, false, 'snapshot waits for the lifecycle lock');
      await holder.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [
        lockKey,
      ]);
      assert.equal((await pending).patient.id, patient.id);
    } finally {
      await holder.end();
    }
    assert.ok(measured.list > 0 && measured.preview > 0, 'queries counted');
    if (ceilings) {
      assert.ok(measured.list <= ceilings.list, `list ${measured.list}`);
      assert.ok(
        measured.preview <= ceilings.preview,
        `preview ${measured.preview}`,
      );
      assert.ok(
        measured.repeatPreview <= ceilings.preview,
        `repeat preview ${measured.repeatPreview}`,
      );
      assert.deepEqual(measured.refreshes, ceilings.refreshes);
    }
    return measured;
  } finally {
    counting = false;
    pg.Client.prototype.query = original;
    await app.close();
    await Promise.all([
      auth.onModuleDestroy?.(),
      access.onModuleDestroy(),
      people.onModuleDestroy?.(),
      store.onModuleDestroy(),
    ]);
  }
}
