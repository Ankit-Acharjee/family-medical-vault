import { useEffect, useId, useRef, useState } from 'react';
import { UserPlus } from 'lucide-react';
import {
  isCreateManagedProfile,
  isCreatedManagedProfile,
  isManagedProfileMatches,
} from '@fmv/contracts';
import type {
  CreateManagedProfile,
  ManagedProfileMatches,
} from '@fmv/contracts';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { ManualApiError } from '../manual-readings/api';
import { sharingJson } from '../sharing/api';
import { ManagedDuplicateWarning } from './ManagedDuplicateWarning';
export function ManagedProfileForm({
  enabled,
  onCreated,
}: {
  enabled: boolean;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false),
    [name, setName] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [notice, setNotice] = useState(''),
    [phase, setPhase] = useState<
      'idle' | 'checking' | 'pending' | 'uncertain' | 'denied'
    >('idle'),
    id = useId();
  const [review, setReview] = useState<ManagedProfileMatches | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const request = useRef<AbortController | null>(null),
    operation = useRef<CreateManagedProfile | null>(null),
    allowed = useRef(enabled),
    busy = useRef(false);
  allowed.current = enabled;
  useEffect(() => {
    if (!enabled) {
      setConfirmed(false);
      setReview(null);
      setAcknowledged(false);
      const pending = request.current;
      request.current = null;
      pending?.abort();
      busy.current = false;
      setPhase(operation.current ? 'uncertain' : 'idle');
      const uncertain = !!operation.current;
      setNotice((current) =>
        uncertain
          ? 'Creation may have completed. Retry the same request to avoid creating a duplicate.'
          : current === 'Profile creation is unavailable for this session.'
            ? ''
            : current,
      );
    }
  }, [enabled]);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
      busy.current = false;
    },
    [],
  );
  async function checkMatches() {
    if (!allowed.current || busy.current || operation.current) return;
    const displayName = name.trim();
    if (
      !isCreateManagedProfile({
        requestId: '11111111-1111-4111-8111-111111111111',
        displayName,
        confirmed: true,
      })
    ) {
      setNotice('Enter a name of 1–100 characters without control characters.');
      return;
    }
    const abort = new AbortController();
    request.current = abort;
    busy.current = true;
    setPhase('checking');
    setReview(null);
    setAcknowledged(false);
    setNotice('');
    const timer = window.setTimeout(() => abort.abort(), 15000);
    try {
      const value = await sharingJson(
        '/api/patients/managed/matches',
        { displayName },
        abort.signal,
      );
      abort.signal.throwIfAborted();
      if (!allowed.current || request.current !== abort) return;
      if (!isManagedProfileMatches(value) || value.displayName !== displayName)
        throw Error();
      setReview(value);
      setPhase('idle');
    } catch (e) {
      if (!allowed.current || request.current !== abort) return;
      if (e instanceof ManualApiError && [401, 403, 404].includes(e.status)) {
        setName('');
        setConfirmed(false);
        setPhase('denied');
        setNotice('Profile creation is unavailable for this session.');
      } else {
        setPhase('idle');
        setNotice(
          'Possible matches could not be checked. Try the check again; no profile was created.',
        );
      }
    } finally {
      window.clearTimeout(timer);
      if (request.current === abort) {
        request.current = null;
        busy.current = false;
      }
    }
  }
  async function create() {
    if (!allowed.current || busy.current || !confirmed) return;
    if (
      !operation.current &&
      (!review ||
        review.displayName !== name.trim() ||
        (review.candidates.length > 0 && !acknowledged))
    )
      return;
    const body = operation.current ?? {
      requestId: crypto.randomUUID(),
      displayName: name.trim(),
      confirmed: true,
      duplicateReviewSha256: review!.reviewSha256,
    };
    if (!isCreateManagedProfile(body)) {
      setNotice('Enter a name of 1–100 characters without control characters.');
      return;
    }
    operation.current = body;
    const abort = new AbortController();
    request.current = abort;
    busy.current = true;
    setPhase('pending');
    setNotice('');
    const timer = window.setTimeout(() => abort.abort(), 15000);
    try {
      const value = await sharingJson(
        '/api/patients/managed',
        body,
        abort.signal,
      );
      abort.signal.throwIfAborted();
      if (!allowed.current || request.current !== abort) return;
      if (
        !isCreatedManagedProfile(value) ||
        value.displayName !== body.displayName
      )
        throw Error();
      operation.current = null;
      setReview(null);
      setAcknowledged(false);
      setPhase('idle');
      setName('');
      setConfirmed(false);
      setOpen(false);
      setNotice(
        'Managed profile created. Select it from the patient list; no login account was created.',
      );
      onCreated();
    } catch (e) {
      if (!allowed.current || request.current !== abort) return;
      if (e instanceof ManualApiError && [401, 403, 404].includes(e.status)) {
        setReview(null);
        setAcknowledged(false);
        operation.current = null;
        setName('');
        setConfirmed(false);
        setPhase('denied');
        setNotice('Profile creation is unavailable for this session.');
      } else if (e instanceof ManualApiError && e.status === 400) {
        operation.current = null;
        setPhase('idle');
        setNotice('Check the name and confirmation before trying again.');
      } else if (e instanceof ManualApiError && e.status === 409) {
        setReview(null);
        setAcknowledged(false);
        operation.current = null;
        setPhase('idle');
        setConfirmed(false);
        setNotice(
          'The profile list or earlier request changed. Check possible matches again before starting a new creation.',
        );
      } else {
        setPhase('uncertain');
        setNotice(
          'Creation may have completed. Retry the same request to avoid creating a duplicate.',
        );
      }
    } finally {
      window.clearTimeout(timer);
      if (request.current === abort) {
        request.current = null;
        busy.current = false;
      }
    }
  }
  const locked =
    phase === 'pending' || phase === 'uncertain' || phase === 'checking';
  return (
    <div className="my-3 space-y-3 rounded-xl border border-border bg-muted/30 p-3">
      {notice && (
        <p
          role={
            phase === 'uncertain' || phase === 'denied' ? 'alert' : 'status'
          }
          className="text-sm"
        >
          {notice}
        </p>
      )}
      {!enabled ? (
        <p role="status" className="text-sm">
          Checking profile creation access…
        </p>
      ) : phase === 'denied' ? null : open ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <h3 className="font-medium">Create a managed patient profile</h3>
          <p className="text-sm text-muted-foreground">
            Keep a separate private Person for someone without an account. You
            receive caregiver permissions, not ownership. Owner-only clinical
            verification, emergency editing and external sharing remain
            unavailable until activation.
          </p>
          <label className="block text-sm font-medium" htmlFor={id}>
            Patient display name
          </label>
          <Input
            id={id}
            autoComplete="off"
            maxLength={100}
            required
            value={name}
            disabled={locked}
            onChange={(e) => {
              setName(e.target.value);
              setConfirmed(false);
              setReview(null);
              setAcknowledged(false);
            }}
          />
          <p className="text-xs text-muted-foreground">
            Names do not establish identity. Equal names may belong to different
            people; profiles are never merged automatically.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={locked || !name.trim()}
            onClick={() => void checkMatches()}
          >
            {phase === 'checking'
              ? 'Checking possible matches…'
              : 'Check possible matches'}
          </Button>
          {review && (
            <>
              <p role="status" className="text-sm text-muted-foreground">
                {review.candidates.length
                  ? 'Possible matching display names found.'
                  : 'No matching names found among profiles you can currently view. This does not prove a unique identity.'}
              </p>
              <ManagedDuplicateWarning
                candidates={review.candidates}
                limited={review.limited}
                acknowledged={acknowledged}
                disabled={locked}
                onAcknowledgedChange={setAcknowledged}
              />
            </>
          )}
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-5 shrink-0 accent-primary"
              checked={confirmed}
              disabled={phase === 'pending' || phase === 'checking'}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I intend to create a separate managed Person with explicit caregiver
            View, Upload, Edit, Export and Manage access, without credentials or
            ownership.
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={
                !confirmed ||
                !name.trim() ||
                phase === 'pending' ||
                phase === 'checking' ||
                (!operation.current &&
                  (!review || (review.candidates.length > 0 && !acknowledged)))
              }
            >
              {phase === 'pending'
                ? 'Creating managed profile…'
                : phase === 'uncertain'
                  ? 'Retry same creation'
                  : 'Create managed profile'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={() => {
                setOpen(false);
                setName('');
                setConfirmed(false);
                setNotice('');
                setReview(null);
                setAcknowledged(false);
                operation.current = null;
              }}
            >
              Cancel managed creation
            </Button>
          </div>
        </form>
      ) : (
        <Button
          variant="outline"
          onClick={() => {
            setOpen(true);
            setNotice('');
          }}
        >
          <UserPlus aria-hidden="true" size={18} />
          Create managed profile
        </Button>
      )}
    </div>
  );
}
