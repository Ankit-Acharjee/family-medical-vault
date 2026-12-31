import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Browser-heavy specs against the production build and security headers.
export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: [
    'csp-preview.spec.ts',
    'pwa.spec.ts',
    'pdf-ocr.spec.ts',
    'image-ocr.spec.ts',
    'pdf-extraction.spec.ts',
    'document-trash.spec.ts',
  ],
  use: { ...base.use, baseURL: 'http://127.0.0.1:4173' },
  webServer: {
    command: 'pnpm build && pnpm preview --host 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
