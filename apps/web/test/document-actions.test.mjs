import assert from 'node:assert/strict';
import test from 'node:test';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile(
  new URL('../src/features/documents/document-actions.ts', import.meta.url),
  'utf8',
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const { documentActions } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);

const mimes = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
];
// Mirrors the per-row checks the actions replaced, one flag combination at a time.
function expected({ canView, canExport, canEdit, canManageConsent, mimeType }) {
  const out = [];
  if (canView) out.push('preview');
  if (canExport) out.push('download');
  if (canView && mimeType === 'application/pdf') out.push('extract');
  if (canView && mimeType !== 'image/heic') out.push('ocr');
  if (canView) out.push('saved', 'related');
  if (canView && canManageConsent === true) out.push('consent');
  if (canEdit) out.push('edit', 'trash');
  return out;
}

test('every permission and file-type combination yields exactly the allowed actions', () => {
  let cases = 0;
  for (const canView of [true, false])
    for (const canExport of [true, false])
      for (const canEdit of [true, false, undefined])
        for (const canManageConsent of [true, false, undefined])
          for (const mimeType of mimes) {
            const doc = {
              canView,
              canExport,
              canEdit,
              canManageConsent,
              mimeType,
            };
            assert.deepEqual(
              documentActions(doc),
              expected(doc),
              JSON.stringify(doc),
            );
            cases++;
          }
  assert.equal(cases, 180);
});

test('no access shows no actions and export-only shows only download', () => {
  const base = {
    canEdit: false,
    canManageConsent: false,
    mimeType: 'application/pdf',
  };
  assert.deepEqual(
    documentActions({ ...base, canView: false, canExport: false }),
    [],
  );
  assert.deepEqual(
    documentActions({ ...base, canView: false, canExport: true }),
    ['download'],
  );
});

test('processing consent needs both view and an explicit true flag', () => {
  const doc = {
    canView: false,
    canExport: true,
    canEdit: true,
    mimeType: 'image/png',
  };
  assert.equal(
    documentActions({ ...doc, canManageConsent: true }).includes('consent'),
    false,
  );
  assert.equal(
    documentActions({
      ...doc,
      canView: true,
      canManageConsent: 'true',
    }).includes('consent'),
    false,
  );
});

test('editing does not require view, matching the server-provided flag', () => {
  assert.deepEqual(
    documentActions({
      canView: false,
      canExport: false,
      canEdit: true,
      mimeType: 'image/png',
    }),
    ['edit', 'trash'],
  );
});
