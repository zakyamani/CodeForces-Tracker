import { useCallback, useEffect, useState } from "react";
import { ApiError, backfillDiagnostics, fetchDiagnostics, syncCatalog } from "../api";
import { RATING_BAND_LABELS, type DiagnosticsResponse } from "../types";

interface DiagnosticsPanelsProps {
  onCatalogSynced?: () => Promise<void> | void;
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return "Never synced";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function DiagnosticsPanels({ onCatalogSynced }: DiagnosticsPanelsProps) {
  const [diag, setDiag] = useState<DiagnosticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchDiagnostics(null);
      setDiag(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load diagnostics.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  async function handleSyncCatalog() {
    setSyncing(true);
    setSyncMessage(null);
    setError(null);
    try {
      const res = await syncCatalog(false);
      setSyncMessage(
        res.status === "cached"
          ? `Catalog is fresh (${res.problems_cached.toLocaleString()} problems cached). Enriched ${res.enriched_problems} problems.`
          : `Synced ${res.problems_cached.toLocaleString()} problems & ${res.tags_cached.toLocaleString()} tags. Enriched ${res.enriched_problems} problems.`
      );
      await loadDiagnostics();
      await onCatalogSynced?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to sync Codeforces catalog.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleBackfillDiagnostics() {
    setBackfilling(true);
    setSyncMessage(null);
    setError(null);
    try {
      const res = await backfillDiagnostics();
      setSyncMessage(
        `Backfilled ${res.updated_submissions} of ${res.fetched_submissions} checked submissions for ${res.handle}.`
      );
      await loadDiagnostics();
      await onCatalogSynced?.();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to backfill submission diagnostics."
      );
    } finally {
      setBackfilling(false);
    }
  }

  const maxWaBucket =
    diag?.passed_test_buckets.reduce((m, b) => Math.max(m, b.count), 1) ?? 1;
  const maxGap =
    diag?.coverage_gaps.reduce((m, g) => Math.max(m, g.coverage_gap), 0.01) ?? 0.01;

  return (
    <section aria-labelledby="diagnostics-heading" className="mt-8 space-y-5">
      <div className="flex flex-col gap-3 border-b border-border-subtle pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2
            id="diagnostics-heading"
            className="text-lg font-semibold tracking-tight text-ink-primary"
          >
            Supplemental Diagnostics &amp; Catalog Cache
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            WA test-case distribution, contest solve speed, and coverage gaps in{" "}
            {diag ? `[${diag.rating_base}, ${diag.rating_max}]` : "your target band"}.
          </p>
          {diag && (
            <p className="mt-1.5 font-mono text-xs tabular-nums text-ink-muted">
              Catalog: {diag.catalog_count.toLocaleString()} problems · Last sync:{" "}
              {formatSyncTime(diag.last_catalog_synced_at)}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {diag &&
            (diag.wa_with_test_count === 0 || diag.solve_speed_by_band.length === 0) && (
              <button
                type="button"
                disabled={backfilling || syncing}
                onClick={() => void handleBackfillDiagnostics()}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md border border-border-strong bg-surface-elevated px-4 py-2 text-xs font-semibold text-ink-primary transition-colors hover:border-accent hover:text-accent-hover disabled:opacity-60"
              >
                {backfilling && (
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
                  />
                )}
                <span>{backfilling ? "Backfilling..." : "Backfill Diagnostics"}</span>
              </button>
            )}

          <button
            type="button"
            disabled={syncing || backfilling}
            onClick={() => void handleSyncCatalog()}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md border border-accent/50 bg-accent-soft px-4 py-2 text-xs font-semibold text-accent-hover transition-colors hover:bg-accent hover:text-accent-ink disabled:opacity-60"
          >
            {syncing && (
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
              />
            )}
            <span>{syncing ? "Syncing Catalog..." : "Sync Catalog"}</span>
          </button>
        </div>
      </div>

      {syncMessage && (
        <p
          role="status"
          className="rounded-md border border-accent/40 bg-accent-soft px-3.5 py-2.5 text-xs text-green-200"
        >
          {syncMessage}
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

      {loading && !diag ? (
        <div className="rounded-lg border border-border-subtle bg-surface p-6 text-center text-xs text-ink-secondary">
          Loading diagnostics...
        </div>
      ) : diag ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* 1) WA Test-Case Distribution */}
          <div className="rounded-lg border border-border-subtle bg-surface p-4 sm:p-5">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink-primary">
                WA Test Distribution
              </h3>
              {diag.avg_attempts_before_ac !== null && (
                <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                  Avg {diag.avg_attempts_before_ac} tries/AC
                </span>
              )}
            </div>

            {diag.wa_with_test_count === 0 ? (
              <p className="rounded-md border border-dashed border-border-subtle bg-canvas px-3 py-4 text-xs text-ink-muted">
                No passed test count data recorded yet. Click Backfill Diagnostics or run Sync Now to populate this breakdown.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {diag.passed_test_buckets.map((bucket) => {
                  const pct = Math.max(
                    bucket.count > 0 ? 8 : 0,
                    Math.round((bucket.count / maxWaBucket) * 100)
                  );
                  return (
                    <li key={bucket.bucket} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-ink-secondary">{bucket.label}</span>
                        <span className="font-mono tabular-nums text-ink-primary">
                          {bucket.count}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-surface-elevated">
                        <div
                          className="h-full rounded-full bg-amber-400"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* 2) Contest Solve Speed */}
          <div className="rounded-lg border border-border-subtle bg-surface p-4 sm:p-5">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink-primary">
                Contest Solve Speed
              </h3>
              <span className="font-mono text-[11px] text-ink-muted">
                Excludes PRACTICE
              </span>
            </div>

            {diag.solve_speed_by_band.length === 0 ? (
              <p className="rounded-md border border-dashed border-border-subtle bg-canvas px-3 py-4 text-xs text-ink-muted">
                No contest solve time data recorded yet. Click Backfill Diagnostics or run Sync Now to capture contest timing.
              </p>
            ) : (
              <ul className="space-y-2">
                {diag.solve_speed_by_band.map((row) => (
                  <li
                    key={row.rating_band}
                    className="flex items-center justify-between rounded-md border border-border-subtle bg-canvas px-3 py-2 text-xs"
                  >
                    <span className="font-mono font-medium text-ink-primary">
                      {RATING_BAND_LABELS[row.rating_band]}
                    </span>
                    <span className="font-mono tabular-nums text-accent-hover">
                      {row.median_minutes.toFixed(1)} min{" "}
                      <span className="text-ink-muted">({row.solve_count})</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* 3) Blind Spots & Coverage Gaps */}
          <div className="rounded-lg border border-border-subtle bg-surface p-4 sm:p-5">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink-primary">
                Blind Spots &amp; Gaps
              </h3>
              <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                {diag.rating_base}–{diag.rating_max}
              </span>
            </div>

            {diag.catalog_count === 0 ? (
              <p className="rounded-md border border-dashed border-border-subtle bg-canvas px-3 py-4 text-xs text-ink-muted">
                Click Sync Catalog above to cache the Codeforces problemset (24h TTL) and detect blind spots.
              </p>
            ) : diag.coverage_gaps.length === 0 ? (
              <p className="rounded-md border border-dashed border-border-subtle bg-canvas px-3 py-4 text-xs text-ink-muted">
                Strong coverage across all catalog tags in {diag.rating_base}–{diag.rating_max}.
              </p>
            ) : (
              <ul className="space-y-2">
                {diag.coverage_gaps.slice(0, 6).map((gap) => {
                  const pct = Math.max(
                    10,
                    Math.round((gap.coverage_gap / maxGap) * 100)
                  );
                  return (
                    <li key={gap.tag} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-mono text-ink-primary">
                          {gap.tag}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-ink-muted">
                          {gap.ac_count}/{gap.target_count} AC
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated">
                        <div
                          className="h-full rounded-full bg-red-400"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
