import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useAppStore } from '../store';
import { useCompactControls, useCoarsePointer } from '../useViewLayout';
import {
  ARROW_DIRECTIONS,
  gestureRows,
  helpShortcut,
  panShortcut,
  resetShortcut,
  rotateShortcut,
  shortcutRows,
  tooltip,
  zoomInShortcut,
  zoomOutShortcut,
  type ArrowDirection,
  type ShortcutInfo,
} from '../viewShortcuts';

type IconName =
  | 'rotate'
  | 'rotate-v'
  | 'move'
  | 'cross'
  | 'plus'
  | 'minus'
  | 'reset'
  | 'keyboard'
  | 'touch'
  | 'more';

/** One drawing per icon family serves all four directions (rotate base points right, move base left). */
const ROTATE_TRANSFORM: Record<ArrowDirection, string> = {
  right: 'none',
  left: 'scaleX(-1)',
  up: 'rotate(-90deg)',
  down: 'rotate(90deg)',
};
/** The vertical orbit is drawn pointing up; down flips it. */
const ROTATE_V_TRANSFORM: Record<ArrowDirection, string> = {
  up: 'none',
  down: 'scaleY(-1)',
  left: 'none',
  right: 'none',
};
const MOVE_TRANSFORM: Record<ArrowDirection, string> = {
  left: 'none',
  right: 'scaleX(-1)',
  up: 'rotate(90deg)',
  down: 'rotate(-90deg)',
};

/** Small inline icons (24x24 grid, strokes follow the text colour). */
function Icon({ name, direction }: { name: IconName; direction?: ArrowDirection }) {
  const table =
    name === 'rotate'
      ? ROTATE_TRANSFORM
      : name === 'rotate-v'
        ? ROTATE_V_TRANSFORM
        : MOVE_TRANSFORM;
  const style: CSSProperties | undefined = direction ? { transform: table[direction] } : undefined;
  let shapes;
  switch (name) {
    case 'rotate': // an arrow orbiting a small sphere: the model turns
      shapes = (
        <>
          <circle cx="12" cy="14.5" r="2.5" />
          <path d="M4 12.5c1.2-4 4.4-6.5 8-6.5s6.8 2.5 8 6.5M20 7.5v5h-5" />
        </>
      );
      break;
    case 'rotate-v': // the same orbit seen from the side: an arc round the right of the sphere
      shapes = (
        <>
          <circle cx="8.5" cy="13" r="2.5" />
          <path d="M10 21.5c4.5-1.2 8-4.6 8-9.5S14.500 5 10 4M13.500 1.500 10 4l3.500 2.500" />
        </>
      );
      break;
    case 'touch': // a question mark in a circle (help)
      shapes = (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.4-1 .9-1 1.700M12 17h.01" />
        </>
      );
      break;
    case 'move': // a straight arrow pointing left: the model slides
      shapes = <path d="M20 12H5M11 6l-6 6 6 6" />;
      break;
    case 'cross': // four-way arrows
      shapes = <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />;
      break;
    case 'plus':
      shapes = <path d="M12 5v14M5 12h14" />;
      break;
    case 'minus':
      shapes = <path d="M5 12h14" />;
      break;
    case 'reset':
      shapes = <path d="M4 12a8 8 0 1 0 2.6-5.9M4 4.5v5h5" />;
      break;
    case 'keyboard':
      shapes = (
        <>
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
        </>
      );
      break;
    case 'more':
      shapes = <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />;
      break;
  }
  return (
    <svg
      className="vc-icon"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={style}
    >
      {shapes}
    </svg>
  );
}

interface ControlButtonProps {
  shortcut: ShortcutInfo;
  icon: IconName;
  direction?: ArrowDirection;
  className?: string;
  disabled: boolean;
  onPress: () => void;
}

/** `aria-disabled` (not `disabled`) so the button keeps its place in the tab order and is announced. */
function ControlButton({
  shortcut,
  icon,
  direction,
  className,
  disabled,
  onPress,
}: ControlButtonProps) {
  return (
    <button
      type="button"
      className={`vc-button${className ? ` ${className}` : ''}`}
      aria-label={shortcut.action}
      aria-keyshortcuts={shortcut.aria}
      aria-disabled={disabled || undefined}
      title={tooltip(shortcut)}
      onClick={() => {
        if (!disabled) onPress();
      }}
    >
      <Icon name={icon} {...(direction ? { direction } : {})} />
    </button>
  );
}

interface ViewControlsProps {
  helpOpen: boolean;
  onToggleHelp: () => void;
  onCloseHelp: () => void;
}

/**
 * Buttons over the 3D view for rotate, move, zoom and reset, plus a shortcuts list.
 * Roomy view: two direction pads. Narrow view or touch screen: one row of buttons, with the
 * rest in a "More" sheet. Keyboard shortcuts live in ViewStage (useViewShortcuts).
 */
export function ViewControls({ helpOpen, onToggleHelp, onCloseHelp }: ViewControlsProps) {
  const viewer = useAppStore((s) => s.viewer);
  const rootRef = useRef<HTMLDivElement>(null);
  const compact = useCompactControls(rootRef);
  const coarse = useCoarsePointer();
  const [moreOpen, setMoreOpen] = useState(false);
  const helpId = useId();
  const titleId = useId();
  const moreId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const helpToggleRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const wasHelpOpen = useRef(false);

  // Non-modal dialog focus: into the panel when it opens, back to its toggle when it closes.
  useEffect(() => {
    if (helpOpen) closeRef.current?.focus();
    else if (wasHelpOpen.current) (helpToggleRef.current ?? moreRef.current)?.focus();
    wasHelpOpen.current = helpOpen;
  }, [helpOpen]);

  const fatalError = useAppStore((s) => s.fatalError);
  // Leaving the compact layout removes the sheet; keep focus in the 3D view if it was in there.
  useEffect(() => {
    if (compact || !moreOpen) return;
    setMoreOpen(false);
    if (document.activeElement === document.body) rootRef.current?.parentElement?.focus();
  }, [compact, moreOpen]);

  const off = viewer === null || fatalError !== null;
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const openHelp = () => {
    closeMore();
    onToggleHelp();
  };

  const helpButton = (
    <button
      ref={helpToggleRef}
      type="button"
      className={coarse ? 'vc-button vc-text-button' : 'vc-button'}
      aria-label={coarse ? 'Touch gestures' : 'Keyboard shortcuts'}
      {...(coarse ? {} : { 'aria-keyshortcuts': helpShortcut.aria })}
      aria-expanded={helpOpen}
      aria-controls={helpOpen ? helpId : undefined}
      title={coarse ? 'Touch gestures' : `${tooltip(helpShortcut)}. Click the model first.`}
      onClick={openHelp}
    >
      <Icon name={coarse ? 'touch' : 'keyboard'} />
      {coarse && <span>Touch gestures</span>}
    </button>
  );

  const pad = (kind: 'rotate' | 'move', directions: readonly ArrowDirection[]) =>
    directions.map((d) => (
      <ControlButton
        key={d}
        shortcut={kind === 'rotate' ? rotateShortcut(d) : panShortcut(d)}
        icon={kind === 'rotate' && (d === 'up' || d === 'down') ? 'rotate-v' : kind}
        direction={d}
        className={`vc-${d}${kind === 'rotate' ? ' vc-tint' : ''}`}
        disabled={off}
        onPress={() => (kind === 'rotate' ? viewer?.rotate(d) : viewer?.pan(d))}
      />
    ));

  const zoomIn = (
    <ControlButton
      shortcut={zoomInShortcut}
      icon="plus"
      disabled={off}
      onPress={() => viewer?.zoom('in')}
    />
  );
  const zoomOut = (
    <ControlButton
      shortcut={zoomOutShortcut}
      icon="minus"
      disabled={off}
      onPress={() => viewer?.zoom('out')}
    />
  );
  const reset = (
    <ControlButton
      shortcut={resetShortcut}
      icon="reset"
      disabled={off}
      onPress={() => viewer?.resetView()}
    />
  );

  const rows = coarse ? gestureRows : shortcutRows;
  const panel = helpOpen && (
    <div id={helpId} className="vc-help" role="dialog" aria-labelledby={titleId} aria-modal="false">
      <div className="vc-help-head">
        <h2 id={titleId}>{coarse ? 'Touch gestures' : 'Keyboard shortcuts'}</h2>
        <button
          ref={closeRef}
          type="button"
          className="vc-close"
          aria-label="Close shortcuts"
          onClick={onCloseHelp}
        >
          ×
        </button>
      </div>
      <dl>
        {rows.map((s) => (
          <div key={s.id} className="vc-help-row">
            <dt>{s.action}</dt>
            <dd>
              {s.keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      {!coarse && <p className="vc-help-note">Arrows turn the model like dragging it.</p>}
      {!coarse && (
        <p className="vc-help-note">
          Shortcuts work while the 3D view is selected: click the model first.
        </p>
      )}
    </div>
  );

  return (
    <div ref={rootRef} className="view-controls" data-compact={compact || undefined}>
      <div className="vc-bar" role="group" aria-label="View controls">
        {compact ? (
          <div className="vc-row">
            <ControlButton
              shortcut={rotateShortcut('left')}
              icon="rotate"
              direction="left"
              className="vc-tint"
              disabled={off}
              onPress={() => viewer?.rotate('left')}
            />
            <ControlButton
              shortcut={rotateShortcut('right')}
              icon="rotate"
              direction="right"
              className="vc-tint"
              disabled={off}
              onPress={() => viewer?.rotate('right')}
            />
            {zoomIn}
            {zoomOut}
            {reset}
            <button
              ref={moreRef}
              type="button"
              className="vc-button"
              aria-label="More view controls"
              aria-expanded={moreOpen}
              aria-controls={moreOpen ? moreId : undefined}
              title="More view controls"
              onClick={() => setMoreOpen((open) => !open)}
            >
              <Icon name="more" />
            </button>
          </div>
        ) : (
          <>
            <div className="vc-group vc-group-rotate" role="group" aria-label="Rotate">
              <span className="vc-label" aria-hidden="true">
                <Icon name="rotate" direction="right" /> Rotate
              </span>
              <div className="vc-pad">{pad('rotate', ARROW_DIRECTIONS)}</div>
            </div>
            <div className="vc-group" role="group" aria-label="Move">
              <span className="vc-label" aria-hidden="true">
                <Icon name="cross" /> Move
              </span>
              <div className="vc-pad">{pad('move', ARROW_DIRECTIONS)}</div>
            </div>
            <div className="vc-group" role="group" aria-label="Zoom">
              <span className="vc-label" aria-hidden="true">
                Zoom
              </span>
              <div className="vc-stack">
                {zoomIn}
                {zoomOut}
              </div>
            </div>
            <div className="vc-group" role="group" aria-label="View">
              <span className="vc-label" aria-hidden="true">
                View
              </span>
              <div className="vc-stack">
                {reset}
                {helpButton}
              </div>
            </div>
          </>
        )}
      </div>
      {!compact && !helpOpen && (
        <p className="vc-hint">Click the model first, then use the keys. Press ? for help.</p>
      )}
      {compact && moreOpen && (
        <div
          id={moreId}
          className="vc-sheet"
          role="group"
          aria-label="More view controls"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              closeMore();
              moreRef.current?.focus();
            }
          }}
        >
          <div className="vc-sheet-row" role="group" aria-label="Rotate">
            <span className="vc-label" aria-hidden="true">
              <Icon name="rotate" direction="right" /> Rotate
            </span>
            <div className="vc-pad-row">{pad('rotate', ['up', 'down'])}</div>
          </div>
          <div className="vc-sheet-row" role="group" aria-label="Move">
            <span className="vc-label" aria-hidden="true">
              <Icon name="cross" /> Move
            </span>
            <div className="vc-pad-row">{pad('move', ARROW_DIRECTIONS)}</div>
          </div>
          <div className="vc-sheet-help">{helpButton}</div>
        </div>
      )}
      {panel}
    </div>
  );
}
