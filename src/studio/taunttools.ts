// Creating a Warden line from the Writers Studio. The id prefix is what the
// writer publish scope accepts as new (WRITER_TAUNT_ID in _writerscope.js).
import type { Content, TauntDef, TauntTrigger } from "../data/types";

export function newTaunt(
  content: Content, trigger: TauntTrigger, over: Partial<Pick<TauntDef, "roomId" | "itemId" | "roomDeaths">> = {}
): TauntDef {
  const taken = new Set(content.taunts.map((t) => t.id));
  let id = "";
  do { id = `w_${trigger}_${Math.random().toString(36).slice(2, 8)}`; } while (taken.has(id));
  const t: TauntDef = { id, trigger, lines: [""], cooldownMs: 0, chance: 1, emotion: "smug" };
  for (const [k, v] of Object.entries(over)) if (v !== undefined) (t as unknown as Record<string, unknown>)[k] = v;
  return t;
}
