// The music symbols that can be stamped on a score. Glyphs are in Bravura, by their SMuFL code points
// (https://w3c.github.io/smufl/latest/). dy moves a glyph to sit centred on the tap, in ems.
export interface Stamp { id: string; label: string; glyph?: string; dy?: number; word?: string; cover?: true }

const g = (id: string, label: string, code: number, dy = 0): Stamp => ({ id, label, glyph: String.fromCodePoint(code), dy });
const w = (id: string, word: string): Stamp => ({ id, label: word, word });

export const STAMPS: { title: string; stamps: Stamp[] }[] = [
  { title: "Form", stamps: [g("repeat-start", "Repeat from here", 0xe040, 0.5), g("repeat-end", "Repeat to here", 0xe041, 0.5), g("segno", "Segno", 0xe047, 0.37), g("coda", "Coda", 0xe048, 0.37), g("caesura", "Stop (caesura)", 0xe4d1, 0.2)] },
  { title: "Who plays", stamps: [w("solo", "Solo"), w("tutti", "Tutti"), w("tacet", "Tacet"), w("cut", "Cut"), w("watch", "Watch!")] },
  { title: "Dynamics", stamps: [g("pp", "Very soft", 0xe52b, 0.1), g("p", "Soft", 0xe520, 0.1), g("mp", "Medium soft", 0xe52c, 0.1), g("mf", "Medium loud", 0xe52d, 0.1), g("f", "Loud", 0xe522, 0.1), g("ff", "Very loud", 0xe52f, 0.1), g("accent", "Accent", 0xe4a0, 0.12)] },
  { title: "Phrasing", stamps: [g("breath", "Breath", 0xe4ce, 0.1), g("fermata", "Hold (fermata)", 0xe4c0, 0.15), g("trill", "Trill", 0xe566, 0.2), g("down-bow", "Down bow", 0xe610, 0.15), g("up-bow", "Up bow", 0xe612, 0.25)] },
  { title: "Change a note", stamps: [{ id: "cover", label: "White patch", cover: true }, g("note-black", "Solid notehead", 0xe0a4), g("note-half", "Open notehead", 0xe0a3), g("sharp", "Sharp", 0xe262), g("flat", "Flat", 0xe260, 0.1), g("natural", "Natural", 0xe261)] },
];
export const STAMP = new Map(STAMPS.flatMap((s) => s.stamps).map((s) => [s.id, s]));
