// Art Studio — a character's story, read-only, for the artist drawing them
// (Casey + Miranda's ask, 2026-12-16): the writer's note on the resident,
// whether it's still an open to-do, and every scene they're in, in campaign
// order, with the lines as written. The mirror of the Writers Studio showing
// the latest sprite. PURE (no DOM) — `storypanel.ts` draws it, and
// tests/char-story.test.ts pins it against the game's own rules: a talk-only
// resident is never helped, so only their first line ever plays; "has it"
// only exists for an item trade.
import type { Content, RoomEntity, TauntDef, TauntTrigger, WardenEmotion } from "../data/types";
import { castNoteKey, WARDEN_NOTE_KEY } from "./script";

export interface StoryLine { label: string; text: string }

export interface StoryScene {
  roomId: string;
  roomName: string;
  /** 1-based position in the campaign; null = a room outside it. */
  num: number | null;
  quest: boolean;
  /** Names of the residents the player must have helped for this to happen. */
  ifHelped: string[];
  /** …and the ones that make it NOT happen. */
  unlessHelped: string[];
  lines: StoryLine[];
}

export interface CharacterStory {
  npcId: string;
  name: string;
  avatar?: RoomEntity["avatar"];
  color: string;
  note: string;
  reminder?: "open" | "done";
  scenes: StoryScene[];
  wants: string[];
  gives: string[];
}

const isQuest = (e: RoomEntity) => !!e.wants || !!e.roomQuest;

/** Which slots play for this appearance, labelled the way an artist reads
 *  them — the same rules as the Writers Studio's character page. */
function linesOf(e: RoomEntity): StoryLine[] {
  const quest = isQuest(e);
  const slots: [keyof RoomEntity, string, boolean][] = [
    ["dialogAsk", quest ? "Asks" : "Says", true],
    ["dialogConfirm", "When you have it", !!e.wants],
    ["dialogDone", "Thanks", quest],
    ["dialogAfter", "Afterward", quest],
  ];
  return slots
    .filter(([k, , plays]) => plays && typeof e[k] === "string" && (e[k] as string).trim())
    .map(([k, label]) => ({ label, text: (e[k] as string).trim() }));
}

function npcNames(content: Content): Map<string, string> {
  const m = new Map<string, string>();
  for (const room of Object.values(content.rooms)) {
    for (const e of room.entities) if (e.type === "npc" && e.npcId && !m.has(e.npcId)) m.set(e.npcId, e.name ?? e.npcId);
  }
  return m;
}

const itemName = (content: Content, id: string) => content.items.find((i) => i.id === id)?.name ?? id;
const recipeName = (content: Content, id: string) => {
  const r = content.recipes.find((x) => x.id === id);
  return r ? `recipe: ${itemName(content, r.output)}` : `recipe: ${id}`;
};
const counted = (name: string, n: number) => (n > 1 ? `${name} ×${n}` : name);
const uniq = (xs: string[]) => [...new Set(xs)];

/** Null when no room holds this resident. */
export function characterStory(content: Content, npcId: string): CharacterStory | null {
  const order = content.campaign?.rooms ?? [];
  const names = npcNames(content);
  const nameOf = (id: string) => names.get(id) ?? id;
  const found: { e: RoomEntity; roomId: string; roomName: string; idx: number }[] = [];
  for (const room of Object.values(content.rooms)) {
    for (const e of room.entities) {
      if (e.type !== "npc" || e.npcId !== npcId) continue;
      found.push({ e, roomId: room.id, roomName: room.name ?? room.id, idx: order.indexOf(room.id) });
    }
  }
  if (!found.length) return null;
  found.sort((a, b) => (a.idx < 0 ? 999 : a.idx) - (b.idx < 0 ? 999 : b.idx));
  const first = found[0].e;
  const script = content.script ?? { notes: {}, reminders: {} };
  const key = castNoteKey(npcId);
  return {
    npcId,
    name: first.name ?? npcId,
    avatar: found.find((f) => f.e.avatar)?.e.avatar,
    color: first.color ?? "#7fd8e8",
    note: (script.notes?.[key] ?? "").trim(),
    reminder: script.reminders?.[key],
    scenes: found.map(({ e, roomId, roomName, idx }) => ({
      roomId, roomName,
      num: idx < 0 ? null : idx + 1,
      quest: isQuest(e),
      ifHelped: (e.requiresHelped ?? []).map(nameOf),
      unlessHelped: (e.hiddenIfHelped ?? []).map(nameOf),
      lines: linesOf(e),
    })),
    wants: uniq(found.flatMap(({ e }) => (e.wants ? [counted(itemName(content, e.wants.item), e.wants.count)] : []))),
    gives: uniq(found.flatMap(({ e }) => [
      ...(e.rewardItems ?? []).map((r) => counted(itemName(content, r.item), r.count)),
      ...(e.rewardRecipes ?? []).map((r) => recipeName(content, r)),
    ])),
  };
}

/** The writer's note on a gallery card: the note's first line, or null. */
export function storyTeaser(content: Content, assetKey: string): string | null {
  const key = noteKeyForAsset(assetKey);
  const note = key ? content.script?.notes?.[key]?.trim() : "";
  return note ? note.split("\n")[0].trim() : null;
}

/** Which script.json note belongs to an Art Studio asset, if any. */
export function noteKeyForAsset(assetKey: string): string | null {
  const m = /^npc(?:-portrait)?:(.+)$/.exec(assetKey);
  if (m) return castNoteKey(m[1]);
  if (assetKey === "warden" || assetKey.startsWith("warden-portrait:")) return WARDEN_NOTE_KEY;
  return null;
}

export interface WardenMoment { trigger: TauntTrigger; where?: string; lines: string[] }

export interface WardenStory {
  note: string;
  reminder?: "open" | "done";
  /** Live lines per face (a taunt with no face shows smug, like the game). */
  faceCounts: Record<WardenEmotion, number>;
  /** With a face: what he says wearing it, by moment, in content order. */
  moments: WardenMoment[];
}

const faceOf = (t: TauntDef): WardenEmotion => t.emotion ?? "smug";
const liveLines = (t: TauntDef) => t.lines.map((l) => l.trim()).filter(Boolean);

export function wardenStory(content: Content, face?: WardenEmotion): WardenStory {
  const script = content.script ?? { notes: {}, reminders: {} };
  const live = content.taunts.filter((t) => !t.removed && liveLines(t).length);
  const faceCounts = { smug: 0, gleeful: 0, annoyed: 0, bored: 0, shocked: 0, proud: 0 } as Record<WardenEmotion, number>;
  for (const t of live) faceCounts[faceOf(t)] += liveLines(t).length;
  const roomName = (id: string) => content.rooms[id]?.name ?? id;
  return {
    note: (script.notes?.[WARDEN_NOTE_KEY] ?? "").trim(),
    reminder: script.reminders?.[WARDEN_NOTE_KEY],
    faceCounts,
    moments: face ? live.filter((t) => faceOf(t) === face).map((t) => ({
      trigger: t.trigger,
      where: t.roomId ? roomName(t.roomId) : t.itemId ? itemName(content, t.itemId) : t.cause,
      lines: liveLines(t),
    })) : [],
  };
}
