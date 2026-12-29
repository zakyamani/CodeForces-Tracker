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
    <div className="w-full lg:w-auto lg:min-w-[440px]">
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        noValidate
      >
        <div className="min-w-0 flex-1">
          <label
            htmlFor="cf-handle"
            className="mb-1 block text-xs font-medium text-ink-secondary"
          >
            Codeforces Handle
          </label>
          <input
            id="cf-handle"
            name="handle"
            type="text"
            value={handle}
            onChange={(event) => setHandle(event.target.value)}
            placeholder="e.g. tourist"
            disabled={syncing}
            className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-sm text-ink-primary placeholder:text-ink-muted transition-colors hover:border-ink-muted focus:border-accent"
          />
        </div>

        <button
          type="submit"
          disabled={syncing}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md border border-accent/50 bg-accent-soft px-4 py-2 text-sm font-semibold text-accent-hover transition-colors hover:bg-accent hover:text-accent-ink active:bg-green-600 disabled:opacity-60"
        >
          {syncing && (
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
          )}
          <span>{syncing ? "Syncing..." : "Sync Now"}</span>
        </button>
      </form>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-ink-muted">
        <span>Last sync: {formatSyncTimestamp(syncState?.last_synced_at ?? null)}</span>
        {syncState?.current_rating !== null && syncState?.current_rating !== undefined && (
          <span className="tabular-nums text-ink-secondary">
            Rating: {syncState.current_rating}
          </span>
        )}
      </div>

      {errorMessage && (
        <p
          role="alert"
          className="mt-2 rounded-md border border-red-500/40 bg-red-950/60 px-3 py-2 text-xs text-red-200"
        >
          {errorMessage}
        </p>
      )}

      {feedback && (
        <p
          role="status"
          className="mt-2 rounded-md border border-accent/40 bg-accent-soft px-3 py-2 text-xs text-accent-hover"
        >
          {feedback}
        </p>
      )}
    </div>
  );
}
