import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  COMPANION_STREAM_URL,
  fetchAnalyticsSummary,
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
import { RatingPredictorTab } from "./components/RatingPredictorTab";
import { RecommendTab } from "./components/RecommendTab";
import { SyncBar } from "./components/SyncBar";
import { TodayTab } from "./components/TodayTab";
import { WeaknessHeatmap } from "./components/WeaknessHeatmap";
import {
  EMPTY_FILTERS,
  RATING_BAND_RANGES,
  type AnalyticsSummary as AnalyticsSummaryData,
  type CompanionProblemEvent,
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

type ActiveTab =
  | "today"
  | "diagnose"
  | "recommend"
  | "queue"
  | "items"
  | "rating"
  | "notes";

const TAB_PATHS: Record<ActiveTab, string> = {
  today: "/",
  diagnose: "/diagnose",
  recommend: "/recommend",
  queue: "/queue",
  items: "/problems",
  rating: "/rating",
  notes: "/notes",
};

function getTabFromPath(pathname: string): ActiveTab {
  const clean = pathname.replace(/\/+$/, "") || "/";
  switch (clean) {
    case "/diagnose":
      return "diagnose";
    case "/recommend":
      return "recommend";
    case "/queue":
      return "queue";
    case "/problems":
      return "items";
    case "/rating":
      return "rating";
    case "/notes":
      return "notes";
    default:
      return "today";
  }
}

export function App() {
  const [activeTab, setActiveTabState] = useState<ActiveTab>(() =>
    getTabFromPath(window.location.pathname)
  );

  const navigateToTab = useCallback((tab: ActiveTab, replace = false) => {
    setActiveTabState(tab);
    const targetPath = TAB_PATHS[tab];
    if (window.location.pathname !== targetPath) {
      if (replace) {
        window.history.replaceState(null, "", targetPath);
      } else {
        window.history.pushState(null, "", targetPath);
      }
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  useEffect(() => {
    function handlePopState() {
      setActiveTabState(getTabFromPath(window.location.pathname));
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);
  const [items, setItems] = useState<UpsolveItem[]>([]);
  const [filters, setFilters] = useState<ItemFilters>(EMPTY_FILTERS);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [queue, setQueue] = useState<DailyQueueData | null>(null);
  const [summary, setSummary] = useState<AnalyticsSummaryData | null>(null);
  const [recs, setRecs] = useState<RecommendationListResponse | null>(null);
  const [generatingRecs, setGeneratingRecs] = useState(false);
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [companionToast, setCompanionToast] = useState<CompanionBatchToast | null>(null);
  const [lastReview, setLastReview] = useState<ReviewResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [itemList, queueData, summaryData, latestSync, recData] =
        await Promise.all([
          fetchItems(filters),
          fetchQueue(),
          fetchAnalyticsSummary(),
          fetchSyncState(),
          fetchRecommendations().catch(() => null),
        ]);
      setItems(itemList);
      setQueue(queueData);
      setSummary(summaryData);
      setSyncState(latestSync);
      if (recData) {
        setRecs(recData);
      }
    } catch (err) {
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

    source.addEventListener("problem", (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent).data) as CompanionProblemEvent;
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
      navigateToTab("items");
      void applyFilters(nextFilters);
    },
    [applyFilters, navigateToTab]
  );

  return (
    <div className="min-h-screen bg-canvas text-ink-primary">
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-canvas/95 backdrop-blur-sm">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          {/* Minimal single-row utility bar */}
          <div className="flex flex-col gap-2.5 py-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-2">
              <img
                src="/logo.svg"
                alt=""
                width={22}
                height={22}
                className="h-[22px] w-[22px] shrink-0"
              />
              <h1 className="text-sm font-semibold tracking-tight text-ink-primary">
                CF Tracker
              </h1>
            </div>

            <SyncBar syncState={syncState} onSynced={handleSynced} />
          </div>

          {/* Quiet underlined tab navigation */}
          <nav
            aria-label="Primary views"
            className="no-scrollbar -mb-px flex items-center gap-5 overflow-x-auto"
          >
            {(
              [
                { id: "today", label: "Home", badge: null },
                { id: "diagnose", label: "Diagnose", badge: null },
                {
                  id: "recommend",
                  label: "Recommend",
                  badge: recs && recs.items.length > 0 ? String(recs.items.length) : null,
                },
                {
                  id: "queue",
                  label: "Daily Queue",
                  badge: queue
                    ? `${queue.remaining_quota}/${queue.daily_review_cap}`
                    : null,
                },
                {
                  id: "items",
                  label: "Problems",
                  badge: String(summary ? summary.total_items : items.length),
                },
                { id: "rating", label: "Rating", badge: null },
                { id: "notes", label: "Notes & Log", badge: null },
              ] as const
            ).map((tab) => {
              const isActive = activeTab === tab.id;
              const href = TAB_PATHS[tab.id];
              return (
                <a
                  key={tab.id}
                  href={href}
                  aria-current={isActive ? "page" : undefined}
                  onClick={(event) => {
                    if (
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey ||
                      event.button !== 0
                    ) {
                      return;
                    }
                    event.preventDefault();
                    navigateToTab(tab.id);
                  }}
                  className={`relative inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "border-ink-primary text-ink-primary"
                      : "border-transparent text-ink-muted hover:text-ink-secondary"
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.badge !== null && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        isActive ? "text-ink-secondary" : "text-ink-muted"
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </a>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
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

        {activeTab === "today" ? (
          <TodayTab
            syncState={syncState}
            queue={queue}
            summary={summary}
            recs={recs}
            generating={generatingRecs}
            onGenerateRecs={handleGenerateRecs}
            onGoToQueue={() => navigateToTab("queue")}
            onGoToRecommend={() => navigateToTab("recommend")}
            onGoToDiagnose={() => navigateToTab("diagnose")}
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
              onGoToDiagnose={() => navigateToTab("diagnose")}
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
            onItemUpdated={refreshAllData}
            onSwitchToItems={() => navigateToTab("items")}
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
        ) : activeTab === "rating" ? (
          <RatingPredictorTab defaultHandle={syncState?.handle ?? ""} />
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
