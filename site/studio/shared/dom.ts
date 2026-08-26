/**
 * The two DOM helpers every studio tool needs, defined once (ADR 0055).
 *
 * `$` was copy-pasted into both tools' `main.ts` with identical bodies; `el`
 * is the thing that was missing, and its absence is why the old tools built
 * their chrome as HTML strings in three drifting `<style>`-carrying pages.
 *
 * Deliberately two functions and no more. If this file starts growing a
 * component model it has become a framework, which ADR 0055 says the studio
 * does not get — the widgets live in `chrome.ts` as plain factories on top of
 * these.
 */

/** By id, typed. Throws rather than returning null: an id that is not in the
 *  page is a typo in the tool, and failing at boot beats a null deref later. */
export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const found = document.getElementById(id)
  if (!found) throw new Error(`studio: no #${id} in the page`)
  return found as T
}

/** What `el` accepts as a child: an element, a string of text, or nothing —
 *  so a caller can splice in `cond && node` without filtering first. */
export type Child = Node | string | null | undefined | false

interface ElOptions {
  /** Space-separated, as in HTML — these are theme.css classes. */
  class?: string
  text?: string
  title?: string
  /** Everything else: `type`, `href`, `placeholder`, `aria-*`, `data-*`. */
  attrs?: Record<string, string>
}

/**
 * Build an element. The whole studio's DOM is made of this.
 *
 * ```ts
 * el('div', { class: 'instrument' }, el('span', { class: 'label', text: 'tick' }), value)
 * ```
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: ElOptions = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (opts.class !== undefined) node.className = opts.class
  if (opts.text !== undefined) node.textContent = opts.text
  if (opts.title !== undefined) node.title = opts.title
  for (const [k, v] of Object.entries(opts.attrs ?? {})) node.setAttribute(k, v)
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c)
  return node
}

/** Replace an element's children in one call — the shape every live readout
 *  and every refilled list wants, and the shape `innerHTML = ''` + loop was
 *  standing in for. */
export function fill(node: Element, ...children: Child[]): void {
  node.replaceChildren(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false))
}
