import { type FormEvent, useCallback, useEffect, useState } from "react";
import {
  ApiError,
  createItemHint,
  deleteHint,
  fetchItemHints,
  updateHint,
} from "../api";
import {
  HINT_TYPE_LABELS,
  HINT_TYPE_OPTIONS,
  type HintType,
  type ProblemHint,
} from "../types";

interface HintEditorProps {
  itemId: number;
  initialHints?: ProblemHint[];
  onChanged?: (hints: ProblemHint[]) => void;
}

export function HintEditor({ itemId, initialHints, onChanged }: HintEditorProps) {
  const [hints, setHints] = useState<ProblemHint[]>(initialHints ?? []);
  const [loading, setLoading] = useState(initialHints === undefined);
  const [hintType, setHintType] = useState<HintType>("observation");
  const [content, setContent] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editType, setEditType] = useState<HintType>("observation");
  const [editContent, setEditContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHints = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchItemHints(itemId);
      setHints(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load hints.");
    } finally {
      setLoading(false);
    }
  }, [itemId]);

  useEffect(() => {
    if (initialHints === undefined) {
      void loadHints();
    } else {
      setHints(initialHints);
    }
  }, [initialHints, loadHints]);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const trimmed = content.trim();
    if (!trimmed) {
      setError("Hint content cannot be empty.");
      return;
    }

    setSaving(true);
    try {
      const created = await createItemHint(itemId, {
        hint_type: hintType,
        content: trimmed,
      });
      const next = [...hints, created];
      setHints(next);
      onChanged?.(next);
      setContent("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save hint.");
    } finally {
      setSaving(false);
    }
  }

  function startEdit(hint: ProblemHint) {
    setEditingId(hint.id);
    setEditType(hint.hint_type);
    setEditContent(hint.content);
    setError(null);
  }

  async function handleSaveEdit(hintId: number) {
    const trimmed = editContent.trim();
    if (!trimmed) {
      setError("Hint content cannot be empty.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await updateHint(hintId, {
        hint_type: editType,
        content: trimmed,
      });
      const next = hints.map((h) => (h.id === hintId ? updated : h));
      setHints(next);
      onChanged?.(next);
      setEditingId(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update hint.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(hintId: number) {
    setSaving(true);
    setError(null);
    try {
      await deleteHint(hintId);
      const next = hints.filter((h) => h.id !== hintId);
      setHints(next);
      onChanged?.(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete hint.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 rounded-md border border-border-subtle bg-canvas p-3.5 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-ink-secondary">
          Tiered Hints ({hints.length})
        </h3>
      </div>

      {loading && (
        <p className="text-xs text-ink-muted">Loading hints...</p>
      )}

      {!loading && hints.length === 0 && (
        <p className="mb-3 text-xs text-ink-muted">
          No hints yet. Add hints starting from the lightest nudge (observation) up to the full outline.
        </p>
      )}

      {!loading && hints.length > 0 && (
        <ol className="mb-4 space-y-2">
          {hints.map((hint, idx) => (
            <li
              key={hint.id}
              className="rounded-md border border-border-subtle bg-surface p-3"
            >
              {editingId === hint.id ? (
                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor={`edit-hint-type-${hint.id}`}
                      className="mb-1 block text-xs font-medium text-ink-secondary"
                    >
                      Hint Type
                    </label>
                    <select
                      id={`edit-hint-type-${hint.id}`}
                      value={editType}
                      onChange={(e) => setEditType(e.target.value as HintType)}
                      disabled={saving}
                      className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
                    >
                      {HINT_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor={`edit-hint-content-${hint.id}`}
                      className="mb-1 block text-xs font-medium text-ink-secondary"
                    >
                      Hint Content
                    </label>
                    <textarea
                      id={`edit-hint-content-${hint.id}`}
                      rows={2}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      disabled={saving}
                      className="w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveEdit(hint.id)}
                      className="min-h-11 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60"
                    >
                      Save Changes
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setEditingId(null)}
                      className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink-primary"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-accent-hover">
                        #{idx + 1}
                      </span>
                      <span className="rounded border border-border-subtle bg-surface-elevated px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                        {HINT_TYPE_LABELS[hint.hint_type]}
                      </span>
                    </div>
                    <p className="mt-1.5 break-words text-xs leading-relaxed text-ink-primary">
                      {hint.content}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => startEdit(hint)}
                      className="min-h-11 rounded-md border border-border-subtle bg-surface-elevated px-2.5 py-1 text-xs text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary sm:min-h-8"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleDelete(hint.id)}
                      className="min-h-11 rounded-md border border-red-500/30 bg-red-950/40 px-2.5 py-1 text-xs text-red-200 transition-colors hover:bg-red-900/50 sm:min-h-8"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      <form onSubmit={handleAdd} className="space-y-2.5 border-t border-border-subtle pt-3" noValidate>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[180px_1fr]">
          <div>
            <label
              htmlFor={`new-hint-type-${itemId}`}
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              New Hint Type
            </label>
            <select
              id={`new-hint-type-${itemId}`}
              value={hintType}
              onChange={(e) => setHintType(e.target.value as HintType)}
              disabled={saving}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
            >
              {HINT_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor={`new-hint-content-${itemId}`}
              className="mb-1 block text-xs font-medium text-ink-secondary"
            >
              New Hint Content
            </label>
            <input
              id={`new-hint-content-${itemId}`}
              type="text"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write a concise nudge without spoiling the full solution..."
              disabled={saving}
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted"
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs text-red-300">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="min-h-11 rounded-md border border-accent/40 bg-accent-soft px-3.5 py-2 text-xs font-semibold text-accent-hover transition-colors hover:bg-accent hover:text-accent-ink disabled:opacity-60"
        >
          {saving ? "Saving..." : "Add Hint"}
        </button>
      </form>
    </div>
  );
}
