// Talks to the group's server: sends this device's shared marks, and fetches everyone else's.
import { newId, receive, toSend, type LocalMark, type Mark } from "../core/marks";
import { copyOf, type Item, type Setlist } from "../core/setlists";
import type { Db, Score } from "./db";

export interface Member { id: string; name: string; role: "leader" | "member" }
// what this member may do with the group's scores: put new ones in, and move, rename and take out the ones there are
export interface Can { add: boolean; sort: boolean }
export interface Group { id: string; name: string; me: string; role: Member["role"]; members: Member[]; join_code?: string; can?: Can; members_add?: boolean }
export interface GroupList { id: string; name: string; author: string; rev: number; items: Item[] }
export interface Rest {
  group: Group;
  scores: Omit<Score, "from" | "heldEdition" | "seenAt">[] | null; // null: the list can't be had just now, for the reason in problem
  problem: string | null;
  setlists: GroupList[];
  linked: (Pick<GroupList, "id" | "name" | "items"> & { source: string })[];
}
export interface News { marks: Remote[]; next: number; more: boolean; tag: string; rest: Rest | null }
export type Remote = Mark & { removed?: boolean };

export class ApiError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
export const isOffline = (e: unknown) => e instanceof ApiError && e.code === "offline";

const PIECE = 8 * 1024 * 1024; // bytes; the server's limit for one piece
const LOT = 50; // scores sorted in one request

export type Fetch = (path: string, init?: RequestInit) => Promise<Response>;

export function makeApi(token: string | null, send: Fetch = (p, i) => fetch(p, i)) {
  const call = async (path: string, init: RequestInit = {}, expected: number[] = []) => {
    let r: Response;
    try {
      r = await send(`/api${path}`, { ...init, headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    } catch {
      throw new ApiError("offline", "The group's server can't be reached. Your marks are kept here and will be sent later.");
    }
    if (r.ok || expected.includes(r.status)) return r;
    const e = await r.json().catch(() => null);
    throw new ApiError(e?.code ?? "offline", e?.description ?? "The group's server isn't answering properly. Try again shortly.");
  };
  // a page where the answer should be means there is no server at this address
  const json = async (path: string, init?: RequestInit) => {
    const r = await call(path, init);
    if (!r.headers.get("Content-Type")?.includes("json")) throw new ApiError("no_server", "There is no group server at this address.");
    return r.json();
  };
  const post = (path: string, body: unknown) =>
    json(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  // the same, where there is nothing to answer
  const tell = async (path: string, body: unknown) => {
    await call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  };
  const inLots = async (ids: string[], send: (some: string[]) => Promise<void>) => {
    for (let i = 0; i < ids.length; i += LOT) await send(ids.slice(i, i + LOT));
  };
  return {
    // whether a group server is here
    hello: async (): Promise<boolean> => Boolean((await json("/hello")).login),
    join: (code: string, name: string): Promise<{ token: string; member: string }> => post("/join", { code, name }),
    // what has changed since the numbers a device was last given (api.py explains them)
    sync: (marks: number, tag: string): Promise<News> => json(`/sync?marks=${marks}&tag=${tag}`),
    file: async (id: string) => {
      const r = await call(`/scores/${id}/file`);
      const data = await r.arrayBuffer().catch(() => null), size = r.headers.get("X-Size");
      // half a PDF, kept and then opened on stage, would be worse than none
      if (!data || (size !== null && data.byteLength !== Number(size)))
        throw new ApiError("offline", "The score didn't arrive whole. Check your connection, then try again.");
      return { data, edition: r.headers.get("X-Edition") ?? "" };
    },
    // the setlist as the group has it now, and whether our change is in it
    putSetlist: async (s: Setlist): Promise<{ now: GroupList | null; taken: boolean }> => {
      const body = JSON.stringify({ base: s.rev, name: s.name, items: s.items });
      const r = await call(`/setlists/${s.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body }, [409]);
      return { now: (await r.json()).setlist, taken: r.ok };
    },
    deleteSetlist: async (id: string) => { await call(`/setlists/${id}`, { method: "DELETE" }); },
    // a PDF, sent in pieces because the server takes only so much at once. `replace` makes it a new version of that score
    addScore: async (file: Blob, title: string, folder: string, replace: string | null = null): Promise<{ id: string; edition: string }> => {
      const upload = newId(), pieces = Math.ceil(file.size / PIECE);
      for (let n = 0; n < pieces; n++)
        await call(`/uploads/${upload}/${n}`, { method: "PUT", body: await file.slice(n * PIECE, (n + 1) * PIECE).arrayBuffer() });
      return post("/scores", { upload, pieces, size: file.size, title, folder, replace });
    },
    moveScores: (ids: string[], folder: string) => inLots(ids, (some) => tell("/scores/move", { ids: some, folder })),
    removeScores: (ids: string[]) => inLots(ids, (some) => tell("/scores/remove", { ids: some })),
    restoreScores: (ids: string[]) => inLots(ids, (some) => tell("/scores/restore", { ids: some })),
    renameScore: (id: string, title: string) => tell(`/scores/${id}/title`, { title }),
    removedScores: async (): Promise<Pick<Score, "id" | "title" | "folder">[]> => (await json("/scores/removed")).scores,
    membersAdd: (yes: boolean) => tell("/group", { members_add: yes }),
    send: async (marks: Mark[]): Promise<Record<string, string>> => (await post("/marks", { marks })).refused,
  };
}
export type Api = ReturnType<typeof makeApi>;

const BATCH = 200;

// Send what the group doesn't have yet. Returns how many marks it would not take, other than those the leader removed
export async function push(db: Db, api: Api): Promise<number> {
  const waiting = toSend(await db.getAll("marks"));
  let refusedCount = 0;
  for (let i = 0; i < waiting.length; i += BATCH) {
    const batch = waiting.slice(i, i + BATCH);
    const refused = await api.send(batch);
    const tx = db.transaction("marks", "readwrite");
    for (const sent of batch) {
      const now = await tx.store.get(sent.id);
      const reason = refused[sent.id];
      if (reason && reason !== "removed") refusedCount++;
      // it may have been changed again while it was on its way; then it is still waiting to be sent
      if (!now || (!reason && (now.rev !== sent.rev || now.device !== sent.device))) continue;
      await tx.store.put({ ...now, dirty: false, ...(reason === "removed" ? { deleted: true, content: null } : {}) });
    }
    await tx.done;
  }
  return refusedCount;
}

// Fetch what has changed since last time. Returns the marks that are different here now, and the rest of the group if
// anything in it has changed. The caller keeps `tag` once it has stored the rest
export async function pull(db: Db, api: Api, now = Date.now()): Promise<{ changed: LocalMark[]; rest: Rest | null; tag: string }> {
  const changed: LocalMark[] = [];
  let rest: Rest | null = null, tag = ((await db.get("settings", "tag")) as string | undefined) ?? "";
  for (let more = true; more;) {
    const got = await api.sync(((await db.get("settings", "cursor")) as number | undefined) ?? 0, tag);
    const tx = db.transaction(["marks", "settings"], "readwrite");
    for (const theirs of got.marks) {
      const mine = await tx.objectStore("marks").get(theirs.id);
      const merged = receive(mine, theirs);
      if (merged === mine) continue;
      await tx.objectStore("marks").put({ ...merged, heardAt: now });
      if (!mine || mine.rev !== merged.rev || mine.deleted !== merged.deleted || mine.device !== merged.device) changed.push(merged);
    }
    await tx.objectStore("settings").put(got.next, "cursor");
    await tx.done;
    rest = got.rest ?? rest;
    ({ tag, more } = got);
  }
  return { changed, rest, tag };
}

// Send the group's setlists that were changed here. Returns anything the person should be told. Afterwards, if there is
// anything, the group's own version has to be fetched again even if it hasn't changed: it has been taken out here.
//
// Anyone may change a group setlist, so two people can change one at once. The first change to arrive stands, and the
// other is kept as a list of that person's own: nobody's work is thrown away, and nobody's is silently replaced.
export async function pushSetlists(db: Db, api: Api, me: string): Promise<string[]> {
  const told: string[] = [];
  for (const sent of await db.getAll("setlists")) {
    if (sent.kind !== "group" || !sent.dirty) continue;
    if (sent.deleted) {
      try { await api.deleteSetlist(sent.id); } catch (e) {
        if (!(e instanceof ApiError) || e.code !== "not_yours") throw e;
        told.push(e.message);
      }
      await db.delete("setlists", sent.id); // it comes back below if the group still has it
      continue;
    }
    const { now, taken } = await api.putSetlist(sent);
    const tx = db.transaction("setlists", "readwrite");
    const here = await tx.store.get(sent.id);
    if (here && taken) void tx.store.put({ ...here, rev: now!.rev, author: now!.author, dirty: here.changes !== sent.changes });
    else if (here) {
      const name = `${here.name.slice(0, 68)} (my version)`;
      if (!here.deleted) {
        void tx.store.put(copyOf(here, name, "mine", me));
        told.push(`Someone else ${now ? "changed" : "deleted"} the setlist “${sent.name}” while you were changing it. Yours is kept as “${name}”.`);
      }
      void tx.store.delete(sent.id);
    }
    await tx.done;
  }

  return told;
}

export async function takeSetlists(db: Db, got: Pick<Rest, "setlists" | "linked">) {
  const tx = db.transaction("setlists", "readwrite");
  const here = new Map((await tx.store.getAll()).map((s) => [s.id, s]));
  const theirs: Setlist[] = [
    ...got.setlists.map((s): Setlist => ({ ...s, kind: "group", dirty: false, deleted: false, changes: 0, source: null })),
    ...got.linked.map((s): Setlist => ({ ...s, id: `linked-${s.id}`, kind: "linked", author: "", rev: 0, dirty: false, deleted: false, changes: 0 })),
  ];
  for (const s of theirs) { if (!here.get(s.id)?.dirty) void tx.store.put(s); }
  const listed = new Set(theirs.map((s) => s.id));
  for (const s of here.values()) if (s.kind !== "mine" && !s.dirty && !listed.has(s.id)) void tx.store.delete(s.id);
  await tx.done;
}
