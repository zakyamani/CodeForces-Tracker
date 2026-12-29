import { type FormEvent, useEffect, useState } from "react";
import { ApiError, updateTargetRating } from "../api";
import {
  RECOMMENDATION_MODE_LABELS,
  type AnalyticsSummary,
  type DailyQueue,
  type RecommendationListResponse,
  type SyncState,
} from "../types";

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
    <section aria-labelledby="today-heading" className="space-y-6">
      {/* Rating Progress & Quick Stats */}
      <div className="rounded-lg border border-border-subtle bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex-1">
            <h2
              id="today-heading"
              className="text-base font-semibold tracking-tight text-ink-primary"
            >
              Today&apos;s Training Plan
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              {currentRating !== null ? (
                <>
                  Current rating{" "}
                  <span className="font-mono font-semibold text-accent-hover">
                    {currentRating}
                  </span>{" "}
                  toward target{" "}
                  <span className="font-mono font-semibold text-ink-primary">
                    {targetRating}
                  </span>
                  {targetRating > currentRating && (
                    <span className="font-mono text-ink-muted">
                      {" "}
                      (+{targetRating - currentRating} to go)
                    </span>
                  )}
                </>
              ) : (
                "Sync your Codeforces handle in the header to track live rating progress."
              )}
            </p>
            <div className="mt-3 h-2.5 w-full max-w-md overflow-hidden rounded-full bg-surface-elevated">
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
                className="min-h-11 w-28 rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs tabular-nums text-ink-primary"
              />
            </div>
            <button
              type="submit"
              disabled={savingTarget}
              className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs font-semibold text-ink-primary hover:border-accent hover:text-accent-hover disabled:opacity-60"
            >
              {savingTarget ? "Saving..." : "Set Target"}
            </button>
          </form>
        </div>

        {targetErr && (
          <p role="alert" className="mt-2.5 text-xs text-red-300">
            {targetErr}
          </p>
        )}
        {targetMsg && (
          <p role="status" className="mt-2.5 text-xs text-accent-hover">
            {targetMsg}
          </p>
        )}

        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-md border border-border-subtle bg-canvas p-3">
            <span className="block text-xs text-ink-muted">SR Quota Left</span>
            <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-accent-hover">
              {queue ? `${queue.remaining_quota}/${queue.daily_review_cap}` : "-"}
            </span>
          </div>
          <div className="rounded-md border border-border-subtle bg-canvas p-3">
            <span className="block text-xs text-ink-muted">Done Today</span>
            <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {queue ? queue.reviewed_today : "-"}
            </span>
          </div>
          <div className="rounded-md border border-border-subtle bg-canvas p-3">
            <span className="block text-xs text-ink-muted">7-Day Reviews</span>
            <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {summary ? summary.reviews_last_7_days : "-"}
            </span>
          </div>
          <div className="rounded-md border border-border-subtle bg-canvas p-3">
            <span className="block text-xs text-ink-muted">Upsolve Backlog</span>
            <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {summary ? summary.status_counts.to_upsolve : "-"}
            </span>
          </div>
        </div>
      </div>

      {/* 4-Slot Daily Recipe */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink-primary">
              4-Slot Daily Recipe
            </h3>
            <p className="text-xs text-ink-secondary">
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
          <div className="rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded border border-accent/40 bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-accent-hover">
                Slot 1 · SR &amp; Micro-Upsolve
              </span>
              <button
                type="button"
                onClick={onGoToQueue}
                className="text-xs font-medium text-accent-hover hover:underline"
              >
                Open Queue
              </button>
            </div>
            {queue && queue.items.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {queue.items.slice(0, 2).map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-canvas px-3 py-2 text-xs"
                  >
                    <span className="min-w-0 truncate text-ink-primary">
                      <span className="mr-2 font-mono font-semibold text-accent-hover">
                        {item.code}
                      </span>
                      {item.name}
                    </span>
                    <span className="shrink-0 font-mono text-ink-muted">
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
          <div className="rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded border border-red-500/40 bg-red-950/40 px-2 py-0.5 font-mono text-[11px] font-semibold text-red-200">
                Slot 2 · {RECOMMENDATION_MODE_LABELS.weakness_attack}
              </span>
              <button
                type="button"
                onClick={onGoToRecommend}
                className="text-xs font-medium text-accent-hover hover:underline"
              >
                View All
              </button>
            </div>
            {weaknessRecs.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {weaknessRecs.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-md border border-border-subtle bg-canvas px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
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
                      <span className="shrink-0 font-mono text-ink-muted">
                        {item.rating}
                      </span>
                    </div>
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
          <div className="rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded border border-amber-500/40 bg-amber-950/40 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-200">
                Slot 3 · {RECOMMENDATION_MODE_LABELS.speed_drill}
              </span>
              <button
                type="button"
                onClick={onGoToRecommend}
                className="text-xs font-medium text-accent-hover hover:underline"
              >
                View All
              </button>
            </div>
            {speedRecs.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {speedRecs.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-canvas px-3 py-2 text-xs"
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
                    <span className="shrink-0 font-mono text-ink-muted">
                      {item.rating}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-ink-muted">
                Generate today&apos;s plan to pick a 15–25 min cleanliness drill.
              </p>
            )}
          </div>

          {/* Slot 4: Blind Spot / Stretch */}
          <div className="rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded border border-sky-500/40 bg-sky-950/40 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-200">
                Slot 4 · {RECOMMENDATION_MODE_LABELS.stretch}
              </span>
              <button
                type="button"
                onClick={onGoToRecommend}
                className="text-xs font-medium text-accent-hover hover:underline"
              >
                View All
              </button>
            </div>
            {stretchRecs.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {stretchRecs.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-canvas px-3 py-2 text-xs"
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
                    <span className="shrink-0 font-mono text-ink-muted">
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
    </section>
  );
}
