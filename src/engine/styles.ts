// Random styles (2026-12-16, Miranda): position-agnostic variety for tiles,
// objects and placed items. Each placed copy gets one of the holder's art
// slots — its own art ("main") or one of `randomStyles` — by WEIGHTED
// RENDEZVOUS HASHING on a cosmetic key: every slot scores -ln(u)/weight with
// u = hash(key, slot id, seed), lowest wins. So the pick is the same every
// frame, every visit and every replay, shares converge to the weights, and
// adding a style only takes copies for itself (no other copy changes) —
// removing one only hands its own copies back. PURE and draw-only: nothing in
// the simulation reads a style.
import type { RandomStyle, SpriteFields } from "../data/types";
import { lookHasArt } from "./looks";

export interface StyleHolder extends SpriteFields {
  randomStyles?: RandomStyle[];
  mainWeight?: number;
}

export interface PatternSpan { spanX: number; spanY: number; offsetX: number; offsetY: number }

export const MAX_STYLES = 12;
const MAIN_SALT = 0x6d61696e; // the main slot's identity in the hash

function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** FNV-1a — a style's id is its identity in the hash, never its index, so
 *  reordering or deleting styles can't reshuffle the others. */
export function strHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** (0, 1] — the same answer for the same inputs, always. */
export function hash01(a: number, b: number, c: number): number {
  const h = mix((a | 0) ^ Math.imul(b | 0, 0x9e3779b1) ^ Math.imul(c | 0, 0x85ebca6b));
  return (h + 1) / 4294967297;
}

/** The key of a cell at world tile (tx, ty). */
export function cellKey(tx: number, ty: number): number {
  return mix(Math.imul(tx, 73856093) ^ Math.imul(ty, 19349663) ^ 0x2545f491);
}

/** A tile's key: a pattern tile keys by its BLOCK, so a whole pattern repeat
 *  shares one style (a style slice never lands mid-design). */
export function tileStyleKey(tx: number, ty: number, p?: PatternSpan | null): number {
  if (!p || (p.spanX === 1 && p.spanY === 1)) return cellKey(tx, ty);
  return cellKey(Math.floor((tx - p.offsetX) / p.spanX), Math.floor((ty - p.offsetY) / p.spanY)) ^ 0x5bd1e995;
}

const weightOf = (w: unknown, dflt: number): number => {
  const n = typeof w === "number" ? w : dflt;
  return Number.isFinite(n) && n > 0 ? n : 0;
};
export const mainWeightOf = (h: StyleHolder): number => weightOf(h.mainWeight, 1);
export const styleWeightOf = (s: RandomStyle): number => weightOf(s.weight, 1);

/** Styles that can be picked: art, a weight above 0. */
export function liveStyles(h: StyleHolder): RandomStyle[] {
  return (h.randomStyles ?? []).filter((s) => s && lookHasArt(s) && styleWeightOf(s) > 0);
}

/** Which slot a copy gets: null = the holder's own art, else the style. */
export function pickStyle(h: StyleHolder, key: number, seed = 0): RandomStyle | null {
  const list = h.randomStyles;
  if (!list || !list.length) return null;
  let best: RandomStyle | null = null;
  const mw = mainWeightOf(h);
  let bestS = mw > 0 ? -Math.log(hash01(key, MAIN_SALT, seed)) / mw : Infinity;
  for (const s of list) {
    if (!s || !lookHasArt(s)) continue; // a style without art falls through
    const w = styleWeightOf(s);
    if (w <= 0) continue;
    const sc = -Math.log(hash01(key, strHash(s.id), seed)) / w;
    if (sc < bestS) { bestS = sc; best = s; }
  }
  return best;
}

/** Each slot's expected share (0..1) — what the share bar shows. Main first,
 *  then the holder's styles in order (0 for one that can't show). */
export function styleShares(h: StyleHolder): number[] {
  const live = new Set(liveStyles(h));
  const ws = [mainWeightOf(h), ...(h.randomStyles ?? []).map((s) => (live.has(s) ? styleWeightOf(s) : 0))];
  const total = ws.reduce((a, b) => a + b, 0);
  return ws.map((w) => (total > 0 ? w / total : 0));
}

/** Loop length of animated art in ms (0 for a still). */
export function loopMs(s: SpriteFields): number {
  const n = s.spriteFrames?.length ?? 0;
  if (n < 2) return 0;
  const d = s.spriteDurations;
  if (d && d.length === n) return d.reduce((a, b) => a + (b > 0 ? b : 0), 0);
  return (n / (s.spriteFps || 6)) * 1000;
}

/** Per-copy animation offset (`staggerFrames`): where in its loop this copy
 *  starts, so a row of balloons doesn't bob in lockstep. */
export function staggerMs(s: SpriteFields, key: number): number {
  const len = loopMs(s);
  return len > 0 ? Math.floor(hash01(key, 0x5157a6e1, 7) * len) : 0;
}
