import { Button } from '../../components/ui/button';
import type { GroundedSummary, MeasurementOption } from '@fmv/contracts';
import { measurementKey } from '@fmv/contracts';
import { SummaryLabRecord, SummaryManualRecord } from './SummaryObservation';
import { SummaryChronology } from './SummaryChronology';
import { MedicationSummary } from '../medications/MedicationSummary';
import { friendlyDay } from '../../lib/utils';
const sectionClass = 'min-w-0 space-y-3 border-t border-border pt-4';
export function GroundedSummaryContent({
  value,
  enabled,
  onDenied,
  onReload,
  arrangement,
}: {
  value: GroundedSummary;
  enabled: boolean;
  onDenied: () => void;
  onReload: () => void;
  arrangement: 'sections' | 'reported-date';
}) {
  if (!enabled) return null;
  const lab = (row: MeasurementOption) => (
    <SummaryLabRecord
      key={measurementKey(row.member)}
      row={row}
      source={value.laboratory.sources.find(
        (s) => s.documentId === row.member.documentId,
      )}
      enabled={enabled}
      onDenied={onDenied}
      onReload={onReload}
    />
  );
  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
      <p className="text-sm text-muted-foreground">
        {value.period
          ? `Showing results dated ${friendlyDay(value.period.fromDate)} – ${friendlyDay(value.period.toDate)}.`
          : 'Your most recent results.'}{' '}
        Anything missing is unknown.
      </p>

      {arrangement === 'reported-date' && (
        <SummaryChronology
          value={value}
          enabled={enabled}
          onDenied={onDenied}
          onReload={onReload}
        />
      )}
      {arrangement === 'sections' &&
        (value.scope === 'patient' || value.scope === 'laboratory') && (
          <section
            aria-label="Summary laboratory results"
            className={sectionClass}
          >
            <h2 className="text-base font-semibold">Checked lab results</h2>
            {value.coverage.laboratoryLimited && (
              <p className="text-sm text-muted-foreground">
                {value.period
                  ? 'Not every result fits here. A shorter range shows more dated results; some results without a clear date may be left out.'
                  : 'Only your most recent results fit here.'}
              </p>
            )}
            {value.laboratory.dated.length ? (
              value.laboratory.dated.map(lab)
            ) : (
              <p className="text-sm text-muted-foreground">
                {value.period
                  ? 'No results dated in this range.'
                  : 'No dated results yet.'}
              </p>
            )}
            <h3 className="pt-2 text-sm font-semibold">
              Results without a clear date
            </h3>
            {value.laboratory.undated.length ? (
              value.laboratory.undated.map(lab)
            ) : (
              <p className="text-sm text-muted-foreground">None.</p>
            )}
            <p className="text-xs text-muted-foreground">
              Results remain separate; matching labels do not establish
              cross-report comparability. Expand a result for its source and
              original comparison.
            </p>
          </section>
        )}
      {arrangement === 'sections' &&
        (value.scope === 'patient' || value.scope === 'manual') && (
          <section
            aria-label="Summary user-reported readings"
            className={sectionClass}
          >
            <h2 className="text-base font-semibold">Readings you entered</h2>
            {value.coverage.manualLimited && (
              <p className="text-sm text-muted-foreground">
                {value.period
                  ? 'There are more readings in these dates than fit here. Pick a shorter range to see them all.'
                  : 'Only your 20 most recent readings fit here.'}
              </p>
            )}
            {value.manual.length ? (
              <ul className="space-y-3">
                {value.manual.map((r) => (
                  <li key={r.readingId}>
                    <SummaryManualRecord entry={r} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                {value.period
                  ? 'No readings dated in this range.'
                  : 'No readings yet.'}
              </p>
            )}
            <Button
              variant="outline"
              onClick={() => {
                window.location.hash = 'trends';
              }}
            >
              View readings and preserved history
            </Button>
          </section>
        )}
      {(value.scope === 'patient' || value.scope === 'medication') && (
        <section
          aria-label="Summary medication snapshot"
          className={sectionClass}
        >
          <h2 className="text-base font-semibold">Current medicine list</h2>
          <p className="text-sm text-muted-foreground">
            {value.period
              ? 'This is your current medicine list, not what you were taking during these dates.'
              : 'This is your current medicine list.'}{' '}
            It is not advice to start or stop any medicine.
          </p>
          {value.coverage.medicationsLimited && (
            <p className="text-sm text-muted-foreground">
              Only your 20 most recent medicines fit here.
            </p>
          )}
          {value.medications.length ? (
            <ul className="space-y-3">
              {value.medications.map((r) => (
                <li
                  key={r.entry.medicationId}
                  className="rounded-xl border border-border p-4"
                >
                  <MedicationSummary record={r} plain />
                  <details className="mt-3">
                    <summary className="min-h-11 cursor-pointer content-center rounded-sm text-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                      All saved details
                    </summary>
                    <div className="pt-3">
                      <MedicationSummary record={r} details plain />
                    </div>
                  </details>
                  <a
                    className="text-link mt-3 inline-flex min-h-11 items-center text-sm"
                    href={`/api/patients/${encodeURIComponent(value.patientId)}/documents/${encodeURIComponent(r.entry.source.documentId)}/preview`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open original source (new tab)
                    <span className="sr-only">
                      {' '}
                      for {r.entry.fields.medication}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No medicines yet.</p>
          )}
        </section>
      )}
      <details className="border-t border-border pt-3 text-xs text-muted-foreground">
        <summary className="min-h-11 cursor-pointer content-center rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
          About this summary
        </summary>
        <div className="space-y-2 pt-2">
          <p>
            Made on{' '}
            <time dateTime={value.generatedAt}>
              {new Date(value.generatedAt).toLocaleDateString(undefined, {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                timeZone: 'UTC',
              })}{' '}
              (UTC)
            </time>
            . This is not a complete medical history.
          </p>
          <p>
            Values that were not checked, were removed, or whose report changed
            are left out, so an empty section does not establish absence. Upload
            dates are never used in place of the date on a report.
          </p>
          <p>
            Up to 50 lab results and the 20 most recent readings and medicines
            fit in one summary.
          </p>
        </div>
      </details>
    </div>
  );
}
