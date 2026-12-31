import {
  isExtractionReadResult,
  isReviewQueuePage,
  isSetAsideReviewResult,
  maximumExtractionRequestBytes,
} from '@fmv/contracts';
import type { ExtractionReadResult, ReviewQueuePage } from '@fmv/contracts';
import { ManualApiError, manualJson } from '../manual-readings/api';
import { extractionPath } from '../documents/savedExtraction';

export const reviewQueuePath = (patientId: string) =>
  `/api/patients/${encodeURIComponent(patientId)}/review-queue`;

export const isQueueFor =
  (patientId: string) =>
  (value: unknown): value is ReviewQueuePage =>
    isReviewQueuePage(value) && value.patientId === patientId;

export async function readSavedText(
  patientId: string,
  documentId: string,
  signal: AbortSignal,
): Promise<ExtractionReadResult> {
  const response = await fetch(extractionPath(patientId, documentId), {
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  signal.throwIfAborted();
  if (!response.ok) throw new ManualApiError(response.status);
  if (
    Number(response.headers.get('content-length')) >
    maximumExtractionRequestBytes
  )
    throw Error();
  const text = await response.text();
  signal.throwIfAborted();
  if (text.length > maximumExtractionRequestBytes) throw Error();
  const value: unknown = JSON.parse(text);
  if (!isExtractionReadResult(value)) throw Error();
  return value;
}

export async function setAsideReport(
  patientId: string,
  documentId: string,
  body: {
    extractionRevision: number;
    lifecycleVersion: number;
  },
  signal: AbortSignal,
) {
  const boot = await manualJson('/api/auth/bootstrap', signal);
  if (
    !boot ||
    typeof boot !== 'object' ||
    !('csrf' in boot) ||
    typeof boot.csrf !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(boot.csrf)
  )
    throw Error();
  const value = await manualJson(
    `${reviewQueuePath(patientId)}/${encodeURIComponent(documentId)}/set-aside`,
    signal,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': boot.csrf,
      },
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        ...body,
        confirmed: true,
      }),
    },
  );
  if (!isSetAsideReviewResult(value)) throw Error();
  return value;
}

export function pendingLabel(
  pending: ReviewQueuePage['items'][number]['pending'],
) {
  const parts: string[] = [];
  if (pending.lab)
    parts.push(
      `${pending.lab} lab ${pending.lab === 1 ? 'result' : 'results'}`,
    );
  if (pending.medication)
    parts.push(
      `${pending.medication} ${pending.medication === 1 ? 'medicine' : 'medicines'}`,
    );
  if (pending.diagnosis)
    parts.push(
      `${pending.diagnosis} ${pending.diagnosis === 1 ? 'condition' : 'conditions'}`,
    );
  return parts;
}
