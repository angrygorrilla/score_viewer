// The mark format, and the rules for who sees a mark. docs/02-architecture.md describes both.
//
// Lengths and positions are in page widths: x runs 0..1 across the page and y uses the same unit, so a mark
// keeps its shape and place at every screen size, zoom and margin trim.

export type Visibility = "unsorted" | "private" | "shared";
export type Point = [x: number, y: number, pressure: number];

export type Content =
  | { type: "stroke"; strokes: Point[][]; size: number; color: string }
  | { type: "highlight"; strokes: Point[][]; size: number; color: string }
  | { type: "text"; x: number; y: number; size: number; color: string; text: string }
  | { type: "chord"; x: number; y: number; size: number; color: string; text: string }
  | { type: "stamp"; x: number; y: number; size: number; color: string; stamp: string };

export interface Mark {
  id: string;
  score: string;
  page: number; // from 0
  edition: string; // which version of the PDF it was drawn on
  author: string; // member id, or ME until this device joins a group
  visibility: Visibility;
  rev: number; // goes up with every change; the higher one wins
  device: string; // settles a tie between two devices of one person
  deleted: boolean;
  created: number;
  origin: "hand" | "generated"; // generated: suggested by the chord tools, not placed by a person
  bar: number | null; // for sharing across different parts, once files have bar maps
  content: Content | null; // null once deleted
}

// A mark as this device holds it
export interface LocalMark extends Mark {
  dirty: boolean; // the group does not have this version yet
}

export const ME = "me";

// crypto.randomUUID only exists on https and localhost, and a group server on the home network is neither
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((n) => n.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface Drawn {
  score: string;
  page: number;
  edition: string;
  author: string;
  device: string;
  visibility: Visibility;
  content: Content;
  origin?: Mark["origin"];
}

export function newMark(d: Drawn, now = Date.now()): LocalMark {
  return {
    id: newId(), score: d.score, page: d.page, edition: d.edition, author: d.author, device: d.device,
    visibility: d.visibility, content: d.content, origin: d.origin ?? "hand",
    rev: 1, deleted: false, created: now, bar: null, dirty: d.visibility === "shared",
  };
}

const next = (m: LocalMark, device: string, change: Partial<LocalMark>): LocalMark => {
  const made = { ...m, ...change, rev: m.rev + 1, device };
  return { ...made, dirty: m.dirty || made.visibility === "shared" };
};

// A change to what the mark looks like or where it is
export const edit = (m: LocalMark, content: Content, device: string): LocalMark => next(m, device, { content });

// What to store when someone changes who sees a mark. Un-sharing leaves two: the group's copy, deleted, and a
// private one under a new id. With a single id, the deletion would also remove the author's own copy.
export function setVisibility(m: LocalMark, to: Visibility, device: string): LocalMark[] {
  if (m.visibility === to || m.deleted) return [m];
  if (m.visibility !== "shared") return [next(m, device, { visibility: to })];
  return [erase(m, device), { ...m, id: newId(), visibility: to, rev: 1, device, dirty: false }];
}

// Deleted marks that were shared are kept as an empty record, so a device that was offline can't bring them back.
// One that never left this device can simply go: see isGone.
export const erase = (m: LocalMark, device: string): LocalMark => next(m, device, { deleted: true, content: null });
export const isGone = (m: LocalMark) => m.deleted && m.visibility !== "shared";

// THE ONLY WAY marks leave this device. Everything sent to the group goes through here, and nothing that is
// private or unsorted comes out. marks.test.ts holds it to that; the server refuses such marks as well.
export function toSend(marks: Iterable<LocalMark>): Mark[] {
  const out: Mark[] = [];
  for (const m of marks) {
    if (!m.dirty || m.visibility !== "shared") continue;
    const { dirty: _, ...mark } = m;
    out.push(mark);
  }
  return out;
}

const newer = (a: Mark, b: Mark) => a.rev !== b.rev ? a.rev > b.rev : a.device > b.device;

// What this device should hold, after hearing the group's version of a mark
export function receive(mine: LocalMark | undefined, theirs: Mark & { removed?: boolean }): LocalMark {
  const { removed, ...mark } = theirs;
  // the leader took it down: that stands, whatever has been done to it here since
  if (removed) return { ...mark, deleted: true, content: null, dirty: false };
  if (mine && newer(mine, mark)) return mine;
  return { ...mark, dirty: false };
}

// ---- shapes ----------------------------------------------------------------------------------------------

export interface Box { x: number; y: number; w: number; h: number }

export function bounds(c: Content): Box {
  if (c.type === "stroke" || c.type === "highlight") {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const s of c.strokes) for (const [x, y] of s) {
      l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x); b = Math.max(b, y);
    }
    const p = c.size / 2;
    return { x: l - p, y: t - p, w: r - l + c.size, h: b - t + c.size };
  }
  if (c.type === "stamp") return { x: c.x - c.size, y: c.y - c.size, w: c.size * 2, h: c.size * 2 };
  const lines = c.text.split("\n");
  const longest = Math.max(1, ...lines.map((l) => l.length));
  return { x: c.x, y: c.y, w: longest * c.size * 0.58, h: lines.length * c.size * 1.25 };
}

export const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });

export function moved(c: Content, dx: number, dy: number): Content {
  if (c.type === "stroke" || c.type === "highlight")
    return { ...c, strokes: c.strokes.map((s) => s.map(([x, y, p]): Point => [x + dx, y + dy, p])) };
  return { ...c, x: c.x + dx, y: c.y + dy };
}

function toSegment(px: number, py: number, a: Point, b: Point): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len)) : 0;
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}

const strokeHit = (s: Point[], x: number, y: number, reach: number) =>
  s.length === 1 ? Math.hypot(s[0][0] - x, s[0][1] - y) <= reach
    : s.some((p, i) => i > 0 && toSegment(x, y, s[i - 1], p) <= reach);

// Whether a tap at (x, y) touches the mark; slack is how far off it may be
export function hits(c: Content, x: number, y: number, slack: number): boolean {
  if (c.type === "stroke" || c.type === "highlight")
    return c.strokes.some((s) => strokeHit(s, x, y, slack + c.size / 2));
  const b = grow(bounds(c), slack);
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

// Rub out at (x, y). Drawings lose only the strokes touched; anything else goes whole. Returns the same object if
// nothing was touched, and null if nothing is left.
export function rubbed(c: Content, x: number, y: number, slack: number): Content | null {
  if (!hits(c, x, y, slack)) return c;
  if (c.type !== "stroke" && c.type !== "highlight") return null;
  const strokes = c.strokes.filter((s) => !strokeHit(s, x, y, slack + c.size / 2));
  return strokes.length ? { ...c, strokes } : null;
}

// Strokes drawn soon after one another and close together are one mark, so that a handwritten word is one thing
// to share or delete
export const JOIN_WITHIN_MS = 1200;
export const JOIN_WITHIN = 0.035;
export function joins(last: Mark, lastAt: number, page: number, c: Content, now: number): boolean {
  const l = last.content;
  return !last.deleted && l !== null && last.page === page && now - lastAt <= JOIN_WITHIN_MS &&
    (c.type === "stroke" || c.type === "highlight") && l.type === c.type && l.color === c.color && l.size === c.size &&
    overlaps(grow(bounds(l), JOIN_WITHIN), bounds(c));
}
