import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, fetchPredictorContests, predictRating } from "../api";
import type { RatingPrediction, RecentContest } from "../types";

interface RatingPredictorTabProps {
  defaultHandle: string;
}

function getRankColor(rating: number): string {
  if (rating < 1200) return "text-zinc-400";
  if (rating < 1400) return "text-[#3cd070]";
  if (rating < 1600) return "text-[#03c9ba]";
  if (rating < 1900) return "text-[#5b8cff]";
  if (rating < 2100) return "text-[#d07aff]";
  if (rating < 2300) return "text-[#ff9c2a]";
  if (rating < 2400) return "text-[#ff8c00]";
  if (rating < 2600) return "text-[#ff4d4d]";
  return "text-[#ff3333]";
}

function getRankLabel(rating: number): string {
  if (rating < 1200) return "Newbie";
  if (rating < 1400) return "Pupil";
  if (rating < 1600) return "Specialist";
  if (rating < 1900) return "Expert";
  if (rating < 2100) return "Candidate Master";
  if (rating < 2300) return "Master";
  if (rating < 2400) return "International Master";
  if (rating < 2600) return "Grandmaster";
  if (rating < 3000) return "International Grandmaster";
  return "Legendary Grandmaster";
}

function formatDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : String(delta);
}

function phaseLabel(phase: string): string {
  if (phase === "CODING") return "Live";
  if (phase === "PENDING_SYSTEM_TEST") return "Pending Tests";
  if (phase === "SYSTEM_TEST") return "System Testing";
  return "Finished";
}

export function RatingPredictorTab({ defaultHandle }: RatingPredictorTabProps) {
  const [contests, setContests] = useState<RecentContest[]>([]);
  const [loadingContests, setLoadingContests] = useState(true);
  const [contestIdInput, setContestIdInput] = useState("");
  const [handleInput, setHandleInput] = useState(defaultHandle);
  const hydratedHandleRef = useRef<string | null>(defaultHandle || null);

  const [predicting, setPredicting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RatingPrediction | null>(null);

  useEffect(() => {
    if (defaultHandle && defaultHandle !== hydratedHandleRef.current && !handleInput) {
      hydratedHandleRef.current = defaultHandle;
      setHandleInput(defaultHandle);
    }
  }, [defaultHandle, handleInput]);

  useEffect(() => {
    let active = true;
    setLoadingContests(true);
    fetchPredictorContests(15)
      .then((list) => {
        if (!active) return;
        setContests(list);
        if (list.length > 0 && !contestIdInput) {
          setContestIdInput(String(list[0].id));
        }
      })
      .catch(() => {
        // User can still enter a Contest ID manually
      })
      .finally(() => {
        if (active) setLoadingContests(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handlePredict(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsedId = Number(contestIdInput.trim());
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      setError("Enter a valid numeric Contest ID.");
      return;
    }
    const cleanHandle = handleInput.trim();
    if (!cleanHandle) {
      setError("Enter a Codeforces handle.");
      return;
    }

    setPredicting(true);
    try {
      const data = await predictRating(parsedId, cleanHandle);
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiError ? err.message : "Failed to predict rating change.");
    } finally {
      setPredicting(false);
    }
  }

  return (
    <section aria-labelledby="rating-predictor-heading" className="space-y-8">
      <div className="border-b border-border-subtle pb-5">
        <h2
          id="rating-predictor-heading"
          className="text-xl font-semibold tracking-tight text-ink-primary"
        >
          Rating Predictor
        </h2>

        <form
          onSubmit={handlePredict}
          className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_140px_190px_auto] sm:items-end"
          noValidate
        >
          <div>
            <label
              htmlFor="predictor-contest-select"
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              Recent Contest
            </label>
            <select
              id="predictor-contest-select"
              value={contests.some((c) => String(c.id) === contestIdInput) ? contestIdInput : ""}
              onChange={(e) => {
                if (e.target.value) setContestIdInput(e.target.value);
              }}
              disabled={loadingContests || predicting}
              className="min-h-11 w-full rounded-md border border-border-subtle bg-surface px-3 py-2 text-xs text-ink-primary sm:min-h-9"
            >
              {loadingContests ? (
                <option value="">Loading recent contests...</option>
              ) : (
                <>
                  <option value="">Custom Contest ID</option>
                  {contests.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      #{c.id} · {c.name} ({phaseLabel(c.phase)})
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="predictor-contest-id"
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              Contest ID
            </label>
            <input
              id="predictor-contest-id"
              type="number"
              inputMode="numeric"
              min={1}
              value={contestIdInput}
              onChange={(e) => setContestIdInput(e.target.value)}
              placeholder="e.g. 2301"
              disabled={predicting}
              className="min-h-11 w-full rounded-md border border-border-subtle bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink-primary placeholder:text-ink-muted sm:min-h-9"
            />
          </div>

          <div>
            <label
              htmlFor="predictor-handle"
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              Handle
            </label>
            <input
              id="predictor-handle"
              type="text"
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
              placeholder="e.g. zakyamanii"
              disabled={predicting}
              className="min-h-11 w-full rounded-md border border-border-subtle bg-surface px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted sm:min-h-9"
            />
          </div>

          <button
            type="submit"
            disabled={predicting}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-60 sm:min-h-9"
          >
            {predicting && (
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
              />
            )}
            <span>{predicting ? "Predicting..." : "Predict"}</span>
          </button>
        </form>

        {error && (
          <p role="alert" className="mt-3 text-xs text-red-300">
            {error}
          </p>
        )}
      </div>

      {!result && !predicting && (
        <div className="rounded-lg border border-dashed border-border-subtle p-10 text-center text-xs text-ink-muted">
          Select a contest and enter a handle to estimate its rating change.
        </div>
      )}

      {predicting && !result && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-border-subtle bg-surface p-10 text-center text-xs text-ink-secondary"
        >
          Fetching official standings and computing rating delta...
        </div>
      )}

      {result && (
        <div className="space-y-6">
          {/* Primary Prediction Summary */}
          <div className="rounded-lg border border-border-subtle bg-surface p-5 sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border-subtle pb-4">
              <div>
                <a
                  href={`https://codeforces.com/contest/${result.contest_id}/standings`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-semibold text-ink-primary hover:text-accent-hover hover:underline"
                >
                  {result.contest_name}
                </a>
                <span className="ml-2 font-mono text-xs text-ink-muted">
                  #{result.contest_id} · {phaseLabel(result.phase)}
                </span>
                <span
                  className={`ml-2 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                    result.is_official
                      ? "border-accent/40 bg-accent-soft text-accent-hover"
                      : "border-border-strong bg-canvas text-ink-muted"
                  }`}
                >
                  {result.is_official ? "Official" : "Predicted"}
                </span>
              </div>
              <a
                href={`https://codeforces.com/profile/${encodeURIComponent(result.handle)}`}
                target="_blank"
                rel="noopener noreferrer"
                className={`font-mono text-sm font-semibold hover:underline ${getRankColor(
                  result.predicted_new_rating
                )}`}
              >
                {result.handle}
              </a>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-6 sm:grid-cols-5">
              <div>
                <span className="block text-xs text-ink-muted">Delta</span>
                <span
                  className={`mt-1 block font-mono text-2xl font-semibold tabular-nums ${
                    result.predicted_delta > 0
                      ? "text-accent-hover"
                      : result.predicted_delta < 0
                        ? "text-red-400"
                        : "text-ink-secondary"
                  }`}
                >
                  {formatDelta(result.predicted_delta)}
                </span>
              </div>

              <div>
                <span className="block text-xs text-ink-muted">Predicted Rating</span>
                <div className="mt-1 flex items-baseline gap-1.5 font-mono text-lg font-semibold tabular-nums">
                  <span className={getRankColor(result.old_rating)}>{result.old_rating}</span>
                  <span className="text-xs text-ink-muted">→</span>
                  <span
                    title={getRankLabel(result.predicted_new_rating)}
                    className={getRankColor(result.predicted_new_rating)}
                  >
                    {result.predicted_new_rating}
                  </span>
                </div>
              </div>

              <div>
                <span className="block text-xs text-ink-muted">Rank</span>
                <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-ink-primary">
                  #{result.rank.toLocaleString()}
                  <span className="text-xs font-normal text-ink-muted">
                    {" "}
                    / {result.total_participants.toLocaleString()}
                  </span>
                </span>
              </div>

              <div>
                <span className="block text-xs text-ink-muted">Expected Seed</span>
                <span className="mt-1 block font-mono text-lg font-semibold tabular-nums text-ink-secondary">
                  #{Math.round(result.seed).toLocaleString()}
                </span>
              </div>

              <div>
                <span className="block text-xs text-ink-muted">Performance</span>
                <span
                  className={`mt-1 block font-mono text-lg font-semibold tabular-nums ${getRankColor(
                    result.performance
                  )}`}
                >
                  {result.performance}
                </span>
              </div>
            </div>
          </div>

          {/* Nearby Standings */}
          {result.nearby_standings.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-border-subtle bg-surface">
              <div className="border-b border-border-subtle px-4 py-3 text-xs font-semibold text-ink-secondary">
                Nearby Standings
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs tabular-nums">
                  <thead className="border-b border-border-subtle text-[11px] text-ink-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Rank</th>
                      <th className="px-4 py-2.5 font-medium">Handle</th>
                      <th className="px-4 py-2.5 font-medium text-right">Old</th>
                      <th className="px-4 py-2.5 font-medium text-right">Delta</th>
                      <th className="px-4 py-2.5 font-medium text-right">New</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {result.nearby_standings.map((row) => (
                      <tr
                        key={`${row.rank}-${row.handle}`}
                        className={row.is_target ? "bg-surface-elevated/80" : ""}
                      >
                        <td className="px-4 py-2.5 text-ink-muted">#{row.rank}</td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`font-semibold ${getRankColor(row.old_rating)}`}
                          >
                            {row.handle}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right text-ink-secondary">
                          {row.old_rating}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-semibold ${
                            row.predicted_delta > 0
                              ? "text-accent-hover"
                              : row.predicted_delta < 0
                                ? "text-red-400"
                                : "text-ink-muted"
                          }`}
                        >
                          {formatDelta(row.predicted_delta)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-semibold ${getRankColor(
                            row.predicted_new_rating
                          )}`}
                        >
                          {row.predicted_new_rating}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
