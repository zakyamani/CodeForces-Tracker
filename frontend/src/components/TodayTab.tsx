import { type FormEvent, useEffect, useState } from "react";
import { ApiError, updateTargetRating } from "../api";
import {
  RECOMMENDATION_MODE_LABELS,
  type AnalyticsSummary,
  type DailyQueue,
  type RecommendationListResponse,
  type SyncState,
} from "../types";
import { UpcomingContestsPanel } from "./UpcomingContestsPanel";

interface TodayTabProps {
  syncState: SyncState | null;
  queue: DailyQueue | null;
  summary: AnalyticsSummary | null;
  recs: RecommendationListResponse | null;
  generating: boolean;
  onGenerateRecs: () => Promise<void>;
  onGoToQueue: () => void;
  onGoToRecommend: () => void;
  onGoToDiagnose: () => void;
  onTargetUpdated: (targetRating: number) => void;
}

export function TodayTab({
  syncState,
  queue,
  summary,
  recs,
  generating,
  onGenerateRecs,
  onGoToQueue,
  onGoToRecommend,
  onGoToDiagnose,
  onTargetUpdated,
}: TodayTabProps) {
  const currentRating = syncState?.current_rating ?? null;
  const targetRating = syncState?.target_rating ?? recs?.target_rating ?? 1600;
  const [targetInput, setTargetInput] = useState(String(targetRating));
  const [savingTarget, setSavingTarget] = useState(false);
  const [targetMsg, setTargetMsg] = useState<string | null>(null);
  const [targetErr, setTargetErr] = useState<string | null>(null);

  useEffect(() => {
    setTargetInput(String(targetRating));
  }, [targetRating]);

  async function handleSaveTarget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTargetMsg(null);
    setTargetErr(null);
    const parsed = Number(targetInput.trim());
    if (!Number.isInteger(parsed) || parsed < 800 || parsed > 3500) {
      setTargetErr("Target rating must be between 800 and 3500.");
      return;
    }
    setSavingTarget(true);
    try {
      await updateTargetRating(parsed);
      onTargetUpdated(parsed);
      setTargetMsg(`Target updated to ${parsed}.`);
    } catch (err) {
      setTargetErr(err instanceof ApiError ? err.message : "Failed to save target rating.");
    } finally {
      setSavingTarget(false);
    }
  }

  const progressPct =
    currentRating !== null && targetRating > 0
      ? Math.max(4, Math.min(100, Math.round((currentRating / targetRating) * 100)))
      : 0;

  const weaknessRecs = recs?.items.filter((r) => r.mode === "weakness_attack") ?? [];
  const speedRecs = recs?.items.filter((r) => r.mode === "speed_drill") ?? [];
  const stretchRecs = recs?.items.filter((r) => r.mode === "stretch") ?? [];

  return (
    <section aria-labelledby="today-heading" className="space-y-10">
      {/* Open Typographic Command Header */}
      <div className="space-y-6 border-b border-border-subtle pb-8">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 flex-1">
            <h2
              id="today-heading"
              className="text-xs font-medium uppercase tracking-wider text-ink-muted"
            >
              Today&apos;s Training Plan
            </h2>
            {currentRating !== null ? (
              <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-mono text-3xl font-semibold tracking-tight tabular-nums text-ink-primary">
                  {currentRating}
                </span>
                <span className="font-mono text-sm text-ink-muted">
                  / {targetRating}
                </span>
                {targetRating > currentRating && (
                  <span className="font-mono text-xs tabular-nums text-accent-hover">
                    +{targetRating - currentRating} to goal
                  </span>
                )}
              </div>
            ) : (
              <p className="mt-2 text-sm text-ink-secondary">
                Sync your Codeforces handle above to track rating progress.
              </p>
            )}
            <div className="mt-3 h-1 w-full max-w-sm overflow-hidden rounded-full bg-surface-elevated">
              <div
                className="h-full rounded-full bg-accent transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          <form
            onSubmit={handleSaveTarget}
            className="flex flex-wrap items-end gap-2 sm:shrink-0"
            noValidate
          >
            <div>
              <label
                htmlFor="target-rating-input"
                className="mb-1 block text-[11px] font-medium text-ink-muted"
              >
                Target
              </label>
              <input
                id="target-rating-input"
                type="number"
                inputMode="numeric"
                min={800}
                max={3500}
                step={100}
                value={targetInput}
                onChange={(e) => setTargetInput(e.target.value)}
                disabled={savingTarget}
                className="min-h-11 w-24 rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink-primary sm:min-h-8"
              />
            </div>
            <button
              type="submit"
              disabled={savingTarget}
              className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:border-ink-secondary disabled:opacity-60 sm:min-h-8"
            >
              {savingTarget ? "Saving..." : "Set"}
            </button>
          </form>
        </div>

        {(targetErr || targetMsg) && (
          <div>
            {targetErr && (
              <p role="alert" className="text-xs text-red-300">
                {targetErr}
              </p>
            )}
            {targetMsg && (
              <p role="status" className="text-xs text-accent-hover">
                {targetMsg}
              </p>
            )}
          </div>
        )}

        {/* Quiet typographic KPI row */}
        <div className="grid grid-cols-2 gap-6 pt-1 sm:grid-cols-4">
          <div>
            <span className="block text-xs text-ink-muted">SR Quota Left</span>
            <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-accent-hover">
              {queue ? `${queue.remaining_quota}/${queue.daily_review_cap}` : "-"}
            </span>
          </div>
          <div>
            <span className="block text-xs text-ink-muted">Done Today</span>
            <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {queue ? queue.reviewed_today : "-"}
            </span>
          </div>
          <div>
            <span className="block text-xs text-ink-muted">7-Day Reviews</span>
            <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {summary ? summary.reviews_last_7_days : "-"}
            </span>
          </div>
          <div>
            <span className="block text-xs text-ink-muted">Upsolve Backlog</span>
            <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {summary ? summary.status_counts.to_upsolve : "-"}
            </span>
          </div>
        </div>
      </div>

      {/* 4-Slot Daily Recipe */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold tracking-tight text-ink-primary">
            Daily Recipe
          </h3>
          <button
            type="button"
            disabled={generating || (recs !== null && recs.catalog_count === 0)}
            onClick={() => void onGenerateRecs()}
            className="min-h-11 rounded-md bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-60 sm:min-h-8"
          >
            {generating ? "Generating..." : "Generate Plan"}
          </button>
        </div>

        {recs && recs.catalog_count === 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-strong bg-surface p-4 text-xs text-ink-secondary">
            <span>
              Sync the Codeforces catalog in Diagnose once to unlock daily recommendations.
            </span>
            <button
              type="button"
              onClick={onGoToDiagnose}
              className="min-h-11 rounded-md border border-border-strong px-3 py-1.5 font-medium text-ink-primary hover:border-ink-secondary sm:min-h-8"
            >
              Open Diagnose
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Slot 1 */}
          <div className="rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-ink-secondary">
                01 · SR &amp; Upsolve
              </span>
              <button
                type="button"
                onClick={onGoToQueue}
                className="text-xs text-ink-muted hover:text-ink-primary"
              >
                Open Queue
              </button>
            </div>
            {queue && queue.items.length > 0 ? (
              <ul className="mt-3 divide-y divide-border-subtle border-t border-border-subtle">
                {queue.items.slice(0, 2).map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <span className="min-w-0 truncate text-ink-primary">
                      <span className="mr-2 font-mono text-ink-muted">{item.code}</span>
                      {item.name}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-ink-muted">
                      {item.rating ?? "-"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-ink-muted">No reviews remaining today.</p>
            )}
          </div>

          {/* Slot 2 */}
          <div className="rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-ink-secondary">
                02 · {RECOMMENDATION_MODE_LABELS.weakness_attack}
              </span>
              <button
                type="button"
                onClick={onGoToRecommend}
                className="text-xs text-ink-muted hover:text-ink-primary"
              >
                View All
              </button>
            </div>
            {weaknessRecs.length > 0 ? (
              <ul className="mt-3 divide-y divide-border-subtle border-t border-border-subtle">
                {weaknessRecs.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 truncate text-ink-primary hover:text-accent-hover hover:underline"
                    >
                      <span className="mr-2 font-mono text-ink-muted">{item.code}</span>
                      {item.name}
                    </a>
                    <span className="shrink-0 font-mono tabular-nums text-ink-muted">
                      {item.rating}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-ink-muted">
                Generate plan to pick weakness problems.
              </p>
            )}
          </div>

          {/* Slot 3 */}
          <div className="rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-ink-secondary">
                03 · {RECOMMENDATION_MODE_LABELS.speed_drill}
              </span>
              <button
                type="button"
                onClick={onGoToRecommend}
                className="text-xs text-ink-muted hover:text-ink-primary"
              >
                View All
              </button>
            </div>
            {speedRecs.length > 0 ? (
              <ul className="mt-3 divide-y divide-border-subtle border-t border-border-subtle">
                {speedRecs.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 truncate text-ink-primary hover:text-accent-hover hover:underline"
                    >
                      <span className="mr-2 font-mono text-ink-muted">{item.code}</span>
                      {item.name}
                    </a>
                    <span className="shrink-0 font-mono tabular-nums text-ink-muted">
                      {item.rating}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-ink-muted">
                Generate plan to pick a speed drill.
              </p>
            )}
          </div>

          {/* Slot 4 */}
          <div className="rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-ink-secondary">
                04 · {RECOMMENDATION_MODE_LABELS.stretch}
              </span>
              <button
                type="button"
                onClick={onGoToRecommend}
                className="text-xs text-ink-muted hover:text-ink-primary"
              >
                View All
              </button>
            </div>
            {stretchRecs.length > 0 ? (
              <ul className="mt-3 divide-y divide-border-subtle border-t border-border-subtle">
                {stretchRecs.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 truncate text-ink-primary hover:text-accent-hover hover:underline"
                    >
                      <span className="mr-2 font-mono text-ink-muted">{item.code}</span>
                      {item.name}
                    </a>
                    <span className="shrink-0 font-mono tabular-nums text-ink-muted">
                      {item.rating}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-ink-muted">
                Generate plan to close a coverage gap.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Upcoming Codeforces Contests + Google Calendar */}
      <UpcomingContestsPanel />
    </section>
  );
}
