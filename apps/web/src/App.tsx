import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ChevronDown,
  FileText,
  House,
  LockKeyhole,
  Moon,
  Plus,
  Search,
  Sun,
  Upload,
  UserRound,
  Users,
} from 'lucide-react';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { ResourceState } from './components/ui/resource-state';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from './components/ui/dialog';
import { useTheme } from './hooks/use-theme';
import { MedicalDocumentArt } from './components/overview/MedicalDocumentArt';
import { RecentDocuments } from './components/overview/RecentDocuments';
import type { DocumentOpenRequest } from './features/documents/document-results';
import { PatientPicker, usePatientContext } from './features/patients';
import { DocumentUploadForm, DocumentsPanel } from './features/documents';
import { TrendsPanel } from './features/measurements';
import { MedicationsPanel } from './features/medications';
import { FamilyAccessPanel } from './features/access';
import { captureIncomingLink } from './features/access/incoming-link';
import { DuplicateUploadNotice } from './features/documents/DuplicateUploadNotice';
import './styles.css';
import './overview.css';

const destinations = [
  { id: 'overview', label: 'Overview', short: 'Home', icon: House },
  { id: 'documents', label: 'Documents', short: 'Documents', icon: FileText },
  { id: 'health', label: 'Health', short: 'Health', icon: Activity },
  { id: 'family-access', label: 'Family Access', short: 'Family', icon: Users },
];
// Old #trends / #medications hashes open the matching Health segment.
const healthSegments = [
  { id: 'trends', label: 'Trends' },
  { id: 'medications', label: 'Medications' },
] as const;
type HealthSegment = (typeof healthSegments)[number]['id'];
const currentHash = () => window.location.hash.slice(1).split('?')[0] ?? '';
const readDestination = () => {
  const hash = currentHash();
  if (hash === 'trends' || hash === 'medications') return 'health';
  return destinations.some(({ id }) => id === hash) ? hash : 'overview';
};
const readHealthSegment = (): HealthSegment =>
  currentHash() === 'medications' ? 'medications' : 'trends';
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
const states: Record<
  string,
  { title: string; description: string; note: string }
> = {
  documents: {
    title: 'Your records, in one place',
    description:
      'Select a patient to view their medical documents. Original records will be the starting point for their health history.',
    note: 'Documents are organized for the selected patient.',
  },
  'family-access': {
    title: 'Care starts with the right access',
    description:
      'Select a patient to view their family access information when it becomes available.',
    note: 'Access is specific to each patient.',
  },
};

export default function App() {
  const [destination, setDestination] = useState(readDestination);
  const [healthSegment, setHealthSegment] =
    useState<HealthSegment>(readHealthSegment);
  const [dialog, setDialog] = useState<'patient' | 'upload' | null>(null);
  const [uploadStep, setUploadStep] = useState<'patient' | 'files'>('patient');
  const [listRevision, setListRevision] = useState(0);
  const [searchDraft, setSearchDraft] = useState<{
    patientId: string;
    query: string;
  } | null>(null);
  const [documentSearch, setDocumentSearch] = useState<{
    patientId: string;
    query: string;
  } | null>(null);
  const consumeDocumentSearch = useCallback(() => setDocumentSearch(null), []);
  const [documentOpen, setDocumentOpen] = useState<DocumentOpenRequest | null>(
    null,
  );
  const consumeDocumentOpen = useCallback(() => setDocumentOpen(null), []);
  const openRecentDocument = (selection: DocumentOpenRequest) => {
    if (patientsLoading || selection.patientId !== selectedPatient?.id) return;
    setDocumentSearch(null);
    setSearchDraft(null);
    setDocumentOpen(selection);
    window.location.hash = 'documents';
  };
  const [uploadNotice, setUploadNotice] = useState<{
    patientId: string;
    potentialDuplicate: boolean;
  } | null>(null);
  const {
    patients,
    selectedPatient,
    selectPatient,
    loading: patientsLoading,
  } = usePatientContext();
  // Keep the last known list mounted during background refreshes.
  const [railPatients, setRailPatients] = useState(patients);
  useEffect(() => {
    if (!patientsLoading) setRailPatients(patients);
  }, [patients, patientsLoading]);
  useEffect(() => {
    if (patientsLoading) return;
    if (searchDraft && searchDraft.patientId !== selectedPatient?.id)
      setSearchDraft(null);
    if (documentSearch && documentSearch.patientId !== selectedPatient?.id)
      setDocumentSearch(null);
    if (documentOpen && documentOpen.patientId !== selectedPatient?.id)
      setDocumentOpen(null);
  }, [
    selectedPatient?.id,
    patientsLoading,
    searchDraft,
    documentSearch,
    documentOpen,
  ]);
  useEffect(() => {
    setUploadNotice(null);
  }, [selectedPatient?.id, patientsLoading]);
  const dialogTrigger = useRef<HTMLElement | null>(null);
  const dialogTitle = useRef<HTMLHeadingElement | null>(null);
  const focusUploadAfterSelection = useRef(false);
  useEffect(() => {
    if (dialog !== 'upload') {
      focusUploadAfterSelection.current = false;
      return;
    }
    if (!patientsLoading) {
      setUploadStep(selectedPatient ? 'files' : 'patient');
      if (!selectedPatient) focusUploadAfterSelection.current = false;
    }
    if (
      focusUploadAfterSelection.current &&
      selectedPatient &&
      !patientsLoading
    ) {
      focusUploadAfterSelection.current = false;
      dialogTitle.current?.focus({ preventScroll: true });
    }
  }, [dialog, selectedPatient, patientsLoading]);
  const openDialog = (kind: 'patient' | 'upload') => {
    focusUploadAfterSelection.current = false;
    if (kind === 'upload') setUploadStep(selectedPatient ? 'files' : 'patient');
    if (kind === 'upload') setUploadNotice(null);
    dialogTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setDialog(kind);
  };
  const { theme, toggleTheme } = useTheme();
  useEffect(() => {
    const onHashChange = () => {
      captureIncomingLink();
      const next = readDestination();
      if (next !== 'documents') {
        setDocumentSearch(null);
        setDocumentOpen(null);
      }
      setDestination(next);
      if (currentHash() !== 'health') setHealthSegment(readHealthSegment());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const active = destinations.find(({ id }) => id === destination)!;
  // Health keeps each segment's own page title so deep links stay specific.
  const pageLabel =
    destination === 'health'
      ? healthSegments.find(({ id }) => id === healthSegment)!.label
      : active.label;
  const page = `${destination}:${destination === 'health' ? healthSegment : ''}`;
  const previousPage = useRef(page);
  useEffect(() => {
    document.title = `${pageLabel} | Family Medical Vault`;
    if (previousPage.current !== page) {
      previousPage.current = page;
      document.getElementById('page-title')?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [page, pageLabel]);
  const currentState = states[destination];
  const navLink = (
    { id, label, short, icon: Icon }: (typeof destinations)[number],
    mobile: boolean,
  ) => (
    <a
      key={id}
      href={`#${id}`}
      aria-label={mobile && short !== label ? `${short} (${label})` : label}
      aria-current={destination === id ? 'page' : undefined}
      className="nav-link"
    >
      <Icon aria-hidden="true" size={mobile ? 22 : 19} />
      <span>{mobile ? short : label}</span>
    </a>
  );
  const uploadLabel = (
    <>
      <Upload size={18} aria-hidden="true" />
      <span>Upload</span>
    </>
  );
  return (
    <div
      className={`app-shell${destination === 'overview' ? ' overview-screen' : ''}`}
    >
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to main content
      </a>
      <aside className="desktop-rail" aria-label="Application sidebar">
        <div className="brand-mark">
          <a className="brand-word" href="#overview">
            Medical <em>Vault</em>
          </a>
          <span className="brand-sub">Family records</span>
        </div>
        <nav aria-label="Main navigation">
          {destinations.map((item) => navLink(item, false))}
        </nav>
        {railPatients.length > 0 && (
          <div className="rail-people">
            <p id="rail-people-title">Viewing records of</p>
            <ul aria-labelledby="rail-people-title">
              {railPatients.map((patient) => (
                <li key={patient.id}>
                  <button
                    type="button"
                    className="rail-person"
                    aria-pressed={selectedPatient?.id === patient.id}
                    disabled={patientsLoading}
                    onClick={() => selectPatient(patient.id)}
                  >
                    <span className="person-initials" aria-hidden="true">
                      {initials(patient.displayName)}
                    </span>
                    <span className="rail-person__name">
                      {patient.displayName}
                    </span>
                    <span className="rail-person__role">
                      {patient.relationship === 'self' ? 'You' : 'Shared'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="rail-footer">
          <a className="nav-link" href="#account">
            <UserRound aria-hidden="true" size={19} />
            <span>Account</span>
          </a>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <Button
            className="patient-switcher"
            variant="ghost"
            onClick={() => openDialog('patient')}
            aria-label={`Select patient: ${selectedPatient?.displayName ?? 'No patient selected'}`}
          >
            <span
              className="patient-avatar"
              aria-hidden="true"
              data-initials={
                selectedPatient
                  ? initials(selectedPatient.displayName)
                  : undefined
              }
            >
              {!selectedPatient && <Users size={18} />}
            </span>
            <span className="patient-copy">
              <span className="control-label">Select patient</span>{' '}
              <span className="patient-name">
                {selectedPatient?.displayName ?? 'No patient selected'}
              </span>
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </Button>
          <div className="header-actions">
            <Button
              asChild
              variant="ghost"
              size="icon"
              className="header-account"
              aria-label="Account"
            >
              <a href="#account">
                <UserRound aria-hidden="true" size={20} />
              </a>
            </Button>
            <Button
              variant="ghost"
              className="icon-button"
              onClick={toggleTheme}
              aria-label={
                theme === 'light'
                  ? 'Switch to dark theme'
                  : 'Switch to light theme'
              }
            >
              {theme === 'light' ? <Moon size={20} /> : <Sun size={20} />}
            </Button>
            <Button
              className="upload-button"
              onClick={() => openDialog('upload')}
            >
              {uploadLabel}
            </Button>
          </div>
        </header>
        {destination !== 'documents' && destination !== 'health' && (
          <div className="search-strip">
            <form
              className="search-field overview-search"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  !selectedPatient ||
                  patientsLoading ||
                  searchDraft?.patientId !== selectedPatient.id ||
                  !searchDraft.query.trim()
                )
                  return;
                setDocumentSearch({
                  patientId: selectedPatient.id,
                  query: searchDraft.query.trim(),
                });
                setDocumentOpen(null);
                setSearchDraft(null);
                window.location.hash = 'documents';
              }}
            >
              <Search size={18} aria-hidden="true" />
              <Input
                aria-label="Search documents"
                aria-describedby="search-help"
                placeholder="Search documents"
                type="search"
                maxLength={200}
                autoComplete="off"
                spellCheck={false}
                value={
                  searchDraft?.patientId === selectedPatient?.id
                    ? (searchDraft?.query ?? '')
                    : ''
                }
                onChange={(event) => {
                  if (selectedPatient && !patientsLoading)
                    setSearchDraft({
                      patientId: selectedPatient.id,
                      query: event.target.value,
                    });
                }}
                disabled={!selectedPatient || patientsLoading}
              />
              <Button
                type="submit"
                variant="ghost"
                className="overview-search-submit"
                aria-label="Search selected patient documents"
                disabled={
                  !selectedPatient ||
                  patientsLoading ||
                  searchDraft?.patientId !== selectedPatient.id ||
                  !searchDraft.query.trim()
                }
              >
                <ArrowRight size={18} aria-hidden="true" />
              </Button>
            </form>
            <p id="search-help">
              {selectedPatient
                ? 'Search this patient’s document names and saved text.'
                : 'Select a patient to search their documents.'}
            </p>
          </div>
        )}
        <main id="main-content" tabIndex={-1}>
          <div className="page-heading">
            <h1 id="page-title" tabIndex={-1}>
              {pageLabel}
            </h1>
            {destination === 'health' && (
              <nav className="segment-nav" aria-label="Health sections">
                {healthSegments.map(({ id, label }) => (
                  <a
                    key={id}
                    href={`#${id}`}
                    aria-current={healthSegment === id ? 'true' : undefined}
                  >
                    {label}
                  </a>
                ))}
              </nav>
            )}
          </div>
          {uploadNotice &&
            uploadNotice.patientId === selectedPatient?.id &&
            !patientsLoading && (
              <div className="mb-5 grid gap-2">
                <p role="status" className="inline-note" data-tone="success">
                  Documents stored successfully.
                </p>
                {uploadNotice.potentialDuplicate && <DuplicateUploadNotice />}
              </div>
            )}
          {destination === 'overview' ? (
            <>
              <section
                className="welcome-panel"
                aria-labelledby="welcome-title"
              >
                <div className="welcome-copy">
                  <span className="section-kicker">Patient records</span>
                  <h2 id="welcome-title">
                    {selectedPatient
                      ? `Records for ${selectedPatient.displayName}`
                      : 'Choose a patient to get started.'}
                  </h2>
                  {selectedPatient ? (
                    <p>View the documents available for this patient.</p>
                  ) : (
                    <p>
                      Select a patient to bring their medical documents, health
                      trends and medication information into view.
                    </p>
                  )}
                  {selectedPatient ? (
                    <Button className="overview-cta" asChild>
                      <a href="#documents">
                        View documents{' '}
                        <ArrowRight size={18} aria-hidden="true" />
                      </a>
                    </Button>
                  ) : (
                    <Button
                      className="overview-cta"
                      onClick={() => openDialog('patient')}
                    >
                      Select patient
                      <ArrowRight size={18} aria-hidden="true" />
                    </Button>
                  )}
                </div>
                <div className="overview-art" aria-hidden="true">
                  <MedicalDocumentArt />
                </div>
              </section>
              {selectedPatient || patientsLoading ? (
                <RecentDocuments
                  refreshRevision={listRevision}
                  onOpen={openRecentDocument}
                />
              ) : (
                <section
                  className="records-section"
                  aria-labelledby="records-title"
                >
                  <div className="section-heading">
                    <div>
                      <h2 id="records-title">Medical documents</h2>
                      <p>The foundation of a connected health history.</p>
                    </div>
                    <a href="#documents" className="text-link">
                      View documents
                      <ArrowRight size={16} aria-hidden="true" />
                    </a>
                  </div>
                  <div className="overview-record-icon" aria-hidden="true">
                    <FileText size={28} />
                  </div>
                </section>
              )}
              <div className="context-note">
                <LockKeyhole size={18} aria-hidden="true" />
                <p>
                  {selectedPatient
                    ? 'Documents are shown for the selected patient.'
                    : 'A separate view for every patient. Select a patient before viewing or adding medical records.'}
                </p>
              </div>
            </>
          ) : destination === 'family-access' ? (
            <FamilyAccessPanel />
          ) : destination === 'documents' &&
            (selectedPatient || patientsLoading) ? (
            <DocumentsPanel
              initialSearch={documentSearch}
              onInitialSearchConsumed={consumeDocumentSearch}
              initialDocument={documentOpen}
              onInitialDocumentConsumed={consumeDocumentOpen}
              refreshRevision={listRevision}
              onRequestUpload={() => openDialog('upload')}
            />
          ) : destination === 'health' && healthSegment === 'trends' ? (
            <TrendsPanel onRequestPatient={() => openDialog('patient')} />
          ) : destination === 'health' ? (
            <MedicationsPanel onRequestPatient={() => openDialog('patient')} />
          ) : currentState ? (
            <ResourceState
              state="empty"
              title={currentState.title}
              description={
                selectedPatient
                  ? `${pageLabel} information is not available yet.`
                  : currentState.description
              }
              icon={<active.icon size={28} aria-hidden="true" />}
              {...(!selectedPatient
                ? {
                    actionLabel: 'Select patient',
                    onAction: () => openDialog('patient'),
                  }
                : {})}
              footnote={
                <>
                  <LockKeyhole size={16} aria-hidden="true" />
                  <span>{currentState.note}</span>
                </>
              }
            />
          ) : null}
          <footer className="page-footer">Family Medical Vault</footer>
        </main>
      </div>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {destinations.slice(0, 2).map((item) => navLink(item, true))}
        <button
          type="button"
          className="mobile-add"
          onClick={() => openDialog('upload')}
        >
          <span className="mobile-add__icon" aria-hidden="true">
            <Plus size={18} />
          </span>
          <span>Upload</span>
        </button>
        {destinations.slice(2).map((item) => navLink(item, true))}
      </nav>
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            dialogTrigger.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle ref={dialogTitle} tabIndex={-1}>
              {dialog === 'upload'
                ? selectedPatient || (patientsLoading && uploadStep === 'files')
                  ? 'Upload documents'
                  : 'Select a patient first'
                : 'Select patient'}
            </DialogTitle>
            <DialogDescription>
              {dialog === 'upload'
                ? selectedPatient || (patientsLoading && uploadStep === 'files')
                  ? 'Choose documents for the selected patient.'
                  : 'Medical documents must belong to a patient. Select a patient before uploading.'
                : 'Choose a patient profile available to your account.'}
            </DialogDescription>
          </DialogHeader>
          {dialog === 'patient' ? (
            <PatientPicker onSelected={() => setDialog(null)} />
          ) : dialog === 'upload' &&
            (selectedPatient || (patientsLoading && uploadStep === 'files')) ? (
            <DocumentUploadForm
              onComplete={(allStored, completion) => {
                if (
                  !selectedPatient ||
                  patientsLoading ||
                  completion.patientId !== selectedPatient.id
                )
                  return;
                setListRevision((revision) => revision + 1);
                if (allStored) {
                  setDialog(null);
                  setUploadNotice(completion);
                }
              }}
            />
          ) : (
            <PatientPicker
              onSelected={() => {
                setUploadStep('files');
                focusUploadAfterSelection.current = true;
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
