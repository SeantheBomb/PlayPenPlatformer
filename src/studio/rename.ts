// Renaming — labels only. Ids (npcId, room id, taunt ids…) never change, so
// nothing that refers to a character or level by id can break; what changes
// is the label everywhere the game draws it, plus every line of story text
// that says the old name (Sean, 2026-11-30: "swap automatically", one undo).
// Pure: planRename reports what would change, applyRename does it.
import type { Content } from "../data/types";
import { nameSwapper, tidyEnds } from "./renametext";

export type RenameTarget =
  | { kind: "npc"; id: string }
  | { kind: "room"; id: string }
  | { kind: "warden" };

export interface RenameChange { file: string; where: string; before: string; after: string }
export interface RenamePlan {
  from: string;
  to: string;
  /** How many labels change (a resident has one per room). */
  labels: number;
  /** Lines that mention the old name. */
  lines: RenameChange[];
  files: string[];
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function currentName(content: Content, t: RenameTarget): string {
  if (t.kind === "warden") return content.game.antagonist.name;
  if (t.kind === "room") return content.rooms[t.id]?.name ?? t.id;
  for (const r of Object.values(content.rooms)) {
    for (const e of r.entities) if (e.type === "npc" && e.npcId === t.id && e.name) return e.name;
  }
  return t.id;
}

/** The short form lines use for a resident, if any line actually uses one. */
export function nicknameOf(content: Content, npcId: string): { name: string; uses: number } | null {
  const name = content.script.aliases?.[npcId] ?? capital(npcId);
  if (name === currentName(content, { kind: "npc", id: npcId })) return null;
  const uses = planSwap(content, [[name, `${name}\u0000`]]);
  return uses ? { name, uses } : null;
}

function planSwap(content: Content, pairs: [string, string][]): number {
  const swap = nameSwapper(pairs);
  let n = 0;
  eachText(content, (s, _f, where) => { if (where && swap(s) !== s) n++; return s; });
  return n;
}

/** Visit every piece of story text; the visitor returns its replacement.
 *  An empty `where` marks bookkeeping that follows along uncounted. */
function eachText(content: Content, visit: (text: string, file: string, where: string) => string): void {
  for (const room of Object.values(content.rooms)) {
    const file = `rooms/${room.id}.json`;
    for (const e of room.entities) {
      if (e.type === "npc") {
        for (const k of ["dialogAsk", "dialogConfirm", "dialogDone", "dialogAfter"] as const) {
          const v = e[k];
          if (v) e[k] = visit(v, file, `${e.name ?? "Resident"} · ${room.name}`);
        }
      } else if ((e.type === "note" || e.type === "hint") && e.text) {
        e.text = visit(e.text, file, `${e.type === "note" ? "Note" : "Hint"} · ${room.name}`);
      }
    }
  }
  for (const t of content.taunts) t.lines = t.lines.map((l) => visit(l, "taunts.json", content.game.antagonist.name));
  for (const a of content.achievements) {
    if (a.name) a.name = visit(a.name, "achievements.json", "Achievement");
    if (a.description) a.description = visit(a.description, "achievements.json", "Achievement");
    if (a.wardenLine) a.wardenLine = visit(a.wardenLine, "achievements.json", "Achievement");
  }
  for (const i of content.items) {
    i.name = visit(i.name, "items.json", "Item name");
    if (i.description) i.description = visit(i.description, "items.json", "Item");
  }
  for (const r of content.recipes) if (r.flavor) r.flavor = visit(r.flavor, "recipes.json", "Recipe");
  const s = content.script;
  for (const k of Object.keys(s.notes ?? {})) s.notes[k] = visit(s.notes[k], "script.json", "Your note");
  for (const l of Object.values(s.lines ?? {})) {
    l.text = visit(l.text, "script.json", "");
    l.label = visit(l.label, "script.json", "");
  }
}

/** Run the rename on `content` (mutating it). planRename runs it on a copy. */
export function applyRename(
  content: Content, t: RenameTarget, newName: string, nick?: { from: string; to: string } | null
): RenamePlan {
  const from = currentName(content, t);
  const to = tidyEnds(newName);
  const nickTo = nick ? tidyEnds(nick.to) : "";
  const files = new Set<string>();
  const plan: RenamePlan = { from, to, labels: 0, lines: [], files: [] };
  if (!to) return plan;
  const pairs: [string, string][] = [];
  if (to !== from) pairs.push([from, to]);
  if (nick && nickTo && nickTo !== nick.from) pairs.push([nick.from, nickTo]);
  if (!pairs.length) return plan;

  // Text first: a line's "where" reads better with the names it had.
  const swap = nameSwapper(pairs);
  eachText(content, (text, file, where) => {
    const after = swap(text);
    if (after !== text) {
      files.add(file);
      if (where) plan.lines.push({ file, where, before: text, after });
    }
    return after;
  });

  if (to !== from) {
    if (t.kind === "warden") {
      content.game.antagonist.name = to;
      files.add("game.json");
      plan.labels++;
    } else if (t.kind === "room") {
      content.rooms[t.id].name = to;
      files.add(`rooms/${t.id}.json`);
      plan.labels++;
    } else {
      for (const room of Object.values(content.rooms)) {
        for (const e of room.entities) {
          if (e.type === "npc" && e.npcId === t.id) {
            e.name = to;
            files.add(`rooms/${room.id}.json`);
            plan.labels++;
          }
        }
      }
    }
  }
  if (t.kind === "npc" && nickTo) {
    (content.script.aliases ??= {})[t.id] = nickTo;
    files.add("script.json");
  }
  plan.files = [...files];
  return plan;
}

export function planRename(
  content: Content, t: RenameTarget, newName: string, nick?: { from: string; to: string } | null
): RenamePlan {
  const { rooms, taunts, achievements, items, recipes, script, game } = content;
  // Only what a rename can touch, and no art: sprites are large.
  const copy = JSON.parse(JSON.stringify(
    { rooms, taunts, achievements, items, recipes, script, game: { antagonist: { name: game.antagonist.name } } },
    (_k, v) => (typeof v === "string" && v.startsWith("data:") ? "" : v)
  )) as Content;
  return applyRename(copy, t, newName, nick);
}

/** The content a file in a plan holds, for saving. */
export function fileData(content: Content, rel: string): unknown {
  if (rel.startsWith("rooms/")) return content.rooms[rel.slice(6, -5)];
  return (content as unknown as Record<string, unknown>)[rel.replace(/\.json$/, "")];
}
