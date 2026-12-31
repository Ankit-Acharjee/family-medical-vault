import { useEffect, useRef, useState } from 'react';
import type { ExtractionReadResult } from '@fmv/contracts';
import { Button } from '../../components/ui/button';
import { ClinicalReviewPanel } from '../documents/ClinicalReviewPanel';
import { MedicationReviewPanel } from '../documents/MedicationReviewPanel';
import { DiagnosisReviewPanel } from '../documents/DiagnosisReviewPanel';
import type { ClinicalDraft } from '../documents/clinicalReviewDraft';
import type { SourceDraft } from '../documents/sourceReviewDraft';
import { ManualApiError } from '../manual-readings/api';
import { readSavedText } from './api';

/** One report's saved text with the existing check panels; drafts reset per report. */
export function ReviewStep({
  patientId,
  patientName,
  documentId,
  onDenied,
}: {
  patientId: string;
  patientName: string;
  documentId: string;
  onDenied: () => void;
}) {
  const [state, setState] = useState<
    ExtractionReadResult | 'loading' | 'failed'
  >('loading');
  const [attempt, setAttempt] = useState(0);
  const [evidence, setEvidence] = useState<{
    page: number;
    excerpt: string;
  } | null>(null);
  const clinical = useRef<ClinicalDraft | null>(null);
  const medication = useRef<SourceDraft | null>(null);
  const diagnosis = useRef<SourceDraft | null>(null);
  const denied = useRef(onDenied);
  denied.current = onDenied;
  useEffect(() => {
    const abort = new AbortController();
    setState('loading');
    setEvidence(null);
    const timer = window.setTimeout(() => abort.abort(), 20_000);
    readSavedText(patientId, documentId, abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setState(value);
      })
      .catch((error) => {
        if (
          error instanceof ManualApiError &&
          [401, 403, 404].includes(error.status)
        )
          denied.current();
        else setState('failed');
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [patientId, documentId, attempt]);
  const reload = () => {
    clinical.current = null;
    medication.current = null;
    diagnosis.current = null;
    setAttempt((n) => n + 1);
  };
  if (state === 'loading')
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading this report…
      </p>
    );
  if (state === 'failed' || !state.snapshot)
    return (
      <div className="space-y-3">
        <p role="status" className="text-sm">
          Couldn’t load this report. Try again.
        </p>
        <Button variant="outline" onClick={reload}>
          Try again
        </Button>
      </div>
    );
  const snapshot = state.snapshot;
  const shared = {
    patientId,
    patientName,
    documentId,
    snapshot,
    onDenied,
    onReloadSource: reload,
    onShowSource: setEvidence,
  };
  return (
    <div className="min-w-0 space-y-4">
      {evidence && (
        <figure className="review-evidence" aria-live="polite">
          <figcaption>From page {evidence.page} of the report</figcaption>
          <blockquote>{evidence.excerpt}</blockquote>
        </figure>
      )}
      <DiagnosisReviewPanel {...shared} draft={diagnosis} />
      <MedicationReviewPanel {...shared} draft={medication} />
      <ClinicalReviewPanel {...shared} draft={clinical} />
    </div>
  );
}
