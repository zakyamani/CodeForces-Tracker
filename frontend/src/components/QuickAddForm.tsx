import { type FormEvent, useState } from "react";
import { ApiError, createItem } from "../api";
import { ROOT_CAUSE_OPTIONS, type RootCause, type UpsolveItem } from "../types";

interface QuickAddFormProps {
  onCreated: (item: UpsolveItem) => void;
}

export function QuickAddForm({ onCreated }: QuickAddFormProps) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [rating, setRating] = useState("");
  const [rootCause, setRootCause] = useState<RootCause | "">("");
  const [pitfallNote, setPitfallNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      setErrorMessage("Paste a Codeforces problem URL first.");
      return;
    }

    let parsedRating: number | null = null;
    if (rating.trim() !== "") {
      const numeric = Number(rating.trim());
      if (!Number.isInteger(numeric) || numeric < 800 || numeric > 3500) {
        setErrorMessage("Rating must be an integer between 800 and 3500.");
        return;
      }
      parsedRating = numeric;
    }

    setSubmitting(true);
    try {
      const created = await createItem({
        url: trimmedUrl,
        name: name.trim() || null,
        rating: parsedRating,
        root_cause: rootCause === "" ? null : rootCause,
        pitfall_note: pitfallNote.trim(),
      });
      onCreated(created);
      setUrl("");
      setName("");
      setRating("");
      setRootCause("");
      setPitfallNote("");
      setSuccessMessage(`Problem ${created.code} added to your upsolve queue.`);
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Failed to connect to the backend server. Make sure the API is running.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="quick-add-heading"
      className="rounded-lg border border-border-subtle bg-surface p-5 sm:p-6"
    >
      <div className="mb-5">
        <h2
          id="quick-add-heading"
          className="text-base font-semibold tracking-tight text-ink-primary"
        >
          Quick-Add Problem
        </h2>
        <p className="mt-1 text-sm text-ink-secondary">
          Paste a Codeforces contest or problemset URL to log it to your upsolve list.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label
            htmlFor="problem-url"
            className="mb-1.5 block text-sm font-medium text-ink-primary"
          >
            Codeforces Problem URL <span className="text-accent-hover">*</span>
          </label>
          <input
            id="problem-url"
            name="url"
            type="url"
            required
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://codeforces.com/contest/1920/problem/C"
            disabled={submitting}
            className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2.5 font-mono text-sm text-ink-primary placeholder:text-ink-muted transition-colors hover:border-ink-muted focus:border-accent"
          />
          <p className="mt-1.5 text-xs text-ink-muted">
            Supports <code className="font-mono text-ink-secondary">/contest/&#123;id&#125;/problem/&#123;idx&#125;</code> or{" "}
            <code className="font-mono text-ink-secondary">/problemset/problem/&#123;id&#125;/&#123;idx&#125;</code>.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_132px]">
          <div>
            <label
              htmlFor="problem-name"
              className="mb-1.5 block text-sm font-medium text-ink-primary"
            >
              Problem Name <span className="font-normal text-ink-muted">(optional)</span>
            </label>
            <input
              id="problem-name"
              name="name"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Partitioning the Array"
              disabled={submitting}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted transition-colors hover:border-ink-muted focus:border-accent"
            />
          </div>

          <div>
            <label
              htmlFor="problem-rating"
              className="mb-1.5 block text-sm font-medium text-ink-primary"
            >
              Rating <span className="font-normal text-ink-muted">(optional)</span>
            </label>
            <input
              id="problem-rating"
              name="rating"
              type="number"
              inputMode="numeric"
              min={800}
              max={3500}
              step={100}
              value={rating}
              onChange={(event) => setRating(event.target.value)}
              placeholder="1600"
              disabled={submitting}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2.5 font-mono text-sm tabular-nums text-ink-primary placeholder:text-ink-muted transition-colors hover:border-ink-muted focus:border-accent"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="root-cause"
            className="mb-1.5 block text-sm font-medium text-ink-primary"
          >
            Root Cause <span className="font-normal text-ink-muted">(optional)</span>
          </label>
          <select
            id="root-cause"
            name="root_cause"
            value={rootCause}
            onChange={(event) => setRootCause(event.target.value as RootCause | "")}
            disabled={submitting}
            className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2.5 text-sm text-ink-primary transition-colors hover:border-ink-muted focus:border-accent"
          >
            <option value="">Not specified</option>
            {ROOT_CAUSE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="pitfall-note"
            className="mb-1.5 block text-sm font-medium text-ink-primary"
          >
            Pitfall / Counterexample Note{" "}
            <span className="font-normal text-ink-muted">(optional)</span>
          </label>
          <textarea
            id="pitfall-note"
            name="pitfall_note"
            rows={3}
            value={pitfallNote}
            onChange={(event) => setPitfallNote(event.target.value)}
            placeholder="e.g. missed 64-bit overflow when n = 1e5, or edge case k = 1."
            disabled={submitting}
            className="w-full resize-y rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted transition-colors hover:border-ink-muted focus:border-accent"
          />
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-red-500/40 bg-red-950/60 px-3.5 py-2.5 text-sm text-red-200"
          >
            {errorMessage}
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="rounded-md border border-accent/40 bg-accent-soft px-3.5 py-2.5 text-sm text-accent-hover"
          >
            {successMessage}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="min-h-11 w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover active:bg-green-600 disabled:opacity-60"
        >
          {submitting ? "Adding problem..." : "Add to Queue"}
        </button>
      </form>
    </section>
  );
}
