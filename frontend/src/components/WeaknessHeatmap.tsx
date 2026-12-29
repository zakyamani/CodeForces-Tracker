import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ApiError,
  fetchWeaknessHeatmap,
  fetchWeaknessHeatmapCell,
} from "../api";
import {
  RATING_BAND_LABELS,
  ROOT_CAUSE_LABELS,
  STATUS_LABELS,
  type HeatmapCell,
  type HeatmapCellDetailResponse,
  type RatingBand,
  type RootCause,
  type WeaknessHeatmapResponse,
} from "../types";

interface WeaknessHeatmapProps {
  onPracticeCell: (tag: string, ratingBand: RatingBand) => void;
}

const WINDOW_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: "All time" },
  { value: 7, label: "7 days" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
];

function cellColorClass(cell: HeatmapCell): string {
  if (cell.weakness_score >= 60) {
    return "bg-red-950/80 text-red-100 hover:bg-red-900/80";
  }
  if (cell.weakness_score >= 40) {
    return "bg-amber-950/80 text-amber-100 hover:bg-amber-900/80";
  }
  if (cell.weakness_score >= 22) {
    return "bg-emerald-950/80 text-emerald-100 hover:bg-emerald-900/80";
  }
  return "bg-accent-soft text-accent-hover hover:bg-emerald-950";
}

function cellBorderClass(cell: HeatmapCell): string {
  if (cell.confidence === "low") {
    return "border-dashed border-amber-400/70";
  }
  if (cell.confidence === "none") {
    return "border-dotted border-border-strong";
  }
  if (cell.weakness_score >= 60) {
    return "border-red-500/60";
  }
  if (cell.weakness_score >= 40) {
    return "border-amber-500/60";
  }
  return "border-accent/40";
}

function confidenceLabel(confidence: HeatmapCell["confidence"]): string {
  if (confidence === "high") return "High confidence (8+ reviews)";
  if (confidence === "medium") return "Medium confidence (3-7 reviews)";
  if (confidence === "low") return "Low confidence (<3 reviews)";
  return "No reviews yet";
}

export function WeaknessHeatmap({ onPracticeCell }: WeaknessHeatmapProps) {
  const [windowDays, setWindowDays] = useState<number | null>(null);
  const [data, setData] = useState<WeaknessHeatmapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedCell, setSelectedCell] = useState<HeatmapCell | null>(null);
  const [detail, setDetail] = useState<HeatmapCellDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const loadHeatmap = useCallback(async (days: number | null) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetchWeaknessHeatmap(days);
      setData(response);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load weakness heatmap.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHeatmap(windowDays);
  }, [windowDays, loadHeatmap]);

  useEffect(() => {
    if (!selectedCell) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelectedCell(null);
        setDetail(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedCell]);

  const cellMap = useMemo(() => {
    const map = new Map<string, HeatmapCell>();
    if (data) {
      for (const cell of data.cells) {
        map.set(`${cell.tag}::${cell.rating_band}`, cell);
      }
    }
    return map;
  }, [data]);

  async function openCell(cell: HeatmapCell) {
    setSelectedCell(cell);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const res = await fetchWeaknessHeatmapCell(
        cell.tag,
        cell.rating_band,
        windowDays
      );
      setDetail(res);
    } catch (err) {
      setDetailError(err instanceof ApiError ? err.message : "Failed to load cell details.");
    } finally {
      setDetailLoading(false);
    }
  }

  return (
    <section aria-labelledby="weakness-heatmap-heading" className="space-y-5">
      <div className="rounded-lg border border-border-subtle bg-surface p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2
              id="weakness-heatmap-heading"
              className="text-base font-semibold tracking-tight text-ink-primary"
            >
              Tag Weakness Heatmap
            </h2>
            <p className="mt-0.5 text-sm text-ink-secondary">
              Composite score (0-100) using Empirical Bayes smoothing (alpha ={" "}
              {data ? data.alpha : 3}) over active reviews and upsolve backlog.
            </p>
          </div>

          <div
            role="group"
            aria-label="Review time window"
            className="flex flex-wrap gap-1.5"
          >
            {WINDOW_OPTIONS.map((opt) => {
              const active = windowDays === opt.value;
              return (
                <button
                  key={opt.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setWindowDays(opt.value)}
                  className={`min-h-11 rounded-md border px-3 py-1.5 font-mono text-xs transition-colors sm:min-h-9 ${
                    active
                      ? "border-accent bg-accent-soft font-semibold text-accent-hover"
                      : "border-border-strong bg-surface-elevated text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Legend & Global Priors */}
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border-subtle pt-3 text-xs text-ink-secondary">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-accent/40 bg-accent-soft" />
            <span>&lt;22</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-accent/40 bg-emerald-950/80" />
            <span>22–39</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-amber-500/60 bg-amber-950/80" />
            <span>40–59</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-red-500/60 bg-red-950/80" />
            <span>60+</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-dashed border-amber-400/70 bg-transparent" />
            <span>Low confidence (&lt;3 reviews)</span>
          </span>
          {data && (
            <span className="font-mono text-ink-muted sm:ml-auto">
              Prior L0={(data.prior_lapse_rate * 100).toFixed(0)}%, D0=
              {(data.prior_quality_deficit * 100).toFixed(0)}%
            </span>
          )}
        </div>
      </div>

      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-border-subtle bg-surface p-8 text-center text-sm text-ink-secondary"
        >
          Calculating tag x rating band weakness matrix...
        </div>
      )}

      {!loading && error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/40 p-6"
        >
          <p className="text-sm font-medium text-red-200">
            Failed to load weakness heatmap.
          </p>
          <p className="mt-1 text-sm text-red-300/90">{error}</p>
          <button
            type="button"
            onClick={() => void loadHeatmap(windowDays)}
            className="mt-4 min-h-11 rounded-md border border-red-400/50 bg-red-950/80 px-4 py-2 text-sm font-medium text-red-100 hover:bg-red-900/80"
          >
            Try Again
          </button>
        </div>
      )}

      {!loading && !error && data && data.tags.length === 0 && (
        <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center">
          <p className="text-sm font-medium text-ink-primary">
            No tagged problems available yet.
          </p>
          <p className="mt-1 text-sm text-ink-secondary">
            Sync your Codeforces handle in the header to populate problem tags and build your weakness matrix.
          </p>
        </div>
      )}

      {!loading && !error && data && data.tags.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border-subtle bg-surface p-3 sm:p-4">
          <div className="min-w-[680px]">
            {/* Header Row */}
            <div className="mb-2 grid grid-cols-[180px_repeat(6,minmax(80px,1fr))] gap-2 text-xs font-semibold text-ink-secondary">
              <div className="px-2 py-1">Tag</div>
              {data.rating_bands.map((band) => (
                <div key={band} className="px-1 py-1 text-center font-mono">
                  {RATING_BAND_LABELS[band]}
                </div>
              ))}
            </div>

            {/* Matrix Rows */}
            <div className="space-y-2">
              {data.tags.map((tag) => (
                <div
                  key={tag}
                  className="grid grid-cols-[180px_repeat(6,minmax(80px,1fr))] items-center gap-2"
                >
                  <div className="truncate px-2 font-mono text-xs font-medium text-ink-primary" title={tag}>
                    {tag}
                  </div>
                  {data.rating_bands.map((band) => {
                    const cell = cellMap.get(`${tag}::${band}`);
                    if (!cell) {
                      return (
                        <div
                          key={band}
                          aria-label={`${tag} ${RATING_BAND_LABELS[band]} empty`}
                          className="flex h-14 items-center justify-center rounded-md border border-border-subtle/50 bg-canvas font-mono text-xs text-ink-muted/40"
                        >
                          -
                        </div>
                      );
                    }
                    return (
                      <button
                        key={band}
                        type="button"
                        data-testid={`heatmap-cell-${tag}-${band}`}
                        data-confidence={cell.confidence}
                        onClick={() => void openCell(cell)}
                        className={`flex h-14 flex-col items-center justify-center rounded-md border px-1 py-1 font-mono transition-colors ${cellColorClass(
                          cell
                        )} ${cellBorderClass(cell)}`}
                        title={`${tag} (${RATING_BAND_LABELS[band]}): W=${cell.weakness_score}, ${cell.review_count} reviews, ${cell.to_upsolve_count} to upsolve`}
                      >
                        <span className="text-sm font-semibold tabular-nums">
                          {cell.weakness_score.toFixed(1)}
                        </span>
                        <span className="text-[10px] tabular-nums opacity-85">
                          {cell.total_items}p · {cell.review_count}r
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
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
            }
          }}
        >
          <div className="flex h-full w-full max-w-md flex-col border-l border-border-strong bg-surface p-5 sm:p-6 overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-border-subtle pb-4">
              <div className="min-w-0">
                <h3
                  id="heatmap-drawer-title"
                  className="font-mono text-base font-semibold text-ink-primary break-words"
                >
                  {selectedCell.tag} · {RATING_BAND_LABELS[selectedCell.rating_band]}
                </h3>
                <p className="mt-1 text-xs text-ink-secondary">
                  {confidenceLabel(selectedCell.confidence)}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close drill-down drawer"
                onClick={() => {
                  setSelectedCell(null);
                  setDetail(null);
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
                <span className="block text-[11px] text-ink-muted">Smoothed Lapse</span>
                <span className="mt-1 block text-lg font-semibold text-ink-primary">
                  {(selectedCell.smoothed_lapse_rate * 100).toFixed(1)}%
                </span>
              </div>
              <div className="rounded-md border border-border-subtle bg-canvas p-3">
                <span className="block text-[11px] text-ink-muted">Quality Deficit</span>
                <span className="mt-1 block text-base font-semibold text-ink-primary">
                  {(selectedCell.smoothed_quality_deficit * 100).toFixed(1)}%
                </span>
              </div>
              <div className="rounded-md border border-border-subtle bg-canvas p-3">
                <span className="block text-[11px] text-ink-muted">To Upsolve Backlog</span>
                <span className="mt-1 block text-base font-semibold text-ink-primary">
                  {selectedCell.to_upsolve_count} / {selectedCell.total_items}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                const tag = selectedCell.tag;
                const band = selectedCell.rating_band;
                setSelectedCell(null);
                setDetail(null);
                onPracticeCell(tag, band);
              }}
              className="mt-4 min-h-11 w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
            >
              Practice 1 Problem from This Cell
            </button>

            <div className="mt-6 space-y-4">
              {detailLoading && (
                <p className="text-xs text-ink-muted">Loading cell breakdown...</p>
              )}

              {detailError && (
                <p role="alert" className="text-xs text-red-300">
                  {detailError}
                </p>
              )}

              {detail && (
                <>
                  <div>
                    <h4 className="mb-2 text-xs font-semibold text-ink-secondary">
                      Root Cause Distribution
                    </h4>
                    <div className="flex flex-wrap gap-2 text-xs">
                      {detail.root_cause_counts.map((rc) => (
                        <span
                          key={rc.root_cause ?? "unspecified"}
                          className="rounded-md border border-border-subtle bg-canvas px-2.5 py-1 text-ink-primary"
                        >
                          {rc.root_cause
                            ? ROOT_CAUSE_LABELS[rc.root_cause as RootCause]
                            : "Unspecified"}{" "}
                          <span className="font-mono text-ink-muted">({rc.count})</span>
                        </span>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h4 className="mb-2 text-xs font-semibold text-ink-secondary">
                      Problems in This Cell ({detail.items.length})
                    </h4>
                    <ul className="space-y-2">
                      {detail.items.map((item) => (
                        <li
                          key={item.id}
                          className="rounded-md border border-border-subtle bg-canvas p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-mono text-xs font-semibold text-accent-hover hover:underline"
                              >
                                {item.code}
                              </a>
                              <p className="mt-0.5 text-sm font-medium text-ink-primary break-words">
                                {item.name}
                              </p>
                              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-ink-secondary">
                                <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5">
                                  {STATUS_LABELS[item.status]}
                                </span>
                                <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 font-mono">
                                  {item.rating !== null ? item.rating : "Unrated"}
                                </span>
                                {item.sr_lapses > 0 && (
                                  <span className="rounded border border-amber-500/40 bg-amber-950/30 px-1.5 py-0.5 font-mono text-amber-200">
                                    {item.sr_lapses} lapses
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
