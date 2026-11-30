// Placement looks (2026-11-30): a tile, object or placed item can carry extra
// LOOKS — art shown instead of the main art when what's around it (and, for an
// object, its state) fits. The first look that fits wins, like rules.json; a
// look without art falls through to the next. PURE and draw-only: nothing in
// the simulation reads a look, so republished art can't change a replay.
//
// Built-in looks are what drawMap/drawTile used to hardcode — deep water and
// lava, goo on a ceiling or wall. A def with no `looks` key gets them derived
// from its style (the enemyAttachments pattern: art fields are never
// backfilled, so "absent" has to mean "as it always was"); a `looks` array is
// taken exactly as written. tests/looks.test.ts pins parity with the old code
// on every cell of every shipped room.
import type { Look, LookSide, LookSquare, LookWhen, SpriteFields, TileDef } from "../data/types";

export const MAX_LOOKS = 8;
const TILE = 16;

export interface LookMap {
  width: number; height: number;
  at(tx: number, ty: number): TileDef | null;
}
type SelfRef = { id: string; style?: string };

/** Grid order, left to right, top to bottom, centre skipped. */
export const LOOK_SIDES: LookSide[] = ["upLeft", "up", "upRight", "left", "right", "downLeft", "down", "downRight"];
export const SIDE_OFFSET: Record<LookSide, [number, number]> = {
  up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
  upLeft: [-1, -1], upRight: [1, -1], downLeft: [-1, 1], downRight: [1, 1],
};

const FLUID_STYLES = new Set(["water", "lava"]);

/** The looks the game has always drawn for these styles. */
const BUILTIN: Record<string, Look[]> = {
  water: [{ id: "deep", name: "Deep water", builtin: "deep", throughGrates: true, when: { up: { is: ["self", "solid"] } } }],
  lava: [{ id: "deep", name: "Deep lava", builtin: "deep", throughGrates: true, when: { up: { is: ["self", "solid"] } } }],
  goo: [
    { id: "ceiling", name: "On the ceiling", builtin: "ceiling", when: { up: { is: ["solid"] }, down: { is: ["notSolid"] } } },
    { id: "wall_left", name: "On a left wall", builtin: "wallLeft", when: { left: { is: ["solid"] }, down: { is: ["notSolid"] } } },
    { id: "wall_right", name: "On a right wall", builtin: "wallRight", when: { right: { is: ["solid"] }, down: { is: ["notSolid"] } } },
  ],
};
const NONE: Look[] = [];

export function builtinLooks(def: { style?: string }): Look[] {
  return (def.style && BUILTIN[def.style]) || NONE;
}

export function looksOf(def: { style?: string; looks?: Look[] }): Look[] {
  return def.looks ?? builtinLooks(def);
}

export const lookHasArt = (s: SpriteFields): boolean => !!s.sprite || !!s.spriteFrames?.length;

function isSelf(t: TileDef | null, self?: SelfRef): boolean {
  if (!t || !self) return false;
  // Two fluids of one style are one body (what the deep check always did).
  return t.id === self.id || (!!self.style && FLUID_STYLES.has(self.style) && t.style === self.style);
}

/** Does one neighbouring tile satisfy a square? `self` is the tile the look
 *  belongs to (undefined for objects: "this tile" never matches there). */
export function squareAccepts(sq: LookSquare, t: TileDef | null, self?: SelfRef): boolean {
  if (t && sq.tiles?.includes(t.id)) return true;
  for (const k of sq.is ?? []) {
    if (k === "self" ? isSelf(t, self)
      : k === "notSelf" ? !isSelf(t, self)
      : k === "empty" ? !t
      : k === "solid" ? !!t?.solid
      : k === "notSolid" ? !t?.solid
      : k === "fluid" ? !!t && (!!t.fluid || t.style === "water")
      : false) return true;
  }
  return false;
}

/** The tile in a direction; a grate counts as whatever is past it if asked.
 *  Off the map reads as empty. */
function peek(map: LookMap, tx: number, ty: number, dx: number, dy: number, through: boolean): TileDef | null {
  let x = tx + dx, y = ty + dy;
  let t = map.at(x, y);
  while (through && t?.style === "platform") { x += dx; y += dy; t = map.at(x, y); }
  return t;
}

/** A footprint in cells, inclusive. A tile is a 1×1 footprint. */
export interface Footprint { x0: number; y0: number; x1: number; y1: number; }

export function footprintOf(r: { x: number; y: number; w: number; h: number }): Footprint {
  // An edge exactly on a cell boundary mustn't claim the next cell.
  return {
    x0: Math.floor((r.x + 0.5) / TILE), y0: Math.floor((r.y + 0.5) / TILE),
    x1: Math.floor((r.x + r.w - 0.5) / TILE), y1: Math.floor((r.y + r.h - 0.5) / TILE),
  };
}

/** Every edge cell in a direction must fit; a corner is its one diagonal cell. */
function sideFits(map: LookMap, f: Footprint, side: LookSide, sq: LookSquare, through: boolean, self?: SelfRef): boolean {
  const [dx, dy] = SIDE_OFFSET[side];
  const xa = dx > 0 ? f.x1 : f.x0, xb = dx < 0 ? f.x0 : f.x1;
  const ya = dy > 0 ? f.y1 : f.y0, yb = dy < 0 ? f.y0 : f.y1;
  for (let x = xa; x <= xb; x++) {
    for (let y = ya; y <= yb; y++) {
      if (!squareAccepts(sq, peek(map, x, y, dx, dy, through), self)) return false;
    }
  }
  return true;
}

/** State a look applies to: unset = the main state (see LookWhen.state). */
export const lookState = (when: LookWhen): "main" | "alt" => when.state ?? "main";

export function lookFits(l: Look, map: LookMap, f: Footprint, self?: SelfRef, state: "main" | "alt" = "main"): boolean {
  if (l.off || lookState(l.when) !== state) return false;
  for (const side of LOOK_SIDES) {
    const sq = l.when[side];
    if (sq && !sideFits(map, f, side, sq, !!l.throughGrates, self)) return false;
  }
  return true;
}

export interface TileLook {
  /** Art to draw instead of the main art. */
  art?: Look;
  /** Which built-in drawing variant applies when nothing has custom art. */
  builtin?: string;
}
const PLAIN: TileLook = {};

/**
 * The look one tile cell gets. The first fitting look WITH ART is drawn; a
 * look without art falls through. When nothing (main art included) has art,
 * the first fitting built-in picks the game's own drawing variant.
 */
export function tileLook(def: TileDef, map: LookMap, tx: number, ty: number): TileLook {
  const looks = looksOf(def);
  if (!looks.length) return PLAIN;
  const f = { x0: tx, y0: ty, x1: tx, y1: ty };
  let builtin: string | undefined;
  for (const l of looks) {
    if (!lookFits(l, map, f, def)) continue;
    builtin ??= l.builtin;
    if (lookHasArt(l)) return { art: l, builtin };
  }
  return builtin ? { builtin } : PLAIN;
}

/** The look (with art) an object or placed item gets, if any. */
export function objectLook(
  looks: Look[] | undefined, map: LookMap, rect: { x: number; y: number; w: number; h: number }, state: "main" | "alt" = "main"
): Look | null {
  if (!looks?.length) return null;
  const f = footprintOf(rect);
  for (const l of looks) if (!l.builtin && lookHasArt(l) && lookFits(l, map, f, undefined, state)) return l;
  return null;
}

/** Index of the look a cell/object is REALLY drawn with (art included in the
 *  decision), -1 = the main art — what the preview tints and counts. With
 *  `ignoreArt`, the first whose conditions fit ("where it would show"). */
export function shownLook(
  looks: Look[], map: LookMap, f: Footprint, self?: SelfRef, state: "main" | "alt" = "main", ignoreArt?: Look
): number {
  return looks.findIndex((l) => l.builtin !== "alt" && (l === ignoreArt || lookHasArt(l)) && lookFits(l, map, f, self, state));
}

// ---- Panel checks ----

/**
 * An earlier look that fits everywhere `i` does, so `i` can never show.
 * Compared square by square over every real tile plus empty — exact, except
 * that a pair differing in "look through grates" is never claimed (the two
 * see different tiles). A look with no art shadows nothing: it falls through.
 */
export function shadowedBy(looks: Look[], i: number, tiles: TileDef[], self?: SelfRef): Look | null {
  const b = looks[i];
  const universe: (TileDef | null)[] = [null, ...tiles];
  for (let j = 0; j < i; j++) {
    const a = looks[j];
    if (a.off || a.builtin === "alt" || !lookHasArt(a) || lookState(a.when) !== lookState(b.when)) continue;
    const limited = LOOK_SIDES.filter((s) => a.when[s]);
    if (limited.length && !!a.throughGrates !== !!b.throughGrates) continue;
    const covers = limited.every((s) => {
      const bs = b.when[s];
      return universe.every((t) => (bs ? !squareAccepts(bs, t, self) : false) || squareAccepts(a.when[s]!, t, self));
    });
    if (covers) return a;
  }
  return null;
}

export const KIND_WORDS: Record<string, string> = {
  self: "this same tile", notSelf: "anything but this tile", empty: "empty",
  solid: "solid", notSolid: "not solid", fluid: "any fluid",
};
export const SIDE_WORDS: Record<LookSide, string> = {
  up: "above", down: "below", left: "to the left", right: "to the right",
  upLeft: "up-left", upRight: "up-right", downLeft: "down-left", downRight: "down-right",
};

export function squareWords(sq: LookSquare, tiles: TileDef[]): string {
  return [
    ...(sq.is ?? []).map((k) => KIND_WORDS[k] ?? k),
    ...(sq.tiles ?? []).map((id) => tiles.find((t) => t.id === id)?.name ?? `${id} (missing tile)`),
  ].join(" or ");
}

/** A look's conditions in one plain sentence. */
export function lookSentence(l: Look, tiles: TileDef[], stateName?: string): string {
  const parts = LOOK_SIDES.filter((s) => l.when[s]).map((s) => `${SIDE_WORDS[s]} is ${squareWords(l.when[s]!, tiles)}`);
  if (!parts.length) return `Shows ${stateName ? `whenever it's “${stateName}”` : "everywhere"} — no squares are set yet.`;
  if (stateName) parts.unshift(`it's “${stateName}”`);
  return `Shows when ${parts.join(", and ")}${l.throughGrates ? " (looking through grates)" : ""}.`;
}
