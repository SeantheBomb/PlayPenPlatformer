// Real-room puzzle intent, asserted headlessly against the SHIPPED room files
// and the full assembled content (the same `assembleContent` the game boots
// through). tests/fluids.test.ts proves the rules on synthetic maps. This
// file proves the puzzles that depend on those rules still solve. Synthetic
// maps only ever cover the geometry someone thought of. A real room covers
// the geometry players actually meet, and breaks on content edits too.
//
// Why this file exists (Sean, 2026-12-16): a 2026-08-07 "leak" fix made
// gate-dammed pools refuse to spill over edges. Every synthetic test still
// passed (they all used solid-ground bases), and the_vault + exit_wing were
// unsolvable for four months.
//
// Adding a puzzle: put the room in the state the player creates (close the
// gate, light the brazier), run the sim, and assert the OUTCOME the design
// needs (fire out, goo gone, water reached X). Don't assert exact tile maps.
// Room edits that keep the puzzle solvable should stay green.
import { describe, expect, it } from "vitest";
import { RoomRuntime } from "../src/game/room";
import { assembleContent } from "../src/data/content";
import type { Content, RoomDef, TileDef } from "../src/data/types";
import type { RoomMutations } from "../src/game/state";
import { setSimTime } from "../src/engine/simclock";

// Every shipped content file, keyed the way ContentStore keys them
// ("rooms/the_vault.json"), through the real assemble.
const files = Object.fromEntries(
  Object.entries(import.meta.glob("../content/**/*.json", { eager: true, import: "default" }))
    .map(([path, data]) => [path.replace("../content/", ""), data]),
);
const content: Content = assembleContent(files);

function makeMuts(): RoomMutations {
  return {
    collected: new Set(), tileOverrides: [], openedDoors: new Set(), gateTouched: new Set(),
    helpedNpcs: new Set(), disabledEnemies: new Set(), drops: [], placedItems: [],
    brazierLit: [], sourceAmounts: [],
  };
}

function loadRoom(id: string): RoomRuntime {
  const room = content.rooms[id] as RoomDef | undefined;
  if (!room) throw new Error(`room ${id} missing from content: the puzzle test needs updating`);
  return new RoomRuntime(structuredClone(room), content, makeMuts());
}

/** Set the gate at tile (x,y) the way its fusebox would. Fails loudly if
 *  the gate moved, so a room edit can't quietly turn the test into a no-op. */
function setGate(rt: RoomRuntime, kind: "door" | "trapdoor", x: number, y: number, open: boolean): void {
  const g = rt.entities.find((e) => e.kind === kind && Math.floor(e.x / 16) === x && Math.floor((e.y + e.h - 1) / 16) === y);
  if (!g) throw new Error(`no ${kind} at (${x},${y}) in ${rt.room.id}: room changed, update this puzzle test`);
  g.open = open;
}

const flow = (rt: RoomRuntime, n: number) => {
  for (let i = 0; i < n; i++) (rt as never as { tickWaterFlow(ev: unknown[]): void }).tickWaterFlow([]);
};
const fluidDefAt = (rt: RoomRuntime, x: number, y: number): TileDef | null =>
  (rt as never as { fluidDefAt(x: number, y: number): TileDef | null }).fluidDefAt(x, y);
const waterAt = (rt: RoomRuntime, x: number, y: number) => fluidDefAt(rt, x, y)?.element === "water";
const anyWater = (rt: RoomRuntime, x0: number, x1: number, y0: number, y1: number) => {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (waterAt(rt, x, y)) return true;
  return false;
};
const tileElement = (rt: RoomRuntime, x: number, y: number) => rt.map.at(x, y)?.element ?? null;

describe("the_vault: close the trapdoor, the waterfall floods the fire ledge and spills off its far edge", () => {
  // Fusebox A closes the trapdoor under the waterfall (24,17). The fall then
  // pools on the ledge to its right (x25-31, row 16), puts the fire out, and
  // must pour over the ledge's right edge (x32) into the trench below.
  it("puts the ledge fire out and spills over the edge into the trench", () => {
    setSimTime(10_000);
    const rt = loadRoom("the_vault");
    setGate(rt, "trapdoor", 24, 17, false);
    flow(rt, 200);
    for (let x = 26; x <= 31; x++) {
      expect(tileElement(rt, x, 16), `fire at (${x},16) should be out`).not.toBe("fire");
    }
    expect(anyWater(rt, 32, 32, 17, 23), "water should fall past the ledge's right edge (x32)").toBe(true);
    expect(anyWater(rt, 32, 50, 24, 24), "and reach the trench floor below").toBe(true);
  });
});

describe("exit_wing: close the top trapdoor, the water runs left and spills down to wash out the goo", () => {
  // Fusebox C closes the trapdoor (57,2). The fall pools leftward along the
  // top shelf (row 1) and must spill off its left end (x48) down the shaft,
  // dissolving the goo column (x48, rows 9-22) on the way.
  it("spills off the shelf's left edge and clears the goo column below", () => {
    setSimTime(10_000);
    const rt = loadRoom("exit_wing");
    const gooBefore = [...Array(14).keys()].filter((i) => tileElement(rt, 48, 9 + i) === "goo").length;
    expect(gooBefore, "the goo column this puzzle is about should exist at x48").toBeGreaterThan(0);
    setGate(rt, "trapdoor", 57, 2, false);
    flow(rt, 300);
    expect(anyWater(rt, 48, 48, 2, 8), "water should fall off the shelf's left edge at x48").toBe(true);
    for (let y = 9; y <= 22; y++) {
      expect(tileElement(rt, 48, y), `goo at (48,${y}) should be washed away`).not.toBe("goo");
    }
  });

  it("with the top trapdoor open, the fall goes straight down and the goo stays", () => {
    setSimTime(10_000);
    const rt = loadRoom("exit_wing");
    flow(rt, 300);
    expect(anyWater(rt, 48, 48, 2, 8), "no spill without closing the trapdoor").toBe(false);
  });
});

describe("mess_hall: melted lava under the walkway grates settles into one layer", () => {
  // The 2026-08-05 report: lava poured through the row-17 walkway grates
  // stacked up in the row-18 corridor beneath instead of spreading along
  // its floor. Finite fluid seeks level (tests/fluids.test.ts "finite fluid
  // seeks level"): with 22 tiles of corridor floor, 6 tiles is one layer.
  it("a 3x2 lava pile dropped through the grates spreads flat along the corridor", () => {
    const rt = loadRoom("mess_hall");
    const priv = rt as never as { placeFluid(x: number, y: number, d: TileDef): void; waterFlowDist: Map<number, number> };
    const lava = content.tiles.find((t) => t.char === "L")!;
    expect(rt.map.at(21, 17)?.style, "walkway grate moved: update this test").toBe("platform");
    expect(rt.map.at(21, 19)?.solid, "corridor floor moved: update this test").toBe(true);
    for (let y = 15; y <= 16; y++) for (let x = 20; x <= 22; x++) {
      priv.placeFluid(x, y, lava);
      priv.waterFlowDist.set(rt.map.index(x, y), 0); // finite, as melted
    }
    flow(rt, 400);
    const lavaAt = (x: number, y: number) => fluidDefAt(rt, x, y)?.element === "lava";
    let corridor = 0, above = 0;
    for (let x = 10; x <= 31; x++) {
      if (lavaAt(x, 18)) corridor++;
      for (let y = 15; y <= 17; y++) if (lavaAt(x, y)) above++;
    }
    expect(above, "lava stacked above the corridor floor layer").toBe(0);
    expect(corridor).toBe(6);
  });
});
