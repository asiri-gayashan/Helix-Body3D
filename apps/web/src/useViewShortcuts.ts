import { useCallback, type KeyboardEvent } from 'react';
import type { Viewer } from '@helix/engine';

const DIRECTIONS = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
} as const;

/** True when typing should win over shortcuts: inputs, text areas, selects, editable content. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !==
      null
  );
}

/** `R` by its key, or by its physical position when the layout is not Latin (for example Russian). */
const isResetKey = (event: KeyboardEvent): boolean =>
  event.key.toLowerCase() === 'r' || (!/^[a-z]$/i.test(event.key) && event.code === 'KeyR');

interface Options {
  viewer: Viewer | null;
  helpOpen: boolean;
  onToggleHelp: () => void;
  onCloseHelp: () => void;
}

/**
 * Keyboard shortcuts for the 3D view. Attach the returned handler to the focusable 3D view
 * element, so shortcuts apply only while it (or a control inside it) has focus: single-key
 * shortcuts must not be active everywhere on the page (WCAG 2.1.4).
 *
 * Holding a key repeats the action (the browser's key repeat). Every handled key gets
 * `preventDefault`, and no other key does, so the page can still scroll or use browser shortcuts.
 */
export function useViewShortcuts({
  viewer,
  helpOpen,
  onToggleHelp,
  onCloseHelp,
}: Options): (event: KeyboardEvent) => void {
  return useCallback(
    (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      // keyCode 229 = an input method (IME) is composing; ctrl/meta/alt are browser shortcuts.
      if (
        event.nativeEvent.isComposing ||
        event.keyCode === 229 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return;
      }
      if (event.key === 'Escape') {
        if (helpOpen) {
          event.preventDefault();
          onCloseHelp();
        }
        return;
      }
      if (isTypingTarget(event.target)) return;

      const { key } = event;
      if (key === '?') {
        event.preventDefault();
        if (!event.repeat) onToggleHelp();
      } else if (key in DIRECTIONS) {
        event.preventDefault();
        const direction = DIRECTIONS[key as keyof typeof DIRECTIONS];
        if (event.shiftKey) viewer?.pan(direction);
        else viewer?.rotate(direction);
      } else if (key === '+' || key === '=') {
        event.preventDefault();
        viewer?.zoom('in');
      } else if (key === '-') {
        event.preventDefault();
        viewer?.zoom('out');
      } else if (key === 'Home' || isResetKey(event)) {
        event.preventDefault();
        viewer?.resetView();
      }
    },
    [viewer, helpOpen, onToggleHelp, onCloseHelp],
  );
}
