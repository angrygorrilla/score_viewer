// Setlists: scores in playing order. Three kinds look and play the same, and differ in where they live:
//   mine    only on this device
//   group   shared; any member can change it
//   linked  made somewhere else (a concert in Band PDF Manager), so it can be played and copied here, not changed
import { newId } from "./marks";

export interface Item {
  id: string;
  score: string | null; // null: a heading, such as "Second half", with its words in note
  note: string; // how to play it here: "3 times, straight into the next"
  from: number | null; // the pages to play, from 1, when it isn't the whole file. For binders
  to: number | null;
}

export interface Setlist {
  id: string;
  name: string;
  kind: "mine" | "group" | "linked";
  author: string;
  items: Item[];
  rev: number; // the group's version that this one is based on; 0 if the group hasn't got it
  dirty: boolean; // changed here since then
  deleted: boolean;
  changes: number; // goes up with every change here, to notice one made while another is being sent
  source: string | null; // where a linked one comes from
}

export const newSet = (name: string, kind: "mine" | "group", author: string, items: Item[] = []): Setlist =>
  ({ id: newId(), name, kind, author, items, rev: 0, dirty: kind === "group", deleted: false, changes: 0, source: null });
export const song = (score: string): Item => ({ id: newId(), score, note: "", from: null, to: null });
export const heading = (note: string): Item => ({ id: newId(), score: null, note, from: null, to: null });

export const change = (s: Setlist, c: Partial<Pick<Setlist, "name" | "items" | "deleted">>): Setlist =>
  ({ ...s, ...c, changes: s.changes + 1, dirty: s.kind === "group" });
// A separate list with the same songs, which its owner can change freely
export const copyOf = (s: Setlist, name: string, kind: "mine" | "group", author: string): Setlist =>
  newSet(name, kind, author, s.items.map((i) => ({ ...i, id: newId() })));

export function moveItem<T>(items: T[], from: number, to: number): T[] {
  const made = [...items];
  made.splice(Math.max(0, Math.min(items.length - 1, to)), 0, ...made.splice(from, 1));
  return made;
}

// The songs that can be played here, in order: no headings, and no scores this device doesn't know of
export const songs = (s: Setlist, known: (score: string) => boolean): (Item & { score: string })[] =>
  s.items.filter((i): i is Item & { score: string } => i.score !== null && known(i.score));

// The first and last page to play, from 0, whatever was typed and however many pages there turn out to be
export function pageRange(i: Pick<Item, "from" | "to"> | null, count: number): [number, number] {
  const within = (n: number) => Math.max(0, Math.min(count - 1, n - 1));
  const a = within(i?.from ?? 1), b = within(i?.to ?? count);
  return a <= b ? [a, b] : [b, a];
}
