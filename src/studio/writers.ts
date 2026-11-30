// PlayPen Writers Studio — the writer-facing home for everything the game
// SAYS. Lives on the same site as the game (?write), gated by its own
// password (WRITER_PASSWORD, separate from the editor's and the artist's),
// and publishes through the server's story-scoped path so it can only ever
// change dialog, quests, taunts, notes and descriptions.
//
// Same UX contract as the Art Studio (src/studio/studio.ts): a non-technical
// writer walks in cold and follows the journey — read a character's whole
// arc, rewrite a line and see it in the real dialog box or banner, play the
// room, publish when happy, always able to undo. The shell (login, publish,
// hand-off into the game, CSS) is shared with the Art Studio via shell.ts.
import type { ContentStore } from "../data/content";
import type { Game } from "../game/game";
import { el } from "../editor/forms";
import { ensureStudioStyles, loginView, publishScoped, studioLiveSync, tryInGame, type StudioCredential } from "./shell";
import { castView, characterView, buildCast, castHealth } from "./characters";
import { wardenView } from "./warden";
import { hintsView, itemsView, notesView } from "./lore";
import { stopLinePreviews } from "./linepreview";
import { scriptAttached, scriptView } from "./scriptview";
import { flushFrames } from "./storyboard";
import { capturePlace, restoreDetails, restorePlace, type Place } from "./place";
import { mergeBundles } from "../../functions/api/_merge.js";

const PASS_KEY = "playpen.writer.password";
const SEEN_KEY = "playpen.writer.welcomed";
const PLACE_KEY = "playpen.writer.place";
const WRITER: StudioCredential = {
  passKey: PASS_KEY,
  header: "x-writer-password",
  endpoint: "/api/writer",
  title: "✍ PlayPen Writers Studio",
  blurb: "Welcome! This is where every word in PlayPen lives — the cast, the Warden, the notes. Enter the studio password Sean gave you to get started.",
};

/** What every writing surface needs from the studio. */
export interface WriterContext {
  store: ContentStore;
  /** Persist one content file to the draft and mark the draft dirty. */
  save: (rel: string, data: unknown) => Promise<void>;
  /** Persist shortly (typing) — flushed before any rebuild or exit. */
  saveSoon: (rel: string, data: unknown) => void;
  /** One undoable change: `files` are the content files `mutate` touches.
   *  Saves them, rebuilds the page in place, and offers Undo. `focus` picks
   *  a field to land in afterwards (a data-k value). */
  change: (label: string, files: Record<string, unknown>, mutate: () => void, focus?: string) => void;
  /** Re-render the current view (keeps scroll when it's the same page). */
  render: () => void;
  /** Write out anything typed in the last moment — call before reading
   *  store.content afresh. */
  flush: () => void;
  playRoom: (roomId: string) => void;
  openCast: () => void;
  openCharacter: (npcId: string) => void;
}

let active: WritersStudio | null = null;

export function openStudio(root: HTMLElement, store: ContentStore, game: Game): void {
  ensureStudioStyles();
  active = new WritersStudio(root, store, game);
  active.render();
}

export function closeStudio(root: HTMLElement): void {
  active?.dispose();
  root.replaceChildren();
  active = null;
}

type View = "login" | "welcome" | "cast" | "character" | "warden" | "notes" | "hints" | "items" | "script";

interface UndoStep { label: string; before: Record<string, unknown>; after: Record<string, unknown> }

/** Survives closing the studio to play a room, so Back lands where he was. */
const places = new Map<string, Place>();
let undoStack: UndoStep[] = [];

class WritersStudio {
  private view: View = "cast";
  private npcId: string | null = null;
  private online = true;
  private dirty = false;
  private lastRendered = "";
  private stopSync: () => void;
  private pending = new Map<string, unknown>();
  private pendingTimer = 0;
  private placeTimer = 0;
  private undoBar: HTMLElement | null = null;
  private undoTimer = 0;

  constructor(private root: HTMLElement, private store: ContentStore, _game: Game) {
    const pass = localStorage.getItem(PASS_KEY);
    this.view = !pass ? "login" : localStorage.getItem(SEEN_KEY) ? "cast" : "welcome";
    if (this.view === "cast") this.recallPlace();
    window.addEventListener("pagehide", this.leave);
    // Others' publishes arrive while the studio is open (never mid-typing).
    this.stopSync = studioLiveSync(store, () => { if (this.view !== "login") this.render(); });
  }

  /** Closing, playing a room, or leaving the page: nothing half-saved, and
   *  remember exactly where he was. */
  private leave = (): void => {
    this.flush();
    this.notePlace();
  };

  private here(): string { return `${this.view}|${this.npcId}`; }
  private scroller(): HTMLElement | null { return this.root.querySelector<HTMLElement>(".st-root"); }

  private notePlace(): void {
    const root = this.scroller();
    if (!root || this.view === "login" || !root.clientHeight) return;
    const p = capturePlace(root);
    places.set(this.here(), p);
    try { localStorage.setItem(PLACE_KEY, JSON.stringify({ view: this.view, npcId: this.npcId, place: { ...p, focus: undefined } })); } catch { /* private mode */ }
  }

  private recallPlace(): void {
    try {
      const s = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null") as { view: View; npcId: string | null; place: Place } | null;
      if (!s || s.view === "login" || s.view === "welcome") return;
      this.view = s.view;
      this.npcId = s.npcId;
      if (!places.has(this.here())) places.set(this.here(), s.place);
    } catch { /* unreadable: start at the cast */ }
  }

  private saveSoon(rel: string, data: unknown): void {
    this.pending.set(rel, data);
    clearTimeout(this.pendingTimer);
    this.pendingTimer = window.setTimeout(() => this.flush(), 400);
  }

  private flush(): void {
    clearTimeout(this.pendingTimer);
    const todo = [...this.pending];
    this.pending.clear();
    for (const [rel, data] of todo) void this.store.saveFile(rel, data);
    if (todo.length) this.dirty = true;
  }

  private async change(label: string, files: Record<string, unknown>, mutate: () => void, focus?: string): Promise<void> {
    this.flush();
    const snap = () => JSON.parse(JSON.stringify(files)) as Record<string, unknown>;
    const before = snap();
    mutate();
    const after = snap();
    for (const [rel, data] of Object.entries(files)) await this.store.saveFile(rel, data);
    this.dirty = true;
    undoStack.push({ label, before, after });
    if (undoStack.length > 30) undoStack.shift();
    this.render();
    if (focus) {
      const t = this.root.querySelector<HTMLTextAreaElement>(`[data-k="${CSS.escape(focus)}"]`);
      t?.focus({ preventScroll: true });
      if (t && this.scroller()) {
        const r = t.getBoundingClientRect(), b = this.scroller()!.getBoundingClientRect();
        if (r.bottom > b.bottom - 40) this.scroller()!.scrollTop += r.bottom - b.bottom + 120;
      }
    }
    this.offerUndo(label);
  }

  /** Take back the last change only: merged in reverse onto what's here now,
   *  so anything written since stays. */
  private async undo(): Promise<void> {
    const step = undoStack.pop();
    if (!step) return;
    this.flush();
    const all = this.store.allFiles();
    const now = Object.fromEntries(Object.keys(step.after).map((k) => [k, all[k] ?? step.after[k]]));
    const merged = mergeBundles(step.after, now, step.before) as Record<string, unknown>;
    for (const [rel, data] of Object.entries(merged)) await this.store.saveFile(rel, data);
    this.dirty = true;
    this.render();
    this.offerUndo(`Undone: ${step.label}`, false);
  }

  private offerUndo(msg: string, canUndo = true): void {
    this.undoBar?.remove();
    clearTimeout(this.undoTimer);
    const bar = el("div", { className: "wr-undo", role: "status" }, el("span", {}, msg),
      canUndo ? el("button", { className: "st-btn", onclick: () => { bar.remove(); void this.undo(); } }, "↶ Undo") : null);
    this.undoBar = bar;
    this.root.append(bar);
    this.undoTimer = window.setTimeout(() => bar.remove(), canUndo ? 9000 : 2500);
  }

  dispose(): void {
    this.leave();
    window.removeEventListener("pagehide", this.leave);
    clearTimeout(this.placeTimer);
    clearTimeout(this.undoTimer);
    this.stopSync();
    stopLinePreviews();
  }

  private ctx(): WriterContext {
    return {
      store: this.store,
      save: async (rel, data) => { await this.store.saveFile(rel, data); this.dirty = true; },
      saveSoon: (rel, data) => this.saveSoon(rel, data),
      change: (label, files, mutate, focus) => void this.change(label, files, mutate, focus),
      render: () => this.render(),
      flush: () => this.flush(),
      playRoom: (roomId) => tryInGame(roomId),
      openCast: () => this.goTo(() => { this.view = "cast"; this.npcId = null; }),
      openCharacter: (npcId) => this.goTo(() => { this.view = "character"; this.npcId = npcId; }),
    };
  }

  render(): void {
    this.flush();
    stopLinePreviews();
    // Every page remembers its own place, by content (place.ts): the same
    // page rebuilt keeps what he's looking at exactly where it was, and
    // coming back to a tab returns to where he left it.
    const here = this.here();
    const same = here === this.lastRendered;
    const old = this.scroller();
    const pos = same && old ? capturePlace(old) : places.get(here);
    this.lastRendered = here;
    clearTimeout(this.placeTimer);
    this.root.replaceChildren(...(this.undoBar?.isConnected ? [this.undoBar] : []));
    const shell = el("div", { className: "st-root" }, el("div", { className: "st-shell" }));
    const inner = shell.firstChild as HTMLElement;
    if (this.view === "script") inner.classList.add("st-wide");
    this.root.append(shell);
    if (this.view === "login") {
      inner.append(loginView(WRITER, (online) => {
        this.online = online;
        this.view = localStorage.getItem(SEEN_KEY) ? "cast" : "welcome";
        this.render();
      }));
      return;
    }
    inner.append(this.header());
    const ctx = this.ctx();
    switch (this.view) {
      case "welcome": inner.append(this.welcomeView()); break;
      case "character": inner.append(this.npcId ? characterView(ctx, this.npcId) : castView(ctx)); break;
      case "warden": inner.append(wardenView(ctx)); break;
      case "notes": inner.append(notesView(ctx)); break;
      case "hints": inner.append(hintsView(ctx)); break;
      case "items": inner.append(itemsView(ctx)); break;
      case "script": inner.append(scriptView(ctx)); break;
      default: inner.append(castView(ctx));
    }
    if (pos) restoreDetails(shell, pos);
    if (this.view === "script") scriptAttached(shell);
    if (pos) restorePlace(shell, pos, { focus: same });
    flushFrames(shell);
    shell.addEventListener("scroll", () => {
      clearTimeout(this.placeTimer);
      this.placeTimer = window.setTimeout(() => this.notePlace(), 250);
    }, { passive: true });
  }

  private goTo(go: () => void): void {
    this.notePlace();
    go();
    this.render();
  }

  private header(): HTMLElement {
    const pubInfo = this.store.publishedInfo;
    const nav = (label: string, title: string, views: View[], go: () => void) =>
      el("button", {
        className: `st-btn${views.includes(this.view) ? " st-on" : ""}`, title,
        onclick: () => this.goTo(go),
      }, label);
    return el(
      "div", { className: "st-header" },
      el("span", { className: "st-title" }, "✍ Writers Studio"),
      nav("👥 Cast", "Every resident and their whole arc", ["cast", "character"], () => { this.view = "cast"; this.npcId = null; }),
      nav("🎭 Warden", "Every taunt, by what triggers it", ["warden"], () => { this.view = "warden"; }),
      nav("📜 Notes", "The diary scraps", ["notes"], () => { this.view = "notes"; }),
      nav("💡 Hints", "In-world tutorial text", ["hints"], () => { this.view = "hints"; }),
      nav("🎒 Items", "Item and recipe one-liners", ["items"], () => { this.view = "items"; }),
      nav("📖 Master Script", "The whole campaign as one screenplay, in play order", ["script"], () => { this.view = "script"; }),
      this.online ? null : el("span", { className: "st-badge" }, "offline — publishing unavailable"),
      el("span", { className: "st-spacer" }),
      undoStack.length ? el("button", { className: "st-btn st-quiet", title: `Take back: ${undoStack[undoStack.length - 1].label}`,
        onclick: () => void this.undo() }, "↶ Undo") : null,
      el("button", { className: "st-btn st-quiet", onclick: () => this.goTo(() => { this.view = "welcome"; }) }, "How it works"),
      el("button", {
        className: "st-btn", title: "Close the studio and play the game with your draft lines",
        onclick: () => tryInGame(),
      }, "🎮 Try in game"),
      el("button", {
        className: "st-btn st-primary",
        title: pubInfo ? `Everyone playing the game gets your words. Last publish: ${pubInfo.publishedAt.slice(0, 16).replace("T", " ")}` : "Everyone playing the game gets your words",
        onclick: () => void this.publish(),
      }, "🚀 Publish writing")
    );
  }

  private welcomeView(): HTMLElement {
    const cast = buildCast(this.store.content);
    const gaps = cast.reduce((n, m) => n + castHealth(m).empty, 0);
    return el("div", {},
      el("div", { className: "st-card" },
        el("h2", { style: "margin:0 0 6px;color:#ffd166" }, "Welcome to the studio 👋"),
        el("p", {},
          `Every word in PlayPen is here — ${cast.length} residents with their dialog and quests, the Warden's every taunt, ` +
          `the diary notes, the hints, and the item one-liners. Right now ${gaps} dialog slot${gaps === 1 ? "" : "s"} ` +
          "are empty and everything else is a working draft, not scripture — improve any line you can beat."),
        el("div", { className: "st-steps" },
          el("div", { className: "st-step" }, el("b", {}, "1 · Read an arc"),
            "Open a character. Every room they appear in is listed in the order the player meets them, each with its own lines — so you can hear one voice across the whole game."),
          el("div", { className: "st-step" }, el("b", {}, "2 · Rewrite & see it"),
            "Type in a box and the real dialog box or Warden banner next to it updates as you go — real portrait, real typewriter, real wrap. Little flags under a line point out anything that breaks the house rules."),
          el("div", { className: "st-step" }, el("b", {}, "3 · Play it"),
            "“Play this room” drops you into that room in the actual game with your draft lines, before anyone else sees them."),
          el("div", { className: "st-step" }, el("b", {}, "4 · Publish"),
            "“Publish writing” ships your words to everyone playing. Publishing only ever changes dialog, quests, and text — never levels, art, or rules — and every publish is saved, so anything can be undone.")),
        el("div", { className: "st-note", style: "margin-top:12px" },
          "The fixed points: the voice rules, the cast identities, the iceberg (the words AI, simulation, program, code, construct, iteration, algorithm, data, server never appear), " +
          "and the ending — they leave as themselves, and that's new. Everything else is yours."),
        el("div", { className: "st-row", style: "margin-top:12px" },
          el("button", {
            className: "st-btn st-primary",
            onclick: () => { localStorage.setItem(SEEN_KEY, "1"); this.view = "cast"; this.render(); },
          }, "Meet the cast →"))));
  }

  private async publish(): Promise<void> {
    this.flush();
    const ok = await publishScoped(WRITER, this.store, {
      confirm:
        "Publish your writing to everyone playing PlayPen?\n\n" +
        "Only dialog, quests, and text are ever published from the studio — levels, art, and game rules stay exactly as they are. " +
        "Every publish is kept in history, so this can always be undone.",
      note: "writing update from the studio",
      what: "words",
    });
    if (ok) {
      this.dirty = false;
      undoStack = []; // the draft now starts from live; old steps no longer apply
      this.render();
    }
  }
}
