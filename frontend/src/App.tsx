import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  fetchAnalyticsSummary,
  fetchHealth,
  fetchItems,
  fetchQueue,
  fetchSyncState,
} from "./api";
import { AnalyticsSummary } from "./components/AnalyticsSummary";
import { DailyQueue } from "./components/DailyQueue";
import { FilterBar } from "./components/FilterBar";
import { ProblemList } from "./components/ProblemList";
import { QuickAddForm } from "./components/QuickAddForm";
import { SyncBar } from "./components/SyncBar";
import {
  EMPTY_FILTERS,
  type AnalyticsSummary as AnalyticsSummaryData,
  type DailyQueue as DailyQueueData,
  type ItemFilters,
  type ProblemHint,
  type ReviewResult,
  type SyncResult,
  type SyncState,
  type UpsolveItem,
} from "./types";

type ConnectionState = "checking" | "connected" | "offline";
type ActiveTab = "queue" | "items";

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("queue");
  const [items, setItems] = useState<UpsolveItem[]>([]);
  const [filters, setFilters] = useState<ItemFilters>(EMPTY_FILTERS);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [queue, setQueue] = useState<DailyQueueData | null>(null);
  const [summary, setSummary] = useState<AnalyticsSummaryData | null>(null);
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [lastReview, setLastReview] = useState<ReviewResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("checking");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [health, itemList, queueData, summaryData, latestSync] = await Promise.all([
        fetchHealth(),
        fetchItems(filters),
        fetchQueue(),
        fetchAnalyticsSummary(),
        fetchSyncState(),
      ]);
      setConnection(health.status === "ok" ? "connected" : "offline");
      setItems(itemList);
      setQueue(queueData);
      setSummary(summaryData);
      setSyncState(latestSync);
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
    const [itemList, queueData, summaryData] = await Promise.all([
      fetchItems(filters),
      fetchQueue(),
      fetchAnalyticsSummary(),
    ]);
    setItems(itemList);
    setQueue(queueData);
    setSummary(summaryData);
    setConnection("connected");
  }, [filters]);

  function handleCreated() {
    void refreshAllData().catch(() => {});
  }

  async function handleSynced(result: SyncResult) {
    setSyncState((prev) => ({
      handle: result.handle,
      current_rating: result.current_rating,
      last_submission_id: result.last_submission_id,
      daily_review_cap: prev?.daily_review_cap ?? 3,
      last_synced_at: result.last_synced_at,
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
          </div>

          <SyncBar syncState={syncState} onSynced={handleSynced} />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <nav
          aria-label="Primary views"
          className="mb-6 flex flex-wrap gap-2 border-b border-border-subtle pb-4"
        >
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
        </nav>

        {activeTab === "queue" ? (
          <DailyQueue
            queue={queue}
            loading={loading}
            error={error}
            lastReview={lastReview}
            onRetry={() => void loadData()}
            onReviewed={handleReviewed}
            onHintsUpdated={handleQueueHintsUpdated}
            onSwitchToItems={() => setActiveTab("items")}
            onPromotedMastered={refreshAllData}
            onCapUpdated={refreshAllData}
          />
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
