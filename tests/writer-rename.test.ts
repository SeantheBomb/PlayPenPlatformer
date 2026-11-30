// Renaming + delete design requirements (Lorne via Sean, 2026-11-30):
// labels change on a whim and cascade through every line that says the old
// name; ids never move. Level OBJECTS stay Sean's (text-only for writers).
import { describe, expect, it } from "vitest";
import type { Content, TauntDef } from "../src/data/types";
import { setSimTime } from "../src/engine/simclock";
import { TauntManager } from "../src/game/taunts";
import { applyRename, nicknameOf, planRename } from "../src/studio/rename";
import { nameSwapper } from "../src/studio/renametext";
import { buildScript, setDialog } from "../src/studio/script";
import { overlayStoryBundle } from "../functions/api/_writerscope.js";
import { mergeBundles } from "../functions/api/_merge.js";

describe("swapping a name inside prose", () => {
  const swap = (from: string, to: string, text: string) => nameSwapper([[from, to]])(text);
  it("whole words only, as written or in caps", () => {
    expect(swap("Deb", "Ada", "Deb says: debt, Debra, DEB!")).toBe("Ada says: debt, Debra, ADA!");
    expect(swap("Recess", "Nap Time", "Recess! no recess today")).toBe("Nap Time! no recess today");
  });
  it("punctuation in a name is literal, and possessives work", () => {
    expect(swap("TOBY.EXE", "Scribbles", "I'm TOBY.EXE — TOBYxEXE, TOBY.EXE's")).toBe("I'm Scribbles — TOBYxEXE, Scribbles's");
  });
  it("a leading The comes and goes with the label", () => {
    expect(swap("The Bunk Room", "The Dorm", "The Bunk Room! the Bunk Room. Bunk Room's mine")).toBe("The Dorm! the Dorm. Dorm's mine");
    expect(swap("The Bunk Room", "Recess", "in the Bunk Room. Bunk Room's")).toBe("in Recess. Recess's");
    expect(swap("Exit Wing", "The Way Out", "The Exit Wing! Exit Wing?")).toBe("The Way Out! The Way Out?");
  });
  it("a new name containing the old one is swapped once, and $ is literal", () => {
    expect(swap("Exit Wing", "East Exit Wing", "Exit Wing")).toBe("East Exit Wing");
    expect(swap("Marla", "$& Cash", "Marla")).toBe("$& Cash");
  });
});

function content(): Content {
  return {
    campaign: { rooms: ["cell", "gap"] },
    rooms: {
      cell: { id: "cell", name: "The Bunk Room", width: 1, height: 1, background: "#000", tiles: [], entities: [
        { type: "npc", npcId: "marla", name: "XxMARLAxX", x: 1, y: 1, dialogAsk: "I'm XxMARLAxX. Bunk Room's mine." },
        { type: "note", x: 2, y: 1, text: "Marla was here." },
      ] },
      gap: { id: "gap", name: "Recess", width: 1, height: 1, background: "#000", tiles: [], entities: [
        { type: "npc", npcId: "marla", name: "XxMARLAxX", x: 1, y: 1, requiresHelped: ["marla"], dialogAsk: "Back to the Bunk Room." },
        { type: "npc", npcId: "toby", name: "TOBY.EXE", x: 3, y: 1, dialogAsk: "MARLA LET ME" },
        { type: "hint", x: 4, y: 1, text: "E — talk" },
      ] },
    },
    taunts: [{ id: "room_cell", trigger: "room_enter", roomId: "cell", lines: ["The Bunk Room!", "Nothing."], cooldownMs: 0, chance: 1 }],
    achievements: [], recipes: [],
    items: [{ id: "warden_plush", name: "Warden Plush", description: "A plush of the Warden." }],
    script: { notes: { "npc:marla": "XxMARLAxX is hungry" }, reminders: {}, lines: { k: { text: "I'm XxMARLAxX.", label: "XxMARLAxX · The Bunk Room" } } },
    game: { antagonist: { name: "The Warden" } },
  } as unknown as Content;
}

describe("renaming", () => {
  it("a character: every room's label, every line, notes and ledger — ids untouched", () => {
    const c = content();
    const p = applyRename(c, { kind: "npc", id: "marla" }, "Beatrice", { from: "Marla", to: "Bea" });
    expect(p.labels).toBe(2);
    expect(c.rooms.cell.entities[0]).toMatchObject({ npcId: "marla", name: "Beatrice", dialogAsk: "I'm Beatrice. Bunk Room's mine." });
    expect(c.rooms.gap.entities[0]).toMatchObject({ npcId: "marla", name: "Beatrice", requiresHelped: ["marla"] });
    expect(c.rooms.cell.entities[1].text).toBe("Bea was here.");
    expect(c.rooms.gap.entities[1].dialogAsk).toBe("BEA LET ME");
    expect(c.script.notes["npc:marla"]).toBe("Beatrice is hungry");
    expect(c.script.lines.k).toMatchObject({ text: "I'm Beatrice.", label: "Beatrice · The Bunk Room" });
    expect(p.files.sort()).toEqual(["rooms/cell.json", "rooms/gap.json", "script.json"]);
    // The next rename still finds the short form.
    expect(nicknameOf(c, "marla")).toEqual({ name: "Bea", uses: 2 });
  });

  it("a level: its label and every mention; the Warden: his label, lines and plush", () => {
    const c = content();
    applyRename(c, { kind: "room", id: "cell" }, "The Dorm");
    expect(c.rooms.cell).toMatchObject({ id: "cell", name: "The Dorm" });
    expect(c.taunts[0]).toMatchObject({ roomId: "cell", lines: ["The Dorm!", "Nothing."] });
    expect(c.rooms.gap.entities[0].dialogAsk).toBe("Back to the Dorm.");
    applyRename(c, { kind: "warden" }, "The Keeper");
    expect(c.game.antagonist.name).toBe("The Keeper");
    expect(c.items[0]).toMatchObject({ id: "warden_plush", name: "Keeper Plush", description: "A plush of the Keeper." });
  });

  it("planning changes nothing, and a blank name does nothing", () => {
    const c = content();
    const before = JSON.stringify(c);
    expect(planRename(c, { kind: "room", id: "cell" }, "The Dorm").lines).toHaveLength(3);
    expect(JSON.stringify(c)).toBe(before);
    expect(applyRename(c, { kind: "room", id: "cell" }, "   ").files).toEqual([]);
    expect(JSON.stringify(c)).toBe(before);
  });
});

describe("the writer scope: labels and new Warden lines, still no level objects", () => {
  const live = () => ({
    "rooms/cell.json": { id: "cell", name: "The Bunk Room", tiles: ["#"], entities: [{ type: "npc", npcId: "marla", name: "M", x: 1, y: 1 }, { type: "pickup", x: 3, y: 3 }] },
    "rooms/empty.json": { id: "empty", name: "Old", tiles: ["#"], entities: [] },
    "game.json": { antagonist: { name: "The Warden", color: "#f00" }, player: { runSpeed: 1 } },
    "items.json": [{ id: "plush", name: "Warden Plush", color: "#fff", description: "d" }],
    "taunts.json": [{ id: "welcome", trigger: "game_start", lines: ["Hi."], cooldownMs: 0, chance: 1 }],
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const publish = (w: unknown) => overlayStoryBundle(live(), w as never) as any;

  it("level, character, Warden and item labels land; nothing beside them does", () => {
    const out = publish({
      "rooms/cell.json": { id: "hacked", name: "The Dorm", tiles: ["."], entities: [{ type: "npc", npcId: "marla", name: "Bea", x: 9, y: 9 }, { type: "npc", npcId: "new", name: "New", x: 2, y: 2 }] },
      "rooms/empty.json": { id: "empty", name: "New", tiles: ["."], entities: [] },
      "game.json": { antagonist: { name: "The Keeper", color: "#000" }, player: { runSpeed: 99 } },
      "items.json": [{ id: "plush", name: "Keeper Plush", color: "#000", description: "d2" }],
    });
    expect(out["rooms/cell.json"]).toEqual({ id: "cell", name: "The Dorm", tiles: ["#"], entities: [{ type: "npc", npcId: "marla", name: "Bea", x: 1, y: 1 }, { type: "pickup", x: 3, y: 3 }] });
    expect(out["rooms/empty.json"]).toMatchObject({ name: "New", tiles: ["#"] });
    expect(out["game.json"]).toEqual({ antagonist: { name: "The Keeper", color: "#f00" }, player: { runSpeed: 1 } });
    expect(out["items.json"][0]).toEqual({ id: "plush", name: "Keeper Plush", color: "#fff", description: "d2" });
  });

  it("a blank or oversized label never lands", () => {
    const out = publish({
      "rooms/cell.json": { id: "cell", name: "  ", entities: [{ type: "npc", npcId: "marla", name: "", x: 1, y: 1 }] },
      "game.json": { antagonist: { name: "x".repeat(61) } },
    });
    expect(out["rooms/cell.json"].name).toBe("The Bunk Room");
    expect(out["rooms/cell.json"].entities[0].name).toBe("M");
    expect(out["game.json"].antagonist.name).toBe("The Warden");
  });

  it("new taunts: only the writer's own ids, known triggers, whitelisted fields", () => {
    const out = publish({ "taunts.json": [
      { id: "w_a1", trigger: "idle", lines: ["Tick tock."], emotion: "bored", hack: 1 },
      { id: "sneaky", trigger: "idle", lines: ["no"] },
      { id: "w_bad", trigger: "explode", lines: ["no"] },
    ] });
    expect(out["taunts.json"].map((t: TauntDef) => t.id)).toEqual(["welcome", "w_a1"]);
    expect(out["taunts.json"][1]).toEqual({ id: "w_a1", trigger: "idle", lines: ["Tick tock."], emotion: "bored", cooldownMs: 0, chance: 1 });
  });
});

describe("deleting", () => {
  it("a cleared dialog slot is gone, not an empty string", () => {
    const e = { dialogAsk: "Hi" } as Parameters<typeof setDialog>[0];
    setDialog(e, "dialogAsk", "  ");
    expect("dialogAsk" in e).toBe(false);
  });

  it("the Warden never plays a blank line", () => {
    setSimTime(0);
    const t = (lines: string[]): TauntDef => ({ id: "t", trigger: "idle", lines, cooldownMs: 0, chance: 1 });
    for (let i = 0; i < 20; i++) {
      const m = new TauntManager([t(["", "Real.", "  "])]);
      m.fire("idle"); m.update();
      expect(m.active?.line).toBe("Real.");
    }
    const none = new TauntManager([t([""])]);
    none.fire("idle"); none.queueLine(""); none.update();
    expect(none.active).toBeNull();
  });

  it("a deleted Warden moment leaves a place to write or restore one", () => {
    const c = content();
    c.taunts[0].removed = true;
    const stub = buildScript(c).scenes[0].beats.find((b) => b.create?.trigger === "room_enter");
    expect(stub?.create).toEqual({ trigger: "room_enter", roomId: "cell", restoreId: "room_cell" });
  });

  it("undo is a reverse merge: it takes back the one change and keeps later work", () => {
    const before = { "taunts.json": [{ id: "a", lines: ["1", "2"] }, { id: "b", lines: ["x"] }] };
    const after = { "taunts.json": [{ id: "a", lines: ["1"] }, { id: "b", lines: ["x"] }] };
    const now = { "taunts.json": [{ id: "a", lines: ["1"] }, { id: "b", lines: ["typed since"] }] };
    expect(mergeBundles(after, now, before)["taunts.json"]).toEqual([{ id: "a", lines: ["1", "2"] }, { id: "b", lines: ["typed since"] }]);
  });
});
