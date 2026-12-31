import type { MetadataSuggestion, SavedExtraction } from '@fmv/contracts';
import { suggestMetadata } from '@fmv/contracts';
import { MetadataCandidateList } from './MetadataCandidateList';
import { SavedMetadataPanel } from './SavedMetadataPanel';

export function MetadataSuggestions({
  snapshot,
  patientId,
  documentId,
  onDenied,
  onReloadSource,
  onShowSource,
}: {
  snapshot: SavedExtraction;
  patientId: string;
  documentId: string;
  onDenied: () => void;
  onReloadSource: () => void;
  onShowSource: (suggestion: MetadataSuggestion) => void;
}) {
  const suggestions = suggestMetadata(snapshot.pages, {
    truncatedFinalLine: snapshot.partialReason === 'characters',
  });

  return (
    <section
      aria-label="Suggested details"
      className="min-w-0 rounded-xl border border-border px-4 py-1"
    >
      <details className="min-w-0">
        <summary className="min-h-11 cursor-pointer content-center rounded-sm text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          Suggested details
        </summary>
        <div className="flex min-w-0 flex-col gap-3 pb-3 pt-2">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-pretty text-sm text-muted-foreground">
              Spotted in the saved text. Nothing is changed until you add them
              with Edit details.
            </p>
            {snapshot.partial && (
              <p className="text-pretty text-sm text-muted-foreground">
                Based on partial text only; other pages or content may be
                missing.
              </p>
            )}
          </div>
          {suggestions.length ? (
            <>
              <MetadataCandidateList
                suggestions={suggestions}
                onShowSource={onShowSource}
              />
            </>
          ) : (
            <p className="text-pretty text-sm text-muted-foreground">
              No clear details found in this saved text.
            </p>
          )}
          <SavedMetadataPanel
            key={`${patientId}:${documentId}:${snapshot.revision}:${snapshot.sourceSha256}`}
            patientId={patientId}
            documentId={documentId}
            snapshot={snapshot}
            onDenied={onDenied}
            onReloadSource={onReloadSource}
            onShowSource={onShowSource}
          />
        </div>
      </details>
    </section>
  );
}
