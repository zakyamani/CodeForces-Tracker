import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, triggerSync } from "../api";
import type { SyncResult, SyncState } from "../types";

interface SyncBarProps {
  syncState: SyncState | null;
  onSynced: (result: SyncResult) => Promise<void> | void;
}

function getCfRankMeta(rating: number): { label: string; colorClass: string } {
  if (rating < 1200) return { label: "Newbie", colorClass: "text-zinc-400" };
  if (rating < 1400) return { label: "Pupil", colorClass: "text-[#3cd070]" };
  if (rating < 1600) return { label: "Specialist", colorClass: "text-[#03c9ba]" };
  if (rating < 1900) return { label: "Expert", colorClass: "text-[#5b8cff]" };
  if (rating < 2100) return { label: "Candidate Master", colorClass: "text-[#d07aff]" };
  if (rating < 2300) return { label: "Master", colorClass: "text-[#ff9c2a]" };
  if (rating < 2400) return { label: "International Master", colorClass: "text-[#ff8c00]" };
  if (rating < 2600) return { label: "Grandmaster", colorClass: "text-[#ff4d4d]" };
  if (rating < 3000) return { label: "International Grandmaster", colorClass: "text-[#ff3333]" };
  return { label: "Legendary Grandmaster", colorClass: "text-[#ff2a2a]" };
}

function formatSyncTimestamp(isoTimestamp: string | null): string {
  if (!isoTimestamp) {
    return "Never synced";
  }
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  return new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function SyncBar({ syncState, onSynced }: SyncBarProps) {
  const [handle, setHandle] = useState(syncState?.handle ?? "");
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const hydratedHandleRef = useRef<string | null>(null);

  useEffect(() => {
    if (syncState?.handle && syncState.handle !== hydratedHandleRef.current) {
      hydratedHandleRef.current = syncState.handle;
      setHandle(syncState.handle);
    }
  }, [syncState?.handle]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setFeedback(null);

    const trimmed = handle.trim();
    if (!trimmed) {
      setErrorMessage("Enter a Codeforces handle first.");
      return;
    }

    setSyncing(true);
    try {
      const result = await triggerSync(trimmed);
      await onSynced(result);

      const parts = [
        `${result.new_upsolve_items} new problems`,
        `${result.new_submissions} new submissions`,
      ];
      if (result.newly_ac_count > 0) {
        parts.push(`${result.newly_ac_count} new AC detected`);
      }
      if (result.updated_ratings > 0) {
        parts.push(`${result.updated_ratings} ratings updated`);
      }
      setFeedback(`Synced ${result.handle}: ${parts.join(", ")}.`);
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Failed to reach the backend while syncing Codeforces.");
      }
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="relative w-full lg:w-auto">
      <form
        onSubmit={handleSubmit}
        className="flex flex-wrap items-center gap-2 sm:flex-nowrap lg:justify-end"
        noValidate
      >
        <label htmlFor="cf-handle" className="sr-only">
          Codeforces Handle
        </label>
        <input
          id="cf-handle"
          name="handle"
          type="text"
          value={handle}
          onChange={(event) => setHandle(event.target.value)}
          placeholder="CF handle"
          disabled={syncing}
          className="min-h-11 min-w-0 flex-1 rounded-md border border-border-subtle bg-surface px-3 py-1.5 font-mono text-xs text-ink-primary placeholder:text-ink-muted transition-colors hover:border-border-strong focus:border-ink-secondary sm:min-h-8 sm:w-40 sm:flex-initial"
        />

        <button
          type="submit"
          disabled={syncing}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:border-ink-secondary hover:bg-surface disabled:opacity-60 sm:min-h-8"
        >
          {syncing && (
            <span
              aria-hidden="true"
              className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
          )}
          <span>{syncing ? "Syncing..." : "Sync"}</span>
        </button>

        {syncState?.current_rating !== null && syncState?.current_rating !== undefined && (() => {
          const rank = getCfRankMeta(syncState.current_rating);
          return (
            <span
              title={`${rank.label} · Last sync: ${formatSyncTimestamp(syncState?.last_synced_at ?? null)}`}
              className={`hidden w-11 shrink-0 text-right font-mono text-xs font-semibold tabular-nums sm:inline ${rank.colorClass}`}
            >
              {syncState.current_rating}
            </span>
          );
        })()}
      </form>

      {errorMessage && (
        <p
          role="alert"
          className="mt-1.5 text-xs text-red-300 lg:absolute lg:right-0 lg:top-full lg:z-40 lg:mt-2 lg:whitespace-nowrap lg:rounded-md lg:border lg:border-red-500/40 lg:bg-surface lg:px-3 lg:py-1.5 lg:shadow-lg"
        >
          {errorMessage}
        </p>
      )}

      {feedback && (
        <p
          role="status"
          className="mt-1.5 text-xs text-accent-hover lg:absolute lg:right-0 lg:top-full lg:z-40 lg:mt-2 lg:whitespace-nowrap lg:rounded-md lg:border lg:border-accent/40 lg:bg-surface lg:px-3 lg:py-1.5 lg:shadow-lg"
        >
          {feedback}
        </p>
      )}
    </div>
  );
}
