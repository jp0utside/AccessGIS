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
