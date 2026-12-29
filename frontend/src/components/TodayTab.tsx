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
    <section aria-labelledby="today-heading" className="space-y-8">
      {/* Command Header & Rating Trajectory */}
      <div className="rounded-xl border border-border-subtle bg-surface">
        <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex-1">
            <h2
              id="today-heading"
              className="text-xl font-semibold tracking-tight text-ink-primary"
            >
              Today&apos;s Training Plan
            </h2>
            {currentRating !== null ? (
              <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-mono text-3xl font-semibold tracking-tight tabular-nums text-accent-hover">
                  {currentRating}
                </span>
                <span className="font-mono text-sm text-ink-muted">
                  / {targetRating} target
                </span>
                {targetRating > currentRating && (
                  <span className="rounded-md border border-border-subtle bg-surface-elevated px-2 py-0.5 font-mono text-xs tabular-nums text-ink-secondary">
                    +{targetRating - currentRating} to go
                  </span>
                )}
              </div>
            ) : (
              <p className="mt-1.5 text-sm text-ink-secondary">
                Sync your Codeforces handle in the top bar to track live rating progress.
              </p>
            )}
            <div className="mt-3.5 h-2 w-full max-w-md overflow-hidden rounded-full bg-canvas">
              <div
                className="h-full rounded-full bg-accent transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          <form
            onSubmit={handleSaveTarget}
            className="flex flex-wrap items-end gap-2 lg:shrink-0"
            noValidate
          >
            <div>
              <label
                htmlFor="target-rating-input"
                className="mb-1 block text-xs font-medium text-ink-secondary"
              >
                Target Rating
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
                className="min-h-11 w-28 rounded-md border border-border-strong bg-canvas px-3 py-2 font-mono text-xs tabular-nums text-ink-primary sm:min-h-9"
              />
            </div>
            <button
              type="submit"
              disabled={savingTarget}
              className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs font-semibold text-ink-primary transition-colors hover:border-accent hover:text-accent-hover disabled:opacity-60 sm:min-h-9"
            >
              {savingTarget ? "Saving..." : "Set Target"}
            </button>
          </form>
        </div>

        {(targetErr || targetMsg) && (
          <div className="px-5 pb-4 sm:px-6">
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

        {/* Hairline-divided KPI strip (no nested boxes) */}
        <div className="grid grid-cols-2 divide-y divide-border-subtle border-t border-border-subtle sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-3.5 sm:px-6">
            <span className="block text-xs text-ink-muted">SR Quota Left</span>
            <span className="mt-1 block font-mono text-xl font-semibold tabular-nums text-accent-hover">
              {queue ? `${queue.remaining_quota}/${queue.daily_review_cap}` : "-"}
            </span>
          </div>
          <div className="px-5 py-3.5 sm:px-6">
            <span className="block text-xs text-ink-muted">Done Today</span>
            <span className="mt-1 block font-mono text-xl font-semibold tabular-nums text-ink-primary">
              {queue ? queue.reviewed_today : "-"}
            </span>
          </div>
          <div className="px-5 py-3.5 sm:px-6">
            <span className="block text-xs text-ink-muted">7-Day Reviews</span>
            <span className="mt-1 block font-mono text-xl font-semibold tabular-nums text-ink-primary">
              {summary ? summary.reviews_last_7_days : "-"}
            </span>
          </div>
          <div className="px-5 py-3.5 sm:px-6">
            <span className="block text-xs text-ink-muted">Upsolve Backlog</span>
            <span className="mt-1 block font-mono text-xl font-semibold tabular-nums text-ink-primary">
              {summary ? summary.status_counts.to_upsolve : "-"}
            </span>
          </div>
        </div>
      </div>

      {/* 4-Slot Daily Recipe */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border-subtle pb-3.5">
          <div>
            <h3 className="text-base font-semibold tracking-tight text-ink-primary">
              4-Slot Daily Recipe
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Balanced mix of spaced repetition, weakness attack, speed drill, and blind spots.
            </p>
          </div>
          <button
            type="button"
            disabled={generating || (recs !== null && recs.catalog_count === 0)}
            onClick={() => void onGenerateRecs()}
            className="min-h-11 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-60 sm:min-h-9"
          >
            {generating ? "Generating..." : "Generate Today's Plan"}
          </button>
        </div>

        {recs && recs.catalog_count === 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-950/30 p-4 text-xs text-amber-100">
            <span>
              Catalog cache is empty. Open Diagnose and click Sync Catalog once to unlock daily recommendations.
            </span>
            <button
              type="button"
              onClick={onGoToDiagnose}
              className="min-h-11 rounded-md border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 font-semibold text-amber-100 hover:bg-amber-500/30 sm:min-h-8"
            >
              Open Diagnose
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Slot 1: SR & Micro-Upsolve */}
          <div className="overflow-hidden rounded-xl border border-border-subtle border-t-2 border-t-accent bg-surface p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-accent-hover">
                01 · SR &amp; Micro-Upsolve
              </span>
              <button
                type="button"
                onClick={onGoToQueue}
                className="text-xs font-medium text-ink-secondary hover:text-accent-hover hover:underline"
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
                      <span className="mr-2 font-mono font-semibold text-accent-hover">
                        {item.code}
                      </span>
                      {item.name}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-ink-muted">
                      {item.rating ?? "Unrated"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-ink-muted">
                No reviews remaining for today.
              </p>
            )}
          </div>

          {/* Slot 2: Weakness Attack */}
          <div className="overflow-hidden rounded-xl border border-border-subtle border-t-2 border-t-red-500/75 bg-surface p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-red-300">
                02 · {RECOMMENDATION_MODE_LABELS.weakness_attack}
              </span>
              <button
                type="button"
                onClick={onGoToRecommend}
                className="text-xs font-medium text-ink-secondary hover:text-accent-hover hover:underline"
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
                      className="min-w-0 truncate font-medium text-ink-primary hover:text-accent-hover hover:underline"
                    >
                      <span className="mr-2 font-mono font-semibold text-accent-hover">
                        {item.code}
                      </span>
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
                Generate today&apos;s plan to pick targeted weakness problems.
              </p>
            )}
          </div>

          {/* Slot 3: Speed Drill */}
          <div className="overflow-hidden rounded-xl border border-border-subtle border-t-2 border-t-amber-500/75 bg-surface p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-amber-300">
                03 · {RECOMMENDATION_MODE_LABELS.speed_drill}
              </span>
              <button
                type="button"
                onClick={onGoToRecommend}
                className="text-xs font-medium text-ink-secondary hover:text-accent-hover hover:underline"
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
                      className="min-w-0 truncate font-medium text-ink-primary hover:text-accent-hover hover:underline"
                    >
                      <span className="mr-2 font-mono font-semibold text-accent-hover">
                        {item.code}
                      </span>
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
                Generate today&apos;s plan to pick a 15-25 min cleanliness drill.
              </p>
            )}
          </div>

          {/* Slot 4: Blind Spot / Stretch */}
          <div className="overflow-hidden rounded-xl border border-border-subtle border-t-2 border-t-sky-500/75 bg-surface p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-sky-300">
                04 · {RECOMMENDATION_MODE_LABELS.stretch}
              </span>
              <button
                type="button"
                onClick={onGoToRecommend}
                className="text-xs font-medium text-ink-secondary hover:text-accent-hover hover:underline"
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
                      className="min-w-0 truncate font-medium text-ink-primary hover:text-accent-hover hover:underline"
                    >
                      <span className="mr-2 font-mono font-semibold text-accent-hover">
                        {item.code}
                      </span>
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
                Generate today&apos;s plan to close a rating-band coverage gap.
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
