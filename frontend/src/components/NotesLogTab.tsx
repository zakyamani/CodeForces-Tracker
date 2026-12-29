import { type FormEvent, useCallback, useEffect, useState } from "react";
import {
  ApiError,
  createNote,
  deleteNote,
  fetchNotes,
  fetchSessions,
  updateNote,
} from "../api";
import {
  NOTE_CATEGORY_LABELS,
  SESSION_TYPE_LABELS,
  type ConceptNote,
  type NoteCategory,
  type TrainingSession,
} from "../types";

const CATEGORY_OPTIONS: NoteCategory[] = ["pattern", "lemma", "pitfall", "template"];

function categoryBadgeClass(cat: NoteCategory): string {
  if (cat === "pitfall") return "border-red-500/40 bg-red-950/40 text-red-200";
  if (cat === "lemma") return "border-sky-500/40 bg-sky-950/40 text-sky-200";
  if (cat === "template") return "border-amber-500/40 bg-amber-950/40 text-amber-200";
  return "border-accent/40 bg-accent-soft text-accent-hover";
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function NotesLogTab() {
  const [notes, setNotes] = useState<ConceptNote[]>([]);
  const [sessions, setSessions] = useState<TrainingSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQ, setSearchQ] = useState("");
  const [filterTag, setFilterTag] = useState("");
  const [filterCategory, setFilterCategory] = useState<NoteCategory | "">("");

  const [title, setTitle] = useState("");
  const [tag, setTag] = useState("");
  const [category, setCategory] = useState<NoteCategory>("pitfall");
  const [content, setContent] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [notesData, sessionsData] = await Promise.all([
        fetchNotes({ q: searchQ, tag: filterTag, category: filterCategory }),
        fetchSessions(),
      ]);
      setNotes(notesData);
      setSessions(sessionsData);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load notes and logs.");
    } finally {
      setLoading(false);
    }
  }, [searchQ, filterTag, filterCategory]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!title.trim() || !tag.trim() || !content.trim()) {
      setError("Title, tag, and note content are all required.");
      return;
    }

    setSaving(true);
    try {
      if (editingId !== null) {
        await updateNote(editingId, {
          title: title.trim(),
          tag: tag.trim(),
          category,
          content_md: content.trim(),
        });
        setNotice("Note updated.");
      } else {
        await createNote({
          title: title.trim(),
          tag: tag.trim(),
          category,
          content_md: content.trim(),
        });
        setNotice("Note saved to your concept bank.");
      }
      setTitle("");
      setTag("");
      setCategory("pitfall");
      setContent("");
      setEditingId(null);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save note.");
    } finally {
      setSaving(false);
    }
  }

  function startEdit(note: ConceptNote) {
    setEditingId(note.id);
    setTitle(note.title);
    setTag(note.tag);
    setCategory(note.category);
    setContent(note.content_md);
    setNotice(null);
    setError(null);
  }

  async function handleDelete(noteId: number) {
    setError(null);
    setNotice(null);
    try {
      await deleteNote(noteId);
      if (editingId === noteId) {
        setEditingId(null);
        setTitle("");
        setTag("");
        setContent("");
      }
      setNotice("Note deleted.");
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete note.");
    }
  }

  return (
    <section aria-labelledby="notes-log-heading" className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_minmax(0,1fr)] lg:gap-8">
      {/* Left: Note Form */}
      <div className="lg:sticky lg:top-6 lg:self-start">
        <form
          onSubmit={handleSubmit}
          className="rounded-lg border border-border-subtle bg-surface p-5 space-y-4"
          noValidate
        >
          <div>
            <h2
              id="notes-log-heading"
              className="text-base font-semibold tracking-tight text-ink-primary"
            >
              {editingId !== null ? "Edit Concept Note" : "Add Concept Note"}
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Save patterns, lemmas, pitfalls, or code templates for fast recall.
            </p>
          </div>

          <div>
            <label htmlFor="note-title" className="mb-1 block text-xs font-medium text-ink-secondary">
              Title
            </label>
            <input
              id="note-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Avoid 1LL overflow in binary search"
              className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="note-tag" className="mb-1 block text-xs font-medium text-ink-secondary">
                Tag
              </label>
              <input
                id="note-tag"
                type="text"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                placeholder="e.g. binary search"
                className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
              />
            </div>

            <div>
              <label htmlFor="note-category" className="mb-1 block text-xs font-medium text-ink-secondary">
                Category
              </label>
              <select
                id="note-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as NoteCategory)}
                className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
              >
                {CATEGORY_OPTIONS.map((cat) => (
                  <option key={cat} value={cat}>
                    {NOTE_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="note-content" className="mb-1 block text-xs font-medium text-ink-secondary">
              Content (Markdown / plain text)
            </label>
            <textarea
              id="note-content"
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write the invariant, proof sketch, pitfall, or snippet..."
              className="w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-md border border-red-500/40 bg-red-950/50 px-3 py-2 text-xs text-red-200">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="rounded-md border border-accent/40 bg-accent-soft px-3 py-2 text-xs text-green-200">
              {notice}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 flex-1 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60"
            >
              {saving ? "Saving..." : editingId !== null ? "Update Note" : "Save Note"}
            </button>
            {editingId !== null && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setTitle("");
                  setTag("");
                  setContent("");
                }}
                className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs text-ink-secondary hover:text-ink-primary"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Right: Searchable Notes Bank & Contest / Training Session Log */}
      <div className="min-w-0 space-y-6">
        <div className="rounded-lg border border-border-subtle bg-surface p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="notes-search-q" className="mb-1 block text-xs font-medium text-ink-secondary">
                Search Text
              </label>
              <input
                id="notes-search-q"
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search title or content..."
                className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted"
              />
            </div>

            <div>
              <label htmlFor="notes-filter-tag" className="mb-1 block text-xs font-medium text-ink-secondary">
                Filter Tag
              </label>
              <input
                id="notes-filter-tag"
                type="text"
                value={filterTag}
                onChange={(e) => setFilterTag(e.target.value)}
                placeholder="e.g. dp"
                className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
              />
            </div>

            <div>
              <label htmlFor="notes-filter-cat" className="mb-1 block text-xs font-medium text-ink-secondary">
                Category
              </label>
              <select
                id="notes-filter-cat"
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value as NoteCategory | "")}
                className="min-h-11 w-full rounded-md border border-border-strong bg-surface-elevated px-3 py-2 text-xs text-ink-primary"
              >
                <option value="">All categories</option>
                {CATEGORY_OPTIONS.map((cat) => (
                  <option key={cat} value={cat}>
                    {NOTE_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-ink-primary">
            Concept Notes ({notes.length})
          </h3>
          {loading ? (
            <p className="rounded-lg border border-border-subtle bg-surface p-6 text-center text-xs text-ink-secondary">
              Loading notes...
            </p>
          ) : notes.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong bg-surface p-6 text-center text-xs text-ink-muted">
              No concept notes match your filter yet.
            </p>
          ) : (
            <ul className="space-y-3">
              {notes.map((note) => (
                <li
                  key={note.id}
                  className="rounded-lg border border-border-subtle bg-surface p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="text-sm font-semibold text-ink-primary break-words">
                        {note.title}
                      </h4>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                        <span
                          className={`rounded border px-2 py-0.5 font-medium ${categoryBadgeClass(
                            note.category
                          )}`}
                        >
                          {NOTE_CATEGORY_LABELS[note.category]}
                        </span>
                        <span className="rounded border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-ink-secondary">
                          {note.tag}
                        </span>
                        <span className="font-mono text-ink-muted">
                          {formatDate(note.updated_at)}
                        </span>
                      </div>
                    </div>

                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEdit(note)}
                        className="min-h-11 rounded border border-border-strong bg-surface-elevated px-2.5 py-1 text-xs text-ink-secondary hover:text-ink-primary sm:min-h-8"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(note.id)}
                        className="min-h-11 rounded border border-red-500/30 bg-red-950/40 px-2.5 py-1 text-xs text-red-200 hover:bg-red-900/50 sm:min-h-8"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  <pre className="mt-3 whitespace-pre-wrap break-words rounded-md border border-border-subtle bg-canvas p-3 font-mono text-xs leading-relaxed text-ink-secondary">
                    {note.content_md}
                  </pre>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Training Sessions / Virtual Contest Log */}
        <div className="space-y-3 border-t border-border-subtle pt-5">
          <h3 className="text-sm font-semibold text-ink-primary">
            Contest &amp; Training Log ({sessions.length})
          </h3>
          {sessions.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong bg-surface p-6 text-center text-xs text-ink-muted">
              No training sessions logged yet. Start one from the Recommend tab.
            </p>
          ) : (
            <ul className="space-y-2.5">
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
          )}
        </div>
      </div>
    </section>
  );
}
