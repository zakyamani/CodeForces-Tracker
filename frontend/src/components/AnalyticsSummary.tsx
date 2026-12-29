import {
  ROOT_CAUSE_LABELS,
  type AnalyticsSummary as AnalyticsSummaryData,
  type RootCause,
} from "../types";

interface AnalyticsSummaryProps {
  summary: AnalyticsSummaryData | null;
  activeRootCause: RootCause | "";
  activeTag: string;
  onSelectRootCause: (rc: RootCause | "") => void;
  onSelectTag: (tag: string) => void;
}

export function AnalyticsSummary({
  summary,
  activeRootCause,
  activeTag,
  onSelectRootCause,
  onSelectTag,
}: AnalyticsSummaryProps) {
  if (!summary) {
    return null;
  }

  const assignedRootCauses = summary.root_cause_counts.filter(
    (entry): entry is { root_cause: RootCause; count: number } =>
      entry.root_cause !== null
  );
  const maxRootCauseCount = assignedRootCauses.reduce(
    (max, item) => Math.max(max, item.count),
    1
  );

  return (
    <section
      aria-labelledby="analytics-summary-heading"
      className="mb-6 rounded-lg border border-border-subtle bg-surface p-4 sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-border-subtle pb-3">
        <div>
          <h2
            id="analytics-summary-heading"
            className="text-base font-semibold tracking-tight text-ink-primary"
          >
            Weakness &amp; Activity Summary
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Click a root cause or tag below to filter your problem list.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 font-mono text-xs tabular-nums">
          <span className="rounded-md border border-accent/40 bg-accent-soft px-2.5 py-1 text-accent-hover">
            7-day reviews: {summary.reviews_last_7_days}
          </span>
          <span className="rounded-md border border-border-subtle bg-surface-elevated px-2.5 py-1 text-ink-secondary">
            To Upsolve: {summary.status_counts.to_upsolve}
          </span>
          <span className="rounded-md border border-border-subtle bg-surface-elevated px-2.5 py-1 text-ink-secondary">
            Reviewing: {summary.status_counts.reviewing}
          </span>
          <span className="rounded-md border border-border-subtle bg-surface-elevated px-2.5 py-1 text-ink-muted">
            Mastered: {summary.status_counts.mastered}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div>
          <h3 className="mb-2.5 text-xs font-semibold text-ink-secondary">
            Root Cause Distribution
          </h3>
          {assignedRootCauses.length === 0 ? (
            <p className="rounded-md border border-dashed border-border-subtle bg-canvas px-3 py-3 text-xs text-ink-muted">
              No root causes recorded yet. Assign a root cause via Quick-Add or Edit Post-Mortem to track failure patterns.
            </p>
          ) : (
            <ul className="space-y-2">
              {assignedRootCauses.map((entry) => {
                const isSelected = activeRootCause === entry.root_cause;
                const widthPercent = Math.max(
                  12,
                  Math.round((entry.count / maxRootCauseCount) * 100)
                );
                return (
                  <li key={entry.root_cause}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() =>
                        onSelectRootCause(isSelected ? "" : entry.root_cause)
                      }
                      className={`min-h-11 w-full rounded-md border px-3 py-2 text-left transition-colors ${
                        isSelected
                          ? "border-accent bg-accent-soft"
                          : "border-border-subtle bg-canvas hover:border-border-strong"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className={
                            isSelected
                              ? "font-semibold text-accent-hover"
                              : "font-medium text-ink-primary"
                          }
                        >
                          {ROOT_CAUSE_LABELS[entry.root_cause]}
                        </span>
                        <span className="font-mono tabular-nums text-ink-secondary">
                          {entry.count} {entry.count === 1 ? "problem" : "problems"}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${widthPercent}%` }}
                        />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div>
          <h3 className="mb-2.5 text-xs font-semibold text-ink-secondary">
            Top Unresolved Tags &amp; Lapses
          </h3>
          {summary.top_weak_tags.length === 0 ? (
            <p className="rounded-md border border-dashed border-border-subtle bg-canvas px-3 py-3 text-xs text-ink-muted">
              No unresolved tagged problems yet. Sync your Codeforces handle to populate problem tags automatically.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {summary.top_weak_tags.map((item) => {
                const isSelected = activeTag.toLowerCase() === item.tag.toLowerCase();
                return (
                  <button
                    key={item.tag}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onSelectTag(isSelected ? "" : item.tag)}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-3 py-1.5 text-xs transition-colors ${
                      isSelected
                        ? "border-accent bg-accent-soft text-accent-hover"
                        : "border-border-subtle bg-canvas text-ink-primary hover:border-border-strong"
                    }`}
                  >
                    <span className="font-mono font-medium">{item.tag}</span>
                    <span className="font-mono text-[11px] tabular-nums text-ink-secondary">
                      {item.unresolved_count}
                      {item.total_lapses > 0 ? ` · ${item.total_lapses} lapses` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
