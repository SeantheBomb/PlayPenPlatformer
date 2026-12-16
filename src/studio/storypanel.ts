// Art Studio — the read-only Story column beside a character's art tools
// (model: charstory.ts). Nothing here writes content: the words are Lorne's,
// edited in the Writers Studio. Open/closed scenes and the filter are view
// state kept across re-renders (live sync, board polls rebuild the page).
import type { Content, WardenEmotion } from "../data/types";
import { el } from "../editor/forms";
import { characterStory, wardenStory, type StoryScene } from "./charstory";
import { EMOTIONS, TRIGGER_LABELS } from "./warden";

const HIDDEN_KEY = "playpen.art.storyHidden";
const opened = new Map<string, boolean>(); // `${npcId}|${roomId}` → open
let questOnly = false;

export const storyHidden = (): boolean => localStorage.getItem(HIDDEN_KEY) === "1";
export function setStoryHidden(hidden: boolean): void {
  try { hidden ? localStorage.setItem(HIDDEN_KEY, "1") : localStorage.removeItem(HIDDEN_KEY); } catch { /* private mode */ }
}

/** Does this asset get a Story column? */
export function hasStoryPanel(content: Content, assetKey: string): boolean {
  const m = /^npc(?:-portrait)?:(.+)$/.exec(assetKey);
  if (m) return !!characterStory(content, m[1]);
  return assetKey === "warden" || assetKey.startsWith("warden-portrait:");
}

function noteBlock(who: string, note: string, reminder: "open" | "done" | undefined): HTMLElement[] {
  const out: HTMLElement[] = [];
  out.push(note
    ? el("div", { className: "sp-note" }, el("div", { className: "sp-label" }, `${who}'s note`), el("div", { className: "sp-notetext" }, note))
    : el("div", { className: "sp-note sp-empty" }, "No writer's note yet."));
  if (reminder === "open") out.push(el("div", { className: "sp-flag" }, "✎ Lorne is still working on this one — details may change."));
  return out;
}

function sceneCard(npcId: string, s: StoryScene): HTMLElement {
  const k = `${npcId}|${s.roomId}`;
  const open = opened.get(k) ?? s.quest;
  const head = el("summary", { className: "sp-scenehead" },
    el("span", { className: "sp-num" }, s.num ? String(s.num) : "–"),
    el("span", { className: "sp-room" }, s.roomName),
    s.quest ? el("span", { className: "wr-role quest" }, "QUEST") : el("span", { className: "wr-role" }, "talk only"));
  const body = el("div", { className: "sp-scenebody" });
  if (s.ifHelped.length) body.append(el("div", { className: "sp-cond" }, `Only if you helped ${s.ifHelped.join(" + ")}`));
  if (s.unlessHelped.length) body.append(el("div", { className: "sp-cond" }, `Only if you didn't help ${s.unlessHelped.join(" / ")}`));
  if (!s.lines.length) body.append(el("div", { className: "sp-empty" }, "No lines written here yet."));
  for (const l of s.lines) body.append(el("div", { className: "sp-line" }, el("div", { className: "sp-label" }, l.label), el("div", {}, `“${l.text}”`)));
  const d = el("details", { className: "sp-scene", open }, head, body) as HTMLDetailsElement;
  d.addEventListener("toggle", () => { opened.set(k, d.open); });
  return d;
}

function shell(title: string, onHide: () => void, ...body: (HTMLElement | null)[]): HTMLElement {
  return el("aside", { className: "sp-panel" },
    el("div", { className: "sp-top" },
      el("b", {}, `📖 ${title}`),
      el("span", { className: "st-spacer" }),
      el("button", { className: "st-btn st-quiet", title: "Hide the story column (it stays hidden until you show it again)", onclick: onHide }, "Hide story")),
    el("div", { className: "st-hint", style: "margin:0 0 10px" }, "From the Writers Studio — read-only here."),
    ...body.filter((b): b is HTMLElement => !!b));
}

/** The Story column for a character asset, or null if it has none. */
export function storyPanel(content: Content, assetKey: string, onHide: () => void): HTMLElement | null {
  const m = /^npc(?:-portrait)?:(.+)$/.exec(assetKey);
  if (m) {
    const s = characterStory(content, m[1]);
    if (!s) return null;
    const list = el("div", { className: "sp-scenes" });
    const filters = el("div", { className: "st-filters", style: "margin:12px 0 8px" });
    const draw = () => {
      filters.replaceChildren(
        ...([["All scenes", false], ["Quest only", true]] as const).map(([label, q]) =>
          el("button", { className: `st-chip${questOnly === q ? " st-on" : ""}`, onclick: () => { questOnly = q; draw(); } }, label)));
      const shown = s.scenes.filter((x) => !questOnly || x.quest);
      list.replaceChildren(...(shown.length ? shown.map((x) => sceneCard(s.npcId, x))
        : [el("div", { className: "sp-empty" }, "No quest scenes.")]));
    };
    draw();
    const quests = s.scenes.filter((x) => x.quest).length;
    const fact = (label: string, value: string | HTMLElement) =>
      el("div", { className: "sp-fact" }, el("div", { className: "sp-label" }, label), typeof value === "string" ? el("div", {}, value) : value);
    return shell(s.name, onHide,
      ...noteBlock("Lorne", s.note, s.reminder),
      el("div", { className: "sp-facts" },
        fact("Built-in look", el("div", {},
          el("span", { className: "sp-swatch", style: `background:${s.color}` }), ` ${s.avatar ?? "no body style"}`)),
        fact("Appears in", `${s.scenes.length} level${s.scenes.length === 1 ? "" : "s"}${quests ? ` · ${quests} quest${quests === 1 ? "" : "s"}` : ""}`),
        fact("Wants", s.wants.join(", ") || "nothing"),
        fact("Gives", s.gives.join(", ") || "nothing")),
      filters, list);
  }
  if (assetKey === "warden" || assetKey.startsWith("warden-portrait:")) {
    const face = assetKey.startsWith("warden-portrait:") ? assetKey.slice("warden-portrait:".length) as WardenEmotion : undefined;
    const w = wardenStory(content, face);
    const label = (id: string) => TRIGGER_LABELS.find((t) => t.id === id)?.label ?? id;
    const counts = el("div", { className: "sp-facts" },
      ...EMOTIONS.map((e) => el("div", { className: `sp-fact${e === face ? " sp-on" : ""}` },
        el("div", { className: "sp-label" }, e), el("div", {}, `${w.faceCounts[e]} line${w.faceCounts[e] === 1 ? "" : "s"}`))));
    const moments = face ? [
      el("div", { className: "sp-label", style: "margin:12px 0 6px" }, `What he says looking ${face}`),
      ...(w.moments.length ? w.moments.map((mo) => el("details", { className: "sp-scene" },
        el("summary", { className: "sp-scenehead" },
          el("span", { className: "sp-room" }, label(mo.trigger)),
          mo.where ? el("span", { className: "st-dim" }, mo.where) : el("span", {}),
          el("span", { className: "wr-role" }, `${mo.lines.length}`)),
        el("div", { className: "sp-scenebody" }, ...mo.lines.map((l) => el("div", { className: "sp-line" }, `“${l}”`)))))
        : [el("div", { className: "sp-empty" }, "No lines use this face yet.")]),
    ] : [];
    return shell("The Warden", onHide, ...noteBlock("Lorne", w.note, w.reminder),
      el("div", { className: "sp-label", style: "margin:12px 0 6px" }, "Lines per face"), counts, ...moments);
  }
  return null;
}

export const STORY_CSS = `
.sp-layout { display:flex; gap:18px; align-items:flex-start; flex-wrap:wrap; }
.sp-main { flex:1 1 560px; min-width:0; }
.sp-panel { flex:1 1 340px; max-width:460px; position:sticky; top:0; max-height:calc(100vh - 40px); overflow:auto;
  background:#1c1730; border:1px solid #322a4e; border-radius:12px; padding:14px 16px; }
.sp-top { display:flex; align-items:center; gap:8px; margin-bottom:2px; font-size:15px; }
.sp-label { font-size:10px; text-transform:uppercase; letter-spacing:.06em; color:#9d93c0; margin-bottom:3px; }
.sp-note { background:#2a2214; border-left:3px solid #ffd166; border-radius:6px; padding:10px 12px; margin-bottom:8px; }
.sp-notetext { white-space:pre-wrap; line-height:1.45; }
.sp-flag { font-size:12px; color:#ffd166; margin:0 0 8px; }
.sp-empty { color:#8a80ad; font-style:italic; font-size:13px; }
.sp-facts { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.sp-fact { background:#241d3c; border-radius:8px; padding:8px 10px; font-size:13px; }
.sp-fact.sp-on { outline:1px solid #ffd166; }
.sp-swatch { display:inline-block; width:10px; height:10px; border-radius:3px; vertical-align:middle; }
.sp-scenes { display:flex; flex-direction:column; gap:8px; }
.sp-scene { background:#241d3c; border-radius:8px; }
.sp-scenehead { cursor:pointer; display:flex; align-items:center; gap:8px; padding:8px 10px; }
.sp-num { background:#3a3160; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; }
.sp-room { font-weight:600; flex:1; }
.sp-scenebody { padding:0 12px 10px; display:flex; flex-direction:column; gap:8px; font-size:13px; line-height:1.45; }
.sp-cond { color:#a5d5f0; font-size:12px; }
.sp-line { border-left:2px solid #3a3160; padding-left:8px; }
.sp-show { margin-left:auto; }
.st-story { display:block; color:#ffd166; font-size:11px; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
`;
