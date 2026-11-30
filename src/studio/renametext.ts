// How a name is found and swapped inside a line of prose. Exact names only —
// whole words, as written or in ALL CAPS ("MARLA LET ME…") — so "Recess" the
// level never touches "recess" the word. A leading "The" belongs to the name
// but comes and goes in prose ("the Bunk Room", "Bunk Room's mine"), so it's
// handled separately from the rest.

export const tidyEnds = (s: string) => s.replace(/\s+/g, " ").trim();

const splitThe = (n: string): [boolean, string] => {
  const m = /^the\s+(.+)$/i.exec(n);
  return m ? [true, m[1]] : [false, n];
};
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One function that applies every [from, to] pair in a single pass (longest
 *  name first), so a new name containing the old one is never swapped twice. */
export function nameSwapper(pairs: [string, string][]): (text: string) => string {
  const forms = new Map<string, { the: boolean; toThe: boolean; toBare: string; to: string; caps: boolean }>();
  for (const [from, to] of pairs) {
    if (!from) continue;
    const [the, bare] = splitThe(from);
    const [toThe, toBare] = splitThe(to);
    forms.set(bare, { the, toThe, toBare, to, caps: false });
    const up = bare.toUpperCase();
    if (!forms.has(up)) forms.set(up, { the, toThe, toBare, to, caps: true });
  }
  if (!forms.size) return (t) => t;
  const alt = [...forms.keys()].sort((a, b) => b.length - a.length).map(esc).join("|");
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])((?:the|The|THE)\\s+)?(${alt})(?![\\p{L}\\p{N}_])`, "gu");
  return (text) => text.replace(re, (_m, article: string | undefined, found: string) => {
    const f = forms.get(found)!;
    const cased = (s: string) => (f.caps ? s.toUpperCase() : s);
    if (article) {
      // "the Bunk Room" → "Recess": the article was part of the old label.
      return f.the && !f.toThe ? cased(f.toBare) : article + cased(f.toBare);
    }
    return cased(!f.the && f.toThe ? f.to : f.toBare);
  });
}
