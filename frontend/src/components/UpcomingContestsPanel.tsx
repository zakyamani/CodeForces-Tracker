import { useCallback, useEffect, useState } from "react";
import { ApiError, fetchUpcomingContests } from "../api";
import type { UpcomingContest } from "../types";

function formatLocalStartTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatDuration(seconds: number): string {
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

function formatCountdown(startTimeIso: string, phase: "BEFORE" | "CODING", nowMs: number): string {
  if (phase === "CODING") {
    return "Live now";
  }
  const diffSec = Math.floor((new Date(startTimeIso).getTime() - nowMs) / 1000);
  if (diffSec <= 0) {
    return "Starting soon";
  }
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) {
    return `In ${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `In ${hours}h ${mins}m`;
  }
  return `In ${Math.max(1, mins)}m`;
}

export function UpcomingContestsPanel() {
  const [contests, setContests] = useState<UpcomingContest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadContests = useCallback(async (force = false) => {
    if (force) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await fetchUpcomingContests(force, 12);
      setContests(data.contests);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load upcoming Codeforces contests."
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadContests(false);
  }, [loadContests]);

  // Refresh relative countdown label every 60 seconds
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  const visibleContests = showAll ? contests : contests.slice(0, 4);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border-subtle pb-3.5">
        <div>
          <h3 className="text-base font-semibold tracking-tight text-ink-primary">
            Upcoming Contests
          </h3>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Scheduled Codeforces rounds in your local time with one-click Google Calendar reminders.
          </p>
        </div>

        <button
          type="button"
          disabled={loading || refreshing}
          onClick={() => void loadContests(true)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-accent hover:text-ink-primary disabled:opacity-60 sm:min-h-9"
        >
          {refreshing && (
            <span
              aria-hidden="true"
              className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
          )}
          <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
        </button>
      </div>

      {loading && contests.length === 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-border-subtle bg-surface p-6 text-center text-xs text-ink-secondary"
        >
          Loading upcoming Codeforces contests...
        </div>
      ) : error && contests.length === 0 ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-950/30 p-4 text-xs text-red-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadContests(true)}
            className="min-h-11 rounded-md border border-red-400/50 bg-red-950/70 px-3 py-1.5 font-semibold text-red-100 hover:bg-red-900/70 sm:min-h-8"
          >
            Try Again
          </button>
        </div>
      ) : contests.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong bg-surface p-6 text-center text-xs text-ink-muted">
          No upcoming Codeforces contests scheduled right now.
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface">
          {error && (
            <p
              role="alert"
              className="border-b border-red-500/40 bg-red-950/30 px-4 py-2 text-xs text-red-200"
            >
              {error}
            </p>
          )}

          <ul className="divide-y divide-border-subtle">
            {visibleContests.map((contest) => {
              const isLive = contest.phase === "CODING";
              const countdown = formatCountdown(contest.start_time_iso, contest.phase, nowMs);

              return (
                <li
                  key={contest.id}
                  className="flex flex-col gap-3 p-4 transition-colors hover:bg-surface-elevated/40 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                          isLive
                            ? "border-accent/60 bg-accent-soft text-accent-hover"
                            : "border-border-strong bg-canvas text-ink-secondary"
                        }`}
                      >
                        {isLive && (
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 rounded-full bg-accent"
                          />
                        )}
                        <span>{countdown}</span>
                      </span>

                      <span className="rounded border border-border-subtle bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                        {contest.contest_type}
                      </span>

                      <span className="font-mono text-xs tabular-nums text-ink-muted">
                        {formatLocalStartTime(contest.start_time_iso)} ·{" "}
                        {formatDuration(contest.duration_seconds)}
                      </span>
                    </div>

                    <a
                      href={contest.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 block truncate text-sm font-semibold text-ink-primary transition-colors hover:text-accent-hover hover:underline"
                    >
                      {contest.name}
                    </a>
                  </div>

                  <a
                    href={contest.google_calendar_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs font-semibold text-ink-primary transition-colors hover:border-accent hover:text-accent-hover sm:min-h-9"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                      className="shrink-0"
                    >
                      <rect
                        x="2"
                        y="3"
                        width="12"
                        height="11"
                        rx="1.5"
                        stroke="currentColor"
                        strokeWidth="1.4"
                      />
                      <path
                        d="M5 1.75V4M11 1.75V4M2 6.5H14M8 8.75V12M6.375 10.375H9.625"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                      />
                    </svg>
                    <span>Add to Google Calendar</span>
                  </a>
                </li>
              );
            })}
          </ul>

          {contests.length > 4 && (
            <div className="border-t border-border-subtle bg-canvas/40 px-4 py-2.5 text-center">
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                className="min-h-11 px-3 text-xs font-medium text-ink-secondary hover:text-accent-hover sm:min-h-8"
              >
                {showAll ? "Show fewer contests" : `Show all ${contests.length} upcoming contests`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
