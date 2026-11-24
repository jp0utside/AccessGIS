// Small DOM helpers. The site has no UI framework.

type Child = Node | string | null | undefined | false;

type Attrs = Record<string, string | number | boolean | null | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (name === 'class') el.className = String(value);
    else if (name === 'text') el.textContent = String(value);
    else el.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

export function modeUrl(modeId: string, scenarioId: string): string {
  return '/modes/' + modeId + '?scenario=' + encodeURIComponent(scenarioId);
}

export function stageUrl(
  modeId: string,
  scenarioId: string,
  query: Record<string, string> = {},
): string {
  const params = new URLSearchParams({ scenario: scenarioId, ...query });
  return '/modes/' + modeId + '/stage?' + params.toString();
}

export function exampleUrl(modeId: string): string {
  return '/example-page?mode=' + encodeURIComponent(modeId);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** The check mark shown on the active mode segment. Decorative: the state is aria-pressed. */
export function checkIcon(size = 16): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 18 18');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M3 9.5 L7.5 14 L15 4.5');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2.5');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

/**
 * Mode selector (docs/UI.md, square segments). Each mode has its own route, so choosing a
 * segment loads that mode's page.
 */
export function modeSelector(
  modes: { id: string; label: string }[],
  currentId: string,
  hrefFor: (modeId: string) => string,
  options: { large?: boolean } = {},
): HTMLElement {
  return h(
    'div',
    {
      class: 'mode-selector' + (options.large ? ' large' : ''),
      role: 'group',
      'aria-label': 'Mode',
      'data-testid': 'mode-selector',
    },
    modes.map((mode) => {
      const active = mode.id === currentId;
      const button = h(
        'button',
        { type: 'button', 'aria-pressed': active ? 'true' : 'false', 'data-mode': mode.id },
        active ? checkIcon(options.large ? 18 : 16) : null,
        mode.label,
      );
      button.addEventListener('click', () => {
        if (!active) location.assign(hrefFor(mode.id));
      });
      return button;
    }),
  );
}
