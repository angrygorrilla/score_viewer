// The app's state outside the screen: who this is, what they have, and keeping it in step with the group.
import { nameKey, readChordFile, toolChordContent } from "../core/chords";
import { ME, newId, newMark, type LocalMark, type Visibility } from "../core/marks";
import type { Learned } from "../core/keys";
import type { PageSettings } from "../core/pages";
import { copyOf, newSet, type Item, type Setlist } from "../core/setlists";
import { openDb, saveMarks, type Db, type Score } from "./db";
import { ApiError, isOffline, makeApi, pull, push, pushSetlists, takeSetlists, type Api, type Can, type Group, type Rest } from "./sync";

const CANT: Can = { add: false, sort: false };

export interface Settings extends PageSettings {
  trim: boolean;
  learned: Learned;
  fingerDraws: boolean;
  penSeen: boolean;
  newMarks: Visibility;
  hiddenPeople: string[];
  hideGenerated: boolean;
  hiddenMarks: string[];
  collection: string | null; // the one the list of scores shows, or null for all of them
}
const DEFAULTS: Settings = {
  layout: "auto", cover: false, turnByOne: false, trim: true, learned: { next: null, back: null },
  fingerDraws: true, penSeen: false, newMarks: "unsorted", hiddenPeople: [], hideGenerated: false, hiddenMarks: [], collection: null,
};

export interface Status { toSort: number; fresh: number }
export type Connection = "none" | "on" | "offline" | "left"; // none: no group; left: the server no longer knows us

const SYNC_EVERY = 10_000, SEND_AFTER = 1_200;

export class Session {
  scores: Score[] = [];
  sets: Setlist[] = [];
  status: Record<string, Status> = {};
  group: Group | null = null;
  settings = DEFAULTS;
  connection: Connection = "none";
  serverHere = false; // a group server answers at this address
  notice: string | null = null;
  problem: string | null = null; // why the group's list of scores can't be had just now
  device = "";
  downloading: { done: number; of: number } | null = null;
  // the open score listens here for marks that came in
  onMarks: ((changed: LocalMark[]) => void) | null = null;

  private api: Api = makeApi(null);
  private listeners = new Set<() => void>();
  private version = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private due = 0;
  private running: Promise<void> | null = null;
  private again = false;

  private constructor(private db: Db) {}

  static async start(): Promise<Session> {
    const s = new Session(await openDb());
    const get = <T,>(k: string) => s.db.get("settings", k) as Promise<T | undefined>;
    s.device = (await get<string>("device")) ?? newId();
    await s.db.put("settings", s.device, "device");
    s.settings = { ...DEFAULTS, ...(await get<Settings>("settings")) };
    s.group = (await get<Group>("group")) ?? null;
    s.api = makeApi((await get<string>("token")) ?? null);
    s.scores = await s.db.getAll("scores");
    await s.listSets();
    await s.count();
    if (s.group) s.connection = "offline"; // until we hear otherwise
    else s.serverHere = await s.api.hello().catch(() => false);
    addEventListener("online", () => s.soon(0));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) s.soon(0); });
    s.soon(0);
    return s;
  }

  // ---- for React ----
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = () => this.version;
  private changed() { this.version++; for (const f of this.listeners) f(); }
  say(text: string | null) { this.notice = text; this.changed(); }

  set(change: Partial<Settings>) {
    this.settings = { ...this.settings, ...change };
    void this.db.put("settings", this.settings, "settings");
    this.changed();
  }

  get me() { return this.group?.me ?? ME; }
  get isLeader() { return this.group?.role === "leader"; }
  nameOf(author: string) {
    return author === this.me ? "You" : this.group?.members.find((m) => m.id === author)?.name ?? "Someone who has left";
  }
  // what this person may do with the group's scores. All of it needs the server
  get can(): Can { return (this.connection === "on" && this.group?.can) || CANT; }
  canShare(score: Score) { return score.from === "group" && this.group !== null; }

  // ---- the group ----
  async join(code: string, name: string) {
    const { token } = await this.api.join(code, name);
    this.api = makeApi(token);
    this.group = (await this.api.sync(0, "")).rest!.group;
    await this.db.put("settings", token, "token");
    await this.db.put("settings", this.group, "group");
    void navigator.storage?.persist?.();
    this.connection = "on";
    await this.sync(); // the list would be empty before this, so the screen only changes after it
  }

  // Forget the group on this device, with its scores and everything marked on them
  async leave() {
    clearTimeout(this.timer);
    await this.running;
    const going = this.scores.filter((s) => s.from === "group").map((s) => s.id);
    const tx = this.db.transaction(["scores", "files", "marks", "settings", "setlists"], "readwrite");
    for (const s of await tx.objectStore("setlists").getAll()) if (s.kind !== "mine") void tx.objectStore("setlists").delete(s.id);
    for (const id of going) { void tx.objectStore("scores").delete(id); void tx.objectStore("files").delete(id); }
    const gone = new Set(going);
    for (const m of await tx.objectStore("marks").getAll()) if (gone.has(m.score) || m.visibility === "shared") void tx.objectStore("marks").delete(m.id);
    for (const k of ["token", "group", "cursor", "tag"]) void tx.objectStore("settings").delete(k);
    await tx.done;
    location.hash = "";
    location.reload();
  }

  // Sync after this long, or sooner if that is already arranged: the routine wait after one sync must not put off a
  // change that was made during it
  private soon(wait: number) {
    const due = Date.now() + wait;
    if (!this.group || (this.timer !== undefined && this.due <= due)) return;
    clearTimeout(this.timer);
    this.due = due;
    this.timer = setTimeout(() => { this.timer = undefined; void this.sync(); }, wait);
  }

  // One at a time; asking again during a run makes another follow it
  sync(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    return (this.running = this.syncOnce().finally(() => {
      this.running = null;
      this.soon(this.again ? 0 : document.hidden ? SYNC_EVERY * 6 : SYNC_EVERY);
      this.again = false;
    }));
  }

  private async syncOnce() {
    if (!this.group) return;
    try {
      const refused = await push(this.db, this.api);
      const told = await pushSetlists(this.db, this.api, this.me);
      if (told.length) await this.db.delete("settings", "tag");
      const { changed, rest, tag } = await pull(this.db, this.api);
      if (rest) {
        this.group = rest.group;
        await this.db.put("settings", this.group, "group");
        if (rest.scores) await this.listScores(rest.scores);
        this.problem = rest.problem;
        await takeSetlists(this.db, rest);
        await this.db.put("settings", tag, "tag"); // only now: if anything above failed, it is all sent again
      }
      await this.listSets();
      if (told.length) this.notice = told.join(" ");
      this.connection = "on";
      if (refused) this.notice = `${refused} of your marks couldn't be shared. They are still on this device.`;
      if (changed.length) this.onMarks?.(changed);
      await this.count();
    } catch (e) {
      if (e instanceof ApiError && e.code === "not_a_member") this.connection = "left";
      else {
        if (!isOffline(e)) console.error("Sync failed", e);
        this.connection = "offline";
      }
    }
    this.changed();
  }

  private async listScores(listed: NonNullable<Rest["scores"]>) {
    const had = new Map(this.scores.map((s) => [s.id, s]));
    const mine = this.scores.filter((s) => s.from === "device");
    const theirs = listed.map((s): Score => ({
      ...s, from: "group", heldEdition: had.get(s.id)?.heldEdition ?? null, seenAt: had.get(s.id)?.seenAt ?? Date.now(),
    }));
    const keep = new Set(theirs.map((s) => s.id));
    const tx = this.db.transaction(["scores", "files"], "readwrite");
    for (const s of theirs) void tx.objectStore("scores").put(s);
    // a score taken out of the folder goes from here too; its marks stay, in case it comes back
    for (const s of this.scores) if (s.from === "group" && !keep.has(s.id)) { void tx.objectStore("scores").delete(s.id); void tx.objectStore("files").delete(s.id); }
    await tx.done;
    this.scores = [...mine, ...theirs];
  }

  // ---- scores ----
  private async update(score: Score) {
    await this.db.put("scores", score);
    this.scores = this.scores.map((s) => (s.id === score.id ? score : s));
    this.changed();
  }

  // The newest PDF we can get: the group's, or the one on this device if the group can't be reached
  async file(id: string): Promise<ArrayBuffer> {
    const score = this.scores.find((s) => s.id === id);
    const held = await this.db.get("files", id);
    if (!score || score.from === "device" || held?.edition === score.edition) {
      if (!held) throw new Error("This score isn't on this device any more.");
      return held.data;
    }
    try {
      const got = await this.api.file(id);
      await this.db.put("files", { id, edition: got.edition, data: got.data });
      await this.update({ ...this.scores.find((s) => s.id === id)!, heldEdition: got.edition });
      return got.data;
    } catch (e) {
      if (held) return held.data;
      throw isOffline(e) ? new Error("This score isn't on this device yet, and the group's server can't be reached.") : e;
    }
  }

  async downloadAll() {
    const wanted = this.scores.filter((s) => s.from === "group" && s.heldEdition !== s.edition);
    this.downloading = { done: 0, of: wanted.length };
    this.changed();
    try {
      for (const s of wanted) {
        await this.file(s.id);
        this.downloading = { done: this.downloading.done + 1, of: wanted.length };
        this.changed();
      }
    } catch (e) {
      this.notice = `${this.downloading.done} of ${wanted.length} scores were downloaded. ${(e as Error).message}`;
    }
    this.downloading = null;
    this.changed();
  }

  async addFromDevice(files: File[]): Promise<Score[]> {
    const added: Score[] = [];
    for (const f of files) {
      const id = newId(), data = await f.arrayBuffer();
      const score: Score = { id, title: f.name.replace(/\.pdf$/i, ""), folder: "", part: null, edition: id, size: f.size, from: "device", heldEdition: id, seenAt: Date.now() };
      await this.db.put("files", { id, edition: id, data });
      await this.db.put("scores", score);
      added.push(score);
    }
    this.scores = [...this.scores, ...added];
    this.changed();
    return added;
  }

  async removeFromDevice(id: string) {
    const tx = this.db.transaction(["scores", "files", "marks"], "readwrite");
    void tx.objectStore("scores").delete(id);
    void tx.objectStore("files").delete(id);
    for (const key of await tx.objectStore("marks").index("score").getAllKeys(id)) void tx.objectStore("marks").delete(key);
    await tx.done;
    this.scores = this.scores.filter((s) => s.id !== id);
    this.changed();
  }

  // ---- the group's scores, for those who may change them (can) ----

  // Does something on the server, then fetches the list as it is after that
  private async onServer<T>(what: Promise<T>): Promise<T> {
    try { return await what; } catch (e) {
      throw isOffline(e) ? new Error("The group's server can't be reached. Nothing was changed.") : e;
    } finally { await this.running; await this.sync(); } // one that was already on its way may be from before this
  }

  // Put a PDF in the group, or a new version of one that is there. It is kept here too, since it is here already
  async addToGroup(file: Blob, title: string, folder: string, replace: string | null = null): Promise<string> {
    return this.onServer((async () => {
      const data = await file.arrayBuffer(), { id, edition } = await this.api.addScore(file, title, folder, replace);
      await this.running; // it may have asked for the list before this score was in it, and would take it out again
      const had = this.scores.find((s) => s.id === id);
      const score: Score = { part: null, seenAt: Date.now(), ...(had ?? { title, folder }), id, edition, size: file.size, from: "group", heldEdition: edition };
      const tx = this.db.transaction(["scores", "files"], "readwrite");
      void tx.objectStore("files").put({ id, edition, data });
      void tx.objectStore("scores").put(score);
      await tx.done;
      this.scores = [...this.scores.filter((s) => s.id !== id), score];
      return id;
    })());
  }

  // A score that was only on this device, with the marks on it. They go to be sorted, since until now there was nobody
  // to share them with
  async giveToGroup(id: string, folder: string) {
    const score = this.scores.find((s) => s.id === id)!;
    const given = await this.addToGroup(new Blob([await this.file(id)]), score.title, folder);
    const edition = this.scores.find((s) => s.id === given)!.edition;
    await saveMarks(this.db, (await this.marksOn(id)).filter((m) => !m.deleted).map((m) => ({
      ...m, id: newId(), score: given, edition, author: this.me, visibility: "unsorted" as const, rev: 1, dirty: false,
    })));
    for (const set of this.sets) if (set.kind === "mine" && set.items.some((i) => i.score === id))
      await this.saveSet({ ...set, items: set.items.map((i) => (i.score === id ? { ...i, score: given } : i)) });
    await this.removeFromDevice(id);
    await this.count();
    this.changed();
  }

  moveScores(ids: string[], folder: string) { return this.onServer(this.api.moveScores(ids, folder)); }
  removeScores(ids: string[]) { return this.onServer(this.api.removeScores(ids)); }
  restoreScores(ids: string[]) { return this.onServer(this.api.restoreScores(ids)); }
  renameScore(id: string, title: string) { return this.onServer(this.api.renameScore(id, title)); }
  removedScores() { return this.api.removedScores(); }
  membersAdd(yes: boolean) { return this.onServer(this.api.membersAdd(yes)); }

  // ---- setlists ----
  private async listSets() { this.showSets(await this.db.getAll("setlists")); }
  private showSets(sets: Setlist[]) {
    this.sets = sets.filter((s) => !s.deleted).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  async saveSet(set: Setlist): Promise<Setlist> {
    // on screen at once, so that a second quick change is made to this version and not the one before it
    this.showSets([...this.sets.filter((s) => s.id !== set.id), set]);
    this.changed();
    const tx = this.db.transaction("setlists", "readwrite");
    // syncing may have moved it on since the screen last drew it; only what people change comes from the screen
    const now = await tx.store.get(set.id);
    const kept = now && now.kind === set.kind ? { ...set, rev: now.rev, author: now.author } : set;
    void (kept.deleted && (kept.kind !== "group" || kept.rev === 0) ? tx.store.delete(kept.id) : tx.store.put(kept));
    tx.commit();
    await tx.done;
    if (kept.dirty) this.soon(SEND_AFTER);
    return kept;
  }

  makeSet(name: string, kind: "mine" | "group", items: Item[] = []) { return this.saveSet(newSet(name, kind, this.me, items)); }
  copySet(set: Setlist, name: string, kind: "mine" | "group") { return this.saveSet(copyOf(set, name, kind, this.me)); }

  // Have every score in a set on this device before it is needed
  async holdSet(set: Setlist) {
    const wanted = new Set(set.items.map((i) => i.score));
    for (const s of this.scores) if (wanted.has(s.id) && s.from === "group" && s.heldEdition !== s.edition) await this.file(s.id);
  }

  // ---- marks ----
  marksOn = (score: string) => this.db.getAllFromIndex("marks", "score", score);

  async save(marks: LocalMark[]) {
    await saveMarks(this.db, marks);
    if (marks.some((m) => m.dirty)) this.soon(SEND_AFTER);
    await this.count();
    this.changed();
  }

  async seen(id: string) {
    const s = this.scores.find((x) => x.id === id);
    if (s) await this.update({ ...s, seenAt: Date.now() });
    await this.count();
    this.changed();
  }

  private async count() {
    const seen = new Map(this.scores.map((s) => [s.id, s.seenAt]));
    const status: Record<string, Status> = {};
    for (const m of await this.db.getAll("marks")) {
      if (m.deleted) continue;
      const s = (status[m.score] ??= { toSort: 0, fresh: 0 });
      if (m.visibility === "unsorted") s.toSort++;
      else if (m.visibility === "shared" && m.author !== this.me && (m.heardAt ?? 0) > (seen.get(m.score) ?? 0)) s.fresh++;
    }
    this.status = status;
  }

  // Put the chord tools' files on the scores they are named after, as marks still to be sorted. A score's earlier
  // generated chords are replaced, unless they have been shared or kept.
  async importChords(files: File[], ratios: (score: Score) => Promise<number[]>) {
    const done: string[] = [], unmatched: string[] = [], failed: string[] = [];
    let chords = 0;
    for (const f of files) {
      const score = this.scores.find((s) => nameKey(s.title) === nameKey(f.name));
      if (!score) { unmatched.push(f.name); continue; }
      try {
        const list = readChordFile(JSON.parse(await f.text()));
        const pages = await ratios(score);
        const old = (await this.marksOn(score.id)).filter((m) => m.origin === "generated" && m.visibility === "unsorted");
        const visibility: Visibility = this.canShare(score) ? "unsorted" : "private";
        const made = list.filter((c) => c.page <= pages.length).map((c, i) => newMark({
          score: score.id, page: c.page - 1, edition: score.edition, author: this.me, device: this.device, visibility, origin: "generated",
          content: toolChordContent(c, pages[c.page - 1]),
        }, Date.now() + i));
        await saveMarks(this.db, [...old.map((m) => ({ ...m, deleted: true, content: null })), ...made]);
        chords += made.length;
        done.push(score.title);
      } catch (e) {
        failed.push(`${f.name}: ${e instanceof SyntaxError ? "it isn't a chord file" : (e as Error).message}`);
      }
    }
    await this.count();
    this.changed();
    return { done, unmatched, failed, chords };
  }
}
