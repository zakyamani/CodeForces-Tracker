import { type FormEvent, useEffect, useState } from "react";
import { ApiError, updateDailyReviewCap, updateItemStatus } from "../api";
import type { DailyQueue as DailyQueueData, ProblemHint, ReviewResult } from "../types";
import { ReviewCard } from "./ReviewCard";

interface DailyQueueProps {
  queue: DailyQueueData | null;
  loading: boolean;
  error: string | null;
  lastReview: ReviewResult | null;
  onRetry: () => void;
  onReviewed: (result: ReviewResult) => Promise<void>;
  onHintsUpdated: (itemId: number, hints: ProblemHint[]) => void;
  onSwitchToItems: () => void;
  onPromotedMastered: () => Promise<void>;
  onCapUpdated: () => Promise<void>;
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

export function DailyQueue({
  queue,
  loading,
  error,
  lastReview,
  onRetry,
  onReviewed,
  onHintsUpdated,
  onSwitchToItems,
  onPromotedMastered,
  onCapUpdated,
}: DailyQueueProps) {
  const [promoting, setPromoting] = useState(false);
  const [promoteError, setPromoteError] = useState<string | null>(null);
  const [promotedCode, setPromotedCode] = useState<string | null>(null);

  const [capInput, setCapInput] = useState(String(queue?.daily_review_cap ?? 3));
  const [savingCap, setSavingCap] = useState(false);
  const [capError, setCapError] = useState<string | null>(null);
  const [capSavedMsg, setCapSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (queue?.daily_review_cap !== undefined) {
      setCapInput(String(queue.daily_review_cap));
    }
  }, [queue?.daily_review_cap]);

  async function handleSaveCap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCapError(null);
    setCapSavedMsg(null);
    const parsed = Number(capInput.trim());
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
      setCapError("Daily cap must be an integer between 1 and 20.");
      return;
    }
    setSavingCap(true);
    try {
      await updateDailyReviewCap(parsed);
      await onCapUpdated();
      setCapSavedMsg(`Daily cap updated to ${parsed} problems/day.`);
    } catch (err) {
      setCapError(err instanceof ApiError ? err.message : "Failed to save daily cap.");
    } finally {
      setSavingCap(false);
    }
  }

  async function handleAcceptMastered(itemId: number, code: string) {
    setPromoting(true);
    setPromoteError(null);
    try {
      await updateItemStatus(itemId, "mastered");
      setPromotedCode(code);
      await onPromotedMastered();
    } catch (err) {
      setPromoteError(err instanceof ApiError ? err.message : "Failed to update status.");
    } finally {
      setPromoting(false);
    }
  }

  return (
    <section aria-labelledby="daily-queue-heading" className="space-y-5">
      <div className="rounded-lg border border-border-subtle bg-surface p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h2
              id="daily-queue-heading"
              className="text-base font-semibold tracking-tight text-ink-primary"
            >
              Daily Review Queue
            </h2>
            <p className="mt-0.5 text-sm text-ink-secondary">
              Due problems ordered by overdue days, lapses, and rating fit.
            </p>

            {queue && (
              <div className="mt-3 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
                <span className="rounded-md border border-accent/40 bg-accent-soft px-2.5 py-1 text-accent-hover">
                  Remaining quota: {queue.remaining_quota} / {queue.daily_review_cap}
                </span>
                <span className="rounded-md border border-border-subtle bg-surface-elevated px-2.5 py-1 text-ink-secondary">
                  Done today: {queue.reviewed_today}
                </span>
                <span className="rounded-md border border-border-subtle bg-surface-elevated px-2.5 py-1 text-ink-muted">
                  Total due: {queue.total_due}
                </span>
              </div>
            )}
          </div>

          <form
            onSubmit={handleSaveCap}
            className="flex flex-wrap items-end gap-2 lg:shrink-0"
            noValidate
          >
            <div>
              <label
                htmlFor="daily-review-cap"
                className="mb-1 block text-xs font-medium text-ink-secondary"
              >
                Daily cap (1-20)
              </label>
              <input
                id="daily-review-cap"
                type="number"
                inputMode="numeric"
                min={1}
                max={20}
                value={capInput}
                onChange={(e) => setCapInput(e.target.value)}
                disabled={savingCap}
                className="min-h-11 w-24 rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs tabular-nums text-ink-primary"
              />
            </div>
            <button
              type="submit"
              disabled={savingCap}
              className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs font-semibold text-ink-primary transition-colors hover:border-accent hover:text-accent-hover disabled:opacity-60"
            >
              {savingCap ? "Saving..." : "Save Cap"}
            </button>
          </form>
        </div>

        {capError && (
          <p role="alert" className="mt-2.5 text-xs text-red-300">
            {capError}
          </p>
        )}
        {capSavedMsg && (
          <p role="status" className="mt-2.5 text-xs text-accent-hover">
            {capSavedMsg}
          </p>
        )}
      </div>

      {lastReview && (
        <div
          role="status"
          className="rounded-lg border border-accent/40 bg-accent-soft p-4 text-sm text-green-200"
        >
          <p>
            Review for <span className="font-mono font-semibold">{lastReview.item.code}</span>{" "}
            saved (q_eff = {lastReview.quality_eff}, new interval{" "}
            {lastReview.new_interval_days} days, next due{" "}
            {formatDueDate(lastReview.next_due_at)}).
          </p>

          {lastReview.suggest_mastered && promotedCode !== lastReview.item.code && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className="text-xs text-green-100">
                This problem qualifies for Mastered (rep &ge; 4, interval &ge; 45 days, full code q &ge; 4).
              </span>
              <button
                type="button"
                disabled={promoting}
                onClick={() =>
                  void handleAcceptMastered(lastReview.item.id, lastReview.item.code)
                }
                className="min-h-11 rounded-md bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60 sm:min-h-9"
              >
                {promoting ? "Updating..." : "Mark as Mastered"}
              </button>
            </div>
          )}

          {promotedCode === lastReview.item.code && (
            <p className="mt-2 text-xs font-medium text-accent-hover">
              {promotedCode} marked as Mastered.
            </p>
          )}

          {promoteError && (
            <p role="alert" className="mt-2 text-xs text-red-200">
              {promoteError}
            </p>
          )}
        </div>
      )}

      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-border-subtle bg-surface p-8 text-center text-sm text-ink-secondary"
        >
          Loading daily review queue...
        </div>
      )}

      {!loading && error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/40 p-6"
        >
          <p className="text-sm font-medium text-red-200">
            Failed to load review queue.
          </p>
          <p className="mt-1 text-sm text-red-300/90">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 min-h-11 rounded-md border border-red-400/50 bg-red-950/80 px-4 py-2 text-sm font-medium text-red-100 hover:bg-red-900/80"
          >
            Try Again
          </button>
        </div>
      )}

      {!loading && !error && queue && queue.remaining_quota === 0 && (
        <div className="rounded-lg border border-accent/35 bg-surface p-8 text-center">
          <p className="text-base font-semibold text-accent-hover">
            Daily review quota complete ({queue.reviewed_today} / {queue.daily_review_cap} problems).
          </p>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Come back tomorrow for your next spaced repetition session, or manage problems and hints in Problems.
          </p>
          <button
            type="button"
            onClick={onSwitchToItems}
            className="mt-4 min-h-11 rounded-md border border-border-strong bg-surface-elevated px-4 py-2 text-sm font-medium text-ink-primary hover:border-accent hover:text-accent-hover"
          >
            Open Problems
          </button>
        </div>
      )}

      {!loading && !error && queue && queue.remaining_quota > 0 && queue.items.length === 0 && (
        <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center">
          <p className="text-sm font-medium text-ink-primary">
            No problems due right now.
          </p>
          <p className="mt-1 text-sm text-ink-secondary">
            Add a problem manually via Quick-Add or run Sync Now from Codeforces to fill your queue.
          </p>
          <button
            type="button"
            onClick={onSwitchToItems}
            className="mt-4 min-h-11 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:bg-accent-hover"
          >
            Add Problems
          </button>
        </div>
      )}

      {!loading && !error && queue && queue.items.length > 0 && (
        <div className="space-y-4">
          {queue.items.map((item) => (
            <ReviewCard
              key={item.id}
              item={item}
              onReviewed={onReviewed}
              onHintsUpdated={onHintsUpdated}
            />
          ))}
        </div>
      )}
    </section>
  );
}
