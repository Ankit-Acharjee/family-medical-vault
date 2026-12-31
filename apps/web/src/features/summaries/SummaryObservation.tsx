import type {
  MeasurementOption,
  MeasurementSource,
  ManualReadingEntry,
} from '@fmv/contracts';
import { MeasurementDetails } from '../measurements/MeasurementDetails';
import { ReadingSummary } from '../manual-readings/ReadingSummary';
import { friendlyDay } from '../../lib/utils';
export function SummaryLabRecord({
  row,
  source,
  enabled,
  onDenied,
  onReload,
}: {
  row: MeasurementOption;
  source: MeasurementSource | undefined;
  enabled: boolean;
  onDenied: () => void;
  onReload: () => void;
}) {
  if (!enabled) return null;
  return (
    <details className="min-w-0 rounded-xl border border-border p-4">
      <summary className="min-h-11 cursor-pointer rounded-sm text-sm focus-visible:outline-2 focus-visible:outline-ring [overflow-wrap:anywhere]">
        <span className="font-semibold">{row.measurement.fields.analyte}</span>
        {' · '}
        {row.measurement.fields.result}{' '}
        {row.measurement.fields.unit ?? '(unit unknown)'}
        <span className="mt-1 block text-muted-foreground">
          Checked ·{' '}
          {row.measurement.collectionDate.kind === 'day'
            ? friendlyDay(row.measurement.collectionDate.isoDate)
            : (row.measurement.fields.date ?? 'Collection date unknown')}{' '}
          · {row.title}
        </span>
      </summary>
      <MeasurementDetails
        measurement={row.measurement}
        source={source}
        enabled={enabled}
        onDenied={onDenied}
        onReload={onReload}
      />
    </details>
  );
}
export function SummaryManualRecord({ entry }: { entry: ManualReadingEntry }) {
  return (
    <div className="min-w-0 rounded-xl border border-border p-4">
      <ReadingSummary entry={entry} plain />
    </div>
  );
}
