import { OwnerSharingDialog } from '../sharing/OwnerSharingDialog';
import { OriginalExportDialog } from './OriginalExportDialog';
import { ProcessingConsentDialog } from './ProcessingConsentDialog';
import { RelatedDocumentsDialog } from './RelatedDocumentsDialog';
import type { ProcessingConsentSource } from './ProcessingConsentDialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronRight,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  UploadCloud,
  UserRound,
} from 'lucide-react';
import { documentActions } from './document-actions';
import type { DocumentActionId } from './document-actions';
import './upload.css';
import { DocumentTextDialog } from './DocumentTextDialog';
import { SavedExtractionDialog } from './SavedExtractionDialog';
import type { SavedTextSource } from './SavedExtractionDialog';
import type { DocumentTextSource } from './DocumentTextDialog';
import { DuplicateUploadNotice } from './DuplicateUploadNotice';
import { isDocumentsResult as documents } from './document-results';
import type { DocumentOpenRequest } from './document-results';
import {
  DocumentsViewSwitcher,
  DocumentTrashConfirmation,
  TrashDocumentRow,
} from './DocumentTrashPresentation';
import {
  DocumentBrowserControls,
  DocumentTitleEditor,
  emptyFilters,
} from './DocumentBrowserControls';
import type { BrowseFilters } from './DocumentBrowserControls';
import { DocumentSearchNotice } from './DocumentSearchNotice';
import { DocumentStatusBadge } from './DocumentStatusBadge';
import {
  DocumentDetailsDialog,
  DocumentDetailsSummary,
} from './DocumentDetails';
import { formatDay, roleLabels, typeLabels } from './documentDetailsLabels';
import {
  effectiveDay,
  sortByEffectiveDay,
  documentFilterError,
  matchesDocumentFilters,
  matchesDocumentTitle,
  useDocumentSearch,
} from './useDocumentSearch';
import { documentMimeTypes, maximumDocumentBytes } from '@fmv/contracts';
import type {
  AuthBootstrap,
  DocumentCategory,
  DocumentMimeType,
  DocumentsResult,
  DocumentSummary,
  UploadResult,
  TrashDocumentsResult,
} from '@fmv/contracts';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import { usePatientContext } from '../patients';

const base = (id: string) => `/api/patients/${encodeURIComponent(id)}`;
class RequestError extends Error {
  constructor(readonly status: number) {
    super('Request failed');
  }
}
async function request(path: string, init: RequestInit = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
  });
  if (!response.ok) throw new RequestError(response.status);
  return response;
}
function message(error: unknown) {
  return error instanceof RequestError && [401, 403, 404].includes(error.status)
    ? 'This action is unavailable for your current access.'
    : 'The request could not be completed. Please try again.';
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
function trashDocuments(
  value: unknown,
  patientId: string,
): value is TrashDocumentsResult {
  return (
    object(value) &&
    Array.isArray(value.documents) &&
    documents({ documents: value.documents, storageReady: false }, patientId) &&
    value.documents.every(
      (d: unknown) =>
        object(d) &&
        typeof d.deletedAt === 'string' &&
        !Number.isNaN(Date.parse(d.deletedAt)) &&
        typeof d.restoreUntil === 'string' &&
        !Number.isNaN(Date.parse(d.restoreUntil)) &&
        typeof d.canRestore === 'boolean' &&
        d.canView === false &&
        d.canExport === false &&
        d.canEdit === false,
    )
  );
}
function uploadResult(value: unknown): value is UploadResult {
  return (
    object(value) &&
    typeof value.uploadId === 'string' &&
    !!value.uploadId &&
    typeof value.documentId === 'string' &&
    !!value.documentId &&
    (value.state === 'pending' ||
      value.state === 'ready' ||
      value.state === 'failed') &&
    (value.potentialDuplicate === undefined ||
      typeof value.potentialDuplicate === 'boolean')
  );
}

function usePhoneLayout() {
  const query = '(max-width: 1023px)';
  const [phone, setPhone] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setPhone(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return phone;
}

const actionLabels: Record<DocumentActionId, string> = {
  preview: 'Preview',
  download: 'Download',
  extract: 'Extract text',
  ocr: 'Recognize text (OCR)',
  saved: 'Saved text',
  related: 'Possible related documents',
  consent: 'Processing consent',
  details: 'Edit details',
  edit: 'Edit title',
  trash: 'Move to Trash',
};

const monthKey = (day: string) => day.slice(0, 7);

export function DocumentsPanel({
  onRequestUpload,
  refreshRevision = 0,
  initialSearch,
  onInitialSearchConsumed,
  initialDocument,
  onInitialDocumentConsumed,
}: {
  onRequestUpload?: () => void;
  refreshRevision?: number;
  initialSearch?: { patientId: string; query: string } | null;
  onInitialSearchConsumed?: () => void;
  initialDocument?: DocumentOpenRequest | null;
  onInitialDocumentConsumed?: () => void;
}) {
  const { selectedPatient, loading: patientsLoading } = usePatientContext();
  const retainedPatient = useRef(selectedPatient);
  if (selectedPatient) retainedPatient.current = selectedPatient;
  const displayPatient =
    selectedPatient ?? (patientsLoading ? retainedPatient.current : null);
  const patientId = selectedPatient?.id ?? null;
  const [view, setView] = useState<'active' | 'trash'>('active');
  const [exportOpen, setExportOpen] = useState(false);
  const [sharingOpen, setSharingOpen] = useState(false);
  const sharingTrigger = useRef<HTMLButtonElement | null>(null);
  const exportTrigger = useRef<HTMLButtonElement | null>(null);
  const [list, setList] = useState<
    | (
        | { id: string; view: 'active'; value: DocumentsResult }
        | { id: string; view: 'trash'; value: TrashDocumentsResult }
      )
    | null
  >(null);
  const [lifecycle, setLifecycle] = useState<{
    patientId: string;
    documentId: string;
    title: string;
    action: 'trash' | 'restore';
    restoreUntil?: string;
  } | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleError, setLifecycleError] = useState('');
  const lifecycleAction = useRef<AbortController | null>(null);
  const lifecycleInProgress = useRef(false);
  const lifecycleTrigger = useRef<HTMLElement | null>(null);
  const lifecycleRestoreFocus = useRef(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [searchRevision, setSearchRevision] = useState(0);
  const refreshTextSearch = useCallback(
    () => setSearchRevision((n) => n + 1),
    [],
  );
  const [preview, setPreview] = useState<{
    id: string;
    title: string;
    documentId: string;
    url: string;
    mime: string;
  } | null>(null);
  const [extraction, setExtraction] = useState<
    DocumentTextSource | SavedTextSource | null
  >(null);
  const [consent, setConsent] = useState<ProcessingConsentSource | null>(null);
  const [related, setRelated] = useState<ProcessingConsentSource | null>(null);
  const relatedTrigger = useRef<HTMLButtonElement | null>(null);
  const relatedRestoreFocus = useRef(false);
  const consentTrigger = useRef<HTMLButtonElement | null>(null);
  const consentRestoreFocus = useRef(false);
  const extractionTrigger = useRef<HTMLButtonElement | null>(null);
  const extractionRestoreFocus = useRef(false);
  const [actionError, setActionError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const actionDocument = useRef<string | null>(null);
  const sheetAction = useRef<DocumentActionId | null>(null);
  const fallbackFocus = () => {
    const row = actionDocument.current
      ? rowButtons.current.get(actionDocument.current)
      : undefined;
    if (row?.isConnected && !row.disabled) return row;
    return (
      panel.current?.querySelector<HTMLButtonElement>(
        '[aria-label="Document views"] button[aria-pressed="true"]',
      ) ?? panel.current
    );
  };
  const phone = usePhoneLayout();
  const [filters, setFilters] = useState<BrowseFilters>(emptyFilters);
  const [editing, setEditing] = useState<{
    patientId: string;
    documentId: string;
    title: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [detailsFor, setDetailsFor] = useState<{
    patientId: string;
    documentId: string;
  } | null>(null);
  const detailsTrigger = useRef<HTMLButtonElement | null>(null);
  const [editError, setEditError] = useState('');
  const [notice, setNotice] = useState('');
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const previewTrigger = useRef<HTMLElement | null>(null);
  const previewRestoreFocus = useRef(false);
  const panel = useRef<HTMLElement | null>(null);
  const detailsPanel = useRef<HTMLElement | null>(null);
  const focusDetails = useRef(false);
  const restoreAfterReload = useRef(false);
  const editAction = useRef<AbortController | null>(null);
  const editingBusy = useRef(false);
  const listPatient = useRef(patientId);
  const consumedSearch = useRef<typeof initialSearch>(null);
  const consumedDocument = useRef<typeof initialDocument>(null);
  const documentHandoff = useRef({
    selection: initialDocument,
    consume: onInitialDocumentConsumed,
  });
  documentHandoff.current = {
    selection: initialDocument,
    consume: onInitialDocumentConsumed,
  };
  const successfulList = useRef<DocumentsResult | null>(null);
  const active = useRef(patientId);
  active.current = patientId;
  const action = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!relatedRestoreFocus.current || busy || patientsLoading) return;
    relatedRestoreFocus.current = false;
    (relatedTrigger.current?.isConnected && !relatedTrigger.current.disabled
      ? relatedTrigger.current
      : panel.current
    )?.focus();
  }, [list, busy, patientsLoading]);
  useEffect(() => {
    if (!consentRestoreFocus.current || busy || patientsLoading) return;
    consentRestoreFocus.current = false;
    (consentTrigger.current?.isConnected && !consentTrigger.current.disabled
      ? consentTrigger.current
      : panel.current
    )?.focus();
  }, [list, busy, patientsLoading]);
  useEffect(() => {
    if (!extractionRestoreFocus.current || busy || patientsLoading) return;
    extractionRestoreFocus.current = false;
    (extractionTrigger.current?.isConnected &&
    !extractionTrigger.current.disabled
      ? extractionTrigger.current
      : fallbackFocus()
    )?.focus();
  }, [list, busy, patientsLoading]);
  useEffect(() => {
    if (!previewRestoreFocus.current || busy || patientsLoading) return;
    previewRestoreFocus.current = false;
    (previewTrigger.current?.isConnected &&
    !(
      previewTrigger.current instanceof HTMLButtonElement &&
      previewTrigger.current.disabled
    )
      ? previewTrigger.current
      : fallbackFocus()
    )?.focus();
  }, [list, busy, patientsLoading]);
  useEffect(() => {
    if (!list || busy || patientsLoading || !restoreAfterReload.current) return;
    restoreAfterReload.current = false;
    (editTrigger.current?.isConnected
      ? editTrigger.current
      : (panel.current?.querySelector<HTMLInputElement>(
          'input[type="search"]',
        ) ?? panel.current)
    )?.focus();
  }, [list, busy, patientsLoading]);
  useEffect(() => {
    if (!lifecycleRestoreFocus.current || busy || patientsLoading) return;
    lifecycleRestoreFocus.current = false;
    (lifecycleTrigger.current?.isConnected &&
    !(
      lifecycleTrigger.current instanceof HTMLButtonElement &&
      lifecycleTrigger.current.disabled
    )
      ? lifecycleTrigger.current
      : fallbackFocus()
    )?.focus();
  }, [list, busy, patientsLoading]);
  useEffect(() => {
    successfulList.current = null;
    lifecycleAction.current?.abort();
    lifecycleInProgress.current = false;
    setLifecycleBusy(false);
    action.current?.abort();
    editAction.current?.abort();
    editingBusy.current = false;
    setSaving(false);
    if (!patientId && patientsLoading) {
      setBusy(true);
      return;
    }
    if (listPatient.current !== patientId) {
      setExportOpen(false);
      setSharingOpen(false);
      setList(null);
      setEditing(null);
      setDetailsFor(null);
      setLifecycle(null);
      setPreview(null);
      setExtraction(null);
      setConsent(null);
      setRelated(null);
      setFilters(emptyFilters);
      setNotice('');
      listPatient.current = patientId;
    }
    setError('');
    setActionError('');
    if (!patientId) return;
    const controller = new AbortController();
    setBusy(true);
    void request(
      `${base(patientId)}/${view === 'active' ? 'documents' : 'trash'}`,
      { signal: controller.signal },
    )
      .then((r) => r.json() as Promise<unknown>)
      .then((result) => {
        if (
          view === 'active'
            ? !documents(result, patientId)
            : !trashDocuments(result, patientId)
        )
          throw new Error();
        if (!controller.signal.aborted && active.current === patientId) {
          if (view === 'active' && documents(result, patientId)) {
            successfulList.current = result;
            setList({ id: patientId, view: 'active', value: result });
            setPreview((previous) =>
              previous &&
              result.documents.some(
                (d) => d.id === previous.documentId && d.canView,
              )
                ? previous
                : null,
            );
            setExtraction((previous) =>
              previous &&
              result.documents.some(
                (d) =>
                  d.id === previous.documentId &&
                  d.canView &&
                  (d.mimeType === 'application/pdf' ||
                    d.mimeType.startsWith('image/')),
              )
                ? previous
                : null,
            );
            setRelated((previous) =>
              previous &&
              result.documents.some(
                (d) => d.id === previous.documentId && d.canView,
              )
                ? previous
                : null,
            );
            setConsent((previous) =>
              previous &&
              result.documents.some(
                (d) =>
                  d.id === previous.documentId &&
                  d.canView &&
                  d.canManageConsent === true,
              )
                ? previous
                : null,
            );
            setEditing((previous) =>
              previous &&
              result.documents.some(
                (d) => d.id === previous.documentId && d.canEdit,
              )
                ? previous
                : null,
            );
            setLifecycle((previous) =>
              previous &&
              previous.action === 'trash' &&
              result.documents.some(
                (d) => d.id === previous.documentId && d.canEdit,
              )
                ? previous
                : null,
            );
          } else if (view === 'trash' && trashDocuments(result, patientId)) {
            setList({ id: patientId, view: 'trash', value: result });
            setPreview(null);
            setExtraction(null);
            setConsent(null);
            setRelated(null);
            setEditing(null);
            setLifecycle((previous) =>
              previous &&
              previous.action === 'restore' &&
              result.documents.some(
                (d) => d.id === previous.documentId && d.canRestore,
              )
                ? previous
                : null,
            );
          }
        }
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted && active.current === patientId) {
          if (e instanceof RequestError && [401, 403, 404].includes(e.status)) {
            const pending = documentHandoff.current;
            if (pending.selection?.patientId === patientId) {
              consumedDocument.current = pending.selection;
              pending.consume?.();
            }
          }
          setError(message(e));
          setList(null);
          setPreview(null);
          setExtraction(null);
          setConsent(null);
          setRelated(null);
          setEditing(null);
          setLifecycle(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && active.current === patientId)
          setBusy(false);
      });
    return () => {
      controller.abort();
      action.current?.abort();
      editAction.current?.abort();
      lifecycleAction.current?.abort();
    };
  }, [patientId, patientsLoading, version, refreshRevision, view]);
  useEffect(() => {
    if (
      patientsLoading ||
      !patientId ||
      !initialSearch ||
      initialSearch.patientId !== patientId ||
      consumedSearch.current === initialSearch
    )
      return;
    consumedSearch.current = initialSearch;
    setFilters((previous) => ({
      ...previous,
      query: initialSearch.query.slice(0, 200),
    }));
    onInitialSearchConsumed?.();
  }, [initialSearch, onInitialSearchConsumed, patientId, patientsLoading]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  const denyExtraction = useCallback(() => {
    setExtraction(null);
    setRelated(null);
    setPreview(null);
    setList(null);
    setDetailsFor(null);
    setError('Document access is no longer available. Refresh and try again.');
  }, []);
  const read = useCallback(
    async (document: DocumentSummary, download: boolean) => {
      if (!patientId) return;
      if (!download)
        previewTrigger.current =
          window.document.activeElement instanceof HTMLElement
            ? window.document.activeElement
            : null;
      action.current?.abort();
      const controller = new AbortController();
      action.current = controller;
      setActionError('');
      try {
        const response = await request(
          `${base(patientId)}/documents/${encodeURIComponent(document.id)}/${download ? 'download' : 'preview'}`,
          { signal: controller.signal },
        );
        const blob = await response.blob();
        if (controller.signal.aborted || active.current !== patientId) return;
        const safeBlob = new Blob([blob], { type: document.mimeType });
        const url = URL.createObjectURL(safeBlob);
        if (download) {
          const link = window.document.createElement('a');
          link.href = url;
          link.download = document.title;
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 0);
        } else
          setPreview({
            id: patientId,
            title: document.title,
            documentId: document.id,
            url,
            mime: document.mimeType,
          });
      } catch (e) {
        if (!controller.signal.aborted && active.current === patientId) {
          if (e instanceof RequestError && [401, 403, 404].includes(e.status)) {
            setList(null);
            setPreview(null);
            setExtraction(null);
            setError(message(e));
          } else setActionError(message(e));
        }
      }
    },
    [patientId],
  );
  async function rename() {
    if (
      !editing ||
      !patientId ||
      busy ||
      patientsLoading ||
      editingBusy.current ||
      editing.patientId !== patientId
    )
      return;
    const title = editing.title.trim();
    if (
      !title ||
      title.length > 200 ||
      Array.from(editing.title).some((character) => {
        const code = character.charCodeAt(0);
        return code < 32 || (code >= 127 && code <= 159);
      })
    ) {
      setEditError(
        'Enter a title of 1–200 characters without control characters.',
      );
      return;
    }
    const controller = new AbortController();
    editAction.current?.abort();
    editAction.current = controller;
    editingBusy.current = true;
    setSaving(true);
    setEditError('');
    try {
      const boot: unknown = await request('/api/auth/bootstrap', {
        signal: controller.signal,
      }).then((r) => r.json());
      if (
        !object(boot) ||
        boot.enabled !== true ||
        typeof boot.csrf !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(boot.csrf)
      )
        throw new Error();
      if (controller.signal.aborted || active.current !== patientId) return;
      const result: unknown = await request(
        `${base(patientId)}/documents/${encodeURIComponent(editing.documentId)}/title`,
        {
          method: 'PATCH',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': boot.csrf,
          },
          body: JSON.stringify({ title }),
        },
      ).then((r) => r.json());
      if (!object(result) || result.saved !== true) throw new Error();
      if (controller.signal.aborted || active.current !== patientId) return;
      setEditing(null);
      setNotice('Document title updated.');
      restoreAfterReload.current = true;
      setVersion((n) => n + 1);
    } catch (e) {
      if (!controller.signal.aborted && active.current === patientId) {
        if (e instanceof RequestError && [401, 403, 404].includes(e.status)) {
          setEditing(null);
          setList(null);
          setError(message(e));
        } else setEditError(message(e));
      }
    } finally {
      if (!controller.signal.aborted && active.current === patientId) {
        setSaving(false);
        editingBusy.current = false;
      }
    }
  }
  async function changeTrash() {
    if (
      !lifecycle ||
      !patientId ||
      busy ||
      patientsLoading ||
      lifecycleInProgress.current ||
      lifecycle.patientId !== patientId
    )
      return;
    const selected = lifecycle;
    const abort = new AbortController();
    lifecycleAction.current?.abort();
    lifecycleAction.current = abort;
    lifecycleInProgress.current = true;
    setLifecycleBusy(true);
    setLifecycleError('');
    let timedOut = false;
    const deadline = window.setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, 30_000);
    try {
      const boot: unknown = await request('/api/auth/bootstrap', {
        signal: abort.signal,
      }).then((r) => r.json());
      if (
        !object(boot) ||
        boot.enabled !== true ||
        typeof boot.csrf !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(boot.csrf)
      )
        throw new Error();
      if (abort.signal.aborted || active.current !== patientId) return;
      const result: unknown = await request(
        `${base(patientId)}/documents/${encodeURIComponent(selected.documentId)}/${selected.action}`,
        {
          method: 'POST',
          signal: abort.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': boot.csrf,
          },
          body: '{}',
        },
      ).then((r) => r.json());
      if (!object(result) || result.saved !== true) throw new Error();
      if (abort.signal.aborted || active.current !== patientId) return;
      setPreview(null);
      setExtraction(null);
      setLifecycle(null);
      setNotice(
        selected.action === 'trash'
          ? 'Document moved to Trash.'
          : 'Document restored.',
      );
      lifecycleRestoreFocus.current = true;
      setVersion((n) => n + 1);
    } catch (e) {
      if (
        active.current === patientId &&
        lifecycleAction.current === abort &&
        (!abort.signal.aborted || timedOut)
      ) {
        if (timedOut)
          setLifecycleError(
            'The result could not be confirmed. Refresh documents or retry safely.',
          );
        else if (
          e instanceof RequestError &&
          [401, 403, 404].includes(e.status)
        ) {
          setList(null);
          setPreview(null);
          setExtraction(null);
          setLifecycle(null);
          setError(message(e));
        } else if (e instanceof RequestError && e.status === 409) {
          setLifecycle(null);
          setNotice('Recovery is no longer available.');
          lifecycleRestoreFocus.current = true;
          setVersion((n) => n + 1);
        } else setLifecycleError(message(e));
      }
    } finally {
      window.clearTimeout(deadline);
      if (active.current === patientId && lifecycleAction.current === abort) {
        setLifecycleBusy(false);
        lifecycleInProgress.current = false;
      }
    }
  }
  const current =
    list &&
    list.id === displayPatient?.id &&
    list.view === 'active' &&
    view === 'active'
      ? list.value
      : null;
  const trash =
    list &&
    list.id === displayPatient?.id &&
    list.view === 'trash' &&
    view === 'trash'
      ? list.value
      : null;
  const filterError = documentFilterError(filters);
  const search = useDocumentSearch({
    patientId,
    documents: current?.documents ?? null,
    filters,
    suspended: busy || patientsLoading || view !== 'active',
    revision: `${version}:${refreshRevision}:${searchRevision}`,
    onDenied: denyExtraction,
  });
  const filteredDocs = filterError
    ? []
    : sortByEffectiveDay(current?.documents ?? []).filter(
        (doc) =>
          matchesDocumentFilters(doc, filters) &&
          (matchesDocumentTitle(doc, filters.query) ||
            (doc.canView && search.documentIds.has(doc.id))),
      );
  const filtered = filteredDocs;
  const selectedDoc =
    filtered.find((doc) => doc.id === selectedId) ?? filtered[0] ?? null;
  const sheetDoc = phone
    ? (filtered.find((doc) => doc.id === sheetId) ?? null)
    : null;
  useEffect(() => {
    if (sheetId && !sheetDoc) setSheetId(null);
  }, [sheetId, sheetDoc]);
  const detailsDoc =
    detailsFor && current && detailsFor.patientId === displayPatient?.id
      ? (current.documents.find(
          (doc) =>
            doc.id === detailsFor.documentId && doc.canView && doc.canEdit,
        ) ?? null)
      : null;
  useEffect(() => {
    if (detailsFor && current && !busy && !detailsDoc) setDetailsFor(null);
  }, [detailsFor, current, busy, detailsDoc]);
  useEffect(() => {
    if (
      !initialDocument ||
      consumedDocument.current === initialDocument ||
      initialDocument.patientId !== patientId ||
      busy ||
      patientsLoading ||
      !current ||
      current !== successfulList.current
    )
      return;
    if (
      filters.query ||
      filters.category ||
      filters.type ||
      filters.from ||
      filters.to
    ) {
      setFilters(emptyFilters);
      return;
    }
    consumedDocument.current = initialDocument;
    const target = current.documents.find(
      (row) => row.id === initialDocument.documentId,
    );
    const row = panel.current?.querySelector<HTMLElement>(
      `[data-document-id="${CSS.escape(initialDocument.documentId)}"]`,
    );
    onInitialDocumentConsumed?.();
    if (
      !target ||
      (initialDocument.intent === 'preview'
        ? !target.canView
        : !target.canView && !target.canExport) ||
      !row
    ) {
      setActionError(
        'This document is no longer available for your current access.',
      );
      return;
    }
    setSelectedId(target.id);
    row.focus({ preventScroll: false });
    if (initialDocument.intent === 'preview' && target.canView)
      void read(target, false);
  }, [
    initialDocument,
    patientId,
    busy,
    patientsLoading,
    current,
    filters,
    onInitialDocumentConsumed,
    read,
  ]);
  if (!displayPatient) return <p>Select a patient to view documents.</p>;
  const runAction = (
    doc: DocumentSummary,
    id: DocumentActionId,
    trigger: HTMLButtonElement | null,
  ) => {
    if (busy || patientsLoading) return;
    if (!patientId) return;
    actionDocument.current = doc.id;
    const source = { patientId, documentId: doc.id, title: doc.title };
    const shared = {
      patientId: displayPatient.id,
      documentId: doc.id,
      title: doc.title,
      patientName: displayPatient.displayName,
    };
    if (id === 'preview' || id === 'download') {
      if (window.document.activeElement !== trigger) trigger?.focus();
      void read(doc, id === 'download');
    } else if (id === 'extract' || id === 'ocr' || id === 'saved') {
      extractionTrigger.current = trigger;
      setExtraction(
        id === 'extract'
          ? { kind: 'pdf', ...source, bytes: doc.bytes }
          : id === 'ocr'
            ? { kind: 'ocr', ...source, bytes: doc.bytes, mime: doc.mimeType }
            : {
                kind: 'saved',
                ...source,
                bytes: doc.bytes,
                mime: doc.mimeType,
                patientName: displayPatient.displayName,
              },
      );
    } else if (id === 'related') {
      relatedTrigger.current = trigger;
      setRelated(shared);
    } else if (id === 'consent') {
      consentTrigger.current = trigger;
      setConsent(shared);
    } else if (id === 'details') {
      detailsTrigger.current = trigger;
      setNotice('');
      setDetailsFor({ patientId, documentId: doc.id });
    } else if (id === 'edit') {
      editTrigger.current = trigger;
      setNotice('');
      setEditError('');
      setEditing(source);
    } else {
      lifecycleTrigger.current = trigger;
      setNotice('');
      setLifecycleError('');
      setLifecycle({ ...source, action: 'trash' });
    }
  };
  const actionButtons = (doc: DocumentSummary, inSheet: boolean) => {
    const ids = documentActions(doc);
    const primary = ids.filter((id) => id === 'preview' || id === 'download');
    const secondary = ids.filter(
      (id) => id !== 'preview' && id !== 'download' && id !== 'trash',
    );
    const button = (id: DocumentActionId, className: string) => (
      <Button
        key={id}
        type="button"
        variant={id === 'preview' ? 'default' : 'ghost'}
        className={className}
        disabled={busy || patientsLoading}
        aria-label={`${actionLabels[id]} ${doc.title}`}
        onClick={(event) => {
          if (!inSheet) return runAction(doc, id, event.currentTarget);
          sheetAction.current = id;
          setSheetId(null);
        }}
      >
        {actionLabels[id]}
      </Button>
    );
    return (
      <>
        {primary.length > 0 && (
          <div className="doc-actions__primary">
            {primary.map((id) =>
              button(
                id,
                id === 'preview' ? 'doc-action--open' : 'doc-action--quiet',
              ),
            )}
          </div>
        )}
        {secondary.length > 0 && (
          <div className="doc-actions__list">
            {secondary.map((id) => button(id, 'doc-action'))}
          </div>
        )}
        {ids.includes('trash') &&
          button('trash', 'doc-action doc-action--danger')}
      </>
    );
  };
  const metaLine = (doc: DocumentSummary) => {
    const details = doc.details;
    return (
      <>
        {details?.type
          ? typeLabels[details.type]
          : (doc.categoryName ?? 'Unclassified')}{' '}
        ·{' '}
        {details?.documentDate
          ? `${roleLabels[details.documentDate.role]} ${formatDay(details.documentDate.date)}`
          : `Uploaded ${new Date(doc.createdAt).toLocaleDateString()}`}
      </>
    );
  };
  const categories = [
    ...new Map(
      (current?.documents ?? []).map((doc) => [
        doc.categoryId,
        { id: doc.categoryId, name: doc.categoryName ?? 'Unclassified' },
      ]),
    ).values(),
  ];
  return (
    <section
      ref={panel}
      tabIndex={-1}
      className="stack"
      aria-label={`Documents for ${displayPatient.displayName}`}
    >
      <div className="page-toolbar">
        <p className="page-toolbar__context">
          <UserRound size={18} aria-hidden="true" />
          Patient: {displayPatient.displayName}
        </p>
        <div className="page-toolbar__actions">
          {view === 'active' && (
            <Button
              variant="outline"
              disabled={
                busy ||
                patientsLoading ||
                !current?.storageReady ||
                !current.documents.some((d) => d.canExport)
              }
              onClick={(event) => {
                exportTrigger.current = event.currentTarget;
                setExportOpen(true);
              }}
            >
              Export originals
            </Button>
          )}
          {view === 'active' && displayPatient.relationship === 'self' && (
            <Button
              variant="outline"
              disabled={busy || patientsLoading}
              onClick={(event) => {
                sharingTrigger.current = event.currentTarget;
                setSharingOpen(true);
              }}
            >
              Share originals
            </Button>
          )}
          {current && onRequestUpload && (
            <Button
              variant="outline"
              disabled={
                !current.storageReady ||
                busy ||
                patientsLoading ||
                !displayPatient.capabilities.some(
                  (capability) => capability.action === 'upload',
                )
              }
              onClick={onRequestUpload}
            >
              <UploadCloud aria-hidden="true" />
              Upload documents
            </Button>
          )}
        </div>
      </div>
      {sharingOpen && displayPatient.relationship === 'self' && (
        <OwnerSharingDialog
          key={displayPatient.id}
          patientId={displayPatient.id}
          patientName={displayPatient.displayName}
          documents={
            list?.id === displayPatient.id && list.view === 'active'
              ? list.value.documents
              : []
          }
          enabled={!busy && !patientsLoading && view === 'active'}
          onClose={() => setSharingOpen(false)}
          onRestoreFocus={() => {
            if (
              sharingTrigger.current?.isConnected &&
              !sharingTrigger.current.disabled
            )
              sharingTrigger.current.focus();
            else panel.current?.focus();
          }}
        />
      )}
      {exportOpen && (
        <OriginalExportDialog
          key={displayPatient.id}
          patientId={displayPatient.id}
          patientName={displayPatient.displayName}
          documents={
            list?.id === displayPatient.id && list.view === 'active'
              ? list.value.documents
              : []
          }
          enabled={!busy && !patientsLoading && view === 'active' && !!current}
          onClose={() => setExportOpen(false)}
          onRestoreFocus={() => {
            if (
              exportTrigger.current?.isConnected &&
              !exportTrigger.current.disabled
            )
              exportTrigger.current.focus();
            else panel.current?.focus();
          }}
        />
      )}
      <DocumentsViewSwitcher
        value={view}
        onChange={(next) => {
          if (next !== view) {
            setLifecycle(null);
            setExportOpen(false);
            setSharingOpen(false);
            setLifecycleError('');
            setEditing(null);
            setPreview(null);
            setExtraction(null);
            setView(next);
          }
        }}
      />
      {notice && (
        <p role="status" className="inline-note">
          {notice}
        </p>
      )}
      {busy && (
        <p role="status" className="status-line">
          Loading documents…
        </p>
      )}
      {error && (
        <div role="alert" className="inline-note" data-tone="error">
          <p>{error}</p>
          <Button onClick={() => setVersion((n) => n + 1)}>Try again</Button>
        </div>
      )}
      {current && (
        <>
          {!current.storageReady && (
            <p className="inline-note" data-tone="warning">
              Document storage is unavailable. Uploads are not available yet.
            </p>
          )}
          <DocumentBrowserControls
            filters={filters}
            onChange={setFilters}
            onReset={() => setFilters(emptyFilters)}
            categories={categories}
            count={filtered.length}
            error={filterError}
          />
          <div className="grid gap-2">
            <DocumentSearchNotice
              status={search.status}
              truncated={search.truncated}
              onRetry={search.retry}
            />
          </div>
          {filtered.length ? (
            <div className="docs-layout">
              <div className="docs-groups">
                {filtered
                  .reduce<
                    { key: string; label: string; docs: DocumentSummary[] }[]
                  >((groups, doc) => {
                    const day = effectiveDay(doc);
                    const key = monthKey(day);
                    const last = groups[groups.length - 1];
                    if (last?.key === key) last.docs.push(doc);
                    else
                      groups.push({
                        key,
                        label: new Date(
                          Number(day.slice(0, 4)),
                          Number(day.slice(5, 7)) - 1,
                          1,
                        ).toLocaleDateString(undefined, {
                          month: 'long',
                          year: 'numeric',
                        }),
                        docs: [doc],
                      });
                    return groups;
                  }, [])
                  .map((group) => (
                    <section key={group.key} className="docs-group">
                      <h2 className="docs-month">{group.label}</h2>
                      <ul className="item-list docs-list">
                        {group.docs.map((doc) => (
                          <li
                            key={doc.id}
                            data-document-id={doc.id}
                            tabIndex={-1}
                            className="docs-item"
                          >
                            <button
                              type="button"
                              className="doc-row"
                              ref={(element) => {
                                if (element)
                                  rowButtons.current.set(doc.id, element);
                                else rowButtons.current.delete(doc.id);
                              }}
                              aria-label={`Open ${doc.title}`}
                              aria-describedby={[
                                `doc-meta-${doc.id}`,
                                doc.canView && doc.status
                                  ? `doc-status-${doc.id}`
                                  : '',
                                doc.canView && search.documentIds.has(doc.id)
                                  ? `doc-badge-${doc.id}`
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              aria-pressed={
                                phone
                                  ? undefined
                                  : (selectedDoc?.id ?? null) === doc.id
                              }
                              aria-haspopup={phone ? 'dialog' : undefined}
                              disabled={patientsLoading}
                              onClick={(event) => {
                                if (phone) {
                                  sheetAction.current = null;
                                  setSelectedId(doc.id);
                                  setSheetId(doc.id);
                                } else if (
                                  event.detail === 0 &&
                                  selectedDoc?.id === doc.id
                                )
                                  detailsPanel.current?.focus();
                                else {
                                  focusDetails.current = event.detail === 0;
                                  setSelectedId(doc.id);
                                }
                              }}
                            >
                              <span className="doc-thumb" aria-hidden="true">
                                <i />
                                <i />
                                <i />
                                <i />
                              </span>
                              <span className="doc-row__body">
                                <span className="doc-row__title">
                                  {doc.title}
                                </span>
                                <span
                                  className="doc-row__meta"
                                  id={`doc-meta-${doc.id}`}
                                >
                                  {metaLine(doc)}
                                  {!doc.canView && doc.canExport
                                    ? ' · Export only'
                                    : ''}
                                </span>
                                {doc.canView && doc.status ? (
                                  <DocumentStatusBadge
                                    id={`doc-status-${doc.id}`}
                                    status={doc.status}
                                  />
                                ) : null}
                                {doc.canView &&
                                search.documentIds.has(doc.id) ? (
                                  <span
                                    className="item-row__badge"
                                    id={`doc-badge-${doc.id}`}
                                  >
                                    Saved text match · Unverified
                                  </span>
                                ) : null}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
              </div>
              {!phone && selectedDoc && (
                <aside
                  key={selectedDoc.id}
                  ref={(element) => {
                    detailsPanel.current = element;
                    if (element && focusDetails.current) {
                      focusDetails.current = false;
                      element.focus();
                    }
                  }}
                  tabIndex={-1}
                  className="doc-panel"
                  aria-label={`Details for ${selectedDoc.title}`}
                >
                  <span className="doc-panel__paper" aria-hidden="true">
                    <span className="doc-thumb doc-thumb--large">
                      <i />
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  </span>
                  <p className="doc-panel__kind">
                    {selectedDoc.categoryName ?? 'Unclassified'}
                  </p>
                  <h2 className="doc-panel__title">{selectedDoc.title}</h2>
                  <p className="doc-panel__meta">
                    Uploaded{' '}
                    {new Date(selectedDoc.createdAt).toLocaleDateString()}
                  </p>
                  {selectedDoc.canView && (
                    <DocumentDetailsSummary doc={selectedDoc} />
                  )}
                  <div className="doc-actions">
                    {actionButtons(selectedDoc, false)}
                  </div>
                </aside>
              )}
            </div>
          ) : (
            <p className="empty-inline">
              {current.documents.length
                ? 'No documents match these filters. Try another search or clear filters.'
                : 'No documents are available for this patient.'}
            </p>
          )}
        </>
      )}
      {trash && (
        <section aria-label="Trashed documents" className="stack">
          <p className="inline-note">
            Documents in Trash cannot be opened or downloaded. Recovery is
            available for 30 days.
          </p>
          {trash.documents.length ? (
            <ul className="item-list">
              {trash.documents.map((doc) => (
                <TrashDocumentRow
                  key={doc.id}
                  document={doc}
                  disabled={busy || patientsLoading}
                  onRestore={() => {
                    lifecycleTrigger.current =
                      document.activeElement instanceof HTMLElement
                        ? document.activeElement
                        : null;
                    setNotice('');
                    setLifecycleError('');
                    setLifecycle({
                      patientId: patientId!,
                      documentId: doc.id,
                      title: doc.title,
                      action: 'restore',
                      restoreUntil: doc.restoreUntil,
                    });
                  }}
                />
              ))}
            </ul>
          ) : (
            <p className="empty-inline">No documents are available in Trash.</p>
          )}
        </section>
      )}
      <Dialog
        open={!!sheetDoc}
        onOpenChange={(open) => {
          if (!open) setSheetId(null);
        }}
      >
        {sheetDoc && (
          <DialogContent
            className="doc-sheet"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const row = rowButtons.current.get(sheetDoc.id) ?? null;
              const id = sheetAction.current;
              sheetAction.current = null;
              if (id) runAction(sheetDoc, id, row);
              else row?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>{sheetDoc.title}</DialogTitle>
              <DialogDescription>{metaLine(sheetDoc)}</DialogDescription>
            </DialogHeader>
            {sheetDoc.canView && <DocumentDetailsSummary doc={sheetDoc} />}
            <div className="doc-actions">{actionButtons(sheetDoc, true)}</div>
          </DialogContent>
        )}
      </Dialog>
      {actionError && (
        <p role="alert" className="inline-note" data-tone="error">
          {actionError}
        </p>
      )}
      <Dialog
        open={!!lifecycle && lifecycle.patientId === displayPatient.id}
        onOpenChange={(open) => {
          if (!open) {
            if (lifecycleBusy) return;
            lifecycleAction.current?.abort();
            lifecycleInProgress.current = false;
            setLifecycleBusy(false);
            setLifecycle(null);
          }
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (busy || patientsLoading) {
              lifecycleRestoreFocus.current = true;
              return;
            }
            (lifecycleTrigger.current?.isConnected
              ? lifecycleTrigger.current
              : fallbackFocus()
            )?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {lifecycle?.action === 'restore'
                ? 'Restore document'
                : 'Move document to Trash'}
            </DialogTitle>
            <DialogDescription>
              {lifecycle?.action === 'restore'
                ? 'Return the selected original to active documents.'
                : 'Confirm the selected patient and document before moving it to Trash.'}
            </DialogDescription>
          </DialogHeader>
          {lifecycle?.restoreUntil && (
            <p className="text-sm text-muted-foreground">
              Recovery until {new Date(lifecycle.restoreUntil).toLocaleString()}
            </p>
          )}
          {lifecycle && (
            <DocumentTrashConfirmation
              action={lifecycle.action}
              patientName={displayPatient.displayName}
              title={lifecycle.title}
              working={lifecycleBusy || busy || patientsLoading}
              error={lifecycleError}
              onConfirm={() => void changeTrash()}
              onCancel={() => setLifecycle(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!editing && editing.patientId === displayPatient.id}
        onOpenChange={(open) => {
          if (!open) {
            editAction.current?.abort();
            editingBusy.current = false;
            setSaving(false);
            setEditing(null);
          }
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (busy || patientsLoading) {
              restoreAfterReload.current = true;
              return;
            }
            (editTrigger.current?.isConnected
              ? editTrigger.current
              : (panel.current?.querySelector<HTMLInputElement>(
                  'input[type="search"]',
                ) ?? panel.current)
            )?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Edit document title</DialogTitle>
            <DialogDescription>
              Patient: {displayPatient.displayName}. Original file contents are
              preserved.
            </DialogDescription>
          </DialogHeader>
          {editing && (
            <DocumentTitleEditor
              title={editing.title}
              onTitleChange={(title) =>
                setEditing((previous) =>
                  previous ? { ...previous, title } : null,
                )
              }
              onSave={() => void rename()}
              onCancel={() => setEditing(null)}
              saving={saving || busy || patientsLoading}
              error={editError}
            />
          )}
        </DialogContent>
      </Dialog>
      {detailsDoc && detailsFor?.patientId === displayPatient.id && (
        <DocumentDetailsDialog
          key={`${detailsFor.patientId}:${detailsDoc.id}`}
          patientId={detailsFor.patientId}
          doc={detailsDoc}
          enabled={
            !busy && !patientsLoading && patientId === detailsFor.patientId
          }
          onClose={() => setDetailsFor(null)}
          onSaved={() => {
            setDetailsFor(null);
            setNotice('Details saved');
            setVersion((n) => n + 1);
          }}
          onConflict={() => setVersion((n) => n + 1)}
          onDenied={() => {
            setDetailsFor(null);
            denyExtraction();
          }}
          restoreFocus={() =>
            (detailsTrigger.current?.isConnected &&
            !detailsTrigger.current.disabled
              ? detailsTrigger.current
              : fallbackFocus()
            )?.focus()
          }
        />
      )}
      {related && related.patientId === displayPatient.id && (
        <RelatedDocumentsDialog
          key={`${related.patientId}:${related.documentId}`}
          source={related}
          enabled={!busy && !patientsLoading && patientId === related.patientId}
          onClose={() => setRelated(null)}
          onDenied={denyExtraction}
          restoreFocus={() => {
            if (busy || patientsLoading) {
              relatedRestoreFocus.current = true;
              return;
            }
            (relatedTrigger.current?.isConnected &&
            !relatedTrigger.current.disabled
              ? relatedTrigger.current
              : panel.current
            )?.focus();
          }}
          onView={(id) => {
            const candidate =
              list?.view === 'active'
                ? list.value.documents.find((d) => d.id === id && d.canView)
                : undefined;
            if (candidate) {
              setRelated(null);
              void read(candidate, false);
            } else {
              setRelated(null);
              setVersion((n) => n + 1);
            }
          }}
        />
      )}
      {consent && consent.patientId === displayPatient.id && (
        <ProcessingConsentDialog
          key={`${consent.patientId}:${consent.documentId}`}
          source={consent}
          enabled={!busy && !patientsLoading && patientId === consent.patientId}
          canManage={
            list?.view === 'active' &&
            list.id === consent.patientId &&
            list.value.documents.some(
              (d) =>
                d.id === consent.documentId &&
                d.canView &&
                d.canManageConsent === true,
            )
          }
          onClose={() => setConsent(null)}
          restoreFocus={() => {
            if (busy || patientsLoading) {
              consentRestoreFocus.current = true;
              return;
            }
            (consentTrigger.current?.isConnected &&
            !consentTrigger.current.disabled
              ? consentTrigger.current
              : panel.current
            )?.focus();
          }}
        />
      )}
      {extraction &&
        extraction.patientId === displayPatient.id &&
        (extraction.kind === 'saved' ? (
          <SavedExtractionDialog
            source={extraction}
            enabled={
              !busy && !patientsLoading && patientId === extraction.patientId
            }
            onClose={() => setExtraction(null)}
            onDenied={denyExtraction}
            restoreFocus={() => {
              if (busy || patientsLoading) {
                extractionRestoreFocus.current = true;
                return;
              }
              (extractionTrigger.current?.isConnected &&
              !extractionTrigger.current.disabled
                ? extractionTrigger.current
                : fallbackFocus()
              )?.focus();
            }}
          />
        ) : (
          <DocumentTextDialog
            onSaved={refreshTextSearch}
            source={extraction}
            enabled={
              !busy && !patientsLoading && patientId === extraction.patientId
            }
            onClose={() => setExtraction(null)}
            onDenied={denyExtraction}
            restoreFocus={() => {
              if (busy || patientsLoading) {
                extractionRestoreFocus.current = true;
                return;
              }
              (extractionTrigger.current?.isConnected &&
              !extractionTrigger.current.disabled
                ? extractionTrigger.current
                : fallbackFocus()
              )?.focus();
            }}
          />
        ))}
      <Dialog
        open={!!preview && preview.id === displayPatient.id}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <DialogContent
          className="max-w-4xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (busy || patientsLoading) {
              previewRestoreFocus.current = true;
              return;
            }
            (previewTrigger.current?.isConnected
              ? previewTrigger.current
              : fallbackFocus()
            )?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Document preview</DialogTitle>
            <DialogDescription>{preview?.title}</DialogDescription>
          </DialogHeader>
          {preview &&
            preview.id === displayPatient.id &&
            (preview.mime === 'application/pdf' ? (
              <iframe
                className="document-preview"
                title={`Preview ${preview.title}`}
                sandbox=""
                src={preview.url}
              />
            ) : (
              <img
                className="document-preview document-preview--image"
                src={preview.url}
                alt={`Preview ${preview.title}`}
              />
            ))}
        </DialogContent>
      </Dialog>
    </section>
  );
}

type QueueItem = {
  key: string;
  file: File;
  state: 'waiting' | 'uploading' | 'ready' | 'error';
  error?: string;
  potentialDuplicate?: boolean;
};
export function DocumentUploadForm({
  onComplete,
}: {
  onComplete?: (
    allStored: boolean,
    completion: { patientId: string; potentialDuplicate: boolean },
  ) => void;
}) {
  const { selectedPatient, loading: patientsLoading } = usePatientContext();
  const patientId = selectedPatient?.id ?? null;
  const [availability, setAvailability] = useState<{
    id: string;
    ready: boolean;
    categories: DocumentCategory[];
  } | null>(null);
  const [checkingStorage, setCheckingStorage] = useState(true);
  const [category, setCategory] = useState('');
  const [items, setItems] = useState<QueueItem[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const active = useRef(patientId);
  active.current = patientId;
  const controller = useRef<AbortController | null>(null);
  const inProgress = useRef(false);
  const queuePatient = useRef(patientId);
  const retainedPatient = useRef(selectedPatient);
  if (selectedPatient) retainedPatient.current = selectedPatient;
  const formPatient =
    selectedPatient ?? (patientsLoading ? retainedPatient.current : null);
  // start() replaces the availability controller. Dismissal must cancel the
  // currently owned request, not only the effect's earlier availability read.
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    controller.current?.abort();
    inProgress.current = false;
    setBusy(false);
    setCheckingStorage(true);
    // Advisory warnings expire on revalidation; preserve the actual file queue.
    setItems((previous) =>
      previous.map((item) => ({
        ...item,
        state: item.state === 'uploading' ? 'waiting' : item.state,
        potentialDuplicate: false,
      })),
    );
    // A native file picker can trigger focus revalidation. Keep its queue in
    // memory and preserve layout; disable actions until access is confirmed.
    if (!patientId && patientsLoading) return;
    setAvailability((previous) =>
      previous?.id === patientId ? previous : null,
    );
    setError('');
    if (queuePatient.current !== patientId) {
      queuePatient.current = patientId;
      setItems([]);
      setCategory('');
    }
    if (!patientId) return;
    const abort = new AbortController();
    controller.current = abort;
    void Promise.all([
      request(`${base(patientId)}/documents`, { signal: abort.signal }).then(
        (r) => r.json() as Promise<unknown>,
      ),
      request(`${base(patientId)}/categories`, { signal: abort.signal }).then(
        (r) => r.json() as Promise<unknown>,
      ),
    ])
      .then(([result, categories]) => {
        if (
          !documents(result, patientId) ||
          !object(categories) ||
          !Array.isArray(categories.categories) ||
          !categories.categories.every(
            (c: unknown) =>
              object(c) &&
              typeof c.id === 'string' &&
              !!c.id &&
              typeof c.name === 'string' &&
              !!c.name,
          )
        )
          throw new Error();
        if (!abort.signal.aborted && active.current === patientId)
          setAvailability({
            id: patientId,
            ready: result.storageReady,
            categories: categories.categories as DocumentCategory[],
          });
      })
      .catch((e: unknown) => {
        if (!abort.signal.aborted && active.current === patientId) {
          setAvailability(null);
          setError(message(e));
        }
      })
      .finally(() => {
        if (!abort.signal.aborted && active.current === patientId)
          setCheckingStorage(false);
      });
    return () => abort.abort();
  }, [patientId, patientsLoading, version]);
  async function start() {
    if (!patientId || !availability?.ready || inProgress.current) return;
    const pending = items.filter((item) => item.state !== 'ready');
    if (!pending.length) return;
    inProgress.current = true;
    setBusy(true);
    setError('');
    setItems((previous) =>
      previous.map((item) => ({ ...item, potentialDuplicate: false })),
    );
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const update = (key: string, patch: Partial<QueueItem>) => {
      if (!abort.signal.aborted && active.current === patientId)
        setItems((previous) =>
          previous.map((item) =>
            item.key === key ? { ...item, ...patch } : item,
          ),
        );
    };
    try {
      const boot: unknown = await (
        await request('/api/auth/bootstrap', { signal: abort.signal })
      ).json();
      if (
        !object(boot) ||
        boot.enabled !== true ||
        typeof boot.csrf !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(boot.csrf)
      )
        throw new Error();
      const csrf = (boot as AuthBootstrap).csrf!;
      let storedAny = false;
      let storedCount = 0;
      let potentialDuplicate = false;
      for (const item of pending) {
        if (abort.signal.aborted || active.current !== patientId) break;
        update(item.key, { state: 'uploading', error: '' });
        try {
          const bytes = await item.file.arrayBuffer();
          const digest = Array.from(
            new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
            (v) => v.toString(16).padStart(2, '0'),
          ).join('');
          if (abort.signal.aborted || active.current !== patientId) break;
          const headers = {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
          };
          const parsed = async (response: Response) => {
            const result: unknown = await response.json();
            if (!uploadResult(result)) throw new Error();
            return result;
          };
          let result = await parsed(
            await request(`${base(patientId)}/uploads`, {
              method: 'POST',
              headers,
              body: JSON.stringify({
                title: item.file.name.trim(),
                mimeType: item.file.type,
                bytes: item.file.size,
                sha256: digest,
                idempotencyKey: item.key,
                ...(category ? { categoryId: category } : {}),
              }),
              signal: abort.signal,
            }),
          );
          if (abort.signal.aborted || active.current !== patientId) break;
          if (result.state !== 'ready') {
            result = await parsed(
              await request(
                `${base(patientId)}/uploads/${encodeURIComponent(result.uploadId)}/content`,
                {
                  method: 'PUT',
                  headers: {
                    'Content-Type': 'application/octet-stream',
                    'X-CSRF-Token': csrf,
                  },
                  body: bytes,
                  signal: abort.signal,
                },
              ),
            );
            if (abort.signal.aborted || active.current !== patientId) break;
            result = await parsed(
              await request(
                `${base(patientId)}/uploads/${encodeURIComponent(result.uploadId)}/finalize`,
                { method: 'POST', headers, body: '{}', signal: abort.signal },
              ),
            );
          }
          if (result.state !== 'ready') throw new Error();
          update(item.key, {
            state: 'ready',
            potentialDuplicate: result.potentialDuplicate === true,
          });
          potentialDuplicate ||= result.potentialDuplicate === true;
          storedAny = true;
          storedCount += 1;
        } catch (e) {
          if (!abort.signal.aborted && active.current === patientId)
            update(item.key, { state: 'error', error: message(e) });
        }
      }
      if (storedAny && !abort.signal.aborted && active.current === patientId)
        onComplete?.(storedCount === pending.length, {
          patientId,
          potentialDuplicate,
        });
    } catch (e) {
      if (!abort.signal.aborted && active.current === patientId)
        setError(message(e));
    } finally {
      if (!abort.signal.aborted && active.current === patientId) {
        inProgress.current = false;
        setBusy(false);
      }
    }
  }
  if (!formPatient || (selectedPatient && queuePatient.current !== patientId))
    return (
      <p role="status">
        {patientsLoading || selectedPatient
          ? 'Checking patient access…'
          : 'Select a patient before uploading.'}
      </p>
    );
  const ready =
    availability?.id === patientId &&
    availability.ready &&
    !patientsLoading &&
    !checkingStorage;
  return (
    <>
      <section
        className="document-upload"
        aria-busy={patientsLoading || checkingStorage}
        aria-label={`Upload documents for ${formPatient.displayName}`}
      >
        <div className="document-upload__patient">
          <span className="document-upload__patient-icon" aria-hidden="true">
            <UserRound size={19} />
          </span>
          <div>
            <span className="document-upload__eyebrow">Uploading for</span>
            <strong>{formPatient.displayName}</strong>
          </div>
          <span className="document-upload__recheck" role="status">
            {availability && (patientsLoading || checkingStorage)
              ? 'Rechecking access…'
              : ''}
          </span>
        </div>
        {!availability && !error && (
          <p className="document-upload__notice" role="status">
            Checking document storage…
          </p>
        )}
        {error && (
          <div
            className="document-upload__notice document-upload__notice--error"
            role="alert"
          >
            <p>{error}</p>
            {!availability && (
              <Button onClick={() => setVersion((n) => n + 1)}>
                Try again
              </Button>
            )}
          </div>
        )}
        {availability && !availability.ready && (
          <p className="document-upload__notice">
            Document storage is unavailable. Please try again later.
          </p>
        )}
        {availability && (
          <>
            <div className="document-upload__field">
              <label htmlFor="upload-category">
                Category <span>(optional)</span>
              </label>
              <select
                className="document-upload__select"
                id="upload-category"
                value={category}
                disabled={busy || !ready || items.length > 0}
                onChange={(event) => setCategory(event.target.value)}
              >
                <option value="">Default</option>
                {availability.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="document-upload__field">
              <span className="document-upload__label" id="upload-sources">
                Add from
              </span>
              <ul className="upload-sources" aria-labelledby="upload-sources">
                {(
                  [
                    {
                      id: 'scan',
                      icon: Camera,
                      title: 'Scan a paper document',
                      note: 'Hold it flat, in good light',
                      accept: 'image/jpeg,image/png,image/webp',
                      capture: true,
                    },
                    {
                      id: 'photo',
                      icon: ImageIcon,
                      title: 'Choose a photo',
                      note: 'JPEG, PNG or WebP',
                      accept: 'image/jpeg,image/png,image/webp',
                      capture: false,
                    },
                    {
                      id: 'files',
                      icon: FolderOpen,
                      title: 'Choose files',
                      note: 'PDF, JPEG, PNG or WebP · up to 25 MiB each',
                      accept: 'application/pdf,image/jpeg,image/png,image/webp',
                      capture: false,
                    },
                  ] as const
                ).map((source) => (
                  <li key={source.id} data-source={source.id}>
                    <label className="upload-source">
                      <span className="upload-source__icon" aria-hidden="true">
                        <source.icon size={20} />
                      </span>
                      <span className="upload-source__text">
                        <strong>{source.title}</strong>
                        <span>{source.note}</span>
                      </span>
                      <ChevronRight
                        className="upload-source__chevron"
                        size={18}
                        aria-hidden="true"
                      />
                      <input
                        id={source.id === 'files' ? 'upload-files' : undefined}
                        type="file"
                        className="document-upload__input"
                        multiple={!source.capture}
                        accept={source.accept}
                        capture={source.capture ? 'environment' : undefined}
                        disabled={busy || !ready}
                        onChange={(event) => {
                          const input = event.currentTarget;
                          const files = Array.from(input.files ?? []);
                          input.value = '';
                          if (items.length + files.length > 20) {
                            setError('Choose up to 20 files at a time.');
                            return;
                          }
                          if (
                            files.some(
                              (file) =>
                                !documentMimeTypes.includes(
                                  file.type as DocumentMimeType,
                                ) ||
                                !file.size ||
                                file.size > maximumDocumentBytes ||
                                !file.name.trim() ||
                                file.name.trim().length > 200,
                            )
                          ) {
                            setError(
                              'Choose supported files with a name and a size between 1 byte and 25 MiB.',
                            );
                            return;
                          }
                          setError('');
                          setItems((previous) => [
                            ...previous,
                            ...files.map((file): QueueItem => ({
                              key: crypto.randomUUID(),
                              file,
                              state: 'waiting',
                            })),
                          ]);
                        }}
                      />
                    </label>
                  </li>
                ))}
              </ul>
              <p className="upload-sources__note">
                Only {formPatient.displayName} and people invited to these
                records can see it. The original is kept exactly as it is.
              </p>
            </div>
            {items.length > 0 && (
              <>
                <div className="document-upload__queue-heading">
                  Selected files <span>{items.length} / 20</span>
                </div>
                <ul className="document-upload__queue" aria-live="polite">
                  {items.map((item) => (
                    <li key={item.key} className="document-upload__item">
                      <FileText size={18} aria-hidden="true" />
                      <div className="document-upload__item-content">
                        <span className="document-upload__filename">
                          {item.file.name}:{' '}
                        </span>
                        <span
                          className={`document-upload__status document-upload__status--${item.state}`}
                        >
                          {item.state === 'ready'
                            ? 'Stored'
                            : item.state === 'uploading'
                              ? 'Uploading…'
                              : item.state === 'error'
                                ? 'Failed'
                                : 'Waiting'}
                        </span>
                        {item.error && (
                          <span className="document-upload__item-error">
                            {item.error}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {ready &&
              items.some(
                (item) => item.state === 'ready' && item.potentialDuplicate,
              ) && <DuplicateUploadNotice />}
            <div className="document-upload__actions">
              {items.length > 0 && (
                <Button
                  variant="outline"
                  disabled={busy || patientsLoading || checkingStorage}
                  onClick={() => {
                    setItems([]);
                    setError('');
                  }}
                >
                  Clear file queue
                </Button>
              )}
              <Button
                disabled={
                  !ready ||
                  busy ||
                  !items.some((item) => item.state !== 'ready')
                }
                onClick={() => void start()}
              >
                {busy ? 'Uploading…' : 'Upload selected files'}
              </Button>
            </div>
          </>
        )}
      </section>
    </>
  );
}
