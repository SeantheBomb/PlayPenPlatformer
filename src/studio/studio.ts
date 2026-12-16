// PlayPen Art Studio — the artist-facing home for ALL game art. Lives on
// the same site as the game (?art), gated by its own password
// (ARTIST_PASSWORD, separate from the editor's), and publishes through the
// server's art-scoped path so it can only ever change how things look.
//
// UX contract (Sean, 2026-08-12): a non-technical artist should be able to
// walk in cold and follow the journey — see what needs art, download
// templates, draw in her own tools (Aseprite/Photoshop/Illustrator), drop
// the results in, try them in the real game, publish when happy.
import type { ContentStore } from "../data/content";
import type { Game } from "../game/game";
import { el, toast } from "../editor/forms";
import { openPixelEditor } from "../editor/pixeleditor";
import { getImage, spriteRect } from "../engine/renderer";
import { TILE } from "../engine/tilemap";
import { artBox, buildAssets, assetStatus, GROUP_ORDER, withEditedFrames, type ArtAsset, type AssetGroup } from "./assets";
import { choiceFrames, planLookFill, sourceRef, timingFor, type AseImport } from "./aseprite";
import { chooseFromAseprite } from "./asepick";
import { patternPanel } from "./tilepattern";
import { effectsPanel, stopEffectsPreview } from "./effects";
import { ALT, listedLooks, lookAsset, looksDrawn, looksStrip, lookSubject, MAIN, stopLooksPreview, whenCard, type LooksCtx } from "./looks";
import { newStyle, styleAsset, styleHolder, stylesOf, stylesRow } from "./randomstyles";
import { MAX_STYLES } from "../engine/styles";
import type { StageSubject } from "./stagebuild";
import { artSizeCard, collisionBox } from "./artsize";
import { assetLevels, levelOrder } from "./levels";
import { hasStoryPanel, setStoryHidden, STORY_CSS, storyHidden, storyPanel } from "./storypanel";
import { storyTeaser } from "./charstory";
import { Board, BOARD_CSS, boardBadge, boardPanel, STATUS_LABEL, STATUS_ORDER } from "./board";
import { defaultBusy, whoAmI } from "./collab";
import { importFiles, sliceStrip, imageSize } from "./importers";
import { downloadFrame, downloadStrip, downloadContactSheet } from "./exporters";
import { openSvgEditor, rasterizeSeedTight } from "./svgeditor";
import { environmentsView, layerSetView, stopEnvironmentPreview, type EnvContext } from "./environments";
import { ensureStudioStyles, loginView, publishScoped, studioLiveSync, tryInGame, type StudioCredential } from "./shell";

const PASS_KEY = "playpen.artist.password";
const SEEN_KEY = "playpen.artist.welcomed";
/** The artist's credential + login copy; the shell handles the rest. */
const ARTIST: StudioCredential = {
  passKey: PASS_KEY,
  header: "x-artist-password",
  endpoint: "/api/artist",
  title: "🎨 PlayPen Art Studio",
  blurb: "Welcome! This is where all of PlayPen's artwork lives. Enter the studio password Sean gave you to get started.",
};


let active: Studio | null = null;

export function openStudio(root: HTMLElement, store: ContentStore, game: Game): void {
  ensureStudioStyles();
  active = new Studio(root, store, game);
  active.render();
}

/** The effects preview keeps running across re-renders of the SAME page (so
 *  a slider drag doesn't restart the loop); anywhere else, it stops. */
let fxPage = "";
function stopEffectsPreviewUnlessStaying(view: string, key: string | null): void {
  const here = `${view}|${key}`;
  if (view !== "detail" || here !== fxPage) { stopEffectsPreview(); stopLooksPreview(); }
  fxPage = here;
}

export function closeStudio(root: HTMLElement): void {
  stopEffectsPreview();
  stopLooksPreview();
  fxPage = "";
  active?.dispose();
  root.replaceChildren();
  active = null;
}

type Filter = "all" | "needs-art" | "custom" | "animated";
type View = "login" | "welcome" | "gallery" | "detail" | "environments" | "layerset";

class Studio {
  private assets: ArtAsset[] = [];
  private view: View = "gallery";
  private layerSetId: string | null = null;
  private selectedKey: string | null = null;
  private filter: Filter = "all";
  private group: AssetGroup | "all" = "all";
  private search = "";
  /** Gallery level filter: "all", a room id, or "none" (placed nowhere). */
  private level = "all";
  /** Asset key → rooms it appears in (recomputed with the assets). */
  private levels = new Map<string, Set<string>>();
  /** Live coordination board (status/owner/note per asset — D1, not content). */
  private board = new Board(() => ({ "x-artist-password": localStorage.getItem(PASS_KEY) ?? "" }));
  /** Board filters: "any" | a status | "none"; "any" | an owner | "mine" | "nobody". */
  private statusFilter = "any";
  private ownerFilter = "any";
  /** A board change arrived while she was mid-gesture — redraw when quiet. */
  private boardRenderPending = false;
  private online = true;
  private timer: number | undefined;
  private dirty = false;
  /** Per-asset pixel-editor resolution choice (1×/2×/4× the drawn box) —
   *  in-memory only, defaults to 1×. This is what "adjust the resolution"
   *  means for the BUILT-IN pixel editor; importing an already-sized file
   *  from Aseprite/Photoshop is the other route and needs no control here. */
  private pixelResMult = new Map<string, number>();
  /** Import feedback that must survive the post-import re-render. */
  private pendingNotes: { key: string; notes: string[]; errors: string[] } | null = null;
  /** A tile image whose size fits several pattern layouts, just imported —
   *  the pattern panel asks which one she meant (never guessed). */
  private pendingLayout: { key: string; w: number; h: number } | null = null;
  /** Natural-fit assets whose missing art bounds were measured this session. */
  private boundsTried = new Set<string>();
  /** The last .aseprite dropped on an asset this session — lets "use a
   *  different tag" re-pick without asking her to find the file again. */
  private recentAse: { key: string; ase: AseImport } | null = null;
  /** Which look of each asset the page is editing (asset key → look id). */
  private lookSel = new Map<string, string>();
  /** `${asset}|${look}` -> selected random style ("" = the look's own art). */
  private styleSel = new Map<string, string>();
  private stopSync: () => void;

  constructor(
    private root: HTMLElement,
    private store: ContentStore,
    private game: Game
  ) {
    this.assets = buildAssets(store);
    this.levels = assetLevels(store.content);
    const pass = localStorage.getItem(PASS_KEY);
    this.view = !pass ? "login" : localStorage.getItem(SEEN_KEY) ? "gallery" : "welcome";
    // Animated thumbnails: cheap periodic repaint of whatever's on screen.
    this.timer = window.setInterval(() => {
      this.repaintCanvases();
      if (this.boardRenderPending && !defaultBusy()) { this.boardRenderPending = false; this.render(); }
    }, 180);
    ensureBoardStyles();
    this.board.onChange(() => {
      if (this.view === "gallery" || this.view === "detail" || this.view === "environments" || this.view === "layerset") {
        this.boardRenderPending = true; // drawn by the timer above at a quiet moment
      }
    });
    this.board.start();
    // Others' publishes arrive while the studio is open; applied only at a
    // quiet moment, then the page is rebuilt from the merged content.
    this.stopSync = studioLiveSync(store, () => { if (this.view !== "login") this.refresh(); });
  }

  dispose(): void {
    this.board.stop();
    this.stopSync();
    if (this.timer) clearInterval(this.timer);
  }

  private refresh(): void {
    this.rebuildAssets();
    this.render();
  }

  private assetsFor: unknown = null;
  private rebuildAssets(): void {
    this.assets = buildAssets(this.store);
    this.levels = assetLevels(this.store.content);
    this.assetsFor = this.store.content;
  }

  private asset(key: string | null): ArtAsset | undefined {
    return this.assets.find((a) => a.key === key);
  }

  // ================= RENDER =================

  private lastRendered = "";

  render(): void {
    // Every save re-assembles store.content, so handles from an earlier
    // render point at objects the store no longer holds. ONE render = one
    // content object: mixing generations meant a save from a stale handle
    // wrote its old copy of the file over newer edits made on this page
    // (an effect or look added after the page loaded, then art dropped).
    if (this.assetsFor !== this.store.content) this.rebuildAssets();
    stopEnvironmentPreview(); // never leave a rAF loop drawing into a detached canvas
    stopEffectsPreviewUnlessStaying(this.view, this.selectedKey);
    // Re-rendering the SAME page (a setting changed, art saved) keeps her
    // scroll position — tweaking a control near the bottom must not jump
    // the page back to the top. Navigating somewhere new starts at the top.
    const here = `${this.view}|${this.selectedKey}|${this.layerSetId}`;
    const prevScroll = here === this.lastRendered
      ? (this.root.querySelector(".st-root") as HTMLElement | null)?.scrollTop ?? 0
      : 0;
    this.lastRendered = here;
    this.root.replaceChildren();
    const shell = el("div", { className: "st-root" }, el("div", { className: "st-shell" }));
    const inner = shell.firstChild as HTMLElement;
    this.root.append(shell);
    if (this.view === "login") return void inner.append(this.loginView());
    inner.append(this.header());
    if (this.view === "welcome") inner.append(this.welcomeView());
    else if (this.view === "environments") inner.append(environmentsView(this.envContext()));
    else if (this.view === "layerset" && this.layerSetId) inner.append(layerSetView(this.envContext(), this.layerSetId));
    else if (this.view === "detail" && this.asset(this.selectedKey)) {
      if (this.selectedKey && !storyHidden() && hasStoryPanel(this.store.content, this.selectedKey)) inner.classList.add("st-wide");
      inner.append(this.detailView(this.asset(this.selectedKey)!));
    }
    else inner.append(this.galleryView());
    this.repaintCanvases();
    if (prevScroll) shell.scrollTop = prevScroll;
  }

  private header(): HTMLElement {
    const pubInfo = this.store.publishedInfo;
    // Sections on the left, actions on the right. Both sections are always
    // reachable from anywhere — there used to be no way back to the gallery
    // except via "How it works", which is a detour through onboarding.
    const inGallery = this.view === "gallery" || this.view === "detail";
    const inEnv = this.view === "environments" || this.view === "layerset";
    const nav = (label: string, title: string, active: boolean, go: () => void) =>
      el("button", {
        className: `st-btn${active ? " st-on" : ""}`, title,
        onclick: () => { go(); this.render(); },
      }, label);
    return el(
      "div", { className: "st-header" },
      el("span", { className: "st-title" }, "🎨 PlayPen Art Studio"),
      nav("🖼 Gallery", "Every drawable thing in the game", inGallery, () => { this.view = "gallery"; }),
      nav("🌄 Environments", "Layered scrolling backdrops that give rooms depth", inEnv, () => {
        this.view = "environments";
        this.layerSetId = null; // top-level nav lands on the set list, not the last set
      }),
      this.online ? null : el("span", { className: "st-badge" }, "offline — publishing unavailable"),
      el("span", { className: "st-spacer" }),
      el("button", { className: "st-btn st-quiet", onclick: () => { this.view = "welcome"; this.render(); } }, "How it works"),
      el("button", {
        className: "st-btn", title: "One PNG with every asset's current look — reference for your art app",
        onclick: () => this.downloadSheet(),
      }, "⬇ Reference sheet"),
      el("button", {
        className: "st-btn", title: "Close the studio and play the game with your draft art",
        onclick: () => this.tryInGame(),
      }, "🎮 Try in game"),
      el("button", {
        className: "st-btn st-primary",
        title: pubInfo ? `Everyone playing the game gets your art. Last publish: ${pubInfo.publishedAt.slice(0, 16).replace("T", " ")}` : "Everyone playing the game gets your art",
        onclick: () => this.publish(),
      }, "🚀 Publish art")
    );
  }

  // ---- Login ----

  private loginView(): HTMLElement {
    return loginView(ARTIST, (online) => {
      this.online = online;
      this.view = localStorage.getItem(SEEN_KEY) ? "gallery" : "welcome";
      this.render();
    });
  }

  // ---- Welcome / journey ----

  private welcomeView(): HTMLElement {
    const needs = this.assets.filter((a) => assetStatus(a) === "needs-art").length;
    return el(
      "div", {},
      el(
        "div", { className: "st-card" },
        el("h2", { style: "margin:0 0 6px;color:#ffd166" }, "Welcome to the studio 👋"),
        el("p", {},
          "Every piece of art in PlayPen is listed in the gallery here — characters, tiles, objects, items, enemies. ",
          `Right now the game draws most things itself with simple shapes ("procedural"), and ${needs} slots are waiting for real art. `,
          "You can replace as much or as little as you like: tweak one tile, or overhaul the whole game's look. Your call."),
        el(
          "div", { className: "st-steps" },
          el("div", { className: "st-step" }, el("b", {}, "1 · Browse & pick"),
            "Open the gallery, find something you want to draw. Its card shows the exact size the game draws it at (e.g. 16×16). Bigger art works too — it gets fitted to that box, and shows up extra crisp."),
          el("div", { className: "st-step" }, el("b", {}, "2 · Draw it your way"),
            "Download the current look as a template, or start fresh in Aseprite, Photoshop, Illustrator — anything. PNGs, animation strips, numbered frame sequences, GIFs, and SVGs all import. There are quick built-in pixel & shape editors here too."),
          el("div", { className: "st-step" }, el("b", {}, "3 · Drop it in & try it"),
            "Drag your file onto the asset's page. Then hit “Try in game” — the real game runs right here with your art, before anyone else sees it."),
          el("div", { className: "st-step" }, el("b", {}, "4 · Publish"),
            "Happy with it? “Publish art” ships your work to everyone playing PlayPen. Publishing only ever touches artwork — you can't break the game, promise. Every publish is saved, so anything can be undone.")
        ),
        el("div", { className: "st-row", style: "margin-top:12px" },
          el("button", {
            className: "st-btn st-primary",
            onclick: () => { localStorage.setItem(SEEN_KEY, "1"); this.view = "gallery"; this.render(); },
          }, "Open the gallery →"))
      )
    );
  }

  // ---- Gallery ----

  private galleryView(): HTMLElement {
    const wrap = el("div", {});
    const filters: [Filter, string][] = [
      ["all", "All"], ["needs-art", "Needs art"], ["custom", "Has art"], ["animated", "Animated"],
    ];
    const searchBox = el("input", {
      className: "st-search", placeholder: "🔍 Search…", value: this.search,
      oninput: (ev: Event) => {
        this.search = (ev.target as HTMLInputElement).value.toLowerCase();
        list.replaceChildren(...this.galleryGroups());
      },
    });
    wrap.append(
      el("div", { className: "st-filters" },
        ...filters.map(([f, label]) => el("button", {
          className: `st-chip ${this.filter === f ? "st-on" : ""}`,
          onclick: () => { this.filter = f; this.render(); },
        }, label)),
        el("span", { className: "st-sep" }, " "),
        this.levelSelect(),
        this.statusSelect(),
        this.ownerSelect(),
        el("span", { className: "st-sep" }, " "),
        ...(["all", ...GROUP_ORDER] as (AssetGroup | "all")[]).map((g) => el("button", {
          className: `st-chip ${this.group === g ? "st-on" : ""}`,
          onclick: () => { this.group = g; this.render(); },
        }, g === "all" ? "Everything" : g)),
        searchBox)
    );
    const list = el("div", {});
    list.append(...this.galleryGroups());
    wrap.append(list);
    return wrap;
  }

  /** "Which level is this for?" — campaign order, so it reads like the game. */
  private levelSelect(): HTMLElement {
    const sel = el("select", {
      className: "st-search", title: "Only show art that appears in this level",
      onchange: (ev: Event) => { this.level = (ev.target as HTMLSelectElement).value; this.render(); },
    }) as HTMLSelectElement;
    const opt = (value: string, label: string) => {
      const o = el("option", { value }, label) as HTMLOptionElement;
      o.selected = this.level === value;
      return o;
    };
    sel.append(
      opt("all", "🗺 Every level"),
      ...levelOrder(this.store.content).map((r, i) => opt(r.id, `${i + 1}. ${r.name}`)),
      opt("none", "Not in any level")
    );
    return sel;
  }

  private filterSelect(current: string, options: [string, string][], title: string, set: (v: string) => void): HTMLElement {
    const sel = el("select", {
      className: "st-search", title,
      onchange: (ev: Event) => { set((ev.target as HTMLSelectElement).value); this.render(); },
    }) as HTMLSelectElement;
    for (const [value, label] of options) {
      const o = el("option", { value }, label) as HTMLOptionElement;
      o.selected = current === value;
      sel.append(o);
    }
    return sel;
  }

  private statusSelect(): HTMLElement {
    return this.filterSelect(this.statusFilter, [
      ["any", "📋 Any status"],
      ...STATUS_ORDER.map((s) => [s, STATUS_LABEL[s]] as [string, string]),
      ["none", "No status yet"],
    ], "Filter by board status", (v) => { this.statusFilter = v; });
  }

  private ownerSelect(): HTMLElement {
    const me = whoAmI();
    return this.filterSelect(this.ownerFilter, [
      ["any", "👤 Anyone"],
      ...(me ? [["mine", `Mine (${me})`] as [string, string]] : []),
      ...this.board.owners().filter((n) => n !== me).map((n) => [`owner:${n}`, n] as [string, string]),
      ["nobody", "Unassigned"],
    ], "Filter by owner", (v) => { this.ownerFilter = v; });
  }

  /** Level names an asset appears in, in campaign order. */
  private levelNames(a: ArtAsset): string[] {
    const rooms = this.levels.get(a.key);
    if (!rooms) return [];
    return levelOrder(this.store.content).filter((r) => rooms.has(r.id)).map((r) => r.name);
  }

  private visibleAssets(): ArtAsset[] {
    return this.assets.filter((a) => {
      const b = this.board.get(a.key);
      if (this.statusFilter === "none" ? !!b?.status : this.statusFilter !== "any" && b?.status !== this.statusFilter) return false;
      if (this.ownerFilter === "nobody" && b?.owner) return false;
      if (this.ownerFilter === "mine" && (!b?.owner || b.owner !== whoAmI())) return false;
      if (this.ownerFilter.startsWith("owner:") && b?.owner !== this.ownerFilter.slice(6)) return false;
      if (this.level === "none" ? this.levels.has(a.key) : this.level !== "all" && !this.levels.get(a.key)?.has(this.level)) return false;
      if (this.group !== "all" && a.group !== this.group) return false;
      if (this.filter !== "all" && assetStatus(a) !== this.filter) return false;
      if (this.search && !(`${a.label} ${a.sublabel ?? ""} ${a.key}`.toLowerCase().includes(this.search))) return false;
      return true;
    });
  }

  private galleryGroups(): HTMLElement[] {
    const out: HTMLElement[] = [];
    const visible = this.visibleAssets();
    for (const g of GROUP_ORDER) {
      const inGroup = visible.filter((a) => a.group === g);
      if (!inGroup.length) continue;
      const done = inGroup.filter((a) => assetStatus(a) !== "needs-art").length;
      out.push(el("div", { className: "st-grouphead" }, `${g} · ${done}/${inGroup.length} have art`));
      out.push(el("div", { className: "st-grid" }, ...inGroup.map((a) => this.assetCard(a))));
    }
    if (!out.length) out.push(el("p", { className: "st-hint" }, "Nothing matches — try a different filter or search."));
    return out;
  }

  private assetCard(a: ArtAsset): HTMLElement {
    const cv = el("canvas", { className: "st-thumb", width: 56, height: 56 }) as HTMLCanvasElement;
    (cv as unknown as { ppDraw: () => void }).ppDraw = () => {
      const ctx = cv.getContext("2d")!;
      ctx.clearRect(0, 0, 56, 56);
      a.drawCurrent(ctx, 4, 4, 48);
    };
    const status = assetStatus(a);
    const statusLabel = status === "needs-art" ? "needs art" : status === "animated" ? "animated" : "has art";
    return el(
      "div", { className: "st-cardasset", onclick: () => { this.selectedKey = a.key; this.view = "detail"; this.render(); } },
      cv,
      el("span", { className: "st-name" }, a.label),
      el("span", { className: "st-dim" }, (() => {
        const b = artBox(a);
        return b.spanX > 1 || b.spanY > 1
          ? `${a.drawnW}×${a.drawnH} tiles · ${b.spanX}×${b.spanY} pattern`
          : `drawn at ${a.drawnW}×${a.drawnH}`;
      })()),
      el("span", { className: `st-status ${status}` }, statusLabel),
      ...(() => {
        const s = lookSubject(this.store.content, a.key);
        const n = s && looksDrawn(a, s);
        const k = s ? (s.def.randomStyles?.length ?? 0) + listedLooks(s).reduce((t, l) => t + (l.randomStyles?.length ?? 0), 0) : 0;
        return [
          ...(n && n.total > 1 ? [el("span", { className: "st-dim" }, `${n.drawn} of ${n.total} looks drawn`)] : []),
          ...(k ? [el("span", { className: "st-dim" }, `🎲 ${k} random style${k === 1 ? "" : "s"}`)] : []),
        ];
      })(),
      ...[boardBadge(this.board.get(a.key))].filter((x): x is HTMLElement => !!x),
      ...(() => {
        const t = storyTeaser(this.store.content, a.key);
        return t ? [el("span", { className: "st-story", title: `Lorne's note: ${t}` }, `📖 ${t}`)] : [];
      })()
    );
  }

  // ---- Detail ----

  private detailView(base: ArtAsset): HTMLElement {
    // The whole page edits ONE look of this asset: `a` is the selected look
    // as an asset of its own, so every art tool below just follows.
    const looksCtx = this.looksContext(base);
    const a = !looksCtx ? base : looksCtx.style
      ? styleAsset(base, looksCtx.subject, looksCtx.selected, looksCtx.style, looksCtx.content, looksCtx.save)
      : lookAsset(base, looksCtx.subject, looksCtx.selected, looksCtx.content, looksCtx.save);
    const isLook = a !== base;
    const art = a.read();
    const wrap = el("div", {});
    const storyOn = hasStoryPanel(this.store.content, base.key);
    const notes = el("div", {});
    const showNotes = (msgs: string[], errs: string[]) => {
      // Stash too: a successful import re-renders the view, and the artist
      // still needs to see "I fixed your SVG's size" / "this file was
      // rejected" afterwards.
      this.pendingNotes = { key: a.key, notes: msgs, errors: errs };
      notes.replaceChildren(
        ...errs.map((m) => el("div", { className: "st-note st-err" }, `⚠ ${m}`)),
        ...msgs.map((m) => el("div", { className: "st-note" }, m))
      );
    };
    if (this.pendingNotes?.key === a.key) {
      const p = this.pendingNotes;
      notes.replaceChildren(
        ...p.errors.map((m) => el("div", { className: "st-note st-err" }, `⚠ ${m}`)),
        ...p.notes.map((m) => el("div", { className: "st-note" }, m))
      );
      this.pendingNotes = null;
    }

    wrap.append(el("div", { className: "st-row" },
      el("button", { className: "st-btn st-quiet", onclick: () => { this.view = "gallery"; this.render(); } }, "← Back to gallery"),
      el("span", { className: "st-title", style: "font-size:17px" }, base.label),
      el("span", { className: "st-hint" }, base.sublabel ?? ""),
      ...(storyOn && storyHidden() ? [el("button", { className: "st-btn sp-show",
        title: "Show the writer's notes and scenes for this character",
        onclick: () => { setStoryHidden(false); this.render(); } }, "📖 Show story")] : [])
    ));
    {
      const names = this.levelNames(base);
      const total = levelOrder(this.store.content).length;
      wrap.append(el("p", { className: "st-hint", style: "margin:2px 0 10px" },
        names.length === 0 ? "🗺 Not in any level yet."
          : names.length === total ? "🗺 Appears in every level."
          : `🗺 Appears in: ${names.join(", ")}`));
      if (looksCtx) {
        wrap.append(looksStrip(looksCtx));
        const row = stylesRow(looksCtx);
        if (row) wrap.append(row);
      }
      if (isLook) wrap.append(el("div", { className: "st-hint" }, `Status for “${a.lookLabel}”:`));
      wrap.append(boardPanel(this.board, a.key));
    }

    // Tiles: the pattern panel comes first — it decides how big the art is,
    // which everything below (zoom, editors, sizes) follows.
    if (a.pattern && !isLook) {
      const justImported = this.pendingLayout?.key === a.key ? this.pendingLayout : null;
      wrap.append(patternPanel({
        asset: a,
        content: this.store.content,
        changed: () => this.render(),
        playRoom: (roomId) => this.tryInGame(roomId),
        repeatArtToFill: () => this.repeatArtToFill(a),
        justImported: justImported ? { w: justImported.w, h: justImported.h } : null,
        dismissImport: () => { this.pendingLayout = null; },
      }));
    }
    const box = artBox(a);
    const isPattern = box.spanX > 1 || box.spanY > 1;
    if (a.natural) {
      // Art saved before bounds were recorded: measure it once, quietly.
      const cur = a.read();
      if ((cur.frames.length || cur.alt) && !a.natural.bounds() && !this.boundsTried.has(a.key)) {
        this.boundsTried.add(a.key);
        void a.natural.refreshBounds().then(() => this.render());
      }
      wrap.append(artSizeCard({
        asset: a,
        content: this.store.content,
        frameUri: () => this.animFrame(a.read()),
        changed: () => { this.dirty = true; this.render(); },
      }));
    }

    // Big preview at the in-game box, shown at 3 zooms so stretching and
    // detail are obvious before she ever hits play.
    const zoomRow = el("div", { className: "st-zoomrow" });
    for (const z of isPattern ? [1, 2, 4] : [2, 4, 8]) {
      // Two earlier attempts at this both broke on assets whose procedural
      // look deliberately draws OUTSIDE its nominal box — checkpoint's
      // flag reaches ~2x its own declared width, brazier's halo extends
      // a 15px-radius glow around a 16px box (Sean, 2026-08-12, twice).
      // cell=min(w,h) only filled a square corner; a plain cell=max(w,h)
      // SQUARE canvas centered correctly but still clipped brazier's
      // halo, because making the canvas bigger alongside cell scales
      // both together and the extra room cancels out.
      //
      // The fix has to DECOUPLE the two: `cell` sets the content's scale
      // (kept at the box's own larger dimension × z, same "1 logical
      // unit = z screen px" a plain zoom implies) while the CANVAS is
      // made bigger than that and the (cell×cell) square is centered
      // inside it — so extra canvas room actually becomes extra headroom
      // around the content instead of just re-scaling it back down.
      // PAD=2 covers the worst case seen (brazier's halo needs ~1.9x).
      const cell = Math.max(box.w, box.h) * z;
      const PAD = isPattern ? 1 : 2; // tiles never draw outside their box
      const side = cell * PAD;
      const cv = el("canvas", {
        className: "st-previewbig", width: side, height: side,
        style: "max-width:200px;max-height:200px",
        title: isPattern
          ? `${z}× zoom of one full copy of the pattern (${box.spanX}×${box.spanY} tiles), assembled from the pieces the game draws`
          : `${z}× zoom of the in-game ${a.drawnW}×${a.drawnH} box`,
      }) as HTMLCanvasElement;
      (cv as unknown as { ppDraw: () => void }).ppDraw = () => {
        const ctx = cv.getContext("2d")!;
        ctx.clearRect(0, 0, cv.width, cv.height);
        if (isPattern && a.pattern) {
          // Through the real per-tile slicing, starting at the world tile
          // whose piece is the image's top-left — so a wrong-sized image
          // shows here exactly as wrong as it would in a room.
          const pt = a.pattern.read();
          a.pattern.drawWorld(ctx, 0, 0, TILE * z, pt.spanX, pt.spanY, pt.offsetX, pt.offsetY);
          return;
        }
        const current = a.read();
        const uri = this.animFrame(current);
        if (uri) {
          const img = getImage(uri);
          if (img) {
            // Custom art previews exactly as the game maps it onto the box
            // (spriteRect — the same function drawSprite uses): stretched
            // for "fill" slots, its own shape for "height" slots. Centered
            // within the padded canvas — the canvas is a viewport.
            const bw = box.w * z, bh = box.h * z;
            const bx = (cv.width - bw) / 2, by = (cv.height - bh) / 2;
            const r = spriteRect(img.naturalWidth, img.naturalHeight, bx, by, bw, bh, { fit: a.fit ?? "fill" });
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img, r.x, r.y, r.w, r.h);
            return;
          }
        }
        a.drawCurrent(ctx, (cv.width - cell) / 2, (cv.height - cell) / 2, cell);
      };
      zoomRow.append(el("div", {}, cv, el("div", { className: "st-hint", style: "text-align:center" }, `${z}×`)));
    }
    if (!a.natural) wrap.append(el("div", { className: "st-card" },
      el("div", { className: "st-hint" }, a.fit === "natural"
        ? "Drawn at your art's own size (1 art pixel = 1 game pixel), standing on the floor."
        : isPattern
        ? `One copy of your pattern covers ${box.spanX}×${box.spanY} tiles (${box.w}×${box.h} at 1×). Any resolution works — ${box.w * 2}×${box.h * 2} or bigger just looks crisper. Keep the ${box.spanX}:${box.spanY} shape so each tile's piece stays square.`
        : `The game draws this in a ${a.drawnW}×${a.drawnH} box. Any resolution works — art is fitted to the box (higher res = crisper on screen). Match the ${a.drawnW}:${a.drawnH} shape to avoid stretching.`),
      zoomRow));

    // Frames + fps
    const framesCard = el("div", { className: "st-card" });
    const renderFrames = () => {
      const current = a.read();
      framesCard.replaceChildren(
        el("b", {}, current.frames.length > 1 ? `Animation — ${current.frames.length} frames` : current.frames.length === 1 ? "Current art" : "No custom art yet"),
        el("div", { className: "st-frames" },
          ...current.frames.map((uri, i) => {
            const cell = el("div", { className: "st-frame" });
            const cv = el("canvas", { width: 44, height: 44 }) as HTMLCanvasElement;
            const ctx = cv.getContext("2d")!;
            const img = getImage(uri);
            if (img) {
              ctx.imageSmoothingEnabled = false;
              const s = Math.min(44 / img.naturalWidth, 44 / img.naturalHeight);
              ctx.drawImage(img, (44 - img.naturalWidth * s) / 2, (44 - img.naturalHeight * s) / 2,
                img.naturalWidth * s, img.naturalHeight * s);
            }
            cell.append(cv);
            if (current.frames.length > 0) {
              cell.append(el("button", {
                className: "st-framex", title: "Remove this frame",
                onclick: async (ev: Event) => {
                  ev.stopPropagation();
                  const next = current.frames.filter((_, j) => j !== i);
                  // Keep per-frame timing aligned with the frames that remain.
                  const durations = current.durations?.filter((_, j) => j !== i);
                  await a.write({ ...current, frames: next, durations });
                  this.refresh();
                },
              }, "✕"));
            }
            return cell;
          })),
        current.frames.length > 1 ? (() => {
          // Per-frame timing from Aseprite plays exactly as authored; the
          // slider is the way out to one even speed, and says so.
          const timed = !!current.durations && current.durations.length === current.frames.length;
          const label = el("span", { className: "st-hint" },
            timed ? "timing from Aseprite (each frame as you set it)" : `${current.fps} frames/sec`);
          return el("div", { className: "st-row" },
            el("span", { className: "st-hint" }, "Speed:"),
            el("input", {
              type: "range", min: 1, max: 24, value: current.fps,
              title: timed ? "Moving this switches to one even speed for every frame" : "",
              oninput: async (ev: Event) => {
                const fps = Number((ev.target as HTMLInputElement).value);
                label.textContent = `${fps} frames/sec`;
                await a.write({ ...a.read(), fps, durations: undefined });
              },
            }),
            label);
        })() : el("span", {}),
        this.asepriteRow(a, current.source)
      );
    };
    renderFrames();
    wrap.append(framesCard);

    // Drop zone
    const drop = el("div", { className: "st-drop" },
      el("div", { style: "font-size:26px" }, "⬇"),
      el("div", {}, isLook ? `Drop art for “${a.lookLabel}” here — or click to browse` : "Drop art here — or click to browse"),
      el("div", { className: "st-hint" },
        a.animatable
          ? "PNG · SVG · GIF · .aseprite (pick a tag) · Aseprite strip (auto-split) · several numbered PNGs = animation frames"
          : "PNG, SVG or .aseprite — this slot is a single image (no animation)")
    );
    const handleFiles = async (files: File[]) => {
      const result = await importFiles(files);
      if (result.aseprite) {
        const said = await this.applyAseprite(a, result.aseprite);
        if (said) said.push(...await this.fitNotes(a, a.read().frames[0]));
        if (said && looksCtx) said.push(...await this.fillOtherLooks(base, looksCtx, result.aseprite));
        showNotes([...result.notes, ...(said ?? ["Import cancelled — nothing changed."])], result.errors);
        if (!said) return;
        if (a.pattern && !isLook) {
          const dims = await imageSize(a.read().frames[0]);
          this.pendingLayout = dims ? { key: a.key, w: dims.w, h: dims.h } : null;
        }
        toast("Art saved to your draft — hit “Try in game” to see it live.");
        this.refresh();
        return;
      }
      if (result.stripCandidate && a.animatable) {
        const { uri, count } = result.stripCandidate;
        const dims = await imageSize(uri);
        if (dims && confirm(
          `This image is ${dims.w}×${dims.h} — it looks like an animation strip of ${count} frames of ${dims.h}×${dims.h}.\n\n` +
          `OK = split it into ${count} animation frames\nCancel = keep it as one still image` +
          (a.pattern ? " (e.g. a wide pattern spread across several tiles — you'll be asked next)" : "")
        )) {
          result.frames = await sliceStrip(uri, count);
          result.notes.push(`Split into ${count} frames.`);
        }
      }
      showNotes(result.notes, result.errors);
      if (!result.frames.length) return;
      const frames = a.animatable ? result.frames : [result.frames[0]];
      if (!a.animatable && result.frames.length > 1) {
        showNotes([...result.notes, "This slot takes a single image — used the first file."], result.errors);
      }
      await a.write({ ...a.read(), frames, fps: a.read().fps, durations: undefined, source: undefined });
      this.dirty = true;
      const fit = await this.fitNotes(a, frames[0]);
      if (fit.length) showNotes([...result.notes, ...fit], result.errors);
      if (a.pattern && !isLook) {
        // A 32×32 image on a 16×16 tile could be extra detail OR a 2×2
        // pattern — ambiguous by nature, so ask instead of guessing.
        const dims = await imageSize(frames[0]);
        this.pendingLayout = dims ? { key: a.key, w: dims.w, h: dims.h } : null;
      }
      toast("Art saved to your draft — hit “Try in game” to see it live.");
      this.refresh();
    };
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("st-over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("st-over"));
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      drop.classList.remove("st-over");
      void handleFiles([...(e.dataTransfer?.files ?? [])]);
    });
    drop.addEventListener("click", () => {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = a.animatable;
      input.accept = "image/png,image/gif,image/webp,image/svg+xml,.svg,.aseprite,.ase";
      input.onchange = () => void handleFiles([...(input.files ?? [])]);
      input.click();
    });
    wrap.append(drop, notes);

    // Built-in editors + downloads + revert
    const mults = [1, 2, 4].filter((m) => m === 1 || Math.max(box.w, box.h) * m <= 128);
    const mult = mults.includes(this.pixelResMult.get(a.key) ?? 1) ? (this.pixelResMult.get(a.key) ?? 1) : 1;
    const resSelect = el(
      "select", {
        className: "st-chip",
        title: "Draw at higher resolution for extra detail — the game fits it into the box either way, so a higher resolution just looks crisper on screen",
        onchange: (ev: Event) => this.pixelResMult.set(a.key, Number((ev.target as HTMLSelectElement).value)),
      },
      ...mults.map((m) => {
        // Natural-size art edits on its own canvas, not the collision box.
        const own = a.natural && art.frames[0] ? getImage(art.frames[0]) : null;
        const gw = own ? Math.max(own.naturalWidth, own.naturalHeight) : box.w;
        const gh = own ? gw : box.h;
        return el("option", { value: m, selected: mult === m }, `${m}× (${gw * m}×${gh * m}px)`);
      })
    );
    wrap.append(el("div", { className: "st-row", style: "margin-top:12px" },
      resSelect,
      el("button", {
        className: "st-btn", title: "Quick pixel art, right here, at the resolution picked to the left",
        onclick: () => this.openPixelFor(a),
      }, "✏️ Pixel editor"),
      el("button", {
        className: "st-btn", title: "Quick vector shapes, right here — always crisp at any size, no resolution to pick",
        onclick: () => this.openShapesFor(a),
      }, "△ Shape editor"),
      el("span", { className: "st-spacer" }),
      art.frames.length ? el("button", {
        className: "st-btn", onclick: () => void downloadStrip(a.read().frames, a.key.replace(/\W+/g, "-")),
      }, "⬇ Download") : null,
      art.frames.length ? el("button", {
        className: "st-btn st-danger",
        onclick: async () => {
          if (!confirm(isLook
            ? `Remove the art from “${a.lookLabel}”? Only this look is cleared.`
            : `Remove the custom art from “${a.label}” and go back to the game's built-in look?` +
              (looksCtx && (base.altLabel || listedLooks(looksCtx.subject).length) ? "\n\nIts other looks keep their art." : ""))) return;
          await a.clear();
          this.dirty = true;
          this.refresh();
        },
      }, isLook ? "Clear this look's art" : "Revert to built-in look") : null
    ));

    // When the selected look shows (placement + state), with a live preview.
    if (looksCtx) wrap.append(whenCard(looksCtx));

    // Effects (tiles + placed items): particles, squish, glow… on moments.
    const fxSubject = this.effectsSubject(base);
    if (fxSubject) {
      wrap.append(effectsPanel({
        content: this.store.content,
        subject: fxSubject,
        save: async (file, data) => { await this.store.saveFile(file, data); this.dirty = true; },
        changed: () => this.render(),
        open: (kind, id) => { this.selectedKey = `${kind}:${id}`; this.view = "detail"; this.render(); },
      }));
    }
    // Characters: the writer's story beside the art tools (read-only).
    if (storyOn && !storyHidden()) {
      const panel = storyPanel(this.store.content, base.key, () => { setStoryHidden(true); this.render(); });
      if (panel) {
        const [head, ...rest] = [...wrap.children] as HTMLElement[];
        const main = el("div", { className: "sp-main" }, ...rest);
        wrap.replaceChildren(head, el("div", { className: "sp-layout" }, main, panel));
      }
    }
    return wrap;
  }

  private looksContext(base: ArtAsset): LooksCtx | null {
    const subject = lookSubject(this.store.content, base.key);
    if (!subject) return null;
    let selected = this.lookSel.get(base.key) ?? MAIN;
    if (selected === ALT ? !base.altLabel : selected !== MAIN && !listedLooks(subject).some((l) => l.id === selected)) selected = MAIN;
    let style = this.styleSel.get(`${base.key}|${selected}`) ?? "";
    if (style && !stylesOf(subject, selected).some((x) => x.id === style)) style = "";
    return {
      asset: base, subject, content: this.store.content, selected, style,
      select: (id) => { this.lookSel.set(base.key, id); this.render(); },
      selectStyle: (look, id) => { this.lookSel.set(base.key, look); this.styleSel.set(`${base.key}|${look}`, id); this.render(); },
      save: async (file, data) => { await this.store.saveFile(file, data); this.dirty = true; },
      changed: () => this.render(),
    };
  }

  /**
   * One .aseprite, every look: tags named after the asset's other looks fill
   * them too. Art already there from some OTHER file is never replaced
   * without asking; art that came from this same file is updated, like any
   * re-import. Tags that match nothing are listed, not dropped silently.
   */
  private async fillOtherLooks(base: ArtAsset, ctx: LooksCtx, ase: AseImport): Promise<string[]> {
    if (!ase.tags.length) return [];
    // Slots: every look, plus the selected look's random styles ("~id").
    const cur = ctx.style ? `~${ctx.style}` : ctx.selected;
    const ids = [MAIN, ...(base.altLabel ? [ALT] : []), ...listedLooks(ctx.subject).map((l) => l.id),
      ...stylesOf(ctx.subject, ctx.selected).map((x) => `~${x.id}`)].filter((id) => id !== cur);
    const assetOf = (id: string) => id.startsWith("~")
      ? styleAsset(base, ctx.subject, ctx.selected, id.slice(1), ctx.content, ctx.save)
      : lookAsset(base, ctx.subject, id, ctx.content, ctx.save);
    const here = assetOf(cur).read().source;
    const plan = planLookFill(ids.map((id) => {
      const x = assetOf(id), art = x.read();
      return { id, name: x.lookLabel ?? "Main", hasArt: art.frames.length > 0, source: art.source, main: id === MAIN };
    }), ase.fileName, ase.tags, here?.includes("#") ? here.slice(here.lastIndexOf("#") + 1) : null);
    const said: string[] = [];
    const replaceOk = plan.asks.length > 0 && confirm(
      `This file also has tags for:\n${plan.asks.map((j) => `• ${j.name} (tag “${j.tag}”)`).join("\n")}\n\n` +
      `${plan.asks.length === 1 ? "That look already has" : "Those looks already have"} different art. Replace it?\n\nOK = replace\nCancel = keep the art that's there`);
    if (!replaceOk) for (const j of plan.asks) said.push(`Kept the art already on ${j.name}.`);
    for (const j of [...plan.fill, ...(replaceOk ? plan.asks : [])]) {
      const x = assetOf(j.id);
      const { frames, durations } = choiceFrames(ase, j.tag);
      const timing = timingFor(durations);
      await x.write({ ...x.read(), frames, fps: timing.fps, durations: timing.durations, source: sourceRef(ase.fileName, j.tag) });
      said.push(`Also filled ${x.lookLabel ?? "Main"} from the “${j.tag}” tag.`);
    }
    // Tags left over can become random styles of the selected look (her
    // crayon file: one tag per colour). Only when she says so.
    const holder = styleHolder(ctx.subject, ctx.selected);
    const room = MAX_STYLES - (holder?.randomStyles?.length ?? 0);
    const into = ctx.selected === MAIN ? "the main art" : `“${listedLooks(ctx.subject).find((l) => l.id === ctx.selected)?.name}”`;
    if (plan.spare.length && holder && room > 0 && confirm(
      `This file has more tags: ${plan.spare.join(", ")}.\n\nAdd ${plan.spare.length === 1 ? "it" : "them"} as random styles of ${into}? ` +
      "Each one is mixed in by chance wherever it shows — you set how often.\n\nOK = add as random styles\nCancel = leave them")) {
      for (const tag of plan.spare.slice(0, room)) {
        const st = newStyle(styleHolder(ctx.subject, ctx.selected, true)!, tag);
        const x = styleAsset(base, ctx.subject, ctx.selected, st.id, ctx.content, ctx.save);
        const { frames, durations } = choiceFrames(ase, tag);
        const timing = timingFor(durations);
        await x.write({ frames, fps: timing.fps, durations: timing.durations, source: sourceRef(ase.fileName, tag) });
        said.push(`Added the random style “${tag}”.`);
      }
      if (plan.spare.length > room) said.push(`Room for ${room} more styles only — left out: ${plan.spare.slice(room).join(", ")}.`);
    } else if (plan.spare.length && ids.length > 0) said.push(`Tags not used here: ${plan.spare.join(", ")}. Name a look or a random style after a tag to fill it.`);
    return said;
  }

  private effectsSubject(a: ArtAsset): StageSubject | null {
    const c = this.store.content;
    if (a.key.startsWith("tile:")) {
      const t = c.tiles.find((x) => `tile:${x.id}` === a.key);
      return t ? { kind: "tile", def: t } : null;
    }
    if (a.key.startsWith("item:")) {
      const it = c.items.find((x) => `item:${x.id}` === a.key);
      return it?.placeType === "spring" ? { kind: "item", def: it } : null;
    }
    return null;
  }

  /** For art drawn at its own size: say plainly how big it'll be in-game
   *  and how that compares to its collision box, so nothing's a surprise. */
  private async fitNotes(a: ArtAsset, uri: string | undefined): Promise<string[]> {
    if (!a.natural || !uri) return [];
    const b = a.natural.bounds();
    if (!b) return [];
    const k = a.natural.scale();
    const w = +(b[2] / k).toFixed(1), h = +(b[3] / k).toFixed(1);
    const box = collisionBox(a, this.store.content);
    if (Math.abs(w - box.w) <= 1 && Math.abs(h - box.h) <= 1) return [];
    return [`Drawn ${w}×${h} px in-game (the visible part of your art${k !== 1 ? `, art scale ${k}` : ", unscaled"}). ` +
      (box.followsArt ? "The collision box follows it." : `Its collision box is ${box.w}×${box.h} — see “Size in game” above.`)];
  }

  /**
   * Route a dropped .aseprite into one slot: pick the tag (silently when it
   * safely can — see asepick.ts), carry Aseprite's timing across, and record
   * the file#tag so dropping an updated copy re-applies it. Returns what to
   * tell her, or null if she cancelled.
   */
  private async applyAseprite(a: ArtAsset, ase: AseImport, forceAsk = false): Promise<string[] | null> {
    const art = a.read();
    const still = !a.animatable;
    const res = await chooseFromAseprite(ase, {
      title: a.label,
      still,
      remembered: art.source,
      matchLabel: a.lookLabel,
      forceAsk,
    });
    if (!res) return null;
    const { choice, auto } = res;
    const ref = sourceRef(ase.fileName, choice.tag);
    const said: string[] = [];
    const name = choice.tag === null ? "the whole timeline" : `the “${choice.tag}” tag`;
    if (auto === "remembered") said.push(`Re-imported ${name} from “${ase.fileName}” — same as last time.`);
    else if (auto === "matched") said.push(`Used ${name} — it matches the ${a.lookLabel} look.`);
    else if (auto === "only") {
      if (ase.frames.length > 1) said.push(`“${ase.fileName}” has no tags, so the whole timeline was used.`);
    } else said.push(`Using ${name} from “${ase.fileName}”.`);

    if (still) {
      await a.write({ ...a.read(), frames: [choice.frames[0]], durations: undefined, source: ref });
      if (choice.frames.length > 1) said.push("This slot takes a single image, so the first frame was used.");
    } else {
      const timing = timingFor(choice.durations);
      await a.write({ ...a.read(), frames: choice.frames, fps: timing.fps, durations: timing.durations, source: ref });
      if (timing.durations) said.push("Kept your per-frame timing from Aseprite — every frame plays for exactly as long as you set it.");
      else if (choice.frames.length > 1) said.push(`Plays at ${timing.fps} frames/sec, as set in Aseprite.`);
    }
    this.dirty = true;
    this.recentAse = { key: a.key, ase };
    return said;
  }

  /** Where this slot's art came from, plus "use a different tag" while the
   *  file is still in hand this session. */
  private asepriteRow(a: ArtAsset, source: string | undefined): HTMLElement {
    const recent = this.recentAse && this.recentAse.key === a.key ? this.recentAse.ase : null;
    if (!source && !recent) return el("span", {});
    return el("div", { className: "st-row" },
      source ? el("span", { className: "st-hint" },
        `From ${source.replace("#", " → tag ")}. Save it in Aseprite and drop it here again to update — the same tag is re-applied.`) : el("span", {}),
      recent && recent.tags.length ? el("button", {
        className: "st-btn",
        onclick: async () => {
          const said = await this.applyAseprite(a, recent, true);
          if (!said) return;
          toast(said[0]);
          this.refresh();
        },
      }, "Use a different tag…") : el("span", {}));
  }

  // ---- Built-in editors ----

  private openPixelFor(a: ArtAsset): void {
    const art = a.read();
    const box = artBox(a);
    const isPattern = box.spanX > 1 || box.spanY > 1;
    if (a.pattern && isPattern) return this.openPixelForPattern(a);
    // Art drawn at its own size: the grid is the art's own canvas, never
    // the collision box (a 32×32 character must not flatten to 16×16).
    const own = a.natural && art.frames[0] ? getImage(art.frames[0]) : null;
    const base = own ? Math.max(own.naturalWidth, own.naturalHeight) : Math.max(a.drawnW, a.drawnH, 16);
    const size = base * (this.pixelResMult.get(a.key) ?? 1);
    const hiRes = art.frames.some((f) => {
      if (f.startsWith("data:image/svg")) return true;
      const img = getImage(f);
      return !!img && (img.naturalWidth > size || img.naturalHeight > size);
    });
    if (hiRes && !confirm(
      `This art is bigger than the pixel editor's ${size}×${size} grid — editing here will flatten it to ${size}×${size} when saved.\n\n` +
      `Your original file on your computer is untouched either way. Continue?`
    )) return;
    // No custom art yet? Seed the grid from the current in-game look so
    // she's tweaking, never staring at a blank canvas. Cropped tightly to
    // the actual content (rasterizeSeedTight) rather than drawn at the
    // asset's own gallery-thumbnail scale (a big fixed margin meant for
    // card/zoom views) -- that mismatch was the "sprite editor frame and
    // the shapes editor frame are inconsistent" report (Sean, 2026-08-12):
    // the shape editor's seed already crops to content, so this now
    // matches it instead of looking padded and small by comparison.
    const tightSeed = rasterizeSeedTight((ctx, x, y, cell) => a.drawCurrent(ctx, x, y, cell), a.drawnW, a.drawnH, size);
    const seed = art.frames.length
      ? art.frames
      : (tightSeed ? [tightSeed] : []);
    openPixelEditor({
      title: `${a.label} (${size}×${size})`,
      size,
      frames: seed,
      fps: art.fps,
      multiFrame: a.animatable,
      // Tiles repeat edge to edge in every room — show that while painting.
      tiledPreview: !!a.pattern,
      onSave: (frames, fps) => {
        void a.write(withEditedFrames(a.read(), frames, fps)).then(() => { this.dirty = true; this.refresh(); });
      },
    });
  }

  /** Pixel editor for a pattern tile: a grid the size of one full copy of
   *  the pattern, gold guides where each in-game tile's piece falls, and a
   *  preview that repeats it the way rooms will. */
  private openPixelForPattern(a: ArtAsset): void {
    const art = a.read();
    const box = artBox(a);
    const mult = this.pixelResMult.get(a.key) ?? 1;
    const GW = box.w * mult, GH = box.h * mult;
    const hiRes = art.frames.some((f) => {
      if (f.startsWith("data:image/svg")) return true;
      const img = getImage(f);
      return !!img && (img.naturalWidth > GW || img.naturalHeight > GH);
    });
    if (hiRes && !confirm(
      `This art is bigger than the pixel editor's ${GW}×${GH} grid — editing here will flatten it to ${GW}×${GH} when saved.\n\n` +
      `Tip: pick a higher resolution next to the editor button first.\n` +
      `Your original file on your computer is untouched either way. Continue?`
    )) return;
    let seed = art.frames;
    if (!seed.length) {
      // Start from the built-in look repeated over the whole block.
      const cv = document.createElement("canvas");
      cv.width = GW;
      cv.height = GH;
      a.pattern!.drawProceduralBlock(cv.getContext("2d")!, 0, 0, TILE * mult);
      seed = [cv.toDataURL("image/png")];
    }
    openPixelEditor({
      title: `${a.label} — ${box.spanX}×${box.spanY} pattern (${GW}×${GH})`,
      width: GW,
      height: GH,
      frames: seed,
      fps: art.fps,
      multiFrame: a.animatable,
      tileLines: { everyX: TILE * mult, everyY: TILE * mult },
      tiledPreview: true,
      note: `This canvas is one full copy of the pattern. The gold dashed lines show where each 16×16 tile's piece begins — anything you paint crosses into the neighbouring tile in the game. The preview on the right repeats it like a wall does.`,
      onSave: (frames, fps) => {
        void a.write(withEditedFrames(a.read(), frames, fps)).then(() => { this.dirty = true; this.refresh(); });
      },
    });
  }

  private openShapesFor(a: ArtAsset): void {
    const art = a.read();
    const box = artBox(a);
    const isPattern = !!a.pattern && (box.spanX > 1 || box.spanY > 1);
    openSvgEditor({
      title: isPattern ? `${a.label} — ${box.spanX}×${box.spanY} pattern` : a.label,
      width: box.w,
      height: box.h,
      frames: art.frames,
      fps: art.fps,
      multiFrame: a.animatable,
      seedDraw: isPattern && !art.frames.length
        // Built-in look repeated over the whole block, fitted into the
        // square cell the vectorizer hands over (centered, like drawCurrent).
        ? (ctx, x, y, cell) => {
          const tilePx = cell / Math.max(box.spanX, box.spanY);
          a.pattern!.drawProceduralBlock(ctx,
            x + (cell - tilePx * box.spanX) / 2, y + (cell - tilePx * box.spanY) / 2, tilePx);
        }
        : (ctx, x, y, cell) => a.drawCurrent(ctx, x, y, cell),
      tileLines: isPattern ? { everyX: TILE, everyY: TILE } : undefined,
      tiledPreview: !!a.pattern,
      note: isPattern
        ? "This canvas is one full copy of the pattern. Gold dashed lines = where each 16×16 tile's piece begins. The preview repeats it like a wall does."
        : undefined,
      onSave: (frames, fps) => {
        void a.write(withEditedFrames(a.read(), frames, fps)).then(() => { this.dirty = true; this.refresh(); });
      },
    });
  }

  /** Rebuild every frame as the current image repeated across the pattern
   *  block, at the image's own resolution — turns a one-tile image into a
   *  full-size pattern she can then vary piece by piece. */
  private async repeatArtToFill(a: ArtAsset): Promise<void> {
    const art = a.read();
    const box = artBox(a);
    const out: string[] = [];
    for (const uri of art.frames) {
      const img = await new Promise<HTMLImageElement | null>((res) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => res(null);
        i.src = uri;
      });
      if (!img) return void toast("Couldn't read the current art to repeat it.", false);
      const cv = document.createElement("canvas");
      cv.width = img.naturalWidth * box.spanX;
      cv.height = img.naturalHeight * box.spanY;
      const g = cv.getContext("2d")!;
      g.imageSmoothingEnabled = false;
      for (let r = 0; r < box.spanY; r++) {
        for (let c = 0; c < box.spanX; c++) g.drawImage(img, c * img.naturalWidth, r * img.naturalHeight);
      }
      out.push(cv.toDataURL("image/png"));
    }
    await a.write({ ...art, frames: out });
    this.dirty = true;
    toast(`Your art now fills the whole ${box.spanX}×${box.spanY} pattern — it looks the same in-game until you change a piece.`);
    this.refresh();
  }

  // ---- Actions ----

  private animFrame(art: { frames: string[]; fps: number }): string | null {
    if (!art.frames.length) return null;
    if (art.frames.length === 1) return art.frames[0];
    return art.frames[Math.floor((performance.now() / 1000) * (art.fps || 6)) % art.frames.length];
  }

  private repaintCanvases(): void {
    for (const cv of this.root.querySelectorAll("canvas")) {
      const draw = (cv as unknown as { ppDraw?: () => void }).ppDraw;
      if (draw) draw();
    }
  }

  private downloadSheet(): void {
    const list = this.visibleAssets();
    downloadContactSheet(
      list.map((a) => ({
        label: a.label,
        size: `${a.drawnW}×${a.drawnH}`,
        draw: (ctx, x, y, cell) => a.drawCurrent(ctx, x, y, cell),
      })),
      this.group === "all" ? "all art" : this.group
    );
    toast("Reference sheet downloaded — open it next to your art app.");
  }

  private tryInGame(roomId?: string): void {
    tryInGame(roomId);
  }

  private envContext(): EnvContext {
    return {
      store: this.store,
      refresh: () => this.render(),
      markDirty: () => { this.dirty = true; },
      playRoom: (roomId) => this.tryInGame(roomId),
      open: (setId) => {
        this.layerSetId = setId;
        this.view = setId ? "layerset" : "environments";
        this.render();
      },
      back: () => { this.view = "gallery"; this.render(); },
      boardPanel: (key) => boardPanel(this.board, key),
      boardBadge: (key) => boardBadge(this.board.get(key)),
    };
  }

  private async publish(): Promise<void> {
    const ok = await publishScoped(ARTIST, this.store, {
      confirm:
        "Publish your artwork to everyone playing PlayPen?\n\n" +
        "Only artwork is ever published from the studio — levels and game rules stay exactly as they are. " +
        "Every publish is kept in history, so this can always be undone.",
      note: "art update from the studio",
      what: "art",
    });
    if (ok) this.dirty = false;
  }
}

let boardStyled = false;
function ensureBoardStyles(): void {
  if (boardStyled) return;
  boardStyled = true;
  const st = document.createElement("style");
  st.textContent = BOARD_CSS + STORY_CSS;
  document.head.append(st);
}
