import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { DocumentSummary, PatientSummary } from '@fmv/contracts';
import { Button } from '../ui/button';
import { usePatientContext } from '../../features/patients';
import { isDocumentsResult } from '../../features/documents/document-results';
import type { DocumentOpenRequest } from '../../features/documents/document-results';

type Result = {
  patient: PatientSummary;
  revision: number;
  retry: number;
  rows: DocumentSummary[];
  error: 'unavailable' | 'denied' | null;
};
class AccessDenied extends Error {}

export const shortDate = (value: string) => {
  const date = new Date(value);
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === new Date().getFullYear()
      ? {}
      : { year: 'numeric' }),
  });
};

export type VisibleDocuments = {
  current: Result | null;
  retry: () => void;
};

// One list read feeds every Home section that summarises documents.
export function useVisibleDocuments(refreshRevision: number): VisibleDocuments {
  const { selectedPatient, loading } = usePatientContext();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    if (!selectedPatient || loading) return;
    const patient = selectedPatient;
    const controller = new AbortController();
    let disposed = false;
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    void fetch(`/api/patients/${encodeURIComponent(patient.id)}/documents`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if ([401, 403, 404].includes(response.status)) throw new AccessDenied();
        if (!response.ok) throw Error();
        const value: unknown = await response.json();
        if (!isDocumentsResult(value, patient.id)) throw Error();
        const rows = value.documents
          .filter((row) => row.canView || row.canExport)
          .sort(
            (a, b) =>
              Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
              a.id.localeCompare(b.id),
          );
        if (!disposed && !controller.signal.aborted)
          setResult({
            patient,
            revision: refreshRevision,
            retry,
            rows,
            error: null,
          });
      })
      .catch((error: unknown) => {
        if (!disposed)
          setResult({
            patient,
            revision: refreshRevision,
            retry,
            rows: [],
            error: error instanceof AccessDenied ? 'denied' : 'unavailable',
          });
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [selectedPatient, loading, refreshRevision, retry]);
  const current =
    !loading &&
    result?.patient === selectedPatient &&
    result.revision === refreshRevision &&
    result.retry === retry
      ? result
      : null;
  return { current, retry: () => setRetry((value) => value + 1) };
}

export function RecentDocuments({
  documents,
  onOpen,
}: {
  documents: VisibleDocuments;
  onOpen: (selection: DocumentOpenRequest) => void;
}) {
  const { selectedPatient, loading } = usePatientContext();
  const { current, retry } = documents;
  const rows = current?.rows.slice(0, 5) ?? [];
  return (
    <section
      className="home-card recent-documents"
      aria-labelledby="records-title"
      aria-busy={!current}
    >
      <div className="section-heading">
        <div>
          <h2 id="records-title">Recent documents</h2>
        </div>
        <a href="#documents" className="text-link">
          View all
          <ArrowRight size={16} aria-hidden="true" />
        </a>
      </div>
      {!current ? (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          Loading recent documents…
        </p>
      ) : current.error ? (
        <div className="mt-4 space-y-2" role="alert">
          <p className="text-sm">
            {current.error === 'denied'
              ? 'Recent documents are unavailable for your current access.'
              : 'Recent documents could not be loaded.'}
          </p>
          <Button variant="outline" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          No recent documents are available for this patient.
        </p>
      ) : (
        <ul className="paper-shelf" aria-label="Recent documents">
          {rows.map((row, index) => (
            <li key={row.id}>
              <button
                type="button"
                className="paper-item"
                aria-label={`${row.canView ? 'Open' : 'View in Documents'} ${row.title}`}
                aria-describedby={`recent-meta-${row.id}`}
                onClick={() => {
                  if (!loading && selectedPatient === current.patient)
                    onOpen({
                      patientId: selectedPatient.id,
                      documentId: row.id,
                      intent: row.canView ? 'preview' : 'locate',
                    });
                }}
              >
                <span className="paper-tray" aria-hidden="true">
                  <span className="paper-sheet" data-tilt={index % 4}>
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
                <span className="paper-title">{row.title}</span>
                <span className="paper-meta" id={`recent-meta-${row.id}`}>
                  {row.categoryName ?? 'Unclassified'} · Uploaded{' '}
                  <time dateTime={row.createdAt}>
                    {shortDate(row.createdAt)}
                  </time>
                  {!row.canView ? ' · Export only' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
