import { useEffect, useState } from "react";
import { ApiError, actOnRecommendation } from "../api";
import {
  RECOMMENDATION_MODE_LABELS,
  type RecommendationAction,
  type RecommendationItem,
  type RecommendationListResponse,
  type RecommendationMode,
} from "../types";

interface RecommendTabProps {
  recs: RecommendationListResponse | null;
  generating: boolean;
  onGenerate: () => Promise<void>;
  onActionDone: () => Promise<void>;
  onGoToDiagnose: () => void;
}

function modeBadgeClass(mode: RecommendationMode): string {
  if (mode === "weakness_attack") {
    return "border-red-500/40 bg-red-950/40 text-red-200";
  }
  if (mode === "speed_drill") {
    return "border-amber-500/40 bg-amber-950/40 text-amber-200";
  }
  if (mode === "stretch") {
    return "border-sky-500/40 bg-sky-950/40 text-sky-200";
  }
  return "border-accent/40 bg-accent-soft text-accent-hover";
}

function defaultTimerSeconds(mode: RecommendationMode): number {
  return mode === "speed_drill" ? 20 * 60 : 30 * 60;
}

function formatTimer(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function RecommendTab({
  recs,
  generating,
  onGenerate,
  onActionDone,
  onGoToDiagnose,
}: RecommendTabProps) {
  const [revealedTagIds, setRevealedTagIds] = useState<number[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [skippingId, setSkippingId] = useState<number | null>(null);
  const [skipReason, setSkipReason] = useState("too_busy");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timerRecId, setTimerRecId] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);

  useEffect(() => {
    if (timerRecId === null || !timerRunning || secondsLeft <= 0) {
      return;
    }
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRecId, timerRunning, secondsLeft]);

  function handleStartTimer(rec: RecommendationItem) {
    setTimerRecId(rec.id);
    setSecondsLeft(defaultTimerSeconds(rec.mode));
    setTimerRunning(true);
  }

  function handleToggleTimerPause() {
    setTimerRunning((prev) => !prev);
  }

  function handleStopTimer() {
    setTimerRecId(null);
    setTimerRunning(false);
    setSecondsLeft(0);
  }

  function toggleTags(recId: number) {
    setRevealedTagIds((prev) =>
      prev.includes(recId) ? prev.filter((id) => id !== recId) : [...prev, recId]
    );
  }

  async function handleAction(
    rec: RecommendationItem,
    action: RecommendationAction,
    reason?: string
  ) {
    setBusyId(rec.id);
    setNotice(null);
    setError(null);
    try {
      const res = await actOnRecommendation(rec.id, action, {
        skip_reason: reason,
        snooze_days: 7,
      });
      setSkippingId(null);
      if (action === "accept") {
        setNotice(`Added ${rec.code} (${rec.name}) to your Upsolve queue.`);
      } else if (action === "snooze") {
        setNotice(`Snoozed ${rec.code} for 7 days.`);
      } else if (action === "skip") {
        setNotice(`Skipped ${rec.code}.`);
      } else if (action === "reroll") {
        setNotice(
          res.replacement
            ? `Replaced ${rec.code} with ${res.replacement.code} (${res.replacement.name}).`
            : `Skipped ${rec.code}. No unused replacement found in this rating band.`
        );
      }
      await onActionDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update recommendation.");
    } finally {
      setBusyId(null);
    }
  }

  const items = recs?.items ?? [];

  return (
    <section aria-labelledby="recommend-heading" className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-border-subtle pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2
            id="recommend-heading"
            className="text-xl font-semibold tracking-tight text-ink-primary"
          >
            Explainable Recommendations
          </h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Driven by your submission weakness scores (W_sub). Tags stay hidden by default to avoid spoilers.
          </p>
        </div>

        <button
          type="button"
          disabled={generating || (recs !== null && recs.catalog_count === 0)}
          onClick={() => void onGenerate()}
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md bg-accent px-4 py-2 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-60 sm:min-h-9"
        >
          {generating ? "Generating..." : "Generate 4-Slot Plan"}
        </button>
      </div>

      {notice && (
        <p
          role="status"
          className="rounded-md border border-accent/40 bg-accent-soft px-3.5 py-2.5 text-xs text-green-200"
        >
          {notice}
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-500/40 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      )}

      {recs && recs.catalog_count === 0 && (
        <div className="rounded-lg border border-dashed border-amber-500/50 bg-amber-950/20 p-8 text-center">
          <p className="text-sm font-medium text-amber-100">
            Codeforces catalog is not cached yet.
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Open the Diagnose tab and click Sync Catalog first so the recommender can pick unsolved problems.
          </p>
          <button
            type="button"
            onClick={onGoToDiagnose}
            className="mt-4 min-h-11 rounded-md border border-amber-400/50 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30"
          >
            Go to Diagnose
          </button>
        </div>
      )}

      {recs && recs.catalog_count > 0 && items.length === 0 && (
        <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center">
          <p className="text-sm font-medium text-ink-primary">
            No active recommendations yet.
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Click Generate 4-Slot Plan to build a fresh set of weakness-targeted problems.
          </p>
        </div>
      )}

      {items.length > 0 && (
        <div className="space-y-3">
          {items.map((rec) => {
            const tagsVisible = revealedTagIds.includes(rec.id);
            const isBusy = busyId === rec.id;
            const isSkipping = skippingId === rec.id;

            return (
              <article
                key={rec.id}
                className="rounded-xl border border-border-subtle bg-surface p-4 transition-colors hover:border-border-strong sm:p-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3.5">
                    <span className="shrink-0 rounded-md border border-border-strong bg-surface-elevated px-2.5 py-1.5 font-mono text-sm font-semibold tabular-nums text-accent-hover">
                      {rec.code}
                    </span>
                    <div className="min-w-0">
                      <a
                        href={rec.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-words text-base font-semibold text-ink-primary hover:text-accent-hover hover:underline"
                      >
                        {rec.name}
                      </a>

                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`rounded-md border px-2 py-0.5 font-mono font-medium ${modeBadgeClass(
                            rec.mode
                          )}`}
                        >
                          {RECOMMENDATION_MODE_LABELS[rec.mode]}
                        </span>
                        <span className="rounded-md border border-border-subtle bg-surface-elevated px-2 py-0.5 font-mono tabular-nums text-ink-secondary">
                          Rating {rec.rating ?? "Unrated"}
                        </span>
                        <span className="rounded-md border border-border-subtle bg-canvas px-2 py-0.5 font-mono tabular-nums text-ink-muted">
                          Score {rec.score.toFixed(1)}
                        </span>
                        <span className="rounded-md border border-border-subtle bg-canvas px-2 py-0.5 font-mono tabular-nums text-ink-muted">
                          {rec.solved_count.toLocaleString()} solves
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-expanded={tagsVisible}
                    onClick={() => toggleTags(rec.id)}
                    className="min-h-11 shrink-0 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink-primary sm:min-h-8"
                  >
                    {tagsVisible ? "Hide tags" : "Show tags"}
                  </button>
                </div>

                {tagsVisible && rec.tags.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {rec.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink-secondary"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                {rec.reasons.length > 0 && (
                  <ul className="mt-3.5 space-y-1 border-t border-border-subtle pt-3 text-xs text-ink-secondary">
                    {rec.reasons.map((reason) => (
                      <li key={reason} className="flex gap-2">
                        <span aria-hidden="true" className="text-accent-hover">
                          •
                        </span>
                        <span>{reason}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
                  {timerRecId === rec.id ? (
                    <div
                      role="timer"
                      aria-live="off"
                      className="flex flex-wrap items-center gap-1.5 rounded-md border border-accent/50 bg-accent-soft px-2.5 py-1"
                    >
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          secondsLeft === 0 ? "text-amber-200" : "text-accent-hover"
                        }`}
                      >
                        {secondsLeft === 0 ? "Time up (00:00)" : formatTimer(secondsLeft)}
                      </span>
                      {secondsLeft > 0 && (
                        <button
                          type="button"
                          onClick={handleToggleTimerPause}
                          className="min-h-8 rounded border border-accent/40 bg-canvas px-2 py-0.5 text-xs font-medium text-ink-primary hover:border-accent"
                        >
                          {timerRunning ? "Pause" : "Resume"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleStopTimer}
                        className="min-h-8 rounded border border-border-strong bg-surface-elevated px-2 py-0.5 text-xs font-medium text-ink-secondary hover:text-ink-primary"
                      >
                        Stop
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleStartTimer(rec)}
                      className="min-h-11 rounded-md border border-accent/50 bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent-hover hover:bg-accent hover:text-accent-ink sm:min-h-9"
                    >
                      Start ({rec.mode === "speed_drill" ? "20m" : "30m"})
                    </button>
                  )}

                  {rec.status === "accepted" ? (
                    <span className="rounded-md border border-accent/40 bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent-hover">
                      In Upsolve Queue
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAction(rec, "accept")}
                        className="min-h-11 rounded-md bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60 sm:min-h-9"
                      >
                        Add to Upsolve
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAction(rec, "reroll")}
                        className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-primary hover:border-accent hover:text-accent-hover disabled:opacity-60 sm:min-h-9"
                      >
                        Reroll
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAction(rec, "snooze")}
                        className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink-primary disabled:opacity-60 sm:min-h-9"
                      >
                        Snooze 7d
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setSkippingId(isSkipping ? null : rec.id)}
                        className="min-h-11 rounded-md border border-border-subtle bg-canvas px-3 py-1.5 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink-primary disabled:opacity-60 sm:min-h-9"
                      >
                        Skip
                      </button>
                    </>
                  )}
                </div>

                {isSkipping && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-canvas p-3">
                    <label
                      htmlFor={`skip-reason-${rec.id}`}
                      className="text-xs text-ink-secondary"
                    >
                      Reason:
                    </label>
                    <select
                      id={`skip-reason-${rec.id}`}
                      value={skipReason}
                      onChange={(e) => setSkipReason(e.target.value)}
                      className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-2.5 py-1 text-xs text-ink-primary sm:min-h-8"
                    >
                      <option value="too_busy">Not enough time</option>
                      <option value="too_easy">Too easy</option>
                      <option value="too_hard">Too hard right now</option>
                      <option value="seen_before">Already saw editorial/idea</option>
                    </select>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAction(rec, "skip", skipReason)}
                      className="min-h-11 rounded-md border border-red-500/40 bg-red-950/50 px-3 py-1 text-xs font-semibold text-red-200 hover:bg-red-900/60 sm:min-h-8"
                    >
                      Confirm Skip
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
