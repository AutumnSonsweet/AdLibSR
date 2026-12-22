// A small helper for building elements, so the page needs no framework.

type Attrs = Record<string, string | number | boolean | null | undefined>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  // `loading` first: an image whose src is set before it is told to wait starts loading at once.
  const { loading, ...rest } = attrs;
  for (const [k, v] of Object.entries({ loading, ...rest })) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

/** Set an element's text only if it differs: writing the same text lays the page out again. */
export function setText(el: Element, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** Set a data attribute, or take it away for null. */
export function setData(el: HTMLElement, key: string, value: string | null): void {
  if (value === null) delete el.dataset[key];
  else if (el.dataset[key] !== value) el.dataset[key] = value;
}

/** Run `fn` on the next frame at most once, however often it is asked for. */
export function frameScheduler(fn: () => void): () => void {
  let pending = 0;
  return () => {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      fn();
    });
  };
}

export const nextFrame = (): Promise<void> =>
  new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** Whether the main pointer is a finger (phones, tablets). */
export const coarsePointer = (): boolean => matchMedia('(pointer: coarse)').matches;
