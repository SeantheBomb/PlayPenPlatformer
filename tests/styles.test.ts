// Random styles (2026-12-16, Miranda + Sean): position-agnostic variety.
// Pins the pick (stable, weighted, rendezvous — adding a style only takes
// copies for itself), that styles sit UNDER looks, that a pushed / falling
// toy block keeps its style here and on later visits, and that nothing
// changes for an asset with no styles.
import { describe, expect, it } from "vitest";
import { cellKey, pickStyle, styleShares, staggerMs, tileStyleKey, type StyleHolder } from "../src/engine/styles";
import { tileArt, tilePattern } from "../src/engine/renderer";
import { TileMap } from "../src/engine/tilemap";
import { RoomRuntime } from "../src/game/room";
import type { Content, RandomStyle, RoomDef, TileDef } from "../src/data/types";
import type { RoomMutations } from "../src/game/state";
import { overlayArtBundle } from "../functions/api/_artscope.js";
import { onRequestGet, onRequestPost } from "../functions/api/content.js";
import tilesJson from "../content/tiles.json";
import gameJson from "../content/game.json";
import behaviorsJson from "../content/behaviors.json";

const art = (id: string, weight = 1): RandomStyle => ({ id, name: id, weight, sprite: `data:${id}` });
const KEYS = Array.from({ length: 20000 }, (_, i) => cellKey(i % 211, Math.floor(i / 211)));
const pickId = (h: StyleHolder, k: number, seed = 0) => pickStyle(h, k, seed)?.id ?? "main";

describe("the pick", () => {
  const crayon: StyleHolder = { sprite: "data:red", mainWeight: 4, randomStyles: [art("green", 1.5), art("blue", 1.5)] };

  it("is the same for the same copy, every time", () => {
    for (const k of KEYS.slice(0, 500)) expect(pickId(crayon, k)).toBe(pickId(crayon, k));
  });

  it("shares converge to the weights", () => {
    const n: Record<string, number> = {};
    for (const k of KEYS) n[pickId(crayon, k)] = (n[pickId(crayon, k)] ?? 0) + 1;
    expect(n.main / KEYS.length).toBeCloseTo(4 / 7, 1);
    expect(n.green / KEYS.length).toBeCloseTo(1.5 / 7, 1);
    expect(n.blue / KEYS.length).toBeCloseTo(1.5 / 7, 1);
    expect(styleShares(crayon).map((x) => +x.toFixed(3))).toEqual([0.571, 0.214, 0.214]);
  });

  it("adding a style only takes copies for itself", () => {
    const more = { ...crayon, randomStyles: [...crayon.randomStyles!, art("purple", 2)] };
    let moved = 0;
    for (const k of KEYS) {
      const before = pickId(crayon, k), after = pickId(more, k);
      if (before !== after) { expect(after).toBe("purple"); moved++; }
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("removing one only hands its own copies back; order doesn't matter", () => {
    const less = { ...crayon, randomStyles: [crayon.randomStyles![1]] };
    const reordered = { ...crayon, randomStyles: [...crayon.randomStyles!].reverse() };
    for (const k of KEYS) {
      const before = pickId(crayon, k);
      if (before !== "green") expect(pickId(less, k)).toBe(before);
      expect(pickId(reordered, k)).toBe(before);
    }
  });

  it("a style without art, or at weight 0, never shows; main at 0 never shows", () => {
    const h: StyleHolder = { sprite: "x", randomStyles: [{ id: "empty", name: "e", weight: 5 }, art("zero", 0), art("only")], mainWeight: 0 };
    for (const k of KEYS.slice(0, 2000)) expect(pickId(h, k)).toBe("only");
    expect(styleShares(h)).toEqual([0, 0, 0, 1]);
  });

  it("Shuffle (a new seed) deals again with the same shares", () => {
    let differ = 0;
    for (const k of KEYS.slice(0, 2000)) if (pickId(crayon, k, 0) !== pickId(crayon, k, 1)) differ++;
    expect(differ).toBeGreaterThan(400);
  });

  it("no styles = no pick", () => {
    expect(pickStyle({ sprite: "x" }, 123)).toBeNull();
    expect(pickStyle({ sprite: "x", randomStyles: [] }, 123)).toBeNull();
  });

  it("stagger lands inside the loop, and is 0 for a still", () => {
    const anim = { spriteFrames: ["a", "b", "c", "d"], spriteFps: 4 };
    for (const k of KEYS.slice(0, 200)) {
      const ms = staggerMs(anim, k);
      expect(ms).toBeGreaterThanOrEqual(0);
      expect(ms).toBeLessThan(1000);
    }
    expect(staggerMs({ sprite: "x" }, 5)).toBe(0);
  });

  it("a pattern tile keys by its block, so a whole repeat shares one style", () => {
    const p = { spanX: 2, spanY: 2, offsetX: 0, offsetY: 0 };
    expect(tileStyleKey(4, 6, p)).toBe(tileStyleKey(5, 7, p));
    expect(tileStyleKey(4, 6, p)).not.toBe(tileStyleKey(6, 6, p));
    expect(tileStyleKey(3, 3, null)).toBe(cellKey(3, 3));
  });
});

const TILES = tilesJson as TileDef[];
function roomOf(rows: string[]): RoomDef {
  return { id: "t", name: "t", width: rows[0].length, height: rows.length, background: "#000", tiles: rows, entities: [] } as RoomDef;
}

describe("tiles in a room", () => {
  const water = TILES.find((t) => t.id === "water")!;
  const withStyles = (d: TileDef, extra: Partial<TileDef>): TileDef => ({ ...d, ...extra });

  it("an asset with no styles draws exactly what it did", () => {
    const map = new TileMap(roomOf(["#ww#", "#ww#", "####"]), TILES);
    for (let y = 0; y < 2; y++) for (let x = 1; x < 3; x++) {
      const t = tileArt(map.at(x, y)!, map, x, y);
      expect(t.style).toBeNull();
      expect(t.phase).toBe(0);
    }
  });

  it("styles sit under looks: a look's own styles mix with its art, the main's with the main", () => {
    const deepArt = { sprite: "data:deep" };
    const def = withStyles(water, {
      sprite: "data:main",
      randomStyles: [art("ripple", 1)],
      looks: [{ id: "deep", name: "Deep", builtin: "deep", throughGrates: true, when: { up: { is: ["self", "solid"] } }, ...deepArt, randomStyles: [art("weeds", 1)] }],
    });
    const tiles = TILES.map((t) => (t.id === "water" ? def : t));
    const rows = ["#" + "w".repeat(40) + "#", "#" + "w".repeat(40) + "#", "#".repeat(42)];
    const map = new TileMap(roomOf(rows), tiles);
    const seen = { top: new Set<string>(), deep: new Set<string>() };
    for (let x = 1; x <= 40; x++) {
      const top = tileArt(map.at(x, 0)!, map, x, 0);
      seen.top.add(top.style?.id ?? (top.art ? "look" : "main"));
      const deep = tileArt(map.at(x, 1)!, map, x, 1);
      seen.deep.add(deep.style?.id ?? (deep.art === undefined ? "main" : (deep.art as { id?: string }).id ?? "?"));
    }
    expect([...seen.top].sort()).toEqual(["main", "ripple"]);
    expect([...seen.deep].sort()).toEqual(["deep", "weeds"]);
  });
});

function makeContent(tiles: TileDef[]): Content {
  return {
    game: gameJson as Content["game"],
    elements: [], behaviors: behaviorsJson as never, rules: [], achievements: [],
    tiles, items: [], recipes: [], enemies: [], taunts: [],
    campaign: { rooms: [] }, rooms: {},
  } as unknown as Content;
}
function makeMuts(): RoomMutations {
  return {
    collected: new Set(), tileOverrides: [], openedDoors: new Set(),
    gateTouched: new Set(), helpedNpcs: new Set(), disabledEnemies: new Set(),
    drops: [], placedItems: [], brazierLit: [], sourceAmounts: [],
  };
}

describe("a moving toy block keeps its style", () => {
  const block = TILES.find((t) => t.style === "toyblock")!;
  const styled: TileDef = { ...block, looks: [], sprite: "data:main", randomStyles: [art("p"), art("l"), art("y")] };
  const tiles = TILES.map((t) => (t.id === block.id ? styled : t));
  const ch = block.char;
  const styleAt = (rt: RoomRuntime, x: number, y: number) => tileArt(rt.map.at(x, y)!, rt.map, x, y).style?.id ?? "main";

  it("when pushed, here and on a later visit", () => {
    // Find a start cell whose style differs from the destination cell's own.
    let sx = -1;
    for (let x = 1; x < 30 && sx < 0; x++) {
      const k0 = tileStyleKey(x, 0, tilePattern(styled)), k1 = tileStyleKey(x + 1, 0, tilePattern(styled));
      if (pickId(styled, k0) !== pickId(styled, k1)) sx = x;
    }
    expect(sx).toBeGreaterThan(0);
    const row = "#" + ".".repeat(sx - 1) + ch + ".".repeat(32 - sx) + "#";
    const room = roomOf([row, "#".repeat(row.length)]);
    const muts = makeMuts();
    const rt = new RoomRuntime(room, makeContent(tiles), muts);
    const before = styleAt(rt, sx, 0);
    for (let i = 0; i < 6; i++) rt.pushToyblock(sx, 0, 1, 0.1);
    expect(rt.map.at(sx + 1, 0)?.char).toBe(ch);
    expect(styleAt(rt, sx + 1, 0)).toBe(before);
    // Leave and come back: the same mutations rebuild the room.
    const again = new RoomRuntime(room, makeContent(tiles), muts);
    expect(styleAt(again, sx + 1, 0)).toBe(before);
  });

  it("when it falls", () => {
    const rows = ["#." + ch + ".#", "#...#", "#...#", "#####"];
    const rt = new RoomRuntime(roomOf(rows), makeContent(tiles), makeMuts());
    const key = tileStyleKey(2, 0, tilePattern(styled));
    for (let i = 0; i < 4; i++) rt.update(0.5, null, 0, () => {});
    expect(rt.map.at(2, 2)?.char).toBe(ch);
    expect(styleAt(rt, 2, 2)).toBe(pickId(styled, key));
  });
});

describe("no artist work can be lost (styles)", () => {
  type Any = Record<string, any>;
  const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  const kv = () => {
    const m = new Map<string, string>();
    return { get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => void m.set(k, v), delete: async (k: string) => void m.delete(k) };
  };
  const env = () => ({ CONTENT: kv(), EDITOR_PASSWORD: "ed", ARTIST_PASSWORD: "art", WRITER_PASSWORD: "wr" });
  async function publish(e: ReturnType<typeof env>, who: "editor" | "artist", body: Any) {
    const pass = { editor: "ed", artist: "art" }[who];
    const res = await onRequestPost({ request: new Request("https://x/api/content", { method: "POST", headers: { [`x-${who}-password`]: pass, "content-type": "application/json" }, body: JSON.stringify(body) }), env: e } as never);
    return { status: res.status, data: (await res.json()) as any };
  }
  const live = async (e: ReturnType<typeof env>): Promise<Any> => ((await (await onRequestGet({ request: new Request("https://x/api/content"), env: e } as never)).json()) as any).files;
  const px = (n: string) => `data:image/png;base64,${n}`;
  const st = (id: string, n: string, weight = 1): RandomStyle => ({ id, name: id, weight, sprite: px(n) });
  const seed: Any = {
    "tiles.json": [
      { id: "crayon", style: "crayon", sprite: px("red"), looks: [{ id: "deep", name: "Deep", when: { up: { is: ["solid"] } }, sprite: px("d") }] },
      { id: "wall", sprite: px("w") },
    ],
    "entities.json": [{ id: "door", width: 16, height: 32, sprite: px("shut"), spriteAlt: px("open") }],
    "items.json": [{ id: "spring", name: "Spring", placeType: "spring", flavor: "x" }],
    "taunts.json": [],
  };
  async function setup() {
    const e = env();
    Date.now = (() => { let t = 9_000; return () => (t += 1000); })();
    return { e, v0: (await publish(e, "editor", { files: clone(seed) })).data.id as string };
  }

  it("styles, how-often, shuffle and stagger publish through the artist scope, beside the main art and looks", async () => {
    const { e, v0 } = await setup();
    const f = clone(seed);
    Object.assign(f["tiles.json"][0], { randomStyles: [st("green", "g", 1.5)], mainWeight: 4, styleSeed: 3, staggerFrames: true });
    f["tiles.json"][0].looks[0].randomStyles = [st("weeds", "wd")];
    f["entities.json"][0].randomStyles = [st("blue", "b")];
    f["items.json"][0].randomStyles = [st("red", "r")];
    expect((await publish(e, "artist", { files: f, baseId: v0 })).status).toBe(200);
    const l = await live(e);
    expect(l["tiles.json"][0]).toEqual(f["tiles.json"][0]);
    expect(l["entities.json"][0]).toEqual(f["entities.json"][0]);
    expect(l["items.json"][0].randomStyles).toHaveLength(1);
  });
  it("two artists adding different styles to the same tile: both kept", async () => {
    const { e, v0 } = await setup();
    const a = clone(seed), b = clone(seed);
    a["tiles.json"][0].randomStyles = [st("green", "g")];
    b["tiles.json"][0].randomStyles = [st("blue", "b")];
    expect((await publish(e, "artist", { files: a, baseId: v0 })).status).toBe(200);
    expect((await publish(e, "artist", { files: b, baseId: v0 })).status).toBe(200);
    expect((await live(e))["tiles.json"][0].randomStyles.map((s: RandomStyle) => s.id).sort()).toEqual(["blue", "green"]);
  });
  it("the same style drawn by two artists asks, per style (on the asset and on a look)", async () => {
    const { e, v0 } = await setup();
    const a = clone(seed), b = clone(seed);
    a["tiles.json"][0].randomStyles = [st("green", "1")];
    b["tiles.json"][0].randomStyles = [st("green", "2")];
    a["tiles.json"][0].looks[0].randomStyles = [st("weeds", "1")];
    b["tiles.json"][0].looks[0].randomStyles = [st("weeds", "2")];
    await publish(e, "artist", { files: a, baseId: v0 });
    const r = await publish(e, "artist", { files: b, baseId: v0 });
    expect(r.status).toBe(409);
    expect(r.data.conflicts.map((c: Any) => c.group).sort()).toEqual(["tiles.json#crayon/look:deep/style:weeds", "tiles.json#crayon/style:green"]);
    expect((await live(e))["tiles.json"][0].randomStyles[0].sprite).toBe(px("1"));
  });
  for (const [name, baseId] of [["no base at all", undefined], ["a base pruned from history", "v1"]] as const) {
    it(`an old cached client with ${name} can't delete styles it never knew about`, async () => {
      const { e, v0 } = await setup();
      const a = clone(seed);
      a["tiles.json"][0].randomStyles = [st("green", "g")];
      await publish(e, "artist", { files: a, baseId: v0 });
      expect((await publish(e, "artist", { files: clone(seed), baseId })).status).toBe(200);
      expect((await live(e))["tiles.json"][0].randomStyles).toHaveLength(1);
    });
  }
  it("an artist who really removes a style still can", async () => {
    const { e, v0 } = await setup();
    const a = clone(seed); a["tiles.json"][0].randomStyles = [st("green", "g")];
    const v1 = (await publish(e, "artist", { files: a, baseId: v0 })).data.id;
    const b = clone(a); b["tiles.json"][0].randomStyles = [];
    await publish(e, "artist", { files: b, baseId: v1 });
    expect((await live(e))["tiles.json"][0].randomStyles).toEqual([]);
  });
  it("styles can't carry gameplay in", () => {
    const f = clone(seed); f["tiles.json"][0].randomStyles = [st("green", "g")]; f["tiles.json"][0].damage = 5; f["tiles.json"][0].solid = false;
    const out = overlayArtBundle(clone(seed), f) as Any;
    expect(out["tiles.json"][0].damage).toBeUndefined();
    expect(out["tiles.json"][0].solid).toBeUndefined();
    expect(out["tiles.json"][0].randomStyles).toHaveLength(1);
  });
});
