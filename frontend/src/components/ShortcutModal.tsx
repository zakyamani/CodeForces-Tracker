interface ShortcutModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_ROWS: { keys: string[]; description: string }[] = [
  { keys: ["J", "↓"], description: "Select next card in queue" },
  { keys: ["K", "↑"], description: "Select previous card in queue" },
  { keys: ["H"], description: "Reveal next hint (observation -> key idea -> complexity)" },
  { keys: ["Shift", "H"], description: "Reveal solution outline (2-step confirmation)" },
  { keys: ["M"], description: "Toggle review mode (mental / full_code)" },
  { keys: ["Space", "Enter"], description: "Enter grading phase & show interval previews" },
  { keys: ["0–5"], description: "Submit quality score while in grading phase" },
  { keys: ["E"], description: "Focus review notes editor" },
  { keys: ["O"], description: "Open Codeforces problem in new tab" },
  { keys: ["Z", "Ctrl+Z"], description: "Undo the most recent review" },
  { keys: ["?"], description: "Toggle this keyboard shortcut help" },
  { keys: ["Esc"], description: "Close modal, cancel outline prompt, or return to thinking" },
];

export function ShortcutModal({ open, onClose }: ShortcutModalProps) {
  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcut-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-lg rounded-lg border border-border-strong bg-surface p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-border-subtle pb-3">
          <div>
            <h2
              id="shortcut-modal-title"
              className="text-base font-semibold text-ink-primary"
            >
              Review Keyboard Shortcuts
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Shortcuts pause automatically while typing in inputs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts dialog"
            className="min-h-11 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-ink-primary sm:min-h-9"
          >
            Close
          </button>
        </div>

        <ul className="divide-y divide-border-subtle">
          {SHORTCUT_ROWS.map((row) => (
            <li
              key={row.description}
              className="flex items-center justify-between gap-4 py-2 text-xs"
            >
              <span className="text-ink-secondary">{row.description}</span>
              <span className="flex shrink-0 items-center gap-1">
                {row.keys.map((keyLabel) => (
                  <kbd
                    key={keyLabel}
                    className="rounded border border-border-strong bg-surface-elevated px-2 py-0.5 font-mono text-[11px] font-medium text-ink-primary"
                  >
                    {keyLabel}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
