import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  COMPANION_STREAM_URL,
  fetchAnalyticsSummary,
  fetchCompanionStatus,
  fetchHealth,
  fetchItems,
  fetchQueue,
  fetchRecommendations,
  fetchSyncState,
  generateRecommendations,
} from "./api";
import { AnalyticsSummary } from "./components/AnalyticsSummary";
import { DailyQueue } from "./components/DailyQueue";
import { DiagnosticsPanels } from "./components/DiagnosticsPanels";
import { FilterBar } from "./components/FilterBar";
import { MiniMashupPanel } from "./components/MiniMashupPanel";
import { NotesLogTab } from "./components/NotesLogTab";
import { ProblemList } from "./components/ProblemList";
import { QuickAddForm } from "./components/QuickAddForm";
import { RecommendTab } from "./components/RecommendTab";
import { SyncBar } from "./components/SyncBar";
import { TodayTab } from "./components/TodayTab";
import { WeaknessHeatmap } from "./components/WeaknessHeatmap";
import {
  EMPTY_FILTERS,
  RATING_BAND_RANGES,
  type AnalyticsSummary as AnalyticsSummaryData,
  type CompanionProblemEvent,
  type CompanionStatus,
  type DailyQueue as DailyQueueData,
  type ItemFilters,
  type ProblemHint,
  type RatingBand,
  type RecommendationListResponse,
  type ReviewResult,
  type SyncResult,
  type SyncState,
  type UpsolveItem,
} from "./types";

interface CompanionBatchToast {
  batchId: string;
  count: number;
  lastName: string;
}

type ConnectionState = "checking" | "connected" | "offline";
type ActiveTab = "today" | "diagnose" | "recommend" | "queue" | "items" | "notes";

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("today");
  const [items, setItems] = useState<UpsolveItem[]>([]);
  const [filters, setFilters] = useState<ItemFilters>(EMPTY_FILTERS);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [queue, setQueue] = useState<DailyQueueData | null>(null);
  const [summary, setSummary] = useState<AnalyticsSummaryData | null>(null);
  const [recs, setRecs] = useState<RecommendationListResponse | null>(null);
  const [generatingRecs, setGeneratingRecs] = useState(false);
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [companionStatus, setCompanionStatus] = useState<CompanionStatus | null>(null);
  const [companionToast, setCompanionToast] = useState<CompanionBatchToast | null>(null);
  const [lastReview, setLastReview] = useState<ReviewResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("checking");
  const toastTimerRef = useRef<number | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [health, itemList, queueData, summaryData, latestSync, compStatus, recData] =
        await Promise.all([
          fetchHealth(),
          fetchItems(filters),
          fetchQueue(),
          fetchAnalyticsSummary(),
          fetchSyncState(),
          fetchCompanionStatus().catch(() => null),
          fetchRecommendations().catch(() => null),
        ]);
      setConnection(health.status === "ok" ? "connected" : "offline");
      setItems(itemList);
      setQueue(queueData);
      setSummary(summaryData);
      setSyncState(latestSync);
      if (compStatus) {
        setCompanionStatus(compStatus);
      }
      if (recData) {
        setRecs(recData);
      }
    } catch (err) {
      setConnection("offline");
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to connect to the backend API on port 8000.");
      }
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void loadData();
    // Initial load only; subsequent filter changes use handleFiltersChange below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyFilters = useCallback(async (nextFilters: ItemFilters) => {
    setFilters(nextFilters);
    const minVal = nextFilters.min_rating.trim() ? Number(nextFilters.min_rating.trim()) : null;
    const maxVal = nextFilters.max_rating.trim() ? Number(nextFilters.max_rating.trim()) : null;
    if (minVal !== null && maxVal !== null && minVal > maxVal) {
      setRangeError("Min Rating cannot be greater than Max Rating.");
      return;
    }
    setRangeError(null);
    setItemsLoading(true);
    setError(null);
    try {
      const filtered = await fetchItems(nextFilters);
      setItems(filtered);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Failed to apply filters on the backend.");
      }
    } finally {
      setItemsLoading(false);
    }
  }, []);

  const refreshAllData = useCallback(async () => {
    const [itemList, queueData, summaryData, recData] = await Promise.all([
      fetchItems(filters),
      fetchQueue(),
      fetchAnalyticsSummary(),
      fetchRecommendations().catch(() => null),
    ]);
    setItems(itemList);
    setQueue(queueData);
    setSummary(summaryData);
    if (recData) {
      setRecs(recData);
    }
    setConnection("connected");
  }, [filters]);

  const handleGenerateRecs = useCallback(async () => {
    setGeneratingRecs(true);
    try {
      const generated = await generateRecommendations();
      setRecs(generated);
    } finally {
      setGeneratingRecs(false);
    }
  }, []);

  // Subscribe to Competitive Companion SSE stream for live updates & grouped batch toasts
  useEffect(() => {
    if (typeof EventSource === "undefined") {
      return;
    }
    const source = new EventSource(COMPANION_STREAM_URL);

    source.addEventListener("connected", (event) => {
      try {
        const statusData = JSON.parse((event as MessageEvent).data) as CompanionStatus;
        setCompanionStatus(statusData);
      } catch {
        // ignore malformed status payloads
      }
    });

    source.addEventListener("problem", (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent).data) as CompanionProblemEvent;
        setCompanionStatus((prev) =>
          prev
            ? {
                ...prev,
                last_captured_at: payload.captured_at,
                total_captured: prev.total_captured + 1,
              }
            : prev
        );
        setCompanionToast((prev) => {
          if (prev && prev.batchId === payload.batch_id) {
            return {
              batchId: payload.batch_id,
              count: prev.count + 1,
              lastName: payload.name,
            };
          }
          return {
            batchId: payload.batch_id,
            count: 1,
            lastName: payload.name,
          };
        });
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
          setCompanionToast(null);
        }, 6000);
        void refreshAllData().catch(() => {});
      } catch {
        // ignore malformed problem events
      }
    });

    return () => {
      source.close();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [refreshAllData]);

  function handleCreated() {
    void refreshAllData().catch(() => {});
  }

  async function handleSynced(result: SyncResult) {
    setSyncState((prev) => ({
      handle: result.handle,
      current_rating: result.current_rating,
      last_submission_id: result.last_submission_id,
      daily_review_cap: prev?.daily_review_cap ?? 3,
      target_rating: prev?.target_rating ?? 1600,
      last_synced_at: result.last_synced_at,
      last_catalog_synced_at: prev?.last_catalog_synced_at ?? null,
    }));
    await refreshAllData();
  }

  async function handleReviewed(result: ReviewResult) {
    setLastReview(result);
    await refreshAllData();
  }

  function handleQueueHintsUpdated(itemId: number, updatedHints: ProblemHint[]) {
    setQueue((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) =>
          item.id === itemId ? { ...item, hints: updatedHints } : item
        ),
      };
    });
  }

  const handleProblemListHintsChanged = useCallback(() => {
    void fetchQueue().then(setQueue).catch(() => {});
  }, []);

  const handlePracticeHeatmapCell = useCallback(
    (tag: string, ratingBand: RatingBand) => {
      const range = RATING_BAND_RANGES[ratingBand];
      const nextFilters: ItemFilters = {
        ...EMPTY_FILTERS,
        tag,
        min_rating: range.min,
        max_rating: range.max,
      };
      setActiveTab("items");
      void applyFilters(nextFilters);
    },
    [applyFilters]
  );

  return (
    <div className="min-h-screen bg-canvas text-ink-primary">
      <header className="border-b border-border-subtle bg-surface">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3 lg:flex-col lg:items-start lg:gap-2">
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-ink-primary">
                CF Upsolve Tracker
              </h1>
              <p className="text-xs text-ink-secondary">
                Local upsolving logbook for daily Codeforces practice
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                aria-live="polite"
                className="inline-flex items-center gap-2 rounded-md border border-border-subtle bg-surface-elevated px-3 py-1.5 font-mono text-xs text-ink-secondary"
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    connection === "connected"
                      ? "bg-accent"
                      : connection === "checking"
                        ? "bg-amber-400"
                        : "bg-red-400"
                  }`}
                />
                <span>
                  {connection === "connected"
                    ? "SQLite connected"
                    : connection === "checking"
                      ? "Checking API..."
                      : "API offline"}
                </span>
              </div>

              {companionStatus && (
                <div
                  title={
                    companionStatus.running
                      ? `Competitive Companion listener active on 127.0.0.1:${companionStatus.port}`
                      : companionStatus.last_error || "Competitive Companion listener stopped"
                  }
                  className="inline-flex items-center gap-2 rounded-md border border-border-subtle bg-surface-elevated px-3 py-1.5 font-mono text-xs text-ink-secondary"
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      companionStatus.running ? "bg-accent" : "bg-ink-muted"
                    }`}
                  />
                  <span>
                    {companionStatus.running
                      ? `Companion :${companionStatus.port}`
                      : "Companion off"}
                  </span>
                </div>
              )}
            </div>
          </div>

          <SyncBar syncState={syncState} onSynced={handleSynced} />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {companionToast && (
          <div
            role="status"
            aria-live="polite"
            className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent/50 bg-accent-soft px-4 py-3 text-sm text-green-200"
          >
            <span>
              Competitive Companion captured{" "}
              <strong className="font-mono font-semibold">
                {companionToast.count === 1
                  ? companionToast.lastName
                  : `${companionToast.count} problems`}
              </strong>
              .
            </span>
            <button
              type="button"
              onClick={() => setCompanionToast(null)}
              className="min-h-8 rounded border border-accent/40 bg-canvas px-2.5 py-1 text-xs text-accent-hover hover:bg-surface"
            >
              Dismiss
            </button>
          </div>
        )}

        <nav
          aria-label="Primary views"
          className="mb-6 flex flex-wrap gap-2 border-b border-border-subtle pb-4"
        >
          <button
            type="button"
            aria-current={activeTab === "today" ? "page" : undefined}
            onClick={() => setActiveTab("today")}
            className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "today"
                ? "border-accent bg-accent-soft text-accent-hover"
                : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary"
            }`}
          >
            <span>Today</span>
          </button>

          <button
            type="button"
            aria-current={activeTab === "diagnose" ? "page" : undefined}
            onClick={() => setActiveTab("diagnose")}
            className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "diagnose"
                ? "border-accent bg-accent-soft text-accent-hover"
                : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary"
            }`}
          >
            <span>Diagnose</span>
          </button>

          <button
            type="button"
            aria-current={activeTab === "recommend" ? "page" : undefined}
            onClick={() => setActiveTab("recommend")}
            className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "recommend"
                ? "border-accent bg-accent-soft text-accent-hover"
                : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary"
            }`}
          >
            <span>Recommend</span>
            {recs && recs.items.length > 0 && (
              <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-xs tabular-nums">
                {recs.items.length}
              </span>
            )}
          </button>

          <button
            type="button"
            aria-current={activeTab === "queue" ? "page" : undefined}
            onClick={() => setActiveTab("queue")}
            className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "queue"
                ? "border-accent bg-accent-soft text-accent-hover"
                : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary"
            }`}
          >
            <span>Daily Queue</span>
            {queue && (
              <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-xs tabular-nums">
                {queue.remaining_quota}/{queue.daily_review_cap}
              </span>
            )}
          </button>

          <button
            type="button"
            aria-current={activeTab === "items" ? "page" : undefined}
            onClick={() => setActiveTab("items")}
            className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "items"
                ? "border-accent bg-accent-soft text-accent-hover"
                : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary"
            }`}
          >
            <span>Problems</span>
            <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-xs tabular-nums">
              {summary ? summary.total_items : items.length}
            </span>
          </button>

          <button
            type="button"
            aria-current={activeTab === "notes" ? "page" : undefined}
            onClick={() => setActiveTab("notes")}
            className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "notes"
                ? "border-accent bg-accent-soft text-accent-hover"
                : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary"
            }`}
          >
            <span>Notes &amp; Log</span>
          </button>
        </nav>

        {activeTab === "today" ? (
          <TodayTab
            syncState={syncState}
            queue={queue}
            summary={summary}
            recs={recs}
            generating={generatingRecs}
            onGenerateRecs={handleGenerateRecs}
            onGoToQueue={() => setActiveTab("queue")}
            onGoToRecommend={() => setActiveTab("recommend")}
            onGoToDiagnose={() => setActiveTab("diagnose")}
            onTargetUpdated={(targetRating) =>
              setSyncState((prev) =>
                prev ? { ...prev, target_rating: targetRating } : prev
              )
            }
          />
        ) : activeTab === "recommend" ? (
          <>
            <RecommendTab
              recs={recs}
              generating={generatingRecs}
              onGenerate={handleGenerateRecs}
              onActionDone={refreshAllData}
              onGoToDiagnose={() => setActiveTab("diagnose")}
            />
            <MiniMashupPanel
              availableTags={summary?.available_tags ?? []}
              catalogReady={(recs?.catalog_count ?? 0) > 0}
            />
          </>
        ) : activeTab === "queue" ? (
          <DailyQueue
            queue={queue}
            loading={loading}
            error={error}
            lastReview={lastReview}
            onRetry={() => void loadData()}
            onReviewed={handleReviewed}
            onUndone={async () => {
              setLastReview(null);
              await refreshAllData();
            }}
            onHintsUpdated={handleQueueHintsUpdated}
            onSwitchToItems={() => setActiveTab("items")}
            onPromotedMastered={refreshAllData}
            onCapUpdated={refreshAllData}
          />
        ) : activeTab === "diagnose" ? (
          <>
            <WeaknessHeatmap
              onPracticeCell={handlePracticeHeatmapCell}
              onUpsolveAdded={refreshAllData}
            />
            <DiagnosticsPanels onCatalogSynced={refreshAllData} />
          </>
        ) : activeTab === "notes" ? (
          <NotesLogTab />
        ) : (
          <>
            <AnalyticsSummary
              summary={summary}
              activeRootCause={filters.root_cause}
              activeTag={filters.tag}
              onSelectRootCause={(rc) =>
                void applyFilters({ ...filters, root_cause: rc })
              }
              onSelectTag={(tag) => void applyFilters({ ...filters, tag })}
            />

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[380px_minmax(0,1fr)] lg:gap-8">
              <div className="lg:sticky lg:top-6">
                <QuickAddForm onCreated={handleCreated} />
              </div>

              <div className="min-w-0">
                <FilterBar
                  filters={filters}
                  availableTags={summary?.available_tags ?? []}
                  onChange={(next) => void applyFilters(next)}
                  rangeError={rangeError}
                />
                <ProblemList
                  items={items}
                  loading={loading || itemsLoading}
                  error={error}
                  onRetry={() => void loadData()}
                  onHintsChanged={handleProblemListHintsChanged}
                  onItemUpdated={refreshAllData}
                  onQuickReviewed={handleReviewed}
                />
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

export default App;
