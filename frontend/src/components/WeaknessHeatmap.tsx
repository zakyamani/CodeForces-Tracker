import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ApiError,
  createItem,
  fetchSubmissionHeatmap,
  fetchSubmissionHeatmapCell,
} from "../api";
import {
  RATING_BAND_LABELS,
  STATUS_LABELS,
  type DominantVerdict,
  type HeatmapMetric,
  type HeatmapMode,
  type RatingBand,
  type SubmissionHeatmapCell,
  type SubmissionHeatmapCellDetailResponse,
  type SubmissionHeatmapProblem,
  type SubmissionHeatmapResponse,
} from "../types";

interface WeaknessHeatmapProps {
  onPracticeCell: (tag: string, ratingBand: RatingBand) => void;
  onUpsolveAdded?: () => Promise<void> | void;
}

const WINDOW_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: "All time" },
  { value: 7, label: "7d" },
  { value: 30, label: "30d" },
  { value: 90, label: "90d" },
];

const METRIC_OPTIONS: { value: HeatmapMetric; label: string }[] = [
  { value: "weakness", label: "Weakness" },
  { value: "solve_rate", label: "Solve Rate" },
  { value: "solved", label: "Solved" },
  { value: "wa", label: "WA" },
  { value: "tle", label: "TLE" },
  { value: "re", label: "RE" },
  { value: "mle", label: "MLE" },
];

function verdictBadgeClass(verdict: DominantVerdict): string {
  if (verdict === "WA") return "bg-red-500/20 text-red-200 border-red-400/40";
  if (verdict === "TLE") return "bg-amber-500/20 text-amber-200 border-amber-400/40";
  if (verdict === "RE") return "bg-purple-500/20 text-purple-200 border-purple-400/40";
  return "bg-sky-500/20 text-sky-200 border-sky-400/40";
}

type WeaknessTier = "weak" | "needs_work" | "average" | "strong";

function getWeaknessTier(score: number): WeaknessTier {
  if (score >= 30) return "weak";
  if (score >= 18) return "needs_work";
  if (score >= 10) return "average";
  return "strong";
}

function weaknessTierLabel(tier: WeaknessTier): string {
  if (tier === "weak") return "Weak";
  if (tier === "needs_work") return "Needs Work";
  if (tier === "average") return "Average";
  return "Strong";
}

function cellColorClass(cell: SubmissionHeatmapCell, metric: HeatmapMetric): string {
  if (metric === "solve_rate") {
    if (cell.solve_rate_pct >= 90) {
      return "bg-emerald-950/85 text-emerald-200 hover:bg-emerald-900/85";
    }
    if (cell.solve_rate_pct >= 70) {
      return "bg-surface-elevated text-ink-primary hover:bg-border-subtle";
    }
    if (cell.solve_rate_pct >= 40) {
      return "bg-amber-950/85 text-amber-200 hover:bg-amber-900/85";
    }
    return "bg-red-950/90 text-red-200 hover:bg-red-900/90";
  }
  if (metric === "solved") {
    if (cell.solved === 0) return "bg-red-950/70 text-red-200 hover:bg-red-900/80";
    if (cell.solved >= 5) return "bg-emerald-950/85 text-emerald-200 hover:bg-emerald-900/85";
    return "bg-surface-elevated text-ink-primary hover:bg-border-subtle";
  }
  if (metric === "wa" || metric === "tle" || metric === "re" || metric === "mle") {
    const val =
      metric === "wa"
        ? cell.wa_cnt
        : metric === "tle"
          ? cell.tle_cnt
          : metric === "re"
            ? cell.re_cnt
            : cell.mle_cnt;
    if (val === 0) return "bg-emerald-950/60 text-emerald-300/80 hover:bg-emerald-950/80";
    if (val >= 6) return "bg-red-950/90 text-red-200 hover:bg-red-900/90";
    if (val >= 2) return "bg-amber-950/85 text-amber-200 hover:bg-amber-900/85";
    return "bg-surface-elevated text-ink-primary hover:bg-border-subtle";
  }
  // Default: weakness score (4-tier distinct palette)
  const tier = getWeaknessTier(cell.weakness_score);
  if (tier === "weak") return "bg-red-950/90 text-red-100 hover:bg-red-900/90";
  if (tier === "needs_work") return "bg-amber-950/85 text-amber-100 hover:bg-amber-900/85";
  if (tier === "average") return "bg-surface-elevated text-ink-primary hover:bg-border-subtle";
  return "bg-emerald-950/80 text-emerald-200 hover:bg-emerald-900/80";
}

function cellBorderClass(cell: SubmissionHeatmapCell, metric: HeatmapMetric): string {
  const dash = cell.confidence === "low" ? "border-dashed" : "border-solid";
  if (metric === "solve_rate") {
    if (cell.solve_rate_pct < 40) return `${dash} border-red-500/80`;
    if (cell.solve_rate_pct < 70) return `${dash} border-amber-500/75`;
    if (cell.solve_rate_pct < 90) return `${dash} border-border-strong`;
    return `${dash} border-emerald-500/70`;
  }
  const tier = getWeaknessTier(cell.weakness_score);
  if (tier === "weak") return `${dash} border-red-500/80`;
  if (tier === "needs_work") return `${dash} border-amber-500/75`;
  if (tier === "average") return `${dash} border-border-strong`;
  return `${dash} border-emerald-500/70`;
}

function formatMetricValue(cell: SubmissionHeatmapCell, metric: HeatmapMetric): string {
  switch (metric) {
    case "solve_rate":
      return `${cell.solve_rate_pct.toFixed(0)}%`;
    case "solved":
      return `${cell.solved}`;
    case "wa":
      return `${cell.wa_cnt}`;
    case "tle":
      return `${cell.tle_cnt}`;
    case "re":
      return `${cell.re_cnt}`;
    case "mle":
      return `${cell.mle_cnt}`;
    default:
      return cell.weakness_score.toFixed(1);
  }
}

export function WeaknessHeatmap({
  onPracticeCell,
  onUpsolveAdded,
}: WeaknessHeatmapProps) {
  const [contestOnly, setContestOnly] = useState<0 | 1>(0);
  const [mode, setMode] = useState<HeatmapMode>("submissions");
  const [windowDays, setWindowDays] = useState<number | null>(null);
  const [metric, setMetric] = useState<HeatmapMetric>("weakness");
  const [weakOnly, setWeakOnly] = useState(false);

  const [data, setData] = useState<SubmissionHeatmapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedCell, setSelectedCell] = useState<SubmissionHeatmapCell | null>(null);
  const [detail, setDetail] = useState<SubmissionHeatmapCellDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [addingProblemId, setAddingProblemId] = useState<number | null>(null);
  const [drawerNotice, setDrawerNotice] = useState<string | null>(null);

  const loadHeatmap = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetchSubmissionHeatmap({
        contest_only: contestOnly,
        window_days: windowDays,
        mode,
      });
      setData(response);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load submission heatmap.");
    } finally {
      setLoading(false);
    }
  }, [contestOnly, windowDays, mode]);

  useEffect(() => {
    void loadHeatmap();
  }, [loadHeatmap]);

  useEffect(() => {
    if (!selectedCell) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelectedCell(null);
        setDetail(null);
        setDrawerNotice(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedCell]);

  const cellMap = useMemo(() => {
    const map = new Map<string, SubmissionHeatmapCell>();
    if (data) {
      for (const cell of data.cells) {
        map.set(`${cell.tag}::${cell.rating_band}`, cell);
      }
    }
    return map;
  }, [data]);

  const topWeakCells = useMemo(() => {
    if (!data) return [];
    return [...data.cells]
      .sort((a, b) => b.weakness_score - a.weakness_score)
      .slice(0, 4);
  }, [data]);

  const strongestCells = useMemo(() => {
    if (!data) return [];
    const reliable = data.cells.filter((c) => c.attempted >= 3);
    const pool = reliable.length > 0 ? reliable : data.cells;
    return [...pool]
      .sort((a, b) => a.weakness_score - b.weakness_score)
      .slice(0, 4);
  }, [data]);

  const sortedTags = useMemo(() => {
    if (!data) return [];
    const maxScoreByTag = new Map<string, number>();
    for (const cell of data.cells) {
      const prev = maxScoreByTag.get(cell.tag) ?? -1;
      if (cell.weakness_score > prev) {
        maxScoreByTag.set(cell.tag, cell.weakness_score);
      }
    }
    const ordered = [...data.tags].sort(
      (a, b) => (maxScoreByTag.get(b) ?? 0) - (maxScoreByTag.get(a) ?? 0)
    );
    if (!weakOnly) return ordered;
    return ordered.filter((tag) => (maxScoreByTag.get(tag) ?? 0) >= 18);
  }, [data, weakOnly]);

  async function openCell(cell: SubmissionHeatmapCell) {
    setSelectedCell(cell);
    setDetail(null);
    setDetailError(null);
    setDrawerNotice(null);
    setDetailLoading(true);
    try {
      const res = await fetchSubmissionHeatmapCell({
        tag: cell.tag,
        rating_band: cell.rating_band,
        contest_only: contestOnly,
        window_days: windowDays,
      });
      setDetail(res);
    } catch (err) {
      setDetailError(err instanceof ApiError ? err.message : "Failed to load cell details.");
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleAddToUpsolve(problem: SubmissionHeatmapProblem) {
    setAddingProblemId(problem.problem_id);
    setDrawerNotice(null);
    try {
      const created = await createItem({
        url: problem.url,
        name: problem.name,
        rating: problem.rating,
        root_cause: null,
        pitfall_note: "",
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              problems: prev.problems.map((p) =>
                p.problem_id === problem.problem_id
                  ? {
                      ...p,
                      in_upsolve: true,
                      upsolve_item_id: created.id,
                      status: created.status,
                    }
                  : p
              ),
            }
          : prev
      );
      setDrawerNotice(`Added ${problem.code} to your upsolve queue.`);
      await onUpsolveAdded?.();
    } catch (err) {
      setDrawerNotice(
        err instanceof ApiError ? err.message : "Failed to add problem to upsolve queue."
      );
    } finally {
      setAddingProblemId(null);
    }
  }

  const verdictTotal = detail
    ? detail.solved + detail.wa_cnt + detail.tle_cnt + detail.re_cnt + detail.mle_cnt
    : 0;

  return (
    <section aria-labelledby="weakness-heatmap-heading" className="space-y-5">
      <div className="border-b border-border-subtle pb-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2
              id="weakness-heatmap-heading"
              className="text-xl font-semibold tracking-tight text-ink-primary"
            >
              Submission-Based Weakness Heatmap
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              Built from pre-AC submissions (WA, TLE, RE, MLE, solved) with Empirical Bayes
              smoothing (alpha = {data ? data.alpha : 2}) and per-problem error cap.
            </p>
            {data && (
              <p className="mt-2 font-mono text-xs tabular-nums text-ink-muted">
                Unique problems: {data.total_solved_unique} / {data.total_attempted_unique}{" "}
                solved · Prior U0={(data.prior_unsolved_rate * 100).toFixed(0)}%, E0=
                {(data.prior_error_score * 100).toFixed(0)}%
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:items-end">
            {/* Scope Toggle: All vs Contest Only */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Submission scope">
              <button
                type="button"
                aria-pressed={contestOnly === 0}
                onClick={() => setContestOnly(0)}
                className={`min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-9 ${
                  contestOnly === 0
                    ? "border-accent bg-accent-soft text-accent-hover"
                    : "border-border-strong bg-surface-elevated text-ink-secondary hover:text-ink-primary"
                }`}
              >
                All Submissions
              </button>
              <button
                type="button"
                aria-pressed={contestOnly === 1}
                onClick={() => setContestOnly(1)}
                className={`min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-9 ${
                  contestOnly === 1
                    ? "border-accent bg-accent-soft text-accent-hover"
                    : "border-border-strong bg-surface-elevated text-ink-secondary hover:text-ink-primary"
                }`}
              >
                Contest Only
              </button>
            </div>

            {/* Source Mode Toggle: Submissions vs Hybrid */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Scoring mode">
              <button
                type="button"
                aria-pressed={mode === "submissions"}
                onClick={() => setMode("submissions")}
                className={`min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-9 ${
                  mode === "submissions"
                    ? "border-accent bg-accent-soft text-accent-hover"
                    : "border-border-strong bg-surface-elevated text-ink-secondary hover:text-ink-primary"
                }`}
              >
                Submissions
              </button>
              <button
                type="button"
                aria-pressed={mode === "hybrid"}
                onClick={() => setMode("hybrid")}
                className={`min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-9 ${
                  mode === "hybrid"
                    ? "border-accent bg-accent-soft text-accent-hover"
                    : "border-border-strong bg-surface-elevated text-ink-secondary hover:text-ink-primary"
                }`}
              >
                Submissions + Reviews
              </button>
            </div>
          </div>
        </div>

        {/* Metric Switcher & Time Window */}
        <div className="mt-4 flex flex-col gap-3 border-t border-border-subtle pt-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Heatmap metric">
            {METRIC_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={metric === opt.value}
                onClick={() => setMetric(opt.value)}
                className={`min-h-11 rounded-md border px-2.5 py-1 font-mono text-xs transition-colors sm:min-h-8 ${
                  metric === opt.value
                    ? "border-accent bg-accent-soft font-semibold text-accent-hover"
                    : "border-border-subtle bg-canvas text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Time window">
            {WINDOW_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                aria-pressed={windowDays === opt.value}
                onClick={() => setWindowDays(opt.value)}
                className={`min-h-11 rounded-md border px-2.5 py-1 font-mono text-xs transition-colors sm:min-h-8 ${
                  windowDays === opt.value
                    ? "border-accent bg-accent-soft font-semibold text-accent-hover"
                    : "border-border-subtle bg-canvas text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-border-subtle bg-surface p-8 text-center text-sm text-ink-secondary"
        >
          Computing submission weakness matrix...
        </div>
      )}

      {!loading && error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/40 p-6"
        >
          <p className="text-sm font-medium text-red-200">
            Failed to load submission heatmap.
          </p>
          <p className="mt-1 text-sm text-red-300/90">{error}</p>
          <button
            type="button"
            onClick={() => void loadHeatmap()}
            className="mt-4 min-h-11 rounded-md border border-red-400/50 bg-red-950/80 px-4 py-2 text-sm font-medium text-red-100 hover:bg-red-900/80"
          >
            Try Again
          </button>
        </div>
      )}

      {!loading && !error && data && data.tags.length === 0 && (
        <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center">
          <p className="text-sm font-medium text-ink-primary">
            No submission data found for this filter.
          </p>
          <p className="mt-1 text-sm text-ink-secondary">
            Sync your Codeforces handle in the header or switch back to All Submissions / All time.
          </p>
        </div>
      )}

      {!loading && !error && data && data.tags.length > 0 && (
        <div className="space-y-4">
          {/* Minimal Inline Summary: Weakest vs Strongest */}
          <div className="grid grid-cols-1 gap-4 rounded-lg border border-border-subtle bg-surface p-4 lg:grid-cols-2">
            <div>
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-red-300">
                Weakest
              </span>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {topWeakCells.map((cell) => (
                  <button
                    key={`${cell.tag}-${cell.rating_band}`}
                    type="button"
                    onClick={() => void openCell(cell)}
                    className="inline-flex min-h-9 items-center gap-2 rounded-md border border-red-500/35 bg-red-950/30 px-2.5 py-1 font-mono text-xs transition-colors hover:border-red-400/70"
                  >
                    <span className="text-ink-primary">{cell.tag}</span>
                    <span className="text-ink-muted">
                      {RATING_BAND_LABELS[cell.rating_band]}
                    </span>
                    <span className="font-semibold tabular-nums text-red-300">
                      {cell.weakness_score.toFixed(1)}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-border-subtle pt-3 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-emerald-300">
                Strongest
              </span>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {strongestCells.map((cell) => (
                  <button
                    key={`${cell.tag}-${cell.rating_band}`}
                    type="button"
                    onClick={() => void openCell(cell)}
                    className="inline-flex min-h-9 items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-950/25 px-2.5 py-1 font-mono text-xs transition-colors hover:border-emerald-400/65"
                  >
                    <span className="text-ink-primary">{cell.tag}</span>
                    <span className="text-ink-muted">
                      {RATING_BAND_LABELS[cell.rating_band]}
                    </span>
                    <span className="font-semibold tabular-nums text-emerald-300">
                      {cell.weakness_score.toFixed(1)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Quiet Color Legend + Weak Only Filter */}
          <div className="flex flex-col gap-3 px-1 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-secondary">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-sm border border-red-500 bg-red-950"
                />
                <span>Weak (&ge;30)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-sm border border-amber-500 bg-amber-950"
                />
                <span>Needs Work (18-29)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-sm border border-border-strong bg-surface-elevated"
                />
                <span>Average (10-17)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-sm border border-emerald-500 bg-emerald-950"
                />
                <span>Strong (&lt;10)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-ink-muted">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-sm border border-dashed border-ink-secondary bg-canvas"
                />
                <span>Low sample (&lt;3)</span>
              </span>
            </div>

            <button
              type="button"
              aria-pressed={weakOnly}
              onClick={() => setWeakOnly((prev) => !prev)}
              className={`min-h-11 shrink-0 rounded-md border px-3 py-1 font-mono text-xs transition-colors sm:min-h-8 ${
                weakOnly
                  ? "border-red-400/70 bg-red-950/50 text-red-200"
                  : "border-border-subtle text-ink-secondary hover:border-border-strong hover:text-ink-primary"
              }`}
            >
              {weakOnly ? "Weak Tags Only" : "Filter: Weak Only"}
            </button>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border-subtle bg-surface p-3 sm:p-4">
            {sortedTags.length === 0 ? (
              <p className="py-6 text-center text-xs text-ink-secondary">
                No tags meet the Weak / Needs Work threshold (&ge;18) for this filter.
              </p>
            ) : (
              <div className="min-w-[800px]">
                {/* Header Row */}
                <div className="mb-2 grid grid-cols-[185px_repeat(7,minmax(84px,1fr))] gap-2 text-xs font-semibold text-ink-secondary">
                  <div className="px-2 py-1">Tag (weakest first)</div>
                  {data.rating_bands.map((band) => (
                    <div key={band} className="px-1 py-1 text-center font-mono">
                      {RATING_BAND_LABELS[band]}
                    </div>
                  ))}
                </div>

                {/* Matrix Rows */}
                <div className="space-y-2">
                  {sortedTags.map((tag) => {
                    const rowMax = data.rating_bands.reduce((max, b) => {
                      const c = cellMap.get(`${tag}::${b}`);
                      return c ? Math.max(max, c.weakness_score) : max;
                    }, 0);
                    const rowTier = getWeaknessTier(rowMax);
                    const dotColor =
                      rowTier === "weak"
                        ? "bg-red-500"
                        : rowTier === "needs_work"
                          ? "bg-amber-400"
                          : rowTier === "average"
                            ? "bg-ink-muted"
                            : "bg-emerald-400";

                    return (
                      <div
                        key={tag}
                        className="grid grid-cols-[185px_repeat(7,minmax(84px,1fr))] items-center gap-2"
                      >
                        <div
                          className="flex min-w-0 items-center gap-2 px-2 font-mono text-xs font-medium text-ink-primary"
                          title={`${tag} (max weakness ${rowMax.toFixed(1)} - ${weaknessTierLabel(rowTier)})`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`}
                          />
                          <span className="truncate">{tag}</span>
                        </div>
                        {data.rating_bands.map((band) => {
                          const cell = cellMap.get(`${tag}::${band}`);
                          if (!cell) {
                            return (
                              <div
                                key={band}
                                aria-label={`${tag} ${RATING_BAND_LABELS[band]} empty`}
                                className="flex h-16 items-center justify-center rounded-md border border-border-subtle/50 bg-canvas font-mono text-xs text-ink-muted/40"
                              >
                                -
                              </div>
                            );
                          }
                          const cellTier = getWeaknessTier(cell.weakness_score);
                          return (
                            <button
                              key={band}
                              type="button"
                              data-testid={`heatmap-cell-${tag}-${band}`}
                              data-confidence={cell.confidence}
                              data-tier={cellTier}
                              onClick={() => void openCell(cell)}
                              className={`relative flex h-16 flex-col items-center justify-center rounded-md border px-1 py-1 font-mono transition-colors ${cellColorClass(
                                cell,
                                metric
                              )} ${cellBorderClass(cell, metric)}`}
                              title={`${tag} (${RATING_BAND_LABELS[band]}): ${weaknessTierLabel(cellTier)} · W=${cell.weakness_score}, ${cell.solved}/${cell.attempted} solved, WA=${cell.wa_cnt}, TLE=${cell.tle_cnt}, RE=${cell.re_cnt}, MLE=${cell.mle_cnt}`}
                            >
                              <span className="text-sm font-semibold tabular-nums">
                                {formatMetricValue(cell, metric)}
                              </span>
                              <span className="text-[10px] tabular-nums opacity-85">
                                {cell.solved}/{cell.attempted}
                              </span>
                              {cell.dominant_verdict && (
                                <span
                                  className={`mt-0.5 rounded border px-1 text-[9px] font-semibold leading-tight ${verdictBadgeClass(
                                    cell.dominant_verdict
                                  )}`}
                                >
                                  {cell.dominant_verdict}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Drill-Down Drawer */}
      {selectedCell && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="heatmap-drawer-title"
          className="fixed inset-0 z-50 flex justify-end bg-black/70"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedCell(null);
              setDetail(null);
              setDrawerNotice(null);
            }
          }}
        >
          <div className="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-border-strong bg-surface p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3 border-b border-border-subtle pb-4">
              <div className="min-w-0">
                <h3
                  id="heatmap-drawer-title"
                  className="break-words font-mono text-base font-semibold text-ink-primary"
                >
                  {selectedCell.tag} · {RATING_BAND_LABELS[selectedCell.rating_band]}
                </h3>
                <p className="mt-1 text-xs text-ink-secondary">
                  {selectedCell.solved}/{selectedCell.attempted} solved (
                  {selectedCell.solve_rate_pct.toFixed(1)}%) · {selectedCell.confidence}{" "}
                  confidence
                </p>
              </div>
              <button
                type="button"
                aria-label="Close drill-down drawer"
                onClick={() => {
                  setSelectedCell(null);
                  setDetail(null);
                  setDrawerNotice(null);
                }}
                className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink-primary sm:min-h-9"
              >
                Close
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5 font-mono text-xs tabular-nums">
              <div className="rounded-md border border-border-subtle bg-canvas p-3">
                <span className="block text-[11px] text-ink-muted">Weakness Score</span>
                <span className="mt-1 block text-lg font-semibold text-ink-primary">
                  {selectedCell.weakness_score.toFixed(1)}
                </span>
              </div>
              <div className="rounded-md border border-border-subtle bg-canvas p-3">
                <span className="block text-[11px] text-ink-muted">Smoothed Error</span>
                <span className="mt-1 block text-lg font-semibold text-ink-primary">
                  {(selectedCell.smoothed_error * 100).toFixed(1)}%
                </span>
              </div>
            </div>

            {/* Stacked Bar: OK / WA / TLE / RE / MLE */}
            {detail && (
              <div className="mt-4 rounded-md border border-border-subtle bg-canvas p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-ink-secondary">
                  <span>Verdict Proportions</span>
                  <span className="font-mono text-[11px] font-normal text-ink-muted">
                    pre-AC
                  </span>
                </div>
                {verdictTotal > 0 ? (
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface-elevated">
                    {detail.solved > 0 && (
                      <div
                        className="h-full bg-accent"
                        style={{ width: `${(detail.solved / verdictTotal) * 100}%` }}
                        title={`OK: ${detail.solved}`}
                      />
                    )}
                    {detail.wa_cnt > 0 && (
                      <div
                        className="h-full bg-red-500"
                        style={{ width: `${(detail.wa_cnt / verdictTotal) * 100}%` }}
                        title={`WA: ${detail.wa_cnt}`}
                      />
                    )}
                    {detail.tle_cnt > 0 && (
                      <div
                        className="h-full bg-amber-400"
                        style={{ width: `${(detail.tle_cnt / verdictTotal) * 100}%` }}
                        title={`TLE: ${detail.tle_cnt}`}
                      />
                    )}
                    {detail.re_cnt > 0 && (
                      <div
                        className="h-full bg-purple-400"
                        style={{ width: `${(detail.re_cnt / verdictTotal) * 100}%` }}
                        title={`RE: ${detail.re_cnt}`}
                      />
                    )}
                    {detail.mle_cnt > 0 && (
                      <div
                        className="h-full bg-sky-400"
                        style={{ width: `${(detail.mle_cnt / verdictTotal) * 100}%` }}
                        title={`MLE: ${detail.mle_cnt}`}
                      />
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-ink-muted">No verdict data.</p>
                )}
                <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-ink-secondary">
                  <span className="text-accent-hover">OK {detail.solved}</span>
                  <span className="text-red-300">WA {detail.wa_cnt}</span>
                  <span className="text-amber-300">TLE {detail.tle_cnt}</span>
                  <span className="text-purple-300">RE {detail.re_cnt}</span>
                  <span className="text-sky-300">MLE {detail.mle_cnt}</span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const tag = selectedCell.tag;
                const band = selectedCell.rating_band;
                setSelectedCell(null);
                setDetail(null);
                setDrawerNotice(null);
                onPracticeCell(tag, band);
              }}
              className="mt-4 min-h-11 w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
            >
              Filter in Problems
            </button>

            {drawerNotice && (
              <p
                role="status"
                className="mt-3 rounded-md border border-accent/40 bg-accent-soft px-3 py-2 text-xs text-green-200"
              >
                {drawerNotice}
              </p>
            )}

            <div className="mt-5 space-y-3">
              {detailLoading && (
                <p className="text-xs text-ink-muted">Loading cell problems...</p>
              )}
              {detailError && (
                <p role="alert" className="text-xs text-red-300">
                  {detailError}
                </p>
              )}
              {detail && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold text-ink-secondary">
                    Problems in This Cell ({detail.problems.length})
                  </h4>
                  <ul className="space-y-2">
                    {detail.problems.map((problem) => (
                      <li
                        key={problem.problem_id}
                        className="rounded-md border border-border-subtle bg-canvas p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <a
                              href={problem.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono text-xs font-semibold text-accent-hover hover:underline"
                            >
                              {problem.code}
                            </a>
                            <p className="mt-0.5 break-words text-sm font-medium text-ink-primary">
                              {problem.name}
                            </p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-[10px]">
                              <span
                                className={`rounded border px-1.5 py-0.5 ${
                                  problem.is_solved
                                    ? "border-accent/40 bg-accent-soft text-accent-hover"
                                    : "border-red-500/40 bg-red-950/40 text-red-200"
                                }`}
                              >
                                {problem.is_solved ? "AC" : "Unsolved"}
                              </span>
                              {problem.wa_cnt > 0 && (
                                <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 text-red-300">
                                  WA×{problem.wa_cnt}
                                </span>
                              )}
                              {problem.tle_cnt > 0 && (
                                <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 text-amber-300">
                                  TLE×{problem.tle_cnt}
                                </span>
                              )}
                              {problem.re_cnt > 0 && (
                                <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 text-purple-300">
                                  RE×{problem.re_cnt}
                                </span>
                              )}
                              {problem.mle_cnt > 0 && (
                                <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 text-sky-300">
                                  MLE×{problem.mle_cnt}
                                </span>
                              )}
                            </div>
                          </div>

                          {problem.in_upsolve ? (
                            <span className="shrink-0 rounded border border-border-subtle bg-surface px-2 py-1 text-[10px] text-ink-muted">
                              {problem.status ? STATUS_LABELS[problem.status] : "In queue"}
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={addingProblemId === problem.problem_id}
                              onClick={() => void handleAddToUpsolve(problem)}
                              className="min-h-11 shrink-0 rounded-md border border-accent/50 bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-hover hover:bg-accent hover:text-accent-ink disabled:opacity-60 sm:min-h-8"
                            >
                              {addingProblemId === problem.problem_id
                                ? "Adding..."
                                : "Add to Upsolve"}
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
