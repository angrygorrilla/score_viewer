import "fake-indexeddb/auto";
import { openDB } from "idb";
import { beforeEach, describe, expect, it } from "vitest";
import { edit, erase, newMark, setVisibility, type Content, type LocalMark, type Mark } from "../core/marks";
import { change, copyOf, newSet, song, type Setlist } from "../core/setlists";
import { MarkBook } from "./book";
import { openDb, saveMarks, type Db } from "./db";
import { ApiError, makeApi, pull, push, pushSetlists, takeSetlists, type Api, type GroupList, type Remote } from "./sync";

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
      sync: async (since: number) => {
        if (this.down) throw new Error("down");
        const marks = this.log.slice(since, since + 2);
        return { marks: structuredClone(marks), next: since + marks.length, more: marks.length === 2, tag: "t", rest: null };
      },
    } as unknown as Api;
  }
  remove(id: string) { const m = { ...this.held.get(id)!, deleted: true, content: null, removed: true }; this.held.set(id, m); this.log.push(m); }
}

let n = 0, server: FakeServer, ann: Db, ben: Db;
beforeEach(async () => { server = new FakeServer(); ann = await openDb(`a${++n}`); ben = await openDb(`b${n}`); });
const round = async (db: Db) => { await push(db, server.api()); return (await pull(db, server.api())).changed; };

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

describe("setlists", () => {
  class ListServer {
    held = new Map<string, GroupList>(); linked: unknown[] = []; during: (() => Promise<unknown>) | null = null;
    api(who: string): Api {
      return {
        putSetlist: async (s: Setlist) => {
          const now = this.held.get(s.id) ?? null;
          const taken = (now?.rev ?? 0) === s.rev;
          if (taken) this.held.set(s.id, structuredClone({ id: s.id, name: s.name, author: now?.author ?? who, rev: s.rev + 1, items: s.items }));
          const d = this.during; this.during = null; await d?.();
          return { now: this.held.get(s.id) ?? null, taken };
        },
        deleteSetlist: async (id: string) => {
          if (this.held.get(id) && this.held.get(id)!.author !== who) throw new ApiError("not_yours", "Only its author can delete it.");
          this.held.delete(id);
        },
      } as unknown as Api;
    }
  }
  let s: ListServer;
  beforeEach(() => { s = new ListServer(); });
  const sync = async (db: Db, who: string) => {
    const told = await pushSetlists(db, s.api(who), who);
    await takeSetlists(db, structuredClone({ setlists: [...s.held.values()], linked: s.linked }) as never);
    return told;
  };
  const names = async (db: Db) => (await db.getAll("setlists")).map((l) => `${l.kind}:${l.name}:${l.items.map((i) => i.score).join("")}`).sort();
  const shared = async () => { const l = newSet("Gig", "group", "ann", [song("a")]); await ann.put("setlists", l); await sync(ann, "ann"); await sync(ben, "ben"); return l.id; };

  it("reach the group only if they are the group's", async () => {
    await ann.put("setlists", newSet("Practice", "mine", "ann", [song("x")]));
    await shared();
    expect(await names(ben)).toEqual(["group:Gig:a"]);
    expect(await names(ann)).toEqual(["group:Gig:a", "mine:Practice:x"]);
  });
  it("keep both versions when two people change one at once", async () => {
    const id = await shared();
    const edit = async (db: Db, add: string) => { const l = (await db.get("setlists", id))!; await db.put("setlists", change(l, { items: [...l.items, song(add)] })); };
    await edit(ann, "b"); await edit(ben, "c");
    expect(await sync(ann, "ann")).toEqual([]);
    expect((await sync(ben, "ben"))[0]).toMatch(/Someone else changed the setlist “Gig”.*“Gig \(my version\)”/);
    expect(await names(ben)).toEqual(["group:Gig:ab", "mine:Gig (my version):ac"]);
    await sync(ann, "ann");
    expect(await names(ann)).toEqual(["group:Gig:ab"]);
  });
  it("send a change made while an earlier one was on its way", async () => {
    const id = await shared(), l = (await ann.get("setlists", id))!;
    await ann.put("setlists", change(l, { name: "One" }));
    s.during = async () => ann.put("setlists", change((await ann.get("setlists", id))!, { name: "Two" }));
    await sync(ann, "ann");
    expect(await sync(ann, "ann")).toEqual([]);
    await sync(ben, "ben");
    expect(await names(ben)).toEqual(["group:Two:a"]);
  });
  it("go when deleted by their author, and come back when deleted by someone else", async () => {
    const id = await shared();
    await ben.put("setlists", change((await ben.get("setlists", id))!, { deleted: true }));
    expect(await sync(ben, "ben")).toEqual(["Only its author can delete it."]);
    expect(await names(ben)).toEqual(["group:Gig:a"]);
    await ann.put("setlists", change((await ann.get("setlists", id))!, { deleted: true }));
    await sync(ann, "ann"); await sync(ben, "ben");
    expect([await names(ann), await names(ben)]).toEqual([[], []]);
  });
  it("from a linked app follow it, and a copy doesn't", async () => {
    s.linked = [{ id: "c1", name: "Christmas", source: "Band PDF Manager", items: [song("a")] }];
    await sync(ann, "ann");
    const l = (await ann.getAll("setlists"))[0];
    await ann.put("setlists", copyOf(l, "Mine", "mine", "ann"));
    s.linked = [{ id: "c1", name: "Christmas 2026", source: "Band PDF Manager", items: [song("b")] }];
    await sync(ann, "ann");
    expect(await names(ann)).toEqual(["linked:Christmas 2026:b", "mine:Mine:a"]);
    s.linked = []; await sync(ann, "ann");
    expect(await names(ann)).toEqual(["mine:Mine:a"]);
  });
  it("can be added to a device that had the first version of the app", async () => {
    const old = await openDB("old", 1, { upgrade(db) {
      db.createObjectStore("scores", { keyPath: "id" }); db.createObjectStore("files", { keyPath: "id" });
      db.createObjectStore("marks", { keyPath: "id" }).createIndex("score", "score"); db.createObjectStore("settings");
    } });
    await old.put("marks", mark()); old.close();
    const db = await openDb("old");
    expect([await db.count("marks"), await db.count("setlists")]).toEqual([1, 0]);
  });
});

describe("talking to the server", () => {
  const answer = (body: BodyInit, headers: Record<string, string>) => makeApi("t", async () => new Response(body, { headers }));
  it("refuses half a PDF", async () => {
    await expect(answer("%PDF-12345", { "X-Size": "10", "X-Edition": "e" }).file("s")).resolves.toMatchObject({ edition: "e" });
    await expect(answer("%PDF-1", { "X-Size": "10" }).file("s")).rejects.toThrow(/didn't arrive whole/);
  });
  it("remembers where it was, over several answers", async () => {
    const asked: string[] = [];
    const answers = [
      { marks: [mark("ben", "shared")], next: 1, more: true, tag: "t1", rest: { group: { name: "Band" } } },
      { marks: [mark("ben", "shared")], next: 2, more: false, tag: "t1", rest: null },
    ];
    const api = makeApi("t", async (path) => { asked.push(path); return new Response(JSON.stringify(answers.shift()), { headers: { "Content-Type": "application/json" } }); });
    const got = await pull(ann, api);
    expect([got.changed.length, got.rest?.group.name, got.tag]).toEqual([2, "Band", "t1"]);
    expect(asked).toEqual(["/api/sync?marks=0&tag=", "/api/sync?marks=1&tag=t1"]);
    expect(await ann.get("settings", "cursor")).toBe(2);
  });
});
