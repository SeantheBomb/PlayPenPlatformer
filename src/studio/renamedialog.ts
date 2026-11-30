// The rename window, shared by every page that shows a character or level
// name: the new label, what lines call them for short, and every line that
// will change — live, before anything happens. The rename itself is one
// undoable change (see WriterContext.change).
import { el } from "../editor/forms";
import { applyRename, currentName, fileData, nicknameOf, planRename, type RenameTarget } from "./rename";
import { tidyEnds } from "./renametext";
import type { WriterContext } from "./writers";

export function openRename(ctx: WriterContext, target: RenameTarget): void {
  ctx.flush();
  const content = ctx.store.content;
  const from = currentName(content, target);
  const nick = target.kind === "npc" ? nicknameOf(content, target.id) : null;
  const name = el("input", { type: "text", value: from, maxlength: 60, "aria-label": "New name" }) as HTMLInputElement;
  const short = nick ? el("input", { type: "text", value: nick.name, maxlength: 60, "aria-label": "Short name" }) as HTMLInputElement : null;
  // Until the short name is touched it follows the new name.
  let shortTouched = false;
  const list = el("div", { className: "rn-list" });
  const go = el("button", { className: "st-btn st-primary" }, "Rename") as HTMLButtonElement;
  const nickArg = () => (nick && short ? { from: nick.name, to: short.value } : null);

  const refresh = () => {
    const p = planRename(content, target, name.value, nickArg());
    go.disabled = !p.files.length;
    const summary = !tidyEnds(name.value) ? "A name can't be blank."
      : !p.files.length ? "Nothing changes yet."
      : p.lines.length ? `${p.lines.length} line${p.lines.length === 1 ? "" : "s"} mention${p.lines.length === 1 ? "s" : ""} the old name and will change too:`
      : "No lines mention the old name — just the label changes.";
    list.replaceChildren(
      el("div", { className: "st-hint" }, summary),
      ...p.lines.map((l) => el("div", { className: "rn-row" },
        el("div", { className: "st-dim" }, l.where),
        el("div", { className: "rn-before" }, l.before),
        el("div", {}, l.after))));
  };
  name.addEventListener("input", () => {
    if (short && !shortTouched) short.value = tidyEnds(name.value) && tidyEnds(name.value) !== from ? tidyEnds(name.value) : nick!.name;
    refresh();
  });
  short?.addEventListener("input", () => { shortTouched = true; refresh(); });

  const close = () => veil.remove();
  go.onclick = () => {
    close();
    const p = planRename(content, target, name.value, nickArg());
    const files = Object.fromEntries(p.files.map((f) => [f, fileData(content, f)]));
    ctx.change(`Renamed ${from} to ${p.to}${p.lines.length ? ` · ${p.lines.length} line${p.lines.length === 1 ? "" : "s"} updated` : ""}`,
      files, () => { applyRename(content, target, name.value, nickArg()); });
  };
  const what = target.kind === "room" ? "level" : "character";
  const veil = el("div", { className: "pp-pixmodal", onclick: (e: Event) => { if (e.target === veil) close(); } },
    el("div", { className: "pp-pixpanel rn-panel wr-form", role: "dialog", "aria-label": `Rename ${from}` },
      el("b", { style: "font-size:16px;color:#ffd166" }, `Rename ${from}`),
      el("div", { className: "st-hint", style: "margin:4px 0 10px" },
        `Changes what this ${what} is called everywhere in the game. It stays the same ${what} underneath, so quests and scenes keep working.`),
      el("div", { className: "pp-questfieldlabel" }, "New name"), name,
      nick && short ? el("div", { style: "margin-top:10px" },
        el("div", { className: "pp-questfieldlabel" }, `Lines also say “${nick.name}” (${nick.uses}) — change that to`), short,
        el("div", { className: "pp-questfieldhint" }, `Put “${nick.name}” back to leave those lines alone.`)) : null,
      list,
      el("div", { className: "st-row", style: "margin:12px 0 0" }, go,
        el("button", { className: "st-btn st-quiet", onclick: close }, "Cancel"))));
  veil.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") close();
    if (e.key === "Enter" && !go.disabled) go.click();
  });
  document.body.append(veil);
  refresh();
  name.focus({ preventScroll: true });
  name.select();
}
