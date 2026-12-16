// Looks on the asset page (2026-11-30, Casey + Miranda; Sean: not its own
// window — the page stays focused on the one item and all its variants).
//
//   looksStrip()  — the tabs above the art editor: Main, the second look
//                   (open/unlit…), built-in looks, the artist's own, + Add.
//   lookAsset()   — one look as an ArtAsset, so EVERY existing art tool on the
//                   page (drop zone, frames, pixel/shape editors, speed,
//                   Aseprite) edits whichever look is selected, unchanged.
//   whenCard()    — when the selected look shows: 3×3, plain sentence, checks,
//                   and a preview that is the real game on a real room.
//
// Nothing an artist already made is moved: main art stays in the def's own
// sprite fields and a still second look stays in `spriteAlt`. Looks are only
// ever added beside them (the def's `looks` list).
import type { Content, EntityTypeDef, ItemDef, Look, LookSide, LookSquare, RoomDef, RoomEntity, SpriteFields, TileDef } from "../data/types";
import { el } from "../editor/forms";
import {
  builtinLooks, footprintOf, KIND_WORDS, LOOK_SIDES, lookFits, lookHasArt, looksOf, lookSentence, lookState,
  MAX_LOOKS, shadowedBy, shownLook, SIDE_OFFSET, SIDE_WORDS, squareAccepts, squareWords, type Footprint,
} from "../engine/looks";
import { currentFrame, drawBackdrop, drawMap, drawTile, getImage } from "../engine/renderer";
import { TILE, TileMap } from "../engine/tilemap";
import { entityAlt, RoomRuntime, type EntityInstance } from "../game/room";
import { emptyRoomMutations } from "../game/state";
import type { Game } from "../game/game";
import { applySpriteArt, contentBounds, spriteArt, type ArtAsset } from "./assets";
import { levelOrder } from "./levels";
import { StageRunner } from "./stage";
import { lookToStyle } from "./randomstyles";

export const MAIN = "__main", ALT = "__alt";

export type LookSubject =
  | { kind: "tile"; def: TileDef; file: "tiles.json" }
  | { kind: "object"; def: EntityTypeDef; file: "entities.json" }
  | { kind: "item"; def: ItemDef; file: "items.json" };

export function lookSubject(c: Content, key: string): LookSubject | null {
  const [kind, id] = key.split(":");
  if (kind === "tile") { const def = c.tiles.find((t) => t.id === id); return def ? { kind, def, file: "tiles.json" } : null; }
  if (kind === "entity") { const def = c.entityTypes.find((t) => t.id === id); return def ? { kind: "object", def, file: "entities.json" } : null; }
  if (kind === "item") { const def = c.items.find((t) => t.id === id); return def?.placeType ? { kind, def, file: "items.json" } : null; }
  return null;
}

export const subjectKey = (s: LookSubject) => `${s.kind}:${s.def.id}`;
export const listOf = (c: Content, s: LookSubject) => (s.kind === "tile" ? c.tiles : s.kind === "object" ? c.entityTypes : c.items);
const selfOf = (s: LookSubject) => (s.kind === "tile" ? s.def : undefined);

/** The looks the strip shows (the animated second look is its own tab). */
export const listedLooks = (s: LookSubject): Look[] =>
  looksOf(s.def as { style?: string; looks?: Look[] }).filter((l) => l.builtin !== "alt");

/** The def's OWN list, created from the built-ins on the first edit — the
 *  shared built-in constants are never mutated. */
export function ownLooks(s: LookSubject): Look[] {
  return (s.def.looks ??= JSON.parse(JSON.stringify(builtinLooks(s.def as { style?: string }))) as Look[]);
}

/** An edit that empties an object/item's list leaves no trace; a tile with
 *  built-ins keeps its (empty) list — there, absent means "the built-ins". */
function tidy(s: LookSubject): void {
  if (s.def.looks?.length === 0 && builtinLooks(s.def as { style?: string }).length === 0) delete s.def.looks;
}

/** How much of this asset is drawn, for the gallery ("2 of 3 looks drawn"). */
export function looksDrawn(a: ArtAsset, s: LookSubject): { drawn: number; total: number } {
  const looks = listedLooks(s).filter((l) => !l.off);
  const main = a.read();
  return {
    total: 1 + (a.altLabel ? 1 : 0) + looks.length,
    drawn: (main.frames.length ? 1 : 0) + (a.altLabel && main.alt ? 1 : 0) + looks.filter(lookHasArt).length,
  };
}

// ================= A look as an ArtAsset =================

type Save = (file: string, data: unknown) => Promise<void>;

export function lookAsset(base: ArtAsset, s: LookSubject, id: string, c: Content, save: Save): ArtAsset {
  if (id === MAIN) return base;
  if (id === ALT) return altAsset(base, s);
  return slotAsset(base, s, id, () => listedLooks(s).find((l) => l.id === id), () => ownLooks(s).find((l) => l.id === id), () => save(s.file, listOf(c, s)), base);
}

/** Any art slot of the asset other than its main art and second look — a
 *  look, or a random style (randomstyles.ts) — as an ArtAsset. `read` may
 *  return a shared built-in; `own` the def's own copy to write into.
 *  `fallback` draws when the slot has no art yet. */
export function slotAsset(
  base: ArtAsset, s: LookSubject, keyPart: string,
  read: () => (SpriteFields & { name?: string; builtin?: string }) | undefined,
  own: () => SpriteFields | undefined,
  commit: () => Promise<void>,
  fallback: ArtAsset,
): ArtAsset {
  const name = read()?.name ?? keyPart;
  const host = s.kind === "tile" ? s.def : null;
  const natural = s.kind === "object" ? base.natural : undefined;
  const drawLook = (ctx: CanvasRenderingContext2D, x: number, y: number, cell: number): boolean => {
    const l = read();
    const uri = l && currentFrame(l);
    const img = uri ? getImage(uri) : null;
    if (!img) return false;
    ctx.imageSmoothingEnabled = false;
    const k = Math.min(cell / img.naturalWidth, cell / img.naturalHeight);
    ctx.drawImage(img, x + (cell - img.naturalWidth * k) / 2, y + (cell - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
    return true;
  };
  return {
    ...base,
    key: `${base.key}#${keyPart}`,
    label: `${base.label} — ${name}`,
    lookLabel: name,
    altLabel: undefined,
    drawAlt: undefined,
    read: () => { const l = read(); return l ? spriteArt(l) : { frames: [], fps: 6 }; },
    write: async (art) => {
      const l = own();
      if (!l) return;
      applySpriteArt(l, art, false);
      if (s.kind === "object") {
        const b = art.frames.length ? await contentBounds(art.frames) : undefined;
        if (b) l.spriteBounds = b; else delete l.spriteBounds;
      }
      await commit();
    },
    clear: async () => {
      const l = own();
      if (!l) return;
      applySpriteArt(l, { frames: [], fps: 6 }, false);
      delete l.spriteBounds;
      await commit();
    },
    natural: natural ? {
      // One art scale per object: every look is drawn at the main art's.
      ...natural,
      bounds: () => read()?.spriteBounds,
      refreshBounds: async () => {
        const l = own();
        if (!l) return;
        const b = await contentBounds(l.spriteFrames?.length ? l.spriteFrames : l.sprite ? [l.sprite] : []);
        if (b) l.spriteBounds = b;
        await commit();
      },
    } : undefined,
    pattern: base.pattern && host ? {
      ...base.pattern,
      drawWorld: (ctx, x, y, tilePx, cols, rows, tx0 = 0, ty0 = 0) => {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(tilePx / TILE, tilePx / TILE);
        ctx.translate(-tx0 * TILE, -ty0 * TILE);
        for (let r = 0; r < rows; r++) for (let col = 0; col < cols; col++) {
          drawTile(ctx, host, (tx0 + col) * TILE, (ty0 + r) * TILE, performance.now() / 1000, false, undefined, read());
        }
        ctx.restore();
      },
    } : undefined,
    drawCurrent: (ctx, x, y, cell) => {
      if (drawLook(ctx, x, y, cell)) return;
      const l = read();
      const bare = host && !lookHasArt(host);
      if (host && bare && l?.builtin) { // the game's own drawing of this look
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(cell / TILE, cell / TILE);
        const b = l.builtin;
        drawTile(ctx, host, 0, 0, performance.now() / 1000, b === "deep", host.style === "goo"
          ? { left: b === "wallLeft", right: b === "wallRight", top: b === "ceiling", bottom: false } : undefined);
        ctx.restore();
        return;
      }
      fallback.drawCurrent(ctx, x, y, cell);
    },
  };
}

/** The second state (open, unlit…). A still stays in `spriteAlt`, exactly
 *  where it always was; an animation keeps its first frame there too (so an
 *  old cached game still shows the right state) and adds its frames beside. */
function altAsset(base: ArtAsset, s: LookSubject): ArtAsset {
  const anim = () => s.def.looks?.find((l) => l.builtin === "alt");
  const dropAnim = () => {
    if (s.def.looks) s.def.looks = s.def.looks.filter((l) => l.builtin !== "alt");
    tidy(s);
  };
  return {
    ...base,
    key: `${base.key}#alt`,
    label: `${base.label} — ${base.altLabel}`,
    lookLabel: base.altLabel,
    altLabel: undefined,
    natural: undefined,
    read: () => {
      const l = anim();
      if (l && lookHasArt(l)) return spriteArt(l);
      const m = base.read();
      return { frames: m.alt ? [m.alt] : [], fps: 6, source: m.altSource };
    },
    write: async (art) => {
      dropAnim();
      if (art.frames.length > 1) {
        const l: Look = { id: "alt", name: base.altLabel ?? "Second look", builtin: "alt", when: { state: "alt" } };
        applySpriteArt(l, art, false);
        (s.def.looks ??= []).push(l);
      }
      await base.write({ ...base.read(), alt: art.frames[0], altSource: art.frames[0] ? art.source : undefined });
    },
    clear: async () => {
      dropAnim();
      await base.write({ ...base.read(), alt: undefined, altSource: undefined });
    },
    drawCurrent: (ctx, x, y, cell) => (base.drawAlt ?? base.drawCurrent)(ctx, x, y, cell),
    drawAlt: undefined,
  };
}

// ================= Where a look shows =================

export interface Spot { roomId: string; name: string; counts: Map<string, number>; cells: { look: string; tx: number; ty: number; y0: number }[]; }

let spotCache: { key: string; spots: Spot[] } | null = null;

/** Every copy of the subject in every level, and the look each one gets at
 *  level start (the real resolver). `would` = the look whose conditions are
 *  tested as if it already had art, so an empty look still shows where it'd land. */
export function spotsOf(c: Content, s: LookSubject, would: string): Spot[] {
  const key = `${subjectKey(s)}|${would}|${JSON.stringify(listedLooks(s).map((l) => [l.id, l.off, l.when, l.throughGrates, lookHasArt(l)]))}`;
  if (spotCache?.key === key) return spotCache.spots;
  const looks = listedLooks(s);
  const target = looks.find((l) => l.id === would);
  const out: Spot[] = [];
  for (const { id, name } of levelOrder(c)) {
    const room = c.rooms[id];
    const spot: Spot = { roomId: id, name, counts: new Map(), cells: [] };
    const add = (map: TileMap, f: Footprint, state: "main" | "alt") => {
      const i = shownLook(looks, map, f, selfOf(s), state, target);
      const look = i >= 0 ? looks[i].id : state === "alt" ? ALT : MAIN;
      spot.counts.set(look, (spot.counts.get(look) ?? 0) + 1);
      spot.cells.push({ look, tx: f.x0, ty: f.y1, y0: f.y0 });
    };
    if (s.kind === "tile") {
      const map = new TileMap(room, c.tiles);
      for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
        if (map.at(x, y)?.id === s.def.id) add(map, { x0: x, y0: y, x1: x, y1: y }, "main");
      }
    } else if (s.kind === "object" && room.entities.some((e) => e.type === s.def.id)) {
      try {
        const rt = new RoomRuntime(room, c, emptyRoomMutations());
        for (const e of rt.entities) if (e.kind === s.def.id) add(rt.map, footprintOf(e), entityAlt(e) ? "alt" : "main");
      } catch { /* a half-edited room shouldn't break the art page */ }
    }
    if (spot.cells.length) out.push(spot);
  }
  spotCache = { key, spots: out };
  return out;
}
const total = (spots: Spot[], look: string) => spots.reduce((n, p) => n + (p.counts.get(look) ?? 0), 0);

// ================= Preview =================

let active: { key: string; runner: StageRunner } | null = null;
export function stopLooksPreview(): void {
  active?.runner.stop();
  active = null;
}

const TINTS = ["#ffd166", "#ff6fae", "#b78cff", "#7dff9e", "#ff8a4c", "#ffffff", "#e8ff6b", "#8fa8ff"];
const tintOf = (looks: Look[], id: string) => (id === MAIN ? null : id === ALT ? "#ffffff" : TINTS[Math.max(0, looks.findIndex((l) => l.id === id)) % TINTS.length]);

/** Outline every copy on screen with its look's colour, resolved from the
 *  LIVE game — as water moves or a door opens, the outlines follow. */
function tint(ctx: CanvasRenderingContext2D, game: Game, c: Content, s: LookSubject, selected: string): void {
  const frame = game.previewFrame;
  if (!frame) return;
  const looks = listedLooks(s);
  const target = looks.find((l) => l.id === selected);
  const k = (ctx.canvas.width / 640) * frame.zoom;
  const oy = (ctx.canvas.height - 360 * (ctx.canvas.width / 640)) / 2;
  ctx.save();
  ctx.setTransform(k, 0, 0, k, -Math.round(frame.x) * k, oy - Math.round(frame.y) * k);
  ctx.lineWidth = 1;
  const mark = (r: { x: number; y: number; w: number; h: number }, f: Footprint, state: "main" | "alt") => {
    const i = shownLook(looks, game.roomRt.map, f, selfOf(s), state, target);
    const id = i >= 0 ? looks[i].id : state === "alt" ? ALT : MAIN;
    const col = tintOf(looks, id);
    if (!col) return;
    ctx.globalAlpha = id === selected ? 1 : 0.5;
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(13,11,20,0.75)"; // reads over any art
    ctx.lineWidth = 2.4;
    ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.2;
    ctx.setLineDash(i >= 0 && !lookHasArt(looks[i]) ? [2, 2] : []);
    ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
  };
  const map = game.roomRt.map;
  if (s.kind === "tile") {
    const x0 = Math.max(0, Math.floor(frame.x / TILE)), y0 = Math.max(0, Math.floor(frame.y / TILE));
    const x1 = Math.min(map.width - 1, x0 + Math.ceil(640 / frame.zoom / TILE) + 1), y1 = Math.min(map.height - 1, y0 + Math.ceil(360 / frame.zoom / TILE) + 1);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (map.at(x, y)?.id === s.def.id) mark({ x: x * TILE, y: y * TILE, w: TILE, h: TILE }, { x0: x, y0: y, x1: x, y1: y }, "main");
    }
  } else if (s.kind === "object") {
    for (const e of game.roomRt.entities) if (e.kind === s.def.id) mark(e, footprintOf(e), entityAlt(e) ? "alt" : "main");
  }
  ctx.restore();
}

/** The smallest room that satisfies a look's squares, with the subject in it. */
function exampleRoom(c: Content, s: LookSubject, l: Look | null): { rt: RoomRuntime; f: Footprint; state: "main" | "alt" } | null {
  const W = 7, H = 7;
  const state = l ? lookState(l.when) : "main";
  const build = (cells: Map<string, string>): RoomRuntime => {
    const rows = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => cells.get(`${x},${y}`) ?? ".").join(""));
    const entities: RoomEntity[] = [{ type: "spawn", x: 0, y: 0 } as RoomEntity];
    if (s.kind === "object") entities.push({ type: s.def.id, x: 3, y: 3 } as unknown as RoomEntity);
    const rt = new RoomRuntime({ id: "__look", name: "", width: W, height: H, background: "#1b1726", tiles: rows, entities } as RoomDef, c, emptyRoomMutations());
    if (s.kind === "item") rt.placeItem(s.def.placeType!, 3 * TILE, 3 * TILE + 8);
    for (const e of rt.entities) if (e.kind === s.def.id && state === "alt") { e.open = true; e.lit = false; e.occupied = true; }
    return rt;
  };
  const rectOf = (rt: RoomRuntime): { x: number; y: number; w: number; h: number } | undefined =>
    s.kind === "tile" ? { x: 3 * TILE, y: 3 * TILE, w: TILE, h: TILE }
      : s.kind === "item" ? rt.placed[0] : rt.entities.find((e: EntityInstance) => e.kind === s.def.id);
  try {
    const cells = new Map<string, string>();
    if (s.kind === "tile") cells.set("3,3", s.def.char);
    const r = rectOf(build(cells));
    if (!r) return null;
    const f = footprintOf(r);
    for (const side of LOOK_SIDES) {
      const sq = l?.when[side];
      if (!sq) continue;
      const prefer = [c.tiles.find((t) => t.id === sq.tiles?.[0]), selfOf(s), c.tiles.find((t) => t.id === "wall"), c.tiles.find((t) => t.id === "water")];
      const pick = squareAccepts(sq, null, selfOf(s)) ? null
        : prefer.find((t) => t && squareAccepts(sq, t, selfOf(s))) ?? c.tiles.find((t) => squareAccepts(sq, t, selfOf(s)));
      const [dx, dy] = SIDE_OFFSET[side];
      const xs = dx < 0 ? [f.x0 - 1] : dx > 0 ? [f.x1 + 1] : span(f.x0, f.x1);
      const ys = dy < 0 ? [f.y0 - 1] : dy > 0 ? [f.y1 + 1] : span(f.y0, f.y1);
      for (const x of xs) for (const y of ys) cells.set(`${x},${y}`, pick?.char ?? ".");
    }
    return { rt: build(cells), f, state };
  } catch { return null; }
}
const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// ================= UI =================

export interface LooksCtx {
  asset: ArtAsset;
  subject: LookSubject;
  content: Content;
  selected: string;
  select(id: string): void;
  save: Save;
  changed(): void;
  /** The editor has no second-look slot of its own. */
  noAlt?: boolean;
  /** The selected random style of the selected look ("" = its own art). */
  style?: string;
  selectStyle?(look: string, style: string): void;
}

let styled = false;
function ensureStyles(): void {
  if (styled) return;
  styled = true;
  const st = document.createElement("style");
  st.textContent = `
.lk-root { color:#ece6f8; font:14px "Segoe UI", system-ui, sans-serif; }
.lk-strip { display:flex; gap:6px; flex-wrap:wrap; background:#1c1730; border:1px solid #322a4e; border-radius:12px; padding:8px; margin:0 0 12px; align-items:stretch; }
.lk-tab { display:flex; flex-direction:column; align-items:center; gap:3px; width:104px; background:#241d3c; border:1px solid #3a3160; border-radius:9px; padding:7px 5px; color:#ece6f8; cursor:pointer; font:12px/1.25 inherit; text-align:center; position:relative; }
.lk-wrap { position:relative; display:flex; }
.lk-x { position:absolute; top:2px; right:2px; width:24px; height:24px; padding:0; border:0; border-radius:7px; background:transparent; color:#9f96bd; font:13px/1 system-ui; cursor:pointer; }
.lk-x:hover, .lk-x:focus-visible { background:#ff5470; color:#14101f; }
.lk-tab:hover { border-color:#6a5f99; }
.lk-tab.on { border-color:#ffd166; background:#352c52; }
.lk-tab.off { opacity:.5; }
.lk-tab.drop { border-style:dashed; border-color:#ffd166; }
.lk-tab canvas { width:36px; height:36px; image-rendering:pixelated; border-radius:5px; background:repeating-conic-gradient(#221c38 0% 25%, #2a2342 0% 50%) 0 0 / 9px 9px; }
.lk-tab small { color:#9f96bd; font-size:11px; line-height:1.25; }
.lk-tab .lk-warn { color:#ffb3c5; }
.lk-tab .lk-ord { position:absolute; top:3px; left:7px; color:#9f96bd; font:600 10px monospace; }
.lk-add { display:flex; flex-direction:column; gap:5px; justify-content:center; }
.lk-btn { background:#2a2342; border:1px solid #4a4070; color:#ece6f8; padding:5px 10px; border-radius:8px; cursor:pointer; font:inherit; font-size:13px; }
.lk-btn:hover { background:#352c52; }
.lk-btn:disabled { opacity:.45; cursor:default; }
.lk-btn.quiet { background:none; border-color:transparent; color:#9f96bd; }
.lk-btn.on { background:#453a6e; border-color:#ffd166; }
.lk-btn.danger { background:#4a2432; border-color:#7a3e50; }
.lk-card { background:#1c1730; border:1px solid #322a4e; border-radius:12px; padding:14px; margin:0 0 14px; }
.lk-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin:6px 0; }
.lk-hint { color:#9f96bd; font-size:12px; }
.lk-in { background:#100d1c; color:#ece6f8; border:1px solid #3a3160; border-radius:8px; padding:6px 9px; font:inherit; }
.lk-cols { display:flex; gap:16px; flex-wrap:wrap; align-items:flex-start; }
.lk-cols > div { min-width:0; }
.lk-grid { display:grid; grid-template-columns:repeat(3, 84px); gap:4px; }
.lk-grid button { height:58px; border-radius:8px; border:1px solid #3a3160; background:#100d1c; color:#9f96bd; font:11px/1.25 inherit; cursor:pointer; padding:4px; overflow:hidden; }
.lk-grid button.set { border-color:#a5d5f0; background:#1d2a3a; color:#d7ecfa; }
.lk-grid button.open { outline:2px solid #ffd166; }
.lk-grid button.mid { background:#3a3016; border-color:#ffd166; color:#ffd166; cursor:default; font-weight:600; }
.lk-pop { background:#241d3c; border:1px solid #4a4070; border-radius:10px; padding:10px; margin-top:8px; max-width:520px; }
.lk-chips { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
.lk-chips label { display:inline-flex; gap:5px; align-items:center; background:#1c1730; border:1px solid #3a3160; border-radius:14px; padding:3px 10px; font-size:12px; cursor:pointer; }
.lk-say { background:#1d2a3a; border:1px solid #274a63; color:#d7ecfa; border-radius:8px; padding:8px 10px; margin:0 0 8px; max-width:460px; }
.lk-note { border-radius:8px; padding:7px 10px; font-size:13px; margin:6px 0; max-width:460px; }
.lk-note.ok { background:#183527; color:#c9f1db; } .lk-note.bad { background:#3a1d27; color:#ffd0dc; } .lk-note.info { background:#241d3c; color:#d8d0f2; }
.lk-prev canvas { border-radius:8px; background:#0d0b14; max-width:100%; display:block; image-rendering:pixelated; }
`;
  document.head.append(st);
}

export const uniqueId = (taken: string[], base: string) => {
  const b = base.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "look";
  if (b !== "alt" && !taken.includes(b)) return b;
  for (let i = 2; ; i++) if (!taken.includes(`${b}_${i}`)) return `${b}_${i}`;
};

/** Starting points read off the real data. */
function suggestions(c: Content, s: LookSubject): { label: string; name: string; when: Look["when"] }[] {
  const out: { label: string; name: string; when: Look["when"] }[] = [];
  if (s.kind === "tile") {
    const t = s.def;
    for (const f of c.tiles.filter((x) => x.fallSpawns === t.id)) {
      out.push({ label: `Under the ${f.name.toLowerCase()}`, name: `Under the ${f.name.toLowerCase()}`, when: { up: { tiles: [f.id] } } });
    }
    const pool = t.fallSpawns && c.tiles.find((x) => x.id === t.fallSpawns);
    if (pool) out.push({ label: `Where it meets ${pool.name.toLowerCase()}`, name: `Meets ${pool.name.toLowerCase()}`, when: { down: { tiles: [pool.id] } } });
    if (t.solid) out.push({ label: "Top edge", name: "Top edge", when: { up: { is: ["notSolid"] } } });
  } else {
    out.push({ label: "Against a wall (left)", name: "Against a left wall", when: { left: { is: ["solid"] } } });
    out.push({ label: "Under a ceiling", name: "Under a ceiling", when: { up: { is: ["solid"] } } });
  }
  const have = new Set(listedLooks(s).map((l) => JSON.stringify(l.when)));
  return out.filter((x) => !have.has(JSON.stringify(x.when)));
}

export function looksStrip(ctx: LooksCtx): HTMLElement {
  ensureStyles();
  const { asset: a, subject: s, content: c } = ctx;
  const looks = listedLooks(s);
  const strip = el("div", { className: "lk-root lk-strip", role: "tablist" });
  const base = a.read();
  const spots = spotsOf(c, s, ctx.selected);
  const unit = s.kind === "tile" ? "cell" : "copy";
  const plural = (n: number) => `${n} ${n === 1 ? unit : unit === "copy" ? "copies" : "cells"}`;
  const tab = (id: string, name: string, sub: (HTMLElement | string)[], opts: { ord?: string; off?: boolean; art?: ArtAsset } = {}) => {
    const cv = el("canvas", { width: 36, height: 36 }) as HTMLCanvasElement;
    const drawn = opts.art ?? a;
    const paint = () => { const g = cv.getContext("2d")!; g.clearRect(0, 0, 36, 36); drawn.drawCurrent(g, 2, 2, 32); };
    (cv as unknown as { ppDraw: () => void }).ppDraw = paint;
    paint();
    return el("button", { className: `lk-tab ${ctx.selected === id ? "on" : ""} ${opts.off ? "off" : ""}`, role: "tab", "aria-selected": String(ctx.selected === id), onclick: () => ctx.select(id) },
      opts.ord ? el("span", { className: "lk-ord" }, opts.ord) : "", cv, el("span", {}, name), el("small", {}, ...sub));
  };
  const n = (id: string) => (s.kind === "item" ? [] : [plural(total(spots, id))]);
  strip.append(tab(MAIN, s.kind === "item" ? "Main (icon)" : "Main", [base.frames.length ? "" : "built-in drawing ", s.kind === "item" ? "" : `everywhere else · ${plural(total(spots, MAIN))}`]));
  if (a.altLabel && !ctx.noAlt) strip.append(tab(ALT, a.altLabel, [base.alt ? "" : "built-in drawing"], { art: lookAsset(a, s, ALT, c, ctx.save) }));
  looks.forEach((l, i) => {
    const sh = shadowedBy(looks, i, c.tiles, selfOf(s));
    const sub: (HTMLElement | string)[] = [];
    if (l.off) sub.push("switched off");
    else if (sh) sub.push(el("span", { className: "lk-warn" }, "never shows"));
    else {
      if (!lookHasArt(l)) sub.push(l.builtin ? "built-in · " : "no art yet · ");
      // Only the selected look is counted as if it had art; others show what they really get.
      if (s.kind !== "item") sub.push(...(lookHasArt(l) || l.id === ctx.selected ? n(l.id) : [whereWould(c, s, l)]));
    }
    const t = tab(l.id, l.name, sub, { ord: String(i + 1), off: l.off, art: lookAsset(a, s, l.id, c, ctx.save) });
    t.draggable = true;
    t.title = "Drag to change the order — the first look that fits wins";
    t.addEventListener("dragstart", (e) => (e as DragEvent).dataTransfer?.setData("text/x-look", l.id));
    t.addEventListener("dragover", (e) => { if ([...((e as DragEvent).dataTransfer?.types ?? [])].includes("text/x-look")) { e.preventDefault(); t.classList.add("drop"); } });
    t.addEventListener("dragleave", () => t.classList.remove("drop"));
    t.addEventListener("drop", (e) => {
      const id = (e as DragEvent).dataTransfer?.getData("text/x-look");
      if (!id || id === l.id) return;
      e.preventDefault();
      move(ctx, id, l.id);
    });
    // Own looks can be removed right here (one stray click on a suggestion
    // adds one). The game's built-in looks can only be switched off.
    strip.append(l.builtin ? t : el("div", { className: "lk-wrap" }, t,
      el("button", { className: "lk-x", title: `Delete the look “${l.name}”`, "aria-label": `Delete the look “${l.name}”`, onclick: () => removeLook(ctx, l) }, "✕")));
  });
  if (looks.length < MAX_LOOKS) {
    const add = (name: string, when: Look["when"]) => {
      const own = ownLooks(s);
      const id = uniqueId(own.map((l) => l.id), name);
      const look: Look = { id, name, when: JSON.parse(JSON.stringify(when)) };
      // A new look goes first: it's the more specific one, and empty looks
      // fall through, so this never hides anything already drawn.
      own.unshift(look);
      void ctx.save(s.file, listOf(c, s)).then(() => ctx.select(id));
    };
    strip.append(el("div", { className: "lk-add" },
      el("button", { className: "lk-btn", title: "Different art for certain surroundings", onclick: () => add("New look", {}) }, "+ Add a look"),
      ...suggestions(c, s).slice(0, 3).map((x) => el("button", { className: "lk-btn quiet", style: "font-size:12px;padding:2px 8px", onclick: () => add(x.name, x.when) }, `✨ ${x.label}`))));
  }
  return strip;
}

/** "would show on N" for an undrawn look that isn't selected. */
function whereWould(c: Content, s: LookSubject, l: Look): string {
  const saved = spotCache;
  const n = total(spotsOf(c, s, l.id), l.id);
  spotCache = saved;
  return `${n} ${s.kind === "tile" ? (n === 1 ? "cell" : "cells") : n === 1 ? "copy" : "copies"}`;
}

/** Delete one of the artist's own looks — asks only if there's art to lose. */
function removeLook(ctx: LooksCtx, look: Look): void {
  const s = ctx.subject;
  if (lookHasArt(look) && !confirm(`Delete the look “${look.name}” and its art?\n\nTo keep the art, use “Switch off” instead.`)) return;
  s.def.looks = ownLooks(s).filter((l) => l.id !== look.id);
  tidy(s);
  void ctx.save(s.file, listOf(ctx.content, s)).then(() => ctx.select(ctx.selected === look.id ? MAIN : ctx.selected));
}

function move(ctx: LooksCtx, id: string, before: string): void {
  const own = ownLooks(ctx.subject);
  const from = own.findIndex((l) => l.id === id), to = own.findIndex((l) => l.id === before);
  if (from < 0 || to < 0) return;
  const [l] = own.splice(from, 1);
  own.splice(to, 0, l);
  void ctx.save(ctx.subject.file, listOf(ctx.content, ctx.subject)).then(ctx.changed);
}

const openSquare = new Map<string, LookSide | null>();
const previewPick = new Map<string, string>();
let outlines = true;

/** "When this look shows": the 3×3, the sentence, the checks, the preview. */
export function whenCard(ctx: LooksCtx): HTMLElement {
  ensureStyles();
  const { asset: a, subject: s, content: c, selected } = ctx;
  const card = el("div", { className: "lk-root lk-card" }, el("b", {}, "When this look shows"));
  const looks = listedLooks(s);
  const shown = looks.find((l) => l.id === selected);
  const save = () => ctx.save(s.file, listOf(c, s));
  const left = el("div", {}), right = el("div", { style: "flex:1 1 260px" });
  const cols = el("div", { className: "lk-cols", style: "margin-top:8px" }, left, right);
  card.append(cols);

  if (!shown) {
    right.append(el("div", { className: "lk-say" }, selected === ALT
      ? `Whenever it's “${a.altLabel}”, unless a look made for that state fits first. Without art, the game draws its own version of this state, so players are never misled.`
      : s.kind === "item" ? "The inventory icon. When it's placed in a level it shows the game's normal placed art, unless one of the looks fits."
      : looks.length ? "Everywhere none of the looks fits." : "Everywhere. Add a look to draw it differently in certain spots."));
  } else {
    const key = `${subjectKey(s)}|${shown.id}`;
    const edit = (fn: (l: Look) => void, structural = true) => {
      const l = ownLooks(s).find((x) => x.id === shown.id);
      if (!l) return;
      fn(l);
      void save().then(() => { if (structural) ctx.changed(); });
    };
    const name = el("input", { className: "lk-in", value: shown.name, "aria-label": "Look name", title: "An Aseprite tag with this name fills this look" }) as HTMLInputElement;
    name.onchange = () => edit((l) => { l.name = name.value.trim() || l.name; });
    const i = looks.indexOf(shown);
    card.insertBefore(el("div", { className: "lk-row" }, name,
      shown.builtin ? el("span", { className: "lk-hint" }, "a look the game already draws") : "",
      el("button", { className: "lk-btn", disabled: i === 0, title: "Check this look earlier", onclick: () => move(ctx, shown.id, looks[i - 1].id) }, "◀"),
      el("button", { className: "lk-btn", disabled: i === looks.length - 1, title: "Check this look later", onclick: () => move(ctx, looks[i + 1].id, shown.id) }, "▶"),
      el("button", { className: "lk-btn quiet", onclick: () => edit((l) => { if (l.off) delete l.off; else l.off = true; }) }, shown.off ? "Switch on" : "Switch off"),
      shown.builtin
        ? el("button", { className: "lk-btn quiet", title: "Put this look's conditions back as the game shipped them (your art stays)", onclick: () => edit((l) => {
          const orig = builtinLooks(s.def as { style?: string }).find((x) => x.builtin === l.builtin);
          if (orig) { l.when = JSON.parse(JSON.stringify(orig.when)); if (orig.throughGrates) l.throughGrates = true; else delete l.throughGrates; delete l.off; }
        }) }, "Restore original")
        : el("button", { className: "lk-btn quiet", onclick: () => removeLook(ctx, shown) }, "Delete look"),
      !shown.builtin && lookHasArt(shown) && lookState(shown.when) === "main" && ctx.selectStyle
        ? el("button", { className: "lk-btn quiet", title: "Show this art by chance instead of by placement", onclick: () => lookToStyle(ctx, shown) }, "🎲 Make this a random style")
        : ""), cols);

    if (s.kind === "object" && a.altLabel) {
      const state = lookState(shown.when);
      left.append(el("div", { className: "lk-row" }, el("span", { className: "lk-hint" }, "Only when it's:"),
        el("button", { className: `lk-btn ${state === "main" ? "on" : ""}`, onclick: () => edit((l) => { delete l.when.state; }) }, "Normal"),
        el("button", { className: `lk-btn ${state === "alt" ? "on" : ""}`, onclick: () => edit((l) => { l.when.state = "alt"; }) }, a.altLabel)));
    }
    const open = openSquare.get(key) ?? null;
    const grid = el("div", { className: "lk-grid", role: "group" });
    const square = (side: LookSide) => {
      const sq = shown.when[side];
      const txt = sq ? squareWords(sq, c.tiles) : "Anything";
      return el("button", { className: `${sq ? "set" : ""} ${open === side ? "open" : ""}`, title: `${SIDE_WORDS[side]}: ${txt}`, "aria-label": `${SIDE_WORDS[side]}: ${txt}`,
        onclick: () => { openSquare.set(key, open === side ? null : side); ctx.changed(); } }, txt);
    };
    LOOK_SIDES.forEach((side, k) => {
      if (k === 4) grid.append(el("button", { className: "mid", disabled: true }, a.label));
      grid.append(square(side));
    });
    left.append(grid);
    if (s.kind !== "tile") left.append(el("div", { className: "lk-hint", style: "max-width:260px;margin-top:4px" }, "A side fits when every tile along that edge does."));
    if (open) left.append(squarePopover(ctx, shown, open, edit));
    const state = s.kind === "object" && a.altLabel && lookState(shown.when) === "alt" ? a.altLabel : undefined;
    right.append(el("div", { className: "lk-say" }, lookSentence(shown, c.tiles, state)));
    const thru = el("input", { type: "checkbox" }) as HTMLInputElement;
    thru.checked = !!shown.throughGrates;
    thru.onchange = () => edit((l) => { if (thru.checked) l.throughGrates = true; else delete l.throughGrates; });
    right.append(el("label", { className: "lk-row lk-hint" }, thru, "Look through grates (a grate counts as whatever is past it)"));
    const sh = shadowedBy(looks, i, c.tiles, selfOf(s));
    if (shown.off) right.append(el("div", { className: "lk-note info" }, "Switched off. Its art is kept."));
    else if (sh) right.append(el("div", { className: "lk-note bad" }, `Never shows: “${sh.name}” is checked first and fits everywhere this does. Move this one earlier, or narrow “${sh.name}”.`));
    if (!lookHasArt(shown) && !shown.off) right.append(el("div", { className: "lk-note info" }, shown.builtin
      ? (a.read().frames.length ? "No art of its own yet, so it shows the main art." : "No art of its own yet, so it shows the game's own drawing.")
      : "No art yet, so nothing changes in the game: these spots show the next look that fits. Drop art above to fill it."));
    const timing = seamWarning(a, shown);
    if (timing) right.append(el("div", { className: "lk-note info" }, timing));
  }
  right.append(previewBlock(ctx, shown ?? null));
  return card;
}

function seamWarning(a: ArtAsset, l: Look): string | null {
  const m = a.read().frames.length, n = l.spriteFrames?.length ?? (l.sprite ? 1 : 0);
  return m > 1 && n > 1 && m !== n ? `This look has ${n} frames and the main art has ${m}, so the two will drift out of step where they touch.` : null;
}

function squarePopover(ctx: LooksCtx, look: Look, side: LookSide, edit: (fn: (l: Look) => void) => void): HTMLElement {
  const { subject: s, content: c } = ctx;
  const cur: LookSquare = look.when[side] ?? {};
  const set = (fn: (sq: LookSquare) => void) => edit((l) => {
    const sq: LookSquare = JSON.parse(JSON.stringify(l.when[side] ?? {}));
    fn(sq);
    if (!sq.is?.length) delete sq.is;
    if (!sq.tiles?.length) delete sq.tiles;
    if (sq.is || sq.tiles) l.when[side] = sq; else delete l.when[side];
  });
  const box = (label: (string | HTMLElement)[], checked: boolean, on: (v: boolean) => void) => {
    const cb = el("input", { type: "checkbox" }) as HTMLInputElement;
    cb.checked = checked;
    cb.onchange = () => on(cb.checked);
    return el("label", {}, cb, ...label);
  };
  const toggle = <T,>(list: T[] | undefined, v: T, on: boolean) => (on ? [...(list ?? []), v] : (list ?? []).filter((x) => x !== v));
  const kinds = (Object.keys(KIND_WORDS) as NonNullable<LookSquare["is"]>).filter((k) => s.kind === "tile" || (k !== "self" && k !== "notSelf"));
  const cap = (t: string) => t[0].toUpperCase() + t.slice(1);
  return el("div", { className: "lk-pop" },
    el("div", { className: "lk-row", style: "margin:0" }, el("b", {}, `What's ${SIDE_WORDS[side]}?`), el("span", { className: "lk-hint" }, "Any of the ticked ones fits. Nothing ticked = anything.")),
    el("div", { className: "lk-chips" },
      ...kinds.map((k) => box([cap(KIND_WORDS[k])], !!cur.is?.includes(k), (v) => set((sq) => { sq.is = toggle(sq.is, k, v); })))),
    el("div", { className: "lk-hint", style: "margin-top:8px" }, "…or a certain tile:"),
    el("div", { className: "lk-chips" },
      ...c.tiles.map((t) => box([tileSwatch(t), t.name], !!cur.tiles?.includes(t.id), (v) => set((sq) => { sq.tiles = toggle(sq.tiles, t.id, v); })))));
}

function tileSwatch(t: TileDef): HTMLElement {
  const cv = el("canvas", { width: 16, height: 16, style: "width:14px;height:14px;image-rendering:pixelated" }) as HTMLCanvasElement;
  const paint = () => { const g = cv.getContext("2d")!; g.clearRect(0, 0, 16, 16); drawTile(g, t, 0, 0, 0.4); };
  (cv as unknown as { ppDraw: () => void }).ppDraw = paint;
  paint();
  return cv;
}

function previewBlock(ctx: LooksCtx, look: Look | null): HTMLElement {
  const { subject: s, content: c, selected } = ctx;
  const looks = listedLooks(s);
  const spots = spotsOf(c, s, selected);
  const wrap = el("div", { className: "lk-prev", style: "margin-top:10px" });
  const pickKey = `${subjectKey(s)}|${selected}`;
  const here = spots.filter((p) => p.counts.get(selected));
  const others = spots.filter((p) => !p.counts.get(selected));
  const options = [
    ...here.map((p) => [`room:${p.roomId}`, `${p.name} (${p.counts.get(selected)} here)`]),
    ...(look ? [["example", "An example that fits these squares"]] : []),
    ...others.map((p) => [`room:${p.roomId}`, `${p.name} (not this look)`]),
  ];
  if (!options.length && selected !== MAIN) options.push(["example", "An example"]);
  if (s.kind !== "item") {
    if (!spots.length) wrap.append(el("div", { className: "lk-note info" }, "Not in any level yet."));
    else if (look && !look.off && !here.length) wrap.append(el("div", { className: "lk-note info" },
      `In no level at level start.${s.kind === "tile" && (s.def.fluid || s.def.style === "water") ? " It may still appear as fluid moves — watch a level below." : ""}`));
    else if (here.length) wrap.append(el("div", { className: "lk-note ok" }, here.map((p) => `${p.name} ×${p.counts.get(selected)}`).join(" · ")));
  }
  if (!options.length) return wrap;
  const cur = options.some(([v]) => v === previewPick.get(pickKey)) ? previewPick.get(pickKey)! : options[0][0];
  const sel = el("select", { className: "lk-in" }) as HTMLSelectElement;
  for (const [v, label] of options) sel.append(el("option", { value: v }, label));
  sel.value = cur;
  sel.onchange = () => { previewPick.set(pickKey, sel.value); ctx.changed(); };
  wrap.append(el("div", { className: "lk-row" }, el("b", {}, "Preview"), sel,
    el("span", { className: "lk-hint" }, cur === "example" ? "drawn by the game" : "the real game running this level")));

  if (cur === "example") {
    stopLooksPreview();
    const ex = exampleRoom(c, s, look);
    if (!ex) { wrap.append(el("div", { className: "lk-note info" }, "No example for this one — use a level.")); return wrap; }
    const cv = el("canvas", { width: 336, height: 336 }) as HTMLCanvasElement;
    const paint = () => {
      const g = cv.getContext("2d")!;
      g.setTransform(3, 0, 0, 3, 0, 0);
      g.imageSmoothingEnabled = false;
      g.fillStyle = "#1b1726";
      g.fillRect(0, 0, 112, 112);
      drawBackdrop(g, "#1b1726", 0, 0, 112, 112);
      drawMap(g, ex.rt.map, 0, 0, 112, 112, performance.now() / 1000);
      ex.rt.draw(g, performance.now() / 1000);
    };
    (cv as unknown as { ppDraw: () => void }).ppDraw = paint;
    paint();
    wrap.append(cv);
    if (look && !look.off) {
      const fitsIt = lookFits(look, ex.rt.map, ex.f, selfOf(s), ex.state);
      const i = shownLook(looks, ex.rt.map, ex.f, selfOf(s), ex.state, look);
      if (!fitsIt) wrap.append(el("div", { className: "lk-note bad" }, "These squares can't all be true at once, so this look can't show."));
      else if (i >= 0 && looks[i] !== look) wrap.append(el("div", { className: "lk-note info" }, `Here “${looks[i].name}” fits first and is what shows.`));
    }
    return wrap;
  }
  const spot = spots.find((p) => `room:${p.roomId}` === cur)!;
  const cell = spot.cells.find((x) => x.look === selected) ?? spot.cells[0];
  const key = `${pickKey}|${cur}|${cell.tx},${cell.ty}`;
  if (!(active && active.key === key && active.runner.running && active.runner.contentIs(c))) {
    stopLooksPreview();
    const runner = new StageRunner(c, { kind: "room", roomId: spot.roomId, tx: cell.tx, ty: cell.ty, seconds: 12 },
      { kind: "tile", def: { id: s.def.id } as TileDef }, "look", 640, 360);
    active = { key, runner };
    runner.start();
  }
  // Re-pointed every render: the selection (and so the outline) may have moved.
  active!.runner.onDraw = (g, game) => { if (outlines) tint(g, game, c, s, selected); };
  const show = el("input", { type: "checkbox" }) as HTMLInputElement;
  show.checked = outlines;
  show.onchange = () => { outlines = show.checked; };
  wrap.append(active!.runner.canvas, el("div", { className: "lk-row lk-hint" },
    el("label", {}, show, " outline each look"),
    ...looks.map((l) => el("span", {}, el("span", { style: `display:inline-block;width:10px;height:10px;border:2px solid ${tintOf(looks, l.id)};margin-right:4px` }), l.name)),
    el("span", {}, "no outline = main art · dashed = no art yet")));
  return wrap;
}
