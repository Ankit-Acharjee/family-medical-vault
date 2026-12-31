import { zipBuffers } from '../archives/zip.js';
import { Buffer } from 'node:buffer';
import { PayloadTooLargeException } from '@nestjs/common';
import { isGroundedSummary, maximumSummaryExportBytes } from '@fmv/contracts';
import type { GroundedSummary } from '@fmv/contracts';
const escape = (value: unknown) =>
  String(value ?? 'Unknown').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
const text = (v: unknown) => `<bdi>${escape(v)}</bdi>`;
const fields = (pairs: [string, unknown][]) =>
  `<dl>${pairs.map(([name, value]) => `<div><dt>${escape(name)}</dt><dd>${text(value)}</dd></div>`).join('')}</dl>`;
const months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
/** Calendar date as written; "12 Mar 2025". Non-dates are shown unchanged. */
export function friendlyDate(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  const month = m ? months[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month} ${m[1]}` : value;
}
/** Keeps the recorded calendar day and offset instead of converting time zones. */
export function recordedTime(value: string) {
  const m =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!m) return value;
  return `${friendlyDate(m[1]!)}, ${m[2]} ${m[3] === 'Z' ? 'UTC' : `(UTC${m[3]})`}`;
}
const labLabels: Record<string, string> = {
  analyte: 'Test',
  result: 'Result',
  unit: 'Unit',
  reference: 'Report range',
  specimen: 'Sample',
  method: 'Method',
  date: 'Collected',
  laboratory: 'Laboratory',
};
const label = (key: string) =>
  labLabels[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
export function summaryHtml(summary: GroundedSummary, patientName: string) {
  if (!isGroundedSummary(summary))
    throw Error('Invalid summary representation');
  const lab = (row: GroundedSummary['laboratory']['dated'][number]) =>
    `<article><h3>${text(row.measurement.fields.analyte)}</h3><p>Checked and saved by the account owner</p>${fields(Object.entries(row.measurement.fields).map(([k, v]) => [label(k), k === 'date' && row.measurement.collectionDate.kind === 'day' ? friendlyDate(row.measurement.collectionDate.isoDate) : v]))}<p>From ${text(row.title)}, page ${row.measurement.source.page}</p><p>What the report said (the saved value may include corrections):</p><blockquote>${text(row.measurement.source.fields.result.excerpt)}</blockquote></article>`;
  const labs = summary.scope === 'patient' || summary.scope === 'laboratory';
  const manual = summary.scope === 'patient' || summary.scope === 'manual';
  const meds = summary.scope === 'patient' || summary.scope === 'medication';
  const period = summary.period
    ? `${friendlyDate(summary.period.fromDate)} – ${friendlyDate(summary.period.toDate)}`
    : null;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Family Medical Vault — patient summary</title><style>body{font:15px/1.5 system-ui,sans-serif;color:#0f1724;background:white;max-width:850px;margin:32px auto;padding:0 20px}h1{font-size:26px}h2{font-size:20px;border-top:1px solid #c8d6e6;padding-top:20px}h3{font-size:16px}article{border:1px solid #c8d6e6;border-radius:10px;padding:16px;margin:16px 0;break-inside:avoid}p,dd,blockquote{white-space:pre-wrap;overflow-wrap:anywhere}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}dt{font-weight:600}dd{margin:2px 0}blockquote{border-left:3px solid #c8d6e6;padding-left:12px;margin-left:0}footer{border-top:1px solid #c8d6e6;margin-top:24px;padding-top:16px}@media print{body{margin:0;max-width:none}article{box-shadow:none}@page{margin:18mm}}</style></head><body><header><h1>Patient summary</h1><p>${text(patientName)}</p><p>Made on ${text(friendlyDate(summary.generatedAt))} (UTC)</p><p>${period ? `Showing results dated ${text(period)}. Results without a clear date are listed separately.` : 'Your most recent results.'}</p></header><p>This is not a complete medical history. Values that were not checked, were removed, or whose report changed are left out. If something is missing, it is unknown — not proof that it never happened.</p>${labs ? `<section><h2>Checked lab results</h2>${summary.coverage.laboratoryLimited ? `<p>${period ? 'Not every result fits here. A shorter range shows more dated results; some results without a clear date may be left out.' : 'Only the most recent results fit here.'}</p>` : ''}${summary.laboratory.dated.map(lab).join('') || '<p>No dated results here.</p>'}<h3>Results without a clear date</h3>${summary.laboratory.undated.map(lab).join('') || '<p>None.</p>'}<p>Results are shown as written on each report. Units, dates and ranges are not converted or compared.</p></section>` : ''}${manual ? `<section><h2>Readings you entered</h2>${summary.coverage.manualLimited ? `<p>${period ? 'There are more readings in these dates than fit here. Pick a shorter range to see them all.' : 'Only the 20 most recent readings fit here.'}</p>` : ''}${summary.manual.map((row) => `<article><h3>${text(row.reading.kind)}</h3><p>Entered by hand, not from a lab report</p>${fields([['Taken', recordedTime(row.reading.observedAt)], ['Unit', row.reading.unit], ...Object.entries(row.reading.values).map(([k, v]): [string, unknown] => [label(k), v])])}</article>`).join('') || '<p>No readings here.</p>'}</section>` : ''}${meds ? `<section><h2>Current medicine list</h2><p>${period ? 'This is your current medicine list, not what you were taking during these dates.' : 'This is your current medicine list.'} It is not advice to start or stop any medicine.</p>${summary.coverage.medicationsLimited ? '<p>Only the 20 most recent medicines fit here.</p>' : ''}${summary.medications.map(({ entry }) => `<article><h3>${text(entry.fields.medication)}</h3><p>Status you recorded: ${text(entry.recordedStatus)}</p>${fields(Object.entries(entry.fields).map(([k, v]): [string, unknown] => [label(k), v]))}</article>`).join('') || '<p>No medicines here.</p>'}</section>` : ''}<footer><p>Dates are shown as written on each report or reading. Upload dates are never used in their place.</p><p>Original files are not included. The summary.json file in this download keeps the full technical details for each value.</p><p>This private download contains medical information. Copies you share cannot be taken back. Nothing here is a diagnosis or medical advice.</p></footer></body></html>`;
}
export async function summaryArchive(
  summary: GroundedSummary,
  patientName: string,
  signal: AbortSignal,
): Promise<Buffer> {
  signal.throwIfAborted();
  const files = [
    ['summary.html', Buffer.from(summaryHtml(summary, patientName), 'utf8')],
    ['summary.json', Buffer.from(JSON.stringify(summary, null, 2), 'utf8')],
    [
      'README.txt',
      Buffer.from(
        'Private Family Medical Vault summary export. Open summary.html for a readable report; summary.json preserves exact structured provenance. Originals are not included. Missing data remains unknown. The summary is bounded and is not a complete history. Downloaded copies cannot be revoked. No scripts, remote assets or external processing are used.\n',
        'utf8',
      ),
    ],
  ] as const;
  if (files.reduce((n, [, b]) => n + b.length, 0) > 8 * 1024 * 1024)
    throw new PayloadTooLargeException();
  return zipBuffers(files, maximumSummaryExportBytes, signal);
}
