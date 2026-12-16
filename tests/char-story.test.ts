// Art Studio Story column (Casey + Miranda via Sean, 2026-12-16): an artist
// drawing a resident sees the writer's note and every scene they're in, in
// campaign order, read-only. The model must follow the game's own dialog
// rules, or the artist reads lines that never play.
import { describe, expect, it } from "vitest";
import { assembleContent } from "../src/data/content";
import type { Content, RoomDef, RoomEntity, TauntDef } from "../src/data/types";
import { characterStory, noteKeyForAsset, storyTeaser, wardenStory } from "../src/studio/charstory";

const room = (id: string, name: string, entities: RoomEntity[]): RoomDef =>
  ({ id, name, width: 40, height: 10, background: "#111", tiles: [], entities } as unknown as RoomDef);
const npc = (o: Partial<RoomEntity>): RoomEntity => ({ type: "npc", x: 5, y: 8, ...o } as RoomEntity);
const taunt = (id: string, line: string, o: Partial<TauntDef> = {}): TauntDef =>
  ({ id, trigger: "death", lines: [line], cooldownMs: 0, chance: 1, ...o });

function fixture(): Content {
  const c = assembleContent({}) as Content;
  c.rooms = {
    b: room("b", "The Bunk Room", [npc({ npcId: "marla", name: "XxMARLAxX", wants: { item: "glow_mushroom", count: 1 },
      rewardItems: [{ item: "cloth", count: 2 }], dialogAsk: "Help.", dialogConfirm: "You got it!", dialogDone: "Thanks.", dialogAfter: "Full." })]),
    a: room("a", "Lost and Found", [npc({ npcId: "marla", name: "XxMARLAxX", avatar: "blocky", dialogAsk: "Hungry.", dialogAfter: "never plays" })]),
    c: room("c", "Field Trip", [npc({ npcId: "marla", requiresHelped: ["marla", "toby"], dialogAsk: "Together." }),
      npc({ npcId: "toby", name: "TOBY.EXE", x: 9, dialogAsk: "Hi." })]),
  };
  c.campaign = { ...c.campaign, rooms: ["a", "b", "c"] };
  c.script = { notes: { "npc:marla": "Hungry and sick.\nSecond line.", warden: "Petty." }, reminders: { "npc:marla": "open" }, lines: {} } as Content["script"];
  c.taunts = [taunt("t1", "Ha.", { emotion: "gleeful" }), taunt("t2", "Hm.", { roomId: "a" }), taunt("t3", "Gone.", { emotion: "gleeful", removed: true })];
  return c;
}

describe("character story (Art Studio)", () => {
  it("lists scenes in campaign order with the note and reminder", () => {
    const s = characterStory(fixture(), "marla")!;
    expect(s.scenes.map((x) => x.roomId)).toEqual(["a", "b", "c"]);
    expect(s.scenes.map((x) => x.num)).toEqual([1, 2, 3]);
    expect(s.note).toBe("Hungry and sick.\nSecond line.");
    expect(s.reminder).toBe("open");
    expect(s.avatar).toBe("blocky");
  });

  it("shows only the lines the game plays", () => {
    const [talk, quest] = characterStory(fixture(), "marla")!.scenes;
    expect(talk.quest).toBe(false);
    expect(talk.lines).toEqual([{ label: "Says", text: "Hungry." }]); // talk-only dialogAfter is dead
    expect(quest.lines.map((l) => l.label)).toEqual(["Asks", "When you have it", "Thanks", "Afterward"]);
  });

  it("names gating residents and collects wants/gives", () => {
    const s = characterStory(fixture(), "marla")!;
    expect(s.scenes[2].ifHelped).toEqual(["XxMARLAxX", "TOBY.EXE"]);
    expect(s.wants).toHaveLength(1);
    expect(s.gives[0]).toMatch(/×2$/);
  });

  it("null for an unknown resident; notes map from asset keys", () => {
    expect(characterStory(fixture(), "nobody")).toBeNull();
    expect(noteKeyForAsset("npc-portrait:marla")).toBe("npc:marla");
    expect(noteKeyForAsset("warden-portrait:smug")).toBe("warden");
    expect(noteKeyForAsset("tile:wall")).toBeNull();
    expect(storyTeaser(fixture(), "npc:marla")).toBe("Hungry and sick.");
    expect(storyTeaser(fixture(), "npc:toby")).toBeNull();
  });

  it("Warden: lines per face skip removed taunts; no face = smug", () => {
    const w = wardenStory(fixture(), "gleeful");
    expect(w.note).toBe("Petty.");
    expect(w.faceCounts.gleeful).toBe(1);
    expect(w.faceCounts.smug).toBe(1);
    expect(w.moments).toEqual([{ trigger: "death", where: undefined, lines: ["Ha."] }]);
    expect(wardenStory(fixture(), "smug").moments[0].where).toBe("Lost and Found");
  });

  it("is read-only: building the story changes nothing", () => {
    const c = fixture();
    const before = JSON.stringify(c);
    characterStory(c, "marla"); wardenStory(c, "smug"); storyTeaser(c, "npc:marla");
    expect(JSON.stringify(c)).toBe(before);
  });
});
