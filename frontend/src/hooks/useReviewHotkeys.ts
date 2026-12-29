import { useEffect } from "react";

export interface ReviewHotkeyHandlers {
  enabled: boolean;
  onNextCard: () => void;
  onPrevCard: () => void;
  onRevealNextHint: () => void;
  onRevealSolutionOutline: () => void;
  onToggleMode: () => void;
  onEnterGrading: () => void;
  onGrade: (score: number) => void;
  onFocusEditor: () => void;
  onOpenProblem: () => void;
  onUndo: () => void;
  onToggleHelp: () => void;
  onEscape: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName.toLowerCase();
  if (tagName === "input" || tagName === "textarea" || tagName === "select") {
    return true;
  }
  return target.isContentEditable;
}

export function useReviewHotkeys({
  enabled,
  onNextCard,
  onPrevCard,
  onRevealNextHint,
  onRevealSolutionOutline,
  onToggleMode,
  onEnterGrading,
  onGrade,
  onFocusEditor,
  onOpenProblem,
  onUndo,
  onToggleHelp,
  onEscape,
}: ReviewHotkeyHandlers): void {
  useEffect(() => {
    if (!enabled) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.repeat) {
        return;
      }

      if (event.key === "Escape") {
        onEscape();
        return;
      }

      // Allow Ctrl/Cmd + Z even when not focused in an editable field.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        if (!isEditableTarget(event.target)) {
          event.preventDefault();
          onUndo();
        }
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      if (isEditableTarget(event.target)) {
        return;
      }

      const key = event.key;

      if (key === "?" || (key === "/" && event.shiftKey)) {
        event.preventDefault();
        onToggleHelp();
        return;
      }

      if (key === "j" || key === "J" || key === "ArrowDown") {
        event.preventDefault();
        onNextCard();
        return;
      }

      if (key === "k" || key === "K" || key === "ArrowUp") {
        event.preventDefault();
        onPrevCard();
        return;
      }

      if (key === "H" && event.shiftKey) {
        event.preventDefault();
        onRevealSolutionOutline();
        return;
      }

      if (key === "h") {
        event.preventDefault();
        onRevealNextHint();
        return;
      }

      if (key === "m" || key === "M") {
        event.preventDefault();
        onToggleMode();
        return;
      }

      if (key === " " || key === "Enter") {
        const activeTag =
          document.activeElement instanceof HTMLElement
            ? document.activeElement.tagName.toLowerCase()
            : "";
        // Avoid hijacking native button/link activation.
        if (activeTag === "button" || activeTag === "a") {
          return;
        }
        event.preventDefault();
        onEnterGrading();
        return;
      }

      if (key >= "0" && key <= "5") {
        event.preventDefault();
        onGrade(Number(key));
        return;
      }

      if (key === "e" || key === "E") {
        event.preventDefault();
        onFocusEditor();
        return;
      }

      if (key === "o" || key === "O") {
        event.preventDefault();
        onOpenProblem();
        return;
      }

      if (key === "z" || key === "Z") {
        event.preventDefault();
        onUndo();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    enabled,
    onNextCard,
    onPrevCard,
    onRevealNextHint,
    onRevealSolutionOutline,
    onToggleMode,
    onEnterGrading,
    onGrade,
    onFocusEditor,
    onOpenProblem,
    onUndo,
    onToggleHelp,
    onEscape,
  ]);
}
