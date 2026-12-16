// Unified input: keyboard, gamepad (polled), and touch (virtual codes).
// The active control scheme is detected from whatever the player last used.

export type ControlScheme = "keyboard" | "gamepad" | "touch";

const STICK_DEADZONE = 0.35;

// Gamepad button indexes (standard mapping): A=0 B=1 X=2 Y=3 LB=4 RB=5
// Start=9, dpad U=12 D=13 L=14 R=15. Layout follows Sean's pad standard
// for every game (2026-12-16): bottom face = confirm/jump, right face =
// back / close a menu (nothing in play), left face = interact AND use,
// top face = craft, Start = pause; Back+Start is reserved for the playtest
// launcher. The left face is context-sensitive (GpAction — Game resolves
// it: interact when a prompt is showing, else use); the right trigger
// (GpUse) always uses, so an item is never out of reach beside a door.
const PAD_MAP: [code: string, test: (p: Gamepad) => boolean][] = [
  ["GpLeft", (p) => p.axes[0] < -STICK_DEADZONE || !!p.buttons[14]?.pressed],
  ["GpRight", (p) => p.axes[0] > STICK_DEADZONE || !!p.buttons[15]?.pressed],
  ["GpDown", (p) => p.axes[1] > 0.5 || !!p.buttons[13]?.pressed],
  ["GpUp", (p) => p.axes[1] < -0.5 || !!p.buttons[12]?.pressed],
  ["GpJump", (p) => !!p.buttons[0]?.pressed],      // A
  ["GpAction", (p) => !!p.buttons[2]?.pressed],    // X / Square: interact or use
  ["GpUse", (p) => !!p.buttons[7]?.pressed],       // RT / R2: always use
  ["GpBack", (p) => !!p.buttons[1]?.pressed],      // B / Circle: back / close
  ["GpCraft", (p) => !!p.buttons[3]?.pressed],     // Y
  ["GpCycle", (p) => !!p.buttons[4]?.pressed || !!p.buttons[5]?.pressed], // LB/RB
  ["GpPause", (p) => !!p.buttons[9]?.pressed],     // Start
];

export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private virtual = new Set<string>(); // touch + gamepad codes currently held
  lastInputAt = performance.now();
  scheme: ControlScheme = "keyboard";
  gamepadConnected = false;
  /** Which glyphs to show: PlayStation pads by their Gamepad id, else Xbox. */
  padStyle: PadStyle = "xbox";
  onSchemeChange?: (s: ControlScheme) => void;
  /** Session recording taps every state transition here: (code, down,
   *  trusted). `trusted` is false for synthetic KeyboardEvents (scripted
   *  playtests) — the recorder uses that to mark a session bot-driven. */
  onTransition?: (code: string, isDown: boolean, trusted: boolean) => void;
  /** Set on any input activity, consumed once per sim step by the game —
   *  the sim-clock-safe replacement for wall-clock idle detection. */
  private activity = false;
  /** While true, keyboard events are ignored entirely (not even preventDefault)
   *  — set while the editor owns the page, so typing Space/Tab/arrows into an
   *  editor field doesn't jump the player or get eaten by the game. */
  private paused = false;

  constructor(target: HTMLElement | Window = window) {
    target.addEventListener("keydown", (e) => {
      if (this.paused) return;
      const ev = e as KeyboardEvent;
      // Keep browser shortcuts working, but stop page scroll keys.
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " ", "Tab"].includes(ev.key)) {
        ev.preventDefault();
      }
      if (!this.down.has(ev.code)) {
        this.pressed.add(ev.code);
        this.onTransition?.(ev.code, true, ev.isTrusted);
      }
      this.down.add(ev.code);
      this.markActivity("keyboard");
    });
    target.addEventListener("keyup", (e) => {
      if (this.paused) return;
      const ev = e as KeyboardEvent;
      if (this.down.has(ev.code)) this.onTransition?.(ev.code, false, ev.isTrusted);
      this.down.delete(ev.code);
    });
    window.addEventListener("blur", () => {
      this.down.clear();
      this.virtual.clear();
    });
    window.addEventListener("gamepadconnected", () => {
      this.gamepadConnected = true;
      this.setScheme("gamepad");
    });
    window.addEventListener("gamepaddisconnected", () => {
      this.gamepadConnected = false;
      for (const c of [...this.virtual]) if (c.startsWith("Gp")) this.virtual.delete(c);
    });
  }

  private setScheme(s: ControlScheme): void {
    if (this.scheme !== s) {
      this.scheme = s;
      this.onSchemeChange?.(s);
    }
  }

  private markActivity(s: ControlScheme): void {
    this.lastInputAt = performance.now();
    this.activity = true;
    this.setScheme(s);
  }

  /** True if any input arrived since last consumed (game reads per sim step). */
  consumeActivity(): boolean {
    const a = this.activity;
    this.activity = false;
    return a;
  }

  /** Replay injection: reproduce a recorded transition exactly — virtual
   *  codes (Touch/Gp prefixes) through the virtual path, key codes through
   *  the keyboard path — bypassing the DOM (and the paused gate) entirely. */
  inject(code: string, isDown: boolean): void {
    if (code.startsWith("Touch") || code.startsWith("Gp")) {
      this.setVirtual(code, isDown);
      return;
    }
    if (isDown) {
      if (!this.down.has(code)) this.pressed.add(code);
      this.down.add(code);
      this.markActivity("keyboard");
    } else {
      this.down.delete(code);
    }
  }

  /** Stop (or resume) reacting to keyboard input — used while the editor
   *  owns the page. Clears held-key state so nothing "sticks" on resume. */
  get isPaused(): boolean {
    return this.paused;
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (p) {
      this.down.clear();
      this.pressed.clear();
      this.virtual.clear();
    }
  }

  /** Touch buttons (and tests) push virtual codes through here. */
  setVirtual(code: string, isDown: boolean, trusted = true): void {
    if (isDown) {
      if (!this.virtual.has(code)) {
        this.pressed.add(code);
        this.onTransition?.(code, true, trusted);
      }
      this.virtual.add(code);
      this.markActivity(code.startsWith("Gp") ? "gamepad" : "touch");
    } else {
      if (this.virtual.has(code)) this.onTransition?.(code, false, trusted);
      this.virtual.delete(code);
    }
  }

  /** Poll connected gamepads once per frame (call before reading input). */
  pollGamepads(): void {
    const pads = navigator.getGamepads?.() ?? [];
    let pad: Gamepad | null = null;
    for (const p of pads) {
      if (p && p.connected) { pad = p; break; }
    }
    if (!pad) return;
    // gamepadconnected can fire before this listener exists (or not at all
    // in some shells); a pad visible to the poll is connected either way.
    this.gamepadConnected = true;
    this.padStyle = padStyleOf(pad.id);
    for (const [code, test] of PAD_MAP) {
      const isDown = test(pad);
      const was = this.virtual.has(code);
      if (isDown && !was) {
        this.pressed.add(code);
        this.virtual.add(code);
        this.onTransition?.(code, true, true);
        this.markActivity("gamepad");
      } else if (!isDown && was) {
        this.virtual.delete(code);
        this.onTransition?.(code, false, true);
      }
    }
  }

  isDown(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c) || this.virtual.has(c));
  }

  /** Everything currently held (replay viewer's live input readout). */
  heldCodes(): string[] {
    return [...this.down, ...this.virtual];
  }

  justPressed(...codes: string[]): boolean {
    return codes.some((c) => this.pressed.has(c));
  }

  /** Call once per frame after update. */
  endFrame(): void {
    this.pressed.clear();
  }

  // Semantic helpers
  get left() { return this.isDown("ArrowLeft", "KeyA", "GpLeft", "TouchLeft"); }
  get right() { return this.isDown("ArrowRight", "KeyD", "GpRight", "TouchRight"); }
  get downHeld() { return this.isDown("ArrowDown", "KeyS", "GpDown", "TouchDown"); }
  get jumpDown() { return this.isDown("Space", "KeyW", "ArrowUp", "GpJump", "TouchJump"); }
  get jumpPressed() { return this.justPressed("Space", "KeyW", "ArrowUp", "GpJump", "TouchJump"); }
  /** Keyboard/touch interact. The pad's GpAction is resolved by Game. */
  get interactPressed() { return this.justPressed("KeyE", "TouchInteract"); }
  get craftPressed() { return this.justPressed("Tab", "GpCraft", "TouchCraft"); }
  get usePressed() { return this.justPressed("KeyF", "GpUse", "TouchUse"); }
  get useHeld() { return this.isDown("KeyF", "GpUse", "GpAction", "TouchUse"); }
  /** The pad's context button (Square / X) went down this frame. */
  get padActionPressed() { return this.justPressed("GpAction"); }
  get cyclePressed() { return this.justPressed("KeyQ", "GpCycle"); }
  get pausePressed() { return this.justPressed("Escape", "GpPause", "TouchPause"); }
  get confirmPressed() {
    return this.justPressed("Enter", "Space", "KeyE", "GpJump", "TouchConfirm");
  }
  /** Pad "back" (right face) — menus and overlays only. */
  get backPressed() { return this.justPressed("GpBack"); }

  /** On-screen name of a pad button for the connected pad's family. */
  pad(button: PadButton): string { return PAD_GLYPHS[this.padStyle][button]; }
  // Craft-UI navigation (keyboard arrows or dpad/stick edges)
  get navLeft() { return this.justPressed("ArrowLeft", "KeyA", "GpLeft"); }
  get navRight() { return this.justPressed("ArrowRight", "KeyD", "GpRight"); }
  get navUp() { return this.justPressed("ArrowUp", "KeyW", "GpUp"); }
  get navDown() { return this.justPressed("ArrowDown", "KeyS", "GpDown"); }

  /** Scheme-appropriate label for a semantic action (for prompts/HUD/authored
   *  hint text — see {token} substitution in room.ts's "hint" entity draw). */
  label(action: "interact" | "use" | "craft" | "cycle" | "jump" | "start" | "move"): string {
    const kb: Record<string, string> = {
      interact: "E", use: "F", craft: "TAB", cycle: "Q", jump: "SPACE", start: "ENTER", move: "A / D",
    };
    const gp: Record<string, string> = {
      interact: this.pad("west"), use: this.pad("west"), craft: this.pad("north"), cycle: this.pad("bumpers"),
      jump: this.pad("south"), start: this.pad("start"), move: "STICK",
    };
    const touch: Record<string, string> = {
      interact: "E", use: "F", craft: "CRAFT", cycle: "Q", jump: "▲", start: "TAP", move: "◀ ▶",
    };
    if (this.scheme === "gamepad") return gp[action];
    if (this.scheme === "touch") return touch[action];
    return kb[action];
  }
}

export type PadStyle = "xbox" | "playstation";
export type PadButton = "south" | "east" | "west" | "north" | "bumpers" | "trigger" | "start";

const PAD_GLYPHS: Record<PadStyle, Record<PadButton, string>> = {
  xbox: { south: "A", east: "B", west: "X", north: "Y", bumpers: "LB/RB", trigger: "RT", start: "START" },
  playstation: { south: "✕", east: "○", west: "□", north: "△", bumpers: "L1/R1", trigger: "R2", start: "OPTIONS" },
};

/** Sony's USB vendor id is 054c; browsers put it (or the product name) in
 *  Gamepad.id. Anything unrecognised gets Xbox glyphs. */
export function padStyleOf(id: string): PadStyle {
  return /054c|playstation|dualshock|dualsense|sony/i.test(id) ? "playstation" : "xbox";
}
