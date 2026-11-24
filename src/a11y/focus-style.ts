// The focus and scan highlight standard (docs/UI.md), read from the CSS custom properties so
// the map highlight and the page focus styles come from one place: src/styles.css.

export interface FocusStyle {
  /** Yellow: focus and scan highlight only. */
  focus: string;
  /** Near-black: the dark part of every focus indicator. */
  text: string;
  ink: string;
  paper: string;
  /** S4, map point: near-black ring inside a yellow halo. Sizes in px. */
  ringPx: number;
  haloPx: number;
  /** S5, map area: wide yellow band under a near-black outline. Sizes in px. */
  bandPx: number;
  outlinePx: number;
}

/** Used when the style sheet is not loaded (unit tests). Same values as src/styles.css. */
export const FOCUS_FALLBACK: FocusStyle = {
  focus: '#ffdd00',
  text: '#0b0c0c',
  ink: '#13213c',
  paper: '#ffffff',
  ringPx: 4,
  haloPx: 8,
  bandPx: 10,
  outlinePx: 3.5,
};

export function readFocusStyle(root: HTMLElement = document.documentElement): FocusStyle {
  const css = getComputedStyle(root);
  const text = (name: string, fallback: string): string =>
    css.getPropertyValue(name).trim().toLowerCase() || fallback;
  const num = (name: string, fallback: number): number => {
    const value = Number.parseFloat(css.getPropertyValue(name));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    focus: text('--focus', FOCUS_FALLBACK.focus),
    text: text('--focus-text', FOCUS_FALLBACK.text),
    ink: text('--ink', FOCUS_FALLBACK.ink),
    paper: text('--paper', FOCUS_FALLBACK.paper),
    ringPx: num('--map-ring', FOCUS_FALLBACK.ringPx),
    haloPx: num('--map-halo', FOCUS_FALLBACK.haloPx),
    bandPx: num('--map-band', FOCUS_FALLBACK.bandPx),
    outlinePx: num('--map-outline', FOCUS_FALLBACK.outlinePx),
  };
}

/** "#rrggbb" to [r, g, b]. */
export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) throw new Error('Not a 6-digit hex color: ' + hex);
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
}

/** WCAG relative luminance of an sRGB color. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colors, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
