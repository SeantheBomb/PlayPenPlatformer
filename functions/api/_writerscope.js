// Story-scoped publish: overlay ONLY story fields from a writer's bundle
// onto the live bundle. Same construction as _artscope.js — a writer publish
// starts from live and copies across just the fields the writer owns, so it
// can change what the game SAYS (and what each NPC asks for and gives —
// Sean's call, 2026-09-30: "text + quest structure") and nothing else. It
// can never move, add or remove an entity, edit a room's tiles, touch an
// item's stats, or clobber a concurrent design edit. It CAN rename things
// (labels only — every id stays put) and add Warden lines of its own
// (Sean, 2026-11-30).
//
// Story fields, by file:
//   rooms/*.json  name (the level's label)
//                 NPC entities, matched by stable npcId:
//                   name, dialogAsk/Confirm/Done/After,
//                   wants, roomQuest, rewardItems, rewardRecipes,
//                   requiresHelped, hiddenIfHelped
//                 note + hint entities, matched by (type, x, y) — they have
//                 no stable id; position is level data Sean owns, and a note
//                 he has since moved simply doesn't receive the writer's
//                 edit (safe, silent):
//                   text, recipe
//   taunts.json       per id: lines, emotion, cooldownMs, chance, removed
//                     (a tombstone — deleting must be STATED, since a taunt
//                     absent from the writer's copy means "keep live's")
//                     NEW taunts are accepted only under the writer's own id
//                     prefix (WRITER_TAUNT_ID) with a known trigger
//   game.json         antagonist.name (the Warden's label) — nothing else
//   achievements.json per id: name, description, wardenLine, emotion
//   items.json        per id: name (label), description
//   recipes.json      per id: flavor
//   script.json       wholly writer-owned (the Master Script's writer's notes
//                     + line ledger) — nothing in the game reads it, so it's
//                     taken as the writer sent it, like layers.json for art

export const NPC_STORY_FIELDS = [
  "name", "dialogAsk", "dialogConfirm", "dialogDone", "dialogAfter",
  "wants", "roomQuest", "rewardItems", "rewardRecipes",
  "requiresHelped", "hiddenIfHelped",
];
export const NOTE_STORY_FIELDS = ["text", "recipe"];
export const HINT_STORY_FIELDS = ["text"];
export const STORY_ARRAY_FILES = {
  "taunts.json": ["lines", "emotion", "cooldownMs", "chance", "removed"],
  "achievements.json": ["name", "description", "wardenLine", "emotion"],
  "items.json": ["name", "description"],
  "recipes.json": ["flavor"],
};

export const WRITER_OWNED_FILES = ["script.json"];

/** Ids of taunts created in the Writers Studio. */
export const WRITER_TAUNT_ID = /^w_[a-z0-9_]{1,60}$/;
const TAUNT_TRIGGERS = new Set([
  "game_start", "room_enter", "first_death", "death", "craft_fail", "first_craft", "craft_item", "idle",
  "hide_enter", "npc_help", "confiscate", "warden_chase", "win", "first_ignite", "first_melt",
  "first_extinguish", "first_freeze", "first_shatter", "first_dissolve", "demo_end",
]);
/** Everything a writer-created taunt may carry. */
const NEW_TAUNT_FIELDS = [
  "id", "trigger", "roomId", "itemId", "cause", "roomDeaths",
  "lines", "emotion", "cooldownMs", "chance", "removed",
];

/** A label the game can always draw: a non-empty string of sane length. */
const validLabel = (v) => typeof v === "string" && v.trim().length > 0 && v.length <= 60;

function newTaunt(t) {
  if (!t || typeof t.id !== "string" || !WRITER_TAUNT_ID.test(t.id)) return null;
  if (!TAUNT_TRIGGERS.has(t.trigger) || !Array.isArray(t.lines) || t.lines.some((l) => typeof l !== "string")) return null;
  const out = { cooldownMs: 0, chance: 1 };
  for (const f of NEW_TAUNT_FIELDS) if (t[f] !== undefined) out[f] = t[f];
  return out;
}

function overlayTaunts(liveArr, writerArr) {
  const out = overlayIdArray(liveArr, writerArr, STORY_ARRAY_FILES["taunts.json"]);
  if (!Array.isArray(out) || !Array.isArray(writerArr)) return out;
  const have = new Set(out.map((t) => t?.id));
  const added = [];
  for (const t of writerArr) {
    if (!t || have.has(t.id)) continue;
    const clean = newTaunt(t);
    if (clean) { added.push(clean); have.add(clean.id); }
  }
  return added.length ? [...out, ...added] : out;
}

/** Copy the listed fields from `src` onto a clone of `dst`. A field absent
 *  on src is DELETED — clearing a quest ("wants" removed) must publish. */
function overlayFields(dst, src, fields) {
  const out = { ...dst };
  for (const f of fields) {
    if (f === "name" && !validLabel(src.name)) continue; // never blank a label
    if (src[f] !== undefined) out[f] = src[f];
    else delete out[f];
  }
  return out;
}

function overlayIdArray(liveArr, writerArr, fields) {
  if (!Array.isArray(liveArr) || !Array.isArray(writerArr)) return liveArr;
  const byId = new Map(writerArr.filter((e) => e && e.id).map((e) => [e.id, e]));
  return liveArr.map((entry) => {
    const src = entry && entry.id ? byId.get(entry.id) : undefined;
    return src ? overlayFields(entry, src, fields) : entry;
  });
}

const posKey = (e) => `${e.type}@${e.x},${e.y}`;

function overlayRoom(liveRoom, writerRoom) {
  if (!liveRoom?.entities || !writerRoom?.entities) return liveRoom;
  const npcByid = new Map();
  const byPos = new Map();
  for (const e of writerRoom.entities) {
    if (!e) continue;
    if (e.type === "npc" && e.npcId) npcByid.set(e.npcId, e);
    else if (e.type === "note" || e.type === "hint") byPos.set(posKey(e), e);
  }
  return {
    ...liveRoom,
    ...(validLabel(writerRoom.name) ? { name: writerRoom.name } : {}),
    entities: liveRoom.entities.map((e) => {
      if (!e) return e;
      if (e.type === "npc" && e.npcId) {
        const src = npcByid.get(e.npcId);
        return src ? overlayFields(e, src, NPC_STORY_FIELDS) : e;
      }
      if (e.type === "note" || e.type === "hint") {
        const src = byPos.get(posKey(e));
        return src ? overlayFields(e, src, e.type === "note" ? NOTE_STORY_FIELDS : HINT_STORY_FIELDS) : e;
      }
      return e;
    }),
  };
}

/** live + writer bundle -> new bundle with only story fields taken from the
 *  writer. Files the writer bundle lacks pass through untouched; files only
 *  the writer has are IGNORED (a writer can't introduce new files) — except
 *  WRITER_OWNED_FILES, which land even before live has them. */
export function overlayStoryBundle(liveFiles, writerFiles) {
  const out = {};
  for (const [name, liveVal] of Object.entries(liveFiles)) {
    const writerVal = writerFiles[name];
    if (writerVal === undefined) { out[name] = liveVal; continue; }
    const fields = STORY_ARRAY_FILES[name];
    if (name === "taunts.json") out[name] = overlayTaunts(liveVal, writerVal);
    else if (name === "game.json") {
      const label = writerVal?.antagonist?.name;
      out[name] = liveVal?.antagonist && validLabel(label)
        ? { ...liveVal, antagonist: { ...liveVal.antagonist, name: label } }
        : liveVal;
    } else if (fields) out[name] = overlayIdArray(liveVal, writerVal, fields);
    else if (WRITER_OWNED_FILES.includes(name)) out[name] = writerVal;
    else if (name.startsWith("rooms/")) out[name] = overlayRoom(liveVal, writerVal);
    else out[name] = liveVal; // tiles, rules, layers, … — never writer-writable
  }
  // A writer-owned file live doesn't have yet (first publish after the
  // feature ships) still needs to land — the loop only walks live's files.
  for (const name of WRITER_OWNED_FILES) {
    if (out[name] === undefined && writerFiles[name] !== undefined) out[name] = writerFiles[name];
  }
  return out;
}
