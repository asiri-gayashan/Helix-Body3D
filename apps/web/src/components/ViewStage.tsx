import { useCallback, useRef, useState } from 'react';
import { useAppStore } from '../store';
import { useViewShortcuts } from '../useViewShortcuts';
import { StageNotices } from './StageNotices';
import { ViewControls } from './ViewControls';
import { ViewerCanvas } from './ViewerCanvas';

/**
 * The focusable 3D view: canvas, on-screen controls and keyboard shortcuts.
 * Shortcuts only work while focus is inside it (click the model, or Tab to it), so single-key
 * shortcuts never fire while a person types or scrolls elsewhere (WCAG 2.1.4).
 */
export function ViewStage() {
  const viewer = useAppStore((s) => s.viewer);
  const ref = useRef<HTMLDivElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const toggleHelp = useCallback(() => setHelpOpen((open) => !open), []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const onKeyDown = useViewShortcuts({
    viewer,
    helpOpen,
    onToggleHelp: toggleHelp,
    onCloseHelp: closeHelp,
  });

  return (
    <div
      ref={ref}
      className="stage-view"
      role="group"
      aria-label="3D view. Press ? for keyboard shortcuts"
      tabIndex={0}
      onKeyDown={onKeyDown}
      // Tapping the model selects the view, so keys act on it afterwards.
      onPointerDown={() => ref.current?.focus({ preventScroll: true })}
    >
      <ViewerCanvas />
      <StageNotices />
      <ViewControls helpOpen={helpOpen} onToggleHelp={toggleHelp} onCloseHelp={closeHelp} />
    </div>
  );
}
