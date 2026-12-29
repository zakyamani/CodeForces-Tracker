import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, triggerSync } from "../api";
import type { SyncResult, SyncState } from "../types";

interface SyncBarProps {
  syncState: SyncState | null;
  onSynced: (result: SyncResult) => Promise<void> | void;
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
    <div className="w-full lg:w-auto">
      <form
        onSubmit={handleSubmit}
        className="flex flex-wrap items-center gap-2 sm:flex-nowrap"
        noValidate
      >
        <label htmlFor="cf-handle" className="sr-only">
          Codeforces Handle
        </label>
        <div className="relative min-w-0 flex-1 sm:w-52 sm:flex-initial">
          <input
            id="cf-handle"
            name="handle"
            type="text"
            value={handle}
            onChange={(event) => setHandle(event.target.value)}
            placeholder="Codeforces handle..."
            disabled={syncing}
            className="min-h-11 w-full rounded-md border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink-primary placeholder:text-ink-muted transition-colors hover:border-ink-muted focus:border-accent sm:min-h-9"
          />
        </div>

        <button
          type="submit"
          disabled={syncing}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover active:bg-green-600 disabled:opacity-60 sm:min-h-9"
        >
          {syncing && (
            <span
              aria-hidden="true"
              className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
          )}
          <span>{syncing ? "Syncing..." : "Sync Now"}</span>
        </button>
      </form>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 font-mono text-[11px] text-ink-muted lg:justify-end">
        <span>Synced {formatSyncTimestamp(syncState?.last_synced_at ?? null)}</span>
        {syncState?.current_rating !== null && syncState?.current_rating !== undefined && (
          <span className="tabular-nums text-accent-hover">
            Rating {syncState.current_rating}
          </span>
        )}
      </div>

      {errorMessage && (
        <p
          role="alert"
          className="mt-2 rounded-md border border-red-500/40 bg-red-950/60 px-3 py-1.5 text-xs text-red-200"
        >
          {errorMessage}
        </p>
      )}

      {feedback && (
        <p
          role="status"
          className="mt-2 rounded-md border border-accent/40 bg-accent-soft px-3 py-1.5 text-xs text-accent-hover"
        >
          {feedback}
        </p>
      )}
    </div>
  );
}
