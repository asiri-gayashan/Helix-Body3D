/** One shortcut: what it does and which keys do it. Shared by the buttons and the shortcuts list. */
export interface ShortcutInfo {
  id: string;
  action: string;
  /** Keys as shown to people, e.g. `←` or `Shift + ←`. */
  keys: string[];
  /** The `aria-keyshortcuts` value (space-separated alternatives, W3C key names). */
  aria: string;
}

/** A row in the shortcuts list (groups several shortcuts, so it has no aria value). */
export interface ShortcutRow {
  id: string;
  action: string;
  keys: string[];
}

export type ArrowDirection = 'left' | 'right' | 'up' | 'down';

const ARROW_GLYPH: Record<ArrowDirection, string> = {
  left: '←',
  right: '→',
  up: '↑',
  down: '↓',
};
const ARROW_KEY: Record<ArrowDirection, string> = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
};
export const ARROW_DIRECTIONS: readonly ArrowDirection[] = ['left', 'right', 'up', 'down'];

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const rotateShortcut = (d: ArrowDirection): ShortcutInfo => ({
  id: `rotate-${d}`,
  action: `Rotate ${d}`,
  keys: [ARROW_GLYPH[d]],
  aria: ARROW_KEY[d],
});
export const panShortcut = (d: ArrowDirection): ShortcutInfo => ({
  id: `pan-${d}`,
  action: `Move ${d}`,
  keys: [`Shift + ${ARROW_GLYPH[d]}`],
  aria: `Shift+${ARROW_KEY[d]}`,
});
export const zoomInShortcut: ShortcutInfo = {
  id: 'zoom-in',
  action: 'Zoom in',
  keys: ['+', '='],
  aria: 'Plus Equal',
};
export const zoomOutShortcut: ShortcutInfo = {
  id: 'zoom-out',
  action: 'Zoom out',
  keys: ['-'],
  aria: 'Minus',
};
export const resetShortcut: ShortcutInfo = {
  id: 'reset',
  action: 'Reset view',
  keys: ['R', 'Home'],
  aria: 'R Home',
};
export const helpShortcut: ShortcutInfo = {
  id: 'help',
  action: 'Keyboard shortcuts',
  keys: ['?'],
  aria: '?',
};

/** The keyboard list, in the order shown in the shortcuts panel. */
export const shortcutRows: ShortcutRow[] = [
  { id: 'rotate', action: 'Rotate the model', keys: ['← → ↑ ↓'] },
  { id: 'pan', action: 'Move the model', keys: ['Shift + ← → ↑ ↓'] },
  { id: 'zoom', action: 'Zoom in / out', keys: ['+ or =', '-'] },
  { id: 'reset', action: 'Reset view', keys: ['R', 'Home'] },
  { id: 'help', action: 'Show or hide this list', keys: ['?'] },
  { id: 'close', action: 'Close this list', keys: ['Esc'] },
];

/** What touch screens use instead of keys. */
export const gestureRows: ShortcutRow[] = [
  { id: 'g-rotate', action: 'Rotate', keys: ['Drag with one finger'] },
  { id: 'g-zoom', action: 'Zoom', keys: ['Pinch'] },
  { id: 'g-pan', action: 'Move', keys: ['Drag with two fingers'] },
  { id: 'g-select', action: 'Select a part', keys: ['Tap it'] },
];

/** Tooltip text with the shortcut, e.g. "Rotate left (←)". */
export const tooltip = (s: ShortcutInfo): string => `${cap(s.action)} (${s.keys.join(' or ')})`;
