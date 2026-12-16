// In-game bug/feedback report UI — a DOM overlay (not canvas) so mobile
// keyboards work naturally when typing a description. Submits to the
// Cloudflare Pages Function at /api/report; if that's unreachable
// (Electron, local dev without functions) the report queues in
// localStorage instead of being lost.
import type { Game } from "./game";
import { recorder } from "./recorder";
import { PLATFORM } from "../platform";
import type { Input } from "../engine/input";

export const APP_VERSION = "0.3.0";

/** How this report was correlated to a session — defaults to the live
 *  recorder (a real playsession in progress). The sessions editor tab opens
 *  ReportUI against a REPLAY game with an explicit override instead, tagging
 *  the report source:"review" and pointing it at the playback moment. */
export interface ReportCorrelation {
  sessionId: string | null;
  sessionStep: number | null;
  source: "player" | "review";
}

const TYPES = [
  { id: "bug", label: "Bug" },
  { id: "stuck", label: "I'm stuck" },
  { id: "feedback", label: "Feedback" },
  { id: "idea", label: "Feature idea" },
];

let styleInjected = false;
const CSS = `
.pp-report { position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
  background:rgba(8,6,14,0.82); font:13px "Segoe UI", system-ui, sans-serif; z-index:1000; }
.pp-report-panel { width:min(92vw, 420px); max-height:90vh; overflow:auto; background:#1c1828;
  border:1px solid #3a3550; border-radius:10px; padding:18px; color:#e8e2f4; }
.pp-report-panel h2 { margin:0 0 10px; font-size:15px; color:#ffd166; }
.pp-report-types { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px; }
.pp-report-types button { flex:1; min-width:70px; padding:7px 4px; border-radius:6px; border:1px solid #3a3550;
  background:#241f36; color:#cfc8e6; font-size:12px; cursor:pointer; }
.pp-report-types button.pp-active { background:#3d3556; border-color:#ffd166; color:#fff; }
.pp-report-panel textarea { width:100%; box-sizing:border-box; min-height:90px; background:#100e1a;
  color:#e8e2f4; border:1px solid #3a3550; border-radius:6px; padding:8px; font:12px monospace; resize:vertical; }
.pp-report-hint { color:#8f87ad; font-size:11px; margin:8px 0; }
.pp-report-actions { display:flex; gap:8px; margin-top:12px; justify-content:flex-end; }
.pp-report-actions button { padding:8px 16px; border-radius:6px; border:1px solid #3a3550; cursor:pointer; font-size:12px; }
.pp-report-cancel { background:#241f36; color:#cfc8e6; }
.pp-report-submit { background:#2c5140; color:#9be8b0; border-color:#3e7a5c; }
.pp-report-submit:disabled { opacity:0.5; cursor:default; }
.pp-report-status { margin-top:8px; font-size:11px; color:#9be8b0; min-height:14px; }
.pp-report .pp-pad-focus { outline:2px solid #ffd166; outline-offset:2px; }
.pp-report-padhint { color:#8f87ad; font-size:11px; margin-top:8px; display:none; }
`;

export class ReportUI {
  private root: HTMLDivElement;
  private selectedType = "bug";
  private textarea!: HTMLTextAreaElement;
  private statusEl!: HTMLDivElement;
  private submitBtn!: HTMLButtonElement;
  private typeBtns: HTMLButtonElement[] = [];
  private cancelBtn!: HTMLButtonElement;
  private padHint!: HTMLDivElement;
  /** Controller focus: [row, col] over typeBtns / textarea / [cancel, submit]. */
  private padRow = 0;
  private padCol = 0;
  private padActive = false;

  constructor(
    private game: Game,
    private onClose: () => void,
    /** Mutable so a cached instance (e.g. the sessions-review "file a report
     *  here" button) can update the moment it points at between opens. */
    public correlate?: ReportCorrelation
  ) {
    if (!styleInjected) {
      const style = document.createElement("style");
      style.textContent = CSS;
      document.head.append(style);
      styleInjected = true;
    }
    this.root = document.createElement("div");
    this.root.className = "pp-report";
    this.root.style.display = "none";
    this.root.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") this.close();
    });
    document.body.append(this.root);
    this.build();
  }

  private build(): void {
    const panel = document.createElement("div");
    panel.className = "pp-report-panel";
    const h = document.createElement("h2");
    h.textContent = "Report something to Sean";
    panel.append(h);

    const types = document.createElement("div");
    types.className = "pp-report-types";
    for (const t of TYPES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = t.label;
      if (t.id === this.selectedType) btn.classList.add("pp-active");
      btn.onclick = () => {
        this.selectedType = t.id;
        [...types.children].forEach((c) => c.classList.remove("pp-active"));
        btn.classList.add("pp-active");
      };
      types.append(btn);
      this.typeBtns.push(btn);
    }
    panel.append(types);

    this.textarea = document.createElement("textarea");
    this.textarea.placeholder = "What happened? What were you trying to do?";
    panel.append(this.textarea);

    const hint = document.createElement("div");
    hint.className = "pp-report-hint";
    hint.textContent = "A screenshot and your current room/inventory are attached automatically.";
    panel.append(hint);

    this.statusEl = document.createElement("div");
    this.statusEl.className = "pp-report-status";
    panel.append(this.statusEl);

    const actions = document.createElement("div");
    actions.className = "pp-report-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "pp-report-cancel";
    cancel.textContent = "Cancel";
    cancel.onclick = () => this.close();
    this.submitBtn = document.createElement("button");
    this.submitBtn.type = "button";
    this.submitBtn.className = "pp-report-submit";
    this.submitBtn.textContent = "Send report";
    this.submitBtn.onclick = () => this.submit();
    actions.append(cancel, this.submitBtn);
    this.cancelBtn = cancel;
    panel.append(actions);

    this.padHint = document.createElement("div");
    this.padHint.className = "pp-report-padhint";
    this.padHint.textContent = "Controller: d-pad — move · A — select · B — close. Typing is optional.";
    panel.append(this.padHint);

    this.root.append(panel);
  }

  open(): void {
    this.textarea.value = "";
    this.statusEl.textContent = "";
    this.root.style.display = "flex";
    // A pad player can't type: start them on Send (an empty description is
    // fine — the screenshot and room state still go). Keyboard/touch keep
    // the textarea focus they always had.
    this.padActive = this.game.input.scheme === "gamepad";
    this.padHint.style.display = this.padActive ? "block" : "none";
    if (this.padActive) {
      this.padRow = 2;
      this.padCol = 1;
      this.showPadFocus();
    } else {
      this.clearPadFocus();
      setTimeout(() => this.textarea.focus(), 50);
    }
  }

  close(): void {
    this.root.style.display = "none";
    this.clearPadFocus();
    // Never leave focus inside the hidden form: its keydown handler stops
    // propagation, which would swallow the game's keyboard input.
    if (document.activeElement instanceof HTMLElement && this.root.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    this.onClose();
  }

  private get isOpen(): boolean {
    return this.root.style.display !== "none";
  }

  private padTarget(): HTMLElement {
    if (this.padRow === 0) return this.typeBtns[Math.min(this.padCol, this.typeBtns.length - 1)];
    if (this.padRow === 1) return this.textarea;
    return this.padCol === 0 ? this.cancelBtn : this.submitBtn;
  }

  private clearPadFocus(): void {
    this.root.querySelectorAll(".pp-pad-focus").forEach((el) => el.classList.remove("pp-pad-focus"));
  }

  private showPadFocus(): void {
    this.clearPadFocus();
    const el = this.padTarget();
    el.classList.add("pp-pad-focus");
    el.focus({ preventScroll: false });
  }

  /** Called every game step while the report overlay is open (the pad is
   *  polled, never a DOM event): d-pad/stick moves focus, A presses the
   *  focused control, B closes. Does nothing for keyboard/mouse players. */
  padNav(input: Input): void {
    if (!this.isOpen) return;
    const any = input.justPressed("GpUp", "GpDown", "GpLeft", "GpRight", "GpJump", "GpBack", "GpPause");
    if (!any) return;
    if (!this.padActive) {
      // First pad press after opening with keys/mouse: take over focus.
      this.padActive = true;
      this.padHint.style.display = "block";
      this.padHint.textContent = `Controller: d-pad — move · ${input.pad("south")} — select · ${input.pad("east")} — close. Typing is optional.`;
      this.padRow = 2;
      this.padCol = 1;
      this.textarea.blur();
      this.showPadFocus();
      if (!input.justPressed("GpBack", "GpPause")) return;
    }
    if (input.justPressed("GpBack", "GpPause")) {
      this.close();
      return;
    }
    if (input.justPressed("GpUp")) this.padRow = Math.max(0, this.padRow - 1);
    if (input.justPressed("GpDown")) this.padRow = Math.min(2, this.padRow + 1);
    const cols = this.padRow === 0 ? this.typeBtns.length : this.padRow === 1 ? 1 : 2;
    if (input.justPressed("GpLeft")) this.padCol = Math.max(0, this.padCol - 1);
    if (input.justPressed("GpRight")) this.padCol = Math.min(cols - 1, this.padCol + 1);
    this.padCol = Math.min(this.padCol, cols - 1);
    if (input.justPressed("GpJump")) {
      const el = this.padTarget();
      if (el instanceof HTMLButtonElement) {
        if (!el.disabled) el.click();
      } else {
        el.focus(); // the textarea: an on-screen keyboard can pop here (Steam Deck)
      }
    }
    if (this.isOpen) this.showPadFocus();
  }

  private async submit(): Promise<void> {
    const message = this.textarea.value.trim();
    this.submitBtn.disabled = true;
    this.statusEl.textContent = "Sending...";
    const g = this.game;
    try {
      const canvas = document.getElementById("game") as HTMLCanvasElement;
      const correlate = this.correlate ?? {
        sessionId: recorder.sessionId,
        sessionStep: recorder.currentStep(),
        source: "player" as const,
      };
      const payload = {
        type: this.selectedType,
        message,
        room: g.currentRoomId || null,
        position: g.player ? { x: Math.round(g.player.x), y: Math.round(g.player.y) } : null,
        health: g.state?.health ?? null,
        inventory: g.state ? Object.fromEntries(g.state.inventory) : null,
        recipes: g.state ? [...g.state.knownRecipes] : null,
        achievements: g.state ? [...g.state.earned] : null,
        stats: g.state?.stats ?? null,
        scheme: g.input.scheme,
        appVersion: APP_VERSION,
        platform: PLATFORM,
        viewport: { w: window.innerWidth, h: window.innerHeight },
        screenshot: downscale(canvas, 480),
        sessionId: correlate.sessionId,
        sessionStep: correlate.sessionStep,
        source: correlate.source,
      };
      const res = await fetch("/api/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("bad response");
      this.statusEl.textContent = "Sent. Thank you!";
      setTimeout(() => this.close(), 900);
    } catch {
      // Offline / Electron / no functions locally — don't lose the report.
      try {
        const key = "playpen.pendingReports";
        const queue = JSON.parse(localStorage.getItem(key) ?? "[]");
        queue.push({ type: this.selectedType, message, room: g.currentRoomId, at: new Date().toISOString() });
        localStorage.setItem(key, JSON.stringify(queue));
      } catch {
        // localStorage unavailable — nothing more we can do here.
      }
      this.statusEl.textContent = "Couldn't reach the server — saved locally instead.";
      setTimeout(() => this.close(), 1400);
    } finally {
      this.submitBtn.disabled = false;
    }
  }
}

function downscale(canvas: HTMLCanvasElement, maxW: number): string {
  const scale = Math.min(1, maxW / canvas.width);
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext("2d")!;
  ctx.drawImage(canvas, 0, 0, w, h);
  return tmp.toDataURL("image/jpeg", 0.7);
}
