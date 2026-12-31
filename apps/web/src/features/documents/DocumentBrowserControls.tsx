import { useId } from 'react';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { documentTypes, type DocumentType } from '@fmv/contracts';
import { typeLabels } from './documentDetailsLabels';

export type BrowseFilters = {
  query: string;
  category: string;
  type: DocumentType | '';
  from: string;
  to: string;
};
export const emptyFilters: BrowseFilters = {
  query: '',
  category: '',
  type: '',
  from: '',
  to: '',
};

const controlClass =
  'w-full min-w-0 min-h-11 max-w-full rounded-lg border border-input bg-card px-3 py-2 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

const labelClass = 'block text-sm font-medium text-foreground';
const helpClass = 'mt-1.5 text-sm leading-[22px] text-muted-foreground';
const errorClass = 'text-sm text-destructive';

export function DocumentBrowserControls({
  filters,
  onChange,
  onReset,
  categories,
  count,
  error,
}: {
  filters: BrowseFilters;
  onChange: (next: BrowseFilters) => void;
  onReset: () => void;
  categories: { id: string; name: string }[];
  count: number;
  error: string;
}) {
  const queryId = useId();
  const categoryId = useId();
  const typeId = useId();
  const dateHelpId = useId();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();
  const countId = useId();

  const hasFilters =
    filters.query !== '' ||
    filters.category !== '' ||
    filters.type !== '' ||
    filters.from !== '' ||
    filters.to !== '';

  return (
    <section
      role="group"
      aria-label="Document filters"
      className="w-full min-w-0 rounded-xl border border-border bg-card p-4 text-foreground sm:p-5"
    >
      {/*
        Every breakpoint fills complete rows (no stranded field):
        <380px  one column
        ≥380px  search full width, then category + type, then from + to
        ≥1024px search full width, category + type + from + to in one row
        ≥1280px search (2 cols) + category + type + from + to in one row
      */}
      <div className="grid grid-cols-1 gap-x-3 gap-y-4 min-[380px]:grid-cols-2 sm:gap-4 lg:grid-cols-4 xl:grid-cols-6">
        {/* Search documents */}
        <div className="min-w-0 min-[380px]:col-span-2 lg:col-span-4 xl:col-span-2">
          <label htmlFor={queryId} className={labelClass}>
            Search documents
          </label>
          <Input
            id={queryId}
            type="search"
            value={filters.query}
            maxLength={200}
            onChange={(event) =>
              onChange({ ...filters, query: event.target.value })
            }
            aria-describedby={`${queryId}-help`}
            className="mt-1"
          />
          <p id={`${queryId}-help`} className={helpClass}>
            Search titles, file names, details and saved text you can view.
          </p>
        </div>

        {/* Category — native select, "All categories" first */}
        <div className="min-w-0">
          <label htmlFor={categoryId} className={labelClass}>
            Category
          </label>
          <select
            id={categoryId}
            value={filters.category}
            onChange={(event) =>
              onChange({ ...filters, category: event.target.value })
            }
            className={`mt-1 ${controlClass}`}
          >
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor={typeId} className={labelClass}>
            Type
          </label>
          <select
            id={typeId}
            value={filters.type}
            onChange={(event) =>
              onChange({
                ...filters,
                type: event.target.value as BrowseFilters['type'],
              })
            }
            className={`mt-1 ${controlClass}`}
          >
            <option value="">All types</option>
            {documentTypes.map((type) => (
              <option key={type} value={type}>
                {typeLabels[type]}
              </option>
            ))}
          </select>
        </div>

        {/* Dated from / to — parent validates the date range */}
        <div className="min-w-0">
          <label htmlFor={fromId} className={labelClass}>
            Dated from
          </label>
          <input
            id={fromId}
            type="date"
            aria-invalid={!!error}
            aria-describedby={error ? `${dateHelpId} ${errorId}` : dateHelpId}
            value={filters.from}
            onChange={(event) =>
              onChange({ ...filters, from: event.target.value })
            }
            className={`mt-1 ${controlClass}`}
          />
        </div>
        <div className="min-w-0">
          <label htmlFor={toId} className={labelClass}>
            Dated to
          </label>
          <input
            id={toId}
            type="date"
            aria-invalid={!!error}
            aria-describedby={error ? `${dateHelpId} ${errorId}` : dateHelpId}
            value={filters.to}
            onChange={(event) =>
              onChange({ ...filters, to: event.target.value })
            }
            className={`mt-1 ${controlClass}`}
          />
        </div>
        <p
          id={dateHelpId}
          className={`${helpClass} min-[380px]:col-span-2 lg:col-span-4 xl:col-span-6`}
        >
          Dates use the date on the document when you've added one, otherwise
          the day it was uploaded.
        </p>
      </div>

      {error ? (
        <p id={errorId} role="alert" className={`mt-3 ${errorClass}`}>
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex min-h-11 flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <p
          id={countId}
          role="status"
          aria-live="polite"
          className="text-sm text-muted-foreground tabular-nums"
        >
          {count} {count === 1 ? 'document' : 'documents'} shown
        </p>
        {hasFilters ? (
          <Button type="button" variant="secondary" onClick={onReset}>
            Clear filters
          </Button>
        ) : null}
      </div>
    </section>
  );
}

export function DocumentTitleEditor({
  title,
  onTitleChange,
  onSave,
  onCancel,
  saving,
  error,
}: {
  title: string;
  onTitleChange: (title: string) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  error: string;
}) {
  const titleId = useId();
  const helpId = useId();
  const errorId = useId();

  const describedBy = error ? `${helpId} ${errorId}` : helpId;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
      className="w-full text-foreground"
    >
      <div className="grid grid-cols-1 gap-5">
        <div className="min-w-0">
          <label htmlFor={titleId} className={labelClass}>
            Document title
          </label>
          <Input
            id={titleId}
            type="text"
            value={title}
            maxLength={200}
            required
            autoFocus
            readOnly={saving}
            onChange={(event) => onTitleChange(event.target.value)}
            aria-describedby={describedBy}
            className="mt-1"
          />
          <p id={helpId} className={helpClass}>
            Only the display title changes. Original file stays unchanged.
          </p>
          {error ? (
            <p id={errorId} role="alert" className={`mt-1 ${errorClass}`}>
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save title'}
          </Button>
        </div>
      </div>
    </form>
  );
}
