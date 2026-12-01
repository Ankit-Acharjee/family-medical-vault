import { useId } from 'react';

export interface DuplicateCandidate {
  id: string;
  displayName: string;
}

export interface ManagedDuplicateWarningProps {
  candidates: DuplicateCandidate[];
  limited: boolean;
  acknowledged: boolean;
  disabled: boolean;
  onAcknowledgedChange: (value: boolean) => void;
}

export function ManagedDuplicateWarning({
  candidates,
  limited,
  acknowledged,
  disabled,
  onAcknowledgedChange,
}: ManagedDuplicateWarningProps) {
  const headingId = useId();
  const checkboxId = useId();

  if (candidates.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 space-y-3 rounded-xl border border-border bg-muted/40 p-3 text-sm"
    >
      <div className="min-w-0 space-y-1">
        <h2
          id={headingId}
          className="text-sm font-medium text-foreground break-words"
        >
          Possible matching display names
        </h2>
        <p className="text-sm text-muted-foreground break-words">
          Some already-accessible profiles have the same display name; this does
          not establish the same identity, and creating a separate profile for a
          different person is allowed.
        </p>
      </div>

      <ul className="min-w-0 space-y-1 text-sm text-foreground">
        {candidates.map((candidate) => (
          <li key={candidate.id} className="min-w-0 break-words">
            {candidate.displayName}
          </li>
        ))}
      </ul>

      {limited ? (
        <p className="text-sm text-muted-foreground break-words">
          Only some matches are shown.
        </p>
      ) : null}

      <label
        htmlFor={checkboxId}
        className={`flex min-h-[44px] min-w-0 items-center gap-3 ${
          disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
        }`}
      >
        <input
          id={checkboxId}
          type="checkbox"
          checked={acknowledged}
          disabled={disabled}
          onChange={(event) => onAcknowledgedChange(event.target.checked)}
          className="h-4 w-4 shrink-0 accent-primary text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        <span className="min-w-0 text-sm text-foreground break-words">
          I have reviewed the possible matches and intend to create a separate
          profile.
        </span>
      </label>
    </section>
  );
}
