// Talks to the group's server: sends this device's shared marks, and fetches everyone else's.
import { receive, toSend, type LocalMark, type Mark } from "../core/marks";
import type { Db, Score } from "./db";

export interface Member { id: string; name: string; role: "leader" | "member" }
export interface Group { id: string; name: string; me: string; role: Member["role"]; members: Member[]; join_code?: string }
export type Remote = Mark & { removed?: boolean };

export class ApiError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
export const isOffline = (e: unknown) => e instanceof ApiError && e.code === "offline";

export type Fetch = (path: string, init?: RequestInit) => Promise<Response>;

export function makeApi(token: string | null, send: Fetch = (p, i) => fetch(p, i)) {
  const call = async (path: string, init: RequestInit = {}) => {
    let r: Response;
    try {
      r = await send(`/api${path}`, { ...init, headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    } catch {
      throw new ApiError("offline", "The group's server can't be reached. Your marks are kept here and will be sent later.");
    }
    if (r.ok) return r;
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
  return {
    join: (code: string, name: string): Promise<{ token: string; member: string }> => post("/join", { code, name }),
    hello: async (): Promise<boolean> => Boolean((await json("/hello")).login),
    group: (): Promise<Group> => json("/group"),
    scores: async (): Promise<Omit<Score, "from" | "heldEdition" | "seenAt">[]> => (await json("/scores")).scores,
    file: async (id: string) => {
      const r = await call(`/scores/${id}/file`);
      return { data: await r.arrayBuffer(), edition: r.headers.get("X-Edition") ?? "" };
    },
    marks: (since: number): Promise<{ marks: Remote[]; next: number; more: boolean }> => json(`/marks?since=${since}`),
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

// Fetch what has changed since last time. Returns the marks that are different here now
export async function pull(db: Db, api: Api, now = Date.now()): Promise<LocalMark[]> {
  const changed: LocalMark[] = [];
  for (let more = true; more;) {
    const since = ((await db.get("settings", "cursor")) as number | undefined) ?? 0;
    const got = await api.marks(since);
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
    more = got.more;
  }
  return changed;
}
