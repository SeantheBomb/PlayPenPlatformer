# PlayPen — project conventions

Comedic-menace escape platformer. Custom TS engine, Canvas2D, Vite + Electron shell.
Docs: `docs/DESIGN.md` (vision/systems), `docs/OPPORTUNITY_MATRIX.md` (level design),
`docs/ELEMENTS.md` (the elemental kernel), `docs/HANDOFF.md` (chronological build log +
locked decisions + new-machine setup — read this first if you're picking this project
up cold).

## The one rule

**All design data is serialized in `content/` — never hardcode gameplay values in
`src/`.** Code implements the element kernel's effect verbs (ignite, melt, extinguish,
dissolve, freeze, shatter, energize, ignite_self, fizzle — see `docs/ELEMENTS.md`);
`content/rules.json` wires which element does what to which. New gameplay should be a
new rule, tile, or item first — new code verbs only when a rule genuinely can't
express it. Every tunable gets editor coverage (usually free via the auto-forms).

## The second rule

Prefer systemic over arbitrary (Sean's explicit direction): no object-specific keys
("X opens Y"). Gates should resolve through element interactions and admit ≥2
solutions where possible. Tools are element carriers, not player stat powerups.

## Where things live

- `content/` — game.json, tiles.json, items.json, recipes.json, enemies.json,
  taunts.json, campaign.json, rooms/*.json. Schemas: `src/data/types.ts`.
- Rooms are char-map grids; chars are defined in tiles.json. Entities use tile coords
  where `y` = the tile the entity's *feet* occupy (bottom at `(y+1)*16`).
- `src/engine/` is game-agnostic; `src/game/` is PlayPen; `src/editor/` is the hidden
  editor (Ctrl+Shift+E, or `?editor`).
- ContentStore precedence: Electron = disk `content/`; browser = localStorage overlay
  over bundled JSON.

## Physics numbers that matter (at defaults)

- Jump clears **3 tiles** up (never author 4-tile jumps without spring boots, which
  clear ~6) and ~5 tiles across.
- Player is 12×14 px, fits through 1-tile gaps.

## Cloud content + reports + telemetry

- Published content lives in Cloudflare KV (`CONTENT` binding): players load it via
  GET `/api/content` on boot (precedence bundled < published < local draft). Publish /
  history / restore via the editor's **publish** tab, gated by the `EDITOR_PASSWORD`
  Pages secret (never hardcode it — the repo is public; ask Sean for the value).
- **Art Studio (`?art`, 2026-08-12)**: the artist-facing surface (`src/studio/`),
  gated by the separate `ARTIST_PASSWORD` Pages secret. Publishing with that
  password goes through `functions/api/_artscope.js` — the server overlays ONLY
  sprite/portrait fields (per id-entry; rooms by `npcId`; game.json player/
  antagonist art) onto live, so an artist publish structurally can't touch
  gameplay data or clobber concurrent design edits (`tests/artist-publish.test.ts`
  pins this). Entity types (entities.json) carry SpriteFields + `spriteAlt`
  (secondary state: open door, unlit brazier, live capacitor, active checkpoint,
  occupied locker) drawn sprite-first in room.ts `drawEntitySprite`;
  source/converter skins keep live item icons/stock labels on top. SVG imports
  are sanitized in `src/studio/importers.ts` (viewBox→width/height injection,
  `foreignObject` hard-rejected — it would taint the canvas and break bug-report
  screenshots). The studio's shape editor round-trips its own SVGs via a
  `data-pp-shapes` attribute; foreign SVGs get best-effort primitive import.
- **Writers Studio (`?write`, 2026-09-30)**: the writer-facing surface
  (`src/studio/writers.ts` + `characters.ts`/`warden.ts`/`lore.ts`), gated by
  the `WRITER_PASSWORD` Pages secret (third credential; `/api/writer` checks
  it, `content.js` branches artist → writer → editor). **Pages secrets only
  reach NEW deployments** — after `wrangler pages secret put`, redeploy (a
  plain `npm run build` + `npx wrangler pages deploy dist --project-name=
  playpen --branch=master` is enough) or the login keeps rejecting. Publishing with it goes
  through `functions/api/_writerscope.js` — STORY ONLY, overlaid onto live:
  NPC entities by `npcId` (name, the four `dialog*` slots, `wants`/`roomQuest`/
  `rewardItems`/`rewardRecipes`, `requiresHelped`/`hiddenIfHelped` — Sean's
  "text + quest structure" call), note/hint entities by `(type, x, y)` (text,
  recipe — they have no stable id; a note Sean has moved just doesn't receive
  the edit), taunts/achievements/items/recipes per id (lines, emotion,
  cooldown/chance; name/description/wardenLine/emotion; description; flavor).
  No new entities or files — level OBJECTS stay Sean's, text-only for the
  writer (Sean re-confirmed 2026-11-30). `tests/writer-publish.test.ts` pins it.
  **Labels + CRUD (2026-11-30, Lorne)**: the scope also takes labels — room
  `name`, NPC `name`, `game.json antagonist.name`, item `name` (non-empty,
  ≤60) — and NEW taunts whose id matches `WRITER_TAUNT_ID` (`w_…`, via
  `taunttools.ts newTaunt`) with a known trigger and whitelisted fields.
  Renaming (`rename.ts` + `renametext.ts`, pure; `renamedialog.ts` the one
  window) never touches ids: it rewrites every label and swaps the old name
  in all story text, whole-word, as-written or ALL CAPS, with a leading "The"
  handled separately; a resident's short form ("Marla") lives in
  `script.json aliases`. Every delete/structural edit goes through
  `WriterContext.change(label, files, mutate)` → one Undo step, taken back by
  a REVERSE MERGE (`mergeBundles(after, now, before)`) so later typing
  survives; use it, not save()+render(). Deleted dialog slot = key absent
  (`setDialog`); last line of a taunt = tombstone, and RESTORE SETS
  `removed: false` (deleting the key lets the bundled copy backfill `true`).
  Blank taunt lines never play; blank dialog/notes fall back to the game's
  defaults. Pinned by `tests/writer-rename.test.ts` + `collab-publish`.
  **Keeping place (`place.ts`)**: pages rebuild wholesale, so place is held by
  CONTENT, never scrollTop: give every row `data-anchor` (stable key, never an
  index), inner scrollers `data-keepscroll`, `<details>` `data-keep`.
  `render()` order is fixed: attach → restoreDetails → `scriptAttached` (fits
  text boxes, reopens the inspector) → restorePlace → flushFrames. Anything
  that changes heights outside render() wraps in `keepStill`/`keepPlace`;
  `.st-root` is `overflow-anchor:none` so the browser doesn't correct twice.
  Per-page places survive tab switches, Play-and-back and reload
  (`playpen.writer.place`). Typing saves via `ctx.saveSoon` (flushed before
  any rebuild/exit); call `ctx.flush()` before reading `store.content` afresh.
  Both studios share `src/studio/shell.ts` (CSS, login, scoped publish, the
  `pp-studio-close` hand-off) and one `mountStudio` in main.ts — don't fork a
  third copy. The quest/gating forms ARE the editor's Quest Builder tabs
  (`questTabEl`/`gatingTabEl` exported from questbuilder.ts over a
  `QuestFormCtx`) — fix a form bug in one place. Previews draw through the
  REAL renderers (`drawTextOverlay`, `drawTauntBanner` via the small
  `BannerState` interface in hud.ts), never a re-implementation; the banner
  preview paints the finished line synchronously and only typewrites when rAF
  runs (a throttled tab showed a blank box otherwise). Voice lint
  (`src/studio/voice.ts`, `tests/voice.test.ts`) is SOFT — iceberg words,
  banner fit (~6px/glyph, 2 lines), Subject-number rule, empty required
  slots — never blocks a save or publish. The quest form warns when a
  `wants` item isn't supplied anywhere in that room (confiscation makes that a
  softlock); it doesn't block either. Warden page (2026-10-01 feedback):
  grouped by LEVEL by default (whole-game lines, then each room in campaign
  order) or by trigger, with an in-place search/filter bar (level, trigger,
  face, "only flagged") that toggles visibility instead of re-rendering so
  the search box keeps focus. Deleting a taunt sets `TauntDef.removed` — a
  TOMBSTONE, because both `mergeArrayById` and the writer scope read an
  absent taunt as "keep the existing one"; `TauntManager.fire` skips it and
  the page lists it under Removed with a restore. Pinned in
  `tests/taunts.test.ts` + `tests/writer-publish.test.ts`.
- **Master Script (2026-10-22, Lorne's ask)**: the Writers Studio's 📖 tab —
  the whole campaign as one screenplay in campaign order. `src/studio/
  script.ts` is the PURE model (no DOM), pinned by `tests/master-script.
  test.ts`; `scriptview.ts` draws it; `storyboard.ts` draws frames through
  the real `RoomRuntime` + `drawMap` (spawn gating resolved for the run being
  read). Every editable beat carries a STABLE EVENT KEY — `npc:<room>:<npcId>
  [#n]:<slot>`, `note:<room>@<x>,<y>` (the writer scope's own match),
  `taunt:<id>` — never a scene number or position; that's what makes
  reorders/moves harmless. Edits write the SAME content fields the other
  studio pages edit (`writeTarget`) — never a second copy of the words. It
  mirrors game.ts: a talk-only NPC can never be helped, so its
  `dialogAfter` is flagged dead, not shown as a beat. Branches: a gated
  group is a branch block; a single-resident `requiresHelped` gate is an
  IF-HELPED / IF-NOT alternate (empty side = "ask Sean" — writers can't
  create entities); each quest-giver's helped flag is a margin thread from
  JUST DONE to every gated beat, red dot = payoff before setup. New file
  `content/script.json` (`ScriptDoc`: writer's notes + reminders + a line
  LEDGER by event key; notes/reminders keyed by outline item — bare room id
  for a scene, so the outline note IS the scene-page note; `npc:<id>` for a
  resident; `warden` — see `sceneNoteKey`/`castNoteKey`/`openReminders`): never read by the game, wholly writer-owned
  (`WRITER_OWNED_FILES` in `_writerscope.js`), merged per nested key
  (`DEEP_OBJECT_FILES`). The ledger is only consulted for keys that no
  longer exist → "Lines without a place" (rehome / discard). "Since you
  last looked" (moved scenes, new first meetings, room-name continuity
  flags) diffs against a per-viewer signature in localStorage. Textareas
  are fitted on attach + by ResizeObserver (`fitAll`), NOT rAF —
  rAF never fires in a background tab and a detached textarea measures 0.
- **Taunt sequencing**: `newRun` fires `game_start` BEFORE `loadRoom` (which
  fires the room's `room_enter`) — the queue plays in fire order, and the
  other way round had the first room greeting the player before the welcome.
  `TauntManager.update(hold)` is true while a `dialog`/`note`/`npcConfirm`
  overlay is open: nothing new dequeues, an on-screen line pauses (its
  `shownAt` shifts by the held time, pure simNow) and the banner isn't drawn —
  the Warden never talks over a resident. Changes taunt RNG draw order, so
  replays of older sessions show different banner lines (cosmetic only).
- **Native .aseprite import (2026-10-01, "like the Unity Aseprite importer")**:
  `src/studio/aseprite.ts` is a pure-TS reader + flattener (no DOM, no deps —
  zlib via `DecompressionStream`), verified PIXEL-EXACT against a real
  Aseprite PNG export, pinned by `tests/aseprite.test.ts` (fixtures built by
  an in-test byte encoder). Flattening matches Aseprite's own export: visible
  layers only (hidden layers, children of hidden groups, reference layers
  excluded), cel z-index, layer × group × cel opacity, all 19 blend modes in
  plain math (incl. Subtract/Divide, which canvas lacks). Tilemap layers are
  NOT supported yet and warn — never drop anything silently. Tags pick which
  animation fills a slot (`asepick.ts`): it asks only when it must — no tags
  → whole timeline; same file as this slot's `spriteSource` and that tag
  still exists → re-applied silently (the reimport loop); a tag named after a
  second look's label ("Open", "unlit") → used for that look. Ping-pong /
  reverse are expanded into frame order.
- **Per-frame timing** (`SpriteFields.spriteDurations`, ms, parallel to
  `spriteFrames`): `currentFrame` → `timedFrameIndex` plays each frame for
  exactly its duration, and IGNORES a durations array that doesn't line up
  1:1 with the frames (falls back to `spriteFps`) rather than indexing past
  the end. Every path that replaces frames must drop it: the editor's sprite
  panels (editor.ts / roomeditor.ts), a plain image drop, the speed slider
  (she chose one speed); a pixel/shape touch-up keeps it only if frame count
  and fps are unchanged (`withEditedFrames`). `timingFor` stores durations
  only when timing is uneven or isn't a whole fps — uniform whole-fps files
  stay plain `spriteFps`. `spriteDurations`, `spriteSource` and
  `spriteAltSource` ("file.aseprite#tag" provenance) are in `_artscope.js`
  `SPRITE_FIELDS` — a new art field missing from that list is silently
  stripped by every artist publish.
- **Sprite fit + art scale (2026-11-04)**: custom art on characters (player,
  NPC bodies, enemies, the Warden) and objects (entities.json kinds) is drawn
  at the ART's own size — `drawSprite(..., fit: "natural")`: 1 art px =
  1/`spriteScale` game px (default 1, unscaled), the art's visible content
  (`spriteBounds`, [x,y,w,h] art px, union over frames + second look) standing
  on the box's bottom edge, centered; facing flips about the box center.
  Sean: "the collision box should match the artwork, not the other way
  around" — the art decides how big things look; `spriteScale` is the knob
  for bringing something back down. Tiles, items and portraits stay `"fill"`.
  `spriteRect` in renderer.ts is the one mapping (studio previews call it).
  `spriteBounds` is MEASURED by the studio on every art write
  (`contentBounds`/`refreshBounds` in assets.ts, backfilled on first view of
  older art) — never at draw time: decoding is async and a hitbox built from
  it must be replay-stable. Editor sprite panels that replace frames delete it
  (stale). Both fields are in `SPRITE_FIELDS`. **Player hitbox**:
  `game.player.hitboxFromArt` (gameplay switch, editor-only — the artist scope
  can't write it) makes `playerHitbox` = spriteBounds ÷ spriteScale, else
  width/height. A 23×31 body (Casey's player) can't pass the_vault's
  swim-under passage or mess_hall's 1-wide shaft/crawlway — levels were built
  for 12×14; check before growing it. Shipped 2026-11-04 ON at spriteScale 2 →
  12×16. Pinned by `tests/sprite-fit.test.ts`.
- **Exact-fit passages** (`TileMap.move`): collisions park a body `eps` short
  of what it hit, so its near edges ignore a ≤2·eps sliver (`near`) the same
  way far edges already ignored `eps` — otherwise a body exactly one tile
  tall/wide (the 12×16 player) can never enter a one-tile tunnel or shaft.
  Pinned by `tests/tile-fit.test.ts` (16px fits 16px, 17px doesn't).
- **World-aligned tile patterns (2026-09-23, Casey's ask)**: `TileDef.spriteSpanX/Y`
  + `spriteOffsetX/Y` spread one sprite over a block of tiles; `drawTile` picks
  the slice from the tile's WORLD position (`tilePatternCell` in renderer.ts,
  pinned by `tests/tile-pattern.test.ts`), so it needs no per-tile state and
  transformed/flowing tiles line up automatically. Every in-room `drawTile`
  caller must pass world pixel coords — a caller drawing at a local 0,0 gets
  slice (0,0), which is only acceptable for thumbnails. The four fields are art
  fields (`SPRITE_FIELDS` in `_artscope.js`; hidden from editor forms via
  `SPRITE_KEYS`). A 32×32 import on a 16×16 tile is genuinely ambiguous (extra
  detail vs 2×2 pattern), so the studio ASKS (`layoutOptions`, ≥16px square
  whole-pixel pieces only) — never guess it. Previews in `src/studio/
  tilepattern.ts` draw through the real `drawTile`/`drawMap`, never a
  re-implementation.
- **Published content is the primary source of truth** (Sean's standing directive —
  the published bundle wholesale-wins over bundled per array entry via
  `mergeArrayById`, so a stale published copy silently masks any repo change to the
  same entry). Workflow: run `npm run content:pull` (tools/pull-content.mjs, writes
  the live published bundle into `content/` + provenance in `.content-base.json`)
  **before** starting any content or schema work, so you're developing against what
  players actually have. `npm run content:push` (tools/publish-content.mjs) publishes
  `content/` back to KV as a new version; `npm run deploy` chains it automatically so
  code and content always ship together. Never edit repo `content/` and deploy code
  without pushing content — that's the "pseudo regression" class this exists to kill.
- **Publishes 3-way merge, git-style (2026-08-08; field-level + conflicts
  2026-11-04)**: every publish carries a `baseId` (browser: stamped into the
  localStorage overlay at the draft's first write; repo: `.content-base.json`) —
  the studios too now, plus an `author` name (asked once per browser,
  `playpen.whoami`; shown as `by` in history and toasts). If live moved since that
  base, the server (and `content:push` locally) merges via
  `functions/api/_merge.js` `mergeBundlesDetailed` down to individual FIELDS:
  plain objects per key all the way down, keyed lists per item (any array whose
  items all carry a unique `id` — tiles, a layer set's layers, a layer's props —
  and a room's `entities` keyed `npc:<npcId>` / `type@x,y`); a room's char-map
  `tiles` and frame lists are indivisible. A value BOTH sides changed differently
  is a CONFLICT (Sean, 2026-11-04 — replaces "last publisher wins, no conflict
  UI"): the server answers 409 `{ conflicts }` grouped per item
  (`tiles.json#wall`, `layers.json#<set>/<layer>`, `rooms/x.json#npc:toby`), the
  client shows keep mine / take theirs side by side (`src/studio/collab.ts`
  `resolveConflicts`, used by both studios and the editor) and resends with
  `resolutions`. `content:push` stops and lists them unless `--mine`/`--theirs`.
  **Scoped (artist/writer) publishes merge through a PROJECTION**: base and
  incoming are each overlaid onto live first, so only in-scope fields can merge
  or conflict — this fixed an artist's older open session silently reverting
  another artist's newer art on every publish (studios send every file they
  loaded). No baseId (old cached client) / pruned base = old overlay/wholesale
  behavior. MAX_VERSIONS is 60. `mergeBundles` (legacy API, used by draft
  rebases) still settles unasked conflicts on the incoming side. Pinned by
  `tests/content-merge.test.ts` + `tests/collab-publish.test.ts` (drives the
  real endpoint over an in-memory KV). A merged
  push writes the result back into `content/` (review with `git diff content/`).
  `npm run content:diff` previews what a push would change vs live;
  `npm run content:push -- --wholesale` skips the merge (recovery hatch when live
  itself is the bad copy — used 2026-08-08 to un-clobber the spotter after a
  stale-draft publish). Version history rows store a compact changelog
  (`changes`), shown in the editor's publish tab ("what changed" per version,
  "review changes" before publishing). A pre-feature browser draft has no baseId
  stamp and still publishes wholesale — clearing the local draft once (after its
  work is published) upgrades it.
- **Drafts rebase on load (2026-09-23)**: when live has moved past a browser
  draft's baseId, `ContentStore.load` fetches the base via public
  `GET /api/content?id=v…` and runs `rebaseDraft` (same `_merge.js` rules, all
  three sides normalized through `mergedFiles` over BUNDLED) — others'
  non-conflicting publishes show up on reload, local edits win overlaps, and a
  draft with nothing left that live lacks is cleared. `markPublished(id, merged)`
  only moves the base on a fast-forward publish; after a MERGED publish the base
  stays so the next load pulls the other side's work in (moving it would make
  the draft's stale copies look like local edits). Pinned by
  `tests/draft-rebase.test.ts`. A base pruned past MAX_VERSIONS can't rebase —
  the publish tab says so.
- **Live sync mid-session (2026-11-04)**: every publish also writes a small
  `live-meta` KV key (`GET /api/content?meta=1`: id/at/by/note/changes — restore
  and `content:push` write it too). Open studios poll it every 15 s + on focus
  (`startLiveSync` in `src/studio/collab.ts`); a newer publish is merged into the
  draft by `ContentStore.prepareSync` (local work always wins) and APPLIED by
  `applySync` only when nobody's mid-gesture (`defaultBusy`: pointer down, typed
  in the last 2.5 s, a focused text field/select, a modal open) — then the studio
  rebuilds from `store.content` (closures hold old objects; never patch in
  place). `store.revision` bumps on every save; a sync computed before an edit is
  dropped, never applied over it. COLLISIONS (both changed it) keep the local
  value AND keep the draft's base behind them, so the publish step still sees
  and asks — moving the base would silently make the local value win. The
  editor gets a "Pull in / Later" banner instead of auto-apply (too much open
  state) and re-opens itself on the same tab. After a successful publish,
  `adoptPublished` takes live (with the person's resolutions) as the new base
  and clears the draft.
- **Tile effects (2026-11-18, Casey + Miranda)**: `content/vfx.json` (presets,
  every-tile `defaults` per moment, preview `stages`) + `vfx`/`vfxStage` art
  fields on TileDef and ItemDef (`{ id, on, preset, params?, mode?, while? }`,
  params keyed by LAYER id). **The sim wall:** `src/engine/vfx.ts` VfxPlayer
  only reads moments (cosmetic Math.random particles, tweens on `animT`) and
  never writes sim state — `tests/vfx-determinism.test.ts` pins it. Every
  particle/shake that game.ts used to hardcode in the element-event switch,
  land dust, tile bounce and placed-spring bounce is now a `builtin_*` preset
  + default (exact old values, pinned by `tests/vfx-model.test.ts`); sound,
  hit-stop, loops, floaties and the >420 hard-land shake stay in code and show
  in the panel as LOCKED rows (`LOCKED_FEEDBACK`). Moments: bounce, land,
  enter/exit (fluid under the player's middle — `fluidAt`), `fallImpact:fluid|
  solid` (cosmetic event from `tickFalls`, every flow tick — `while` streams,
  else once per spot until it pauses), ambient (per on-screen cell × `rate`),
  and the element effects, whose room.ts events now carry `tileId`/`tx`/`ty`
  (cosmetic; nothing in the sim reads them). `tileMoments()` in
  `src/game/vfxmoments.ts` derives what a tile can have from tile fields +
  rules.json via the same first-match logic as `findRule` —
  `tests/vfx-moments.test.ts` proves listed ⇔ raised for every tile. The
  placed Spring is the ITEM (items.json), not the Bounce Pad tile; the panel's
  twin row copies bounce effects between them. Tile tweens hook `drawTile` via
  `setTileTransforms` (keyed by the world px a tile/placed item is DRAWN at),
  set only around Game's world pass. Caps: 600 particles (oldest dropped),
  3 flashes/s, `juice.flashes` + per-player `playpen.reduceFlashing` (pause
  menu L). **Previews are the real game**: `src/studio/stage.ts` runs a
  replay-mode Game (`previewFrame` = fixed camera, no HUD) on a stage built by
  `stagebuild.ts` (`@` tile, `P` player, `E` element source, `~` water,
  `apply` beats call `Game.stageApplyElement` = the tool path; `prime` burns a
  tile before water puts it out) or a real room; a custom stage only saves if
  `proveStage` sees the moment for THIS def (`vfx.seen["moment|id"]`).
  `tests/vfx-stages.test.ts` proves every tile × moment's default stage raises
  it. Publish: `vfx`/`vfxStage` in `SPRITE_FIELDS`, vfx.json in
  `ART_OWNED_FILES`, conflicts grouped `vfx.json#preset:<id>` /
  `#default:<moment>` / `#stage:<id>` (`tests/vfx-publish.test.ts`). The panel
  (`src/studio/effects.ts`) mounts on studio tile pages + the Spring item, and
  in the editor's tile/item pages (vfx keys hidden from raw forms via
  SPRITE_KEYS); its `.st-*` styles are scoped under `.fx-card` so the editor's
  `.pp-*` look is untouched.
- **Placement looks (2026-11-30, Casey + Miranda)**: `looks?: Look[]` (art
  field: SpriteFields + `{ id, name, when, throughGrates?, builtin?, off? }`)
  on TileDef / EntityTypeDef / placeable ItemDef. `src/engine/looks.ts` is the
  PURE, draw-only resolver: first fitting look wins, no art falls through to
  the next then the main art; 8 optional squares (`is`: self/notSelf/empty/
  solid/notSolid/fluid, OR `tiles` ids), off-map = empty, resolved from the
  LIVE map on every draw (`drawTileInRoom`; the grate-fluid overlay too).
  **Absent `looks` = built-ins derived from the style** (deep water/lava, goo
  ceiling/walls — the old `capped`/gooNeighbors rules, parity-pinned per cell
  of every room in `tests/looks.test.ts`); `[]` = none. Never add a backfill.
  Objects: a side = every cell on that edge of the footprint; a look with no
  `state` is MAIN state only, never both — one state's art must not be able
  to show over the other. **Nothing was migrated**: main art stays in the
  def's sprite fields, a STILL second look stays in `spriteAlt`; an animated
  one adds a `builtin: "alt"` look beside it and keeps its first frame in
  `spriteAlt`. Placed items: item looks draw over the placed art (never over
  a used trap). Publish: `looks` in SPRITE_FIELDS, conflicts per look
  (`tiles.json#water/look:deep`); with no usable base an absent `looks`/`vfx`/
  `vfxStage` never deletes live's (`KEEP_IF_UNKNOWN` — an old cached tab can't
  wipe what it never knew about). UI is NOT its own window (Sean): a strip on
  the asset page retargets the existing editor — `lookAsset()` presents one
  look as an ArtAsset, so don't fork art tools for looks. Same strip in the
  editor's sprite panel.
- **Random styles (2026-12-16, Miranda)**: position-agnostic variety.
  `randomStyles?: RandomStyle[]` (SpriteFields + `{id,name,weight}`) and
  `mainWeight` on TileDef / EntityTypeDef / placeable ItemDef AND on each
  Look; `styleSeed` (Shuffle) and `staggerFrames` (per-copy animation
  offset) on the def. `src/engine/styles.ts` is PURE and draw-only: weighted
  rendezvous hashing (score −ln(u)/w, lowest wins, u hashed from key + style
  ID — never index) so adding a style only takes copies for itself. Picked
  AFTER the look, among that look's art + its styles (`tileArt` in
  renderer.ts; `drawEntitySprite`/`drawPlaced` in room.ts). Key = cell hash
  (pattern tiles: per block); objects/placed items key by their top-left
  cell. A MOVED tile carries its key (`TileMap.styleKeys`, persisted in
  optional `RoomMutations.styleKeys`; toyblock push/fall call `carryStyle`) —
  cosmetic, never read by the sim, not in heartbeats. No styles = exactly the
  old draw. Publish: all four fields in SPRITE_FIELDS, `randomStyles` in
  KEEP_IF_UNKNOWN, conflicts per style (`tiles.json#crayon/style:green`,
  `…/look:deep/style:x`). Studio: `src/studio/randomstyles.ts` — a row under
  the looks strip, `styleAsset` = `slotAsset` (the same generic slot
  lookAsset uses: never fork art tools), "🎲 Make this a random style" on
  an artist's own look (only when she clicks — Sean, don't auto-convert),
  Aseprite spare tags offered as styles. Same row in the editor's sprite
  panel. Pinned by `tests/styles.test.ts`. No "never two alike" rule (Sean:
  not now — it makes picks neighbour-dependent again).
- **One render = one content object (studio)**: `store.saveFile` re-assembles
  `store.content`, so asset/def handles from an earlier render are stale, and
  saving through one writes its old copy of the file over newer edits (found
  2026-11-30; it could eat Effects edits). `Studio.render` rebuilds assets
  when content changed; a panel must save through the `content` it was
  rendered with, and flush pending debounced saves before re-rendering.
- **Art Studio coordination board (2026-11-04, Casey + Miranda)**: per-asset
  workflow status (To do / In progress / Ready for review / Changes requested /
  Done), owner and short note — in Cloudflare D1 (`BOARD` binding, database
  `playpen-board`, table auto-created by `functions/api/board.js`), NOT content:
  never published, versioned, merged or seen by players. Gated by the artist or
  editor password. `src/studio/board.ts` polls `?since=` every 5 s + focus; a
  change re-renders at a quiet moment (same `defaultBusy`). Keys are the
  gallery's asset keys plus `layerset:<id>` for environment sets. Gallery
  filters: level (`src/studio/levels.ts` `assetLevels` — placed, transformed
  into, handed out, or craftable there; pinned by `tests/asset-levels.test.ts`),
  status, owner ("Mine"). Local testing: `.dev.vars` (gitignored, throwaway
  passwords) + the `playpen-pages-local` launch config (`wrangler pages dev
  dist` on :8788 — local KV and D1); use `localhost` vs `127.0.0.1` as two
  people with separate drafts.
- Player bug reports: `REPORTS` KV via `/api/report`; pull with `npm run reports`
  (add `-- --clear` to delete pulled reports from KV once they're fixed).
- Anonymous gameplay telemetry (room attempts/completions/durations, deaths,
  crafts/collects per item): batches POST to `/api/telemetry` → `TELEMETRY` KV
  (90-day TTL) → `npm run analytics` aggregates a report (`-- --clear` / `-- --local`
  work the same as reports). Client posts cross-origin from Electron's `file://`
  origin too — the function answers the CORS preflight for that.
- Wrangler: use the pinned local version (4.112+, devDependency — `npx wrangler`, not
  a stray global; 4.54 silently no-ops on KV-bound Function deploys). `kv key`
  commands need `--remote` or they read an always-empty local simulated store.
  `wrangler login` and the GitHub auth (`gh`/git credentials) are per-machine —
  redo both on a new computer; the KV namespace IDs themselves are already in
  `wrangler.toml` (committed) and need no changes.

## Steam prep (docs/STEAM_DEV_PLAN.md — launch Aug 16 2027)

- **Build flavor** (`src/platform.ts`): `VITE_PLAYPEN_FLAVOR=steam|steam-demo` at
  build time, else "electron" inside the shell / "browser". Telemetry batches, session
  meta and bug reports all carry `platform`; telemetry batches also carry `dev`/`bot`
  (the recorder's verdict) so `npm run analytics` counts organic play only by default
  (`--all`, `--platform=steam`). A Steam build is file:// but is NOT a dev session —
  only the unflavored desktop shell is. `analytics.mjs` pulls KV with `kv bulk get` in
  100-key chunks and skips cached batches; its PLAYTIME table (first-clear p10/median/
  p90 per room + campaign sum vs the 2 h refund line) is the length gate for the paid game.
- **Wishlist CTA** (`game.json store`, `src/game/storelink.ts`): shown on pause, win and
  demo-end only once a URL is set (steamUrl wins, fallbackUrl e.g. Discord before the
  page exists). W is handled in the real `keydown` event, not the polled loop —
  browsers only allow `window.open` during a user gesture. Electron opens via the
  `shell:open-external` IPC (http/https only). Replay Games never open links. Steam
  links get `utm_source=playpen-<platform>&utm_medium=<placement>`.
- **Demo scope** (`campaign.json demo`, `src/game/demo.ts`): the steam-demo flavor —
  or the web build when `demo.onWeb` is on, or any browser build with `?demo` — ends on
  the wishlist card (taunt trigger `demo_end`) when a door leads outside `demo.rooms`;
  level select lists only demo rooms. `campaign.json` is assigned flat in `assemble()`,
  so `demo` is optional and every reader must tolerate it missing.
- **Death reactions** (TauntDef `cause` / `roomDeaths`): `killPlayer` knows the cause
  (tile id + element, "spark", "drown", "fall", "warden", enemy id) and the Nth death
  since entering the room. ONE line per death: roomDeaths match > cause match > the
  generic pool. With no specific taunts authored the generic pool draws the RNG exactly
  as before (pinned in `tests/taunts.test.ts`).
- **Capture + clips**: `Game.captureFrame(w, h, into?)` (F9 downloads a PNG, `PP.capture()`
  returns one) swaps ctx/viewport for one render and restores them — pure read, safe
  mid-replay, no touch UI. The sessions tab's replay modal has "⏺ record clip"
  (`src/editor/clipexport.ts`, 1080p WebM, forces 1x) and "★ next chain": 3+ element
  reactions within 3 s mark `meta.highlights` steps (`Game.noteChainReaction`, never in
  replay) and a `chain_reaction` telemetry event; the list filters on them. Vertical
  reframing for Shorts is a MediaWeaver job, not in-game.

## Session replay (deterministic input-replay telemetry)

- Every real (non-bot) playsession records automatically: the content bundle as
  played, the run's RNG seed, and every input tagged by fixed-step index —
  chunk-uploaded to `/api/sessions` → `SESSIONS` KV (90-day TTL). The editor's
  **sessions** tab lists them (filters, completion/outlier badges) and rewatches
  any of them in a modal by re-running the actual simulation (`src/game/replay.ts`
  drives a second `Game` in replay mode). Depth-first = one session across all
  its rooms; breadth-first = every session's segment within one room (needs a
  room filter). A drift indicator at the end proves determinism (0px = exact).
- **Determinism rules this imposes on all future gameplay code**: never read
  `performance.now()` or `Math.random()` for anything state-affecting. Use
  `simNow()` (`src/engine/simclock.ts` — advances one fixed step per update,
  frozen while paused) and the seeded RNG (taunts use it; add new gameplay
  randomness there too). Wall clock + `Math.random` stay fine for pure cosmetics
  (particles, blinks, shake, craft FX) and for pacing (loop hit-stop, touch tap
  timing). New *input surfaces* must be captured: keys/virtual buttons flow
  through `Input.onTransition` automatically; pointer-driven UI actions need
  semantic recording (see `CraftUI.onPointerOp`) or logical-space taps
  (`Game.handleTap`); blocking dialogs go through `Game.askConfirm`.
- Bot detection: synthetic events (`isTrusted: false` — the scripted-playtest
  workflow) and `PP.give`/`PP.warp` taint the session; tainted sessions are
  dropped (set `PP.recorder.uploadTainted = true` to test the pipeline; they
  arrive flagged bot and stay hidden behind the "show bot/dev sessions" toggle).

## Mobile (locked — Sean reversed the first two picks, don't re-litigate)

- Compact screens (short side < 500 CSS px) get a zoomed world view (worldZoom 4/3),
  up-biased camera, and 1.4x touch UI.
- Controls are **discrete ◀ ▶ buttons + a ▼ drop-through**, NOT a joystick. **Separate
  E (interact) and F (use) buttons**, NOT a combined smart-action button. E lights up
  gold with a context verb when something's in reach; F shows the held item's icon.
  Big branded gold CRAFT toggle + small pause chip, top-right. All in `src/game/touch.ts`.
- Touch-button routing rule: a touch that **starts** on a button stays a button
  interaction until release, regardless of what overlay opens mid-press — this is what
  fixes "holding CRAFT" bugs where a release outside the panel reads as a close-tap.
- Touch button drawing happens in raw canvas-pixel space AFTER resetting the transform
  to identity — `restore()` alone rewinds only to the post-viewTransform save point.
- The craft workbench (`src/game/craftui.ts`) *also* draws and hit-tests in raw
  canvas-pixel space, not the logical 640×360 view — that's what lets it be physically
  large on a phone (logical-space UI downscales to ~60% there). Desktop maps the
  classic layout 1:1 through the view scale; compact+touch gets a full-bleed
  side-by-side layout via fixed vertical bands. Don't revert to logical-space drawing.

## Testing / verification workflow

- **`npm test` (Vitest) asserts design requirements as unit tests** —
  `tests/fluids.test.ts` drives `RoomRuntime` fluid ticks headlessly against
  char-map rooms and encodes Sean's locked fluid rules (fall floods to a door,
  suspended grates untouched, flush grates carry overlays, drains, conservation,
  water/lava contact, trapdoors). Run it before shipping ANY change to
  `tickWaterFlow`/`tickFalls`/`realTileBelow`/`placeFluid`, and when Sean states
  a new design requirement, encode it as a test FIRST — browser-poking alone has
  repeatedly validated the wrong geometry.
- **Never weaken, invert or delete a locked-rule test, and never add a "refuses
  to X" / "does not X" test that contradicts a rule in this file, without
  Sean's explicit sign-off.** If a fix needs one of those to change, stop and
  ask. That's the moment you've misread a designed behavior as a bug (the
  2026-08-07 gate-spill "leak" fix did exactly this and shipped tests asserting
  the bug). Fixing a narrow report must not change a general rule.
- **`tests/room-puzzles.test.ts`** runs puzzles in the SHIPPED room files
  through the real `assembleContent`: it sets the state the player creates
  (close a gate…), runs the sim, and asserts the outcome the design needs. It
  catches what synthetic maps can't, including content edits that break a
  puzzle. When you build or fix a systemic puzzle, add it here.
- **Player reports**: clear a pulled report (`npm run reports -- --clear`) only
  once it's fixed AND pinned by a test. Before calling a fluid/gate/element
  fix done, check the backlog in `reports/` for older reports on the same
  mechanic. The gate-spill bug was reported twice (2026-08-08, 2026-08-26) and
  sat unread for four months.
- `npm run typecheck` then `npm run dev`; drive the game via the `window.PP` debug
  handle (`PP.state()`, `PP.give(id)`, `PP.warp(roomId)`).
- Synthetic keys work (`new KeyboardEvent('keydown', {code})` on window) and the loop
  keeps running in hidden tabs, so fully scripted playtests are possible headlessly.
  Synthetic `Touch`/`TouchEvent` objects work the same way for mobile-input tests.
- The Browser-pane `screenshot` tool times out on this page (and a hidden/background
  tab won't render a fresh frame anyway). Instead run `npm run dev-receiver` (writes to
  `./shots/`, gitignored) and from the page:
  `fetch("http://localhost:5199/some_name", { method: "POST", body: canvas.toDataURL("image/png") })`,
  then Read the PNG it wrote. **Prefer `PP.capture()`** as the body: it renders the
  current frame offscreen at 1920x1080 (`Game.captureFrame`), so it works even when the
  pane is hidden and the live canvas is 1x1 — `canvas.toDataURL` there is a 1px image.
  (An already-running receiver on :5199 makes a second `dev-receiver` exit; that's fine.)
- When testing multiple sequential `javascript_exec` calls in the same devtools
  session, wrap each in an `(() => { ... })()` IIFE — top-level `const`/`let` persist
  across separate calls and a repeated name throws `SyntaxError: already declared`.

## Content-schema safety (don't regress this)

`src/data/content.ts` `assemble()` deep-merges every content file against the freshly
bundled default instead of taking it wholesale from whichever source loaded last
(bundled < published KV < localStorage draft in browser; disk entirely in Electron).
This matters because a stale save from *before* a schema field existed (an old
localStorage editor draft, an old published bundle, an old on-disk copy) would
otherwise silently drop that whole field/entry — and since most render code reads
content fields unconditionally every frame, a missing one throws on every tick and
kills the game loop outright (an uncaught exception in a rAF callback stops it from
rescheduling). `game.json` merges by nested key (`deepDefaults`); id-keyed arrays
(items/tiles/enemies/recipes/achievements/elements/rules/taunts) merge per-entry by id
and keep any bundled-only entries a stale array predates (`mergeArrayById`). **If you
add a new field to any content schema, this merge is what keeps old saves from
crashing on it — don't revert to a flat `files[...] as Content[...]` assignment.**
This only recovers *missing* fields, not values a stale save explicitly wrote —
republishing/re-saving from the editor is still the fix for those.
**Art fields are exempt from the backfill** (`ART_KEYS` = `_artscope.js`
`SPRITE_FIELDS` + `portraits`): their absence is a real edit ("not animated",
"reverted"), not a stale save. Backfilling them meant bundled 2-frame art came
back the moment a draft replaced it with one image, Revert didn't revert, and
players kept old art after a publish (2026-11-04). Pinned by
`tests/content-art-merge.test.ts`. A new art field goes in `SPRITE_FIELDS`,
which covers both this and the artist publish scope.

## Editor (src/editor/)

- Opening the editor **pauses the game** (`game.pause()`/`resume()` in `main.ts`):
  stops the loop and gates keyboard input entirely, so gameplay doesn't keep running
  (sfx firing) behind it and keystrokes meant for editor text fields (Space, Tab,
  arrows) don't leak through as jump/craft-toggle/movement. Keep this wired if you
  touch the editor-toggle path.
- `forms.ts` `autoForm()` renders string fields that reference other content (item,
  enemy, room, element, tile ids, or a closed schema enum like kind/shape/style/
  trigger) as filterable dropdowns via `fieldOptionsFor(content)` — a plain
  `<input list>`/`<datalist>` combo, keyed by field *name* (not schema), so it stays
  free text and never blocks an unusual value. Add new reference field names to the
  map in `fieldOptionsFor` rather than hand-rolling a new widget.
- Room editor (`roomeditor.ts`) has a **box-select ("▭ box select") tool**: drag to
  select a tile region + the entities inside it, drag inside the box to translate the
  whole group, Ctrl+C/Ctrl+V/Ctrl+D to copy/paste/duplicate it, Delete to clear it —
  separate from the single-entity "select" tool's click/drag. Tile painting has
  brush shape/size (square/circle, adjustable radius) and a rectangle paint mode
  (drag out a rect, release to fill). Room width/height are **not** live-bound number
  fields — they go through `resizeRoom()`, which warns (with a tile/entity count)
  before any shrink that would cut something off, plus a preset dropdown. Don't
  reintroduce a raw editable width/height field; that's the exact bug it fixed.
- Selecting an enemy shows its patrol range as a draggable gizmo (dashed line +
  handles at minX/maxX) on the canvas, not just two raw tile-index number fields.
- NPCs have **two** separate custom-art slots: `portrait` (single-frame dialog-box
  face) and `sprite`/`spriteFrames` (animated in-room body, `RoomEntity extends
  SpriteFields`) — don't conflate them, they're edited in different inspector rows.

## penscript (content/behaviors.json — the behavior scripting language)

- **Behaviors are penscript scripts**: TS/C#-flavored (braces, `var`, `if`,
  `??`/`&&`/ternary, `//` comments), no loops/user functions, stored as a
  `script` lines array per doc in `content/behaviors.json`. Compiler:
  `src/game/penscript.ts`; runtime + attachment model: `src/game/behavior.ts`;
  engine functions register at the bottom of `room.ts` (enemy/entity) and
  `game.ts` (item, static block). Top-level `var`s are the behavior's
  tweakable FIELDS — evaluated per attached instance (`host.speed` refs work),
  overridable per attachment via `{ id, params: { field: value } }` (Unity
  public-field model), and mutable at runtime as per-instance state.
  Handlers: `on tick / flowTick / elementContact(element) / use(charge) /
  heldTick / carriedTick`. Built-ins: `now`, `host.*`, `state` (enemies),
  `lit` (entities), `player`/`home` targets, `halt` (consume dispatch),
  `return` (end handler). **No object/array literal syntax** — `var x = {};`
  fails to parse (silently disables the WHOLE behavior: a script that
  doesn't compile gets `doc.script = null`, and dispatch just skips it — no
  crash, everything routing through it quietly goes to "none"/no-op). A
  field that's only ever set via attachment `params` (JSON, bypasses the
  parser) still needs a valid literal default — use `null`, not `{}`/`[]`.
- **Enemy AI, item use (swing/splash/place/burst + passive douse/ignite), and
  brazier flame logic run THROUGH scripts** — don't add hardcoded branches to
  the old code paths; edit/write a behavior script, and only register a new
  function when the language genuinely can't express it (it appears in the
  editor legend automatically). Functions must stay replay-deterministic:
  `simNow()` + the room's seeded RNG only — scripts have no other time/random
  access by construction. The parser's error recovery must always consume a
  token (no-stall guards in parseScript/parseBlockBody) — the editor compiles
  on every keystroke, and a parser hang freezes the whole page.
- **Attachment lives on the def**: `behaviors` arrays on enemies.json /
  items.json / entities.json entries (tiles have the field reserved). Defs
  WITHOUT one get the legacy-derived set (`enemyAttachments` /
  `itemAttachments`) that reproduces pre-scripting behavior — keep those in
  sync if legacy fields change. Sight-cone drawing + smoke immunity key on the
  `"sight"` behavior TAG (not the legacy `behavior` enum). `entities.json`
  (EntityTypeDef) owns entity footprints + default behaviors (brazier →
  brazierFlame); ENTITY_SIZES in room.ts is only the stale-content fallback.
- **rules.json is pattern lines**: `"rule": "fire + flammable -> ignite"`
  (target = element id, or property flammable/brittle/conductive; parsed in
  room.ts `parseRuleLine`). Legacy split-field rows still work (stale saves).
- **Global docs are POLICY, not just tunables (2026-08-04)**: the fluid/heat
  sims keep their mechanics in engine code (iteration order, conservation,
  grates — the test-locked invariants), but every DECISION calls a policy
  hook on the global doc: `on pickSide` (which side fluid tries first —
  prefer("left"/"right"/"alternate"), query terrain with
  `sideDepth("left"|"right", lookahead)`), `on sourcedSpread` (how a
  fall-fed pool widens — spreadBoth/spreadLeft/spreadRight/spreadNone),
  `on fluidContact(mover, other)` (destroyMover/keepMover ×
  hardenOther(tileId?)/destroyOther/keepOther), `on recede(ratio)`
  (setDelay(ms)), and heatSpread's `on meltChain(depth)` (keepHot() chains
  the melt onward; **a handler that stays silent is CHOOSING to stop** —
  hence `hasHandler` checks at the call sites; only a doc with NO handler
  falls back to legacy engine behavior, including old sideBias/
  chainMeltRange vars on stale drafts/publishes). Plain vars remain for
  rates: `fluidFlow.intervalSec/recedeMs/toyblockPushSec/lookahead`,
  `heatSpread.intervalSec`, `elementEffects.*`. The shipped default
  handlers reproduce classic behavior exactly (fluids/melt-chain suites pin
  this). New sim behavior should be a policy-hook edit first; only add a
  new decision hook (fireGlobalHook site + decision fns in room.ts) when a
  decision genuinely isn't exposed yet.
- **Editor rules (Sean-locked, 2026-07-31)**: forms are SCHEMA-driven — every
  def shows every field the engine supports (see TILE_SCHEMA etc. in
  editor.ts; add new schema fields there too or they're invisible); behavior
  attachment is edited on each def's own page; scripts are plain text with
  live compile errors — no form-wrapped-JSON half-UIs.
- **Conditional field-group reveal (Sean-locked, 2026-08-01)**: for TILES
  and ITEMS specifically — pure data, no shared defaults another entry
  overrides — a `FieldSpec.reveals?: string[]` in `forms.ts`'s `schemaForm`
  hides a field's dependents until the field itself is "on" (bool checked;
  string/color non-empty; number defined), and DELETES the dependents the
  instant it turns off. This is deliberately NOT the behaviors[] attachment
  mechanism — that's for ENEMIES (real per-attachment logic + genuinely
  shared defaults, e.g. every chaser sharing chaseOnSight's range default).
  Don't blur the two: a new tile/item toggle-with-params gets `reveals`, a
  new enemy capability gets a behavior doc. Current groups: tiles'
  `flammable`→burnTime/burnsTo, `brittle`→shattersTo (audited against every
  real tiles.json entry — nothing else in TileDef has a real dependent,
  they're each independently self-gating or standalone); items' `dousedBy`
  →dousesTo/douseOnDeselect.
- **EnemyDef field ownership**: a flat field stays on EnemyDef only if
  EVERY enemy needs it (id/name/width/height/color/eyeColor/speed/damage/
  element/description) or its reader sits outside the behavior-dispatch
  system (`stunnable` — read by `stunEnemiesNear`'s external stun-radius
  check, not from within any script). Everything else that's owned by ONE
  attached behavior lives in that behavior's own `var` default + that
  attachment's `params` — `reactions` is `elementReactions`'s param now
  (`reactFromTable(reactions)` takes it as an arg, doesn't read
  `en.def.reactions`); `chaseSpeed`/`sightRange`/`loseTargetMs`/`returnsHome`
  are `chaseOnSight`'s own params. Don't add a new flat EnemyDef field for
  something only one behavior reads — give that behavior a `var` instead.
- Tests: `tests/enemy-behaviors.test.ts` pins the ported enemy behavior;
  `tests/behaviors.test.ts` pins the compiler + customization contract
  (custom scripts, field overrides, the global knobs, parser-hang safety).
  Any test harness that builds a `Content` and touches enemies/items/braziers
  MUST include behaviors.json (+ entities.json), or hosts silently do nothing.

## Story engine (run-reactive NPCs — see DESIGN.md "Story" for the iceberg doc)

- NPCs carry `npcId` (stable cross-room identity: marla/toby/priya/marcus/deb)
  and `avatar` (procedural body style: blocky/scribble/plush/trophy/windup —
  `drawNpcAvatar` in renderer.ts, reused by dialog portraits). Helping an NPC
  adds its npcId to `RunState.helpedNpcIds` (run-wide, not per-room).
- Any entity can gate on those flags: `requiresHelped: [ids]` (spawn only if
  ALL helped) / `hiddenIfHelped: [ids]` (spawn only if NONE) — resolved at
  RoomRuntime construction. Pair scenes and the Exit Wing send-off use this;
  unearned scenes silently don't spawn. `tests/story.test.ts` asserts the
  gating — keep it green.
- Dialog-only NPCs (no `wants`) are soft intros — the "?" quest marker only
  draws over an open trade.
- The player renders as an unfinished sketch (`game.player.sketch`, dashed
  outline + wandering un-rendered notch) — the one construct without a
  finished look. Don't "fix" the missing chunk; it's characterization.
- Decor tiles (balloon `b`, stringlight `l`, crayon `y` non-solid; toyblock
  `T` solid+flammable) are real tiles: keep b/l/y OUT of fluid-flow columns
  and fall paths — a non-solid tile still occupies its cell for the fluid sim.
- Browser verification gotcha: a stale localStorage draft masks every repo
  content change (rooms merge per-id, stale wins). `localStorage.clear()` in
  dev before checking new content.

## Parallax layers (content/layers.json — the 2026-09-02 depth round)

- **Cosmetic ONLY, by construction.** Nothing in the sim reads a layer: no
  collision, no elements, no entities. This is load-bearing for session
  replay — republished art must never change how a recorded run plays. Ambient
  drift uses `animT` (the existing cosmetic clock: one fixed step per update,
  frozen while paused), NOT wall clock and NOT `Math.random`, so replays stay
  pixel-identical too. Don't give a layer a gameplay effect; if something needs
  to affect play it's a tile or an entity, not a layer.
- **Layers are tileable STRIPS, not full-room backdrops** (Sean's pick, Sonic's
  actual technique): one image repeated to fill, so it works at any room width
  and stays small — every player downloads this on boot alongside the rest of
  `content/`. The studio shows a per-set KB readout for exactly this reason.
  Layers may also carry `props[]`: one-off sprites placed in ROOM world
  coordinates that then move with their layer's parallax.
- **The mapping, in one line:** a point at layer-space `p` draws at
  `p + cam * (1 - scroll) + drift * t`. scroll 1 = pinned in the world, scroll 0
  = pinned to the screen, >1 = rushes past in front. `drawParallaxLayers` in
  renderer.ts is the only implementation; `resolveRoomLayers` in
  `src/game/layers.ts` is the only resolver (set lookup → per-room overrides →
  defaults → split by plane), shared by the game and the studio preview so the
  two can't disagree.
- **Room→set bindings live in layers.json, NOT on RoomDef.** That's deliberate:
  layers are artist-owned, and keeping bindings out of `rooms/*.json` preserves
  the property that an artist publish structurally cannot touch a room file
  (`functions/api/_artscope.js` treats layers.json as fully artist-owned;
  `_merge.js` merges it per nested key like game.json). Don't "tidy" this onto
  RoomDef — it would widen the artist write surface to level data.
- **Layers with no sprite and no props are dropped** in `resolveRoomLayers`,
  which is how parallax shipped inert (the bundled set started art-free and
  changed nothing for players until art landed — real art arrived 2026-09-09,
  so don't re-add a test asserting `content/layers.json` has no sprites; that
  would mean the artist can never publish a backdrop). `tests/parallax.test.ts`
  pins the drop rule, that the shipped file resolves for every room, and the
  binding/override/defaults semantics — keep it green.
- **Placeholder strips are GENERATED, not committed** (`src/studio/
  placeholders.ts`, "✨ Add placeholder set"): drawn on a canvas in the
  browser into the local draft, so they cost nothing in the published bundle
  and the art-free default above stays true. They're also the reference for
  what each plane is for. `wrapped()` in that file draws every element at
  −w/0/+w so strips tile seamlessly; mid and near additionally tile
  VERTICALLY (`PLACEHOLDER_WRAP_Y`) because a layer with scrollY near 1
  barely moves relative to the world, so a 360-tall strip would otherwise
  run out below the first screen in a tall room (Mess Hall is 896px).
- **Props take a layer's parallax but NEVER the layer's drift** (2026-09-09 fix).
  Drift is a texture scroll for the repeating strip, which hides it by wrapping;
  a prop given the layer's drift just sailed off forever (350px gone after 2 min
  on a driftX -3 layer). **Each prop may carry its OWN `driftX/driftY`** (Casey's
  ask, 2026-09-30), and a drifting axis WRAPS around the view (period view +
  prop size) so it exits one edge and re-enters the other — its placed x/y only
  sets the phase of that loop. A prop with no drift is never wrapped (an
  off-screen landmark stays off-screen). `propPosition` in renderer.ts is the
  ONE implementation — drawParallaxLayers and the studio's hit-test both call
  it, and the studio drag inverts it (subtracting the prop's own drift at the
  same `previewClock()` the preview draws with). Pinned in
  `tests/parallax.test.ts` ("prop drift"). Don't reintroduce a second copy of
  the prop-position math.
- **Strips and props animate (2026-10-01)**: `ParallaxLayer` and `LayerProp`
  extend `SpriteFields`, so either can be a still (`sprite`) or a loop
  (`spriteFrames` + `spriteFps` / Aseprite `spriteDurations`) — same fields,
  same importers (GIF, numbered PNGs, .aseprite tag picker + reimport memory)
  as every other asset. Use `hasArt` / `artFrames` / `layerHasArt` in
  layers.ts to ask "is there art?" — never test `.sprite` alone, or an
  animated-only strip reads as empty and gets dropped. They play on the
  layer's `t` (animT in game, `previewClock` in the studio) via
  `currentFrameIndex(s, nowMs)` / `frameImage` — NOT `performance.now()` like
  tiles — so replays stay pixel-identical, the same rule as drift.
  `frameImage` falls back to the nearest earlier decoded frame so a loop never
  blanks on its first pass. The studio's `writeArt` clears every art field
  before writing, so stale per-frame timing can't outlive its frames.
- **Strip repeats and props draw through `drawSnapped`** (2026-10-01 fix):
  parallax/drift put repeats at fractional positions and the window-fit scale
  is rarely whole, and canvas anti-aliases fractional image edges — so two
  repeats that touch mathematically each half-covered the boundary pixel and
  the backdrop showed through as a grid of seams over seamless art. Edges are
  rounded in DEVICE space (`snapSpan`, pinned in `tests/parallax.test.ts`), so
  one repeat ends exactly where the next begins. Don't go back to a plain
  `drawImage` at world coords for anything that tiles. (Known, not yet fixed:
  `drawSprite` — tile sprites — has the same issue at some window scales,
  e.g. 9 seams per 10 tiles at 2.37×.)
- Foreground (`plane: "front"`) draws over the player but UNDER interaction
  prompts, and defaults to `fadeNearPlayer` (a soft radial hole punched around
  the player via an offscreen destination-out composite) so foreground art can
  never hide the player or a hazard. That guard is the whole reason Sean
  allowed a foreground plane at all — don't default it off.
- **Strip sizing is computed, not guessed** (`src/studio/stripadvice.ts`, pinned
  by `tests/strip-advice.test.ts`): width to cross a room without the repeat
  coming around is `VIEW_W + travelX*scrollX`; height to still cover the view
  at the bottom of a room is `VIEW_H + travelY*scrollY - min(0, offsetY)`.
  Counter-intuitively a NEARER layer needs a WIDER strip (it travels further).
  The studio recomputes both live as the sliders move, per previewed room and
  as a worst case across every room bound to the set. Thresholds are
  deliberately loose (8px shortfall, 6× repeat) — warning about a 2px gap just
  teaches her to ignore the panel.
- **The studio previews the set being EDITED, not the room's bound set**
  (`resolveLayerSet` in layers.ts, `previewLayers` in environments.ts). Resolving
  by room meant a set not yet bound anywhere previewed as whatever that room did
  use — so nothing you added to a new set ever appeared. When the previewed room
  doesn't use the set, the preview says so rather than pretending.
- Edited in the Art Studio's **Environments** tab (`src/studio/environments.ts`):
  set list → layer stack (six knobs + far/mid/near depth presets) → live preview
  that pans a real room at the player's own `runSpeed`, drag-scrubs, drags props,
  and hands off to "▶ Play this room" (closes the studio, warps, taints the
  session as non-organic). The room editor shows a READ-ONLY environment row.

## Regenerating rooms

Rooms were originally generated by a script (grid helpers + entity lists) rather than
hand-typed strings — if making broad geometry changes across rooms, prefer writing a
small generator script again; for local tweaks use the in-game editor or edit the JSON.

## Visual-language rules (already fixed once — don't reintroduce the confusion)

- **Brazier vs. hazard fire**: braziers are a safe, always-on ignition source (never
  damages the player) and get a rounded, warm gold/amber, slow-breathing look. Fire
  hazard tiles and dynamically-burning tiles (both deal damage) get a jagged, fast,
  hot-white-tip look. If you add another fire-adjacent visual, pick a side rather than
  reusing whichever `drawFlames`-style helper is closest — the two need to read as
  opposite temperatures at a glance.
- **Spring Coil vs. Spring**: the raw crafting material (`spring_coil`) and the
  placeable bounce pad it crafts into (`spring`) must NOT share an icon shape/color —
  they did once and were indistinguishable. Coil uses shape `"coil"` (stacked wire
  rings, silver-grey); the pad keeps shape `"spring"` (the "boing" zigzag, green).
- **Drain tile** (`content/tiles.json`, style `"drain"`, char `'D'`): any fluid tile
  orthogonally touching it is removed every flow tick. A connected body drains
  completely over time (draining a tile lets its neighbor flow in and reach the drain
  next), not just the one tile against the grate — that's intentional, it's the
  contain-a-flood escape valve. Only affects fluid registered with the flow sim
  (`waterFlowEnabled` must be on); see `tickWaterFlow`/`tileTouchesDrain` in `room.ts`.

## Fluids, falls, lava, braziers (the 2026-07-23 systemic round)

- **Falls are sources** (`fallSpawns` tile field: waterfall spawns `"water"`, lavafall
  `"lava"`): one authored fall tile grows the whole column downward one tile per flow
  tick, and the base (first non-empty tile below) emits its fluid into open side
  tiles. Fall-fed fluid is **sourced** — it spreads with NO distance cap until side
  walls contain it or a drain eats it; bucket-poured/melted fluid keeps the old
  4-tile falloff. **A drain directly beneath a fall absorbs it entirely** (nothing
  pools) — every authored fall now needs either walls that genuinely contain the
  flood or a drain below it; greenhouse and the vault got drains for exactly this.
  A fall only spills sideways the FIRST time it lands on solid ground (that's what
  starts the pool); once the tile directly below is already fluid — the pool has
  risen to meet the fall — it stops there instead of continuing to spill over the
  top every tick (that repeated top-of-pool injection was the bug: don't remove
  the `continue` right after the `isFluid(below)` top-off check in `tickFalls`).
- **Fluid never widens until it has fully fallen, and finite fluid is CONSERVED**
  (Sean's explicit rules): falling MOVES the tile (no duplication trail), tiles
  resting on other fluid wait (at most one diagonal slide into an open hole once
  their support column is grounded), a column's base squeezes out sideways as a
  move under pressure — and a surface tile of melted/poured fluid never
  replicates: it only MOVES toward an adjacent hole it can fall into, so when a
  neighbor drops away the grounded body follows it down ("the whole body slushes
  downhill"). ONLY fall-fed (SOURCED) fluid replicates — falls are the one
  infinite source. Drains run as a PRE-pass each tick so queued water vanishes
  before anything can overflow around it. Verified: a 32-tile melted tower+shelves
  body fully funneled into floor drains, zero left perched. Don't reorder these.
- **Finite fluid seeks level (Sean, locked 2026-12-16)**: melted/poured
  fluid never stacks on itself unless something contains it. A tile with
  fluid above, boxed in by its own body, scans its row THROUGH same-element
  fluid to the first open cell and moves its column's TOP tile there
  (`levelSqueeze` in room.ts — every move lands strictly lower, so it
  settles, and it's a move, so it's conserved). A full layer leaves the
  extras on top as a PARTIAL second layer — never absorbed. Finite tops only;
  SOURCED bodies widen by replication. Pinned by "finite fluid seeks level"
  in `tests/fluids.test.ts` + the mess_hall case in `room-puzzles`. A test
  fixture that needs a pool to sit still must wall it in.
- **Lava** (element `"lava"`, NOT `"fire"` — deliberately, so lava-only rules exist):
  flows exactly like water (`fluid: true`), damages like fire (tile `damage`, crawler
  reaction kill). Made by fire melting cracked stone (`cracked.meltsTo: "lava"`).
  Lava melts metal blocks into a dropped scrap (`metal.dropsItem: "scrap_metal"` via
  the generic `dropsItem` field — any destructive transform pays it out as a bundle).
  The **melt effect no-ops on tiles without `meltsTo`** — that guard is what lets melt
  rules target a whole element (fire→stone) without erasing plain walls. Don't remove it.
- **Water/lava contact destroys BOTH, leaving cracked stone only at the STATIONARY
  side** (Sean's explicit rule — not "lava always hardens, water always survives").
  `resolveFluidContact` in `room.ts` finds whichever of the two just tried to
  move/replicate into contact (fall, diagonal slide, column-pressure squeeze, or
  SOURCED replication) and destroys THAT one outright (no tile placed); the
  neighbor it touched — which wasn't moving this tick — hardens into cracked stone.
  Whichever side happens to be moving determines the outcome, not the element. A
  passive fallback (top of the main tick loop) covers rare non-move-caused adjacency
  (e.g. authored placement) by defaulting to lava-hardens/water-destroyed.
- **Lateral fluid moves land IN the hole, not beside it** (2026-08-05, from the
  greenhouse "oscillates instead of falling" report): case-4 slush moves and case-2
  diagonal slides `moveTo` the hole's own cell (one diagonal step down), never the
  same-row cell above it. A same-row hop parks the tile over the hole for a tick and
  the vacate grab-chain can drag a neighbor back before the fall turn ever comes —
  a two-tile body on a one-wide pillar then shuffles sideways forever. Regression
  test in `tests/fluids.test.ts`; don't revert to `moveTo(nx, target.ty)`.
- **Fluid arriving at a full pool under a flush grate rests IN the grate overlay**
  (2026-08-05, mess_hall "lava on top of the grate" report): `fluidOccupied`'s
  fluid-below branch offers `grateY` as the resting spot when the grate's overlay is
  still dry — the pool's surface rising through the walkway — instead of reporting
  solid and letting the mover stack a full tile above a visibly dry grate.
- **Metal grates (`platform` style) and fluid occupy the SAME cell** (Sean's
  explicit call — grates must never be destroyed/replaced by fluid, even when
  fluid genuinely needs to be "at" a grate's position): `realTileBelow` walks
  through consecutive platform tiles, vertically for falling and (via
  `fluidOccupied`, `realTileBelow` called sideways) horizontally for every
  spread/replicate target, and returns a 4-field result — `def`/`solid` for the
  first REAL (non-platform) cell reached, plus a separate `grateY` reporting
  the last grate tile passed through, if any. A **suspended** grate (real open
  space beneath it) is untouched and irrelevant to the result — fluid falls
  straight through to the floor below, `grateY` never enters it. A grate
  **flush against solid ground with no gap** has no empty cell of its own, so
  callers fall back to `grateY` as the resting spot — but instead of
  overwriting the tile grid there, `placeFluid`/`clearFluid` route that
  specific placement through `grateFluid` (a `Map<index, TileDef>` overlay,
  exactly like `burning`): the grate tile stays the grate (still walkable,
  still drawn every frame by `drawMap`), the fluid rides underneath as a
  translucent tint drawn in `drawElementOverlays` (`ctx.globalAlpha ≈ 0.55`
  over the normal fluid tile render). `fluidDefAt(tx,ty)` is the single
  source of truth for "what fluid is logically here" — checks `grateFluid`
  first, falls back to the real tile — and EVERY fluid-identity read in the
  sim (the main tick's per-cell dispatch, the pre-pass drain sweep, contact
  resolution, the passive lava/water fallback, the "fluid above" pressure
  check) goes through it instead of raw `map.at(...)`, or a grate-carried
  cell silently falls out of the simulation the instant it's flooded.
  **`realTileBelow`'s `def`/`solid` describe the real blocking tile ITSELF,
  never the grate fallback** — this is what lets `tickFalls` still tell "a
  matching fall segment already occupies the cell below" (continue growing
  elsewhere) apart from "a grate sits over a dead-end wall" (fall back to
  `grateY`) apart from "the opposite fluid is right there" (quench). Collapsing
  those into one flattened result was the exact bug that broke a suspended
  grate the OTHER fall growth had already grown past — don't re-flatten it.
  Closed gates always fully block regardless of any grate before them (force
  `grateY: -1` in that branch) — don't let flooding route around a shut door.
- **Closed gates (doors AND trapdoors) block fluid** the same way they block the
  player — open gates and plain (non-gated) teleport doors don't. `doorBlocksFluid`
  in `room.ts` checks entity rects, not tiles (doors/trapdoors aren't part of the
  tile grid); `realTileBelow`'s `solid` flag folds this in for the vertical fall
  path, and `fluidOccupied` folds it in for every horizontal spread/replicate
  check. A closed gate over otherwise-open space reads as solid to fluid even
  though the tile underneath is `null` — don't go back to bare `map.at(...) !==
  null` checks or fluid will leak straight through shut doors again.
- **A closed gate is GROUND (Sean, locked 2026-12-16)**: the pool a fall makes
  on a closed door/trapdoor spreads and SPILLS OVER EDGES exactly like a pool
  on a solid tile. Puzzles depend on it (the_vault: trapdoor → fire ledge →
  trench; exit_wing: top trapdoor → shelf → washes out the goo column). A pool
  going over an edge is never a "leak". Between 2026-08-07 and 2026-12-16 a
  `requireContainment` "leak fix" broke both puzzles and shipped tests
  asserting the bug. The only gate-specific state is `gateSourcedTiles`
  (tile → fall origin, follows moving water) so `drainDammedPool` dries the
  whole backed-up body, spill included, when the gate reopens. Pinned by
  "base parity" in `tests/fluids.test.ts` (solid/trapdoor/door bases must pool
  cell-for-cell identically) and `tests/room-puzzles.test.ts`.
- **Trapdoor** (new entity type, `ENTITY_SIZES.trapdoor = [16,16]`, one tile):
  the vertical counterpart to `door` — same `gate`/`fuseId`/`to` fields and the
  same `useDoor` interact logic, but a closed one blocks the player's vertical
  passage (push out along Y) instead of horizontal (push out along X), drawn as
  a horizontal hatch instead of a vertical panel. Reuses every door mechanism
  (fusebox wiring, interactableNear, prompts) via `e.kind === "door" ||
  e.kind === "trapdoor"` checks — extend that pattern, don't fork a parallel path.
- **Fire is a wall, not a damage floor**: the fire tile has `repels: true` — a new
  generic tile flag that shoves the player back out on every overlapping frame,
  including invuln frames, so you can never tank through it; extinguish it instead.
  Damage still applies on vulnerable contact, with knockback away from the tile
  (`ev.repelFromX`), not the old always-rightward spike shove. Lava deliberately
  does NOT repel — it's a wadeable damaging fluid.
- **Braziers have a `lit` state** (entity field, default true; author `lit: false`
  for a bring-fire-here puzzle). Water contact (splash or flowing/fallen water tiles)
  douses; fire element or passive lit-torch contact relights. Unlit braziers don't
  ignite neighbors, don't light torches (`boxTouchesFire` gates on it), and draw as
  cold dark coals — keep that read unambiguous vs. the lit warm-gold breathing look.
- **Swimming** engages only in water-style columns **≥3 tiles deep** (`Player.
  swimState`: "surface"/"under"; shallower stays plain wading — don't lower that
  threshold, puddles aren't pools). Tunables in `game.json` `player.swim` (slow-sink
  gravity, stroke impulse per jump press, hold-jump lift, floaty accel/friction) and
  `rules.airBlips/airLossSeconds/drownSeconds`. Submerged: jump = stroke, air drains
  a blip per `airLossSeconds`; at zero air a heart per `drownSeconds` (ignores invuln
  frames deliberately). At the surface: full normal-strength jump out, instant air
  refill. Air also refills on respawn — a checkpoint inside floodwater would
  otherwise re-drown on an empty meter. HUD bubbles sit under the hearts (`hud.air*`),
  drawn only while underwater or not-full.
- Sim caveat: these changed simulation code, so **replay of sessions recorded before
  this round will show drift** — expected; sessions record content but not code.

## Style

- No image/audio assets: art is procedural primitives (renderer.ts), SFX is WebAudio
  synth (audio.ts). Keep it that way until Sean says otherwise.
- The Warden's voice: see "Tone" in docs/DESIGN.md before writing new taunt lines.
- Commit messages: descriptive Title-Case noun phrases.
