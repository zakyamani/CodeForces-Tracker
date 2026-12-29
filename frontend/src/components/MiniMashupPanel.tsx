import { type FormEvent, useCallback, useEffect, useState } from "react";
import {
  ApiError,
  checkSessionAc,
  createSession,
  fetchSessions,
  updateSession,
} from "../api";
import {
  SESSION_TYPE_LABELS,
  type SessionProblemRef,
  type SessionType,
  type TrainingSession,
} from "../types";

interface MiniMashupPanelProps {
  availableTags: string[];
  catalogReady: boolean;
}

function formatTimer(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function MiniMashupPanel({ availableTags, catalogReady }: MiniMashupPanelProps) {
  const [sessions, setSessions] = useState<TrainingSession[]>([]);
  const [sessionType, setSessionType] = useState<SessionType>("speed_drill");
  const [durationMin, setDurationMin] = useState("20");
  const [problemCount, setProblemCount] = useState("2");
  const [focusTag, setFocusTag] = useState("");
  const [targetRating, setTargetRating] = useState("");
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeSession, setActiveSession] = useState<TrainingSession | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [reflection, setReflection] = useState("");
  const [savingSession, setSavingSession] = useState(false);

  const loadSessions = useCallback(async () => {
    try {
      const data = await fetchSessions();
      setSessions(data);
    } catch {
      // Keep quiet on initial load
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (!timerRunning || secondsLeft <= 0) {
      return;
    }
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning, secondsLeft]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const dur = Number(durationMin.trim());
    const cnt = Number(problemCount.trim());
    if (!Number.isInteger(dur) || dur < 5 || dur > 300) {
      setError("Duration must be between 5 and 300 minutes.");
      return;
    }
    if (!Number.isInteger(cnt) || cnt < 1 || cnt > 6) {
      setError("Problem count must be between 1 and 6.");
      return;
    }
    let parsedRating: number | undefined;
    if (targetRating.trim() !== "") {
      const num = Number(targetRating.trim());
      if (!Number.isInteger(num) || num < 800 || num > 3500) {
        setError("Target rating must be between 800 and 3500.");
        return;
      }
      parsedRating = num;
    }

    setCreating(true);
    try {
      const created = await createSession({
        title: title.trim() || undefined,
        session_type: sessionType,
        duration_min: dur,
        problem_count: cnt,
        focus_tag: focusTag || undefined,
        target_rating: parsedRating,
      });
      setActiveSession(created);
      setSecondsLeft(created.duration_min * 60);
      setTimerRunning(true);
      setReflection("");
      setTitle("");
      setNotice(`Started "${created.title}" with ${created.problem_refs.length} problems.`);
      await loadSessions();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create training session.");
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleSolved(index: number) {
    if (!activeSession) return;
    const nextRefs: SessionProblemRef[] = activeSession.problem_refs.map((ref, i) =>
      i === index ? { ...ref, solved: !ref.solved } : ref
    );
    setActiveSession({ ...activeSession, problem_refs: nextRefs });
    try {
      const updated = await updateSession(activeSession.id, { problem_refs: nextRefs });
      setActiveSession(updated);
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update checklist.");
    }
  }

  async function handleCheckAc() {
    if (!activeSession) return;
    setSavingSession(true);
    setError(null);
    try {
      const updated = await checkSessionAc(activeSession.id);
      setActiveSession(updated);
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      const solvedCnt = updated.problem_refs.filter((r) => r.solved).length;
      setNotice(`Checked CF submissions: ${solvedCnt}/${updated.problem_refs.length} solved.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to check AC status.");
    } finally {
      setSavingSession(false);
    }
  }

  async function handleSaveReflection(finish: boolean) {
    if (!activeSession) return;
    setSavingSession(true);
    setError(null);
    try {
      const updated = await updateSession(activeSession.id, {
        reflection: reflection.trim(),
        ended_at: finish ? new Date().toISOString() : undefined,
      });
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      if (finish) {
        setTimerRunning(false);
        setActiveSession(null);
        setNotice(`Saved reflection for "${updated.title}".`);
      } else {
        setActiveSession(updated);
        setNotice("Reflection saved.");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save session.");
    } finally {
      setSavingSession(false);
    }
  }

  return (
    <section
      aria-labelledby="mini-mashup-heading"
      className="mt-8 space-y-5 border-t border-border-subtle pt-6"
    >
      <div>
        <h2
          id="mini-mashup-heading"
          className="text-base font-semibold tracking-tight text-ink-primary"
        >
          Mini-Mashup Generator &amp; Session Timer
        </h2>
        <p className="mt-0.5 text-sm text-ink-secondary">
          Launch a timed speed drill or 2-4 problem mini-mashup pulled from unsolved catalog problems.
        </p>
      </div>

      {notice && (
        <p
          role="status"
          className="rounded-md border border-accent/40 bg-accent-soft px-3.5 py-2.5 text-xs text-green-200"
        >
          {notice}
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

      {/* Active Timed Session */}
      {activeSession && (
        <div className="rounded-lg border border-accent bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="rounded border border-accent/40 bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-accent-hover">
                {SESSION_TYPE_LABELS[activeSession.session_type]}
              </span>
              <h3 className="mt-1.5 text-base font-semibold text-ink-primary">
                {activeSession.title}
              </h3>
            </div>

            <div className="flex items-center gap-2">
              <span
                aria-live="off"
                className={`rounded-md border px-3 py-1.5 font-mono text-lg font-semibold tabular-nums ${
                  secondsLeft === 0
                    ? "border-red-500/50 bg-red-950/50 text-red-200"
                    : "border-border-strong bg-canvas text-accent-hover"
                }`}
              >
                {formatTimer(secondsLeft)}
              </span>
              <button
                type="button"
                onClick={() => setTimerRunning((prev) => !prev)}
                className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-primary hover:border-accent sm:min-h-9"
              >
                {timerRunning ? "Pause" : "Resume"}
              </button>
            </div>
          </div>

          <ul className="space-y-2">
            {activeSession.problem_refs.map((ref, idx) => (
              <li
                key={`${ref.contest_id}${ref.index}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-canvas px-3 py-2.5"
              >
                <label className="flex min-w-0 cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={ref.solved}
                    onChange={() => void handleToggleSolved(idx)}
                    className="h-4 w-4 accent-accent"
                  />
                  <span className="font-mono text-xs font-semibold text-accent-hover">
                    {ref.contest_id}
                    {ref.index}
                  </span>
                  <a
                    href={ref.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`truncate hover:underline ${
                      ref.solved ? "text-ink-muted line-through" : "text-ink-primary"
                    }`}
                  >
                    {ref.name}
                  </a>
                </label>
                <span className="font-mono text-xs text-ink-muted">
                  {ref.rating ?? "Unrated"}
                </span>
              </li>
            ))}
          </ul>

          <div>
            <label
              htmlFor="session-reflection"
              className="mb-1.5 block text-xs font-medium text-ink-secondary"
            >
              Session Reflection
            </label>
            <textarea
              id="session-reflection"
              rows={2}
              value={reflection}
              onChange={(e) => setReflection(e.target.value)}
              placeholder="Note what slowed you down, mistakes caught, or ideas to review..."
              className="w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={savingSession}
              onClick={() => void handleSaveReflection(true)}
              className="min-h-11 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60 sm:min-h-9"
            >
              Save &amp; End Session
            </button>
            <button
              type="button"
              disabled={savingSession}
              onClick={() => void handleCheckAc()}
              className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs font-medium text-ink-primary hover:border-accent disabled:opacity-60 sm:min-h-9"
            >
              Check AC from CF
            </button>
          </div>
        </div>
      )}

      {/* Generator Form */}
      <form
        onSubmit={handleCreate}
        className="rounded-lg border border-border-subtle bg-surface p-4 sm:p-5"
        noValidate
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label
              htmlFor="mashup-type"
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              Session Type
            </label>
            <select
              id="mashup-type"
              value={sessionType}
              onChange={(e) => setSessionType(e.target.value as SessionType)}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
            >
              <option value="speed_drill">Speed Drill</option>
              <option value="mashup">Mini-Mashup</option>
              <option value="virtual_contest">Virtual Contest</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="mashup-duration"
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              Duration (min)
            </label>
            <input
              id="mashup-duration"
              type="number"
              min={5}
              max={300}
              value={durationMin}
              onChange={(e) => setDurationMin(e.target.value)}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs tabular-nums text-ink-primary"
            />
          </div>

          <div>
            <label
              htmlFor="mashup-count"
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              Problems (1-6)
            </label>
            <input
              id="mashup-count"
              type="number"
              min={1}
              max={6}
              value={problemCount}
              onChange={(e) => setProblemCount(e.target.value)}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs tabular-nums text-ink-primary"
            />
          </div>

          <div>
            <label
              htmlFor="mashup-tag"
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              Focus Tag (optional)
            </label>
            <select
              id="mashup-tag"
              value={focusTag}
              onChange={(e) => setFocusTag(e.target.value)}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs text-ink-primary"
            >
              <option value="">Any tag</option>
              {availableTags.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="mashup-rating"
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              Rating (optional)
            </label>
            <input
              id="mashup-rating"
              type="number"
              min={800}
              max={3500}
              step={100}
              placeholder="Auto"
              value={targetRating}
              onChange={(e) => setTargetRating(e.target.value)}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs tabular-nums text-ink-primary placeholder:text-ink-muted"
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            aria-label="Optional session title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Optional custom title (e.g. Friday DP Warmup)"
            className="min-h-11 flex-1 rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted"
          />
          <button
            type="submit"
            disabled={creating || !catalogReady}
            className="min-h-11 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60"
          >
            {creating ? "Starting..." : "Start Session"}
          </button>
        </div>
      </form>

      {/* Session History */}
      {sessions.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-ink-secondary">
            Recent Training Sessions ({sessions.length})
          </h3>
          <ul className="space-y-2">
            {sessions.map((s) => {
              const solvedCount = s.problem_refs.filter((r) => r.solved).length;
              return (
                <li
                  key={s.id}
                  className="rounded-lg border border-border-subtle bg-surface p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink-primary">
                        {s.title}
                      </span>
                      <span className="rounded border border-border-subtle bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                        {SESSION_TYPE_LABELS[s.session_type]}
                      </span>
                    </div>
                    <span className="font-mono text-xs tabular-nums text-accent-hover">
                      {solvedCount}/{s.problem_refs.length} solved · {s.duration_min}m
                    </span>
                  </div>
                  {s.reflection && (
                    <p className="mt-2 text-xs text-ink-secondary">{s.reflection}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
