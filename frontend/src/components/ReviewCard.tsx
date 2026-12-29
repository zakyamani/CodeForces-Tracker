import {
  type FormEvent,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, fetchIntervalPreviews, submitReview, updateItem } from "../api";
import {
  HINT_TYPE_LABELS,
  QUALITY_OPTIONS,
  ROOT_CAUSE_LABELS,
  SOURCE_LABELS,
  type IntervalPreviewEntry,
  type ProblemHint,
  type QueueItem,
  type ReviewCardPhase,
  type ReviewMode,
  type ReviewResult,
  type RootCause,
} from "../types";
import { HintEditor } from "./HintEditor";

export interface ReviewCardHandle {
  revealNextHint: () => void;
  requestSolutionOutline: () => void;
  toggleMode: () => void;
  enterGrading: () => void;
  submitGrade: (score: number) => void;
  focusNotes: () => void;
  openProblem: () => void;
  cancelTransient: () => boolean;
}

interface ReviewCardProps {
  item: QueueItem;
  isActive: boolean;
  phase: ReviewCardPhase;
  onActivate: () => void;
  onPhaseChange: (phase: ReviewCardPhase) => void;
  onReviewed: (result: ReviewResult) => Promise<void> | void;
  onHintsUpdated: (itemId: number, hints: ProblemHint[]) => void;
  onItemUpdated?: () => Promise<void> | void;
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

export const ReviewCard = forwardRef<ReviewCardHandle, ReviewCardProps>(
  function ReviewCard(
    {
      item,
      isActive,
      phase,
      onActivate,
      onPhaseChange,
      onReviewed,
      onHintsUpdated,
      onItemUpdated,
    },
    ref
  ) {
    const [revealedIds, setRevealedIds] = useState<number[]>([]);
    const [confirmOutline, setConfirmOutline] = useState(false);
    const [showHintEditor, setShowHintEditor] = useState(false);
    const [showPostMortemEditor, setShowPostMortemEditor] = useState(false);
    const [editRootCause, setEditRootCause] = useState<RootCause | "">(
      item.root_cause ?? ""
    );
    const [editPitfallNote, setEditPitfallNote] = useState(item.pitfall_note ?? "");
    const [savingPostMortem, setSavingPostMortem] = useState(false);
    const [postMortemError, setPostMortemError] = useState<string | null>(null);
    const [postMortemSavedMsg, setPostMortemSavedMsg] = useState<string | null>(null);
    const [reviewMode, setReviewMode] = useState<ReviewMode>("mental");
    const [qualityRaw, setQualityRaw] = useState<number | null>(null);
    const [solveMinutes, setSolveMinutes] = useState("");
    const [notes, setNotes] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [previews, setPreviews] = useState<Record<number, IntervalPreviewEntry>>({});
    const [loadingPreviews, setLoadingPreviews] = useState(false);

    const cardRef = useRef<HTMLElement | null>(null);
    const notesRef = useRef<HTMLInputElement | null>(null);
    const rootCauseRef = useRef<HTMLSelectElement | null>(null);

    useEffect(() => {
      setEditRootCause(item.root_cause ?? "");
      setEditPitfallNote(item.pitfall_note ?? "");
    }, [item.id, item.root_cause, item.pitfall_note]);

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
      qualityRaw === null
        ? null
        : QUALITY_OPTIONS.find((opt) => opt.score === qualityRaw);

    const loadPreviews = useCallback(async () => {
      setLoadingPreviews(true);
      try {
        const res = await fetchIntervalPreviews(item.id, {
          review_mode: reviewMode,
          hints_used: hintsUsed,
          used_solution_outline: usedSolutionOutline,
        });
        const map: Record<number, IntervalPreviewEntry> = {};
        for (const entry of res.previews) {
          map[entry.quality_raw] = entry;
        }
        setPreviews(map);
      } catch {
        // Keep existing previews or fallback silently on transient fetch error.
      } finally {
        setLoadingPreviews(false);
      }
    }, [item.id, reviewMode, hintsUsed, usedSolutionOutline]);

    useEffect(() => {
      if (isActive && phase === "grading") {
        void loadPreviews();
      }
    }, [isActive, phase, loadPreviews]);

    useEffect(() => {
      if (isActive && cardRef.current) {
        cardRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }, [isActive]);

    const revealHint = useCallback((hintId: number) => {
      setRevealedIds((prev) => (prev.includes(hintId) ? prev : [...prev, hintId]));
    }, []);

    const doSubmit = useCallback(
      async (score: number) => {
        if (submitting) {
          return;
        }
        setErrorMessage(null);

        let parsedMinutes: number | null = null;
        if (solveMinutes.trim() !== "") {
          const numeric = Number(solveMinutes.trim());
          if (!Number.isInteger(numeric) || numeric < 0 || numeric > 600) {
            setErrorMessage("Duration must be an integer between 0 and 600 minutes.");
            return;
          }
          parsedMinutes = numeric;
        }

        setQualityRaw(score);
        setSubmitting(true);
        onPhaseChange("submitting");
        try {
          const result = await submitReview(item.id, {
            review_mode: reviewMode,
            quality_raw: score,
            hints_used: hintsUsed,
            used_solution_outline: usedSolutionOutline,
            solve_minutes: parsedMinutes,
            notes: notes.trim(),
          });
          await onReviewed(result);
        } catch (error) {
          onPhaseChange("grading");
          if (error instanceof ApiError) {
            setErrorMessage(error.message);
          } else {
            setErrorMessage("Failed to save review session to backend.");
          }
        } finally {
          setSubmitting(false);
        }
      },
      [
        submitting,
        solveMinutes,
        item.id,
        reviewMode,
        hintsUsed,
        usedSolutionOutline,
        notes,
        onPhaseChange,
        onReviewed,
      ]
    );

    const revealNextHint = useCallback(() => {
      const next = item.hints.find(
        (h) => h.hint_type !== "solution_outline" && !revealedIds.includes(h.id)
      );
      if (next) {
        revealHint(next.id);
      }
    }, [item.hints, revealedIds, revealHint]);

    const requestSolutionOutline = useCallback(() => {
      const outline = item.hints.find(
        (h) => h.hint_type === "solution_outline" && !revealedIds.includes(h.id)
      );
      if (!outline) {
        return;
      }
      if (!confirmOutline) {
        setConfirmOutline(true);
        return;
      }
      setConfirmOutline(false);
      revealHint(outline.id);
    }, [item.hints, revealedIds, confirmOutline, revealHint]);

    useImperativeHandle(
      ref,
      () => ({
        revealNextHint,
        requestSolutionOutline,
        toggleMode: () => {
          setReviewMode((prev) => (prev === "mental" ? "full_code" : "mental"));
        },
        enterGrading: () => {
          onPhaseChange("grading");
        },
        submitGrade: (score: number) => {
          if (phase === "grading" && !submitting) {
            void doSubmit(score);
          }
        },
        focusNotes: () => {
          setPostMortemError(null);
          setPostMortemSavedMsg(null);
          setShowPostMortemEditor(true);
          window.setTimeout(() => {
            rootCauseRef.current?.focus();
          }, 0);
        },
        openProblem: () => {
          window.open(item.url, "_blank", "noopener,noreferrer");
        },
        cancelTransient: () => {
          if (showPostMortemEditor) {
            setShowPostMortemEditor(false);
            setPostMortemError(null);
            return true;
          }
          if (confirmOutline) {
            setConfirmOutline(false);
            return true;
          }
          if (phase === "grading" && !submitting) {
            onPhaseChange("thinking");
            return true;
          }
          return false;
        },
      }),
      [
        revealNextHint,
        requestSolutionOutline,
        onPhaseChange,
        phase,
        submitting,
        doSubmit,
        item.url,
        confirmOutline,
        showPostMortemEditor,
      ]
    );

    async function handleSavePostMortem() {
      setSavingPostMortem(true);
      setPostMortemError(null);
      setPostMortemSavedMsg(null);
      try {
        await updateItem(item.id, {
          root_cause: editRootCause === "" ? null : editRootCause,
          pitfall_note: editPitfallNote.trim(),
        });
        setPostMortemSavedMsg("Post-mortem saved.");
        setShowPostMortemEditor(false);
        await onItemUpdated?.();
      } catch (err) {
        setPostMortemError(
          err instanceof ApiError ? err.message : "Failed to save post-mortem."
        );
      } finally {
        setSavingPostMortem(false);
      }
    }

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      if (qualityRaw === null) {
        setErrorMessage("Select a quality score (0 to 5) first.");
        return;
      }
      await doSubmit(qualityRaw);
    }

    return (
      <article
        ref={cardRef}
        onClick={() => {
          if (!isActive) {
            onActivate();
          }
        }}
        data-active={isActive ? "true" : "false"}
        data-phase={isActive ? phase : "idle"}
        className={`rounded-xl border bg-surface p-5 transition-colors sm:p-6 ${
          isActive ? "border-accent" : "border-border-subtle hover:border-border-strong"
        }`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <span className="shrink-0 rounded-md border border-border-strong bg-surface-elevated px-2.5 py-1.5 font-mono text-sm font-semibold tabular-nums text-accent-hover">
              {item.code}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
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
                {isActive && (
                  <span className="rounded border border-accent/40 bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] font-medium text-accent-hover">
                    {phase === "grading"
                      ? "Grading (0-5)"
                      : phase === "submitting"
                        ? "Submitting"
                        : "Active · Space to grade"}
                  </span>
                )}
              </div>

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

        {item.pitfall_note && !showPostMortemEditor && (
          <div className="mt-4 rounded-md border border-border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink-secondary">
            <span className="font-medium text-ink-primary">Pitfall note: </span>
            {item.pitfall_note}
          </div>
        )}

        {postMortemSavedMsg && !showPostMortemEditor && (
          <p role="status" className="mt-3 text-xs text-accent-hover">
            {postMortemSavedMsg}
          </p>
        )}

        {showPostMortemEditor && (
          <div className="mt-4 space-y-3 rounded-md border border-accent/40 bg-canvas p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-accent-hover">
                Edit Post-Mortem (E)
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowPostMortemEditor(false);
                  setPostMortemError(null);
                }}
                className="min-h-8 rounded border border-border-strong bg-surface-elevated px-2.5 py-1 text-xs text-ink-secondary hover:text-ink-primary"
              >
                Cancel (Esc)
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[220px_1fr]">
              <div>
                <label
                  htmlFor={`pm-root-cause-${item.id}`}
                  className="mb-1 block text-xs font-medium text-ink-secondary"
                >
                  Root Cause
                </label>
                <select
                  ref={rootCauseRef}
                  id={`pm-root-cause-${item.id}`}
                  value={editRootCause}
                  onChange={(e) => setEditRootCause(e.target.value as RootCause | "")}
                  disabled={savingPostMortem}
                  className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
                >
                  <option value="">Not specified</option>
                  {(Object.keys(ROOT_CAUSE_LABELS) as RootCause[]).map((rc) => (
                    <option key={rc} value={rc}>
                      {ROOT_CAUSE_LABELS[rc]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor={`pm-pitfall-${item.id}`}
                  className="mb-1 block text-xs font-medium text-ink-secondary"
                >
                  Pitfall Note
                </label>
                <textarea
                  id={`pm-pitfall-${item.id}`}
                  rows={2}
                  value={editPitfallNote}
                  onChange={(e) => setEditPitfallNote(e.target.value)}
                  disabled={savingPostMortem}
                  placeholder="Key trap, edge case, or invariant you missed."
                  className="w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted"
                />
              </div>
            </div>

            {postMortemError && (
              <p role="alert" className="text-xs text-red-300">
                {postMortemError}
              </p>
            )}

            <button
              type="button"
              disabled={savingPostMortem}
              onClick={() => void handleSavePostMortem()}
              className="min-h-11 rounded-md bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60 sm:min-h-9"
            >
              {savingPostMortem ? "Saving..." : "Save Post-Mortem"}
            </button>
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
                  ? "All hints are hidden. Press H for next hint or Shift+H for solution outline."
                  : usedSolutionOutline
                    ? `Hints revealed: ${hintsUsed} (Solution Outline opened, effective score capped at 1)`
                    : hintsUsed >= 2
                      ? `Hints revealed: ${hintsUsed} (effective score capped at 2)`
                      : "Hints revealed: 1 (effective score capped at 3)"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setPostMortemError(null);
                  setPostMortemSavedMsg(null);
                  setShowPostMortemEditor((prev) => !prev);
                }}
                className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-ink-primary sm:min-h-9"
              >
                {showPostMortemEditor ? "Close Post-Mortem" : "Edit Post-Mortem (E)"}
              </button>
              <button
                type="button"
                onClick={() => setShowHintEditor((prev) => !prev)}
                className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-ink-primary sm:min-h-9"
              >
                {showHintEditor ? "Close Hint Editor" : "Add / Edit Hints"}
              </button>
            </div>
          </div>

          {confirmOutline && (
            <div
              role="alert"
              className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/50 bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-100"
            >
              <span>
                Reveal Solution Outline? This caps your effective quality score at{" "}
                <strong className="font-mono">1</strong> (lapse). Press{" "}
                <kbd className="rounded border border-amber-400/50 bg-black/30 px-1.5 py-0.5 font-mono">
                  Shift+H
                </kbd>{" "}
                again to confirm or{" "}
                <kbd className="rounded border border-amber-400/50 bg-black/30 px-1.5 py-0.5 font-mono">
                  Esc
                </kbd>{" "}
                to cancel.
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={requestSolutionOutline}
                  className="min-h-11 rounded-md border border-amber-400/60 bg-amber-500/20 px-3 py-1 font-semibold text-amber-100 hover:bg-amber-500/30 sm:min-h-8"
                >
                  Confirm Reveal
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmOutline(false)}
                  className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1 text-ink-secondary hover:text-ink-primary sm:min-h-8"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {item.hints.length === 0 ? (
            <p className="mt-3 text-xs text-ink-muted">
              No hints saved for this problem yet.
            </p>
          ) : (
            <ol className="mt-3 space-y-2">
              {item.hints.map((hint, idx) => {
                const isRevealed = revealedIds.includes(hint.id);
                const isOutline = hint.hint_type === "solution_outline";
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
                          onClick={() => {
                            if (isOutline) {
                              requestSolutionOutline();
                            } else {
                              revealHint(hint.id);
                            }
                          }}
                          className={`min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-9 ${
                            isOutline
                              ? "border-amber-500/40 bg-amber-950/30 text-amber-200 hover:border-amber-400"
                              : "border-border-strong bg-surface-elevated text-ink-primary hover:border-accent hover:text-accent-hover"
                          }`}
                        >
                          {isOutline
                            ? confirmOutline
                              ? "Confirm Outline"
                              : "Reveal Solution Outline"
                            : `Reveal Hint #${idx + 1}`}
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
              Review Mode <span className="font-mono text-xs text-ink-muted">(M)</span>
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

          {phase === "thinking" && !isActive && (
            <button
              type="button"
              onClick={() => {
                onActivate();
                onPhaseChange("grading");
              }}
              className="min-h-11 rounded-md border border-accent/50 bg-accent-soft px-4 py-2 text-xs font-semibold text-accent-hover hover:bg-accent hover:text-accent-ink"
            >
              Show Grading &amp; Interval Previews
            </button>
          )}

          <fieldset>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <legend className="text-sm font-medium text-ink-primary">
                Quality Score (0 to 5){" "}
                {isActive && phase === "grading" && (
                  <span className="font-mono text-xs text-accent-hover">
                    (press 0-5 to submit)
                  </span>
                )}
              </legend>
              {isActive && phase === "thinking" && (
                <button
                  type="button"
                  onClick={() => onPhaseChange("grading")}
                  className="min-h-11 rounded-md border border-accent/50 bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-hover hover:bg-accent hover:text-accent-ink sm:min-h-8"
                >
                  Preview Intervals (Space)
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {QUALITY_OPTIONS.map((opt) => {
                const preview = isActive && phase === "grading" ? previews[opt.score] : undefined;
                return (
                  <button
                    key={opt.score}
                    type="button"
                    aria-pressed={qualityRaw === opt.score}
                    onClick={() => {
                      onActivate();
                      onPhaseChange("grading");
                      setQualityRaw(opt.score);
                    }}
                    disabled={submitting}
                    className={`flex min-h-12 flex-col items-center justify-center rounded-md border px-2 py-1.5 font-mono transition-colors ${
                      qualityRaw === opt.score
                        ? "border-accent bg-accent text-accent-ink"
                        : "border-border-strong bg-surface-elevated text-ink-primary hover:border-ink-muted"
                    }`}
                  >
                    <span className="text-sm font-semibold tabular-nums">{opt.short}</span>
                    {preview ? (
                      <span
                        className={`text-[11px] tabular-nums ${
                          qualityRaw === opt.score
                            ? "text-accent-ink/90"
                            : preview.is_lapse
                              ? "text-amber-300"
                              : "text-ink-muted"
                        }`}
                      >
                        {preview.interval_days}d
                      </span>
                    ) : loadingPreviews && isActive && phase === "grading" ? (
                      <span className="text-[11px] text-ink-muted">...</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {selectedQualityInfo && (
              <p className="mt-2 text-xs text-ink-secondary">
                {selectedQualityInfo.detail}{" "}
                {effectiveQualityPreview !== null &&
                  effectiveQualityPreview !== qualityRaw && (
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
                Duration{" "}
                <span className="font-normal text-ink-muted">(min, optional)</span>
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
                Review Notes{" "}
                <span className="font-normal text-ink-muted">(optional)</span>
              </label>
              <input
                ref={notesRef}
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
);
