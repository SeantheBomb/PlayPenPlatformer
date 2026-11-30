// Placement looks (2026-11-30): art picked by what's around a tile or object.
// Pins (1) exact parity of the built-in looks with the code they replaced, on
// every cell of every shipped room; (2) first match wins / no art falls
// through; (3) objects never show one state's art over the other; (4) the
// panel's "never shows" claim; (5) that no publish path can lose an artist's
// art or looks.
import { describe, expect, it } from "vitest";
import {
  footprintOf, lookFits, lookSentence, looksOf, objectLook, shadowedBy, shownLook, tileLook,
} from "../src/engine/looks";
import { overlayArtBundle, SPRITE_FIELDS } from "../functions/api/_artscope.js";
import { overlayStoryBundle } from "../functions/api/_writerscope.js";
import { onRequestGet, onRequestPost } from "../functions/api/content.js";
import { assembleContent, mergedFiles } from "../src/data/content";
import { TileMap } from "../src/engine/tilemap";
import { planLookFill } from "../src/studio/aseprite";
import type { Look, RoomDef, TileDef } from "../src/data/types";
import tilesJson from "../content/tiles.json";
import itemsJson from "../content/items.json";
import entitiesJson from "../content/entities.json";

const TILES = tilesJson as TileDef[];
const tile = (id: string) => TILES.find((t) => t.id === id)!;
const rooms = Object.values(import.meta.glob("../content/rooms/*.json", { eager: true, import: "default" })) as RoomDef[];
const map = (rows: string[], tiles = TILES) =>
  new TileMap({ id: "t", name: "t", width: rows[0].length, height: rows.length, background: "#000", tiles: rows, entities: [] } as RoomDef, tiles);
const art = { sprite: "data:image/png;base64,x" };

describe("built-in looks reproduce the old hardcoded rules exactly", () => {
  // Verbatim from drawMap before 2026-11-30.
  function oldCapped(m: TileMap, tx: number, ty: number, def: TileDef): boolean {
    let ay = ty - 1;
    let above = m.at(tx, ay);
    while (above?.style === "platform") { ay--; above = m.at(tx, ay); }
    return !!above && (!!above.solid || above.style === def.style);
  }
  function oldGoo(m: TileMap, tx: number, ty: number): string {
    const s = (x: number, y: number) => !!m.at(x, y)?.solid;
    const left = s(tx - 1, ty), right = s(tx + 1, ty), top = s(tx, ty - 1), bottom = s(tx, ty + 1);
    return top && !bottom ? "ceiling" : left && !bottom ? "wallLeft" : right && !bottom ? "wallRight" : "floor";
  }
  // Without custom art, so the built-in variant is what decides.
  const bare = TILES.map((t) => ({ ...t, sprite: undefined, spriteFrames: undefined, looks: undefined }));
  function check(m: TileMap) {
    let n = 0;
    for (let ty = 0; ty < m.height; ty++) for (let tx = 0; tx < m.width; tx++) {
      const def = m.at(tx, ty);
      if (!def) continue;
      const got = tileLook(def, m, tx, ty);
      expect(got.art).toBeUndefined();
      if (def.style === "water" || def.style === "lava") { expect(got.builtin === "deep").toBe(oldCapped(m, tx, ty, def)); n++; }
      else if (def.style === "goo") { expect(got.builtin ?? "floor").toBe(oldGoo(m, tx, ty)); n++; }
      else expect(got.builtin).toBeUndefined();
    }
    return n;
  }
  it("every cell of every shipped room", () => {
    let n = 0;
    for (const r of rooms) n += check(new TileMap(r, bare));
    expect(n).toBeGreaterThan(100);
  });
  it("thousands of random layouts, grates and room edges included", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const chars = "..##==wwwLLLGGGVJ";
    for (let k = 0; k < 400; k++) {
      const rows = Array.from({ length: 6 }, () => Array.from({ length: 7 }, () => chars[Math.floor(rnd() * chars.length)]).join(""));
      check(map(rows, bare));
    }
  });
  it("shipped tiles resolve to no look art, so nothing draws differently", () => {
    for (const r of rooms) {
      const m = new TileMap(r, TILES.map((t) => ({ ...t, looks: undefined })));
      for (let ty = 0; ty < m.height; ty++) for (let tx = 0; tx < m.width; tx++) {
        const d = m.at(tx, ty);
        if (d) expect(tileLook(d, m, tx, ty).art).toBeUndefined();
      }
    }
  });
});

describe("which look wins", () => {
  const fall: Look = { id: "under_fall", name: "Under the waterfall", when: { up: { tiles: ["waterfall"] } }, ...art };
  const deep: Look = { id: "deep", name: "Deep", builtin: "deep", throughGrates: true, when: { up: { is: ["self", "solid"] } }, ...art };
  const withLooks = (looks?: Look[]) => TILES.map((t) => (t.id === "water" ? { ...t, looks } : t));
  const rows = ["#.V.#", "#www#", "#www#", "#####"];
  const at = (looks: Look[] | undefined, x: number, y: number) => {
    const tiles = withLooks(looks), m = map(rows, tiles);
    return tileLook(m.at(x, y)!, m, x, y);
  };
  it("the three water looks Casey asked for", () => {
    expect(at([fall, deep], 1, 1)).toEqual({});               // surface = main
    expect(at([fall, deep], 2, 1).art?.id).toBe("under_fall");
    expect(at([fall, deep], 2, 2).art?.id).toBe("deep");
  });
  it("first fitting look wins, in list order", () => {
    const any: Look = { id: "any", name: "Any", when: {}, ...art };
    expect(at([any, fall], 2, 1).art?.id).toBe("any");
    expect(at([fall, any], 2, 1).art?.id).toBe("under_fall");
  });
  it("a look with no art falls through to the next, then the main art", () => {
    const empty: Look = { id: "e", name: "E", when: {} };
    expect(at([empty, fall], 2, 1).art?.id).toBe("under_fall");
    expect(at([empty], 2, 1)).toEqual({});
  });
  it("off keeps the art but never shows", () => {
    expect(at([{ ...fall, off: true }], 2, 1)).toEqual({});
  });
  it("absent looks = built-ins; an empty list = none", () => {
    expect(looksOf({ style: "water" }).map((l) => l.id)).toEqual(["deep"]);
    expect(looksOf({ style: "water", looks: [] })).toEqual([]);
  });
  it("off the map reads as empty; grates are looked through only when asked", () => {
    const m = map(["w", "=", "w"]);
    const f = (x: number, y: number) => ({ x0: x, y0: y, x1: x, y1: y });
    expect(lookFits({ id: "x", name: "", when: { up: { is: ["empty"] } } }, m, f(0, 0), tile("water"))).toBe(true);
    const self: Look = { id: "x", name: "", when: { up: { is: ["self"] } } };
    expect(lookFits(self, m, f(0, 2), tile("water"))).toBe(false);
    expect(lookFits({ ...self, throughGrates: true }, m, f(0, 2), tile("water"))).toBe(true);
  });
});

describe("objects", () => {
  const m = map(["......", "..#...", "..#...", "######"]);
  const door = { x: 48, y: 16, w: 16, h: 32 }; // two tall, against the wall
  const wall: Look = { id: "w", name: "W", when: { left: { is: ["solid"] } }, ...art };
  it("a side means every cell along that edge", () => {
    expect(objectLook([wall], m, door)?.id).toBe("w");
    expect(objectLook([wall], map(["......", "......", "..#...", "######"]), door)).toBeNull();
  });
  it("a footprint flush with the grid doesn't claim the next cell", () => {
    expect(footprintOf(door)).toEqual({ x0: 3, y0: 1, x1: 3, y1: 2 });
  });
  it("a look with no state is for the MAIN state only — one state's art can't show over the other", () => {
    expect(objectLook([wall], m, door, "main")?.id).toBe("w");
    expect(objectLook([wall], m, door, "alt")).toBeNull();
    const unlit: Look = { ...wall, id: "u", when: { ...wall.when, state: "alt" } };
    expect(objectLook([unlit], m, door, "main")).toBeNull();
    expect(objectLook([unlit], m, door, "alt")?.id).toBe("u");
  });
  it("the animated second look is never picked by placement", () => {
    expect(objectLook([{ id: "alt", name: "Open", builtin: "alt", when: {}, ...art }], m, door)).toBeNull();
  });
});

describe("what the panel claims", () => {
  const L = (id: string, when: Look["when"], extra: Partial<Look> = {}): Look => ({ id, name: id, when, ...art, ...extra });
  const water = tile("water");
  it("shadowed: an earlier look that fits everywhere a later one does", () => {
    const solid = L("solid", { up: { is: ["solid"] } });
    const wall = L("wall", { up: { tiles: ["wall"] } });
    expect(shadowedBy([solid, wall], 1, TILES, water)?.id).toBe("solid");
    expect(shadowedBy([wall, solid], 1, TILES, water)).toBeNull();
  });
  it("a look with no art, or for the other state, shadows nothing", () => {
    expect(shadowedBy([{ id: "a", name: "a", when: {} }, L("b", {})], 1, TILES, water)).toBeNull();
    expect(shadowedBy([L("a", { state: "alt" }), L("b", {})], 1, TILES, water)).toBeNull();
  });
  it("is never a false claim: a shadowed look wins no cell of any random layout", () => {
    let seed = 3;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const kinds = ["self", "notSelf", "empty", "solid", "notSolid", "fluid"] as const;
    const square = () => ({ is: [kinds[rnd(6)]] });
    for (let k = 0; k < 200; k++) {
      const looks = [0, 1, 2].map((i) => L(`l${i}`, {
        ...(rnd(2) ? { up: square() } : {}), ...(rnd(2) ? { left: square() } : {}), ...(rnd(3) ? {} : { downRight: square() }),
      }));
      const m = map(Array.from({ length: 5 }, () => Array.from({ length: 6 }, () => ".#w=LV"[rnd(6)]).join("")));
      looks.forEach((_, i) => {
        if (!shadowedBy(looks, i, TILES, water)) return;
        for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) {
          expect(shownLook(looks, m, { x0: x, y0: y, x1: x, y1: y }, water)).not.toBe(i);
        }
      });
    }
  });
  it("reads as a sentence", () => {
    expect(lookSentence(L("x", { up: { tiles: ["waterfall"] } }), TILES)).toBe("Shows when above is Waterfall.");
    expect(lookSentence(L("x", { state: "alt", left: { is: ["solid"] } }), TILES, "Unlit")).toBe("Shows when it's “Unlit”, and to the left is solid.");
  });
});

describe("one .aseprite fills several looks, but never replaces art unasked", () => {
  const tags = ["Surface", "Deep water", "Under fall", "Spare"].map((name, i) => ({ name, from: i, to: i, direction: 0, repeat: 0 })) as never;
  const slot = (id: string, name: string, hasArt = false, source?: string, main = false) => ({ id, name, hasArt, source, main });
  it("fills empty matching looks and lists what's left over", () => {
    const p = planLookFill([slot("deep", "Deep water"), slot("fall", "Under fall")], "w.aseprite", tags, "Surface");
    expect(p.fill).toEqual([{ id: "deep", tag: "Deep water" }, { id: "fall", tag: "Under fall" }]);
    expect(p.asks).toEqual([]);
    expect(p.spare).toEqual(["Spare"]);
  });
  it("art from anywhere else is only asked about", () => {
    const p = planLookFill([slot("deep", "Deep water", true), slot("fall", "Under fall", true, "other.aseprite#Under fall")], "w.aseprite", tags, "Surface");
    expect(p.fill).toEqual([]);
    expect(p.asks.map((a) => a.id)).toEqual(["deep", "fall"]);
  });
  it("art from this same file and tag is re-imported; main art is never name-matched", () => {
    const p = planLookFill([slot("m", "Surface", false, undefined, true), slot("fall", "Renamed", true, "w.aseprite#Under fall")], "w.aseprite", tags, "Deep water");
    expect(p.fill).toEqual([{ id: "fall", tag: "Under fall" }]);
  });
});

// ---------------------------------------------------------------------------
// Sean, 2026-11-30: "Make sure no existing work or assets uploaded by the
// artists are lost in the process."
// ---------------------------------------------------------------------------
describe("no artist work can be lost", () => {
  type Any = Record<string, any>;
  const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  const kv = () => {
    const m = new Map<string, string>();
    return { get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => void m.set(k, v), delete: async (k: string) => void m.delete(k) };
  };
  const env = () => ({ CONTENT: kv(), EDITOR_PASSWORD: "ed", ARTIST_PASSWORD: "art", WRITER_PASSWORD: "wr" });
  async function publish(e: ReturnType<typeof env>, who: "editor" | "artist" | "writer", body: Any) {
    const pass = { editor: "ed", artist: "art", writer: "wr" }[who];
    const res = await onRequestPost({ request: new Request("https://x/api/content", { method: "POST", headers: { [`x-${who}-password`]: pass, "content-type": "application/json" }, body: JSON.stringify(body) }), env: e } as never);
    return { status: res.status, data: (await res.json()) as any };
  }
  const live = async (e: ReturnType<typeof env>): Promise<Any> => ((await (await onRequestGet({ request: new Request("https://x/api/content"), env: e } as never)).json()) as any).files;
  const px = (n: string) => `data:image/png;base64,${n}`;
  const seed: Any = {
    "tiles.json": [{ id: "water", style: "water", spriteFrames: [px("a"), px("b")], spriteFps: 8 }, { id: "wall", sprite: px("w") }],
    "entities.json": [{ id: "door", width: 16, height: 32, sprite: px("shut"), spriteAlt: px("open"), spriteAltSource: "door.aseprite#Open" }],
    "items.json": [{ id: "spring", name: "Spring", placeType: "spring", flavor: "x" }],
    "taunts.json": [],
  };
  const look = (id: string, n: string): Look => ({ id, name: id, when: { up: { is: ["solid"] } }, sprite: px(n) });
  async function setup() {
    const e = env();
    Date.now = (() => { let t = 9_000; return () => (t += 1000); })();
    return { e, v0: (await publish(e, "editor", { files: clone(seed) })).data.id as string };
  }

  it("the shipped art survives assembly and publish normalization untouched", () => {
    const files = { "tiles.json": tilesJson, "entities.json": entitiesJson, "items.json": itemsJson } as Any;
    const merged = mergedFiles(clone(files)) as Any;
    const c = assembleContent(clone(files)) as unknown as Any;
    for (const [file, list] of [["tiles.json", "tiles"], ["entities.json", "entityTypes"], ["items.json", "items"]] as const) {
      for (const src of files[file]) for (const got of [merged[file].find((x: Any) => x.id === src.id), c[list].find((x: Any) => x.id === src.id)]) {
        for (const f of SPRITE_FIELDS) expect(got[f], `${file}#${src.id}.${f}`).toEqual(src[f]);
      }
    }
  });
  it("a look publishes beside the main art and the second look, changing neither", async () => {
    const { e, v0 } = await setup();
    const f = clone(seed);
    f["tiles.json"][0].looks = [look("deep", "d")];
    f["entities.json"][0].looks = [look("wall", "dw")];
    f["items.json"][0].looks = [look("ledge", "l")];
    expect((await publish(e, "artist", { files: f, baseId: v0 })).status).toBe(200);
    const l = await live(e);
    expect(l["tiles.json"][0]).toEqual({ ...seed["tiles.json"][0], looks: [look("deep", "d")] });
    expect(l["entities.json"][0]).toEqual({ ...seed["entities.json"][0], looks: [look("wall", "dw")] });
    expect(l["items.json"][0].looks).toHaveLength(1);
  });
  it("two artists adding different looks to the same tile, both from before the feature: both kept", async () => {
    const { e, v0 } = await setup();
    const a = clone(seed), b = clone(seed);
    a["tiles.json"][0].looks = [look("under_fall", "1"), { id: "deep", name: "Deep", builtin: "deep", when: {} }];
    b["tiles.json"][0].looks = [look("top_edge", "2"), { id: "deep", name: "Deep", builtin: "deep", when: {} }];
    expect((await publish(e, "artist", { files: a, baseId: v0 })).status).toBe(200);
    expect((await publish(e, "artist", { files: b, baseId: v0 })).status).toBe(200);
    expect((await live(e))["tiles.json"][0].looks.map((l: Look) => l.id).sort()).toEqual(["deep", "top_edge", "under_fall"]);
  });
  it("the same look drawn by two artists asks, per look, and never drops either silently", async () => {
    const { e, v0 } = await setup();
    const a = clone(seed), b = clone(seed);
    a["tiles.json"][0].looks = [look("deep", "1")];
    b["tiles.json"][0].looks = [look("deep", "2")];
    await publish(e, "artist", { files: a, baseId: v0 });
    const r = await publish(e, "artist", { files: b, baseId: v0 });
    expect(r.status).toBe(409);
    expect(r.data.conflicts[0].group).toBe("tiles.json#water/look:deep");
    expect((await live(e))["tiles.json"][0].looks[0].sprite).toBe(px("1"));
  });
  it("an old tab (pre-feature base) publishing its own art keeps everyone's looks and effects", async () => {
    const { e, v0 } = await setup();
    const a = clone(seed);
    a["tiles.json"][0].looks = [look("deep", "1")];
    a["tiles.json"][0].vfx = [{ id: "s", on: "ambient", preset: "mist" }];
    await publish(e, "artist", { files: a, baseId: v0 });
    const old = clone(seed); old["tiles.json"][1].sprite = px("w2");
    expect((await publish(e, "artist", { files: old, baseId: v0 })).status).toBe(200);
    const l = await live(e);
    expect(l["tiles.json"][0].looks).toHaveLength(1);
    expect(l["tiles.json"][0].vfx).toHaveLength(1);
    expect(l["tiles.json"][1].sprite).toBe(px("w2"));
  });
  for (const [name, baseId] of [["no base at all", undefined], ["a base pruned from history", "v1"]] as const) {
    it(`an old cached client with ${name} can't delete looks or effects it never knew about`, async () => {
      const { e, v0 } = await setup();
      const a = clone(seed);
      a["tiles.json"][0].looks = [look("deep", "1")];
      a["tiles.json"][0].vfx = [{ id: "s", on: "ambient", preset: "mist" }];
      await publish(e, "artist", { files: a, baseId: v0 });
      expect((await publish(e, "artist", { files: clone(seed), baseId })).status).toBe(200);
      const l = await live(e);
      expect(l["tiles.json"][0].looks).toHaveLength(1);
      expect(l["tiles.json"][0].vfx).toHaveLength(1);
    });
  }
  it("an artist who really removes a look still can", async () => {
    const { e, v0 } = await setup();
    const a = clone(seed); a["tiles.json"][0].looks = [look("deep", "1")];
    const v1 = (await publish(e, "artist", { files: a, baseId: v0 })).data.id;
    const b = clone(a); b["tiles.json"][0].looks = [];
    await publish(e, "artist", { files: b, baseId: v1 });
    expect((await live(e))["tiles.json"][0].looks).toEqual([]);
  });
  it("a writer publish never touches art or looks", () => {
    const liveFiles = clone(seed); liveFiles["items.json"][0].looks = [look("ledge", "l")];
    const out = overlayStoryBundle(liveFiles, clone(seed)) as Any;
    expect(out["items.json"][0].looks).toHaveLength(1);
    expect(out["tiles.json"]).toEqual(liveFiles["tiles.json"]);
  });
  it("looks can't carry gameplay in", () => {
    const f = clone(seed); f["tiles.json"][0].looks = [look("deep", "1")]; f["tiles.json"][0].damage = 5; f["tiles.json"][0].fluid = false;
    const out = overlayArtBundle(clone(seed), f) as Any;
    expect(out["tiles.json"][0].damage).toBeUndefined();
    expect(out["tiles.json"][0].fluid).toBeUndefined();
  });
});
