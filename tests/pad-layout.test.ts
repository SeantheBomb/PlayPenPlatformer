// Sean's pad standard for every game (2026-12-16 smoke test): bottom face =
// confirm/jump, right face = back, left face = use, Start = pause; prompts
// show PlayStation glyphs on a PlayStation pad, Xbox glyphs otherwise.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Input, padStyleOf } from "../src/engine/input";

let pad: { id: string; connected: boolean; axes: number[]; buttons: { pressed: boolean }[] };
const press = (...idx: number[]) => { pad.buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: idx.includes(i) })); };

beforeEach(() => {
  pad = { id: "", connected: true, axes: [0, 0], buttons: [] };
  const noop = () => {};
  vi.stubGlobal("window", { addEventListener: noop });
  vi.stubGlobal("navigator", { getGamepads: () => [pad] });
});
afterEach(() => vi.unstubAllGlobals());

function frame(input: Input, ...idx: number[]) {
  input.endFrame();
  press(...idx);
  input.pollGamepads();
}

describe("pad layout", () => {
  it("left face uses, right face interacts in play and goes back in menus, bottom confirms", () => {
    const input = new Input({ addEventListener: () => {} } as unknown as Window);
    frame(input, 2);
    expect(input.usePressed).toBe(true);
    expect(input.interactPressed).toBe(false);
    expect(input.backPressed).toBe(false);
    expect(input.confirmPressed).toBe(false);
    frame(input);
    frame(input, 1);
    expect(input.interactPressed).toBe(true);
    expect(input.backPressed).toBe(true);
    expect(input.usePressed).toBe(false);
    expect(input.confirmPressed).toBe(false);
    frame(input);
    frame(input, 0);
    expect(input.confirmPressed).toBe(true);
    expect(input.jumpPressed).toBe(true);
    frame(input);
    frame(input, 9);
    expect(input.pausePressed).toBe(true);
  });

  it("detects PlayStation pads from the Gamepad id; anything else is Xbox", () => {
    expect(padStyleOf("Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)")).toBe("playstation");
    expect(padStyleOf("054c-0ce6-DualSense Wireless Controller")).toBe("playstation");
    expect(padStyleOf("Xbox 360 Controller (XInput STANDARD GAMEPAD)")).toBe("xbox");
    expect(padStyleOf("Generic USB Joystick")).toBe("xbox");
  });

  it("prompts follow the connected pad", () => {
    const input = new Input({ addEventListener: () => {} } as unknown as Window);
    pad.id = "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)";
    frame(input, 2);
    expect(input.label("use")).toBe("□");
    expect(input.label("interact")).toBe("○");
    expect(input.pad("south")).toBe("✕");
    pad.id = "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)";
    frame(input);
    expect(input.label("use")).toBe("X");
    expect(input.label("interact")).toBe("B");
    expect(input.pad("start")).toBe("START");
  });
});
