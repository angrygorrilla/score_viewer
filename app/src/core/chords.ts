// Chord symbols as people type them, and the chord files made by the chord tools.
import type { Content } from "./marks";

// Tidies what was typed: "bbmin7/db" -> "B♭m7/D♭". Returns null if it isn't a chord.
export function parseChord(typed: string): string | null {
  const t = typed.trim().replace(/♯/g, "#").replace(/♭/g, "b").replace(/\s+/g, "");
  if (/^n\.?c\.?$/i.test(t)) return "N.C.";
  const m = /^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g])([#b]?))?$/.exec(t);
  if (!m) return null;
  const q = quality(m[3]);
  if (q === null) return null;
  const note = (l: string, a: string) => l.toUpperCase() + a.replace("#", "♯").replace("b", "♭");
  return note(m[1], m[2]) + q + (m[4] ? "/" + note(m[4], m[5]) : "");
}

function quality(q: string): string | null {
  const s = q.replace(/^(minor|min|mi|-)(?!aj)/i, "m").replace(/^(major|maj|ma)(?=\d)/i, "maj").replace(/^(major|maj|M)$/, "")
    .replace(/^M(?=\d)/, "maj").replace(/^Δ7?$/, "maj7").replace(/^(°|o)(?=7?$)/, "dim").replace(/^\+(?=7?$)/, "aug")
    .replace(/^ø7?$/, "m7b5");
  if (!/^(m|maj|dim|aug|sus)?(maj)?(2|4|5|6|7|9|11|13|69|6\/9)?(sus[24]?)?((add|no)?[#b+-]?(2|3|4|5|6|9|11|13))*(\((add|no)?[#b]?\d+\))*$/.test(s)) return null;
  return s.replace(/#/g, "♯").replace(/b(?=\d)/g, "♭");
}

// One chord from a file by the chord tools: page from 1, x and y the top left of the symbol as fractions of the
// page's width and height
export interface ToolChord { page: number; x: number; y: number; h?: number; chord: string; tune?: string | number; source?: string }

export function readChordFile(json: unknown): ToolChord[] {
  if (!Array.isArray(json)) throw new Error("This isn't a chord file: it should hold a list of chords.");
  const ok = json.filter((c): c is ToolChord => c && typeof c.chord === "string" &&
    [c.page, c.x, c.y].every((n) => typeof n === "number" && Number.isFinite(n)) && c.page >= 1);
  if (json.length && !ok.length) throw new Error("This isn't a chord file: no entry has a chord, a page, x and y.");
  return ok;
}

export const CHORD_COLOR = "#1F4E9E";

// heightOverWidth is the shape of the page the chord is on
export function toolChordContent(c: ToolChord, heightOverWidth: number): Content {
  const size = Math.min(0.03, Math.max(0.016, (c.h ?? 0.017) * heightOverWidth));
  return { type: "chord", x: c.x, y: c.y * heightOverWidth, size, color: CHORD_COLOR, text: parseChord(c.chord) ?? c.chord };
}

// The chord tools name their files after the PDF. "The Cobbler - chords.json" and "The Cobbler.json" both match
// "The Cobbler.pdf".
export const nameKey = (file: string) =>
  file.replace(/^.*[\\/]/, "").replace(/\.(pdf|json)$/i, "").replace(/ - chords$/i, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
