import { type FormEvent, useMemo, useState } from "react";
import { ApiError, submitReview } from "../api";
import {
  HINT_TYPE_LABELS,
  QUALITY_OPTIONS,
  ROOT_CAUSE_LABELS,
  SOURCE_LABELS,
  type ProblemHint,
  type QueueItem,
  type ReviewMode,
  type ReviewResult,
} from "../types";
import { HintEditor } from "./HintEditor";

interface ReviewCardProps {
  item: QueueItem;
  onReviewed: (result: ReviewResult) => Promise<void> | void;
  onHintsUpdated: (itemId: number, hints: ProblemHint[]) => void;
}

function previewEffectiveQuality(
  qualityRaw: number,
  hintsUsed: number,
  usedSolutionOutline: boolean
): number {
  let q = qualityRaw;
  if (usedSolutionOutline) {
    q = Math.min(q, 1);
  } else if (hintsUsed >= 2) {
    q = Math.min(q, 2);
  } else if (hintsUsed === 1) {
    q = Math.min(q, 3);
  }
  return q;
}

export function ReviewCard({ item, onReviewed, onHintsUpdated }: ReviewCardProps) {
  const [revealedIds, setRevealedIds] = useState<number[]>([]);
  const [showHintEditor, setShowHintEditor] = useState(false);
  const [reviewMode, setReviewMode] = useState<ReviewMode>("mental");
  const [qualityRaw, setQualityRaw] = useState<number | null>(null);
  const [solveMinutes, setSolveMinutes] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hintsUsed = revealedIds.length;
  const usedSolutionOutline = useMemo(() => {
    const revealedSet = new Set(revealedIds);
    return item.hints.some(
      (hint) => revealedSet.has(hint.id) && hint.hint_type === "solution_outline"
    );
  }, [item.hints, revealedIds]);

  const effectiveQualityPreview =
    qualityRaw === null
      ? null
      : previewEffectiveQuality(qualityRaw, hintsUsed, usedSolutionOutline);

  const selectedQualityInfo =
    qualityRaw === null ? null : QUALITY_OPTIONS.find((opt) => opt.score === qualityRaw);

  function revealHint(hintId: number) {
    setRevealedIds((prev) => (prev.includes(hintId) ? prev : [...prev, hintId]));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (qualityRaw === null) {
      setErrorMessage("Select a quality score (0 to 5) first.");
      return;
    }

    let parsedMinutes: number | null = null;
    if (solveMinutes.trim() !== "") {
      const numeric = Number(solveMinutes.trim());
      if (!Number.isInteger(numeric) || numeric < 0 || numeric > 600) {
        setErrorMessage("Duration must be an integer between 0 and 600 minutes.");
        return;
      }
      parsedMinutes = numeric;
    }

    setSubmitting(true);
    try {
      const result = await submitReview(item.id, {
        review_mode: reviewMode,
        quality_raw: qualityRaw,
        hints_used: hintsUsed,
        used_solution_outline: usedSolutionOutline,
        solve_minutes: parsedMinutes,
        notes: notes.trim(),
      });
      await onReviewed(result);
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Failed to save review session to backend.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <article className="rounded-lg border border-border-subtle bg-surface p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <span className="shrink-0 rounded-md border border-border-strong bg-surface-elevated px-2.5 py-1.5 font-mono text-sm font-semibold tabular-nums text-accent-hover">
            {item.code}
          </span>
          <div className="min-w-0">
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

            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-md border border-border-subtle bg-surface-elevated px-2 py-0.5 text-ink-secondary">
                {SOURCE_LABELS[item.source]}
              </span>
              <span className="rounded-md border border-border-subtle bg-surface-elevated px-2 py-0.5 font-mono tabular-nums text-ink-secondary">
                {item.rating !== null ? `Rating ${item.rating}` : "Unrated"}
              </span>
              {item.root_cause && (
                <span className="rounded-md border border-border-subtle bg-surface-elevated px-2 py-0.5 text-ink-secondary">
                  {ROOT_CAUSE_LABELS[item.root_cause]}
                </span>
              )}
              {item.overdue_days > 0 && (
                <span className="rounded-md border border-amber-500/40 bg-amber-950/40 px-2 py-0.5 font-mono tabular-nums text-amber-200">
                  Overdue {item.overdue_days}d
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 font-mono text-xs tabular-nums text-ink-muted">
          <span>Rep {item.sr_repetitions}</span>
          <span>EF {item.sr_ease_factor.toFixed(2)}</span>
          <span>Lapses {item.sr_lapses}</span>
        </div>
      </div>

      {item.pitfall_note && (
        <div className="mt-4 rounded-md border border-border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink-secondary">
          <span className="font-medium text-ink-primary">Pitfall note: </span>
          {item.pitfall_note}
        </div>
      )}

      {/* Anti-Spoiler Tiered Hints */}
      <div className="mt-5 border-t border-border-subtle pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink-primary">
              Tiered Hints (Anti-Spoiler)
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              {hintsUsed === 0
                ? "All hints are hidden. Reveal step by step only when stuck."
                : usedSolutionOutline
                  ? `Hints revealed: ${hintsUsed} (Solution Outline opened, effective score capped at 1)`
                  : hintsUsed >= 2
                    ? `Hints revealed: ${hintsUsed} (effective score capped at 2)`
                    : "Hints revealed: 1 (effective score capped at 3)"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowHintEditor((prev) => !prev)}
            className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-ink-primary sm:min-h-9"
          >
            {showHintEditor ? "Close Hint Editor" : "Add / Edit Hints"}
          </button>
        </div>

        {item.hints.length === 0 ? (
          <p className="mt-3 text-xs text-ink-muted">
            No hints saved for this problem yet.
          </p>
        ) : (
          <ol className="mt-3 space-y-2">
            {item.hints.map((hint, idx) => {
              const isRevealed = revealedIds.includes(hint.id);
              return (
                <li
                  key={hint.id}
                  className="rounded-md border border-border-subtle bg-canvas p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-accent-hover">
                        Hint #{idx + 1}
                      </span>
                      <span className="rounded border border-border-subtle bg-surface-elevated px-2 py-0.5 text-xs text-ink-secondary">
                        {HINT_TYPE_LABELS[hint.hint_type]}
                      </span>
                    </div>

                    {!isRevealed ? (
                      <button
                        type="button"
                        onClick={() => revealHint(hint.id)}
                        className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:border-accent hover:text-accent-hover sm:min-h-9"
                      >
                        Reveal Hint #{idx + 1}
                      </button>
                    ) : (
                      <span className="font-mono text-xs text-ink-muted">Revealed</span>
                    )}
                  </div>

                  {isRevealed && (
                    <p className="mt-2.5 border-t border-border-subtle pt-2.5 text-sm leading-relaxed text-ink-primary">
                      {hint.content}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        {showHintEditor && (
          <HintEditor
            itemId={item.id}
            initialHints={item.hints}
            onChanged={(updatedHints) => onHintsUpdated(item.id, updatedHints)}
          />
        )}
      </div>

      {/* Review Submission Form */}
      <form
        onSubmit={handleSubmit}
        className="mt-5 space-y-4 border-t border-border-subtle pt-4"
        noValidate
      >
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink-primary">
            Review Mode
          </legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              aria-pressed={reviewMode === "mental"}
              onClick={() => setReviewMode("mental")}
              disabled={submitting}
              className={`min-h-11 rounded-md border px-3.5 py-2.5 text-left text-sm transition-colors ${
                reviewMode === "mental"
                  ? "border-accent bg-accent-soft text-accent-hover"
                  : "border-border-strong bg-surface-elevated text-ink-secondary hover:text-ink-primary"
              }`}
            >
              <span className="block font-semibold">Mental (~5-10 min)</span>
              <span className="mt-0.5 block text-xs opacity-85">
                Recall key idea, complexity, and edge cases
              </span>
            </button>

            <button
              type="button"
              aria-pressed={reviewMode === "full_code"}
              onClick={() => setReviewMode("full_code")}
              disabled={submitting}
              className={`min-h-11 rounded-md border px-3.5 py-2.5 text-left text-sm transition-colors ${
                reviewMode === "full_code"
                  ? "border-accent bg-accent-soft text-accent-hover"
                  : "border-border-strong bg-surface-elevated text-ink-secondary hover:text-ink-primary"
              }`}
            >
              <span className="block font-semibold">Full Code (~20-45 min)</span>
              <span className="mt-0.5 block text-xs opacity-85">
                Re-implement until AC on Codeforces
              </span>
            </button>
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink-primary">
            Quality Score (0 to 5)
          </legend>
          <div className="grid grid-cols-6 gap-2">
            {QUALITY_OPTIONS.map((opt) => (
              <button
                key={opt.score}
                type="button"
                aria-pressed={qualityRaw === opt.score}
                onClick={() => setQualityRaw(opt.score)}
                disabled={submitting}
                className={`min-h-11 rounded-md border font-mono text-sm font-semibold tabular-nums transition-colors ${
                  qualityRaw === opt.score
                    ? "border-accent bg-accent text-accent-ink"
                    : "border-border-strong bg-surface-elevated text-ink-primary hover:border-ink-muted"
                }`}
              >
                {opt.short}
              </button>
            ))}
          </div>
          {selectedQualityInfo && (
            <p className="mt-2 text-xs text-ink-secondary">
              {selectedQualityInfo.detail}{" "}
              {effectiveQualityPreview !== null && effectiveQualityPreview !== qualityRaw && (
                <span className="font-mono text-amber-300">
                  (Hint penalty active: q_eff = {effectiveQualityPreview})
                </span>
              )}
            </p>
          )}
        </fieldset>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[180px_1fr]">
          <div>
            <label
              htmlFor={`solve-minutes-${item.id}`}
              className="mb-1.5 block text-sm font-medium text-ink-primary"
            >
              Duration <span className="font-normal text-ink-muted">(min, optional)</span>
            </label>
            <input
              id={`solve-minutes-${item.id}`}
              type="number"
              inputMode="numeric"
              min={0}
              max={600}
              value={solveMinutes}
              onChange={(e) => setSolveMinutes(e.target.value)}
              placeholder="10"
              disabled={submitting}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 font-mono text-sm tabular-nums text-ink-primary placeholder:text-ink-muted"
            />
          </div>

          <div>
            <label
              htmlFor={`review-notes-${item.id}`}
              className="mb-1.5 block text-sm font-medium text-ink-primary"
            >
              Review Notes <span className="font-normal text-ink-muted">(optional)</span>
            </label>
            <input
              id={`review-notes-${item.id}`}
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summarize what felt shaky or what you learned."
              disabled={submitting}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
            />
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-red-500/40 bg-red-950/60 px-3.5 py-2.5 text-sm text-red-200"
          >
            {errorMessage}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="min-h-11 w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover active:bg-green-600 disabled:opacity-60 sm:w-auto"
        >
          {submitting ? "Saving review..." : "Save Review"}
        </button>
      </form>
    </article>
  );
}
