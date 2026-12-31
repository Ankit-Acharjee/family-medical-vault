import { useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { isTemporaryLinksList } from '@fmv/contracts';
import type {
  FamilyAccessResult,
  MeasurementOption,
  PatientSummary,
  ReviewQueuePage,
  TemporaryLinksList,
} from '@fmv/contracts';
import { Button } from '../ui/button';
import { usePatientContext } from '../../features/patients';
import { useManualResource } from '../../features/manual-readings/api';
import { useMeasurementWorkspace } from '../../features/measurements/useMeasurementWorkspace';
import { validList as isFamilyAccessResult } from '../../features/access';
import type { DocumentOpenRequest } from '../../features/documents/document-results';
import { RecentDocuments, useVisibleDocuments } from './RecentDocuments';
import type { VisibleDocuments } from './RecentDocuments';
import { ReviewQueueDialog } from '../../features/review/ReviewQueueDialog';
import { isQueueFor, reviewQueuePath } from '../../features/review/api';

const DAY = 86_400_000;
const ignoreDenied = () => undefined;
const patientPath = (patient: PatientSummary, tail: string) =>
  `/api/patients/${encodeURIComponent(patient.id)}/${tail}`;
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

function partOfDay(now: Date) {
  const hour = now.getHours();
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
}

function Greeting({ patient }: { patient: PatientSummary | null }) {
  const now = new Date();
  const date = now.toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return (
    <div className="home-greeting">
      <p className="home-date">{date}</p>
      <p className="home-hello">
        {!patient ? (
          <>Good {partOfDay(now)}.</>
        ) : patient.relationship === 'self' ? (
          <>
            Good {partOfDay(now)}, <em>{firstName(patient.displayName)}.</em>
          </>
        ) : (
          <>
            <em>{patient.displayName}</em>’s records
          </>
        )}
      </p>
    </div>
  );
}

function TodayPanel({ patient }: { patient: PatientSummary }) {
  const owner = patient.relationship === 'self';
  const links = useManualResource<TemporaryLinksList>(
    owner ? patientPath(patient, 'sharing-links') : null,
    (value): value is TemporaryLinksList =>
      isTemporaryLinksList(value) && value.patientId === patient.id,
    ignoreDenied,
  );
  const now = Date.now();
  const ending = (links.value?.links ?? [])
    .filter(
      (link) =>
        link.state === 'active' &&
        Date.parse(link.expiresAt) > now &&
        Date.parse(link.expiresAt) - now <= 7 * DAY,
    )
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
  const resource = useManualResource(
    owner ? reviewQueuePath(patient.id) : null,
    isQueueFor(patient.id),
    ignoreDenied,
  );
  // Keep the last page on screen while it refreshes so focus has somewhere to return.
  const [known, setKnown] = useState<ReviewQueuePage | null>(null);
  if (resource.value && resource.value !== known) setKnown(resource.value);
  if (!resource.value && resource.phase !== 'loading' && known) setKnown(null);
  const queue = { ...resource, value: resource.value ?? known };
  const [reviewing, setReviewing] = useState(false);
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);
  const toCheck = queue.value?.total ?? 0;
  const count = ending.length + (toCheck > 0 ? 1 : 0);
  const checked = owner && links.phase === 'ready';
  const heading =
    count > 0
      ? `${count} ${count === 1 ? 'thing' : 'things'} for today`
      : checked
        ? 'Nothing needs you today'
        : 'Today';
  const note =
    count > 0
      ? 'Nothing urgent. Take your time.'
      : checked
        ? 'No share links end this week.'
        : !owner
          ? 'Shortcuts for these records.'
          : links.phase === 'loading'
            ? 'Checking share links…'
            : 'Share links could not be checked right now.';
  return (
    <section className="today-panel" aria-labelledby="today-title">
      <div className="today-head">
        {count > 0 && (
          <span className="today-count" aria-hidden="true">
            {count}
          </span>
        )}
        <div>
          <h2 id="today-title">{heading}</h2>
          <p>{note}</p>
        </div>
      </div>
      <ul>
        {toCheck > 0 && (
          <li>
            <button
              type="button"
              ref={reviewTrigger}
              className="today-row"
              onClick={() => setReviewing(true)}
            >
              <span>
                <span className="today-row__title">Needs your check</span>
                <span className="today-row__note">
                  {toCheck} {toCheck === 1 ? 'report has' : 'reports have'}{' '}
                  values to check
                </span>
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </li>
        )}
        {ending.map((link) => (
          <li key={link.id}>
            <a className="today-row" href="#documents">
              <span>
                <span className="today-row__title">
                  Share link for {link.documentIds.length}{' '}
                  {link.documentIds.length === 1 ? 'document' : 'documents'}
                </span>
                <span className="today-row__note">
                  Stops working{' '}
                  {new Date(link.expiresAt).toLocaleDateString(undefined, {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'short',
                  })}
                </span>
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </a>
          </li>
        ))}

        <li>
          <a className="today-row" href="#medications">
            <span>
              <span className="today-row__title">Medications</span>
              <span className="today-row__note">
                Schedules and page reminders
              </span>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </a>
        </li>
      </ul>
      {reviewing && (
        <ReviewQueueDialog
          patient={patient}
          queue={queue}
          onClose={() => {
            setReviewing(false);
            queue.reload();
            window.setTimeout(() => reviewTrigger.current?.focus(), 0);
          }}
        />
      )}
    </section>
  );
}

function YearTimeline({
  patient,
  documents,
}: {
  patient: PatientSummary;
  documents: VisibleDocuments;
}) {
  const year = new Date().getFullYear();
  const rows = documents.current?.error ? [] : (documents.current?.rows ?? []);
  const counts = Array.from({ length: 12 }, () => 0);
  for (const row of rows) {
    const created = new Date(row.createdAt);
    if (created.getFullYear() === year) counts[created.getMonth()]! += 1;
  }
  const total = counts.reduce((sum, value) => sum + value, 0);
  const peak = Math.max(...counts);
  const peakMonth = counts.indexOf(peak);
  const month = (index: number, style: 'short' | 'long') =>
    new Date(year, index, 1).toLocaleDateString(undefined, { month: style });
  const perDot = Math.max(1, Math.ceil(peak / 8));
  if (!documents.current || documents.current.error) return null;
  return (
    <section className="home-card year-card" aria-labelledby="year-title">
      <div className="home-card__head">
        <h2 id="year-title">
          {patient.relationship === 'self'
            ? `Your ${year}, in records`
            : `${firstName(patient.displayName)}’s ${year}, in records`}
        </h2>
        <span>{total} uploaded this year</span>
      </div>
      {total === 0 ? (
        <p className="home-muted">No documents were uploaded this year.</p>
      ) : (
        <ol
          className="year-chart"
          aria-label={`Documents uploaded each month in ${year}. Busiest: ${month(peakMonth, 'long')}, ${peak}.`}
        >
          {counts.map((value, index) => (
            <li
              key={index}
              data-peak={index === peakMonth || undefined}
              data-edge={
                index === 0 ? 'start' : index === 11 ? 'end' : undefined
              }
            >
              {index === peakMonth && (
                <span className="year-peak" aria-hidden="true">
                  {peak} in {month(index, 'short')}
                </span>
              )}
              <span className="year-dots" aria-hidden="true">
                {Array.from({ length: Math.ceil(value / perDot) }, (_, dot) => (
                  <i key={dot} />
                ))}
              </span>
              <span className="year-month">
                <span aria-hidden="true">{month(index, 'short')}</span>
                <span className="sr-only">
                  {month(index, 'long')}: {value}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="home-footnote">
        {perDot > 1 ? `Each dot is up to ${perDot} uploads. ` : ''}Upload dates
        for documents you can open or export.
      </p>
    </section>
  );
}

function latestDated(options: MeasurementOption[]) {
  const isoDate = (option: MeasurementOption) =>
    option.measurement.collectionDate.kind === 'day'
      ? option.measurement.collectionDate.isoDate
      : '';
  const latest = options
    .filter((option) => isoDate(option) !== '')
    .sort(
      (a, b) =>
        isoDate(b).localeCompare(isoDate(a)) ||
        a.title.localeCompare(b.title) ||
        a.measurement.fields.analyte.localeCompare(
          b.measurement.fields.analyte,
        ),
    )[0];
  return latest ? { latest, isoDate: isoDate(latest) } : null;
}

function LatestResult({ patient }: { patient: PatientSummary }) {
  const workspace = useMeasurementWorkspace(patient.id, true, ignoreDenied);
  if (workspace.state.phase === 'failed')
    return (
      <section className="home-card result-card" aria-labelledby="result-title">
        <h2 id="result-title">Latest confirmed result</h2>
        <p className="home-muted" role="status">
          Results could not be loaded.
        </p>
        <Button variant="outline" onClick={workspace.reload}>
          Try again
        </Button>
      </section>
    );
  const found = workspace.value
    ? latestDated(workspace.value.measurements)
    : null;
  if (!found) return null;
  const { latest, isoDate } = found;
  const { fields, result } = latest.measurement;
  const [year, month, dayOfMonth] = isoDate.split('-').map(Number);
  const collected = new Date(year!, month! - 1, dayOfMonth!).toLocaleDateString(
    undefined,
    { day: 'numeric', month: 'short', year: 'numeric' },
  );
  return (
    <section className="home-card result-card" aria-labelledby="result-title">
      <p className="result-kicker">Latest confirmed result</p>
      <div className="home-card__head">
        <h2 id="result-title">{fields.analyte}</h2>
        <span>Collected {collected}</span>
      </div>
      <p className="result-value">
        <span>{result.raw}</span>
        {fields.unit && <small>{fields.unit}</small>}
      </p>
      <p className="home-footnote">
        {fields.reference ? `Report range: ${fields.reference}. ` : ''}
        From {latest.title}
        {fields.laboratory ? `, ${fields.laboratory}` : ''}
        {workspace.value?.measurementsLimited ? ', among recent uploads' : ''}.
      </p>
    </section>
  );
}

function AccessCard({ patient }: { patient: PatientSummary }) {
  const canManage = patient.relationship === 'self';
  const access = useManualResource<FamilyAccessResult>(
    canManage ? patientPath(patient, 'access') : null,
    isFamilyAccessResult,
    ignoreDenied,
  );
  if (!canManage || !access.value) return null;
  const now = Date.now();
  const people = access.value.grants.filter(
    (grant) =>
      grant.revokedAt === null &&
      (grant.expiresAt === null || Date.parse(grant.expiresAt) > now),
  );
  const pending = access.value.invitations.filter(
    (invitation) =>
      (invitation.state === 'pending' || invitation.state === 'claimed') &&
      Date.parse(invitation.expiresAt) > now,
  ).length;
  const names = people.map((grant) => grant.recipientName ?? 'Unnamed person');
  return (
    <section className="home-card access-card" aria-labelledby="access-title">
      <h2 id="access-title">Has access</h2>
      {people.length > 0 && (
        <span className="access-faces" aria-hidden="true">
          {names.slice(0, 4).map((name, index) => (
            <span key={`${name}-${index}`}>{initials(name)}</span>
          ))}
        </span>
      )}
      <p className="access-names">
        {people.length === 0
          ? 'Only you'
          : names.length <= 2
            ? names.join(' and ')
            : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`}
      </p>
      {pending > 0 && (
        <p className="home-muted">
          {pending} {pending === 1 ? 'invitation' : 'invitations'} waiting for a
          reply or your approval
        </p>
      )}
      <a className="text-link" href="#family-access">
        Manage access
      </a>
    </section>
  );
}

export function Home({
  refreshRevision,
  onOpen,
  onSelectPatient,
}: {
  refreshRevision: number;
  onOpen: (selection: DocumentOpenRequest) => void;
  onSelectPatient: () => void;
}) {
  const { selectedPatient, loading } = usePatientContext();
  const documents = useVisibleDocuments(refreshRevision);
  if (!selectedPatient && !loading)
    return (
      <div className="home">
        <Greeting patient={null} />
        <section
          className="home-card home-empty"
          aria-labelledby="welcome-title"
        >
          <h2 id="welcome-title">Choose a patient to get started.</h2>
          <p>
            Select a patient to bring their medical documents, health trends and
            medication information into view.
          </p>
          <Button className="overview-cta" onClick={onSelectPatient}>
            Select patient
          </Button>
        </section>
      </div>
    );
  return (
    <div className="home">
      <Greeting patient={selectedPatient} />
      {selectedPatient && (
        <div className="home-row home-row--top">
          <TodayPanel key={selectedPatient.id} patient={selectedPatient} />
          <YearTimeline patient={selectedPatient} documents={documents} />
        </div>
      )}
      <div className="home-row home-row--bottom">
        {selectedPatient && (
          <LatestResult key={selectedPatient.id} patient={selectedPatient} />
        )}
        {selectedPatient && (
          <AccessCard key={selectedPatient.id} patient={selectedPatient} />
        )}
        <RecentDocuments documents={documents} onOpen={onOpen} />
      </div>
    </div>
  );
}
