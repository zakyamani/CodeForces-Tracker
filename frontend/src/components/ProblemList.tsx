import { type FormEvent, useState } from "react";
import { ApiError, submitReview, updateItem } from "../api";
import {
  PLATFORM_LABELS,
  QUALITY_OPTIONS,
  ROOT_CAUSE_LABELS,
  ROOT_CAUSE_OPTIONS,
  SOURCE_LABELS,
  STATUS_LABELS,
  type ReviewResult,
  type RootCause,
  type UpsolveItem,
} from "../types";
import { HintEditor } from "./HintEditor";

interface ProblemListProps {
  items: UpsolveItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onHintsChanged?: () => void;
  onItemUpdated?: () => Promise<void> | void;
  onQuickReviewed?: (result: ReviewResult) => Promise<void> | void;
}

function formatAddedAt(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  return new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatDueDate(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  return new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function ProblemList({
  items,
  loading,
  error,
  onRetry,
  onHintsChanged,
  onItemUpdated,
  onQuickReviewed,
}: ProblemListProps) {
  const [expandedHintIds, setExpandedHintIds] = useState<number[]>([]);

  // Inline Post-Mortem edit state
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  const [editRootCause, setEditRootCause] = useState<RootCause | "">("");
  const [editPitfallNote, setEditPitfallNote] = useState("");
  const [savingPostMortem, setSavingPostMortem] = useState(false);
  const [postMortemError, setPostMortemError] = useState<string | null>(null);

  // Inline Quick Full-Code Review state for newly AC items
  const [quickReviewItemId, setQuickReviewItemId] = useState<number | null>(null);
  const [quickQuality, setQuickQuality] = useState<number | null>(4);
  const [quickMinutes, setQuickMinutes] = useState("");
  const [quickNotes, setQuickNotes] = useState("");
  const [submittingQuickReview, setSubmittingQuickReview] = useState(false);
  const [quickReviewError, setQuickReviewError] = useState<string | null>(null);
  const [quickReviewSuccess, setQuickReviewSuccess] = useState<string | null>(null);

  function toggleHintPanel(itemId: number) {
    setExpandedHintIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  }

  function openPostMortemEditor(item: UpsolveItem) {
    if (editingItemId === item.id) {
      setEditingItemId(null);
      setPostMortemError(null);
      return;
    }
    setEditingItemId(item.id);
    setEditRootCause(item.root_cause ?? "");
    setEditPitfallNote(item.pitfall_note ?? "");
    setPostMortemError(null);
  }

  async function handleSavePostMortem(event: FormEvent<HTMLFormElement>, itemId: number) {
    event.preventDefault();
    setSavingPostMortem(true);
    setPostMortemError(null);
    try {
      await updateItem(itemId, {
        root_cause: editRootCause === "" ? null : editRootCause,
        pitfall_note: editPitfallNote.trim(),
      });
      setEditingItemId(null);
      await onItemUpdated?.();
    } catch (err) {
      setPostMortemError(
        err instanceof ApiError ? err.message : "Failed to save post-mortem."
      );
    } finally {
      setSavingPostMortem(false);
    }
  }

  function openQuickReview(itemId: number) {
    if (quickReviewItemId === itemId) {
      setQuickReviewItemId(null);
      setQuickReviewError(null);
      return;
    }
    setQuickReviewItemId(itemId);
    setQuickQuality(4);
    setQuickMinutes("");
    setQuickNotes("");
    setQuickReviewError(null);
  }

  async function handleSubmitQuickReview(
    event: FormEvent<HTMLFormElement>,
    item: UpsolveItem
  ) {
    event.preventDefault();
    setQuickReviewError(null);
    if (quickQuality === null) {
      setQuickReviewError("Select a quality score (0 to 5) first.");
      return;
    }
    let parsedMinutes: number | null = null;
    if (quickMinutes.trim() !== "") {
      const numeric = Number(quickMinutes.trim());
      if (!Number.isInteger(numeric) || numeric < 0 || numeric > 600) {
        setQuickReviewError("Duration must be an integer between 0 and 600 minutes.");
        return;
      }
      parsedMinutes = numeric;
    }

    setSubmittingQuickReview(true);
    try {
      const result = await submitReview(item.id, {
        review_mode: "full_code",
        quality_raw: quickQuality,
        hints_used: 0,
        used_solution_outline: false,
        solve_minutes: parsedMinutes,
        notes: quickNotes.trim(),
      });
      setQuickReviewItemId(null);
      setQuickReviewSuccess(
        `Full-code review for ${item.code} saved (new interval ${result.new_interval_days} days, next due ${formatDueDate(result.next_due_at)}).`
      );
      await onQuickReviewed?.(result);
    } catch (err) {
      setQuickReviewError(
        err instanceof ApiError ? err.message : "Failed to log full-code review."
      );
    } finally {
      setSubmittingQuickReview(false);
    }
  }

  return (
    <section aria-labelledby="problem-list-heading" className="min-w-0">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2
            id="problem-list-heading"
            className="text-base font-semibold tracking-tight text-ink-primary"
          >
            Saved Problems
          </h2>
          <p className="mt-0.5 text-sm text-ink-secondary">
            Ordered by most recently added.
          </p>
        </div>
        {!loading && !error && (
          <span className="font-mono text-xs tabular-nums text-ink-muted">
            {items.length} {items.length === 1 ? "problem" : "problems"}
          </span>
        )}
      </div>

      {quickReviewSuccess && (
        <div
          role="status"
          className="mb-4 rounded-md border border-accent/40 bg-accent-soft px-3.5 py-2.5 text-xs text-green-200"
        >
          {quickReviewSuccess}
        </div>
      )}

      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-border-subtle bg-surface p-8 text-center text-sm text-ink-secondary"
        >
          Loading saved problems from SQLite...
        </div>
      )}

      {!loading && error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/40 p-6"
        >
          <p className="text-sm font-medium text-red-200">
            Failed to load saved problems.
          </p>
          <p className="mt-1 text-sm text-red-300/90">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 min-h-11 rounded-md border border-red-400/50 bg-red-950/80 px-4 py-2 text-sm font-medium text-red-100 transition-colors hover:bg-red-900/80 active:bg-red-950"
          >
            Try Again
          </button>
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center">
          <p className="text-sm font-medium text-ink-primary">
            No matching problems found.
          </p>
          <p className="mt-1 text-sm text-ink-secondary">
            Add a problem via Quick-Add, sync your Codeforces handle, or adjust the filters above.
          </p>
        </div>
      )}

      {!loading && !error && items.length > 0 && (
        <ul className="space-y-3">
          {items.map((item) => {
            const hintsOpen = expandedHintIds.includes(item.id);
            const postMortemOpen = editingItemId === item.id;
            const quickReviewOpen = quickReviewItemId === item.id;
            const showAcPrompt =
              item.first_ac_at !== null &&
              (item.status === "to_upsolve" || item.status === "reviewing");

            return (
              <li
                key={item.id}
                className="rounded-lg border border-border-subtle bg-surface p-4 transition-colors hover:border-border-strong sm:p-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3.5">
                    <span className="shrink-0 rounded-md border border-border-strong bg-surface-elevated px-2.5 py-1.5 font-mono text-sm font-semibold tabular-nums text-accent-hover">
                      {item.code}
                    </span>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-11 items-center gap-1.5 break-words text-base font-semibold text-ink-primary underline-offset-4 transition-colors hover:text-accent-hover hover:underline sm:min-h-0"
                        >
                          <span>{item.name}</span>
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 16 16"
                            fill="none"
                            aria-hidden="true"
                            className="shrink-0 text-ink-muted"
                          >
                            <path
                              d="M6.5 3.5H3.5V12.5H12.5V9.5M9.5 3.5H12.5V6.5M12.5 3.5L7 9"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </a>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded-md border border-accent/35 bg-accent-soft px-2 py-0.5 font-medium text-accent-hover">
                          {STATUS_LABELS[item.status]}
                        </span>

                        <span className="rounded-md border border-border-subtle bg-surface-elevated px-2 py-0.5 text-ink-secondary">
                          {SOURCE_LABELS[item.source]}
                        </span>

                        {item.platform !== "codeforces" && (
                          <span className="rounded-md border border-border-strong bg-canvas px-2 py-0.5 font-mono text-ink-primary">
                            {PLATFORM_LABELS[item.platform]}
                          </span>
                        )}

                        <span className="rounded-md border border-border-subtle bg-surface-elevated px-2 py-0.5 font-mono tabular-nums text-ink-secondary">
                          {item.rating !== null ? `Rating ${item.rating}` : "Unrated"}
                        </span>

                        {(item.time_limit_ms !== null || item.memory_limit_mb !== null) && (
                          <span className="rounded-md border border-border-subtle bg-canvas px-2 py-0.5 font-mono tabular-nums text-ink-muted">
                            {item.time_limit_ms !== null
                              ? `${(item.time_limit_ms / 1000).toFixed(1).replace(/\.0$/, "")}s`
                              : ""}
                            {item.time_limit_ms !== null && item.memory_limit_mb !== null
                              ? " / "
                              : ""}
                            {item.memory_limit_mb !== null ? `${item.memory_limit_mb}MB` : ""}
                          </span>
                        )}

                        {item.root_cause && (
                          <span className="rounded-md border border-border-subtle bg-surface-elevated px-2 py-0.5 text-ink-secondary">
                            {ROOT_CAUSE_LABELS[item.root_cause]}
                          </span>
                        )}

                        {item.next_due_at && (
                          <span className="rounded-md border border-border-subtle bg-surface-elevated px-2 py-0.5 font-mono tabular-nums text-ink-muted">
                            Due: {formatDueDate(item.next_due_at)}
                          </span>
                        )}
                      </div>

                      {showAcPrompt && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2.5 rounded-md border border-accent/50 bg-accent-soft px-3 py-2 text-xs text-green-200">
                          <span className="font-medium text-green-300">
                            Recently solved (AC), ready to log as a review
                          </span>
                          <button
                            type="button"
                            aria-expanded={quickReviewOpen}
                            onClick={() => openQuickReview(item.id)}
                            className="min-h-11 rounded-md bg-accent px-3 py-1 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover sm:min-h-8"
                          >
                            {quickReviewOpen ? "Close Review Form" : "Log Full Code Review"}
                          </button>
                        </div>
                      )}

                      {item.tags.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {item.tags.slice(0, 5).map((tag) => (
                            <span
                              key={tag}
                              className="rounded border border-border-subtle bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink-muted"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-col sm:items-end">
                    <time
                      dateTime={item.created_at}
                      className="shrink-0 font-mono text-xs tabular-nums text-ink-muted"
                    >
                      {formatAddedAt(item.created_at)}
                    </time>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        aria-expanded={postMortemOpen}
                        onClick={() => openPostMortemEditor(item)}
                        className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-accent hover:text-ink-primary sm:min-h-8"
                      >
                        {postMortemOpen ? "Close Post-Mortem" : "Edit Post-Mortem"}
                      </button>
                      <button
                        type="button"
                        aria-expanded={hintsOpen}
                        onClick={() => toggleHintPanel(item.id)}
                        className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-accent hover:text-ink-primary sm:min-h-8"
                      >
                        {hintsOpen ? "Close Hints" : "Manage Hints"}
                      </button>
                    </div>
                  </div>
                </div>

                {item.pitfall_note && !postMortemOpen && (
                  <p className="mt-3.5 border-t border-border-subtle pt-3 text-sm leading-relaxed text-ink-secondary">
                    {item.pitfall_note}
                  </p>
                )}

                {postMortemOpen && (
                  <form
                    onSubmit={(e) => void handleSavePostMortem(e, item.id)}
                    className="mt-3.5 space-y-3 rounded-md border border-border-subtle bg-canvas p-3.5 sm:p-4"
                    noValidate
                  >
                    <h3 className="text-xs font-semibold text-ink-secondary">
                      Edit Post-Mortem ({item.code})
                    </h3>
                    <div>
                      <label
                        htmlFor={`pm-root-cause-${item.id}`}
                        className="mb-1 block text-xs font-medium text-ink-secondary"
                      >
                        Root Cause
                      </label>
                      <select
                        id={`pm-root-cause-${item.id}`}
                        value={editRootCause}
                        onChange={(e) => setEditRootCause(e.target.value as RootCause | "")}
                        disabled={savingPostMortem}
                        className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
                      >
                        <option value="">Not specified</option>
                        {ROOT_CAUSE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor={`pm-pitfall-${item.id}`}
                        className="mb-1 block text-xs font-medium text-ink-secondary"
                      >
                        Pitfall / Counterexample Note
                      </label>
                      <textarea
                        id={`pm-pitfall-${item.id}`}
                        rows={2}
                        value={editPitfallNote}
                        onChange={(e) => setEditPitfallNote(e.target.value)}
                        placeholder="Record pitfalls, edge cases, or why you missed it during the contest."
                        disabled={savingPostMortem}
                        className="w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted"
                      />
                    </div>

                    {postMortemError && (
                      <p role="alert" className="text-xs text-red-300">
                        {postMortemError}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        disabled={savingPostMortem}
                        className="min-h-11 rounded-md bg-accent px-3.5 py-2 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60 sm:min-h-9"
                      >
                        {savingPostMortem ? "Saving..." : "Save Post-Mortem"}
                      </button>
                      <button
                        type="button"
                        disabled={savingPostMortem}
                        onClick={() => setEditingItemId(null)}
                        className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs font-medium text-ink-secondary hover:text-ink-primary sm:min-h-9"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {quickReviewOpen && (
                  <form
                    onSubmit={(e) => void handleSubmitQuickReview(e, item)}
                    className="mt-3.5 space-y-3 rounded-md border border-accent/40 bg-canvas p-3.5 sm:p-4"
                    noValidate
                  >
                    <h3 className="text-xs font-semibold text-accent-hover">
                      Log Full Code Review ({item.code})
                    </h3>

                    <fieldset>
                      <legend className="mb-1.5 text-xs font-medium text-ink-secondary">
                        Quality Score (0 to 5)
                      </legend>
                      <div className="grid grid-cols-6 gap-2">
                        {QUALITY_OPTIONS.map((opt) => (
                          <button
                            key={opt.score}
                            type="button"
                            aria-pressed={quickQuality === opt.score}
                            onClick={() => setQuickQuality(opt.score)}
                            disabled={submittingQuickReview}
                            className={`min-h-11 rounded-md border font-mono text-xs font-semibold tabular-nums transition-colors ${
                              quickQuality === opt.score
                                ? "border-accent bg-accent text-accent-ink"
                                : "border-border-strong bg-surface-elevated text-ink-primary hover:border-ink-muted"
                            }`}
                          >
                            {opt.short}
                          </button>
                        ))}
                      </div>
                    </fieldset>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[160px_1fr]">
                      <div>
                        <label
                          htmlFor={`qr-minutes-${item.id}`}
                          className="mb-1 block text-xs font-medium text-ink-secondary"
                        >
                          Duration (min, optional)
                        </label>
                        <input
                          id={`qr-minutes-${item.id}`}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={600}
                          value={quickMinutes}
                          onChange={(e) => setQuickMinutes(e.target.value)}
                          placeholder="25"
                          disabled={submittingQuickReview}
                          className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs tabular-nums text-ink-primary placeholder:text-ink-muted"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`qr-notes-${item.id}`}
                          className="mb-1 block text-xs font-medium text-ink-secondary"
                        >
                          Review Notes (optional)
                        </label>
                        <input
                          id={`qr-notes-${item.id}`}
                          type="text"
                          value={quickNotes}
                          onChange={(e) => setQuickNotes(e.target.value)}
                          placeholder="AC after re-implementing from scratch."
                          disabled={submittingQuickReview}
                          className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted"
                        />
                      </div>
                    </div>

                    {quickReviewError && (
                      <p role="alert" className="text-xs text-red-300">
                        {quickReviewError}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        disabled={submittingQuickReview}
                        className="min-h-11 rounded-md bg-accent px-3.5 py-2 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60 sm:min-h-9"
                      >
                        {submittingQuickReview ? "Saving..." : "Save Full Code Review"}
                      </button>
                      <button
                        type="button"
                        disabled={submittingQuickReview}
                        onClick={() => setQuickReviewItemId(null)}
                        className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs font-medium text-ink-secondary hover:text-ink-primary sm:min-h-9"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {hintsOpen && (
                  <HintEditor itemId={item.id} onChanged={onHintsChanged} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
