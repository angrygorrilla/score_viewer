// The list of scores, in the folders the group keeps them in.
import { useMemo, useRef, useState, type FormEvent } from "react";
import type { Score } from "../data/db";
import { Pdf } from "../data/pdf";
import type { Session } from "../data/session";
import { Icon } from "./icons";

export const openScore = (id: string) => { location.hash = `#/score/${id}`; };
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function Library({ session, onSort }: { session: Session; onSort: (s: Score) => void }) {
  const [find, setFind] = useState("");
  const [group, setGroup] = useState(false);
  const pdfs = useRef<HTMLInputElement>(null), chords = useRef<HTMLInputElement>(null);
  const folders = useMemo(() => {
    const words = plain(find).split(/\s+/).filter(Boolean);
    const made = new Map<string, Score[]>();
    for (const s of [...session.scores].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }))) {
      if (!words.every((w) => plain(`${s.title} ${s.folder} ${s.part ?? ""}`).includes(w))) continue;
      const name = s.from === "device" ? "On this device only" : s.folder || "Scores";
      made.set(name, [...(made.get(name) ?? []), s]);
    }
    return [...made].sort(([a], [b]) => a.localeCompare(b));
  }, [session.scores, find]);
  const missing = session.scores.filter((s) => s.from === "group" && s.heldEdition !== s.edition).length;

  const addPdfs = async (files: FileList | null) => {
    if (!files?.length) return;
    const added = await session.addFromDevice([...files]);
    if (added.length === 1) openScore(added[0].id);
  };
  const addChords = async (files: FileList | null) => {
    if (!files?.length) return;
    session.say("Adding chords…");
    const r = await session.importChords([...files], async (s) => { const pdf = await Pdf.open(await session.file(s.id)); const ratios = pdf.pages.map((p) => p.ratio); pdf.close(); return ratios; });
    const some = (names: string[]) => names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
    session.say([
      r.done.length ? `${r.chords} chords added to ${r.done.length === 1 ? r.done[0] : `${r.done.length} scores`}. ${session.group ? "Only you can see them until you sort them." : ""}` : "No chords were added.",
      r.unmatched.length ? `No score has the same name as ${some(r.unmatched)}.` : "", ...r.failed.slice(0, 3),
    ].filter(Boolean).join(" "));
  };

  return (
    <main className="library">
      <header>
        <h1>{session.group?.name ?? "Scores"}</h1>
        {session.group && <button type="button" className="labelled" aria-expanded={group} onClick={() => setGroup(!group)}><Icon name="people" />{session.group.members.length} {session.group.members.length === 1 ? "member" : "members"}{session.connection === "offline" && ", offline"}</button>}
      </header>
      {group && session.group && <GroupPanel session={session} />}
      {session.connection === "left" && <p className="alert">This device isn't in the group any more, so marks aren't being shared. Leave the group here, then join again with its code.</p>}
      {session.notice && <p className="alert" role="status">{session.notice}<button type="button" aria-label="Close" onClick={() => session.say(null)}><Icon name="close" /></button></p>}
      <div className="finder">
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a score" aria-label="Find a score" />
        <button type="button" className="labelled" onClick={() => pdfs.current!.click()}><Icon name="plus" />Open a PDF</button>
        <button type="button" className="labelled" onClick={() => chords.current!.click()}><Icon name="chordfile" />Add chord files</button>
        {missing > 0 && <button type="button" className="labelled" disabled={session.downloading !== null} onClick={() => void session.downloadAll()}><Icon name="download" />
          {session.downloading ? `Downloading ${session.downloading.done} of ${session.downloading.of}` : `Download ${missing === 1 ? "1 score" : `all ${missing}`} for offline`}</button>}
        <input ref={pdfs} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { void addPdfs(e.target.files); e.target.value = ""; }} />
        <input ref={chords} type="file" accept="application/json,.json" multiple hidden onChange={(e) => { void addChords(e.target.files); e.target.value = ""; }} />
      </div>
      {!folders.length && <p className="empty-list">{find ? `No score matches “${find}”.` : session.group ? "The group's folder has no PDFs in it yet." : "Open a PDF to start playing from it and marking it."}</p>}
      {folders.map(([name, scores]) => (
        <section key={name}>
          <h2>{name}</h2>
          <ul>{scores.map((s) => {
            const st = session.status[s.id];
            return (
              <li key={s.id}>
                <a href={`#/score/${s.id}`}><span className="title">{s.title}</span>{s.part && <span className="part">{s.part}</span>}</a>
                {st?.fresh > 0 && <span className="fresh">{st.fresh} new {st.fresh === 1 ? "mark" : "marks"}</span>}
                {st?.toSort > 0 && session.canShare(s) && <button type="button" className="to-sort" onClick={() => onSort(s)}>Sort {st.toSort} {st.toSort === 1 ? "mark" : "marks"}</button>}
                {s.from === "group" ? <span className="held" title={s.heldEdition === s.edition ? "On this device" : "Not downloaded"}>{s.heldEdition === s.edition ? "Offline" : ""}</span>
                  : <button type="button" className="quiet" aria-label={`Remove ${s.title} from this device`} title="Remove from this device"
                    onClick={() => { if (confirm(`Remove “${s.title}” and your marks on it from this device?`)) void session.removeFromDevice(s.id); }}><Icon name="trash" /></button>}
              </li>
            );
          })}</ul>
        </section>
      ))}
    </main>
  );
}

function GroupPanel({ session }: { session: Session }) {
  const g = session.group!;
  return (
    <div className="group-panel">
      <ul>{g.members.map((m) => <li key={m.id}>{m.name}{m.id === g.me && " (you)"}{m.role === "leader" && <small>leader</small>}</li>)}</ul>
      {g.join_code && <p>To add someone, have them open <b>{location.origin}{location.pathname}</b> and type the code <b className="code">{g.join_code}</b></p>}
      <button type="button" onClick={() => { if (confirm("Leave the group on this device? Its scores go from this device, and so do your private marks on them. Marks you shared stay with the group.")) void session.leave(); }}>Leave the group on this device</button>
    </div>
  );
}

export function Join({ session, onSkip }: { session: Session; onSkip: () => void }) {
  const [code, setCode] = useState(new URLSearchParams(location.hash.slice(1)).get("join") ?? ""), [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setProblem(null);
    try { await session.join(code, name); location.hash = ""; } catch (x) { setProblem((x as Error).message); setBusy(false); }
  };
  return (
    <main className="join">
      <h1>Join your group</h1>
      <p>You'll get the group's scores, and the marks people share on them.</p>
      <form onSubmit={(e) => void submit(e)}>
        <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} autoComplete="name" autoFocus /></label>
        <label>Group code<input value={code} onChange={(e) => setCode(e.target.value)} required autoCapitalize="characters" autoComplete="off" spellCheck={false} className="code" /></label>
        {problem && <p className="alert" role="alert">{problem}</p>}
        <button type="submit" className="primary" disabled={busy}>{busy ? "Joining…" : "Join"}</button>
        <button type="button" className="quiet" onClick={onSkip}>Use my own PDFs without a group</button>
      </form>
    </main>
  );
}
