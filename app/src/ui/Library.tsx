// The list of scores, in the folders the group keeps them in.
import { useMemo, useRef, useState, type FormEvent } from "react";
import type { Score } from "../data/db";
import { Pdf } from "../data/pdf";
import { song } from "../core/setlists";
import type { Session } from "../data/session";
import { AddScores, CollectionBar, DEVICE, Organizer, readable, top, UNSORTED, useCollection } from "./Collections";
import { Icon } from "./icons";

export const openScore = (id: string) => { location.hash = `#/score/${id}`; };
export const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// "dev" on the copy for trying changes out, where the server adds it to the page's title. Nothing on the real one
const LABEL = /\((.+)\)$/.exec(document.title)?.[1];
export const AppLabel = () => LABEL ? <span className="app-label">{LABEL}</span> : null;

export function Library({ session, onSort }: { session: Session; onSort: (s: Score) => void }) {
  const [find, setFind] = useState("");
  const [group, setGroup] = useState(false);
  const pdfs = useRef<HTMLInputElement>(null), chords = useRef<HTMLInputElement>(null), adds = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState<{ files: File[]; device: Score | null } | null>(null);
  const [picked, setPicked] = useState<Set<string> | null>(null); // null: not organizing
  const { chosen } = useCollection(session);
  const can = session.can, organizing = can.sort && picked !== null;
  const folders = useMemo(() => {
    const words = plain(find).split(/\s+/).filter(Boolean);
    const made = new Map<string, Score[]>();
    for (const s of [...session.scores].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }))) {
      if (!words.every((w) => plain(`${s.title} ${s.folder} ${s.part ?? ""}`).includes(w))) continue;
      if (chosen !== null && !words.length && top(s) !== chosen) continue; // a search looks everywhere
      const name = s.from === "device" ? DEVICE : s.folder || UNSORTED;
      made.set(name, [...(made.get(name) ?? []), s]);
    }
    return [...made].sort(([a], [b]) => a.localeCompare(b));
  }, [session.scores, find, chosen]);
  const headed = folders.some(([name]) => name !== UNSORTED);
  const heading = (name: string) => (name === DEVICE ? "On this device only" : name === UNSORTED ? (headed || chosen ? "Unsorted" : "Scores") : readable(name));
  const shown = folders.flatMap(([, scores]) => scores.filter((s) => s.from === "group").map((s) => s.id));
  const toggle = (id: string) => setPicked((had) => { const next = new Set(had); if (!next.delete(id)) next.add(id); return next; });
  const missing = session.scores.filter((s) => s.from === "group" && s.heldEdition !== s.edition).length;

  const addPdfs = async (files: FileList | null) => {
    if (!files?.length) return;
    const added = await session.addFromDevice([...files]);
    if (added.length === 1) openScore(added[0].id);
  };
  // a new one starts as just this person's; its own screen says who it is for
  const makeSet = async (name = "New setlist", scores: Score[] = []) => {
    const set = await session.makeSet(name.split("/").pop()!.slice(0, 80), "mine", scores.map((s) => song(s.id)));
    location.hash = `#/set/${set.id}`;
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
        <h1>{session.group?.name ?? "Scores"} <AppLabel /></h1>
        {session.group && <button type="button" className="labelled" aria-expanded={group} onClick={() => setGroup(!group)}><Icon name="people" />{session.group.members.length} {session.group.members.length === 1 ? "member" : "members"}{session.connection === "offline" && ", offline"}</button>}
      </header>
      {group && session.group && <GroupPanel session={session} />}
      {session.connection === "left" && <p className="alert">This device isn't in the group any more, so marks aren't being shared. Leave the group here, then join again with its code.</p>}
      {session.problem && session.connection === "on" && <p className="alert">{session.problem} Scores already on this device still open.</p>}
      {session.notice && <p className="alert" role="status">{session.notice}<button type="button" aria-label="Close" onClick={() => session.say(null)}><Icon name="close" /></button></p>}
      {!find && <section className="sets">
        <h2>Setlists<button type="button" className="labelled" onClick={() => void makeSet()}><Icon name="plus" />New setlist</button></h2>
        {session.sets.length ? <ul>{session.sets.map((s) => (
          <li key={s.id}><a href={`#/set/${s.id}`}><span className="title">{s.name}</span></a><small>{s.items.filter((i) => i.score).length} {s.items.filter((i) => i.score).length === 1 ? "song" : "songs"}</small>
            <small className={`whose ${s.kind}`}>{s.kind === "linked" ? `From ${s.source}` : s.kind === "group" ? "The group's" : session.group ? "Just yours" : ""}</small></li>
        ))}</ul> : <p className="hint">Put scores in the order you'll play them, and turn straight from one to the next.</p>}
      </section>}
      <CollectionBar session={session} />
      <div className="finder">
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a score" aria-label="Find a score" />
        {can.add && !organizing && <button type="button" className="labelled" disabled={adding !== null} onClick={() => adds.current!.click()}><Icon name="plus" />Add scores</button>}
        {can.sort && !organizing && shown.length > 0 && <button type="button" className="labelled" onClick={() => setPicked(new Set())}><Icon name="list" />Organize</button>}
        {!organizing && <button type="button" className="labelled" onClick={() => pdfs.current!.click()}><Icon name="file" />Open a PDF</button>}
        {!organizing && <button type="button" className="labelled" onClick={() => chords.current!.click()}><Icon name="chordfile" />Add chord files</button>}
        {missing > 0 && !organizing && <button type="button" className="labelled" disabled={session.downloading !== null} onClick={() => void session.downloadAll()}><Icon name="download" />
          {session.downloading ? `Downloading ${session.downloading.done} of ${session.downloading.of}` : `Download ${missing === 1 ? "1 score" : `all ${missing}`} for offline`}</button>}
        <input ref={adds} type="file" aria-label="PDFs to add to the group" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { if (e.target.files?.length) setAdding({ files: [...e.target.files], device: null }); e.target.value = ""; }} />
        <input ref={pdfs} type="file" aria-label="PDFs to open" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { void addPdfs(e.target.files); e.target.value = ""; }} />
        <input ref={chords} type="file" accept="application/json,.json" multiple hidden onChange={(e) => { void addChords(e.target.files); e.target.value = ""; }} />
      </div>
      {adding && <AddScores key={adding.device?.id ?? adding.files.map((f) => f.name).join()} session={session} {...adding} onDone={() => setAdding(null)} />}
      {!folders.length && <p className="empty-list">{find ? `No score matches “${find}”.` : can.add ? "There are no scores yet. Press Add scores to put in the first ones." : session.group ? "The group has no scores yet." : "Open a PDF to start playing from it and marking it."}</p>}
      {folders.map(([name, scores]) => (
        <section key={name}>
          <h2>{heading(name)}{scores.length > 1 && !organizing && <button type="button" className="quiet labelled" aria-label={`Make a setlist from ${heading(name)}`} onClick={() => void makeSet(name === DEVICE || name === UNSORTED ? "New setlist" : name, scores)}><Icon name="list" />Make a setlist</button>}</h2>
          <ul>{scores.map((s) => {
            const st = session.status[s.id];
            if (organizing && s.from === "group") return (
              <li key={s.id}><label className="pick"><input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} /><span className="title">{s.title}</span></label></li>
            );
            return (
              <li key={s.id}>
                <a href={`#/score/${s.id}`}><span className="title">{s.title}</span>{s.part && <span className="part">{s.part}</span>}</a>
                {st?.fresh > 0 && <span className="fresh">{st.fresh} new {st.fresh === 1 ? "mark" : "marks"}</span>}
                {st?.toSort > 0 && session.canShare(s) && <button type="button" className="to-sort" onClick={() => onSort(s)}>Sort {st.toSort} {st.toSort === 1 ? "mark" : "marks"}</button>}
                {s.from === "group" ? <span className="held" title={s.heldEdition === s.edition ? "On this device" : "Not downloaded"}>{s.heldEdition === s.edition ? "Offline" : ""}</span>
                  : <>{can.add && <button type="button" className="quiet" disabled={adding !== null} onClick={() => { setAdding({ files: [], device: s }); scrollTo(0, 0); }}>Give to the group</button>}
                  <button type="button" className="quiet" aria-label={`Remove ${s.title} from this device`} title="Remove from this device"
                    onClick={() => { if (confirm(`Remove “${s.title}” and your marks on it from this device?`)) void session.removeFromDevice(s.id); }}><Icon name="trash" /></button></>}
              </li>
            );
          })}</ul>
        </section>
      ))}
      {organizing && <Organizer session={session} picked={picked} shown={shown} pick={(ids) => setPicked(new Set(ids))} onDone={() => setPicked(null)} />}
    </main>
  );
}

function GroupPanel({ session }: { session: Session }) {
  const g = session.group!;
  const [wanted, setWanted] = useState<boolean | null>(null); // what was just ticked, until the server has it
  const letAdd = (yes: boolean) => {
    setWanted(yes);
    void session.membersAdd(yes).catch((x: Error) => session.say(x.message)).then(() => setWanted(null));
  };
  return (
    <div className="group-panel">
      <ul>{g.members.map((m) => <li key={m.id}>{m.name}{m.id === g.me && " (you)"}{m.role === "leader" && <small>leader</small>}</li>)}</ul>
      {g.join_code && <p>To add someone, have them open <b>{location.origin}{location.pathname}</b> and type the code <b className="code">{g.join_code}</b></p>}
      {g.join_code && <Invite link={`${location.origin}${location.pathname}#join=${g.join_code}`} />}
      {session.isLeader && session.can.add && <label className="tick"><input type="checkbox" checked={wanted ?? g.members_add ?? false} onChange={(e) => letAdd(e.target.checked)} />
        Everyone can add scores. Otherwise only the leader can</label>}
      <button type="button" onClick={() => { if (confirm("Leave the group on this device? Its scores go from this device, and so do your private marks on them. Marks you shared stay with the group.")) void session.leave(); }}>Leave the group on this device</button>
    </div>
  );
}

// A link that fills in the code. The part after # is never sent to the server or kept in its logs
function Invite({ link }: { link: string }) {
  const [copied, setCopied] = useState<boolean | null>(null); // null: not tried. false: this browser won't copy
  const copy = () => void (navigator.clipboard?.writeText(link) ?? Promise.reject()).then(() => setCopied(true), () => setCopied(false));
  return <>
    <button type="button" className="labelled" onClick={copy}><Icon name="copy" />{copied ? "Invite link copied" : "Copy an invite link"}</button>
    {copied === false && <p>Copy this link: <b className="link">{link}</b></p>}
  </>;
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
      <h1>Join your group <AppLabel /></h1>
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
