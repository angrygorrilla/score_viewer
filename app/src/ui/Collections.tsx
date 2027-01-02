// Collections: the folders a group's scores are in. Choosing one to look at, putting new scores in, and sorting them.
import { useEffect, useState, type FormEvent } from "react";
import { nameKey } from "../core/chords";
import type { Score } from "../data/db";
import type { Session } from "../data/session";
import { Icon } from "./icons";

export const UNSORTED = "/unsorted", DEVICE = "/device"; // no folder's name begins with a slash
export const readable = (folder: string) => folder.split("/").join(" / ");
export const top = (s: Score) => (s.from === "device" ? DEVICE : s.folder ? s.folder.split("/")[0] : UNSORTED);
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const foldersOf = (session: Session) => [...new Set(session.scores.filter((s) => s.from === "group" && s.folder).map((s) => s.folder))].sort(byName);
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

// The collection being looked at, or null for all of them: also when the one chosen last time isn't there any more
export function useCollection(session: Session) {
  const tops = new Map<string, number>();
  for (const s of session.scores) tops.set(top(s), (tops.get(top(s)) ?? 0) + 1);
  const chosen = session.settings.collection;
  return { tops, chosen: chosen !== null && tops.has(chosen) && tops.size > 1 ? chosen : null };
}

export function CollectionBar({ session }: { session: Session }) {
  const { tops, chosen } = useCollection(session);
  if (tops.size < 2) return null;
  const names = [...tops.keys()].filter((t) => t !== UNSORTED && t !== DEVICE).sort(byName);
  const chip = (to: string | null, label: string, n: number) => (
    <button key={label} type="button" aria-pressed={chosen === to} onClick={() => session.set({ collection: to })}>{label}<small>{n}</small></button>
  );
  return (
    <div className="collections" role="group" aria-label="Collections">
      {chip(null, "All scores", session.scores.length)}
      {names.map((t) => chip(t, t, tops.get(t)!))}
      {tops.has(UNSORTED) && chip(UNSORTED, "Unsorted", tops.get(UNSORTED)!)}
      {tops.has(DEVICE) && chip(DEVICE, "On this device", tops.get(DEVICE)!)}
    </div>
  );
}

const NEW = "/new";
function CollectionChoice({ session, value, onChange }: { session: Session; value: string; onChange: (folder: string) => void }) {
  const folders = foldersOf(session);
  const [making, setMaking] = useState(false);
  return (
    <div className="collection-choice">
      <label>Collection
        <select value={making ? NEW : value} onChange={(e) => { const made = e.target.value === NEW; setMaking(made); onChange(made ? "" : e.target.value); }}>
          <option value="">Unsorted</option>
          {folders.map((f) => <option key={f} value={f}>{readable(f)}</option>)}
          <option value={NEW}>New collection…</option>
        </select>
      </label>
      {making && <label>Its name<input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Jigs" maxLength={100} required autoFocus /></label>}
    </div>
  );
}

// ---- adding ----

interface Coming { key: number; title: string; file: File | null; device: string | null; instead: boolean; problem: string | null }

// `files` are PDFs just chosen. `device` is a score that is only on this device, to be given to the group with its marks
export function AddScores({ session, files, device, onDone }: { session: Session; files: File[]; device: Score | null; onDone: () => void }) {
  const { chosen } = useCollection(session);
  const [folder, setFolder] = useState(chosen && chosen !== UNSORTED && chosen !== DEVICE ? chosen : "");
  const [list, setList] = useState<Coming[]>(() => device
    ? [{ key: 0, title: device.title, file: null, device: device.id, instead: false, problem: null }]
    : files.map((file, key) => ({ key, title: file.name.replace(/\.pdf$/i, ""), file, device: null, instead: false, problem: null })));
  const [busy, setBusy] = useState<string | null>(null);
  const change = (key: number, to: Partial<Coming>) => setList((l) => l.map((c) => (c.key === key ? { ...c, ...to } : c)));
  const same = (c: Coming) => session.scores.find((s) => s.from === "group" && nameKey(s.title) === nameKey(c.title));

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const left: Coming[] = [];
    for (const [i, c] of list.entries()) {
      setBusy(list.length > 1 ? `Adding ${i + 1} of ${list.length}…` : "Adding…");
      const there = c.instead ? same(c) : undefined;
      try {
        if (c.device) await session.giveToGroup(c.device, folder);
        else await session.addToGroup(c.file!, there?.title ?? c.title.trim(), there?.folder ?? folder, there?.id ?? null);
      } catch (x) { left.push({ ...c, problem: (x as Error).message }); }
    }
    setBusy(null);
    const done = list.length - left.length;
    if (!left.length) { session.say(`${count(done, "score")} added to the group.`); onDone(); } else setList(left);
  };
  return (
    <form className="group-panel add-scores" onSubmit={(e) => void add(e)} aria-label="Add to the group">
      <h2>{device ? `Give “${device.title}” to the group` : `Add ${count(list.length, "score")} to the group`}</h2>
      {device && <p>Everyone gets the PDF. Your marks go with it, to be sorted: nobody else sees them until you share them.</p>}
      {!device && <ul>{list.map((c) => {
        const there = same(c);
        return (
          <li key={c.key}>
            <label><span className="sr">Name</span><input value={c.title} onChange={(e) => change(c.key, { title: e.target.value })} required maxLength={200} disabled={busy !== null} /></label>
            {there && session.isLeader && <label className="tick"><input type="checkbox" checked={c.instead} onChange={(e) => change(c.key, { instead: e.target.checked })} disabled={busy !== null} />
              Replace the “{there.title}” that is there, and keep its marks</label>}
            {there && !session.isLeader && <p>There is already a score with this name.</p>}
            {c.problem && <p className="alert" role="alert">{c.problem}</p>}
          </li>
        );
      })}</ul>}
      {device && list[0].problem && <p className="alert" role="alert">{list[0].problem}</p>}
      {!list.every((c) => c.instead && same(c)) && <CollectionChoice session={session} value={folder} onChange={setFolder} />}
      <div className="row">
        <button type="submit" className="primary" disabled={busy !== null}>{busy ?? (device ? "Give to the group" : `Add ${count(list.length, "score")}`)}</button>
        <button type="button" disabled={busy !== null} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

// ---- sorting ----

// What can be done with the scores that are picked. `shown` are the ones on the screen that could be
export function Organizer({ session, picked, shown, pick, onDone }: { session: Session; picked: Set<string>; shown: string[]; pick: (ids: string[]) => void; onDone: () => void }) {
  const [doing, setDoing] = useState<"move" | "rename" | "removed" | null>(null);
  const [folder, setFolder] = useState(""), [busy, setBusy] = useState(false);
  const one = picked.size === 1 ? session.scores.find((s) => picked.has(s.id)) : undefined;
  const [title, setTitle] = useState("");
  const ids = [...picked];
  const run = async (what: () => Promise<unknown>, said: string) => {
    setBusy(true);
    try { await what(); session.say(said); pick([]); setDoing(null); } catch (e) { session.say((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="organizer" role="region" aria-label="Organize scores">
      {doing === "move" && <form onSubmit={(e) => { e.preventDefault(); void run(() => session.moveScores(ids, folder), `${count(ids.length, "score")} moved to ${folder ? readable(folder) : "Unsorted"}.`); }}>
        <CollectionChoice session={session} value={folder} onChange={setFolder} />
        <button type="submit" className="primary" disabled={busy || !ids.length}>{busy ? "Moving…" : `Move ${count(ids.length, "score")}`}</button>
      </form>}
      {doing === "rename" && one && <form onSubmit={(e) => { e.preventDefault(); void run(() => session.renameScore(one.id, title.trim()), "Renamed."); }}>
        <label>New name<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} autoFocus /></label>
        <button type="submit" className="primary" disabled={busy}>{busy ? "Renaming…" : "Rename"}</button>
      </form>}
      {doing === "removed" && <Removed session={session} />}
      <div className="row">
        <b aria-live="polite">{ids.length ? `${ids.length} selected` : "Tap scores to select them"}</b>
        <button type="button" onClick={() => pick(shown.every((i) => picked.has(i)) ? [] : shown)}>{shown.length && shown.every((i) => picked.has(i)) ? "Select none" : `Select all ${shown.length}`}</button>
        <button type="button" disabled={!ids.length || busy} aria-expanded={doing === "move"} onClick={() => {
          const from = new Set(session.scores.filter((s) => picked.has(s.id)).map((s) => s.folder));
          setFolder(foldersOf(session).find((f) => !from.has(f)) ?? "");
          setDoing(doing === "move" ? null : "move");
        }}>Move to…</button>
        <button type="button" disabled={!one || busy} aria-expanded={doing === "rename"} onClick={() => { setTitle(one!.title); setDoing(doing === "rename" ? null : "rename"); }}>Rename</button>
        <button type="button" className="danger" disabled={!ids.length || busy} onClick={() => {
          if (confirm(`Take ${one ? `“${one.title}”` : count(ids.length, "score")} out of the group? You can put ${ids.length === 1 ? "it" : "them"} back, marks and all, under Removed scores.`))
            void run(() => session.removeScores(ids), `${count(ids.length, "score")} taken out of the group.`);
        }}>Remove</button>
        {!ids.length && <button type="button" className="quiet" aria-expanded={doing === "removed"} onClick={() => setDoing(doing === "removed" ? null : "removed")}>Removed scores</button>}
        <button type="button" className="primary" onClick={onDone}>Done</button>
      </div>
    </div>
  );
}

function Removed({ session }: { session: Session }) {
  const [list, setList] = useState<Pick<Score, "id" | "title" | "folder">[] | null>(null), [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => { session.removedScores().then(setList, (e: Error) => setProblem(e.message)); }, [session, round, session.scores]);
  if (problem) return <p className="alert" role="alert">{problem}</p>;
  if (!list) return <p>Looking…</p>;
  if (!list.length) return <p>No scores have been removed.</p>;
  return <ul>{list.map((s) => <li key={s.id}><span>{s.title}</span>
    <button type="button" aria-label={`Put back ${s.title}`} onClick={() => void session.restoreScores([s.id]).catch((e: Error) => setProblem(e.message)).then(() => setRound((r) => r + 1))}><Icon name="undo" />Put back</button></li>)}</ul>;
}
