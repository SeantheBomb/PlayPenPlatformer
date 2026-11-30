// Keeping a writer's place (Lorne via Sean, 2026-11-30: "scroll getting
// bumped when he presses buttons"). Studio pages rebuild wholesale after a
// structural change, and a remembered scrollTop is meaningless once anything
// above it changed height. So place is remembered as CONTENT: which
// [data-anchor] elements were on screen and how far from the top. After a
// rebuild the first of them that still exists goes back to the same spot —
// preferring the one last clicked or typed in, so the thing under the cursor
// is the thing that stays put. Inner scrollers ([data-keepscroll]), open
// <details data-keep>, keyboard focus and caret come back too.
//
// `.st-root` must have overflow-anchor:none — the browser's own scroll
// anchoring would otherwise correct a second time on top of this.

export interface Place {
  scrollTop: number;
  /** Anchors, best first. `off`: it was above the screen — only a last
   *  resort, when everything that was in view is gone. */
  anchors: { key: string; top: number; off?: boolean }[];
  inner: Record<string, number>;
  details: Record<string, boolean>;
  focus?: { scope: string; index: number; start?: number; end?: number };
}

const FOCUSABLE = "textarea, input, select, button, summary, [tabindex]";
let lastTouched: Element | null = null;
let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  const note = (e: Event) => { lastTouched = e.target instanceof Element ? e.target : null; };
  window.addEventListener("pointerdown", note, true);
  window.addEventListener("focusin", note, true);
}

const scopeOf = (n: Element): HTMLElement | null => n.closest<HTMLElement>("[data-anchor], [data-keepscroll]");
const scopeKey = (n: HTMLElement) => (n.dataset.anchor !== undefined ? `a:${n.dataset.anchor}` : `k:${n.dataset.keepscroll}`);
function findScope(root: HTMLElement, key: string): HTMLElement | null {
  const sel = key.startsWith("a:") ? "anchor" : "keepscroll";
  return root.querySelector<HTMLElement>(`[data-${sel}="${CSS.escape(key.slice(2))}"]`);
}

export function capturePlace(root: HTMLElement): Place {
  listen();
  const base = root.getBoundingClientRect();
  const seen: { key: string; top: number; el: HTMLElement }[] = [];
  const above: { key: string; top: number; off: true }[] = [];
  for (const el of root.querySelectorAll<HTMLElement>("[data-anchor]")) {
    const r = el.getBoundingClientRect();
    if (r.height === 0 || r.top >= base.bottom) continue;
    if (r.bottom <= base.top) { above.push({ key: el.dataset.anchor!, top: r.top - base.top, off: true }); continue; }
    seen.push({ key: el.dataset.anchor!, top: r.top - base.top, el });
  }
  const touched = lastTouched && root.contains(lastTouched) ? lastTouched.closest<HTMLElement>("[data-anchor]") : null;
  const t = seen.find((s) => s.el === touched);
  // Nothing touched on the page itself (the outline was clicked): hold what is
  // about where he reads, not whatever pokes over the top edge.
  const ref = t ? t.top : base.height * 0.3;
  // The touched thing itself, then what's just above it (so whatever replaces
  // a deleted item opens up in its place), then what's below.
  const rank = (s: (typeof seen)[number]) => (s === t ? -1 : s.top <= ref ? ref - s.top : 10000 + s.top - ref);
  seen.sort((a, b) => rank(a) - rank(b));
  above.reverse(); // nearest first
  const place: Place = {
    scrollTop: root.scrollTop,
    anchors: [...seen.map(({ key, top }) => ({ key, top })), ...above.slice(0, 60)],
    inner: {}, details: {},
  };
  for (const el of root.querySelectorAll<HTMLElement>("[data-keepscroll]")) place.inner[el.dataset.keepscroll!] = el.scrollTop;
  for (const el of root.querySelectorAll<HTMLDetailsElement>("details[data-keep]")) place.details[el.dataset.keep!] = el.open;
  const a = document.activeElement;
  if (a instanceof HTMLElement && root.contains(a)) {
    const scope = scopeOf(a);
    if (scope) {
      const index = [...scope.querySelectorAll(FOCUSABLE)].indexOf(a);
      if (index >= 0) {
        place.focus = { scope: scopeKey(scope), index };
        if (a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && a.type === "text")) {
          place.focus.start = a.selectionStart ?? undefined;
          place.focus.end = a.selectionEnd ?? undefined;
        }
      }
    }
  }
  return place;
}

/** Put details back open/closed — before layout is measured. */
export function restoreDetails(root: HTMLElement, p: Place): void {
  for (const el of root.querySelectorAll<HTMLDetailsElement>("details[data-keep]")) {
    const v = p.details[el.dataset.keep!];
    if (v !== undefined) el.open = v;
  }
}

export function restorePlace(root: HTMLElement, p: Place, opts: { focus?: boolean } = {}): void {
  listen();
  if (opts.focus !== false && p.focus) {
    const n = findScope(root, p.focus.scope)?.querySelectorAll<HTMLElement>(FOCUSABLE)[p.focus.index];
    if (n) {
      n.focus({ preventScroll: true });
      if (p.focus.start !== undefined && (n instanceof HTMLTextAreaElement || n instanceof HTMLInputElement)) {
        try { n.setSelectionRange(p.focus.start, p.focus.end ?? p.focus.start); } catch { /* not a text field */ }
      }
    }
  }
  for (const [k, v] of Object.entries(p.inner)) {
    const el = root.querySelector<HTMLElement>(`[data-keepscroll="${CSS.escape(k)}"]`);
    if (el) el.scrollTop = v;
  }
  root.scrollTop = p.scrollTop;
  for (const a of p.anchors) {
    const el = root.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(a.key)}"]`);
    if (!el) continue;
    const top = a.off ? 80 : a.top;
    root.scrollTop += el.getBoundingClientRect().top - root.getBoundingClientRect().top - top;
    return;
  }
}

/** Run something that changes heights on the page without moving `el` on
 *  screen (an inspector closing above it, text boxes refitting). */
export function keepStill(el: HTMLElement, fn: () => void): void {
  const root = el.closest<HTMLElement>(".st-root");
  if (!root) return fn();
  const before = el.getBoundingClientRect().top;
  fn();
  if (!el.isConnected) return;
  const moved = el.getBoundingClientRect().top - before;
  if (moved) root.scrollTop += moved;
}

/** As keepStill, for a whole-page reflow: whatever's on screen stays there. */
export function keepPlace(root: HTMLElement, fn: () => void): void {
  const p = capturePlace(root);
  fn();
  restorePlace(root, p, { focus: false });
}
