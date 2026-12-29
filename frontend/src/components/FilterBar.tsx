import {
  EMPTY_FILTERS,
  ROOT_CAUSE_OPTIONS,
  SOURCE_LABELS,
  STATUS_LABELS,
  type ItemFilters,
  type ItemSource,
  type ItemStatus,
  type RootCause,
} from "../types";

interface FilterBarProps {
  filters: ItemFilters;
  availableTags: string[];
  onChange: (next: ItemFilters) => void;
  rangeError: string | null;
}

const STATUS_OPTIONS: ItemStatus[] = ["to_upsolve", "reviewing", "mastered", "archived"];
const SOURCE_OPTIONS: ItemSource[] = ["auto_contest", "auto_practice", "manual", "companion"];

export function FilterBar({
  filters,
  availableTags,
  onChange,
  rangeError,
}: FilterBarProps) {
  const hasActiveFilter =
    filters.status !== "" ||
    filters.source !== "" ||
    filters.root_cause !== "" ||
    filters.tag !== "" ||
    filters.min_rating.trim() !== "" ||
    filters.max_rating.trim() !== "";

  return (
    <section
      aria-label="Filter problems"
      className="mb-4 rounded-lg border border-border-subtle bg-surface p-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <div>
          <label
            htmlFor="filter-status"
            className="mb-1 block text-xs font-medium text-ink-secondary"
          >
            Status
          </label>
          <select
            id="filter-status"
            value={filters.status}
            onChange={(e) =>
              onChange({ ...filters, status: e.target.value as ItemStatus | "" })
            }
            className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
          >
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="filter-source"
            className="mb-1 block text-xs font-medium text-ink-secondary"
          >
            Source
          </label>
          <select
            id="filter-source"
            value={filters.source}
            onChange={(e) =>
              onChange({ ...filters, source: e.target.value as ItemSource | "" })
            }
            className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
          >
            <option value="">All sources</option>
            {SOURCE_OPTIONS.map((src) => (
              <option key={src} value={src}>
                {SOURCE_LABELS[src]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="filter-root-cause"
            className="mb-1 block text-xs font-medium text-ink-secondary"
          >
            Root Cause
          </label>
          <select
            id="filter-root-cause"
            value={filters.root_cause}
            onChange={(e) =>
              onChange({ ...filters, root_cause: e.target.value as RootCause | "" })
            }
            className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
          >
            <option value="">All root causes</option>
            {ROOT_CAUSE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="filter-tag"
            className="mb-1 block text-xs font-medium text-ink-secondary"
          >
            Tag
          </label>
          <select
            id="filter-tag"
            value={filters.tag}
            onChange={(e) => onChange({ ...filters, tag: e.target.value })}
            className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs text-ink-primary"
          >
            <option value="">All tags</option>
            {availableTags.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="filter-min-rating"
            className="mb-1 block text-xs font-medium text-ink-secondary"
          >
            Min Rating
          </label>
          <input
            id="filter-min-rating"
            type="number"
            inputMode="numeric"
            min={800}
            max={3500}
            step={100}
            value={filters.min_rating}
            onChange={(e) => onChange({ ...filters, min_rating: e.target.value })}
            placeholder="800"
            className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs tabular-nums text-ink-primary placeholder:text-ink-muted"
          />
        </div>

        <div>
          <label
            htmlFor="filter-max-rating"
            className="mb-1 block text-xs font-medium text-ink-secondary"
          >
            Max Rating
          </label>
          <input
            id="filter-max-rating"
            type="number"
            inputMode="numeric"
            min={800}
            max={3500}
            step={100}
            value={filters.max_rating}
            onChange={(e) => onChange({ ...filters, max_rating: e.target.value })}
            placeholder="3500"
            className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs tabular-nums text-ink-primary placeholder:text-ink-muted"
          />
        </div>
      </div>

      {rangeError && (
        <p role="alert" className="mt-2.5 text-xs text-red-300">
          {rangeError}
        </p>
      )}

      {hasActiveFilter && (
        <div className="mt-3 flex justify-end border-t border-border-subtle pt-3">
          <button
            type="button"
            onClick={() => onChange(EMPTY_FILTERS)}
            className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-accent hover:text-ink-primary sm:min-h-9"
          >
            Reset Filters
          </button>
        </div>
      )}
    </section>
  );
}
