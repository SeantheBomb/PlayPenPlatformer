// Random styles on the asset page (2026-12-16, Miranda): position-agnostic
// variety. A row under the looks strip: the selected look's own art plus its
// random styles, mixed in by chance (src/engine/styles.ts). Picking a style
// retargets the same art editor (slotAsset), exactly like picking a look —
// no second set of art tools.
//
//   stylesRow()        — chips, how-often slider + share bar, real counts per
//                        level, Shuffle, + Add, delete, out-of-step animation.
//   styleAsset()       — one style as an ArtAsset.
//   lookToStyle()      — "Make this a random style" on an artist's look: her
//                        corner-rule colour looks become real random styles,
//                        art and all, only when she asks.
import type { Content, Look, RandomStyle, SpriteFields } from "../data/types";
import { el } from "../editor/forms";
import { builtinLooks, lookHasArt } from "../engine/looks";
import { tilePattern } from "../engine/renderer";
import { cellKey, loopMs, MAX_STYLES, pickStyle, styleShares, tileStyleKey, type StyleHolder } from "../engine/styles";
import type { ArtAsset } from "./assets";
import {
  ALT, listedLooks, listOf, lookAsset, MAIN, ownLooks, slotAsset, spotsOf, uniqueId, type LookSubject, type LooksCtx,
} from "./looks";

/** The styles' holder for the selected look: the def for Main, else the
 *  look (the def's own copy when editing). Null for the second state. */
export function styleHolder(s: LookSubject, lookId: string, edit = false): StyleHolder | null {
  if (lookId === ALT) return null;
  if (lookId === MAIN) return s.def;
  return (edit ? ownLooks(s) : listedLooks(s)).find((l) => l.id === lookId) ?? null;
}

export const stylesOf = (s: LookSubject, lookId: string): RandomStyle[] => styleHolder(s, lookId)?.randomStyles ?? [];

/** One style as an ArtAsset — every art tool on the page edits it unchanged. */
export function styleAsset(base: ArtAsset, s: LookSubject, lookId: string, styleId: string, c: Content, save: LooksCtx["save"]): ArtAsset {
  const parent = lookAsset(base, s, lookId, c, save);
  const find = (edit: boolean) => styleHolder(s, lookId, edit)?.randomStyles?.find((x) => x.id === styleId);
  const a = slotAsset(base, s, `${lookId === MAIN ? "" : lookId}~${styleId}`, () => find(false), () => find(true), () => save(s.file, listOf(c, s)), parent);
  const name = find(false)?.name ?? styleId;
  return { ...a, label: `${parent.label} — ${name}`, lookLabel: name };
}

/** How many copies at level start get each slot ("" = the look's own art). */
export function styleCounts(c: Content, s: LookSubject, lookId: string): Map<string, number> {
  const out = new Map<string, number>();
  const h = styleHolder(s, lookId);
  if (!h || s.kind === "item") return out;
  const seed = s.def.styleSeed ?? 0;
  const pat = s.kind === "tile" ? tilePattern(s.def) : null;
  for (const spot of spotsOf(c, s, lookId)) for (const cell of spot.cells) {
    if (cell.look !== lookId) continue;
    const key = s.kind === "tile" ? tileStyleKey(cell.tx, cell.ty, pat) : cellKey(cell.tx, cell.y0);
    const id = pickStyle(h, key, seed)?.id ?? "";
    out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

const SEG = ["#ffd166", "#7dd3fc", "#ff6fae", "#7dff9e", "#b78cff", "#ff8a4c", "#e8ff6b", "#8fa8ff", "#ffffff", "#f0abfc", "#5eead4", "#fca5a5", "#c4b5fd"];
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Spare art fields of a look, as a style (art, timing, source, bounds). */
function artFields(l: SpriteFields): SpriteFields {
  const out: Record<string, unknown> = {};
  for (const k of ["sprite", "spriteFrames", "spriteFps", "spriteDurations", "spriteSource", "spriteBounds"] as const) {
    if (l[k] !== undefined) out[k] = JSON.parse(JSON.stringify(l[k]));
  }
  return out as SpriteFields;
}

export function newStyle(h: StyleHolder, name: string, art: SpriteFields = {}): RandomStyle {
  const id = uniqueId((h.randomStyles ?? []).map((x) => x.id), name);
  const st: RandomStyle = { id, name, weight: 1, ...artFields(art) };
  (h.randomStyles ??= []).push(st);
  return st;
}

/** "Make this a random style": the look's art becomes a style of the main
 *  art (its own styles come along), and the look is removed. Asks first —
 *  copies that showed it by placement now show it by chance. */
export function lookToStyle(ctx: LooksCtx, look: Look): void {
  const s = ctx.subject;
  if (!confirm(`Make “${look.name}” a random style?\n\nIts art is kept. Instead of showing where its squares fit, it will be mixed in by chance everywhere the main art shows (you set how often). Each copy keeps its style when it moves.`)) return;
  const st = newStyle(s.def, look.name, look);
  for (const sub of look.randomStyles ?? []) newStyle(s.def, sub.name, sub).weight = sub.weight;
  s.def.looks = ownLooks(s).filter((l) => l.id !== look.id);
  // An object/item with no looks left keeps no empty list (tiles with built-ins do).
  if (!s.def.looks.length && !builtinLooks(s.def as { style?: string }).length) delete s.def.looks;
  void ctx.save(s.file, listOf(ctx.content, s)).then(() => {
    ctx.selectStyle?.(MAIN, st.id);
  });
}

/** The row under the strip. Hidden for the second state (it has no styles). */
export function stylesRow(ctx: LooksCtx): HTMLElement | null {
  const { subject: s, content: c, selected } = ctx;
  const h = styleHolder(s, selected);
  if (!h || !ctx.selectStyle) return null;
  const list = h.randomStyles ?? [];
  const cur = list.find((x) => x.id === ctx.style)?.id ?? "";
  const save = (structural = true) => ctx.save(s.file, listOf(c, s)).then(() => { if (structural) ctx.changed(); });
  const own = () => styleHolder(s, selected, true)!;
  const ownName = selected === MAIN ? (s.kind === "item" ? "Main (placed)" : "Main") : (h as Look).name;
  const row = el("div", { className: "lk-root lk-card", style: "padding:10px 12px" });
  const head = el("div", { className: "lk-row", style: "margin:0" }, el("b", {}, "Random styles"),
    el("span", { className: "lk-hint" }, list.length
      ? `mixed in by chance wherever “${ownName}” shows · each copy keeps its style`
      : `none yet · add one to mix other art in by chance wherever “${ownName}” shows`));
  row.append(head);

  const add = () => {
    if (list.length >= MAX_STYLES) return;
    const st = newStyle(own(), `Style ${list.length + 1}`);
    void ctx.save(s.file, listOf(c, s)).then(() => ctx.selectStyle!(selected, st.id));
  };
  if (!list.length) {
    head.append(el("button", { className: "lk-btn", onclick: add }, "+ Add a random style"));
    return row;
  }

  // Chips: the look's own art first, then each style.
  const shares = styleShares(h);
  const counts = styleCounts(c, s, selected);
  const chips = el("div", { className: "lk-row" });
  const chip = (id: string, name: string, i: number, art: ArtAsset, live: boolean) => {
    const cv = el("canvas", { width: 28, height: 28 }) as HTMLCanvasElement;
    const paint = () => { const g = cv.getContext("2d")!; g.clearRect(0, 0, 28, 28); art.drawCurrent(g, 2, 2, 24); };
    (cv as unknown as { ppDraw: () => void }).ppDraw = paint;
    paint();
    const n = counts.get(id) ?? 0;
    return el("button", {
      className: `lk-btn ${cur === id ? "on" : ""}`, style: "display:inline-flex;gap:6px;align-items:center;padding:4px 8px",
      title: live ? "" : "No art yet, so it never shows", onclick: () => ctx.selectStyle!(selected, id),
    }, el("span", { style: `width:8px;height:8px;border-radius:2px;background:${SEG[i % SEG.length]}` }), cv,
      el("span", {}, name), el("small", { className: "lk-hint" }, live ? `${pct(shares[i])}${s.kind !== "item" ? ` · ${n}` : ""}` : "no art"));
  };
  const parent = lookAsset(ctx.asset, s, selected, c, ctx.save);
  chips.append(chip("", ownName, 0, parent, true));
  list.forEach((st, i) => chips.append(chip(st.id, st.name, i + 1, styleAsset(ctx.asset, s, selected, st.id, c, ctx.save), lookHasArt(st))));
  if (list.length < MAX_STYLES) chips.append(el("button", { className: "lk-btn quiet", onclick: add }, "+ Add a random style"));
  row.append(chips);

  // The share bar: what fraction of copies each slot gets.
  const bar = el("div", { style: "display:flex;height:10px;border-radius:5px;overflow:hidden;max-width:520px;background:#100d1c", title: "Share of copies" });
  shares.forEach((x, i) => { if (x > 0) bar.append(el("span", { style: `flex:${x};background:${SEG[i % SEG.length]};${(i === 0 ? cur === "" : list[i - 1]?.id === cur) ? "" : "opacity:.55"}` })); });
  row.append(bar);

  // The selected slot's controls.
  const sel = list.find((x) => x.id === cur);
  const weight = sel ? (typeof sel.weight === "number" ? sel.weight : 1) : (typeof h.mainWeight === "number" ? h.mainWeight : 1);
  const slider = el("input", { type: "range", min: "0", max: "10", step: "0.5", value: String(weight), style: "width:180px", "aria-label": "How often" }) as HTMLInputElement;
  const share = el("span", { className: "lk-hint" }, `${pct(shares[sel ? list.indexOf(sel) + 1 : 0])} of copies`);
  slider.oninput = () => {
    const w = Number(slider.value);
    const t = own();
    if (sel) { const x = t.randomStyles?.find((y) => y.id === sel.id); if (x) x.weight = w; }
    else if (w === 1) delete t.mainWeight; else t.mainWeight = w;
    const sh = styleShares(t);
    share.textContent = `${pct(sh[sel ? list.indexOf(sel) + 1 : 0])} of copies`;
  };
  slider.onchange = () => void save();
  const controls = el("div", { className: "lk-row" }, el("span", { className: "lk-hint" }, "How often"), slider, share);
  if (sel) {
    const name = el("input", { className: "lk-in", value: sel.name, "aria-label": "Style name", title: "An Aseprite tag with this name fills this style", style: "width:150px" }) as HTMLInputElement;
    name.onchange = () => { const x = own().randomStyles?.find((y) => y.id === sel.id); if (x) { x.name = name.value.trim() || x.name; void save(); } };
    controls.prepend(name);
    controls.append(el("button", {
      className: "lk-btn quiet", onclick: () => {
        if (lookHasArt(sel) && !confirm(`Delete the random style “${sel.name}” and its art?`)) return;
        const t = own();
        t.randomStyles = (t.randomStyles ?? []).filter((y) => y.id !== sel.id);
        if (!t.randomStyles.length) { delete t.randomStyles; delete t.mainWeight; }
        void ctx.save(s.file, listOf(c, s)).then(() => ctx.selectStyle!(selected, ""));
      },
    }, "Delete style"));
  }
  controls.append(el("button", {
    className: "lk-btn", title: "Deal the styles out again — same shares, different copies",
    onclick: () => { s.def.styleSeed = ((s.def.styleSeed ?? 0) + 1) % 1000; void save(); },
  }, "⟳ Shuffle"));
  row.append(controls);

  // Out-of-step animation, when anything here animates.
  const animated = [h, ...list].some((x) => loopMs(x) > 0);
  if (animated || s.def.staggerFrames) {
    const box = el("input", { type: "checkbox" }) as HTMLInputElement;
    box.checked = !!s.def.staggerFrames;
    box.onchange = () => { if (box.checked) s.def.staggerFrames = true; else delete s.def.staggerFrames; void save(false); };
    row.append(el("label", { className: "lk-row lk-hint" }, box, "Animate each copy out of step (each starts at its own point in the loop)"));
  }
  if (sel && !lookHasArt(sel)) row.append(el("div", { className: "lk-note info" }, "No art yet, so this style never shows. Drop art below to fill it."));
  else if (s.kind !== "item" && counts.size) {
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    row.append(el("div", { className: "lk-hint" }, `In your levels at level start: ${total} ${s.kind === "tile" ? "cells" : "copies"} — ` +
      [["", ownName] as const, ...list.map((x) => [x.id, x.name] as const)].map(([id, nm]) => `${nm} ${counts.get(id) ?? 0}`).join(" · ")));
  }
  return row;
}
