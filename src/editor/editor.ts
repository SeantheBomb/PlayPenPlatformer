// PlayPen Editor — hidden behind Ctrl+Shift+E. Every serialized content file
// has a tab here: rooms, tiles, items, recipes, enemies, taunts, game, campaign.
import type { ContentStore } from "../data/content";
import { isElectron, mergedFiles } from "../data/content";
import type { EnemyDef, ItemDef, NpcAvatar, RoomQuest, TileDef, WardenEmotion } from "../data/types";
import type { Game } from "../game/game";
import {
  enemyAttachments, itemAttachments, knownFnNames, normalizeAttachment,
  scriptSource, TRIGGERS,
} from "../game/behavior";
import { createScriptEditor } from "./scripteditor";
import {
  currentFrame, drawBlob, drawEntityPreview, drawItemIcon, drawNpcAvatar, drawTile,
  drawWardenPortrait, getImage, PREVIEWABLE_ENTITY_KINDS,
} from "../engine/renderer";
import { autoForm, el, fieldOptionsFor, schemaForm, toast, type FieldSpec } from "./forms";
import { RoomEditor } from "./roomeditor";
import { openPixelEditor, rasterize } from "./pixeleditor";
import { renderSessionsTab } from "./sessions";
import { renderReportsTab } from "./reports";
import { diffBundles, summarizeDiff, type FileMap, type ConflictGroup, type Resolution } from "../../functions/api/_merge.js";
import type { PendingSync } from "../data/content";
import { describeIncoming, ensureWhoAmI, notice, resolveConflicts, startLiveSync } from "../studio/collab";
import { effectsPanel, stopEffectsPreview } from "../studio/effects";
import { buildAssets } from "../studio/assets";
import { looksStrip, lookSubject, MAIN, ownLooks, stopLooksPreview, whenCard, type LooksCtx } from "../studio/looks";
import { styleHolder, stylesRow } from "../studio/randomstyles";

// Art-owned fields, edited through the sprite panel / Art Studio rather
// than as raw form fields (the pattern layout is dialed in with a live
// preview on the studio's tile page).
const SPRITE_KEYS = [
  "sprite", "spriteFrames", "spriteFps", "portraits",
  "spriteDurations", "spriteSource", "spriteAltSource",
  "spriteSpanX", "spriteSpanY", "spriteOffsetX", "spriteOffsetY", "spriteScale", "spriteBounds",
  // Effects: edited in the Effects panel below the form (same panel as the
  // Art Studio's tile page), never as raw JSON.
  "vfx", "vfxStage", "looks", "randomStyles", "mainWeight", "styleSeed", "staggerFrames",
];
const EMOTIONS: WardenEmotion[] = ["smug", "gleeful", "annoyed", "bored", "shocked", "proud"];

// Full field schemas — every def shows every knob the engine supports, not
// just the fields it happens to have (a fire tile gets the fluid toggle, a
// water tile gets repels). Optional fields delete their key when emptied.
const TILE_SCHEMA: FieldSpec[] = [
  { key: "id", kind: "string", req: true },
  { key: "char", kind: "string", req: true, hint: "one character, used in room maps" },
  { key: "name", kind: "string", req: true },
  { key: "style", kind: "string", req: true, hint: "how it draws" },
  { key: "color", kind: "color", req: true },
  { key: "solid", kind: "bool" },
  { key: "oneWay", kind: "bool", hint: "platform you can jump up through" },
  { key: "damage", kind: "number", hint: "hearts per touch" },
  { key: "repels", kind: "bool", hint: "shoves the player out even on invuln frames" },
  { key: "bounce", kind: "number", hint: "upward launch px/s" },
  { key: "slow", kind: "number", hint: "movement multiplier while overlapping — goo, water, any liquid (default 1)" },
  { key: "slippery", kind: "bool" },
  { key: "element", kind: "string" },
  { key: "flammable", kind: "bool", reveals: ["burnTime", "burnsTo"],
    hint: "also a fire/lava rule target — burnTime/burnsTo appear once checked" },
  { key: "burnTime", kind: "number", hint: "seconds a burning tile lasts" },
  { key: "burnsTo", kind: "string" },
  { key: "brittle", kind: "bool", reveals: ["shattersTo"],
    hint: "also a force-rule target — shattersTo appears once checked" },
  { key: "shattersTo", kind: "string" },
  { key: "conductive", kind: "bool" },
  { key: "spreads", kind: "bool", hint: "radiates its element to neighbors" },
  { key: "meltsTo", kind: "string" },
  { key: "freezesTo", kind: "string" },
  { key: "dissolvesTo", kind: "string" },
  { key: "extinguishesTo", kind: "string" },
  { key: "fluid", kind: "bool", hint: "joins the flow sim (falls, spreads)" },
  { key: "fallSpawns", kind: "string", hint: "fall tile: grows down, emits this tile id" },
  { key: "dropsItem", kind: "string", hint: "destructive transforms pay out this item" },
];
const ITEM_SCHEMA: FieldSpec[] = [
  { key: "id", kind: "string", req: true },
  { key: "name", kind: "string", req: true },
  { key: "kind", kind: "string", req: true },
  { key: "shape", kind: "string", req: true },
  { key: "color", kind: "color", req: true },
  { key: "description", kind: "string", req: true },
  { key: "element", kind: "string", hint: "the element this item applies when used" },
  { key: "useMode", kind: "string", hint: "present = appears in the hotbar" },
  { key: "dousedBy", kind: "string", reveals: ["dousesTo", "douseOnDeselect"],
    hint: "element that reverts this while overlapped — set to reveal dousesTo" },
  { key: "dousesTo", kind: "string" },
  { key: "douseOnDeselect", kind: "bool", hint: "also revert when no longer held" },
  { key: "igniteTo", kind: "string", hint: "becomes this near fire while held" },
  { key: "scoopsInto", kind: "json", hint: '{"water": "bucket_full"} — element -> item id' },
  { key: "emptiesTo", kind: "string", hint: "reverts to this after a splash" },
  { key: "placeType", kind: "string" },
  { key: "capabilities", kind: "json" },
  { key: "params", kind: "json" },
];
// chaseSpeed/sightRange/loseTargetMs/returnsHome/reactions/trappable all
// moved into their owning behavior's own script defaults + attachment params
// (see the attachmentsWidget below) — an enemy without chaseOnSight attached
// no longer shows an inert sightRange field. stunnable stays flat: its only
// reader (stunEnemiesNear, an external stun radius) sits outside the
// behavior-dispatch system entirely, unlike everything above.
const ENEMY_SCHEMA: FieldSpec[] = [
  { key: "id", kind: "string", req: true },
  { key: "name", kind: "string", req: true },
  { key: "width", kind: "number", req: true },
  { key: "height", kind: "number", req: true },
  { key: "color", kind: "color", req: true },
  { key: "eyeColor", kind: "color", req: true },
  { key: "speed", kind: "number", req: true },
  { key: "damage", kind: "number", req: true },
  { key: "stunnable", kind: "bool", hint: "can an external stun (e.g. a smoke bomb radius) affect it" },
  { key: "element", kind: "string" },
  { key: "description", kind: "string" },
];
const ENTITY_TYPE_SCHEMA: FieldSpec[] = [
  { key: "id", kind: "string", req: true, hint: "entity type name (brazier, door...)" },
  { key: "width", kind: "number", req: true },
  { key: "height", kind: "number", req: true },
  { key: "note", kind: "string" },
];

const CSS = `
.pp-editor { position:absolute; inset:0; background:#12101c; color:#d8d2ec;
  font:12px "Segoe UI", system-ui, sans-serif; display:flex; flex-direction:column; }
.pp-topbar { display:flex; align-items:center; gap:6px; padding:8px 12px;
  background:#1a1626; border-bottom:1px solid #2c2740; flex-wrap:wrap; }
.pp-title { font-weight:700; color:#ffd166; margin-right:10px; }
.pp-tab { background:#241f36; border:1px solid #322c4a; color:#bbb3d6; padding:5px 10px;
  border-radius:4px; cursor:pointer; }
.pp-tab.pp-active { background:#3d3556; color:#fff; border-color:#5a5080; }
.pp-btn { background:#241f36; border:1px solid #3a3550; color:#d8d2ec; padding:5px 10px;
  border-radius:4px; cursor:pointer; }
.pp-btn:hover { background:#2e2845; }
.pp-primary { background:#2c5140; border-color:#3e7a5c; }
.pp-danger { background:#4a2432; border-color:#7a3e50; }
.pp-body { flex:1; overflow:auto; padding:12px; }
.pp-cols { display:flex; gap:14px; align-items:flex-start; }
.pp-list { width:190px; flex:none; background:#1a1626; border:1px solid #2c2740;
  border-radius:6px; padding:6px; max-height:75vh; overflow:auto; }
.pp-listitem { padding:5px 8px; border-radius:4px; cursor:pointer; }
.pp-listitem:hover { background:#241f36; }
.pp-listitem.pp-active { background:#3d3556; color:#fff; }
.pp-panel { flex:1; background:#1a1626; border:1px solid #2c2740; border-radius:6px;
  padding:12px; max-width:640px; }
.pp-form .pp-row { display:flex; align-items:flex-start; gap:8px; margin:5px 0; }
.pp-form label { width:130px; flex:none; color:#8f87ad; padding-top:4px; }
.pp-form input[type=text], .pp-form input[type=number], .pp-form textarea, .pp-form select {
  flex:1; background:#100e1a; color:#e8e2f4; border:1px solid #3a3550;
  border-radius:4px; padding:4px 6px; font:11px monospace; min-width:60px; }
.pp-form textarea { resize:vertical; }
.pp-form input[type=color] { width:34px; height:24px; padding:0; border:none; background:none; }
.pp-colortext { max-width:80px; }
.pp-form fieldset { border:1px solid #2c2740; border-radius:5px; margin:8px 0; padding:4px 10px; }
.pp-form legend { color:#ffd166; padding:0 4px; }
/* schemaForm's conditional field-group reveal (FieldSpec.reveals) */
.pp-schema-group { margin:2px 0 6px 18px; padding-left:10px; border-left:2px solid #3a3550; }
.pp-bad { border-color:#c84b6a !important; }
.pp-btnrow { display:flex; gap:8px; margin-top:12px; }
.pp-hint { color:#8f87ad; font-size:11px; }
.pp-toast { position:fixed; bottom:18px; right:18px; background:#2c5140; color:#e8fff0;
  padding:8px 14px; border-radius:6px; z-index:99; font:12px monospace; }
.pp-toast-bad { background:#4a2432; color:#ffe8ee; }
.pp-sep { color:#3a3550; margin:0 4px; }
/* Quest builder (NPC inspector): requiresHelped/hiddenIfHelped chip lists */
.pp-chiplist { display:flex; flex-wrap:wrap; gap:6px; flex:1; }
.pp-chip { display:flex; align-items:center; gap:4px; background:#100e1a;
  border:1px solid #3a3550; border-radius:12px; padding:2px 8px; font-size:11px;
  color:#bbb3d6; cursor:pointer; }
.pp-chip input { margin:0; }
/* Room editor */
.pp-roomeditor { display:flex; gap:12px; align-items:flex-start; }
.pp-sidebar { width:230px; flex:none; background:#1a1626; border:1px solid #2c2740;
  border-radius:6px; padding:10px; max-height:78vh; overflow:auto; }
.pp-sidehead { font-weight:700; color:#ffd166; margin-bottom:6px; display:flex;
  justify-content:space-between; align-items:center; }
.pp-roomitem { padding:4px 8px; border-radius:4px; cursor:pointer; font-family:monospace; }
.pp-roomitem:hover { background:#241f36; }
.pp-roomitem.pp-active { background:#3d3556; color:#fff; }
.pp-roommain { flex:1; min-width:0; }
.pp-palette { display:flex; flex-wrap:wrap; gap:4px; margin-bottom:8px; align-items:center; }
.pp-tool { background:#241f36; border:1px solid #3a3550; color:#bbb3d6; padding:3px 8px;
  border-radius:4px; cursor:pointer; font-size:11px; }
.pp-tool.pp-active { background:#3d3556; color:#fff; border-color:#ffd166; }
.pp-canvaswrap { overflow:auto; max-height:70vh; border:1px solid #2c2740; border-radius:6px;
  background:#0d0b14; }
.pp-roomcanvas { display:block; cursor:crosshair; }
.pp-rightcol { width:250px; flex:none; background:#1a1626; border:1px solid #2c2740;
  border-radius:6px; padding:10px; max-height:78vh; overflow:auto; }
hr { border:none; border-top:1px solid #2c2740; margin:10px 0; }
/* Thumbnails + sprites */
.pp-listitem { display:flex; align-items:center; gap:7px; }
.pp-thumb { width:24px; height:24px; flex:none; background:#100e1a; border-radius:4px; }
.pp-spritepanel { margin-top:10px; padding:8px; background:#161226; border:1px solid #2c2740;
  border-radius:6px; display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.pp-spritepreview { width:48px; height:48px; background:
  repeating-conic-gradient(#1a1626 0% 25%, #221e30 0% 50%) 0 0 / 12px 12px; border-radius:4px; }
/* Pixel editor modal */
.pp-pixmodal { position:fixed; inset:0; background:rgba(5,4,10,0.8); z-index:50;
  display:flex; align-items:center; justify-content:center; }
.pp-pixpanel { background:#1a1626; border:1px solid #3a3550; border-radius:8px; padding:16px;
  color:#d8d2ec; font:12px "Segoe UI", system-ui, sans-serif; }
.pp-pixcols { display:flex; gap:16px; align-items:flex-start; margin-top:8px; }
.pp-pixgrid { cursor:crosshair; border:1px solid #2c2740; border-radius:4px; }
.pp-pixside { display:flex; flex-direction:column; gap:6px; width:130px; }
.pp-pixpreview { background:
  repeating-conic-gradient(#1a1626 0% 25%, #221e30 0% 50%) 0 0 / 16px 16px;
  border:1px solid #2c2740; border-radius:4px; }
.pp-paletterow { display:flex; flex-wrap:wrap; gap:4px; margin-top:8px; align-items:center; }
.pp-swatch { width:22px; height:22px; border:1px solid #3a3550; border-radius:4px; cursor:pointer; }
.pp-swatch.pp-active { outline:2px solid #ffd166; }
.pp-framestrip { display:flex; flex-wrap:wrap; gap:4px; align-items:center; }
.pp-framethumb { width:32px; height:32px; background:#100e1a; border:1px solid #3a3550;
  border-radius:4px; cursor:pointer; }
.pp-framethumb.pp-active { border-color:#ffd166; }
.pp-portraitgrid { display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; margin-top:8px; }
.pp-portraitcell { background:#161226; border:1px solid #2c2740; border-radius:6px; padding:8px;
  display:flex; flex-direction:column; align-items:center; gap:5px; }
/* Quest Builder modal (questbuilder.ts) — reuses .pp-pixmodal's overlay,
   its own wider panel since this form has real content (dialog/quest/
   gating), not a pixel grid. */
.pp-questpanel { background:#1a1626; border:1px solid #3a3550; border-radius:8px; padding:16px;
  color:#d8d2ec; font:12px "Segoe UI", system-ui, sans-serif; width:min(900px, 92vw);
  max-height:88vh; display:flex; flex-direction:column; box-shadow:0 12px 40px rgba(0,0,0,0.6); }
.pp-questhead { display:flex; align-items:center; gap:10px; padding-bottom:12px; margin-bottom:12px;
  border-bottom:1px solid #2c2740; }
.pp-questclose { color:#8f87ad; font-size:13px; cursor:pointer; }
.pp-questclose:hover { color:#e8e2f4; }
.pp-questbody { display:flex; gap:16px; flex:1; min-height:0; overflow:hidden; }
.pp-questnav { width:170px; flex:none; display:flex; flex-direction:column; gap:2px; }
.pp-questnavitem { padding:8px 10px; border-radius:5px; font-size:12px; cursor:pointer; color:#bbb3d6; }
.pp-questnavitem:hover { background:#241f36; }
.pp-questnavitem.pp-active { background:#3d3556; color:#fff; font-weight:600; }
.pp-questcontent { flex:1; min-width:0; overflow-y:auto; padding-right:4px; }
.pp-questfield { margin-bottom:14px; }
.pp-questfieldlabel { color:#8f87ad; font-size:10px; font-weight:700; letter-spacing:0.5px;
  margin-bottom:5px; text-transform:uppercase; }
.pp-questfieldhint { color:#6a6485; font-size:10px; margin-top:4px; }
.pp-questcontent input[type=text], .pp-questcontent input[type=number], .pp-questcontent textarea,
.pp-questcontent select { width:100%; box-sizing:border-box; background:#100e1a; color:#e8e2f4;
  border:1px solid #3a3550; border-radius:4px; padding:7px 9px; font:12px "Segoe UI", system-ui, sans-serif; }
.pp-questcontent textarea { resize:vertical; font-family:"Segoe UI", system-ui, sans-serif; }
.pp-questavatars { display:flex; gap:8px; }
.pp-questavatar { width:44px; height:44px; border-radius:6px; display:flex; align-items:center;
  justify-content:center; background:#100e1a; border:1px solid #3a3550; cursor:pointer; }
.pp-questavatar.pp-active { background:#3d3556; border-color:#ffd166; }
.pp-questcolorrow { display:flex; align-items:center; gap:8px; }
.pp-questcolorrow input[type=color] { width:32px; height:32px; padding:0; border:none; background:none; }
.pp-queststages { display:flex; align-items:center; gap:8px; margin-bottom:14px; padding:8px 10px;
  background:#100e1a; border-radius:6px; border:1px solid #2c2740; }
.pp-queststages > span { color:#ffd166; font-size:10px; font-weight:700; }
.pp-questarrow { color:#3a3550 !important; font-weight:400 !important; }
.pp-questsegmented { display:flex; background:#100e1a; border:1px solid #3a3550; border-radius:6px;
  padding:2px; width:fit-content; }
.pp-questseg { padding:6px 14px; border-radius:5px; font-size:11px; cursor:pointer; color:#8f87ad; }
.pp-questseg.pp-active { background:#3d3556; color:#fff; font-weight:600; }
.pp-questrow { display:flex; align-items:center; gap:8px; margin-bottom:6px; }
.pp-questrow select { width:auto; flex:1; }
.pp-questrow input[type=number] { width:60px; flex:none; }
/* penscript editor (scripteditor.ts): highlight layer behind a transparent-
   text textarea. Both layers MUST share the exact same font/padding. */
.pp-codewrap { position:relative; overflow:hidden; resize:vertical; height:460px; min-height:160px;
  border:1px solid #3a3550; border-radius:4px; background:#0d0b14; display:flex; }
.pp-codewrap.pp-bad { border-color:#c84b6a; }
/* Line-number gutter: a plain <pre> of "1\n2\n3...", vertical-scroll-synced
   with the textarea via translateY. Its font/line-height/top-padding MUST
   match .pp-codehl/.pp-codeta exactly or numbers drift off their rows. */
.pp-codegutter { position:relative; flex:none; width:40px; overflow:hidden;
  background:#100e1a; border-right:1px solid #2c2740; }
.pp-codegutter-pre { margin:0; padding:10px 8px 10px 0; text-align:right; color:#4a4562;
  font:13px/19px Consolas, "Cascadia Mono", "Courier New", monospace; white-space:pre; user-select:none; }
.pp-codearea { position:relative; flex:1; min-width:0; overflow:hidden; }
.pp-codehl, .pp-codeta { font:13px/19px Consolas, "Cascadia Mono", "Courier New", monospace;
  padding:10px 12px; margin:0; white-space:pre; tab-size:2; }
.pp-codehl { position:absolute; top:0; left:0; color:#d4d4d4; pointer-events:none; min-width:100%; }
.pp-codeta { position:absolute; inset:0; width:100%; height:100%; background:transparent;
  color:transparent; caret-color:#e8e2f4; border:none; outline:none; resize:none; overflow:auto; }
.pp-codeta::selection { background:rgba(90,120,220,0.35); color:transparent; }
.pp-tk-comment { color:#6a9955; font-style:italic; }
.pp-tk-string { color:#ce9178; }
.pp-tk-number { color:#b5cea8; }
.pp-tk-keyword { color:#c586c0; }
.pp-tk-event { color:#4ec9b0; }
.pp-tk-builtin { color:#4fc1ff; }
.pp-tk-fn { color:#dcdcaa; }
.pp-tk-badfn { color:#dcdcaa; text-decoration:underline wavy #c84b6a; }
.pp-tk-field { color:#9cdcfe; }
.pp-tk-ident { color:#e8e2f4; }
.pp-tk-punct { color:#d4d4d4; }
/* Live compile/lint errors, anchored at their actual span (not just line-
   level) — layered on top of whatever color the token's kind already has. */
.pp-tk-err { text-decoration:underline wavy #ff5c72; text-decoration-thickness:1.4px;
  text-underline-offset:3px; }
.pp-tooltip { position:fixed; z-index:99; max-width:330px; background:#241f36;
  border:1px solid #5a5080; border-radius:6px; padding:8px 10px; color:#e8e2f4;
  font:11px/1.5 Consolas, monospace; white-space:pre-wrap; pointer-events:none;
  box-shadow:0 4px 16px rgba(0,0,0,0.5); }
`;

type TabId =
  | "rooms" | "elements" | "rules" | "behaviors" | "tiles" | "items" | "recipes"
  | "enemies" | "entities" | "taunts" | "achievements" | "music" | "game" | "campaign"
  | "macro" | "publish" | "sessions" | "reports";

// Electron loads from file://, so API calls need the real origin.
const API_BASE =
  location.protocol === "file:" ? "https://playpen.pages.dev" : "";
const PASS_KEY = "playpen.editorPass";
// Macro drafts are editor-only planning notes — never content, never
// published, never merged. Same precedent as PASS_KEY: a bare localStorage
// key, not routed through ContentStore's overlay/publish system.
const MACRO_DRAFTS_KEY = "playpen.macroDrafts";
// Same editor-only-localStorage precedent as MACRO_DRAFTS_KEY — a saved
// filter is a personal view preference, not content.
const MACRO_FILTER_PRESETS_KEY = "playpen.macroFilterPresets";

/** The six content axes a room can "use": what the macro matrix's columns
 *  and the macrodesign.csv export both group by. */
type MacroCat = "enemy" | "character" | "tile" | "entity" | "item" | "recipe";

/** One planned add/remove on the macro matrix. Not content — toggling one
 *  doesn't place anything in a room, it's a note-to-self that something
 *  should be. `op` is relative to LIVE presence at the time it was made;
 *  the changes panel re-checks live presence every render to tell "done". */
interface MacroChange {
  id: string;
  roomId: string;
  cat: MacroCat;
  key: string;
  op: "+" | "-";
  note: string;
}
interface MacroDraft {
  id: string;
  name: string;
  createdAt: number;
  changes: MacroChange[];
}

/** A saved column-visibility filter for the macro matrix — which columns
 *  ("cat:key" strings) show. Purely a view preference: never affects what
 *  a draft's changes mean or what the CSV export contains. */
interface MacroFilterPreset {
  id: string;
  name: string;
  cols: string[];
}

const MACRO_CAT_META: Record<MacroCat, { label: string; accent: string; tab?: TabId }> = {
  enemy: { label: "ENEMIES", accent: "#c84b6a", tab: "enemies" },
  // NPCs aren't their own content tab (they're per-room entities) — the only
  // jump target for a character column is the room it's focused on.
  character: { label: "CHARACTERS", accent: "#e8a2b4" },
  tile: { label: "TILES", accent: "#7a6f9b", tab: "tiles" },
  entity: { label: "ENTITIES", accent: "#e8b04b", tab: "entities" },
  item: { label: "ITEMS", accent: "#5ad1a5", tab: "items" },
  recipe: { label: "RECIPES", accent: "#c586c0", tab: "recipes" },
};
const MACRO_CAT_ORDER: MacroCat[] = ["enemy", "character", "tile", "entity", "item", "recipe"];
const MACRO_CAT_SINGULAR: Record<MacroCat, string> = {
  enemy: "Enemy", character: "Character", tile: "Tile",
  entity: "Entity", item: "Item", recipe: "Recipe",
};

/** One-line human read of what a room-progress quest watches, for the macro
 *  tab's quest panel (the Quest Builder owns the editing side). */
function describeRoomQuest(rq: RoomQuest): string {
  if (rq.enemyId) return `every ${rq.enemyId} destroyed`;
  if (rq.entityType) return `every ${rq.entityType} ${rq.entityField ?? "open"}`;
  if (rq.tileId) return `every ${rq.tileId} tile transformed`;
  return "progress";
}

/** A quest authored on an NPC in a room. Deliberately NOT its own column
 *  group (Sean's call): a quest belongs to the cast member who gives it, so
 *  it renders as a state ON that character's cell — a "?" marker, the same
 *  one the game itself draws over an open trade. */
interface MacroQuest {
  kind: "trade" | "roomProgress";
  wantsItem?: string;
  wantsCount?: number;
  /** roomProgress: which room's progress it watches, and what it watches. */
  tracks?: { roomId: string; what: string };
  rewardItems: { item: string; count: number }[];
  rewardRecipes: string[];
  /** Which of the four dialog stages are actually written. */
  dialogStages: string[];
}

interface MacroCol { key: string; label: string; }
interface MacroRoomRow {
  roomId: string;
  name: string;
  order: number;
  present: Record<MacroCat, Set<string>>;
  /** npcId -> the quest that NPC gives in THIS room, if any. */
  quests: Map<string, MacroQuest>;
}
interface MacroMatrix {
  cols: Record<MacroCat, MacroCol[]>;
  rows: MacroRoomRow[];
  /** npcId -> avatar/color, for drawing a real NPC icon in the header
   *  (first entity carrying that npcId across all rooms wins). */
  npcMeta: Map<string, { avatar: NpcAvatar; color: string }>;
  /** itemId -> earliest campaign order the player can actually GET one
   *  (pickup / source / converter output / quest reward / checkpoint
   *  loadout). Deliberately excludes a quest's own `wants` — that's the ask,
   *  not a source, and counting it would make every quest look satisfiable
   *  in its own room. */
  itemSourceOrder: Map<string, number>;
  /** recipeId -> earliest campaign order it's taught (note or reward), for
   *  the craftable half of the same question. */
  recipeOrder: Map<string, number>;
}

interface ListSpec {
  file: string;
  list: () => Record<string, unknown>[];
  setList: (l: Record<string, unknown>[]) => void;
  template: () => Record<string, unknown>;
  label: (item: Record<string, unknown>) => string;
  /** Draw a 24x24 thumbnail for a list row. */
  thumb?: (item: Record<string, unknown>, ctx: CanvasRenderingContext2D) => void;
  /** Show the custom-sprite panel (upload / pixel editor / clear). */
  sprites?: boolean;
  spriteSize?: number;
  /** Draw the procedural art at `size` — used to seed the pixel editor. */
  procedural?: (item: Record<string, unknown>, ctx: CanvasRenderingContext2D, size: number) => void;
  /** Extra panel content below the auto-form (behavior attachments etc). */
  extras?: (item: Record<string, unknown>) => HTMLElement | null;
  /** Field keys handled entirely by `extras` (or otherwise unsuitable for a
   *  plain text input, e.g. a multi-hundred-KB base64 data URI) — hidden
   *  from both schemaForm and the autoForm fallback. */
  hiddenKeys?: string[];
  /** Full field schema: renders EVERY field the type supports (schemaForm),
   *  with a plain autoForm appended for any extra keys the entry carries. */
  schema?: FieldSpec[];
}

let styleEl: HTMLStyleElement | null = null;
let activeShell: EditorShell | null = null;
/** Unique <datalist> ids for attachmentsWidget instances (one widget can
 *  render per tab-switch; ids must stay unique document-wide). */
let datalistCounter = 0;

export function openEditor(root: HTMLElement, store: ContentStore, game: Game): void {
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.textContent = CSS;
    document.head.append(styleEl);
  }
  activeShell = new EditorShell(root, store, game);
  activeShell.render();
}

/** Rebuild the editor from scratch on the same tab — after pulling in
 *  someone else's publish, nothing (room editor included) may keep holding
 *  the pre-sync content objects. */
function reopenEditor(root: HTMLElement, store: ContentStore, game: Game, tab: TabId): void {
  closeEditor(root);
  openEditor(root, store, game);
  activeShell?.showTab(tab);
}

export function closeEditor(root: HTMLElement): void {
  stopEffectsPreview();
  stopLooksPreview();
  activeShell?.dispose();
  root.replaceChildren();
  activeShell = null;
}

class EditorShell {
  private tab: TabId = "rooms";
  private bodyEl!: HTMLElement;
  private roomEditor: RoomEditor;
  private selectedIndex = 0;
  private macroDraftId: string | null = null;
  private macroFocus: { roomId: string; cat: MacroCat; key: string } | null = null;
  private macroFilterOpen = false;
  /** null = no filter (every column shows) — the default, unchanged-behavior
   *  state. Once set, stays applied even if the rail is closed again, so
   *  closing it to reclaim width doesn't lose the filter. */
  private macroFilterSelection: Set<string> | null = null;
  private macroActiveFilterPresetId: string | null = null;

  constructor(
    private root: HTMLElement,
    private store: ContentStore,
    private game: Game
  ) {
    this.roomEditor = new RoomEditor(store, (roomId, startAt) => {
      // Close editor and boot straight into the room being edited.
      const evt = new KeyboardEvent("keydown", { ctrlKey: true, shiftKey: true, code: "KeyE" });
      window.dispatchEvent(evt);
      this.game.setContent(this.store.content);
      this.game.newRun(roomId);
      if (startAt) {
        // "Start Test From Here" — spawn at a specific checkpoint instead of
        // the room's spawn entity, and make it the respawn point too, or
        // dying mid-test would bounce back to the room's actual start.
        this.game.player.placeFeetAt(startAt.x, startAt.y);
        this.game.state.checkpoint = { roomId, x: startAt.x, y: startAt.y };
        // The checkpoint's authored loadout is an editor-only convenience —
        // gear up for testing the area ahead — never a real-respawn effect
        // (see game.ts's checkpoint-touch handler, which deliberately never
        // carries it). Applied here explicitly instead.
        this.game.state.applyLoadout(startAt.loadout);
      }
    });
    this.stopSync = startLiveSync(store, {
      autoApply: false,
      onPending: (p) => this.showIncoming(p),
    });
  }

  /** Other people's publishes: announced in a banner, pulled in on request
   *  (the editor holds too much open state to swap content under it). */
  private stopSync: () => void;
  private incomingEl: HTMLElement | null = null;

  dispose(): void {
    this.stopSync();
    this.incomingEl?.remove();
    this.roomEditor.dispose();
  }

  showTab(tab: TabId): void {
    this.tab = tab;
    this.render();
  }

  private showIncoming(p: PendingSync): void {
    this.incomingEl?.remove();
    const bar = el("div", {
      style: "position:fixed;top:44px;left:50%;transform:translateX(-50%);z-index:60;" +
        "background:#1c2a24;color:#e8fff0;border:1px solid #2c5140;border-radius:6px;" +
        "padding:6px 10px;font:12px monospace;display:flex;gap:8px;align-items:center;max-width:90vw",
    },
      el("span", {}, describeIncoming(p).replace(/ It's in your view now.*$/, "")),
      el("button", {
        className: "pp-btn pp-primary",
        onclick: () => {
          bar.remove();
          if (!this.store.applySync(p)) {
            toast("You edited since — checking again in a moment.", false);
            return;
          }
          this.game.setContent(this.store.content);
          if (p.collisions.length) {
            notice(`⚠ Both you and ${p.meta.by || "they"} changed: ${p.collisions.map((c) => c.label).join(", ")} — yours kept; publishing will ask.`, { warn: true, ms: 12000 });
          }
          reopenEditor(this.root, this.store, this.game, this.tab);
        },
      }, "Pull in"),
      el("button", { className: "pp-btn", onclick: () => bar.remove() }, "Later")
    );
    this.incomingEl = bar;
    document.body.append(bar);
  }

  render(): void {
    const c = this.store.content;
    const tabs: TabId[] = [
      "rooms", "elements", "rules", "behaviors", "tiles", "items", "recipes",
      "enemies", "entities", "taunts", "achievements", "music", "game", "campaign",
      "macro", "publish", "sessions", "reports",
    ];
    this.bodyEl = el("div", { className: "pp-body" });
    const shell = el(
      "div", { className: "pp-editor" },
      el("div", { className: "pp-topbar" },
        el("span", { className: "pp-title" }, `PlayPen Editor ${isElectron() ? "(disk)" : "(browser overlay)"}`),
        ...tabs.map((t) =>
          el("button", {
            className: "pp-tab" + (t === this.tab ? " pp-active" : ""),
            onclick: () => {
              this.tab = t;
              this.selectedIndex = 0;
              this.render();
            },
          }, t)
        ),
        el("span", { style: "flex:1" }),
        el("button", { className: "pp-btn", onclick: () => this.exportAll() }, "Export JSON"),
        el("button", { className: "pp-btn", onclick: () => this.importAll() }, "Import JSON"),
        el("button", {
          className: "pp-btn",
          title: "One row per campaign room; one column per enemy/character/tile/entity/item/recipe — import into Google Sheets",
          onclick: () => this.exportMacrodesignCsv(),
        }, "Export macrodesign.csv"),
        el("span", { className: "pp-hint" }, "Ctrl+Shift+E to close")
      ),
      this.bodyEl
    );
    this.root.replaceChildren(shell);
    void c;
    this.renderTab();
  }

  private renderTab(): void {
    this.bodyEl.replaceChildren();
    const c = this.store.content;
    switch (this.tab) {
      case "rooms":
        this.bodyEl.append(this.roomEditor.mount());
        break;
      case "elements":
        this.renderListTab({
          file: "elements.json",
          list: () => c.elements as unknown as Record<string, unknown>[],
          setList: (l) => (c.elements = l as never),
          template: () => ({ id: "new_element", name: "New Element", color: "#888888" }),
          label: (t) => String(t.id),
          thumb: (t, ctx) => {
            ctx.fillStyle = String(t.color ?? "#888");
            ctx.beginPath();
            ctx.arc(12, 12, 8, 0, Math.PI * 2);
            ctx.fill();
          },
        });
        break;
      case "rules":
        this.renderListTab({
          file: "rules.json",
          list: () => c.rules as unknown as Record<string, unknown>[],
          setList: (l) => (c.rules = l as never),
          template: () => ({
            id: "new_rule",
            rule: "fire + flammable -> ignite",
            note: "actor + target -> effect. Target = element id or property (flammable/brittle/conductive). " +
              "Effects: ignite melt extinguish dissolve freeze shatter energize ignite_self fizzle",
          }),
          label: (t) => String(t.rule ?? `${t.actor} + ${t.target || t.targetProperty} -> ${t.effect}`),
        });
        break;
      case "behaviors":
        this.renderBehaviorsTab();
        break;
      case "tiles":
        this.renderListTab({
          file: "tiles.json",
          list: () => c.tiles as unknown as Record<string, unknown>[],
          setList: (l) => (c.tiles = l as never),
          template: () => ({
            id: "new_tile", char: "?", name: "New Tile", style: "block",
            solid: true, color: "#888888",
          }),
          label: (t) => `${t.char}  ${t.id}`,
          schema: TILE_SCHEMA,
          extras: (item) => el("div", {}, this.attachmentsWidget(item, "tile"), this.effectsWidget(item, "tile")),
          thumb: (t, ctx) => {
            ctx.scale(1.5, 1.5);
            drawTile(ctx, t as unknown as TileDef, 0, 0, 0);
          },
          sprites: true,
          spriteSize: 16,
          procedural: (t, ctx, size) => {
            ctx.scale(size / 16, size / 16);
            drawTile(ctx, { ...(t as unknown as TileDef), sprite: undefined, spriteFrames: undefined }, 0, 0, 0);
          },
        });
        break;
      case "items":
        this.renderListTab({
          file: "items.json",
          list: () => c.items as unknown as Record<string, unknown>[],
          setList: (l) => (c.items = l as never),
          template: () => ({
            id: "new_item", name: "New Item", kind: "material", shape: "ball",
            color: "#888888", description: "",
          }),
          label: (t) => `${t.id} (${t.kind})`,
          schema: ITEM_SCHEMA,
          extras: (item) => el("div", {}, this.attachmentsWidget(item, "item"), this.effectsWidget(item, "item")),
          thumb: (t, ctx) => drawItemIcon(ctx, t as unknown as ItemDef, 12, 12, 1.3),
          sprites: true,
          spriteSize: 16,
          procedural: (t, ctx, size) =>
            drawItemIcon(
              ctx,
              { ...(t as unknown as ItemDef), sprite: undefined, spriteFrames: undefined },
              size / 2, size / 2, size / 14
            ),
        });
        break;
      case "recipes":
        this.renderListTab({
          file: "recipes.json",
          list: () => c.recipes as unknown as Record<string, unknown>[],
          setList: (l) => (c.recipes = l as never),
          template: () => ({
            id: "recipe_new", inputs: ["", ""], output: "", flavor: "",
          }),
          label: (t) => String(t.id),
        });
        break;
      case "enemies":
        this.renderListTab({
          file: "enemies.json",
          list: () => c.enemies as unknown as Record<string, unknown>[],
          setList: (l) => (c.enemies = l as never),
          template: () => ({
            id: "new_enemy", name: "New Enemy",
            width: 16, height: 14, color: "#c84b6a", eyeColor: "#2a1020",
            speed: 50, damage: 1, stunnable: true,
            behaviors: [
              "hazardReactions",
              { id: "elementReactions", params: { reactions: {
                fire: "none", water: "none", ice: "stun",
                spark: "none", metal: "knockback", lava: "kill",
              } } },
              { id: "stunCycle", params: { wakeTo: "patrol" } },
              "patrolRoute", "groundedMove", "trappable",
            ],
          }),
          label: (t) => String(t.id),
          schema: ENEMY_SCHEMA,
          extras: (item) => this.attachmentsWidget(item, "enemy"),
          thumb: (t, ctx) => {
            const d = t as unknown as EnemyDef;
            const s = 18 / Math.max(d.width || 16, d.height || 16);
            ctx.translate((24 - d.width * s) / 2, (24 - d.height * s) / 2);
            ctx.scale(s, s);
            drawBlob(ctx, 0, 0, d.width || 16, d.height || 16,
              d.color || "#888", d.eyeColor || "#000", 1, { sprite: d });
          },
          sprites: true,
          spriteSize: 16,
          procedural: (t, ctx, size) => {
            const d = t as unknown as EnemyDef;
            const w = d.width || 16;
            const h = d.height || 16;
            const s = size / Math.max(w, h);
            ctx.translate((size - w * s) / 2, size - h * s);
            ctx.scale(s, s);
            drawBlob(ctx, 0, 0, w, h, d.color || "#888", d.eyeColor || "#000", 1);
          },
        });
        break;
      case "entities":
        this.renderListTab({
          file: "entities.json",
          list: () => c.entityTypes as unknown as Record<string, unknown>[],
          setList: (l) => (c.entityTypes = l as never),
          template: () => ({ id: "new_entity", width: 16, height: 16 }),
          label: (t) => `${t.id} (${t.width}×${t.height})`,
          schema: ENTITY_TYPE_SCHEMA,
          extras: (item) => this.attachmentsWidget(item, "entity"),
          sprites: true,
          spriteSize: 16,
          // Entities are drawn stateful in-room (see drawEntitySprite); the
          // seed here is just an empty grid at the def's footprint aspect.
          procedural: () => {},
        });
        break;
      case "taunts":
        this.renderListTab({
          file: "taunts.json",
          list: () => c.taunts as unknown as Record<string, unknown>[],
          setList: (l) => (c.taunts = l as never),
          template: () => ({
            id: "taunt_new", trigger: "death", cooldownMs: 8000, chance: 1,
            lines: ["..."],
          }),
          label: (t) => `${t.id} (${t.trigger})`,
        });
        break;
      case "achievements":
        this.renderListTab({
          file: "achievements.json",
          list: () => c.achievements as unknown as Record<string, unknown>[],
          setList: (l) => (c.achievements = l as never),
          template: () => ({
            id: "new_achievement", name: "New Achievement",
            description: "", hidden: false,
            trigger: "counter", counter: "burns", count: 1,
            wardenLine: "Noted. Filed. Judged.", emotion: "smug",
          }),
          label: (t) => `${t.hidden ? "◈ " : ""}${t.id}`,
        });
        break;
      case "music":
        this.renderListTab({
          file: "tracks.json",
          list: () => c.tracks as unknown as Record<string, unknown>[],
          setList: (l) => (c.tracks = l as never),
          template: () => ({ id: `track_${Date.now()}`, name: "New Track", dataUrl: "" }),
          label: (t) =>
            `${c.game.audio.defaultTrackId === t.id ? "★ " : ""}${t.name}` +
            (t.dataUrl ? "" : " (no audio yet)"),
          schema: [
            { key: "id", kind: "string", req: true },
            { key: "name", kind: "string", req: true },
          ],
          hiddenKeys: ["dataUrl"],
          extras: (item) => this.musicPanel(item),
        });
        break;
      case "game": {
        const panel = el("div", { className: "pp-panel" });
        panel.append(
          el("p", { className: "pp-hint" },
            "Global tuning: player feel, camera, juice, rules, audio. Changes apply on save."),
          autoForm(c.game as unknown as Record<string, unknown>, () => {}, SPRITE_KEYS, undefined, fieldOptionsFor(c)),
          el("div", { className: "pp-sidehead", style: "margin-top:14px" }, "Player sprite"),
          this.spritePanel(
            c.game.player as unknown as Record<string, unknown>,
            "Player", 16, () => this.renderTab(),
            (ctx, size) => {
              const p = c.game.player;
              const s = size / Math.max(p.width, p.height);
              ctx.translate((size - p.width * s) / 2, size - p.height * s);
              ctx.scale(s, s);
              drawBlob(ctx, 0, 0, p.width, p.height, p.color, p.eyeColor, 1);
            }
          ),
          el("div", { className: "pp-sidehead", style: "margin-top:14px" }, "Warden portraits"),
          el("p", { className: "pp-hint" },
            "One face per emotion. Taunts pick their face via their 'emotion' field (taunts tab)."),
          this.portraitGrid(),
          el("div", { className: "pp-btnrow" },
            el("button", {
              className: "pp-btn pp-primary",
              onclick: async () => {
                await this.store.saveFile("game.json", c.game);
                this.game.setContent(this.store.content);
                toast("Saved game.json");
              },
            }, "Save game config")
          )
        );
        this.bodyEl.append(panel);
        break;
      }
      case "campaign":
        this.renderCampaignTab();
        break;
      case "macro":
        this.renderMacroTab();
        break;
      case "publish":
        this.renderPublishTab();
        break;
      case "sessions": {
        const panel = el("div", { className: "pp-panel" });
        renderSessionsTab(panel, c, API_BASE, PASS_KEY);
        this.bodyEl.append(panel);
        break;
      }
      case "reports": {
        const panel = el("div", { className: "pp-panel" });
        renderReportsTab(panel, API_BASE, PASS_KEY);
        this.bodyEl.append(panel);
        break;
      }
    }
  }

  /** Push the current content to every player (password-gated, versioned). */
  private renderPublishTab(): void {
    const summaryLines = (lines: string[]): HTMLElement =>
      el("div", { style: "font-family:monospace;font-size:11px;white-space:pre-wrap" },
        ...(lines.length === 0
          ? [el("div", { className: "pp-hint" }, "no content changes")]
          : lines.map((l) => el("div", {}, l))));
    const panel = el("div", { className: "pp-panel" });
    const pub = this.store.publishedInfo;
    panel.append(
      el("p", { className: "pp-hint" },
        "Publishing pushes THIS editor's current content to all players at " +
        "playpen.pages.dev (they get it on their next page load). " +
        "Every publish is kept in history and can be restored."),
      el("p", { className: "pp-hint" },
        pub
          ? `This session loaded published version ${pub.id} (${pub.publishedAt})${pub.note ? ` — "${pub.note}"` : ""}.`
          : "This session loaded no published version (bundled/local content only).")
    );

    const rb = this.store.rebaseInfo;
    if (rb?.ok) {
      panel.append(
        el("p", { className: "pp-hint", style: "color:#9be8b0" },
          rb.absorbed
            ? `Your local draft was already fully published — cleared it and loaded live ${rb.to}.`
            : `Newer publish ${rb.to} merged into your local draft on load (your edits win anything you both touched).`),
        ...(rb.incoming.length ? [summaryLines(rb.incoming)] : [])
      );
    } else if (rb && !rb.ok) {
      panel.append(el("p", { className: "pp-hint", style: "color:#ffd166" },
        `⚠ Live moved to ${rb.to} but your draft's base ${rb.from} is gone from history, so newer ` +
        "published changes couldn't be merged in — your draft is showing its own copy of everything."));
    }

    if (this.store.overlayFileNames.length > 0) {
      panel.append(
        el("div", {
          style: "background:#3a2a1e;border:1px solid #7a5638;border-radius:4px;padding:8px;margin:8px 0",
        },
          el("p", { style: "margin:0 0 6px;color:#ffd166" },
            this.store.draftBaseId
              ? "This browser has a local editing draft. Newer publishes merge into it automatically " +
                "on reload; only what you changed overrides them. Clear it to discard your unpublished edits."
              : `⚠ This browser has an old-format local draft overriding: ${this.store.overlayFileNames.join(", ")}. ` +
                "It predates merge tracking, so it masks newer publishes wholesale. If its work is already " +
                "published, clear it below."),
          el("button", {
            className: "pp-btn",
            onclick: () => {
              if (!confirm(
                "Clear this browser's local editing draft? Unsaved/uncommitted edits to " +
                `${this.store.overlayFileNames.join(", ")} will revert to published/bundled content. ` +
                "This reloads the page."
              )) return;
              this.store.clearOverlay();
              location.reload();
            },
          }, "clear local draft")
        )
      );
    }

    const passInput = el("input", {
      type: "password",
      placeholder: "editor password",
      value: localStorage.getItem(PASS_KEY) ?? "",
    });
    const noteInput = el("input", {
      type: "text", placeholder: "what changed? (optional note)",
    });
    const form = el("div", { className: "pp-form" },
      el("div", { className: "pp-row" }, el("label", {}, "password"), passInput),
      el("div", { className: "pp-row" }, el("label", {}, "note"), noteInput),
    );
    panel.append(form);

    const historyEl = el("div", { style: "margin-top:14px" });
    const auth = () => {
      const p = passInput.value.trim();
      localStorage.setItem(PASS_KEY, p);
      return { "x-editor-password": p, "content-type": "application/json" };
    };

    const loadHistory = async () => {
      historyEl.replaceChildren(el("p", { className: "pp-hint" }, "loading history..."));
      try {
        const res = await fetch(`${API_BASE}/api/content/versions`, { headers: auth() });
        if (res.status === 401) {
          historyEl.replaceChildren(el("p", { className: "pp-hint" }, "wrong password — history hidden"));
          return;
        }
        const data = await res.json() as {
          liveId: string | null;
          versions: {
            id: string; at: string; note: string; bytes: number;
            merged?: boolean; changes?: string[];
          }[];
        };
        historyEl.replaceChildren(
          el("div", { className: "pp-sidehead" }, "Version history")
        );
        if (data.versions.length === 0) {
          historyEl.append(el("p", { className: "pp-hint" }, "no versions published yet"));
        }
        data.versions.forEach((v, vi) => {
          const isLive = v.id === data.liveId;
          const prev = data.versions[vi + 1];
          const detailEl = el("div", { style: "display:none;margin:2px 0 6px 18px" });
          const row = el("div", { className: "pp-row", style: "display:flex;gap:8px;align-items:center;margin:4px 0" },
            el("span", { style: `font-family:monospace;${isLive ? "color:#9be8b0" : ""}` },
              `${isLive ? "● " : ""}${v.id}`),
            el("span", { className: "pp-hint", style: "flex:1" },
              `${new Date(v.at).toLocaleString()}${v.note ? ` — ${v.note}` : ""}` +
              `${v.merged ? " ⇄ merged" : ""} (${Math.round(v.bytes / 1024)}kb)`),
            isLive
              ? el("span", { className: "pp-hint" }, "live")
              : el("button", {
                  className: "pp-btn",
                  onclick: async () => {
                    if (!confirm(`Make ${v.id} live for all players?`)) return;
                    const r = await fetch(`${API_BASE}/api/content/restore`, {
                      method: "POST", headers: auth(),
                      body: JSON.stringify({ id: v.id }),
                    });
                    toast(r.ok ? `Restored ${v.id}` : "Restore failed", r.ok);
                    loadHistory();
                  },
                }, "restore")
          );
          // "what changed" — the compact summary stored at publish time, or
          // (for any two adjacent versions) a full structural diff on demand.
          if (v.changes || prev) {
            row.append(el("button", {
              className: "pp-btn",
              onclick: async () => {
                if (detailEl.style.display !== "none") {
                  detailEl.style.display = "none";
                  return;
                }
                detailEl.style.display = "block";
                if (v.changes && detailEl.childElementCount === 0) {
                  detailEl.append(summaryLines(v.changes));
                }
                if (!v.changes && prev) {
                  // Pre-changelog version: fetch both records and diff here.
                  detailEl.replaceChildren(el("p", { className: "pp-hint" }, "diffing…"));
                  try {
                    const [a, b] = await Promise.all([v.id, prev.id].map(async (id) => {
                      const r = await fetch(`${API_BASE}/api/content/versions?id=${id}`, { headers: auth() });
                      if (!r.ok) throw new Error();
                      return (await r.json() as { files: FileMap }).files;
                    }));
                    detailEl.replaceChildren(summaryLines(summarizeDiff(diffBundles(b, a), 60)));
                  } catch {
                    detailEl.replaceChildren(el("p", { className: "pp-hint" }, "couldn't fetch versions to diff"));
                  }
                }
              },
            }, "what changed"));
          }
          historyEl.append(row, detailEl);
        });
      } catch {
        historyEl.replaceChildren(el("p", { className: "pp-hint" },
          "couldn't reach the server (offline / local dev without functions)"));
      }
    };

    const reviewEl = el("div", { style: "margin-top:8px" });
    panel.append(
      el("div", { className: "pp-btnrow" },
        el("button", {
          className: "pp-btn pp-primary",
          onclick: async () => {
            if (!passInput.value.trim()) {
              toast("Enter the editor password first.", false);
              return;
            }
            if (!confirm("Publish current content to ALL players?")) return;
            const author = await ensureWhoAmI();
            if (author === null) return;
            let resolutions: Record<string, Resolution> = {};
            try {
              for (;;) {
                const res = await fetch(`${API_BASE}/api/content`, {
                  method: "POST",
                  headers: auth(),
                  body: JSON.stringify({
                    files: mergedFiles(this.store.allFiles()),
                    note: noteInput.value.trim(),
                    author,
                    // Lets the server 3-way merge if someone published since
                    // this draft's base, instead of clobbering their work.
                    baseId: this.store.publishBaseId(),
                    resolutions,
                  }),
                });
                const out = await res.json() as {
                  ok: boolean; id?: string; merged?: boolean; error?: string;
                  conflicts?: ConflictGroup[]; liveBy?: string | null;
                };
                if (res.status === 409 && out.conflicts?.length) {
                  // Both sides changed the same things: ask, per item.
                  const picked = await resolveConflicts(out.conflicts, out.liveBy ?? null);
                  if (!picked) return void toast("Nothing published.", false);
                  resolutions = { ...resolutions, ...picked };
                  continue;
                }
                toast(
                  out.ok
                    ? `Published ${out.id}${out.merged ? " (merged with a newer publish)" : ""}`
                    : `Failed: ${out.error}`,
                  out.ok
                );
                if (out.ok && out.id) {
                  await this.store.adoptPublished(out.id, !!out.merged, resolutions);
                  this.game.setContent(this.store.content);
                  // "Take theirs" may have changed what the editor shows.
                  reopenEditor(this.root, this.store, this.game, this.tab);
                }
                return;
              }
            } catch {
              toast("Couldn't reach the server.", false);
            }
          },
        }, "🚀 Publish to all players"),
        el("button", {
          className: "pp-btn",
          onclick: async () => {
            // What THIS publish would change vs. what players have right now.
            reviewEl.replaceChildren(el("p", { className: "pp-hint" }, "diffing against live…"));
            try {
              const res = await fetch(`${API_BASE}/api/content`, { cache: "no-store" });
              const live = res.ok ? (await res.json() as { id: string; files: FileMap }) : null;
              const draft = mergedFiles(this.store.allFiles()) as FileMap;
              const lines = summarizeDiff(diffBundles(live?.files ?? {}, draft), 60);
              reviewEl.replaceChildren(
                el("div", { className: "pp-sidehead" },
                  `Your draft vs live${live ? ` (${live.id})` : " (nothing published)"}`),
                summaryLines(lines)
              );
            } catch {
              reviewEl.replaceChildren(el("p", { className: "pp-hint" }, "couldn't reach the server"));
            }
          },
        }, "review changes"),
        el("button", { className: "pp-btn", onclick: () => loadHistory() }, "Load history")
      ),
      reviewEl,
      historyEl
    );
    this.bodyEl.append(panel);
    if (passInput.value) loadHistory();
  }

  private renderListTab(spec: ListSpec): void {
    const list = spec.list();
    if (this.selectedIndex >= list.length) this.selectedIndex = 0;
    const listEl = el("div", { className: "pp-list" });
    list.forEach((item, i) => {
      const row = el("div", {
        className: "pp-listitem" + (i === this.selectedIndex ? " pp-active" : ""),
        onclick: () => {
          this.selectedIndex = i;
          this.renderTab();
        },
      });
      if (spec.thumb) {
        const cv = el("canvas", { width: 24, height: 24, className: "pp-thumb" });
        try {
          spec.thumb(item, cv.getContext("2d")!);
        } catch { /* half-filled entries shouldn't break the list */ }
        row.append(cv);
      }
      row.append(el("span", {}, spec.label(item)));
      listEl.append(row);
    });
    listEl.append(
      el("div", { className: "pp-btnrow" },
        el("button", {
          className: "pp-btn",
          onclick: () => {
            list.push(spec.template());
            this.selectedIndex = list.length - 1;
            this.renderTab();
          },
        }, "+ add")
      )
    );

    const panel = el("div", { className: "pp-panel" });
    const item = list[this.selectedIndex];
    if (item) {
      const opts = fieldOptionsFor(this.store.content);
      const skip = [
        ...SPRITE_KEYS, "behaviors", ...(spec.hiddenKeys ?? []),
        ...(spec.schema?.map((s) => s.key) ?? []),
      ];
      panel.append(
        spec.schema ? schemaForm(item, spec.schema, () => {}, opts) : el("span", {}),
        autoForm(item, () => {}, skip, undefined, opts),
        spec.extras?.(item) ?? el("span", {}),
        spec.sprites ? this.spritesWithLooks(spec.file, item, (target, title) => this.spritePanel(
          target, title, spec.spriteSize ?? 16, () => this.renderTab(),
          spec.procedural ? (ctx, size) => spec.procedural!(item, ctx, size) : undefined
        )) : el("span", {}),
        el("div", { className: "pp-btnrow" },
          el("button", {
            className: "pp-btn pp-primary",
            onclick: async () => {
              await this.store.saveFile(spec.file, list);
              this.game.setContent(this.store.content);
              toast(`Saved ${spec.file}`);
            },
          }, `Save ${spec.file}`),
          el("button", {
            className: "pp-btn",
            onclick: () => {
              const copy = JSON.parse(JSON.stringify(item)) as Record<string, unknown>;
              copy.id = String(copy.id ?? "item") + "_copy";
              list.push(copy);
              this.selectedIndex = list.length - 1;
              this.renderTab();
            },
          }, "Duplicate"),
          el("button", {
            className: "pp-btn pp-danger",
            onclick: () => {
              if (!confirm("Delete this entry? (Remember to save)")) return;
              list.splice(this.selectedIndex, 1);
              this.selectedIndex = 0;
              this.renderTab();
            },
          }, "Delete")
        )
      );
    } else {
      panel.append(el("p", { className: "pp-hint" }, "Nothing here yet — add one."));
    }
    this.bodyEl.append(el("div", { className: "pp-cols" }, listEl, panel));
  }

  /**
   * The behavior library: named trigger→condition→action rule bundles
   * (content/behaviors.json) that tiles/items/enemies/entities attach.
   * Scalar fields + params get the auto-form; rules get a structured
   * per-rule builder (trigger dropdown + validated JSON for if/do); the
   * verb legend below is generated live from the engine registries.
   */
  /**
   * The behavior library: penscript scripts (content/behaviors.json) that
   * tiles/items/enemies/entities attach. Metadata gets a form; the script is
   * plain text in a monospace pane with live compile errors — no half-UI in
   * between. The reference legend below is generated live from the engine's
   * function registry, so a newly registered function shows up automatically.
   */
  private renderBehaviorsTab(): void {
    const c = this.store.content;
    const list = c.behaviors as unknown as Record<string, unknown>[];
    if (this.selectedIndex >= list.length) this.selectedIndex = 0;
    const listEl = el("div", { className: "pp-list" });
    list.forEach((item, i) => {
      listEl.append(
        el("div", {
          className: "pp-listitem" + (i === this.selectedIndex ? " pp-active" : ""),
          onclick: () => {
            this.selectedIndex = i;
            this.renderTab();
          },
        }, el("span", {}, `${item.id}${item.host ? ` (${item.host})` : ""}`))
      );
    });
    listEl.append(
      el("div", { className: "pp-btnrow" },
        el("button", {
          className: "pp-btn",
          onclick: () => {
            list.push({
              id: "newBehavior", name: "New Behavior", host: "enemy",
              description: "",
              script: [
                "// Top-level vars are this behavior's tweakable fields;",
                "// attachments can override their values per def.",
                "var speed = host.speed ?? 50;",
                "",
                "on tick {",
                "",
                "}",
              ],
            });
            this.selectedIndex = list.length - 1;
            this.renderTab();
          },
        }, "+ add")
      )
    );

    const panel = el("div", { className: "pp-panel", style: "max-width:1050px" });
    const item = list[this.selectedIndex];
    if (item) {
      const docId = String(item.id);
      const attachedBy = this.attachersOf(docId);
      const editorEl = createScriptEditor({
        source: scriptSource(item as never),
        onChange: (src) => {
          item.script = src.split("\n");
        },
        ctx: {
          allScripts: () => c.behaviors.map((b) => [b.id, scriptSource(b)] as [string, string]),
          fieldOverrides: (field) => this.overridesOf(docId, field),
        },
      });
      panel.append(
        autoForm(item, () => {}, ["script"], undefined, fieldOptionsFor(c)),
        el("p", { className: "pp-hint" },
          item.host === "global"
            ? "global tunables doc — nothing attaches it; the sims read its vars on room load"
            : attachedBy.length
              ? "attached by: " + attachedBy.join(" · ")
              : "attached by: nothing yet — add it on a tile/item/enemy/entity page"),
        el("div", { className: "pp-sidehead", style: "margin-top:10px" }, "script"),
        editorEl,
        el("hr"),
        el("p", { className: "pp-hint" },
          "events: " + TRIGGERS.map((t) => `on ${t}`).join(" · ")),
        el("p", { className: "pp-hint" },
          "built-ins: now · host.<field> · state (enemies) · lit (entities) · " +
          "player / home (moveToward targets) · halt (consume event) · return (end handler)"),
        el("p", { className: "pp-hint" }, "functions: " + knownFnNames().join(" · ")),
        el("p", { className: "pp-hint" },
          "Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) — undo/redo, up to 200 steps, independent of the browser's own undo"),
        el("div", { className: "pp-btnrow" },
          el("button", {
            className: "pp-btn pp-primary",
            onclick: async () => {
              await this.store.saveFile("behaviors.json", list);
              this.game.setContent(this.store.content);
              toast("Saved behaviors.json");
            },
          }, "Save behaviors.json"),
          el("button", {
            className: "pp-btn",
            onclick: () => {
              const copy = JSON.parse(JSON.stringify(item)) as Record<string, unknown>;
              copy.id = String(copy.id ?? "behavior") + "Copy";
              list.push(copy);
              this.selectedIndex = list.length - 1;
              this.renderTab();
            },
          }, "Duplicate"),
          el("button", {
            className: "pp-btn pp-danger",
            onclick: () => {
              if (!confirm("Delete this behavior? Anything attached to it stops doing it. (Remember to save)")) return;
              list.splice(this.selectedIndex, 1);
              this.selectedIndex = 0;
              this.renderTab();
            },
          }, "Delete")
        )
      );
    } else {
      panel.append(el("p", { className: "pp-hint" }, "Nothing here yet — add one."));
    }
    this.bodyEl.append(el("div", { className: "pp-cols" }, listEl, panel));
  }

  /** Every def (enemy/item/tile/entity type) whose attachments — explicit or
   *  legacy-derived — include this behavior. Powers "attached by". */
  private attachersOf(docId: string): string[] {
    const c = this.store.content;
    const out: string[] = [];
    const has = (atts: unknown, label: string) => {
      if (!Array.isArray(atts)) return;
      if (atts.some((a) => normalizeAttachment(a as never).id === docId)) out.push(label);
    };
    for (const e of c.enemies) has(enemyAttachments(e), e.id);
    for (const i of c.items) has(itemAttachments(i), i.id);
    for (const t of c.tiles) has(t.behaviors, t.id);
    for (const et of c.entityTypes) has(et.behaviors, et.id);
    return out;
  }

  /** Attachment param overrides of one field of this doc, as display lines
   *  ('spotter: "return"'). Powers the field tooltips. */
  private overridesOf(docId: string, field: string): string[] {
    const c = this.store.content;
    const out: string[] = [];
    const scan = (atts: unknown, label: string) => {
      if (!Array.isArray(atts)) return;
      for (const a of atts) {
        const ref = normalizeAttachment(a as never);
        if (ref.id === docId && ref.params && field in ref.params) {
          out.push(`${label}: ${JSON.stringify(ref.params[field])}`);
        }
      }
    };
    for (const e of c.enemies) scan(enemyAttachments(e), e.id);
    for (const i of c.items) scan(itemAttachments(i), i.id);
    for (const t of c.tiles) scan(t.behaviors, t.id);
    for (const et of c.entityTypes) scan(et.behaviors, et.id);
    return out;
  }

  /**
   * Behavior attachments on a def: an id-dropdown (same reference-field
   * datalist styling as schemaForm's dropsItem/burnsTo/etc — this widget is
   * wrapped in .pp-form specifically so it inherits that input styling
   * rather than looking like a bespoke control) picks WHICH behavior, kept
   * separate from a small params-only JSON row, instead of one combined
   * raw-JSON blob per attachment.
   */
  /** The Effects panel (src/studio/effects.ts) — the same one the Art Studio
   *  tile page mounts, so a fix lands in one place. Placed items only for
   *  items (the Spring); every tile. */
  private effectsWidget(item: Record<string, unknown>, kind: "tile" | "item"): HTMLElement {
    const def = item as unknown as TileDef & ItemDef;
    if (kind === "item" && def.placeType !== "spring") return el("span", {});
    return effectsPanel({
      content: this.store.content,
      subject: kind === "tile" ? { kind: "tile", def } : { kind: "item", def },
      save: async (file, data) => { await this.store.saveFile(file, data); this.game.setContent(this.store.content); },
      changed: () => this.renderTab(),
    });
  }

  private attachmentsWidget(
    def: Record<string, unknown>, host: "enemy" | "item" | "tile" | "entity"
  ): HTMLElement {
    const c = this.store.content;
    const wrap = el("div", { className: "pp-spritepanel pp-form", style: "display:block" });
    wrap.append(el("div", { className: "pp-sidehead" }, "behaviors (execution order)"));
    const derived =
      host === "enemy" ? enemyAttachments(def as unknown as EnemyDef)
      : host === "item" ? itemAttachments(def as unknown as ItemDef)
      : [];
    if (!Array.isArray(def.behaviors)) {
      wrap.append(
        el("p", { className: "pp-hint" },
          derived.length
            ? "derived from legacy fields: " +
              derived.map((a) => (typeof a === "string" ? a : a.id)).join(" → ")
            : "none attached"),
        el("button", {
          className: "pp-btn",
          onclick: () => {
            def.behaviors = JSON.parse(JSON.stringify(derived));
            this.renderTab();
          },
        }, "✎ customize")
      );
      return wrap;
    }
    const atts = def.behaviors as (string | { id: string; params?: unknown })[];
    const dlId = `pp-bhv-add-${host}-${++datalistCounter}`;
    const options = c.behaviors
      .filter((b) => !b.host || b.host === host)
      .map((b) => b.id);
    const datalist = el("datalist", { id: dlId }, ...options.map((o) => el("option", { value: o })));

    atts.forEach((att, i) => {
      const ref = typeof att === "string" ? { id: att, params: undefined } : att;
      const idInput = el("input", {
        type: "text", list: dlId, value: ref.id, style: "flex:1;min-width:120px",
        oninput: (e) => {
          const newId = (e.target as HTMLInputElement).value;
          const cur = typeof atts[i] === "string" ? undefined : (atts[i] as { params?: unknown }).params;
          atts[i] = cur !== undefined ? { id: newId, params: cur } : newId;
        },
      });
      const paramsInput = el("textarea", {
        rows: 1, className: "pp-json", style: "flex:1.4", placeholder: "{ }",
        value: ref.params !== undefined ? JSON.stringify(ref.params) : "",
        oninput: (e) => {
          const t = e.target as HTMLTextAreaElement;
          const raw = t.value.trim();
          const curId = typeof atts[i] === "string" ? (atts[i] as string) : (atts[i] as { id: string }).id;
          if (raw === "") {
            atts[i] = curId;
            t.classList.remove("pp-bad");
            return;
          }
          try {
            atts[i] = { id: curId, params: JSON.parse(raw) };
            t.classList.remove("pp-bad");
          } catch {
            t.classList.add("pp-bad");
          }
        },
      });
      wrap.append(
        el("div", { className: "pp-row", style: "display:flex;gap:6px;align-items:flex-start;margin:3px 0" },
          idInput, paramsInput,
          el("button", {
            className: "pp-tool",
            onclick: () => {
              if (i > 0) {
                [atts[i - 1], atts[i]] = [atts[i], atts[i - 1]];
                this.renderTab();
              }
            },
          }, "▲"),
          el("button", {
            className: "pp-tool",
            onclick: () => {
              if (i < atts.length - 1) {
                [atts[i + 1], atts[i]] = [atts[i], atts[i + 1]];
                this.renderTab();
              }
            },
          }, "▼"),
          el("button", {
            className: "pp-tool",
            onclick: () => {
              atts.splice(i, 1);
              this.renderTab();
            },
          }, "✕")
        )
      );
    });
    wrap.append(datalist);

    const addInput = el("input", { type: "text", list: dlId, placeholder: "add behavior…", style: "flex:1" });
    wrap.append(
      el("div", { className: "pp-row", style: "display:flex;gap:6px;margin-top:6px" },
        addInput,
        el("button", {
          className: "pp-btn",
          onclick: () => {
            const v = addInput.value.trim();
            if (!v) return;
            atts.push(v);
            addInput.value = "";
            this.renderTab();
          },
        }, "+ attach"),
        el("button", {
          className: "pp-btn", title: "remove the explicit list; fall back to legacy-derived",
          onclick: () => {
            delete def.behaviors;
            this.renderTab();
          },
        }, "↺ revert to derived")
      )
    );
    return wrap;
  }

  /** Upload / pixel-edit / clear custom art on any SpriteFields carrier. */
  private lookSel = new Map<string, string>();
  private styleSel = new Map<string, string>();

  /** The sprite panel, following the same strip of looks as the Art Studio's
   *  asset page (src/studio/looks.ts) — main art or any placement look. */
  private spritesWithLooks(
    file: string, item: Record<string, unknown>, panel: (target: Record<string, unknown>, title: string) => HTMLElement
  ): HTMLElement {
    const kind = { "tiles.json": "tile", "entities.json": "entity", "items.json": "item" }[file];
    const c = this.store.content;
    const key = `${kind}:${String(item.id)}`;
    const subject = kind ? lookSubject(c, key) : null;
    const asset = subject && buildAssets(this.store).find((a) => a.key === key);
    if (!subject || !asset) return panel(item, "Custom sprite");
    const save = async (f: string, data: unknown) => { await this.store.saveFile(f, data); this.game.setContent(this.store.content); };
    const selected = this.lookSel.get(key) ?? MAIN;
    // ownLooks: never hand the panel a shared built-in constant to edit.
    const look = selected === MAIN ? undefined : ownLooks(subject).find((l) => l.id === selected);
    const lookId = look ? selected : MAIN;
    const styleId = this.styleSel.get(`${key}|${lookId}`) ?? "";
    const style = styleId ? styleHolder(subject, lookId, true)?.randomStyles?.find((x) => x.id === styleId) : undefined;
    const ctx: LooksCtx = {
      asset, subject, content: c, selected: lookId, style: style ? styleId : "", noAlt: true, save,
      select: (id) => { this.lookSel.set(key, id); this.renderTab(); },
      selectStyle: (lk, id) => { this.lookSel.set(key, lk); this.styleSel.set(`${key}|${lk}`, id); this.renderTab(); },
      changed: () => this.renderTab(),
    };
    return el("div", {}, looksStrip(ctx), stylesRow(ctx) ?? "",
      panel((style ?? look ?? item) as Record<string, unknown>, style ? `Art for the random style “${style.name}”` : look ? `Art for “${look.name}”` : "Custom sprite"),
      whenCard(ctx));
  }

  private spritePanel(
    target: Record<string, unknown>,
    title: string,
    size: number,
    onChanged: () => void,
    procedural?: (ctx: CanvasRenderingContext2D, size: number) => void
  ): HTMLElement {
    const preview = el("canvas", { width: 48, height: 48, className: "pp-spritepreview" });
    const drawPreview = () => {
      const ctx = preview.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, 48, 48);
      const uri = currentFrame(target as { sprite?: string; spriteFrames?: string[] });
      if (!uri) return;
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, 48, 48);
      img.src = uri;
    };
    drawPreview();
    const frames = (target.spriteFrames as string[] | undefined)
      ?? (target.sprite ? [target.sprite as string] : []);
    const apply = (newFrames: string[], fps: number) => {
      // New frames from the editor no longer match an Aseprite import's
      // per-frame timing or source tag — drop both rather than leave them stale.
      delete target.spriteDurations;
      delete target.spriteBounds; // measured from the old art — the studio re-measures
      delete target.spriteSource;
      if (newFrames.length > 1) {
        target.spriteFrames = newFrames;
        target.spriteFps = fps;
        delete target.sprite;
      } else {
        target.sprite = newFrames[0];
        delete target.spriteFrames;
        delete target.spriteFps;
      }
      onChanged();
    };
    return el(
      "div", { className: "pp-spritepanel" },
      preview,
      el("span", { className: "pp-hint" },
        `${title} — ${frames.length > 1 ? frames.length + " frames" : frames.length === 1 ? "1 image" : "procedural (none set)"}`),
      el("button", {
        className: "pp-btn",
        onclick: () => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/png,image/gif,image/webp";
          input.onchange = () => {
            const f = input.files?.[0];
            if (!f) return;
            const r = new FileReader();
            r.onload = () => apply([r.result as string], 6);
            r.readAsDataURL(f);
          };
          input.click();
        },
      }, "Upload PNG"),
      el("button", {
        className: "pp-btn",
        onclick: () => {
          // The pixel editor round-trips through its own size×size grid.
          // Opening uploaded hi-res or vector art in it would silently
          // flatten the original on save — make that destructive step an
          // explicit choice, never a surprise (artist pipeline, 2026-08-12).
          const isVector = frames.some((f) => f.startsWith("data:image/svg"));
          const probe = frames[0] ? getImage(frames[0]) : null;
          const isHiRes = !!probe && (probe.naturalWidth > size || probe.naturalHeight > size);
          if (isVector || isHiRes) {
            const what = isVector ? "vector (SVG) art" : `${probe!.naturalWidth}×${probe!.naturalHeight} art`;
            if (!confirm(
              `This slot holds ${what}, but the pixel editor works on a ${size}×${size} grid.\n\n` +
              `Editing here will permanently flatten it to ${size}×${size} pixels when saved. ` +
              `To keep the original, cancel and edit it in your own app instead.\n\nFlatten and edit anyway?`
            )) return;
          }
          // No custom art yet? Start from the procedural sprite, not a blank.
          const seed =
            frames.length === 0 && procedural
              ? [rasterize(size, (ctx) => procedural(ctx, size))]
              : frames;
          openPixelEditor({
            title: `${title} (${size}x${size})`,
            size,
            frames: seed,
            fps: (target.spriteFps as number) ?? 6,
            multiFrame: true,
            onSave: apply,
          });
        },
      }, "Pixel editor"),
      el("button", {
        className: "pp-btn pp-danger",
        onclick: () => {
          delete target.sprite;
          delete target.spriteFrames;
          delete target.spriteFps;
          delete target.spriteDurations;
          delete target.spriteBounds;
          delete target.spriteSource;
          onChanged();
        },
      }, "Clear")
    );
  }

  /**
   * Upload/replace/preview panel for one music track (music tab). Uploading
   * again on an EXISTING track overwrites its dataUrl in place, keeping the
   * id/name (and every room that references it) untouched — that's the
   * whole reason the clip lives separately from the id: swapping a
   * placeholder for the real thing later never means re-pointing rooms.
   */
  private musicPanel(item: Record<string, unknown>): HTMLElement {
    const c = this.store.content;
    const hasAudio = !!item.dataUrl;
    const isDefault = c.game.audio.defaultTrackId === item.id;
    const preview = hasAudio
      ? (el("audio", { controls: true, style: "width:100%;margin:6px 0" }) as HTMLAudioElement)
      : null;
    if (preview) preview.src = item.dataUrl as string;
    return el(
      "div", { className: "pp-spritepanel" },
      preview ?? el("span", { className: "pp-hint" }, "No audio uploaded yet"),
      el("div", { className: "pp-btnrow" },
        el("button", {
          className: "pp-btn",
          onclick: () => {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "audio/mpeg,audio/mp3,audio/*";
            input.onchange = () => {
              const f = input.files?.[0];
              if (!f) return;
              const r = new FileReader();
              r.onload = () => {
                item.dataUrl = r.result as string;
                toast(hasAudio ? "Audio replaced (remember to save)" : "Audio uploaded (remember to save)");
                this.renderTab();
              };
              r.readAsDataURL(f);
            };
            input.click();
          },
        }, hasAudio ? "Replace audio" : "Upload audio"),
        el("button", {
          className: "pp-btn" + (isDefault ? " pp-primary" : ""),
          disabled: isDefault,
          onclick: async () => {
            c.game.audio.defaultTrackId = item.id as string;
            await this.store.saveFile("game.json", c.game);
            this.game.setContent(this.store.content);
            toast(`"${item.name}" is now the default track for new rooms`);
            this.renderTab();
          },
        }, isDefault ? "★ Default track" : "Set as default")
      )
    );
  }

  /** Per-emotion Warden portrait manager (game tab). */
  private portraitGrid(): HTMLElement {
    const c = this.store.content;
    const ant = c.game.antagonist;
    const grid = el("div", { className: "pp-portraitgrid" });
    for (const emotion of EMOTIONS) {
      const cv = el("canvas", { width: 64, height: 64 });
      const draw = () => {
        const ctx = cv.getContext("2d")!;
        ctx.clearRect(0, 0, 64, 64);
        drawWardenPortrait(ctx, emotion, ant.color, 0, 0, 64, ant.portraits?.[emotion]);
      };
      draw();
      grid.append(
        el("div", { className: "pp-portraitcell" },
          cv,
          el("span", { className: "pp-hint" }, emotion),
          el("div", { className: "pp-btnrow", style: "margin-top:0" },
            el("button", {
              className: "pp-btn",
              onclick: () =>
                openPixelEditor({
                  title: `Warden — ${emotion} (32x32)`,
                  size: 32,
                  frames: [
                    ant.portraits?.[emotion] ??
                      rasterize(32, (ctx) => drawWardenPortrait(ctx, emotion, ant.color, 0, 0, 32)),
                  ],
                  fps: 6,
                  multiFrame: false,
                  onSave: (frames) => {
                    ant.portraits = ant.portraits ?? {};
                    ant.portraits[emotion] = frames[0];
                    this.renderTab();
                  },
                }),
            }, "edit"),
            el("button", {
              className: "pp-btn",
              onclick: () => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = "image/png,image/gif,image/webp";
                input.onchange = () => {
                  const f = input.files?.[0];
                  if (!f) return;
                  const r = new FileReader();
                  r.onload = () => {
                    ant.portraits = ant.portraits ?? {};
                    ant.portraits[emotion] = r.result as string;
                    this.renderTab();
                  };
                  r.readAsDataURL(f);
                };
                input.click();
              },
            }, "png"),
            el("button", {
              className: "pp-btn pp-danger",
              onclick: () => {
                if (ant.portraits) delete ant.portraits[emotion];
                this.renderTab();
              },
            }, "✕")
          )
        )
      );
    }
    return grid;
  }

  private renderCampaignTab(): void {
    const c = this.store.content;
    const panel = el("div", { className: "pp-panel" });
    panel.append(el("p", { className: "pp-hint" },
      "Room order for a run. Doors with to:\"next\" follow this sequence. " +
      "Tick \"demo\" on the rooms in the demo slice: the Steam demo (and the web build, " +
      "if \"onWeb\" is on) ends on a wishlist card when the player leaves the last one."));
    // Stale campaign files predate the demo block — give it a default to edit.
    const demo = (c.campaign.demo ??= {
      rooms: [], onWeb: false, title: "END OF DEMO", subtitle: "",
    });
    panel.append(
      el("div", { className: "pp-sidehead" }, "Demo"),
      autoForm(demo as unknown as Record<string, unknown>, () => {}, ["rooms"]),
    );
    const listEl = el("div");
    const rebuild = () => {
      listEl.replaceChildren();
      c.campaign.rooms.forEach((id, i) => {
        const inDemo = el("input", { type: "checkbox", title: "In the demo slice" }) as HTMLInputElement;
        inDemo.checked = demo.rooms.includes(id);
        inDemo.onchange = () => {
          demo.rooms = inDemo.checked
            ? [...demo.rooms.filter((r) => r !== id), id]
            : demo.rooms.filter((r) => r !== id);
        };
        listEl.append(
          el("div", { className: "pp-row", style: "display:flex;gap:6px;margin:4px 0;align-items:center" },
            el("span", { style: "width:24px;color:#8f87ad" }, String(i + 1)),
            el("span", { style: "flex:1;font-family:monospace" }, id),
            el("label", { style: "display:flex;gap:3px;align-items:center;color:#8f87ad" }, inDemo, "demo"),
            el("button", {
              className: "pp-btn", onclick: () => {
                if (i > 0) {
                  [c.campaign.rooms[i - 1], c.campaign.rooms[i]] =
                    [c.campaign.rooms[i], c.campaign.rooms[i - 1]];
                  rebuild();
                }
              },
            }, "↑"),
            el("button", {
              className: "pp-btn", onclick: () => {
                if (i < c.campaign.rooms.length - 1) {
                  [c.campaign.rooms[i + 1], c.campaign.rooms[i]] =
                    [c.campaign.rooms[i], c.campaign.rooms[i + 1]];
                  rebuild();
                }
              },
            }, "↓"),
            el("button", {
              className: "pp-btn pp-danger", onclick: () => {
                c.campaign.rooms.splice(i, 1);
                rebuild();
              },
            }, "✕")
          )
        );
      });
      const missing = Object.keys(c.rooms).filter((r) => !c.campaign.rooms.includes(r));
      if (missing.length > 0) {
        const sel = el("select", {});
        for (const m of missing) sel.append(el("option", { value: m }, m));
        listEl.append(
          el("div", { className: "pp-btnrow" },
            sel,
            el("button", {
              className: "pp-btn", onclick: () => {
                c.campaign.rooms.push(sel.value);
                rebuild();
              },
            }, "+ append")
          )
        );
      }
    };
    rebuild();
    panel.append(
      listEl,
      el("div", { className: "pp-btnrow" },
        el("button", {
          className: "pp-btn pp-primary",
          onclick: async () => {
            await this.store.saveFile("campaign.json", c.campaign);
            toast("Saved campaign.json");
          },
        }, "Save campaign.json")
      )
    );
    this.bodyEl.append(panel);
  }

  private exportAll(): void {
    const blob = new Blob([this.store.exportAll()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "playpen-content.json";
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Exported all content.");
  }

  private importAll(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        await this.store.importAll(await f.text());
        this.game.setContent(this.store.content);
        this.render();
        toast("Imported content bundle.");
      } catch (e) {
        console.error(e);
        toast("Import failed — bad JSON?", false);
      }
    };
    input.click();
  }

  /** Derives the macro-design coverage matrix: one row per campaign room (in
   *  campaign order), one column per enemy/character(npc)/tile/entity-type/
   *  item/recipe, with a per-room presence set for each. Presence is derived
   *  from the room's own data (char-map for tiles, entity fields for
   *  everything else), not hand-maintained, so it can't drift from the
   *  actual content. Shared by the macro tab and the CSV export — one
   *  derivation, two views. */
  private deriveMacroMatrix(): MacroMatrix {
    const c = this.store.content;
    const cols: Record<MacroCat, MacroCol[]> = {
      enemy: c.enemies.map((e) => ({ key: e.id, label: e.name || e.id })),
      character: [],
      tile: c.tiles.map((t) => ({ key: t.id, label: t.name || t.id })),
      entity: [],
      item: c.items.map((i) => ({ key: i.id, label: i.name || i.id })),
      recipe: c.recipes.map((r) => ({ key: r.id, label: r.id })),
    };

    // Entity-type columns: every RoomEntity.type actually used in a room,
    // minus "enemy"/"npc" — those already get their own column groups above.
    const entityTypes = new Set<string>();
    // Character columns: distinct npcId (cast identity) across all rooms.
    const npcLabels = new Map<string, string>(); // npcId -> display name
    const npcMeta = new Map<string, { avatar: NpcAvatar; color: string }>();
    for (const room of Object.values(c.rooms)) {
      for (const e of room.entities) {
        if (e.type === "npc") {
          const key = e.npcId || e.name || "npc";
          npcLabels.set(key, e.name || e.npcId || "npc");
          if (!npcMeta.has(key) && e.avatar) npcMeta.set(key, { avatar: e.avatar, color: e.color || "#8f87ad" });
        } else if (e.type !== "enemy") {
          entityTypes.add(e.type);
        }
      }
    }
    cols.character = [...npcLabels.entries()].map(([key, label]) => ({ key, label }));
    cols.entity = [...entityTypes].sort().map((t) => ({ key: t, label: t }));

    const charToTileId = new Map(c.tiles.map((t) => [t.char, t.id]));
    const rows: MacroRoomRow[] = [];
    const itemSourceOrder = new Map<string, number>();
    const recipeOrder = new Map<string, number>();
    const noteFirst = (map: Map<string, number>, key: string, order: number) => {
      if (!map.has(key)) map.set(key, order);
    };

    c.campaign.rooms.forEach((roomId, i) => {
      const room = c.rooms[roomId];
      if (!room) return; // campaign lists a room that no longer exists — skip it
      const order = i + 1;

      const present: Record<MacroCat, Set<string>> = {
        enemy: new Set(), character: new Set(), tile: new Set(),
        entity: new Set(), item: new Set(), recipe: new Set(),
      };
      const quests = new Map<string, MacroQuest>();
      for (const rowStr of room.tiles) {
        for (const ch of rowStr) {
          const tileId = charToTileId.get(ch);
          if (tileId) present.tile.add(tileId);
        }
      }
      for (const e of room.entities) {
        if (e.type === "enemy" && e.enemy) present.enemy.add(e.enemy);
        if (e.type === "npc") present.character.add(e.npcId || e.name || "npc");
        if (e.type !== "enemy" && e.type !== "npc") present.entity.add(e.type);
        if (e.item) present.item.add(e.item);
        if (e.wants?.item) present.item.add(e.wants.item);
        for (const ri of e.rewardItems ?? []) present.item.add(ri.item);
        for (const li of e.loadout ?? []) present.item.add(li.item);
        if (e.sourceItem) present.item.add(e.sourceItem);
        if (e.convertInput) present.item.add(e.convertInput);
        if (e.convertOutput) present.item.add(e.convertOutput);
        if (e.recipe) present.recipe.add(e.recipe);
        for (const rr of e.rewardRecipes ?? []) present.recipe.add(rr);

        // Where the player can actually GET things — the ask (`wants`) and a
        // converter's INPUT are demands, not sources, so neither counts.
        if (e.item) noteFirst(itemSourceOrder, e.item, order);
        if (e.sourceItem) noteFirst(itemSourceOrder, e.sourceItem, order);
        if (e.convertOutput) noteFirst(itemSourceOrder, e.convertOutput, order);
        for (const ri of e.rewardItems ?? []) noteFirst(itemSourceOrder, ri.item, order);
        for (const li of e.loadout ?? []) noteFirst(itemSourceOrder, li.item, order);
        if (e.recipe) noteFirst(recipeOrder, e.recipe, order);
        for (const rr of e.rewardRecipes ?? []) noteFirst(recipeOrder, rr, order);

        if (e.type === "npc" && (e.wants || e.roomQuest)) {
          quests.set(e.npcId || e.name || "npc", {
            kind: e.roomQuest ? "roomProgress" : "trade",
            wantsItem: e.wants?.item,
            wantsCount: e.wants?.count,
            tracks: e.roomQuest
              ? { roomId: e.roomQuest.roomId, what: describeRoomQuest(e.roomQuest) }
              : undefined,
            rewardItems: (e.rewardItems ?? []).map((ri) => ({ ...ri })),
            rewardRecipes: [...(e.rewardRecipes ?? [])],
            dialogStages: ([
              ["ask", e.dialogAsk], ["confirm", e.dialogConfirm],
              ["done", e.dialogDone], ["after", e.dialogAfter],
            ] as const).filter(([, v]) => !!v?.trim()).map(([k]) => k),
          });
        }
      }
      rows.push({ roomId, name: room.name, order, present, quests });
    });

    return { cols, rows, npcMeta, itemSourceOrder, recipeOrder };
  }

  /** One row per campaign room, one column per enemy/character/tile/entity/
   *  item/recipe — "1" if that room includes it, blank otherwise, and "Q" for
   *  a character who GIVES a quest in that room (still non-blank, so any
   *  count-the-filled-cells formula keeps working). Meant to be opened in
   *  Google Sheets for a bird's-eye view; the macro tab is the same data,
   *  live and interactive, inside the editor. */
  private exportMacrodesignCsv(): void {
    const m = this.deriveMacroMatrix();
    const header = [
      "Order", "Level Name", "Level Title",
      ...MACRO_CAT_ORDER.flatMap((cat) => m.cols[cat].map((x) => `${MACRO_CAT_SINGULAR[cat]}: ${x.label}`)),
    ];
    const rows = [header];
    const cellFor = (row: MacroRoomRow, cat: MacroCat, key: string) => {
      if (!row.present[cat].has(key)) return "";
      return cat === "character" && row.quests.has(key) ? "Q" : "1";
    };
    for (const row of m.rows) {
      rows.push([
        String(row.order), row.roomId, row.name,
        ...MACRO_CAT_ORDER.flatMap((cat) => m.cols[cat].map((x) => cellFor(row, cat, x.key))),
      ]);
    }

    const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const csv = rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "macrodesign.csv";
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`Exported macrodesign.csv (${rows.length - 1} rooms).`);
  }

  // ---------- Cross-tab navigation (macro tab drill-down) ----------

  /** Switch to the room editor already focused on a specific room, instead
   *  of its mount()-time default (campaign room 0). */
  private jumpToRoom(roomId: string): void {
    this.tab = "rooms";
    this.selectedIndex = 0;
    this.render();
    this.roomEditor.focusRoom(roomId);
  }

  /** Switch to a list tab (tiles/items/enemies/entities/recipes) with a
   *  specific entry pre-selected. */
  private jumpToDef(tab: TabId, id: string): void {
    const c = this.store.content;
    const lists: Partial<Record<TabId, Record<string, unknown>[]>> = {
      tiles: c.tiles as unknown as Record<string, unknown>[],
      items: c.items as unknown as Record<string, unknown>[],
      enemies: c.enemies as unknown as Record<string, unknown>[],
      entities: c.entityTypes as unknown as Record<string, unknown>[],
      recipes: c.recipes as unknown as Record<string, unknown>[],
    };
    const list = lists[tab];
    const idx = list ? list.findIndex((x) => x.id === id) : -1;
    this.tab = tab;
    this.selectedIndex = idx >= 0 ? idx : 0;
    this.render();
  }

  // ---------- Macro drafts (editor-only localStorage, never content) ----------

  private loadMacroDrafts(): MacroDraft[] {
    try {
      const raw = localStorage.getItem(MACRO_DRAFTS_KEY);
      return raw ? (JSON.parse(raw) as MacroDraft[]) : [];
    } catch {
      return [];
    }
  }

  private saveMacroDrafts(drafts: MacroDraft[]): void {
    localStorage.setItem(MACRO_DRAFTS_KEY, JSON.stringify(drafts));
  }

  private toggleMacroChange(
    draft: MacroDraft, roomId: string, cat: MacroCat, key: string, livePresent: boolean
  ): void {
    const existing = draft.changes.findIndex((c) => c.roomId === roomId && c.cat === cat && c.key === key);
    if (existing >= 0) {
      draft.changes.splice(existing, 1);
    } else {
      draft.changes.push({
        id: `chg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        roomId, cat, key, op: livePresent ? "-" : "+", note: "",
      });
    }
    const drafts = this.loadMacroDrafts();
    const idx = drafts.findIndex((d) => d.id === draft.id);
    if (idx >= 0) drafts[idx] = draft;
    this.saveMacroDrafts(drafts);
    this.renderTab();
  }

  // ---------- Macro tab ----------

  /** Draw a real sprite for a macro column — the same drawItemIcon/drawTile/
   *  drawBlob/drawNpcAvatar calls the tiles/items/enemies list thumbnails
   *  already use, plus drawEntityPreview for the entity kinds it covers.
   *  A handful of entity kinds (converter/hint/pickup/source/spawn, and the
   *  generic "enemy spawn marker" entity) have no isolated draw call in
   *  room.ts to reuse — those get a small hand-drawn stand-in instead. */
  private macroIcon(m: MacroMatrix, cat: MacroCat, key: string, size: number): HTMLElement {
    const c = this.store.content;
    const cv = el("canvas", { width: size, height: size, style: "flex:none" }) as HTMLCanvasElement;
    const ctx = cv.getContext("2d");
    if (!ctx) return cv;
    try {
      if (cat === "item") {
        const def = c.items.find((i) => i.id === key);
        if (def) drawItemIcon(ctx, def, size / 2, size / 2, size / 11.5);
      } else if (cat === "recipe") {
        const r = c.recipes.find((r2) => r2.id === key);
        const def = r && c.items.find((i) => i.id === r.output);
        if (def) drawItemIcon(ctx, def, size / 2, size / 2, size / 11.5);
      } else if (cat === "tile") {
        const def = c.tiles.find((t) => t.id === key);
        if (def) {
          ctx.save();
          ctx.translate((size - 16) / 2, (size - 16) / 2);
          drawTile(ctx, def, 0, 0, 0);
          ctx.restore();
        }
      } else if (cat === "enemy") {
        const def = c.enemies.find((e) => e.id === key);
        if (def) {
          const s = (size * 0.85) / Math.max(def.width, def.height);
          const dw = def.width * s, dh = def.height * s;
          drawBlob(ctx, (size - dw) / 2, (size - dh) / 2, dw, dh, def.color, def.eyeColor, 1, { eyeStyle: "dot" });
        }
      } else if (cat === "character") {
        const meta = m.npcMeta.get(key);
        if (meta) {
          const s = (size / 16) * 0.85;
          const dw = 12 * s, dh = 16 * s;
          drawNpcAvatar(ctx, meta.avatar, (size - dw) / 2, (size - dh) / 2, dw, dh, meta.color, 1, { t: 0.4 });
        }
      } else if (cat === "entity") {
        if (PREVIEWABLE_ENTITY_KINDS.has(key)) {
          const s2 = size * 0.72;
          drawEntityPreview(ctx, key, (size - s2) / 2, (size - s2) / 2, s2, s2, 0.4, false);
        } else {
          this.drawMacroFallbackIcon(ctx, key, size);
        }
      }
    } catch {
      // Half-authored defs (missing color, zero width, ...) shouldn't break
      // the header row — an empty canvas cell is a fine fallback.
    }
    return cv;
  }

  /** Small procedural stand-ins for the entity kinds drawEntityPreview
   *  doesn't cover — same gold tone as the entity category accent, same
   *  "the sprite that represents it" spirit, just hand-drawn. */
  private drawMacroFallbackIcon(ctx: CanvasRenderingContext2D, kind: string, size: number): void {
    const s = size / 16;
    ctx.save();
    ctx.scale(s, s);
    ctx.strokeStyle = "#e8b04b";
    ctx.fillStyle = "#e8b04b";
    ctx.lineWidth = 1.4;
    switch (kind) {
      case "converter":
        ctx.beginPath();
        ctx.arc(6.5, 6, 4.5, Math.PI * 0.15, Math.PI * 1.7);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(9.5, 10, 4.5, Math.PI * 1.15, Math.PI * 2.7);
        ctx.stroke();
        break;
      case "hint":
        ctx.strokeRect(2, 3, 12, 7);
        ctx.beginPath();
        ctx.moveTo(6, 10); ctx.lineTo(6, 12.5); ctx.lineTo(8.5, 10);
        ctx.closePath();
        ctx.fill();
        ctx.font = "6px monospace";
        ctx.textAlign = "center";
        ctx.fillText("?", 8, 8.5);
        break;
      case "pickup":
        ctx.beginPath();
        ctx.moveTo(2, 6); ctx.lineTo(8, 2.5); ctx.lineTo(14, 6); ctx.lineTo(8, 9.5);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(8, 9.5); ctx.lineTo(8, 15.5);
        ctx.moveTo(2, 6); ctx.lineTo(2, 12); ctx.lineTo(8, 15.5); ctx.lineTo(14, 12); ctx.lineTo(14, 6);
        ctx.stroke();
        break;
      case "source":
        ctx.beginPath(); ctx.arc(8, 8, 6, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(8, 8, 2, 0, Math.PI * 2); ctx.fill();
        break;
      case "spawn":
        ctx.beginPath();
        ctx.moveTo(4, 1); ctx.lineTo(4, 15);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(4, 1); ctx.lineTo(12, 4); ctx.lineTo(4, 7);
        ctx.closePath();
        ctx.fill();
        break;
      case "enemy":
        ctx.beginPath();
        ctx.moveTo(8, 1); ctx.lineTo(15, 14); ctx.lineTo(1, 14);
        ctx.closePath();
        ctx.stroke();
        ctx.fillRect(7.3, 6, 1.4, 4);
        ctx.fillRect(7.3, 11, 1.4, 1.4);
        break;
    }
    ctx.restore();
  }

  private renderMacroTab(): void {
    const m = this.deriveMacroMatrix();
    const drafts = this.loadMacroDrafts();
    const draft = drafts.find((d) => d.id === this.macroDraftId) ?? null;
    if (this.macroDraftId && !draft) this.macroDraftId = null; // stale id (deleted elsewhere)

    const panel = el("div", { className: "pp-panel", style: "max-width:none" });

    const draftSelect = el("select", {
      onchange: (e) => {
        const v = (e.target as HTMLSelectElement).value;
        this.macroDraftId = v || null;
        this.macroFocus = null;
        this.renderTab();
      },
    },
      el("option", { value: "", selected: !this.macroDraftId }, "— live content —"),
      ...drafts.map((d) => el("option", { value: d.id, selected: d.id === this.macroDraftId }, d.name))
    );

    panel.append(
      el("div", { className: "pp-btnrow", style: "align-items:center;flex-wrap:wrap" },
        el("span", { className: "pp-hint" }, "Source:"),
        draftSelect,
        el("button", {
          className: "pp-btn pp-primary",
          onclick: () => {
            const name = prompt("Name this draft:", `Draft ${new Date().toLocaleDateString()}`);
            if (!name) return;
            const d: MacroDraft = { id: `draft_${Date.now()}`, name, createdAt: Date.now(), changes: [] };
            drafts.push(d);
            this.saveMacroDrafts(drafts);
            this.macroDraftId = d.id;
            this.macroFocus = null;
            this.renderTab();
          },
        }, "+ new draft from live"),
        draft ? el("button", {
          className: "pp-btn",
          onclick: () => {
            const copy: MacroDraft = {
              id: `draft_${Date.now()}`, name: `${draft.name} copy`, createdAt: Date.now(),
              changes: JSON.parse(JSON.stringify(draft.changes)),
            };
            drafts.push(copy);
            this.saveMacroDrafts(drafts);
            this.macroDraftId = copy.id;
            this.renderTab();
          },
        }, "Duplicate") : el("span", {}),
        draft ? el("button", {
          className: "pp-btn pp-danger",
          onclick: () => {
            if (!confirm(`Delete draft "${draft.name}"? This can't be undone.`)) return;
            this.saveMacroDrafts(drafts.filter((d) => d.id !== draft.id));
            this.macroDraftId = null;
            this.macroFocus = null;
            this.renderTab();
          },
        }, "Delete draft") : el("span", {}),
        el("span", { style: "width:1px;height:18px;background:#3a3550;margin:0 2px" }),
        el("button", {
          className: "pp-btn",
          style: this.macroFilterOpen ? "border-color:#ffd166;color:#fff" : "",
          onclick: () => { this.macroFilterOpen = !this.macroFilterOpen; this.renderTab(); },
        }, "🔍 Filters"),
        this.macroFilterSelection ? this.macroFilterStatusChipEl(m) : el("span", {}),
        el("span", { style: "flex:1" }),
        el("button", { className: "pp-btn", onclick: () => this.exportMacrodesignCsv() }, "Export CSV")
      ),
      draft
        ? el("p", { className: "pp-hint", style: "color:#c586c0" },
            `Draft "${draft.name}" — click a cell to toggle a planned change. Drafts never touch content/, ` +
            "only this browser's local storage.")
        : el("p", { className: "pp-hint" },
            "Live content — derives from actual room data every render. Click a cell to inspect it, " +
            "or click a room name to open it in the room editor. Start a draft to plan changes without " +
            "touching content."),
      el("p", { className: "pp-hint" },
        el("b", { style: "color:#ffd166" }, "?"),
        " on a character cell = that NPC gives a quest in that room (plain fill = dialog only). " +
        "Click it for what the quest asks, pays, and whether the thing it wants is obtainable " +
        "before it's asked for.")
    );

    const filteredM = this.applyMacroFilter(m);
    const mainCol = el("div", { style: "flex:1;min-width:0" });
    mainCol.append(this.macroMatrixEl(filteredM, draft));
    mainCol.append(this.macroCornersEl(filteredM));
    if (draft) {
      mainCol.append(this.macroChangesEl(m, draft));
    } else if (this.macroFocus) {
      mainCol.append(this.macroDrilldownEl(m, this.macroFocus));
    }

    if (this.macroFilterOpen) {
      panel.append(
        el("div", { style: "display:flex;gap:12px;align-items:flex-start;margin-top:10px" },
          this.macroFilterRailEl(m), mainCol)
      );
    } else {
      panel.append(mainCol);
    }

    this.bodyEl.append(panel);
  }

  // ---------- Macro column filters (view-only, localStorage presets) ----------

  private allMacroColKeys(m: MacroMatrix): Set<string> {
    return new Set(MACRO_CAT_ORDER.flatMap((cat) => m.cols[cat].map((c) => `${cat}:${c.key}`)));
  }

  /** Filtering never mutates m.rows (presence is still fully derived) —
   *  only which columns the matrix/corners callout iterate over. */
  private applyMacroFilter(m: MacroMatrix): MacroMatrix {
    if (!this.macroFilterSelection) return m;
    const sel = this.macroFilterSelection;
    const cols = {} as Record<MacroCat, MacroCol[]>;
    for (const cat of MACRO_CAT_ORDER) cols[cat] = m.cols[cat].filter((c) => sel.has(`${cat}:${c.key}`));
    return { ...m, cols };
  }

  private loadMacroFilterPresets(): MacroFilterPreset[] {
    try {
      const raw = localStorage.getItem(MACRO_FILTER_PRESETS_KEY);
      return raw ? (JSON.parse(raw) as MacroFilterPreset[]) : [];
    } catch {
      return [];
    }
  }

  private saveMacroFilterPresets(presets: MacroFilterPreset[]): void {
    localStorage.setItem(MACRO_FILTER_PRESETS_KEY, JSON.stringify(presets));
  }

  private macroFilterStatusChipEl(m: MacroMatrix): HTMLElement {
    const sel = this.macroFilterSelection!;
    const total = MACRO_CAT_ORDER.reduce((n, cat) => n + m.cols[cat].length, 0);
    return el("span", {
      style: "display:flex;align-items:center;gap:6px;background:#100e1a;border:1px solid #5a5080;" +
        "border-radius:12px;padding:3px 9px 3px 10px;font-size:11px;color:#c9b8ff;cursor:pointer",
      title: "clear filter",
      onclick: () => {
        this.macroFilterSelection = null;
        this.macroActiveFilterPresetId = null;
        this.renderTab();
      },
    }, `${sel.size}/${total} columns`, el("span", { style: "color:#8f87ad" }, "✕"));
  }

  private saveMacroFilterPreset(m: MacroMatrix): void {
    const name = prompt("Name this filter:", "New filter");
    if (!name) return;
    const sel = this.macroFilterSelection ?? this.allMacroColKeys(m);
    const presets = this.loadMacroFilterPresets();
    const p: MacroFilterPreset = { id: `filter_${Date.now()}`, name, cols: [...sel] };
    presets.push(p);
    this.saveMacroFilterPresets(presets);
    this.macroFilterSelection = sel;
    this.macroActiveFilterPresetId = p.id;
    this.renderTab();
  }

  private macroFilterRailEl(m: MacroMatrix): HTMLElement {
    const presets = this.loadMacroFilterPresets();
    if (this.macroActiveFilterPresetId && !presets.some((p) => p.id === this.macroActiveFilterPresetId)) {
      this.macroActiveFilterPresetId = null; // stale id (deleted elsewhere)
    }

    const wrap = el("div", {
      style: "width:230px;flex-shrink:0;background:#1a1626;border:1px solid #2c2740;border-radius:6px;" +
        "padding:10px;max-height:78vh;overflow-y:auto",
    });

    wrap.append(
      el("div", { className: "pp-sidehead" },
        "Presets",
        el("button", {
          className: "pp-btn", style: "padding:2px 7px;font-size:11px",
          onclick: () => this.saveMacroFilterPreset(m),
        }, "＋")
      )
    );
    if (presets.length === 0) {
      wrap.append(el("p", { className: "pp-hint" }, "No saved filters yet — set one up below, then ＋ to keep it."));
    }
    for (const p of presets) {
      const active = p.id === this.macroActiveFilterPresetId;
      const row = el("div", {
        style: "display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:4px;cursor:pointer;" +
          `background:${active ? "#3d3556" : "transparent"};color:${active ? "#fff" : "#d8d2ec"}`,
        onclick: () => {
          this.macroFilterSelection = new Set(p.cols);
          this.macroActiveFilterPresetId = p.id;
          this.renderTab();
        },
      },
        el("span", { style: "flex:1;font-size:11px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis" }, p.name)
      );
      if (active) {
        row.append(
          el("span", {
            style: "color:#8f87ad;font-size:10px;cursor:pointer", title: "rename",
            onclick: (e) => {
              (e as Event).stopPropagation();
              const name = prompt("Rename filter:", p.name);
              if (!name) return;
              p.name = name;
              this.saveMacroFilterPresets(presets);
              this.renderTab();
            },
          }, "✎"),
          el("span", {
            style: "color:#8f87ad;font-size:10px;cursor:pointer", title: "delete",
            onclick: (e) => {
              (e as Event).stopPropagation();
              if (!confirm(`Delete filter "${p.name}"?`)) return;
              this.saveMacroFilterPresets(presets.filter((x) => x.id !== p.id));
              this.macroActiveFilterPresetId = null;
              this.renderTab();
            },
          }, "✕")
        );
      }
      wrap.append(row);
    }

    wrap.append(el("hr"));
    wrap.append(
      el("div", { className: "pp-sidehead" },
        "Columns",
        el("span", { style: "display:flex;gap:6px" },
          el("button", {
            className: "pp-btn", style: "padding:2px 7px;font-size:10px",
            onclick: () => {
              this.macroFilterSelection = this.allMacroColKeys(m);
              this.macroActiveFilterPresetId = null;
              this.renderTab();
            },
          }, "All"),
          el("button", {
            className: "pp-btn", style: "padding:2px 7px;font-size:10px",
            onclick: () => {
              this.macroFilterSelection = new Set();
              this.macroActiveFilterPresetId = null;
              this.renderTab();
            },
          }, "None")
        )
      )
    );
    for (const cat of MACRO_CAT_ORDER) {
      if (m.cols[cat].length) wrap.append(this.macroFilterCategoryEl(m, cat));
    }

    return wrap;
  }

  private macroFilterCategoryEl(m: MacroMatrix, cat: MacroCat): HTMLElement {
    const meta = MACRO_CAT_META[cat];
    const cols = m.cols[cat];
    const sel = this.macroFilterSelection ?? this.allMacroColKeys(m);
    const selectedCount = cols.filter((c) => sel.has(`${cat}:${c.key}`)).length;
    const allOn = selectedCount === cols.length;

    const wrap = el("div", { style: "margin-bottom:8px" });
    wrap.append(
      el("div", { style: "display:flex;align-items:center;gap:7px" },
        el("input", {
          type: "checkbox", checked: allOn, style: `accent-color:${meta.accent}`,
          onchange: () => {
            const s = new Set(this.macroFilterSelection ?? this.allMacroColKeys(m));
            for (const c of cols) {
              const k = `${cat}:${c.key}`;
              if (allOn) s.delete(k); else s.add(k);
            }
            this.macroFilterSelection = s;
            this.macroActiveFilterPresetId = null;
            this.renderTab();
          },
        }),
        el("span", { style: `color:${meta.accent};font-size:10px;font-weight:700;letter-spacing:1px;flex:1` }, meta.label),
        el("span", { style: "color:#8f87ad;font-size:10px" }, `${selectedCount}/${cols.length}`)
      )
    );
    const list = el("div", { style: "margin-left:22px;margin-top:4px;display:flex;flex-direction:column;gap:4px" });
    for (const col of cols) {
      const key = `${cat}:${col.key}`;
      const on = sel.has(key);
      list.append(
        el("label", { style: "display:flex;align-items:center;gap:6px;font-size:11px;color:#d8d2ec;cursor:pointer" },
          el("input", {
            type: "checkbox", checked: on, style: `accent-color:${meta.accent}`,
            onchange: () => {
              const s = new Set(this.macroFilterSelection ?? this.allMacroColKeys(m));
              if (on) s.delete(key); else s.add(key);
              this.macroFilterSelection = s;
              this.macroActiveFilterPresetId = null;
              this.renderTab();
            },
          }),
          this.macroIcon(m, cat, col.key, 14),
          col.label
        )
      );
    }
    wrap.append(list);
    return wrap;
  }

  private macroMatrixEl(m: MacroMatrix, draft: MacroDraft | null): HTMLElement {
    const CELL_W = 30, CELL_H = 20, HEADER_H = 130, LABEL_W = 200;
    const firstRoomOf: Record<MacroCat, Map<string, string>> = {
      enemy: new Map(), character: new Map(), tile: new Map(),
      entity: new Map(), item: new Map(), recipe: new Map(),
    };
    for (const cat of MACRO_CAT_ORDER) {
      for (const row of m.rows) {
        for (const key of row.present[cat]) {
          if (!firstRoomOf[cat].has(key)) firstRoomOf[cat].set(key, row.roomId);
        }
      }
    }

    const wrap = el("div", { style: "overflow-x:auto;padding-bottom:6px;margin-top:10px" });
    const inner = el("div", { style: "display:inline-block" });

    const bandRow = el("div", { style: `display:flex;gap:7px;margin-left:${LABEL_W}px` });
    const headRow = el("div", { style: `display:flex;gap:7px;margin-left:${LABEL_W}px;margin-top:2px` });
    for (const cat of MACRO_CAT_ORDER) {
      const cols = m.cols[cat];
      if (!cols.length) continue;
      const meta = MACRO_CAT_META[cat];
      bandRow.append(el("div", {
        style: `width:${cols.length * CELL_W}px;height:16px;display:flex;align-items:center;justify-content:center;` +
          `background:${meta.accent}22;border-top:2px solid ${meta.accent};color:${meta.accent};` +
          "font-size:9px;font-weight:700;letter-spacing:1px;overflow:hidden",
      }, meta.label));

      const group = el("div", { style: "display:flex" });
      for (const col of cols) {
        const isFocus = !!(this.macroFocus && this.macroFocus.cat === cat && this.macroFocus.key === col.key);
        group.append(el("div", {
          style: `width:${CELL_W}px;height:${HEADER_H}px;display:flex;align-items:center;justify-content:center;` +
            "overflow:visible;cursor:pointer" +
            (isFocus ? ";background:#3d3556;border-radius:3px 3px 0 0" : ""),
          title: col.label,
          onclick: () => {
            this.macroFocus = { roomId: this.macroFocus?.roomId ?? m.rows[0]?.roomId ?? "", cat, key: col.key };
            this.renderTab();
          },
        },
          // Default transform-origin is the element's own center, and its
          // parent centers it both axes — so rotating in place keeps the
          // whole icon+label group centered in the header regardless of how
          // long the label text runs, no manual offset math needed.
          el("div", {
            style: "transform:rotate(-90deg);display:flex;align-items:center;gap:5px;white-space:nowrap",
          },
            // Counter-rotate 90° clockwise: the parent's -90° tips the icon
            // sideways along with the label, so undo just that on the icon
            // to keep the avatar upright while the label still reads vertically.
            el("div", { style: "transform:rotate(90deg);display:flex" }, this.macroIcon(m, cat, col.key, 16)),
            el("span", { style: `font-size:10px;color:${isFocus ? "#fff" : "#bbb3d6"}` }, col.label)
          )
        ));
      }
      headRow.append(group);
    }
    inner.append(bandRow, headRow);

    for (const row of m.rows) {
      const flagged = !!draft?.changes.some((ch) => ch.roomId === row.roomId);
      const rowEl = el("div", { style: "display:flex;gap:7px;align-items:center" },
        el("div", {
          style: `display:flex;align-items:center;gap:6px;width:${LABEL_W - 8}px;padding-right:8px;` +
            `height:${CELL_H}px;cursor:pointer`,
          title: "Open in room editor",
          onclick: () => this.jumpToRoom(row.roomId),
        },
          el("span", { style: "color:#4a4562;font-size:10px;width:16px;text-align:right" }, String(row.order)),
          el("span", {
            style: `color:${flagged ? "#ffd166" : "#d8d2ec"};font-size:11px;font-weight:600;` +
              "overflow:hidden;white-space:nowrap;flex:1",
          }, row.name),
          flagged
            ? el("span", { style: "width:7px;height:7px;border-radius:50%;background:#ffd166;flex:none" })
            : el("span", {})
        )
      );
      for (const cat of MACRO_CAT_ORDER) {
        const cols = m.cols[cat];
        if (!cols.length) continue;
        const group = el("div", { style: "display:flex" });
        for (const col of cols) {
          const first = firstRoomOf[cat].get(col.key) === row.roomId;
          group.append(this.macroCellEl(row, cat, col, draft, first, CELL_W, CELL_H));
        }
        rowEl.append(group);
      }
      inner.append(rowEl);
    }

    wrap.append(inner);
    return wrap;
  }

  private macroCellEl(
    row: MacroRoomRow, cat: MacroCat, col: MacroCol, draft: MacroDraft | null,
    first: boolean, w: number, h: number
  ): HTMLElement {
    const meta = MACRO_CAT_META[cat];
    const livePresent = row.present[cat].has(col.key);
    const change = draft?.changes.find((c) => c.roomId === row.roomId && c.cat === cat && c.key === col.key);
    // A character who GIVES a quest in this room reads differently from one
    // who's only here to talk — same "?" the game draws over an open trade.
    const quest = cat === "character" ? row.quests.get(col.key) : undefined;
    let bg = "#161226", border = "#1e192e";
    let glyph: HTMLElement | null = null;
    if (change) {
      if (change.op === "+") {
        bg = `${meta.accent}33`; border = "#5ad1a5";
        glyph = el("span", { style: "color:#5ad1a5;font-size:10px;font-weight:700;line-height:1" }, "+");
      } else {
        bg = "#4a2432"; border = "#c84b6a";
        glyph = el("span", { style: "color:#ff9db4;font-size:9px;font-weight:700;line-height:1" }, "✕");
      }
    } else if (livePresent) {
      bg = first ? meta.accent : `${meta.accent}66`;
      border = first ? "#ffd166" : `${meta.accent}33`;
      if (quest) {
        // Dark on the solid first-use fill, gold on the dim reused fill —
        // either way the marker stays legible against what's under it.
        glyph = el("span", {
          style: `color:${first ? "#12101c" : "#ffd166"};font-size:11px;font-weight:700;line-height:1`,
        }, "?");
      }
    }
    const questTitle = quest
      ? quest.kind === "trade"
        ? ` — quest: wants ${quest.wantsItem} ×${quest.wantsCount ?? 1}`
        : ` — quest: ${quest.tracks?.what} in ${quest.tracks?.roomId}`
      : livePresent && cat === "character" ? " — dialog only" : "";
    const cell = el("div", {
      style: `width:${w - 2}px;height:${h - 2}px;margin:1px;border-radius:3px;display:flex;` +
        `align-items:center;justify-content:center;background:${bg};border:1px solid ${border};cursor:pointer`,
      title: `${col.label} × ${row.name}${questTitle}`,
      onclick: () => {
        if (draft) this.toggleMacroChange(draft, row.roomId, cat, col.key, livePresent);
        else { this.macroFocus = { roomId: row.roomId, cat, key: col.key }; this.renderTab(); }
      },
    });
    if (glyph) cell.append(glyph);
    return el("div", { style: `width:${w}px` }, cell);
  }

  /** "Reaching the corners" callout: content used in exactly one room. */
  private macroCornersEl(m: MacroMatrix): HTMLElement {
    const once: { cat: MacroCat; col: MacroCol }[] = [];
    for (const cat of MACRO_CAT_ORDER) {
      for (const col of m.cols[cat]) {
        const n = m.rows.filter((r) => r.present[cat].has(col.key)).length;
        if (n === 1) once.push({ cat, col });
      }
    }
    const wrap = el("div", {
      style: "margin-top:10px;background:#1a1626;border:1px solid #2c2740;border-radius:6px;padding:8px 12px",
    });
    wrap.append(el("div", { style: "color:#ffd166;font-weight:700;margin-bottom:4px" },
      "Corners check — content used in only one room"));
    if (once.length === 0) {
      wrap.append(el("p", { className: "pp-hint" }, "Nothing is single-use right now."));
      return wrap;
    }
    const chips = el("div", { style: "display:flex;gap:6px;flex-wrap:wrap" });
    for (const { cat, col } of once) {
      chips.append(el("span", {
        style: "display:flex;align-items:center;gap:6px;background:#100e1a;border:1px solid #7a3e50;" +
          "border-radius:12px;padding:2px 9px 2px 6px;font-size:11px;color:#ffb3c4;cursor:pointer",
        onclick: () => { this.macroFocus = { roomId: m.rows[0]?.roomId ?? "", cat, key: col.key }; this.renderTab(); },
      }, this.macroIcon(m, cat, col.key, 16), `${MACRO_CAT_SINGULAR[cat]}: ${col.label}`));
    }
    wrap.append(chips);
    return wrap;
  }

  private macroChangesEl(m: MacroMatrix, draft: MacroDraft): HTMLElement {
    const wrap = el("div", { style: "margin-top:14px" });
    wrap.append(el("div", { className: "pp-sidehead" }, `Changes needed — ${draft.changes.length}`));
    if (draft.changes.length === 0) {
      wrap.append(el("p", { className: "pp-hint" }, "Click any cell above to plan an add/remove for that room."));
      return wrap;
    }
    const persist = () => {
      const all = this.loadMacroDrafts();
      const idx = all.findIndex((d) => d.id === draft.id);
      if (idx >= 0) all[idx] = draft;
      this.saveMacroDrafts(all);
    };
    const byRoom = new Map<string, MacroChange[]>();
    for (const ch of draft.changes) {
      if (!byRoom.has(ch.roomId)) byRoom.set(ch.roomId, []);
      byRoom.get(ch.roomId)!.push(ch);
    }
    for (const [roomId, changes] of byRoom) {
      const row = m.rows.find((r) => r.roomId === roomId);
      const card = el("div", {
        style: "background:#1a1626;border:1px solid #5a5080;border-radius:6px;padding:8px 10px;margin-bottom:8px",
      });
      card.append(
        el("div", { style: "display:flex;align-items:center;gap:6px;margin-bottom:5px" },
          el("b", { style: "color:#fff" }, row?.name ?? roomId),
          el("span", { style: "font-family:monospace;font-size:10px;color:#8f87ad" }, roomId),
          el("span", { style: "flex:1" }),
          el("button", { className: "pp-btn", onclick: () => this.jumpToRoom(roomId) }, "open room ↗")
        )
      );
      for (const ch of changes) {
        const col = m.cols[ch.cat].find((c) => c.key === ch.key);
        const livePresent = row?.present[ch.cat].has(ch.key) ?? false;
        const resolved = livePresent === (ch.op === "+");
        card.append(
          el("div", {
            style: `display:flex;gap:6px;align-items:center;margin:3px 0${resolved ? ";opacity:0.55" : ""}`,
          },
            el("span", {
              style: `color:${ch.op === "+" ? "#5ad1a5" : "#ff9db4"};font-weight:700;width:12px`,
            }, ch.op === "+" ? "+" : "✕"),
            this.macroIcon(m, ch.cat, ch.key, 16),
            el("span", { style: "font-size:11px;width:150px;overflow:hidden;white-space:nowrap" },
              `${MACRO_CAT_META[ch.cat].label}: ${col?.label ?? ch.key}`),
            el("input", {
              type: "text", value: ch.note, placeholder: "why?",
              style: "flex:1;background:#100e1a;color:#e8e2f4;border:1px solid #3a3550;border-radius:4px;" +
                "padding:3px 6px;font-size:11px",
              oninput: (e) => { ch.note = (e.target as HTMLInputElement).value; persist(); },
            }),
            resolved ? el("span", { style: "color:#5ad1a5;font-size:10px;white-space:nowrap" }, "✓ done") : el("span", {}),
            el("button", {
              className: "pp-tool",
              onclick: () => {
                draft.changes = draft.changes.filter((c) => c !== ch);
                persist();
                this.renderTab();
              },
            }, "✕")
          )
        );
      }
      wrap.append(card);
    }
    return wrap;
  }

  /** The quest a character gives in the focused room: what it asks, what it
   *  pays, which dialog stages exist — plus the check that matters at macro
   *  level, whether the thing it asks for is obtainable BEFORE it's asked
   *  for. */
  private macroQuestPanelEl(m: MacroMatrix, quest: MacroQuest, focusRow: MacroRoomRow): HTMLElement {
    const c = this.store.content;
    const itemName = (id: string) => c.items.find((i) => i.id === id)?.name || id;
    const roomAt = (order: number) => m.rows.find((r) => r.order === order);

    const rewards = [
      ...quest.rewardItems.map((r) => `${itemName(r.item)} ×${r.count}`),
      ...quest.rewardRecipes,
    ];
    const lines: HTMLElement[] = [
      el("div", { style: "display:flex;gap:8px;align-items:baseline;margin:3px 0" },
        el("span", { style: "color:#8f87ad;font-size:10px;width:64px;flex:none" }, "asks for"),
        el("span", { style: "font-size:11px" },
          quest.kind === "trade"
            ? `${itemName(quest.wantsItem ?? "")} ×${quest.wantsCount ?? 1}`
            : `${quest.tracks?.what} — in ${quest.tracks?.roomId}`)),
      el("div", { style: "display:flex;gap:8px;align-items:baseline;margin:3px 0" },
        el("span", { style: "color:#8f87ad;font-size:10px;width:64px;flex:none" }, "pays"),
        el("span", { style: "font-size:11px" }, rewards.length ? rewards.join(", ") : "nothing")),
      el("div", { style: "display:flex;gap:8px;align-items:baseline;margin:3px 0" },
        el("span", { style: "color:#8f87ad;font-size:10px;width:64px;flex:none" }, "dialog"),
        el("span", { style: "font-size:11px" },
          quest.dialogStages.length
            ? quest.dialogStages.join(" → ")
            : "none written yet")),
    ];

    // ---- setup check ----
    let verdict = "", tone = "#8f87ad";
    if (quest.kind === "trade" && quest.wantsItem) {
      const item = quest.wantsItem;
      const direct = m.itemSourceOrder.get(item);
      const craftOrders = c.recipes
        .filter((r) => r.output === item)
        .map((r) => m.recipeOrder.get(r.id))
        .filter((o): o is number => o !== undefined);
      const craft = craftOrders.length ? Math.min(...craftOrders) : undefined;
      const candidates = [direct, craft].filter((o): o is number => o !== undefined);
      const best = candidates.length ? Math.min(...candidates) : undefined;
      const how = best !== undefined && craft === best && (direct === undefined || craft < direct)
        ? "craftable" : "obtainable";
      if (best === undefined) {
        verdict = `✗ nothing in the campaign provides ${itemName(item)} — this quest can't be finished`;
        tone = "#ff9db4";
      } else if (best < focusRow.order) {
        verdict = `✓ ${itemName(item)} ${how} from ${roomAt(best)?.name} (level ${best}) — set up ${focusRow.order - best} level(s) before it's asked for`;
        tone = "#5ad1a5";
      } else if (best === focusRow.order) {
        verdict = `● ${itemName(item)} only becomes ${how} in this same room — self-contained, nothing earlier teaches it`;
        tone = "#ffd166";
      } else {
        verdict = `✗ asked at level ${focusRow.order}, but ${itemName(item)} isn't ${how} until ${roomAt(best)?.name} (level ${best})`;
        tone = "#ff9db4";
      }
    } else if (quest.tracks) {
      const target = m.rows.find((r) => r.roomId === quest.tracks!.roomId);
      if (!target) {
        verdict = `✗ tracks "${quest.tracks.roomId}", which isn't in the campaign`;
        tone = "#ff9db4";
      } else if (target.order > focusRow.order) {
        verdict = `✗ asked at level ${focusRow.order}, but it tracks ${target.name} (level ${target.order}) — a room the player hasn't reached yet`;
        tone = "#ff9db4";
      } else {
        verdict = target.order === focusRow.order
          ? `● tracks this same room — solvable on the spot`
          : `✓ tracks ${target.name} (level ${target.order}), already behind the player`;
        tone = target.order === focusRow.order ? "#ffd166" : "#5ad1a5";
      }
    }

    return el("div", {
      style: "margin:10px 0;padding:10px;background:#161226;border:1px solid #3a3550;border-radius:6px",
    },
      el("div", { style: "color:#ffd166;font-weight:700;margin-bottom:4px" },
        `Quest here — ${quest.kind === "trade" ? "Item Trade" : "Room Progress"}`),
      ...lines,
      el("div", { style: `margin-top:7px;font-size:11px;color:${tone}` }, verdict)
    );
  }

  private macroDrilldownEl(m: MacroMatrix, focus: { roomId: string; cat: MacroCat; key: string }): HTMLElement {
    const col = m.cols[focus.cat].find((c) => c.key === focus.key);
    if (!col) return el("div", {});
    const meta = MACRO_CAT_META[focus.cat];
    const focusRowIdx = m.rows.findIndex((r) => r.roomId === focus.roomId);
    const usedRooms = m.rows.filter((r) => r.present[focus.cat].has(focus.key));
    const priorRooms = usedRooms.filter((r) => m.rows.indexOf(r) < focusRowIdx).map((r) => r.name);

    const wrap = el("div", {
      style: "margin-top:14px;background:#1a1626;border:1px solid #2c2740;border-radius:6px;padding:12px",
    });
    wrap.append(
      el("div", { style: "display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap" },
        el("span", { style: "color:#8f87ad;font-size:11px" }, "macro ▸ cell"),
        el("span", {
          style: "display:flex;align-items:center;gap:7px;background:#3d3556;border:1px solid #ffd166;" +
            "border-radius:4px;padding:4px 10px 4px 7px",
        },
          this.macroIcon(m, focus.cat, focus.key, 18),
          el("b", {}, `${meta.label}: ${col.label}`)
        ),
        el("span", { style: "flex:1" }),
        el("button", {
          className: "pp-btn",
          onclick: () => { this.macroFocus = null; this.renderTab(); },
        }, "✕ close")
      ),
      el("div", { style: "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px" },
        ...m.rows.map((r) => {
          const used = r.present[focus.cat].has(focus.key);
          const isFocus = r.roomId === focus.roomId;
          const hasQuest = focus.cat === "character" && r.quests.has(focus.key);
          return el("span", {
            style: "display:flex;align-items:center;gap:5px;padding:3px 8px;border-radius:10px;font-size:10px;" +
              `cursor:pointer;background:${used ? meta.accent + "33" : "#161226"};` +
              `border:1px solid ${isFocus ? "#ffd166" : used ? meta.accent + "55" : "#241f36"};` +
              `color:${used ? "#d8d2ec" : "#8f87ad"}`,
            ...(hasQuest ? { title: "gives a quest here" } : {}),
            onclick: () => { this.macroFocus = { ...focus, roomId: r.roomId }; this.renderTab(); },
          }, hasQuest ? `${r.name} ?` : r.name);
        })
      ),
      el("p", { className: "pp-hint" },
        priorRooms.length
          ? `Setup → challenge check: taught in ${priorRooms.slice(0, 3).join(", ")} before this room ✓`
          : usedRooms.length
            ? "First used here — no earlier setup."
            : "Not used anywhere yet.")
    );

    const focusRow = m.rows[focusRowIdx];
    const focusQuest = focusRow && focus.cat === "character" ? focusRow.quests.get(focus.key) : undefined;
    if (focusRow && focusQuest) wrap.append(this.macroQuestPanelEl(m, focusQuest, focusRow));
    if (focusRow) {
      const btns = [
        el("button", {
          className: "pp-btn pp-primary",
          onclick: () => this.jumpToRoom(focusRow.roomId),
        }, `Open ${focusRow.roomId} in room editor ↗`),
      ];
      if (meta.tab) {
        btns.push(el("button", {
          className: "pp-btn",
          onclick: () => this.jumpToDef(meta.tab!, focus.key),
        }, "Open def ↗"));
      }
      wrap.append(el("div", { className: "pp-btnrow" }, ...btns));
    }
    return wrap;
  }
}
