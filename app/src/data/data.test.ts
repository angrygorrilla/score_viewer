import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { edit, erase, newMark, setVisibility, type Content, type LocalMark, type Mark } from "../core/marks";
import { MarkBook } from "./book";
import { openDb, saveMarks, type Db } from "./db";
import { pull, push, type Api, type Remote } from "./sync";

const at = (x: number): Content => ({ type: "text", x, y: 0.1, size: 0.02, color: "#000000", text: "Solo" });
const mark = (author = "ann", v: "unsorted" | "shared" | "private" = "unsorted") =>
  newMark({ score: "s", page: 0, edition: "e", author, device: author, visibility: v, content: at(0.1) });

// the server's rules, in miniature
class FakeServer {
  log: Remote[] = []; held = new Map<string, Remote>(); down = false;
  api(during?: () => Promise<void>): Api {
    return {
      send: async (marks: Mark[]) => {
        if (this.down) throw new Error("down");
        const refused: Record<string, string> = {};
        for (const m of structuredClone(marks)) {
          const old = this.held.get(m.id);
          if (old?.removed) { refused[m.id] = "removed"; continue; }
          if (old && old.rev >= m.rev) continue;
          this.held.set(m.id, m); this.log.push(m);
        }
        await during?.();
        return refused;
      },
      marks: async (since: number) => {
        if (this.down) throw new Error("down");
        const marks = this.log.slice(since, since + 2);
        return { marks: structuredClone(marks), next: since + marks.length, more: marks.length === 2 };
      },
    } as unknown as Api;
  }
  remove(id: string) { const m = { ...this.held.get(id)!, deleted: true, content: null, removed: true }; this.held.set(id, m); this.log.push(m); }
}

let n = 0, server: FakeServer, ann: Db, ben: Db;
beforeEach(async () => { server = new FakeServer(); ann = await openDb(`a${++n}`); ben = await openDb(`b${n}`); });
const round = async (db: Db) => { await push(db, server.api()); return pull(db, server.api()); };

describe("two players", () => {
  it("get each other's shared marks, and only those", async () => {
    await saveMarks(ann, [mark("ann", "shared"), mark(), mark("ann", "private")]);
    await saveMarks(ben, [mark("ben", "shared"), mark("ben", "shared")]);
    await round(ann); await round(ben); await round(ann);
    const mine = (await ann.getAll("marks")), theirs = await ben.getAll("marks");
    expect([mine.length, theirs.length]).toEqual([5, 3]);
    expect(theirs.every((m) => m.visibility === "shared" && !m.dirty)).toBe(true);
    expect(await round(ann)).toEqual([]);
  });

  it("lose nothing when one was offline", async () => {
    await saveMarks(ann, [mark("ann", "shared")]);
    server.down = true;
    await expect(round(ann)).rejects.toThrow();
    server.down = false;
    await round(ann); await round(ben);
    expect(await ben.count("marks")).toBe(1);
  });

  it("see a mark taken back disappear, while its author keeps it", async () => {
    await saveMarks(ann, [mark("ann", "shared")]);
    await round(ann); await round(ben);
    await saveMarks(ann, setVisibility((await ann.getAll("marks"))[0], "private", "ann"));
    await round(ann); await round(ben); await round(ann);
    expect((await ben.getAll("marks")).filter((m) => !m.deleted)).toEqual([]);
    expect((await ann.getAll("marks")).filter((m) => !m.deleted).map((m) => m.visibility)).toEqual(["private"]);
    expect(JSON.stringify(await ben.getAll("marks"))).not.toContain("Solo");
  });
});

it("a change made while an earlier one is being sent is sent too", async () => {
  const m = mark("ann", "shared");
  await saveMarks(ann, [m]);
  await push(ann, server.api(async () => saveMarks(ann, [edit(m, at(0.9), "ann")])));
  expect((await ann.get("marks", m.id))!.dirty).toBe(true);
  await round(ann);
  expect(server.held.get(m.id)!.content).toEqual(at(0.9));
});

it("a mark the leader removed goes, even with a change waiting", async () => {
  const m = mark("ann", "shared");
  await saveMarks(ann, [m]); await round(ann);
  server.remove(m.id);
  await saveMarks(ann, [edit((await ann.get("marks", m.id))!, at(0.5), "ann")]);
  await round(ann);
  expect(await ann.get("marks", m.id)).toMatchObject({ deleted: true, content: null, dirty: false });
});

describe("undo", () => {
  const make = () => { const saved: LocalMark[][] = []; return { saved, book: new MarkBook([], "ann", (c) => saved.push(c)) }; };
  it("goes back and forward through drawing, moving and erasing", () => {
    const { book } = make(), m = mark();
    book.commit([m]); book.commit([edit(book.get(m.id)!, at(0.5), "ann")]); book.commit([erase(book.get(m.id)!, "ann")]);
    const x = () => book.shown.map((k) => (k.content as { x: number }).x);
    expect(x()).toEqual([]);
    book.undo(); expect(x()).toEqual([0.5]); book.undo(); expect(x()).toEqual([0.1]); book.undo(); expect(x()).toEqual([]);
    expect(book.canUndo).toBe(false);
    book.redo(); book.redo(); expect(x()).toEqual([0.5]); book.redo(); expect(x()).toEqual([]);
  });
  it("never changes who sees a mark", () => {
    const { book, saved } = make(), m = mark();
    book.commit([m]);
    book.commit(setVisibility(book.get(m.id)!, "shared", "ann"), false);
    book.undo(); // the drawing, which the group now has: it must be told
    expect(saved.at(-1)).toEqual([expect.objectContaining({ id: m.id, visibility: "shared", deleted: true, dirty: true })]);
    book.redo();
    expect(book.get(m.id)).toMatchObject({ visibility: "shared", deleted: false });
  });
});
