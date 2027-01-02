import { describe, expect, it } from "vitest";
import { bounds, edit, erase, hits, isGone, joins, moved, newMark, receive, rubbed, setVisibility, toSend, type Content, type LocalMark, type Mark, type Visibility } from "./marks";
import { pagesAcross, spread, turn, type PageSettings } from "./pages";
import { turnFor } from "./keys";
import { heading, moveItem, newSet, pageRange, song, songs } from "./setlists";
import { nameKey, parseChord, readChordFile, toolChordContent } from "./chords";

const line = (x = 0.1, y = 0.1): Content => ({ type: "stroke", strokes: [[[x, y, 0.5], [x + 0.1, y, 0.5]]], size: 0.004, color: "#000" });
const mark = (visibility: Visibility = "unsorted", content = line()): LocalMark =>
  newMark({ score: "s", page: 0, edition: "e", author: "ann", device: "a", visibility, content });
const wire = (m: LocalMark): Mark => { const { dirty: _, ...rest } = m; return rest; };

describe("what leaves the device", () => {
  it("never includes a private or unsorted mark, whatever was done to it", () => {
    // every route of up to four steps from every starting point
    const steps: ((m: LocalMark) => LocalMark[])[] = [
      (m) => (m.deleted ? [m] : [edit(m, line(0.3), "a")]),
      (m) => [erase(m, "a")],
      (m) => setVisibility(m, "private", "a"),
      (m) => setVisibility(m, "unsorted", "a"),
      (m) => setVisibility(m, "shared", "b"),
    ];
    let checked = 0;
    const walk = (marks: LocalMark[], depth: number) => {
      for (const sent of toSend(marks)) {
        expect(sent.visibility).toBe("shared");
        expect("dirty" in sent).toBe(false);
      }
      const secret = new Set(marks.filter((m) => m.visibility !== "shared").map((m) => m.id));
      expect(toSend(marks).some((m) => secret.has(m.id))).toBe(false);
      checked++;
      if (depth) for (const s of steps) walk(marks.flatMap(s), depth - 1);
    };
    for (const v of ["unsorted", "private", "shared"] as const) walk([mark(v)], 4);
    expect(checked).toBe(3 * 781);
  });

  it("sends a mark once it is shared, and again after each change", () => {
    const [shared] = setVisibility(mark(), "shared", "a");
    expect(toSend([shared])).toHaveLength(1);
    const accepted = receive(shared, wire(shared));
    expect(toSend([accepted])).toHaveLength(0);
    expect(toSend([edit(accepted, line(0.4), "a")])).toHaveLength(1);
  });

  it("empties the group's copy when a mark is taken back, and keeps a private one", () => {
    const shared = receive(undefined, wire(mark("shared")));
    const [theirs, mine] = setVisibility(shared, "private", "a");
    expect(toSend([theirs, mine])).toEqual([expect.objectContaining({ id: shared.id, deleted: true, content: null })]);
    expect(mine).toMatchObject({ visibility: "private", content: shared.content, deleted: false });
    // the group's copy coming back round must not touch the private one
    expect(receive(theirs, wire(theirs)).id).not.toBe(mine.id);
  });
});

describe("merging", () => {
  it("gives the same answer whichever device's version arrives first", () => {
    const base = receive(undefined, wire(mark("shared")));
    const onTablet = edit(base, line(0.5), "tablet"), onPhone = edit(base, line(0.7), "phone");
    expect(receive(onTablet, wire(onPhone)).content).toEqual(receive(onPhone, wire(onTablet)).content);
  });

  it("doesn't bring back a deleted mark when an old version arrives late", () => {
    const base = receive(undefined, wire(mark("shared")));
    const gone = erase(base, "a");
    expect(receive(gone, wire(base)).deleted).toBe(true);
    expect(isGone(gone)).toBe(false); // kept, so it can go on saying so
    expect(isGone(erase(mark("private"), "a"))).toBe(true);
  });

  it("lets the leader's removal stand over later edits", () => {
    let m = receive(undefined, wire(mark("shared")));
    for (let i = 0; i < 5; i++) m = edit(m, line(0.2 + i / 20), "a");
    expect(receive(m, { ...wire(m), rev: 1, removed: true })).toMatchObject({ deleted: true, content: null, dirty: false });
  });
});

describe("shapes", () => {
  it("finds a stroke between its points, and not away from it", () => {
    expect(hits(line(), 0.15, 0.1, 0.005)).toBe(true);
    expect(hits(line(), 0.15, 0.13, 0.005)).toBe(false);
  });
  it("rubs out only the strokes touched", () => {
    const two: Content = { type: "stroke", size: 0.004, color: "#000", strokes: [[[0.1, 0.1, 1], [0.2, 0.1, 1]], [[0.1, 0.5, 1], [0.2, 0.5, 1]]] };
    expect(rubbed(two, 0.15, 0.1, 0.005)).toMatchObject({ strokes: [[[0.1, 0.5, 1], [0.2, 0.5, 1]]] });
    expect(rubbed(line(), 0.15, 0.1, 0.005)).toBeNull();
    expect(rubbed(two, 0.9, 0.9, 0.005)).toBe(two);
  });
  it("moves a mark without changing its size", () => {
    const a = bounds(line()), b = bounds(moved(line(), 0.2, 0.3));
    expect(b.x - a.x).toBeCloseTo(0.2); expect(b.y - a.y).toBeCloseTo(0.3); expect(b.w).toBeCloseTo(a.w);
  });
  it("joins the strokes of a word, and not later or distant ones", () => {
    const m = mark();
    expect(joins(m, 1000, 0, line(0.21), 1500)).toBe(true);
    expect(joins(m, 1000, 0, line(0.21), 9000)).toBe(false);
    expect(joins(m, 1000, 0, line(0.1, 0.8), 1500)).toBe(false);
    expect(joins(m, 1000, 1, line(0.21), 1500)).toBe(false);
  });
});

describe("page turns", () => {
  const s = (o: Partial<PageSettings> = {}): PageSettings => ({ layout: "two", cover: false, turnByOne: false, ...o });
  const walk = (count: number, across: 1 | 2, set: PageSettings, by: 1 | -1 = 1) => {
    const seen = []; let p: number | null = by === 1 ? 0 : count - 1;
    while (p !== null && seen.length < 50) { seen.push(spread(p, count, across, set)); p = turn(p, by, count, across, set); }
    return seen;
  };
  it("shows pairs, with or without a cover", () => {
    expect(walk(5, 2, s())).toEqual([[0, 1], [2, 3], [4, null]]);
    expect(walk(5, 2, s({ cover: true }))).toEqual([[null, 0], [1, 2], [3, 4]]);
  });
  it("can move on by one page", () => expect(walk(4, 2, s({ turnByOne: true }))).toEqual([[0, 1], [1, 2], [2, 3]]));
  it("fits two pages only where there are two, and room", () => {
    expect([pagesAcross("auto", 1180, 820, 5), pagesAcross("auto", 820, 1180, 5), pagesAcross("auto", 1180, 820, 1), pagesAcross("two", 300, 900, 2)]).toEqual([2, 1, 1, 2]);
  });
  it("goes back the way it came", () => {
    for (const count of [1, 2, 3, 6, 7]) for (const across of [1, 2] as const) for (const cover of [true, false])
      expect(walk(count, across, s({ cover }), -1).reverse()).toEqual(walk(count, across, s({ cover })));
  });
});

describe("pedals", () => {
  const none = { next: null, back: null };
  const press = (code: string, o = {}) => ({ code, key: code, repeat: false, ...o });
  it("understands what the common pedals send", () => {
    for (const k of ["PageDown", "ArrowRight", "ArrowDown", "Space", "Enter"]) expect(turnFor(press(k), none)).toBe(1);
    for (const k of ["PageUp", "ArrowLeft", "ArrowUp"]) expect(turnFor(press(k), none)).toBe(-1);
    expect(turnFor(press("", { key: " " }), none)).toBe(1);
  });
  it("turns once however long a pedal is held", () => expect(turnFor(press("PageDown", { repeat: true }), none)).toBe("ignored"));
  it("learns other keys, which win over the usual meaning", () => {
    expect(turnFor(press("F5"), { next: "F5", back: null })).toBe(1);
    expect(turnFor(press("ArrowDown"), { next: null, back: "ArrowDown" })).toBe(-1);
  });
  it("leaves shortcuts and other keys alone", () => {
    expect(turnFor(press("ArrowRight", { altKey: true }), none)).toBeNull();
    expect(turnFor(press("KeyA"), none)).toBeNull();
  });
});

describe("chords", () => {
  it("tidies what people type", () => {
    const cases: Record<string, string> = {
      g: "G", Em: "Em", "f#m7": "F♯m7", "bbmin7/db": "B♭m7/D♭", Cmaj7: "Cmaj7", CM7: "Cmaj7", "D-7": "Dm7", Asus4: "Asus4",
      "G7sus4": "G7sus4", Bdim: "Bdim", "Cadd9": "Cadd9", "E7#9": "E7♯9", "Bm7b5": "Bm7♭5", nc: "N.C.", "D/F#": "D/F♯", "A major": "A", "a minor": "Am", "Cm(maj7)": "",
    };
    for (const [typed, want] of Object.entries(cases)) expect([typed, parseChord(typed)]).toEqual([typed, want || null]);
  });
  it("refuses what isn't a chord", () => { for (const t of ["", "Hello", "solo", "H7", "G//B"]) expect(parseChord(t)).toBeNull(); });
  it("places chords from the chord tools", () => {
    const [c] = readChordFile([{ tune: "The Cobbler", page: 2, x: 0.25, y: 0.5, w: 0.03, h: 0.016, chord: "Em", source: "generated" }]);
    expect(toolChordContent(c, 1.4)).toMatchObject({ type: "chord", x: 0.25, y: 0.7, text: "Em" });
    expect(() => readChordFile({})).toThrow(/isn't a chord file/);
    expect(() => readChordFile([{ a: 1 }])).toThrow(/isn't a chord file/);
  });
  it("matches a chord file to its score by name", () => {
    expect(nameKey("For score viewer/Cook_s Jig.json")).toBe(nameKey("Jigs/Cook's Jig.pdf"));
    expect(nameKey("The Cobbler - chords.json")).toBe(nameKey("The Cobbler.pdf"));
  });
});

describe("setlists", () => {
  it("plays only what is there", () => {
    const set = newSet("Gig", "mine", "me", [heading("First half"), song("a"), song("gone"), song("b"), song("a")]);
    expect(songs(set, (s) => s !== "gone").map((i) => i.score)).toEqual(["a", "b", "a"]);
  });
  it("moves a song up or down", () => {
    expect(moveItem([1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4]);
    expect(moveItem([1, 2, 3, 4], 3, -5)).toEqual([4, 1, 2, 3]);
  });
  it("makes sense of any page range", () => {
    const r = (from: number | null, to: number | null, count = 10) => pageRange({ from, to }, count);
    expect([r(null, null), r(3, 5), r(5, 3), r(3, null), r(null, 2), r(40, 50), r(9, 50)]).toEqual([[0, 9], [2, 4], [2, 4], [2, 9], [0, 1], [9, 9], [8, 9]]);
    expect(pageRange(null, 1)).toEqual([0, 0]);
  });
});
