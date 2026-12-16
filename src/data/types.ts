// Schemas for all serialized content. Every gameplay-affecting value lives in
// content/*.json and flows through these types — code never hardcodes design data.

export interface GameConfig {
  title: string;
  subtitle: string;
  antagonist: SpriteFields & {
    name: string;
    color: string;
    // Custom portrait override per emotion (data-URI images)
    portraits?: Partial<Record<WardenEmotion, string>>;
  };
  player: SpriteFields & {
    color: string;
    eyeColor: string;
    /** Draw the player as an unfinished, half-loaded sketch (dashed
     *  outline, missing fill) — the one construct without a finished look. */
    sketch?: boolean;
    width: number;
    height: number;
    /** Collision box follows the art: width/height become the custom
     *  sprite's visible size (spriteBounds ÷ spriteScale) whenever it has
     *  one; width/height above remain the fallback for procedural art.
     *  A gameplay switch (editor), not an art field — turning it on
     *  changes which gaps the player fits through. */
    hitboxFromArt?: boolean;
    runSpeed: number;
    acceleration: number;
    friction: number;
    airControl: number;
    gravity: number;
    jumpVelocity: number;
    jumpCutMultiplier: number;
    maxFallSpeed: number;
    coyoteTimeMs: number;
    jumpBufferMs: number;
    maxHealth: number;
    invulnMs: number;
    knockbackX: number;
    knockbackY: number;
    /** Swimming (engages in water ≥3 tiles deep — shallower stays wading). */
    swim: {
      gravity: number;        // slow sink pull, px/s²
      maxSink: number;        // terminal sink speed, px/s
      stroke: number;         // upward impulse per jump press, px/s
      holdLift: number;       // gentle upward accel while jump held, px/s²
      accelFactor: number;    // horizontal accel multiplier (floaty)
      frictionFactor: number; // horizontal friction multiplier (drifty)
    };
    /** BOTW-style stamina climb: standing in a goo-style tile with a solid
     *  neighbor on the pressed side (sticky bomb) engages it, the same way
     *  standing in a water column engages swim. */
    climb: {
      wallSeconds: number;    // climb duration against a goo-adjacent wall
      ceilingSeconds: number; // climb duration under a goo-adjacent ceiling
      speed: number;          // along-surface movement speed, px/s
      // Pressing off-axis (away from a wall, or down/jump off a ceiling)
      // dismounts AND launches the player in that direction, like a wall
      // jump, instead of just cutting them loose to fall straight down.
      jumpPushSpeed: number;  // horizontal push off a wall, px/s
      jumpLiftSpeed: number;  // wall: upward lift; ceiling: downward drop, px/s
    };
  };
  camera: { lerp: number; lookaheadX: number; lookaheadY: number };
  juice: {
    screenShake: boolean;
    shakeIntensity: number;
    particles: boolean;
    squashStretch: boolean;
    hitStopMs: number;
    landDustAtFallSpeed: number;
    /** Artist-made screen flashes (vfx.json "flash" layers). Off = none play.
     *  Even on, at most 3 start per second (photosensitivity cap). */
    flashes: boolean;
  };
  rules: {
    resetInventoryBetweenRooms: boolean;
    dropMaterialsOnDeath: boolean;
    respawnInvulnMs: number;
    healAtCheckpoints: boolean;
    stunDurationMs: number;
    smokeBombRadius: number;   // veil radius in px (160 = 10 tiles)
    smokeCloudSeconds: number; // how long a smoke veil lingers
    smokeThrowVx: number;      // throw velocity at FULL charge, px/s
    smokeThrowVy: number;      // throw upward velocity at FULL charge, px/s
    smokeThrowMinVx: number;   // tap (uncharged) throw velocity, px/s
    smokeThrowMinVy: number;   // tap (uncharged) upward velocity, px/s
    throwChargeSeconds: number; // hold time from tap strength to max trajectory
    idleTauntSeconds: number;
    idleChaseSeconds: number;   // idle this long and the Warden comes for you
    wardenIdleSpeed: number;    // px/s while punishing idlers
    waterFlowEnabled: boolean;  // water falls into open shafts, spreads along floors
    airBlips: number;           // breath capacity while underwater
    airLossSeconds: number;     // seconds per blip lost while submerged
    drownSeconds: number;       // seconds per heart lost once air runs out
    stickyBombRadius: number;   // goo splat radius in px, from detonation point
  };
  audio: {
    sfxVolume: number;
    muted: boolean;
    musicVolume: number;
    /** tracks.json id used by any room that doesn't set its own `track`. */
    defaultTrackId?: string;
  };
  /** "Wishlist on Steam" call to action (pause menu, win screen, demo end).
   *  Shown only once a URL is set: steamUrl wins; before the Steam page
   *  exists, fallbackUrl (e.g. a Discord invite) stands in. */
  store: {
    steamUrl: string;
    wishlistLabel: string;
    fallbackUrl: string;
    fallbackLabel: string;
    /** utm_campaign on Steam links (source = build flavor, medium = placement). */
    utmCampaign: string;
  };
  /** HUD layout — editable in the editor's "game" tab, no code changes needed. */
  hud: {
    heartsX: number; heartsY: number; heartSpacing: number;
    heartColor: string; heartEmptyColor: string;
    airX: number; airY: number; airSpacing: number;
    airColor: string; airEmptyColor: string;
    toolbeltRightOffset: number; toolbeltTopOffset: number; toolbeltSpacing: number;
    hotbarLeftOffset: number; hotbarBottomOffset: number;
    hotbarSlotSize: number; hotbarSpacing: number; hotbarSelectedColor: string;
    bannerTopOffset: number;
    /** Climb-timer bar (goo climbing) — shown only while climbing. */
    climbX: number; climbY: number; climbWidth: number; climbHeight: number;
  };
}

// ---- Elemental system ----

export interface ElementDef {
  id: string;
  name: string;
  color: string;
}

export type RuleEffect =
  | "ignite"      // flammable target starts burning, becomes burnsTo after burnTime
  | "melt"        // target becomes meltsTo
  | "extinguish"  // fire/burning target reverts (extinguishesTo / stops burning)
  | "dissolve"    // target becomes dissolvesTo
  | "freeze"      // target becomes freezesTo
  | "shatter"     // brittle target becomes shattersTo
  | "energize"    // charge floods connected conductive tiles
  | "ignite_self" // the applied carrier item transforms (unlit torch -> lit)
  | "fizzle";     // visible puff, no change

export interface RuleDef {
  id: string;
  /** Pattern-line form: "actor + target -> effect", where target is an
   *  element id or a tile property (flammable | brittle | conductive) —
   *  e.g. "fire + flammable -> ignite", "lava + metal -> melt". */
  rule?: string;
  // Legacy split form, still honored (stale saves predate `rule`):
  actor?: string;          // element id applying the effect
  target?: string;         // element id of the target tile...
  targetProperty?: string; // ...or a tile property: flammable | brittle | conductive
  effect?: RuleEffect;
  note?: string;
}

export type EnemyReaction = "kill" | "stun" | "knockback" | "none";

// ---- Behavior scripting (penscript) ----
// Serialized in content/behaviors.json; compiled/run by src/game/penscript.ts
// + src/game/behavior.ts. Engine code provides the function vocabulary
// (registerFn); content provides the scripts. New gameplay should be a new or
// edited behavior script first — new functions only when the language
// genuinely can't say it.

/** Handler events a script can respond to (`on tick { ... }`). */
export type BehaviorTrigger =
  | "tick"           // every fixed sim step (enemies, entities)
  | "flowTick"       // every fluid-flow tick (entities — braziers douse here)
  | "elementContact" // an element was applied to the host (tool hit, hazard overlap)
  | "use"            // the player used the host item (F)
  | "heldTick"       // per-step while the host item is the selected hotbar item
  | "carriedTick"    // per-step for every item in the inventory
  // Policy hooks — the fluid/heat sims keep their iteration + conservation
  // machinery in engine code, but call these on the global docs at every
  // DECISION point so the policy is authored (and troubleshootable) in
  // script. When a doc has no handler for one, the engine falls back to
  // legacy behavior (incl. old sideBias/chainMeltRange vars on stale docs).
  | "pickSide"       // fluidFlow: which side does fluid try first? (prefer)
  | "sourcedSpread"  // fluidFlow: how does a fall-fed pool widen? (spreadBoth/Left/Right/None)
  | "fluidContact"   // fluidFlow(mover, other): two fluids met — who dies, who hardens
  | "meltChain"      // heatSpread(depth): does a lava melt chain keep going? (keepHot)
  | "recede";        // fluidFlow(ratio): when does a cut-off sourced tile dry up? (setDelay)

export interface BehaviorDef {
  id: string;
  name?: string;
  description?: string;
  /** What kind of host this attaches to (editor filtering + validation). */
  host?: "enemy" | "item" | "entity" | "tile" | "global";
  /** Semantic markers other systems key on (e.g. "sight" = hunts by sight:
   *  smoke hides the player from it and it draws a vision cone). */
  tags?: string[];
  /** penscript source, stored as lines (diffs cleanly, stays readable in
   *  raw JSON). Top-level `var`s are the behavior's tweakable fields. */
  script: string[];
}

/** A behavior attached to a def: plain id, or id + field-value overrides
 *  (params override the script's top-level `var` initializers by name). */
export interface BehaviorRef {
  id: string;
  params?: Record<string, unknown>;
}
export type BehaviorAttachment = string | BehaviorRef;

/**
 * An entity TYPE's definition (brazier, door, locker...): footprint size and
 * default behavior attachments. Serialized in content/entities.json — the
 * per-def home for entity behavior wiring, same as enemies/items have.
 */
export interface EntityTypeDef extends SpriteFields {
  id: string;
  width: number;
  height: number;
  behaviors?: BehaviorAttachment[];
  note?: string;
  /** Secondary-state art, meaning per kind: door/trapdoor = OPEN, brazier =
   *  UNLIT, capacitor/fusebox = ON/tripped, locker = occupied. The base
   *  sprite covers the primary state; either alone falls back to procedural
   *  for the state it doesn't cover. */
  spriteAlt?: string;
  /** Same as `spriteSource`, for the second look. */
  spriteAltSource?: string;
  /** Placement looks (art-owned) — see src/engine/looks.ts. */
  looks?: Look[];
  randomStyles?: RandomStyle[]; mainWeight?: number; styleSeed?: number; staggerFrames?: boolean;
}

// ---- Placement looks (2026-11-30) ----

/** What a neighbouring square may be. Any of `is` / `tiles` satisfies it. */
export interface LookSquare {
  is?: ("self" | "notSelf" | "empty" | "solid" | "notSolid" | "fluid")[];
  /** Specific tile ids. */
  tiles?: string[];
}
export type LookSide = "up" | "down" | "left" | "right" | "upLeft" | "upRight" | "downLeft" | "downRight";

/** All optional: an absent square isn't checked. */
export type LookWhen = Partial<Record<LookSide, LookSquare>> & {
  /** Objects: which state this look is for — "alt" is the second look (open,
   *  unlit…). Unset = the main state, NEVER "any": art for one state must not
   *  be able to show over the other (a lit brazier drawn over a cold one). */
  state?: "main" | "alt";
};

/** Extra art for one asset, shown when its surroundings fit. */
export interface Look extends SpriteFields {
  /** Stable id within the asset's list (merge key, board key). */
  id: string;
  name: string;
  when: LookWhen;
  /** A grate counts as whatever is past it. */
  throughGrates?: boolean;
  /** A look the game itself draws: "deep" | "ceiling" | "wallLeft" |
   *  "wallRight" (tiles), or "alt" — an object's ANIMATED second-state art
   *  (a still second look stays in `spriteAlt`). */
  builtin?: string;
  /** Switched off, art kept. */
  off?: boolean;
  /** Random styles of THIS look, mixed in by chance. */
  randomStyles?: RandomStyle[];
  mainWeight?: number;
}

/** Random styles (2026-12-16, Miranda): position-agnostic variety. One of the
 *  holder's art (its own = "main", weight `mainWeight`, default 1) or one of
 *  these is picked per placed copy by weighted rendezvous hashing on a cosmetic
 *  key (src/engine/styles.ts) — stable every frame, visit and replay; adding a
 *  style only takes copies for itself. On defs: `styleSeed` reshuffles the
 *  deal (Shuffle), `staggerFrames` starts each copy's animation at its own
 *  point. Art-only; nothing in the sim reads them. */
export interface RandomStyle extends SpriteFields {
  id: string;
  name: string;
  /** Relative; 0 = never. */
  weight: number;
}

export type TileStyle =
  | "block" | "platform" | "spikes" | "cracked" | "spring" | "goo"
  | "wood" | "ice" | "water" | "fire" | "metal" | "waterfall" | "drain"
  | "lava" | "lavafall" | "gutter"
  // Decor set — the PlayPen's playtime dressing (non-gameplay unless solid)
  | "balloon" | "stringlight" | "crayon" | "toyblock";

/**
 * Optional custom art, available on tiles, items, enemies, the player, and
 * Warden portraits. `sprite` is a single data-URI image; `spriteFrames` (+
 * `spriteFps`) animates. When absent, procedural drawing is used.
 */
export interface SpriteFields {
  sprite?: string;
  spriteFrames?: string[];
  spriteFps?: number;
  /** Per-frame durations in ms, parallel to `spriteFrames` (from an Aseprite
   *  import, 2026-10-01). Only honoured when it lines up 1:1 with the frames —
   *  anything that replaces the frames must drop it, and a stale mismatched
   *  one is ignored rather than trusted. Cosmetic only, like all sprite art. */
  spriteDurations?: number[];
  /** Where this art came from — "file.aseprite#tag" (or just the file for a
   *  whole timeline). Lets re-dropping an updated source file re-apply the
   *  same tag, and tells anyone looking where to edit it. */
  spriteSource?: string;
  /** Art pixels per game pixel for slots drawn at the art's own size
   *  (characters, enemies, objects — see SpriteFit "natural" in
   *  renderer.ts). Default 1: unscaled. 2 = drawn at half size. */
  spriteScale?: number;
  /** Visible content of the art in art pixels, [x, y, w, h] — the union
   *  over every frame (and the second look), computed by the Art Studio on
   *  save. Anchors the art (content stands on the box's bottom edge) and is
   *  what a hitbox that follows the art is sized from. Data, not a guess at
   *  draw time: decoding is async and the hitbox must be replay-stable. */
  spriteBounds?: [number, number, number, number];
}

export interface TileDef extends SpriteFields {
  /** World-aligned PATTERN tiling (art-owned, Art Studio → tile page): one
   *  sprite image spread across a spanX×spanY block of tiles. Each placed
   *  tile is still 16×16 and draws the slice for its own world position
   *  ((tx − offsetX) mod spanX, (ty − offsetY) mod spanY), so neighbours join
   *  up into the whole design. Offsets are in whole tiles. All default to
   *  1/0 = today's one-image-per-tile behavior; purely cosmetic (nothing in
   *  the sim reads them). See tilePatternCell in renderer.ts. */
  spriteSpanX?: number;
  spriteSpanY?: number;
  spriteOffsetX?: number;
  spriteOffsetY?: number;
  id: string;
  char: string;
  name: string;
  style: TileStyle;
  color: string;
  solid?: boolean;
  oneWay?: boolean;
  damage?: number;
  repels?: boolean; // shoves the player back out (even on invuln frames) — an impassable hazard
  bounce?: number;  // upward launch velocity in px/s
  slow?: number;    // movement multiplier while overlapping (goo, water, any liquid), default 1
  // Elemental identity + properties
  element?: string;
  flammable?: boolean;
  brittle?: boolean;
  conductive?: boolean;
  slippery?: boolean;
  spreads?: boolean;   // fire tiles ignite neighbors
  burnTime?: number;   // seconds a burning tile lasts
  // Transformations (tile id, or "" for empty)
  burnsTo?: string;
  meltsTo?: string;
  freezesTo?: string;
  shattersTo?: string;
  dissolvesTo?: string;
  extinguishesTo?: string;
  // Fluid dynamics
  fluid?: boolean;      // participates in the flow sim (falls, spreads)
  fallSpawns?: string;  // a fall tile: grows downward, emits this tile id at its base
  /** Fluid falls/flows straight through as if this tile weren't there —
   *  never rests/pools on top of it, unlike a platform (grate). Independent
   *  of `solid`: a gutter is meant to be BOTH solid to the player/enemies
   *  AND transparent to fluid, the inverse combination from a grate
   *  (walkable oneWay, fluid-transparent). See realTileBelow. */
  fluidPasses?: boolean;
  // Loot: destructive transforms (melt/shatter/dissolve/burn) drop this item
  dropsItem?: string;
  /** Composable behavior attachments (behaviors.json ids) — reserved for
   *  tile-hosted rules (elementContact overrides and future tile scripting). */
  behaviors?: BehaviorAttachment[];
  /** Placement looks (art-owned). Absent = the style's built-in looks. */
  looks?: Look[];
  /** Random styles (art-owned) — see RandomStyle. */
  randomStyles?: RandomStyle[]; mainWeight?: number; styleSeed?: number; staggerFrames?: boolean;
  /** Tile effects (art-owned): which vfx.json presets play at which moments.
   *  Cosmetic only — see src/engine/vfx.ts. */
  vfx?: VfxBinding[];
  /** Which preview stage (vfx.json stages) each moment previews on. */
  vfxStage?: Record<string, string>;
}

// ---- Tile effects (content/vfx.json, 2026-11-18) ----
// Wholly artist-owned and cosmetic by construction: the VfxPlayer reads the
// event stream and never writes sim state, so republished effects can't
// change how a recorded run plays.

/** Keyframes: [t 0..1, value] pairs, sorted by t. Linear between. */
export type VfxKeys = [number, number][];
export type VfxLayerKind = "particles" | "tween" | "glow" | "shake" | "flash";

export interface VfxLayer extends SpriteFields {
  /** Stable id inside its preset — per-tile params are keyed by it. */
  id: string;
  kind: VfxLayerKind;
  // particles
  count?: number;        // per play (a burst)
  speed?: number;        // px/s, top speed
  speedMin?: number;     // fraction of speed for the slowest (default 0.3)
  dir?: number;          // degrees, 0 = right, -90 = up
  cone?: number;         // degrees of spread around dir (360 = every way)
  upBias?: number;       // extra upward px/s
  gravity?: number;      // px/s² (negative floats up)
  life?: number;         // seconds, longest
  lifeMin?: number;      // fraction of life for the shortest (default 0.6)
  size?: number;         // px at birth
  sizeEnd?: number;      // fraction of size at death (default 0.5)
  colors?: string[];     // each particle picks one; "event" = the event's colour
  fadeTo?: string;       // colour it fades toward over its life
  shape?: "square" | "round" | "streak" | "art";
  blend?: "normal" | "add";
  spreadX?: number;      // spawn area half-width, px
  spreadY?: number;      // spawn area half-height, px
  rate?: number;         // "ambient" only: plays per second per on-screen cell
  // tween (on the tile cell, or a placed item, that the moment happened at)
  ms?: number;
  anchor?: "bottom" | "center" | "top";
  scaleX?: VfxKeys;
  scaleY?: VfxKeys;
  offsetY?: VfxKeys;     // px
  // glow / flash
  color?: string;
  radius?: number;       // glow px
  alpha?: number;
  // shake
  intensity?: number;
  seconds?: number;
}

export interface VfxPreset {
  id: string;
  name: string;
  layers: VfxLayer[];
  note?: string;
}

export interface VfxBinding {
  /** Stable id within this tile's list (merge key). */
  id: string;
  /** Moment key — see MOMENTS in src/engine/vfx.ts. */
  on: string;
  preset: string;
  /** Per-tile tweaks over the preset, keyed by layer id. */
  params?: Record<string, Partial<VfxLayer>>;
  /** "add" (default) plays on top of the game-wide default for this moment;
   *  "replace" silences that default for this tile. */
  mode?: "add" | "replace";
  /** Keep playing every time a continuous moment repeats (a fall meets its
   *  pool every flow tick). Off = once per spot until it pauses. */
  while?: boolean;
}

/** A small room an effect is previewed in — the real game runs it. */
export interface VfxStage {
  id: string;
  name: string;
  /** Char-map rows. tiles.json chars, plus: '@' the tile being previewed,
   *  'P' where the player starts, 'E' an element source for this moment. */
  rows: string[];
  /** Recorded input, by fixed step (same shape as the session recorder). */
  clip?: { f: number; c: string; d: 0 | 1 }[];
  /** Loop length in seconds. */
  seconds?: number;
  /** Every N seconds, apply the element that causes the previewed moment to
   *  the @ tile — the same engine call a tool use makes (element moments).
   */
  apply?: number;
  /** Moments this stage is meant to show — the save check proves each. */
  moments?: string[];
  note?: string;
}

export interface VfxFile {
  presets: VfxPreset[];
  /** "Every tile": what plays for a moment when a tile has no replace. */
  defaults: Record<string, { preset: string; params?: Record<string, Partial<VfxLayer>> }[]>;
  stages: VfxStage[];
}

export type ItemKind = "material" | "tool" | "consumable" | "curio";
export type ItemShape =
  | "shard" | "plank" | "ring" | "cloth" | "ball" | "mushroom"
  | "cog" | "spring" | "coil" | "springbox" | "tool" | "bottle" | "torch" | "bucket" | "rod";

export type ItemUseMode = "swing" | "splash" | "place" | "burst";

export interface ItemDef extends SpriteFields {
  id: string;
  name: string;
  kind: ItemKind;
  shape: ItemShape;
  color: string;
  description: string;
  element?: string;      // the element this item applies when used
  useMode?: ItemUseMode; // present = appears in the hotbar
  dousedBy?: string;     // element that reverts this item while overlapped (lit torch in water)
  dousesTo?: string;     // item id it reverts to when doused
  douseOnDeselect?: boolean; // also revert to dousesTo when no longer the held/selected item
  igniteTo?: string;     // item id this becomes automatically near a fire source while held
  scoopsInto?: Record<string, string>; // element -> item id this becomes when swung at it (bucket)
  emptiesTo?: string;    // item id this reverts to after a splash
  placeType?: "spring" | "trap";
  /** Placement looks for the PLACED item (placeType items only). */
  looks?: Look[];
  randomStyles?: RandomStyle[]; mainWeight?: number; styleSeed?: number; staggerFrames?: boolean;
  /** Placed-item effects (a placed spring's bounce) — same model as tiles. */
  vfx?: VfxBinding[];
  vfxStage?: Record<string, string>;
  capabilities?: string[];
  params?: Record<string, number>;
  /** Composable behavior attachments (behaviors.json ids), run in order.
   *  When absent, derived from useMode/dousedBy/igniteTo (see itemAttachments). */
  behaviors?: BehaviorAttachment[];
}

export interface RecipeDef {
  id: string;
  inputs: [string, string] | string[];
  output: string;
  flavor: string;
}

export type EnemyBehavior = "patrol" | "chase";

export interface EnemyDef extends SpriteFields {
  id: string;
  name: string;
  /** Legacy preset, superseded by `behaviors`. Vestigial for any current
   *  enemy (all of them carry an explicit `behaviors` list); kept optional
   *  purely so `enemyAttachments()`'s fallback derivation still has
   *  something to read for hypothetical stale saves predating that list. */
  behavior?: EnemyBehavior;
  /** Composable behavior attachments (behaviors.json ids), run in order. */
  behaviors?: BehaviorAttachment[];
  width: number;
  height: number;
  color: string;
  eyeColor: string;
  speed: number;
  damage: number;
  /** Gates external stuns (e.g. a smoke bomb's radius) — read directly by
   *  stunEnemiesNear in room.ts, outside the behavior-dispatch system, so
   *  unlike chaseSpeed/sightRange/reactions/etc. this stays a flat field
   *  rather than moving into a behavior's params. */
  stunnable?: boolean;
  element?: string;
  description?: string;
}

export type TauntTrigger =
  | "game_start" | "room_enter" | "first_death" | "death"
  | "craft_fail" | "first_craft" | "craft_item" | "idle"
  | "hide_enter" | "npc_help" | "confiscate" | "warden_chase" | "win"
  | "first_ignite" | "first_melt" | "first_extinguish"
  | "first_freeze" | "first_shatter" | "first_dissolve" | "demo_end";

// ---- Achievements ----

export type AchievementTrigger =
  | "craft_item"  // itemId filter
  | "pickup_item" // itemId filter (hidden curios)
  | "counter"     // counter name reaches count
  | "npc_help"
  | "room_progress" // roomProgress condition fully satisfied — see RoomQuest
  | "win";        // optional maxDeaths / maxSeconds filters

/** A "how many of tile/entity/enemy type X have been affected, out of how
 *  many exist in this room" condition — an NPC's quest (RoomEntity.roomQuest)
 *  and an achievement's room_progress trigger (AchievementDef.roomProgress)
 *  share this exact shape. Satisfied when total > 0 && done === total (see
 *  src/game/roomProgress.ts). tileId, entityType, and enemyId are mutually
 *  exclusive; entityField is required when entityType is set. enemyId only
 *  tracks destruction (killed enemies stay permanently removed via
 *  RoomMutations.disabledEnemies) — stuns wear off, so there's nothing
 *  persisted to check later the way a kill leaves behind. */
export interface RoomQuest {
  roomId: string;
  tileId?: string;
  entityType?: string;
  entityField?: "open" | "lit";
  enemyId?: string;
}

export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  hidden: boolean;
  trigger: AchievementTrigger;
  itemId?: string;
  counter?: string;
  count?: number;
  maxDeaths?: number;
  maxSeconds?: number;
  roomProgress?: RoomQuest;
  wardenLine: string;
  emotion: WardenEmotion;
}

export type WardenEmotion =
  | "smug" | "gleeful" | "annoyed" | "bored" | "shocked" | "proud";

export interface TauntDef {
  id: string;
  trigger: TauntTrigger;
  lines: string[];
  cooldownMs: number;
  chance: number;
  emotion?: WardenEmotion; // portrait face shown with the banner (default smug)
  roomId?: string; // filter for room_enter
  itemId?: string; // filter for craft_item
  /** death / first_death filter: what killed the player — a tile id or that
   *  tile's element (fire, lava, spikes...), "spark" (live charge), "drown",
   *  "fall", "warden", or an enemy id. A matching line plays INSTEAD of the generic
   *  death pool. */
  cause?: string;
  /** death filter: only on exactly the Nth death since entering this room
   *  (e.g. 3 = "third time here"). Also replaces the generic pool. */
  roomDeaths?: number;
  /** Deleted from the Writers Studio. A tombstone rather than a splice:
   *  both the bundled-defaults merge and the writer publish scope treat an
   *  ABSENT taunt as "keep the existing one", so removal has to be stated.
   *  Never fires; the studio lists it under "Removed" with a restore. */
  removed?: boolean;
}

// ---- Rooms ----

export type EntityType =
  | "spawn" | "checkpoint" | "pickup" | "note" | "door" | "trapdoor"
  | "locker" | "enemy" | "npc" | "exit" | "hint"
  | "brazier" | "fusebox" | "source" | "converter" | "capacitor";

/** The cast's procedural body styles (dialog portraits reuse them too). */
export type NpcAvatar = "blocky" | "scribble" | "plush" | "trophy" | "windup";

export interface RoomEntity extends SpriteFields {
  type: EntityType;
  x: number; // tile coords
  y: number;
  /** Only spawn if EVERY listed npcId has been helped this run (any room).
   *  Lets later rooms show friendships the player's help created. */
  requiresHelped?: string[];
  /** Only spawn if NONE of the listed npcIds have been helped — the
   *  adaptive fallback (solo scene when a pair wasn't earned). */
  hiddenIfHelped?: string[];
  // pickup
  item?: string;
  count?: number;
  // note
  recipe?: string;
  text?: string;
  // door
  to?: string; // room id or "next"
  gate?: boolean;  // opens in place instead of teleporting
  fuseId?: string; // deprecated alias for openFuseId, still honored
  openFuseId?: string;  // gate opens when a fusebox with this fuseId trips
  closeFuseId?: string; // gate closes when a fusebox with this fuseId trips
  startOpen?: boolean;  // authored initial state, before any fuse trips this run
  // capacitor — turns on when ANY charge reaches it (no fuseId match needed),
  // stays on emitting its own charge into neighbors every tick, and turns
  // back off only when a fusebox with this fuseId trips (never, if unset).
  offFuseId?: string;
  // enemy
  enemy?: string;
  patrolMinX?: number;
  patrolMaxX?: number;
  // checkpoint
  /** Stable id for deep-linking straight to this checkpoint (?checkpoint=
   *  <id> in a share link) — optional, author it when you want one. */
  id?: string;
  /** Items the player spawns with whenever respawning from this checkpoint
   *  — replaces current inventory, same spirit as resetInventoryBetweenRooms
   *  (nothing carries over by default; this is what a checkpoint hands you
   *  back instead of nothing). */
  loadout?: { item: string; count: number }[];
  // source — E grabs one unit of sourceItem, up to sourceAmount total
  sourceItem?: string;
  /** Total units this source can ever give out. -1 (the SOURCED convention
   *  used elsewhere for fall-fed fluid) means infinite/never depletes. */
  sourceAmount?: number;
  // converter — E trades convertInputCount of convertInput for
  // convertOutputCount of convertOutput, whenever the player has enough
  // input on hand. Unlimited uses — self-limited by how much input the
  // player can bring, not a separate stock like a source.
  convertInput?: string;
  convertInputCount?: number;
  convertOutput?: string;
  convertOutputCount?: number;
  // brazier
  lit?: boolean; // default true; author false for a cold brazier the player must light
  // npc
  name?: string;
  color?: string;
  /** Stable cross-room identity ("marla", "toby"...). Helping this NPC
   *  anywhere sets a run-wide flag other rooms can react to. */
  npcId?: string;
  /** Procedural body/portrait style — the cast's signature looks. */
  avatar?: NpcAvatar;
  portrait?: string; // data-URI override for the dialog portrait
  // `sprite`/`spriteFrames` (from SpriteFields, above) override this NPC's
  // in-room body — separate from `portrait`, which is the dialog-box face.
  wants?: { item: string; count: number };
  /** Alternative to `wants` — quest is "give-able" once this room's progress
   *  condition is fully satisfied (see RoomQuest), instead of the player
   *  carrying an item. Mutually exclusive with `wants`. */
  roomQuest?: RoomQuest;
  rewardItems?: { item: string; count: number }[];
  rewardRecipes?: string[];
  dialogAsk?: string;
  dialogConfirm?: string; // shown with Give/Keep choice when the player has the item
  dialogDone?: string;
  dialogAfter?: string;
}

export interface RoomDef {
  id: string;
  name: string;
  width: number;
  height: number;
  background: string;
  tiles: string[]; // char rows, indexed into tiles.json by char
  entities: RoomEntity[];
  /** tracks.json id for this room's looping music. Unset -> falls back to
   *  game.audio.defaultTrackId, so old saves/rooms never crash on it. */
  track?: string;
  /** Boss mode: the Warden spawns and chases through walls. */
  wardenChase?: { speed: number; delayMs: number };
}

export interface CampaignDef {
  rooms: string[];
  /** Demo slice (Steam demo app; the browser build too when onWeb is on).
   *  Leaving the last demo room ends the demo on a wishlist card instead of
   *  loading the next room. Optional: stale campaign files predate it. */
  demo?: {
    rooms: string[];
    /** Play playpen.pages.dev as the demo slice (Steam demo is always demo). */
    onWeb: boolean;
    title: string;
    subtitle: string;
  };
}

/**
 * PARALLAX LAYERS (content/layers.json) — purely cosmetic depth planes drawn
 * behind (and optionally in front of) the world. NOTHING in the simulation
 * reads any of this: no collision, no element interaction, no entity. That's
 * deliberate and load-bearing — layers must never be able to affect a run, so
 * replays of the same inputs stay identical whatever art is published.
 *
 * `sprite` is a horizontally tileable strip (Sonic-style), drawn repeatedly to
 * cover the view rather than one giant painted backdrop — that keeps published
 * bundle size sane (every player downloads this on boot) and works in any room
 * width. Layers live in named SETS that rooms bind to, so a handful of sets
 * dress all 11 rooms and a tone change propagates everywhere at once.
 */
/** A parallax strip is a SpriteFields host like any other art (2026-10-01):
 *  `sprite` for a still, or `spriteFrames` + `spriteFps`/`spriteDurations` for
 *  an animated strip (water, flicker, drifting smoke) that loops like a tile.
 *  No art at all = this layer draws nothing. */
export interface ParallaxLayer extends SpriteFields {
  id: string;
  name?: string;
  /** "behind" (default) draws under the world; "front" draws over the player. */
  plane?: "behind" | "front";
  /** UI-only tag recording which depth preset seeded this layer's numbers. */
  depth?: "far" | "mid" | "near";
  /** Fraction of camera movement this layer tracks. 0 = pinned to the screen
   *  (infinitely far away), 1 = moves exactly with the world (in-plane). */
  scrollX?: number;
  scrollY?: number;
  /** Ambient self-motion in px/sec — what sells depth in our tighter rooms,
   *  where the camera barely travels and pure parallax would be invisible. */
  driftX?: number;
  driftY?: number;
  opacity?: number;
  /** Vertical anchor in px. With scrollY 0 this is an offset from the view's
   *  top edge; with scrollY 1 it's a fixed world position. */
  offsetY?: number;
  /** Repeat the strip to fill. X defaults on (that's the point of a strip);
   *  Y defaults off so a sky/horizon strip doesn't stack down the screen. */
  wrapX?: boolean;
  wrapY?: boolean;
  /** Front-plane readability guard: softly fades this layer out around the
   *  player so foreground art can never hide them, a hazard, or a prompt. */
  fadeNearPlayer?: boolean;
  props?: LayerProp[];
}

/** A one-off decorative sprite placed in a layer. Positioned in ROOM world
 *  coordinates (so it can be lined up against real level geometry) and then
 *  moved by its layer's parallax like everything else on that plane. Its art
 *  is SpriteFields, so a prop can be a still or a looping animation. */
export interface LayerProp extends SpriteFields {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  flip?: boolean;
  opacity?: number;
  /** The prop's OWN ambient motion, px/sec (Casey's ask, 2026-09-30) — the
   *  layer's drift deliberately never applies to props. A drifting prop wraps
   *  around the view (exits one edge, re-enters the other) instead of sailing
   *  off forever, so its placed position sets where it is in that cycle rather
   *  than a fixed spot. Unset/0 = a static landmark, as before. */
  driftX?: number;
  driftY?: number;
}

export interface LayerSet {
  id: string;
  name: string;
  layers: ParallaxLayer[];
}

/** Which set a room uses, plus per-layer-id tweaks on top of it. */
export interface RoomLayerBinding {
  setId?: string;
  overrides?: Record<string, Partial<ParallaxLayer>>;
}

/**
 * The whole of content/layers.json. Room bindings live HERE rather than on
 * each RoomDef on purpose: layers are artist-owned, and keeping them out of
 * rooms/*.json preserves the property that an artist publish structurally
 * cannot touch a room file (see functions/api/_artscope.js).
 */
export interface LayersFile {
  defaultSetId?: string;
  sets: Record<string, LayerSet>;
  rooms: Record<string, RoomLayerBinding>;
}

/** A looping music track. `dataUrl` is the actual audio (uploaded MP3, as a
 *  base64 data: URI) — kept separate from `id`/`name` specifically so the
 *  clip behind a track can be swapped later (re-upload onto the same id)
 *  without re-pointing every room that references it. */
export interface TrackDef {
  id: string;
  name: string;
  dataUrl: string;
}

// Bundle of everything loaded
export interface Content {
  game: GameConfig;
  elements: ElementDef[];
  rules: RuleDef[];
  behaviors: BehaviorDef[];
  entityTypes: EntityTypeDef[];
  achievements: AchievementDef[];
  tiles: TileDef[];
  items: ItemDef[];
  recipes: RecipeDef[];
  enemies: EnemyDef[];
  taunts: TauntDef[];
  tracks: TrackDef[];
  campaign: CampaignDef;
  rooms: Record<string, RoomDef>;
  layers: LayersFile;
  script: ScriptDoc;
  vfx: VfxFile;
}

// ---- Master Script (content/script.json) ----

/** The Writers Studio's own file: never read by the game. Writer-owned
 *  (functions/api/_writerscope.js takes it wholesale from a writer publish),
 *  merged per nested key like game.json. */
export interface ScriptDoc {
  /** Writer's notes — continuity, ideas, questions for Sean — keyed by what
   *  they're about: a scene by its bare room id (the original shape),
   *  a resident by `npc:<npcId>`, the Warden by `warden`. Studio-only;
   *  nothing in the game shows them. */
  notes: Record<string, string>;
  /** Notes the writer is tracking as to-dos, same keys as `notes`. Absent =
   *  just a note. */
  reminders: Record<string, "open" | "done">;
  /** What lines call a resident when they don't use the full label
   *  ("Marla" for XxMARLAxX), by npcId — so the next rename finds it. */
  aliases?: Record<string, string>;
  /** The last text written in the Master Script for each story event, by the
   *  event's stable key (see src/studio/script.ts). Only consulted when the
   *  event no longer exists — that's how a line Sean's change left without a
   *  moment shows up under "Lines without a place" instead of vanishing. */
  lines: Record<string, ScriptLine>;
}

export interface ScriptLine {
  text: string;
  /** Human label for the tray: "XxMARLAxX · FIRST TALK · The Blanket Fort". */
  label: string;
  roomId?: string;
  npcId?: string;
}
